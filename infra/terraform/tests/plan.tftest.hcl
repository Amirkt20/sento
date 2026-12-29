# Builds the whole plan with a pretend AWS, so mistakes in how the pieces fit
# together show up without an account:  tofu init -backend=false && tofu test

mock_provider "aws" {
  alias = "eu"
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/sento/1" }
  }
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:targetgroup/sento/1" }
  }
  mock_resource "aws_lb_listener" {
    defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:listener/app/sento/1/1" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/sento" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-central-1:123456789012:sento" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["eu-central-1a", "eu-central-1b", "eu-central-1c"] }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_region" {
    defaults = { region = "eu-central-1" }
  }
}

mock_provider "aws" {
  alias = "us"
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/sento/1" }
  }
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/sento/1" }
  }
  mock_resource "aws_lb_listener" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:listener/app/sento/1/1" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/sento" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:us-east-1:123456789012:sento" }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/sento/1" }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:function/sento" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b", "us-east-1c"] }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_data "aws_region" {
    defaults = { region = "us-east-1" }
  }
}

override_resource {
  target = module.eu_app.aws_acm_certificate.origin
  values = {
    arn = "arn:aws:acm:eu-central-1:123456789012:certificate/eu"
    domain_validation_options = [
      { domain_name = "origin-eu.sento.example", resource_record_name = "_a.origin-eu.sento.example", resource_record_type = "CNAME", resource_record_value = "a.acm-validations.aws" },
      { domain_name = "origin.sento.example", resource_record_name = "_b.origin.sento.example", resource_record_type = "CNAME", resource_record_value = "b.acm-validations.aws" },
    ]
  }
}

override_resource {
  target = module.us_app.aws_acm_certificate.origin
  values = {
    arn = "arn:aws:acm:us-east-1:123456789012:certificate/us"
    domain_validation_options = [
      { domain_name = "origin-us.sento.example", resource_record_name = "_c.origin-us.sento.example", resource_record_type = "CNAME", resource_record_value = "c.acm-validations.aws" },
      { domain_name = "origin.sento.example", resource_record_name = "_b.origin.sento.example", resource_record_type = "CNAME", resource_record_value = "b.acm-validations.aws" },
    ]
  }
}

override_resource {
  target = module.edge.aws_acm_certificate.web
  values = {
    arn = "arn:aws:acm:us-east-1:123456789012:certificate/web"
    domain_validation_options = [
      { domain_name = "sento.example", resource_record_name = "_d.sento.example", resource_record_type = "CNAME", resource_record_value = "d.acm-validations.aws" },
      { domain_name = "www.sento.example", resource_record_name = "_e.www.sento.example", resource_record_type = "CNAME", resource_record_value = "e.acm-validations.aws" },
    ]
  }
}

variables {
  domain                 = "sento.example"
  image_tag              = "abc123"
  alarm_email            = "oncall@sento.example"
  company                = "Sento Example B.V., Markt 1, 6211 CK Maastricht, KVK 12345678"
  contact_email          = "hello@sento.example"
  operator_email         = "team@sento.example"
  operator_password      = "only for this test"
  stripe_publishable_key = "pk_test"
  stripe_secret_key      = "sk_test"
  stripe_webhook_secret  = "whsec_test"
}

run "one_region_for_the_netherlands" {
  command = apply

  assert {
    condition     = output.url == "https://sento.example"
    error_message = "The address should be the domain."
  }
  assert {
    condition     = length(module.eu.private_subnet_ids) == 3
    error_message = "A region needs three zones."
  }
  assert {
    condition     = length(module.us) == 0 && length(module.us_app) == 0 && length(aws_vpc_peering_connection.eu_us) == 0
    error_message = "Nothing should run, or cost money, in a region that nobody asked for."
  }
}

run "and_a_second_one_later" {
  command = apply
  variables {
    second_region = true
  }

  assert {
    condition     = length(module.eu.private_subnet_ids) == 3 && length(module.us[0].private_subnet_ids) == 3
    error_message = "Every region needs three zones."
  }
  assert {
    condition     = module.eu_app.nearest_origin == module.us_app[0].nearest_origin && module.eu_app.origin != module.us_app[0].origin
    error_message = "Regions share one nearest-origin name and have one of their own."
  }
}
