terraform {
  required_version = ">= 1.8"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }

  # The state holds database passwords. Before the first real apply, keep it in
  # an encrypted bucket that only you can read, instead of on a laptop:
  #
  # backend "s3" {
  #   bucket       = "sento-terraform-state"
  #   key          = "production.tfstate"
  #   region       = "eu-central-1"
  #   encrypt      = true
  #   use_lockfile = true
  # }
}

provider "aws" {
  alias  = "eu"
  region = "eu-central-1"
  default_tags { tags = local.tags }
}

provider "aws" {
  alias  = "us"
  region = "us-east-1"
  default_tags { tags = local.tags }
}

locals {
  tags = { app = "sento", environment = var.environment }
}
