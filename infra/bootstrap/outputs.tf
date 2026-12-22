output "state_bucket" {
  description = "Bucket donde vive el terraform.tfstate."
  value       = aws_s3_bucket.state.bucket
}

output "lock_table" {
  description = "Tabla DynamoDB de locks."
  value       = aws_dynamodb_table.locks.name
}

output "backend_hcl" {
  description = "Contenido para infra/envs/dev/backend.hcl"
  value       = <<-EOT
    bucket         = "${aws_s3_bucket.state.bucket}"
    key            = "${var.project}/dev/terraform.tfstate"
    region         = "${var.region}"
    dynamodb_table = "${aws_dynamodb_table.locks.name}"
    encrypt        = true
  EOT
}

output "github_actions_role_arn" {
  description = "ARN del rol que GitHub Actions asume por OIDC (guardar como secret AWS_DEPLOY_ROLE_ARN)."
  value       = aws_iam_role.github_deploy.arn
}
