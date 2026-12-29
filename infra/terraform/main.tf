# One region for the Netherlands, one small directory, and one front door. With
# `second_region` there is a second one that can live without the first, and the
# front door sends every request to the region its data is in.

data "aws_route53_zone" "main" {
  provider = aws.eu
  name     = var.domain
}

# ── The server's image ───────────────────────────────────────────────────────

data "aws_caller_identity" "me" {
  provider = aws.eu
}

resource "aws_ecr_repository" "server" {
  provider             = aws.eu
  name                 = "sento-server"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_lifecycle_policy" "server" {
  provider   = aws.eu
  repository = aws_ecr_repository.server.name
  policy = jsonencode({ rules = [{
    rulePriority = 1
    description  = "Keep the last fifty builds"
    selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 50 }
    action       = { type = "expire" }
  }] })
}

# Every region pulls from its own copy, so one region can start servers while the other is down.
resource "aws_ecr_replication_configuration" "copies" {
  provider = aws.eu
  count    = var.second_region ? 1 : 0
  replication_configuration {
    rule {
      destination {
        region      = "us-east-1"
        registry_id = data.aws_caller_identity.me.account_id
      }
    }
  }
}

locals {
  account = data.aws_caller_identity.me.account_id
  image = {
    eu = "${local.account}.dkr.ecr.eu-central-1.amazonaws.com/${aws_ecr_repository.server.name}:${var.image_tag}"
    us = "${local.account}.dkr.ecr.us-east-1.amazonaws.com/${aws_ecr_repository.server.name}:${var.image_tag}"
  }
}

# ── Regions: network, database, cache ────────────────────────────────────────

locals {
  networks = concat(["10.10.0.0/16"], var.second_region ? ["10.20.0.0/16"] : [])
}

module "eu" {
  source    = "./modules/region"
  providers = { aws = aws.eu }

  name          = "eu"
  cidr          = "10.10.0.0/16"
  allowed_cidrs = local.networks
  size          = var.size
}

module "us" {
  source    = "./modules/region"
  providers = { aws = aws.us }
  count     = var.second_region ? 1 : 0

  name          = "us"
  cidr          = "10.20.0.0/16"
  allowed_cidrs = local.networks
  size          = var.size
}

# Accounts, sign-ins, and which region holds whose bookings. Small, and asked rarely: answers are cached.
module "directory" {
  source    = "./modules/postgres"
  providers = { aws = aws.eu }

  name          = "sento-directory"
  vpc_id        = module.eu.vpc_id
  subnet_ids    = module.eu.private_subnet_ids
  allowed_cidrs = local.networks
  min_capacity  = var.size.database_min
  max_capacity  = var.size.database_max
  replicas      = var.size.replicas
}

# A traveller's list of bookings asks both regions, so the two networks can reach each other. Nothing else can.
resource "aws_vpc_peering_connection" "eu_us" {
  provider    = aws.eu
  count       = var.second_region ? 1 : 0
  vpc_id      = module.eu.vpc_id
  peer_vpc_id = module.us[0].vpc_id
  peer_region = "us-east-1"
}

resource "aws_vpc_peering_connection_accepter" "eu_us" {
  provider                  = aws.us
  count                     = var.second_region ? 1 : 0
  vpc_peering_connection_id = aws_vpc_peering_connection.eu_us[0].id
  auto_accept               = true
}

resource "aws_route" "eu_to_us" {
  provider                  = aws.eu
  count                     = var.second_region ? 3 : 0
  route_table_id            = module.eu.private_route_table_ids[count.index]
  destination_cidr_block    = "10.20.0.0/16"
  vpc_peering_connection_id = aws_vpc_peering_connection_accepter.eu_us[0].id
}

resource "aws_route" "us_to_eu" {
  provider                  = aws.us
  count                     = var.second_region ? 3 : 0
  route_table_id            = module.us[0].private_route_table_ids[count.index]
  destination_cidr_block    = "10.10.0.0/16"
  vpc_peering_connection_id = aws_vpc_peering_connection_accepter.eu_us[0].id
}

