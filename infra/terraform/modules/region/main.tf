terraform {
  required_providers {
    aws    = { source = "hashicorp/aws" }
    random = { source = "hashicorp/random" }
  }
}

variable "name" { type = string }
variable "cidr" { type = string }
variable "allowed_cidrs" {
  description = "Networks that may talk to the database: this one, and the other region's."
  type        = list(string)
}
variable "size" {
  type = object({ database_min = number, database_max = number, replicas = number, cache_node = string, nat_gateways = number })
}

data "aws_availability_zones" "here" {
  state = "available"
}

data "aws_region" "here" {}

# ── Network: three zones. Load balancers outside, everything else inside. ────

resource "aws_vpc" "this" {
  cidr_block           = var.cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "sento-${var.name}" }
}

resource "aws_subnet" "public" {
  count             = 3
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.cidr, 4, count.index)
  availability_zone = data.aws_availability_zones.here.names[count.index]
  tags              = { Name = "sento-${var.name}-public-${count.index}" }
}

resource "aws_subnet" "private" {
  count             = 3
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.cidr, 4, count.index + 4)
  availability_zone = data.aws_availability_zones.here.names[count.index]
  tags              = { Name = "sento-${var.name}-private-${count.index}" }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
}

resource "aws_route" "out" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  count          = 3
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_eip" "nat" {
  count  = var.size.nat_gateways
  domain = "vpc"
}

resource "aws_nat_gateway" "this" {
  count         = var.size.nat_gateways
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  depends_on    = [aws_internet_gateway.this]
}

resource "aws_route_table" "private" {
  count  = 3
  vpc_id = aws_vpc.this.id
}

resource "aws_route" "private_out" {
  count                  = 3
  route_table_id         = aws_route_table.private[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.this[min(count.index, var.size.nat_gateways - 1)].id
}

resource "aws_route_table_association" "private" {
  count          = 3
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# Image layers come from S3. This keeps them off the NAT gateway, which charges by the gigabyte.
resource "aws_vpc_endpoint" "s3" {
  vpc_id          = aws_vpc.this.id
  service_name    = "com.amazonaws.${data.aws_region.here.region}.s3"
  route_table_ids = aws_route_table.private[*].id
}

resource "aws_security_group" "servers" {
  name        = "sento-${var.name}-servers"
  description = "API servers and workers"
  vpc_id      = aws_vpc.this.id
}

resource "aws_vpc_security_group_egress_rule" "servers_out" {
  security_group_id = aws_security_group.servers.id
  description       = "Databases, cache, Stripe, Google, email"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# ── The region's own database ────────────────────────────────────────────────

module "database" {
  source        = "../postgres"
  name          = "sento-${var.name}"
  vpc_id        = aws_vpc.this.id
  subnet_ids    = aws_subnet.private[*].id
  allowed_cidrs = var.allowed_cidrs
  min_capacity  = var.size.database_min
  max_capacity  = var.size.database_max
  replicas      = var.size.replicas
}

# ── Cache and live updates ───────────────────────────────────────────────────

resource "random_password" "redis" {
  length  = 48
  special = false
}

resource "aws_elasticache_subnet_group" "this" {
  name       = "sento-${var.name}"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_security_group" "redis" {
  name        = "sento-${var.name}-redis"
  description = "Redis, for this region's servers only"
  vpc_id      = aws_vpc.this.id
}

resource "aws_vpc_security_group_ingress_rule" "redis" {
  security_group_id            = aws_security_group.redis.id
  referenced_security_group_id = aws_security_group.servers.id
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
}

resource "aws_elasticache_replication_group" "this" {
  replication_group_id       = "sento-${var.name}"
  description                = "Shared copies and live updates. Holds nothing that is not also in Postgres."
  engine                     = "valkey"
  engine_version             = "8.0"
  parameter_group_name       = "default.valkey8"
  node_type                  = var.size.cache_node
  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true
  subnet_group_name          = aws_elasticache_subnet_group.this.name
  security_group_ids         = [aws_security_group.redis.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = random_password.redis.result
}

output "vpc_id" {
  value = aws_vpc.this.id
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "private_route_table_ids" {
  value = aws_route_table.private[*].id
}

output "server_security_group_id" {
  value = aws_security_group.servers.id
}

output "database_id" {
  value = module.database.id
}

output "database_url" {
  value     = module.database.url
  sensitive = true
}

output "redis_url" {
  value     = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.this.primary_endpoint_address}:6379"
  sensitive = true
}
