variable "aws_profile" {
  description = "Perfil de AWS CLI (credenciales de 'aws login')."
  type        = string
  default     = "ajlg"
}

variable "project" {
  description = "Prefijo del proyecto; se usa para nombrar bucket y tabla de locks."
  type        = string
  default     = "cvfit"

  validation {
    condition     = can(regex("^[a-z0-9-]{3,20}$", var.project))
    error_message = "project debe tener entre 3 y 20 caracteres: minusculas, numeros y guiones."
  }
}

variable "region" {
  description = "Region AWS."
  type        = string
  default     = "us-east-1"
}

variable "github_repository" {
  description = "Repositorio de GitHub autorizado a asumir el rol de despliegue (owner/repo)."
  type        = string
  default     = "andres-lopez-g/cvfit"
}

variable "create_github_oidc_provider" {
  description = "true = crear el provider OIDC de GitHub Actions (poner false si ya existe en la cuenta)."
  type        = bool
  default     = true
}

variable "github_oidc_provider_arn" {
  description = "ARN del provider OIDC existente (solo si create_github_oidc_provider = false)."
  type        = string
  default     = ""
}
