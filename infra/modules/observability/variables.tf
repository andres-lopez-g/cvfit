variable "name_prefix" {
  description = "Prefijo de nombres (project-environment)."
  type        = string
}

variable "function_name" {
  description = "Nombre de la Lambda a monitorear."
  type        = string
}

variable "api_id" {
  description = "ID de la API Gateway HTTP API."
  type        = string
}

variable "alert_email" {
  description = "Email para alertas (opcional). Si esta vacio, las alertas quedan solo en SNS."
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

variable "tags" {
  description = "Tags adicionales."
  type        = map(string)
  default     = {}
}
