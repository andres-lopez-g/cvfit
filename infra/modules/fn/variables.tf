variable "function_name" {
  description = "Nombre de la funcion Lambda."
  type        = string
}

variable "source_dir" {
  description = "Carpeta con el codigo de la funcion."
  type        = string
}

variable "build_dir" {
  description = "Carpeta donde se deja el .zip generado."
  type        = string
}

variable "model_id" {
  description = "ID del modelo de Bedrock (ej: amazon.nova-pro-v1:0)."
  type        = string
}

variable "bedrock_model_arns" {
  description = "ARNs de los modelos que el rol puede invocar."
  type        = list(string)
}

variable "max_cv_chars" {
  description = "Largo maximo del CV aceptado."
  type        = number
  default     = 10000
}

variable "max_job_chars" {
  description = "Largo maximo de la oferta aceptada."
  type        = number
  default     = 6000
}

variable "max_output_tokens" {
  description = "Tope de tokens de salida (acota el costo por consulta)."
  type        = number
  default     = 2200
}

variable "price_input_per_million" {
  description = "Precio USD por millon de tokens de entrada (para calcular el costo mostrado)."
  type        = number
  default     = 0.8
}

variable "price_output_per_million" {
  description = "Precio USD por millon de tokens de salida."
  type        = number
  default     = 3.2
}

variable "memory_size" {
  description = "Memoria en MB."
  type        = number
  default     = 512
}

variable "timeout_seconds" {
  description = "Timeout de la funcion (debe ser menor a 30s por API Gateway)."
  type        = number
  default     = 29
}

variable "log_retention_days" {
  description = "Retencion de CloudWatch Logs."
  type        = number
  default     = 7
}

variable "log_level" {
  description = "Nivel de log de la funcion."
  type        = string
  default     = "info"
}

variable "metrics_namespace" {
  description = "Namespace de CloudWatch donde la Lambda publica CostUsd (formato EMF)."
  type        = string
  default     = "CVFit"
}

variable "tags" {
  description = "Tags adicionales."
  type        = map(string)
  default     = {}
}
