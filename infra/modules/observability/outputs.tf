output "sns_topic_arn" {
  description = "ARN del topic de alertas."
  value       = aws_sns_topic.alerts.arn
}

output "budget_name" {
  description = "Nombre del AWS Budget mensual."
  value       = aws_budgets_budget.monthly.name
}
