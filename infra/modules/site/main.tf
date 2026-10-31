# ---------------------------------------------------------------------------
# Frontend: sitio estatico en S3 (website hosting).
#
# No hay servidor web: S3 sirve index.html, styles.css y app.js. El bucket
# queda con lectura publica SOLO de objetos (bucket policy), escritura
# bloqueada. El archivo config.js con la URL de la API lo sube el root module,
# porque depende de la API y la API depende de este modulo (si no, seria un
# ciclo).
# ---------------------------------------------------------------------------

locals {
  mime_types = {
    html = "text/html; charset=utf-8"
    css  = "text/css; charset=utf-8"
    js   = "application/javascript; charset=utf-8"
    json = "application/json; charset=utf-8"
    svg  = "image/svg+xml"
    png  = "image/png"
    ico  = "image/x-icon"
    txt  = "text/plain; charset=utf-8"
  }
}

resource "aws_s3_bucket" "this" {
  bucket        = var.bucket_name
  force_destroy = true # terraform destroy tiene que poder borrar el sitio

  tags = merge(var.tags, { Name = var.bucket_name })
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id

  block_public_acls       = true
  block_public_policy     = false # la policy de lectura necesita pasar
  ignore_public_acls      = true
  restrict_public_buckets = false
}

resource "aws_s3_bucket_website_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  index_document {
    suffix = "index.html"
  }

  error_document {
    key = "index.html"
  }
}

data "aws_iam_policy_document" "public_read" {
  statement {
    sid       = "PublicReadObjects"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.public_read.json

  depends_on = [aws_s3_bucket_public_access_block.this]
}

# Sube cada archivo de web/ y lo actualiza cuando cambia su contenido (etag).
resource "aws_s3_object" "files" {
  for_each = fileset(var.web_dir, "**")

  bucket       = aws_s3_bucket.this.id
  key          = each.value
  source       = "${var.web_dir}/${each.value}"
  etag         = filemd5("${var.web_dir}/${each.value}")
  content_type = lookup(local.mime_types, reverse(split(".", each.value))[0], "application/octet-stream")

  tags = var.tags
}
