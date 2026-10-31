output "bucket_name" {
  description = "Bucket del sitio."
  value       = aws_s3_bucket.this.bucket
}

output "website_endpoint" {
  description = "Host del sitio (sin esquema)."
  value       = aws_s3_bucket_website_configuration.this.website_endpoint
}

output "origin" {
  description = "Origen HTTP del sitio, para CORS."
  value       = "http://${aws_s3_bucket_website_configuration.this.website_endpoint}"
}

output "url" {
  description = "URL para abrir el sitio."
  value       = "http://${aws_s3_bucket_website_configuration.this.website_endpoint}/index.html"
}
