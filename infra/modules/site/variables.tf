variable "bucket_name" {
  description = "Nombre del bucket del sitio (debe ser unico en toda AWS)."
  type        = string
}

variable "web_dir" {
  description = "Carpeta local con los archivos del frontend."
  type        = string
}

variable "tags" {
  description = "Tags adicionales."
  type        = map(string)
  default     = {}
}
