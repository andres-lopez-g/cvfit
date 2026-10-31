# ---------------------------------------------------------------------------
# Funcion Lambda: recibe { cv, job }, llama a Bedrock y devuelve JSON.
#
# Se empaqueta con archive_file (zip en build time, sin Docker ni build steps).
# Runtime nodejs22.x ya trae el AWS SDK v3, asi que no hay node_modules.
# ---------------------------------------------------------------------------

data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = var.source_dir
  output_path = "${var.build_dir}/${var.function_name}.zip"
}

data "aws_iam_policy_document" "assume" {
  statement {
    sid     = "LambdaAssume"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

data "aws_iam_policy_document" "fn" {
  # Minimo privilegio: invocar UN modelo, en UNA region. Ni un "*".
  statement {
    sid       = "BedrockInvokeModel"
    actions   = ["bedrock:InvokeModel"]
    resources = var.bedrock_model_arns
  }

  # Solo escribir en su propio log group.
  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }

  # Lectura de las metricas de costo para GET /stats.
  # GetMetricStatistics no soporta permisos por recurso: el ARN va como "*".
  # Es una operacion de solo lectura sobre metricas, no sobre datos.
  statement {
    sid       = "ReadCostMetrics"
    actions   = ["cloudwatch:GetMetricStatistics"]
    resources = ["*"]
  }
}

resource "aws_iam_role" "this" {
  name               = "${var.function_name}-role"
  assume_role_policy = data.aws_iam_policy_document.assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "this" {
  name   = "${var.function_name}-policy"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.fn.json
}

resource "aws_lambda_function" "this" {
  function_name = var.function_name
  description   = "Adapta un CV a una oferta con Amazon Bedrock"
  role          = aws_iam_role.this.arn

  runtime = "nodejs22.x"
  handler = "index.handler"

  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256

  memory_size = var.memory_size
  timeout     = var.timeout_seconds # < 30s: limite de API Gateway

  environment {
    variables = {
      MODEL_ID                 = var.model_id
      MAX_CV_CHARS             = tostring(var.max_cv_chars)
      MAX_JOB_CHARS            = tostring(var.max_job_chars)
      MAX_OUTPUT_TOKENS        = tostring(var.max_output_tokens)
      PRICE_INPUT_PER_MILLION  = tostring(var.price_input_per_million)
      PRICE_OUTPUT_PER_MILLION = tostring(var.price_output_per_million)
      METRICS_NAMESPACE        = var.metrics_namespace
      LOG_LEVEL                = var.log_level
    }
  }

  tags = var.tags

  depends_on = [
    aws_cloudwatch_log_group.this,
    aws_iam_role_policy.this,
  ]
}
