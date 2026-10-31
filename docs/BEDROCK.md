# Guía de Amazon Bedrock para CVFit

Todo lo que hay que hacer (y entender) del lado de Bedrock. Si algo falla con
`AccessDeniedException`, la respuesta está en la sección 1 o en la 5.

---

## 1. Habilitar el modelo (Model access)

Bedrock no deja invocar un modelo que la cuenta no habilitó, **aunque el rol de
IAM tenga permisos**. Son dos candados distintos:

```
candado 1: la cuenta habilitó el modelo      -> consola, una vez
candado 2: el rol puede invocar el modelo    -> Terraform (modules/fn)
```

### Por consola

1. Consola de AWS → región **us-east-1** (la misma del `terraform.tfvars`).
2. **Bedrock** → **Model access** (menú izquierdo, abajo).
3. **Modify model access** / **Enable specific models**.
4. Tildar **Amazon Nova Pro** (y **Nova Lite** si vas a comparar costos).
5. **Next** → **Submit**. Los modelos de Amazon se aprueban solos, en segundos.

> Los modelos de terceros (Anthropic, Meta, Mistral) piden un formulario de caso
> de uso y la aprobación puede tardar. Nova no.

### Por CLI

```powershell
# ¿Existe el modelo en esta region?
aws bedrock list-foundation-models --region us-east-1 --by-provider amazon `
  --query "modelSummaries[?contains(modelId,'nova')].{id:modelId,estado:modelLifecycle.status}" `
  --output table
```

Esperado: `amazon.nova-pro-v1:0` con estado `ACTIVE`.

```powershell
# ¿La cuenta puede invocarlo? (la prueba definitiva)
aws bedrock-runtime converse --region us-east-1 --model-id amazon.nova-pro-v1:0 `
  --messages '[{\"role\":\"user\",\"content\":[{\"text\":\"Responde solo: ok\"}]}]' `
  --inference-config '{\"maxTokens\":10}'
```

Si esto devuelve texto, **el candado 1 está abierto**. Si devuelve
`AccessDeniedException`, volver a la consola.

---

## 2. Los dos candados, lado a lado

| | Qué controla | Dónde se configura | Error si falta |
|---|---|---|---|
| Model access | Si la **cuenta** puede usar el modelo | Consola → Bedrock → Model access | `AccessDeniedException: ... not authorized to perform bedrock:InvokeModel` |
| IAM policy | Si el **rol** puede invocar ese ARN | `infra/modules/fn` (`bedrock_model_arns`) | Igual: `AccessDeniedException` |

El mensaje de error es el mismo, por eso conviene probar con el CLI primero: si
el CLI funciona y la Lambda no, el problema es IAM.

---

## 3. ARNs: el detalle que rompe todo

La policy del rol apunta a un ARN concreto. Hay dos formas y **no son
intercambiables**:

```hcl
# Modelo directo (lo que usa CVFit por defecto)
arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-pro-v1:0
#                     ^^ sin account id

# Perfil de inferencia cross-region (us., eu., apac.)
arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.amazon.nova-pro-v1:0
#                     ^^ con account id
```

`infra/envs/dev/main.tf` arma el ARN automáticamente:

- `model_id = "amazon.nova-pro-v1:0"` → foundation-model (sin cuenta).
- `model_id = "us.amazon.nova-pro-v1:0"` → inference-profile (con cuenta).
- `model_id = "arn:aws:..."` → se usa tal cual.

**Ojo con los perfiles de inferencia:** además del ARN del perfil, la policy
necesita permiso sobre los modelos de las regiones de destino. En ese caso:

```hcl
# terraform.tfvars
extra_model_arns = [
  "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-pro-v1:0",
  "arn:aws:bedrock:us-west-2::foundation-model/amazon.nova-pro-v1:0",
]
```

Para el alcance de CVFit no hace falta: usamos el modelo directo en una región.

---

## 4. Precios (us-east-1, por millón de tokens)

| Modelo | Entrada | Salida | Costo por consulta* |
|---|---|---|---|
| Nova Pro | $0,80 | $3,20 | **$0,0042** |
| Nova Lite | $0,06 | $0,24 | $0,0003 |
| Claude Haiku | $1,00 | $5,00 | $0,0061 |

\* 1.600 tokens de entrada + 900 de salida, que es lo que mide CVFit.

Palancas de ahorro, en orden de impacto:

1. **Modelo** — es el 98% del costo. Nova Lite cuesta 13× menos.
2. **Tope de salida** — `max_output_tokens = 2200`; el CV adaptado usa ~900.
3. **Límite de entrada** — 10.000 caracteres de CV, 6.000 de oferta.
4. **Prompt caching** — no aplica acá: el system prompt es chico y cambia el
   contenido en cada request. Sí aplicaría en un chat multi-turno.
