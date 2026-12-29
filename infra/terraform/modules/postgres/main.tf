terraform {
  required_providers {
    aws    = { source = "hashicorp/aws" }
    random = { source = "hashicorp/random" }
  }
}

variable "name" { type = string }
variable "vpc_id" { type = string }
variable "subnet_ids" { type = list(string) }
variable "allowed_cidrs" { type = list(string) }
variable "min_capacity" { type = number }
variable "max_capacity" { type = number }
variable "replicas" { type = number }

data "aws_rds_engine_version" "postgres" {
  engine  = "aurora-postgresql"
  version = "16"
  latest  = true
}

resource "random_password" "owner" {
  length  = 40
  special = false
}

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.subnet_ids
}

resource "aws_security_group" "this" {
  name        = "${var.name}-database"
  description = "Postgres, for our own servers only"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "servers" {
  for_each          = toset(var.allowed_cidrs)
  security_group_id = aws_security_group.this.id
  description       = "Servers in ${each.value}"
  cidr_ipv4         = each.value
  ip_protocol       = "tcp"
  from_port         = 5432
  to_port           = 5432
}

resource "aws_rds_cluster_parameter_group" "this" {
  name   = var.name
  family = "aurora-postgresql16"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "500"
  }
  parameter {
    name  = "log_lock_waits"
    value = "1"
  }
}

resource "aws_rds_cluster" "this" {
  cluster_identifier              = var.name
  engine                          = data.aws_rds_engine_version.postgres.engine
  engine_version                  = data.aws_rds_engine_version.postgres.version
  database_name                   = "sento"
  master_username                 = "sento"
  master_password                 = random_password.owner.result
  db_subnet_group_name            = aws_db_subnet_group.this.name
  vpc_security_group_ids          = [aws_security_group.this.id]
  db_cluster_parameter_group_name = aws_rds_cluster_parameter_group.this.name
  storage_encrypted               = true
  backup_retention_period         = 14
  preferred_backup_window         = "08:00-09:00"
  copy_tags_to_snapshot           = true
  deletion_protection             = true
  final_snapshot_identifier       = "${var.name}-final"
  enabled_cloudwatch_logs_exports = ["postgresql"]

  serverlessv2_scaling_configuration {
    min_capacity = var.min_capacity
    max_capacity = var.max_capacity
  }

  lifecycle {
    # Minor versions are applied in the maintenance window. Do not roll them back from here.
    ignore_changes = [engine_version]
  }
}

resource "aws_rds_cluster_instance" "this" {
  count                        = 1 + var.replicas
  identifier                   = "${var.name}-${count.index}"
  cluster_identifier           = aws_rds_cluster.this.id
  engine                       = aws_rds_cluster.this.engine
  instance_class               = "db.serverless"
  performance_insights_enabled = true
  auto_minor_version_upgrade   = true
}

output "id" {
  value = aws_rds_cluster.this.id
}

output "url" {
  # The certificate is checked against Amazon's own list, which the deploy puts into the image.
  value     = "postgres://sento:${random_password.owner.result}@${aws_rds_cluster.this.endpoint}:5432/sento?sslmode=verify-full&sslrootcert=/etc/ssl/sento/rds.pem"
  sensitive = true
}
