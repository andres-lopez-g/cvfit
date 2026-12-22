variable "bucket_name" {
  description = "Nombre del bucket del sitio (debe ser unico en toda AWS)."
  type        = string
}

variable "web_dir" {
  description = "Carpeta local con los archivos del frontend."
  type        = string
}

variable "price_class" {
  description = "Price class de CloudFront (PriceClass_100 = Norteamerica/Europa, la mas barata)."
  type        = string
  default     = "PriceClass_100"

  validation {
    condition     = contains(["PriceClass_100", "PriceClass_200", "PriceClass_All"], var.price_class)
    error_message = "price_class debe ser PriceClass_100, PriceClass_200 o PriceClass_All."
  }
}

variable "tags" {
  description = "Tags adicionales."
  type        = map(string)
  default     = {}
}
