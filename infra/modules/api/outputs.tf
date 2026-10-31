output "api_id" {
  description = "ID de la API."
  value       = aws_apigatewayv2_api.this.id
}

output "invoke_url" {
  description = "URL base del stage $default (termina en /)."
  value       = aws_apigatewayv2_stage.this.invoke_url
}

output "adapt_url" {
  description = "Endpoint POST /adapt."
  value       = "${aws_apigatewayv2_stage.this.invoke_url}adapt"
}

output "health_url" {
  description = "Endpoint GET /health."
  value       = "${aws_apigatewayv2_stage.this.invoke_url}health"
}

output "stats_url" {
  description = "Endpoint GET /stats (costos reales desde CloudWatch)."
  value       = "${aws_apigatewayv2_stage.this.invoke_url}stats"
}