# ── The servers ──────────────────────────────────────────────────────────────

resource "random_password" "jwt" {
  length  = 64
  special = false
}

# The load balancers only answer requests that carry this, so nobody can go around the firewall at the front door.
resource "random_password" "front_door" {
  length  = 48
  special = false
}

locals {
  secrets = {
    DIRECTORY_URL         = module.directory.url
    REGION_URLS           = join(",", concat(["eu=${module.eu.database_url}"], [for r in module.us : "us=${r.database_url}"]))
    JWT_SECRET            = random_password.jwt.result
    STRIPE_SECRET_KEY     = var.stripe_secret_key
    STRIPE_WEBHOOK_SECRET = var.stripe_webhook_secret
    SMTP_URL              = var.smtp_url
    OPERATOR_PASSWORD     = var.operator_password
  }
  settings = {
    NODE_ENV               = "production"
    LOG_LEVEL              = "warn"
    WEB_ORIGIN             = "https://${var.domain}"
    PROXY_HOPS             = "2" # CloudFront, then the load balancer
    PAYMENTS               = "stripe"
    STRIPE_PUBLISHABLE_KEY = var.stripe_publishable_key
    PLATFORM_FEE_BPS       = tostring(var.platform_fee_bps)
    GOOGLE_CLIENT_ID       = var.google_client_id
    MAIL_FROM              = "Sento <hello@${var.domain}>"
    COMPANY                = var.company
    CONTACT_EMAIL          = var.contact_email
    OPERATOR_EMAIL         = var.operator_email
  }
}

module "eu_app" {
  source    = "./modules/app"
  providers = { aws = aws.eu }

  name               = "eu"
  region             = "eu-central-1"
  time_zone          = "Europe/Amsterdam"
  domain             = var.domain
  zone_id            = data.aws_route53_zone.main.zone_id
  image              = local.image.eu
  settings           = local.settings
  secrets            = merge(local.secrets, { REDIS_URL = module.eu.redis_url })
  front_door_key     = random_password.front_door.result
  vpc_id             = module.eu.vpc_id
  public_subnet_ids  = module.eu.public_subnet_ids
  private_subnet_ids = module.eu.private_subnet_ids
  security_group_id  = module.eu.server_security_group_id
  database_ids       = [module.eu.database_id, module.directory.id]
  database_max       = var.size.database_max
  size               = var.size
  alarm_email        = var.alarm_email
}

module "us_app" {
  source    = "./modules/app"
  providers = { aws = aws.us }
  count     = var.second_region ? 1 : 0

  name               = "us"
  region             = "us-east-1"
  time_zone          = "America/New_York"
  domain             = var.domain
  zone_id            = data.aws_route53_zone.main.zone_id
  image              = local.image.us
  settings           = local.settings
  secrets            = merge(local.secrets, { REDIS_URL = module.us[0].redis_url })
  front_door_key     = random_password.front_door.result
  vpc_id             = module.us[0].vpc_id
  public_subnet_ids  = module.us[0].public_subnet_ids
  private_subnet_ids = module.us[0].private_subnet_ids
  security_group_id  = module.us[0].server_security_group_id
  database_ids       = [module.us[0].database_id]
  database_max       = var.size.database_max
  size               = var.size
  alarm_email        = var.alarm_email
}

# ── The front door ───────────────────────────────────────────────────────────

module "edge" {
  source    = "./modules/edge"
  providers = { aws = aws.us } # CloudFront takes its certificate and firewall from here, wherever the visitors are

  domain         = var.domain
  zone_id        = data.aws_route53_zone.main.zone_id
  origins        = merge({ eu = module.eu_app.origin }, { for a in module.us_app : "us" => a.origin })
  nearest_origin = module.eu_app.nearest_origin
  front_door_key = random_password.front_door.result
}
