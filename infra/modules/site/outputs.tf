output "bucket_name" {
  description = "Nombre del bucket privado del sitio."
  value       = aws_s3_bucket.this.bucket
}

output "domain_name" {
  description = "Dominio de CloudFront (sin esquema)."
  value       = aws_cloudfront_distribution.this.domain_name
}

output "distribution_id" {
  description = "ID de la distribucion CloudFront (para invalidaciones)."
  value       = aws_cloudfront_distribution.this.id
}

output "origin" {
  description = "Origen HTTPS del sitio, para CORS."
  value       = "https://${aws_cloudfront_distribution.this.domain_name}"
}

output "url" {
  description = "URL HTTPS para abrir el sitio."
  value       = "https://${aws_cloudfront_distribution.this.domain_name}/"
}
