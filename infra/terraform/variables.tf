variable "domain" {
  description = "Your domain. It needs a public hosted zone in Route 53."
  type        = string
}

variable "environment" {
  type    = string
  default = "production"
}

variable "image_tag" {
  description = "Which build of the server to run: the git commit that CI pushed."
  type        = string
}

variable "alarm_email" {
  description = "Who is told when something is wrong."
  type        = string
}

variable "second_region" {
  description = "Also run in Virginia, with a database of its own, for guests and venues over there. The Netherlands needs only Frankfurt."
  type        = bool
  default     = false
}

variable "company" {
  description = "Who runs the site: name, address and company number. On the privacy page and in the terms."
  type        = string
}

variable "contact_email" {
  description = "Where guests and venues can write to, and where the answers to our mails go."
  type        = string
}

variable "operator_email" {
  description = "The account that lets new venues in."
  type        = string
}

variable "operator_password" {
  type      = string
  sensitive = true
}

variable "stripe_publishable_key" {
  type = string
}

variable "stripe_secret_key" {
  type      = string
  sensitive = true
}

variable "stripe_webhook_secret" {
  type      = string
  sensitive = true
}

variable "google_client_id" {
  type    = string
  default = ""
}

variable "smtp_url" {
  description = "smtp://user:password@host:587"
  type        = string
  default     = ""
  sensitive   = true
}

variable "platform_fee_bps" {
  description = "What the platform keeps of a deposit that reaches a venue, in hundredths of a percent."
  type        = number
  default     = 0
}

variable "size" {
  description = "How big to start. Everything grows and shrinks by itself between these limits."
  type = object({
    api_min      = number # servers per region, at least 2 so that one can fail
    api_max      = number
    workers      = number
    database_min = number # Aurora capacity units; one is about 2 GB of memory
    database_max = number
    replicas     = number # standby databases per region, ready to take over
    cache_node   = string
    nat_gateways = number # 1 is cheaper, 3 survives the loss of a zone
  })
  default = {
    api_min      = 2
    api_max      = 40
    workers      = 2
    database_min = 0.5
    database_max = 32
    replicas     = 1
    cache_node   = "cache.t4g.small"
    nat_gateways = 1
  }
}
