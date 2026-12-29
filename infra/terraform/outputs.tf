output "url" {
  value = "https://${var.domain}"
}

output "server_repository" {
  description = "CI pushes the server image here."
  value       = aws_ecr_repository.server.repository_url
}

output "web_bucket" {
  description = "CI copies the built web app here."
  value       = module.edge.bucket
}

output "distribution_id" {
  value = module.edge.distribution_id
}

output "stripe_webhook_url" {
  description = "Tell Stripe to send payment_intent.succeeded and refund.failed here."
  value       = "https://${var.domain}/v1/webhooks/payments"
}
