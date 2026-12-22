data "aws_caller_identity" "current" {}

locals {
  account_id  = data.aws_caller_identity.current.account_id
  name_prefix = "${var.project}-${var.environment}"

  # Rutas al codigo (este root vive en infra/envs/dev).
  web_dir    = "${path.root}/../../../web"
  lambda_dir = "${path.root}/../../../lambda"
  build_dir  = "${path.root}/.build"

  # ARN del modelo para la policy de IAM.
  # - ID simple (amazon.nova-pro-v1:0)  -> foundation-model, sin cuenta.
  # - Perfil de inferencia (us.nova...) -> inference-profile, con cuenta.
  # - ARN completo                      -> se usa tal cual.
  model_arn = (
    startswith(var.model_id, "arn:") ? var.model_id :
    can(regex("^(us|eu|apac)\\.", var.model_id))
    ? "arn:aws:bedrock:${var.region}:${local.account_id}:inference-profile/${var.model_id}"
    : "arn:aws:bedrock:${var.region}::foundation-model/${var.model_id}"
  )

  tags = {
    Project     = var.project
    Environment = var.environment
    Owner       = var.owner
    ManagedBy   = "terraform"
    Application = "cvfit"
  }

  # Namespace de CloudWatch donde la Lambda publica el costo de cada consulta.
  metrics_namespace = "CVFit"
}

# ---------------------------------------------------------------------------
# 1. Frontend estatico en S3
# ---------------------------------------------------------------------------

module "site" {
  source = "../../modules/site"

  bucket_name = "${local.name_prefix}-web-${local.account_id}"
  web_dir     = local.web_dir
  price_class = var.site_price_class
  tags        = local.tags
}

# ---------------------------------------------------------------------------
# 2. Lambda + rol IAM (bedrock:InvokeModel sobre UN modelo)
# ---------------------------------------------------------------------------

module "fn" {
  source = "../../modules/fn"

  function_name      = "${local.name_prefix}-api"
  source_dir         = local.lambda_dir
  build_dir          = local.build_dir
  model_id           = var.model_id
  bedrock_model_arns = concat([local.model_arn], var.extra_model_arns)

  max_cv_chars             = var.max_cv_chars
  max_job_chars            = var.max_job_chars
  max_output_tokens        = var.max_output_tokens
  price_input_per_million  = var.price_input_per_million
  price_output_per_million = var.price_output_per_million
  metrics_namespace        = local.metrics_namespace

  tags = local.tags
}

# ---------------------------------------------------------------------------
# 3. API Gateway (HTTP API) delante de la Lambda
# ---------------------------------------------------------------------------

module "api" {
  source = "../../modules/api"

  name                = "${local.name_prefix}-api"
  function_invoke_arn = module.fn.invoke_arn
  function_name       = module.fn.function_name

  # CORS: por defecto solo el origen del sitio. Si se abre el index.html como
  # archivo local (file://), usar cors_allow_all = true.
  cors_origins = var.cors_allow_all ? ["*"] : [module.site.origin]

  throttle_rate  = var.throttle_rate
  throttle_burst = var.throttle_burst

  tags = local.tags
}

# ---------------------------------------------------------------------------
# 4. Puente entre frontend y API: config.js generado con la URL real.
#    Va aca (y no en el modulo site) para evitar un ciclo site -> api -> site.
# ---------------------------------------------------------------------------

resource "aws_s3_object" "config" {
  bucket        = module.site.bucket_name
  key           = "config.js"
  content       = "window.CVFitConfig = { apiUrl: \"${module.api.adapt_url}\", statsUrl: \"${module.api.stats_url}\" };\n"
  content_type  = "application/javascript; charset=utf-8"
  cache_control = "no-store"
}

# ---------------------------------------------------------------------------
# 5. Observabilidad y control de costo (SNS, alarmas CloudWatch, AWS Budget)
# ---------------------------------------------------------------------------

module "observability" {
  source = "../../modules/observability"

  name_prefix        = local.name_prefix
  function_name      = module.fn.function_name
  api_id             = module.api.api_id
  alert_email        = var.alert_email
  monthly_budget_usd = var.monthly_budget_usd
  tags               = local.tags
}
