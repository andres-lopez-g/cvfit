output "site_url" {
  description = "Abrir esta URL para usar la app."
  value       = module.site.url
}

output "adapt_url" {
  description = "Endpoint POST /adapt."
  value       = module.api.adapt_url
}

output "health_url" {
  description = "Endpoint GET /health (no gasta tokens)."
  value       = module.api.health_url
}

output "stats_url" {
  description = "Endpoint GET /stats (costos reales desde CloudWatch)."
  value       = module.api.stats_url
}

output "function_name" {
  description = "Nombre de la Lambda."
  value       = module.fn.function_name
}

output "log_group" {
  description = "Log group de la Lambda."
  value       = module.fn.log_group
}

output "model_id" {
  description = "Modelo de Bedrock en uso."
  value       = var.model_id
}

output "bucket_name" {
  description = "Bucket privado del sitio."
  value       = module.site.bucket_name
}

output "cloudfront_distribution_id" {
  description = "ID de la distribucion CloudFront (para invalidar cache)."
  value       = module.site.distribution_id
}

output "alerts_topic_arn" {
  description = "ARN del topic SNS de alertas."
  value       = module.observability.sns_topic_arn
}

output "budget_name" {
  description = "Nombre del AWS Budget mensual."
  value       = module.observability.budget_name
}

output "estimated_cost_per_request_usd" {
  description = "Costo de referencia con un CV largo (~1600 tokens in / 900 out). Un CV corto cuesta menos; el real se ve en la app."
  value       = (1600 * var.price_input_per_million + 900 * var.price_output_per_million) / 1000000
}
