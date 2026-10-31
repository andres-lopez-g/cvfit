variable "name" {
  description = "Nombre de la API."
  type        = string
}

variable "function_invoke_arn" {
  description = "invoke_arn de la Lambda."
  type        = string
}

variable "function_name" {
  description = "Nombre de la Lambda (para el permiso de invocacion)."
  type        = string
}

variable "cors_origins" {
  description = "Origenes permitidos por CORS."
  type        = list(string)
  default     = ["*"]
}

variable "throttle_rate" {
  description = "Requests por segundo sostenidos."
  type        = number
  default     = 3
}

variable "throttle_burst" {
  description = "Rafaga maxima de requests."
  type        = number
  default     = 6
}

variable "tags" {
  description = "Tags adicionales."
  type        = map(string)
  default     = {}
}
