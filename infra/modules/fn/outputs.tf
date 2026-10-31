output "function_name" {
  description = "Nombre de la funcion."
  value       = aws_lambda_function.this.function_name
}

output "function_arn" {
  description = "ARN de la funcion."
  value       = aws_lambda_function.this.arn
}

output "invoke_arn" {
  description = "ARN de invocacion (lo usa API Gateway)."
  value       = aws_lambda_function.this.invoke_arn
}

output "role_arn" {
  description = "Rol de ejecucion."
  value       = aws_iam_role.this.arn
}

output "log_group" {
  description = "Log group de la funcion."
  value       = aws_cloudwatch_log_group.this.name
}
