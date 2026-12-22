variable "aws_profile" {
  description = "Perfil de AWS CLI. Vacio (default) = usar variables de entorno, que es lo que carga scripts/aws-creds.ps1 desde 'aws login'. Solo completar si se usan credenciales estaticas en ~/.aws/credentials."
  type        = string
  default     = ""
}

variable "project" {
  description = "Prefijo unico del equipo (cuenta compartida)."
  type        = string
  default     = "cvfit"

  validation {
    condition     = can(regex("^[a-z0-9-]{3,20}$", var.project))
    error_message = "project debe tener entre 3 y 20 caracteres: minusculas, numeros y guiones."
  }
}

variable "environment" {
  description = "Ambiente logico."
  type        = string
  default     = "dev"

  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment debe ser dev, staging o prod."
  }
}

variable "owner" {
  description = "Equipo responsable (tag Owner)."
  type        = string
  default     = "equipo-cvfit"
}

variable "region" {
  description = "Region AWS. Debe ser una donde el modelo este habilitado."
  type        = string
  default     = "us-east-1"
}

# --- Bedrock ---------------------------------------------------------------

variable "model_id" {
  description = "Modelo de Bedrock. Nova Pro: amazon.nova-pro-v1:0. Nova Lite: amazon.nova-lite-v1:0."
  type        = string
  default     = "amazon.nova-pro-v1:0"

  validation {
    condition     = length(var.model_id) > 3
    error_message = "model_id no puede estar vacio."
  }
}

variable "extra_model_arns" {
  description = "ARNs adicionales para la policy (perfiles de inferencia cross-region)."
  type        = list(string)
  default     = []
}

variable "price_input_per_million" {
  description = "USD por millon de tokens de entrada (Nova Pro us-east-1: 0.80)."
  type        = number
  default     = 0.8
}

variable "price_output_per_million" {
  description = "USD por millon de tokens de salida (Nova Pro us-east-1: 3.20)."
  type        = number
  default     = 3.2
}

variable "max_output_tokens" {
  description = "Tope de tokens de salida por consulta."
  type        = number
  default     = 2200
}

# --- Limites de entrada ----------------------------------------------------

variable "max_cv_chars" {
  description = "Largo maximo del CV."
  type        = number
  default     = 10000
}

variable "max_job_chars" {
  description = "Largo maximo de la oferta."
  type        = number
  default     = 6000
}

# --- API -------------------------------------------------------------------

variable "throttle_rate" {
  description = "Requests por segundo sostenidos."
  type        = number
  default     = 3
}

variable "throttle_burst" {
  description = "Rafaga maxima."
  type        = number
  default     = 6
}

variable "cors_allow_all" {
  description = "true = CORS abierto (*). Util si se abre el index.html como archivo local."
  type        = bool
  default     = false
}

# --- Frontend / CDN --------------------------------------------------------

variable "site_price_class" {
  description = "Price class de CloudFront (PriceClass_100 es la mas barata)."
  type        = string
  default     = "PriceClass_100"

  validation {
    condition     = contains(["PriceClass_100", "PriceClass_200", "PriceClass_All"], var.site_price_class)
    error_message = "site_price_class debe ser PriceClass_100, PriceClass_200 o PriceClass_All."
  }
}

# --- Alertas y presupuesto -------------------------------------------------

variable "alert_email" {
  description = "Email que recibe alertas de CloudWatch/Budgets (opcional)."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  description = "Presupuesto mensual de alerta en USD (a nivel de cuenta)."
  type        = number
  default     = 10

  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd debe ser mayor a 0."
  }
}