5. **Batch inference** — 50% de descuento, pero es asíncrono (no sirve para una
   respuesta en pantalla).

Los precios se configuran en `terraform.tfvars` y se usan para calcular el
`cost_usd` que muestra la pantalla. Si cambian, se actualizan ahí.

---

## 5. Errores comunes

| Error | Causa | Solución |
|---|---|---|
| `AccessDeniedException` | Model access apagado **o** ARN de la policy incorrecto | Sección 1 y 3 |
| `ResourceNotFoundException` | `modelId` mal escrito o modelo no disponible en esa región | `list-foundation-models` en la región correcta |
| `ValidationException` | `maxTokens` fuera de rango, formato del body inválido | Revisar `inferenceConfig` en `lambda/index.js` |
| `ThrottlingException` | Se superó el TPS/TPM del modelo | Reintentar con backoff; subir cuota |
| `ModelNotReadyException` | Modelo recién habilitado | Esperar y reintentar |
| `ExpiredTokenException` (solo CLI) | Sesión de `aws login` vencida | `aws login --profile ajlg` |

**Importante:** la sesión del CLI vence, pero **la Lambda no usa tu sesión**: usa
su rol de IAM. Si el CLI falla y la app funciona, es normal.

---

## 6. Cuotas

Cada modelo tiene un límite de requests y tokens por minuto **por región y por
cuenta**. Para una demo con throttling de 3 req/s no se nota, pero en una
presentación con 40 personas escaneando un QR, sí.

- Consola: **Service Quotas** → **Amazon Bedrock** → buscar "Nova Pro".
- Para CVFit: 3 req/s = 180 req/min, muy por debajo del default.
- Si aparece `429`, el throttle de **API Gateway** actúa antes que el de Bedrock:
  revisar `throttle_rate` en `terraform.tfvars`.

---

## 7. Privacidad

- Bedrock **no entrena** modelos con los datos del cliente.
- CVFit **no guarda** el CV: no hay DynamoDB, no hay S3 de escritura, y los logs
  solo registran largos, tokens y duración.
- **No actives "Model invocation logging"** en Bedrock: guarda los prompts y las
  respuestas completas en S3/CloudWatch. Es útil para depurar, incompatible con
  la promesa de privacidad de esta app.
- El CV viaja por HTTPS hasta API Gateway y de ahí a Bedrock por la red de AWS.

---

## 8. Monitoreo de costo

CVFit publica su propio costo con **EMF (Embedded Metric Format)**: la Lambda
escribe una línea de log con `_aws.CloudWatchMetrics` y CloudWatch la convierte
en la métrica `CVFit / CostUsd` sin llamar a `PutMetricData` ni pedir permisos de
escritura de métricas.

- Dimensión: `Function = cvfit-dev-api`.
- `Sum` de la métrica = costo acumulado en USD.
- `SampleCount` = cantidad de consultas (una por línea de log).
- `GET /stats` la lee con `GetMetricStatistics` (últimos 30 días).

Ver la métrica por CLI:

```powershell
aws cloudwatch get-metric-statistics --region us-east-1 `
  --namespace CVFit --metric-name CostUsd `
  --dimensions Name=Function,Value=cvfit-dev-api `
  --start-time (Get-Date).AddDays(-1).ToString("s") `
  --end-time (Get-Date).ToString("s") `
  --period 86400 --statistics Sum SampleCount
```

Métricas nativas del modelo, namespace `AWS/Bedrock`, dimensión `ModelId`:

- `Invocations` — cantidad de llamadas.
- `InputTokenCount` / `OutputTokenCount` — consumo real.
- `InvocationLatency` — latencia (si sube, el timeout de 29 s se acerca).

Alarma mínima recomendada (opcional, no incluida en el Terraform para mantenerlo
simple):

```powershell
aws cloudwatch put-metric-alarm --alarm-name cvfit-invocations `
  --namespace AWS/Bedrock --metric-name Invocations `
  --dimensions Name=ModelId,Value=amazon.nova-pro-v1:0 `
  --statistic Sum --period 3600 --evaluation-periods 1 `
  --threshold 500 --comparison-operator GreaterThanThreshold `
  --region us-east-1
```

Y un presupuesto en **AWS Budgets** con alerta a los $5: es la red de seguridad
para que una demo no se convierta en una sorpresa.

---

## 9. Checklist antes de la demo

- [ ] `aws bedrock-runtime converse` responde (candado 1 abierto).
- [ ] `terraform apply` sin cambios pendientes.
- [ ] `Invoke-RestMethod $health_url` devuelve `{ ok: true }`.
- [ ] La página abre desde la URL de S3 y el botón responde.
- [ ] CV y oferta de demo guardados en un archivo para pegar sin tipear.
- [ ] Captura de pantalla de una respuesta buena, por si la red del aula falla.
