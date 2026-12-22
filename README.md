# CVFit

[![CI](https://github.com/andres-lopez-g/cvfit/actions/workflows/ci.yml/badge.svg)](https://github.com/andres-lopez-g/cvfit/actions/workflows/ci.yml)
[![Deploy](https://github.com/andres-lopez-g/cvfit/actions/workflows/deploy.yml/badge.svg)](https://github.com/andres-lopez-g/cvfit/actions/workflows/deploy.yml)

Pegás tu CV y la oferta de trabajo, y la app te devuelve:

| Salida | Qué es |
|---|---|
| **CV adaptado** | El mismo CV, reordenado y reescrito con el vocabulario de la oferta |
| **Match + faltantes** | Score 0–100 y las palabras clave que la oferta pide y el CV no tiene |
| **Tip de entrevista** | Un consejo concreto, **máximo 200 caracteres**, validado en el backend |

Regla de oro: **no inventa experiencia**. Solo reordena y reformula hechos que ya
están en el CV; lo que falta va a `missing_keywords`.

## Interfaz

- **Tema claro, oscuro o del sistema**, guardado en `localStorage` y aplicado antes
  del primer paint para que no haya destello.
- **CV por texto o PDF**: se puede pegar, subir o **arrastrar** el archivo sobre la caja.
- **Borrador opt-in**: el interruptor "Recordar en este dispositivo" guarda CV y
  oferta en el navegador. Apagado (por defecto) no se escribe nada en disco.
- **Resultado legible**: anillo de match con nivel, faltantes copiables con un clic,
  pestañas CV / Cambios, descarga en `.md` y `.txt`.
- **Accesibilidad**: foco visible, `aria-live` en el estado y el resultado, pestañas
  navegables con flechas, respeto por `prefers-reduced-motion` y contraste AA
  (Lighthouse 100 en accesibilidad, buenas prácticas y SEO).
- Atajos: `Ctrl/Cmd + Enter` ejecuta. En móvil los controles pasan a ancho completo.

## Arquitectura

```
Navegador
  │  HTTPS (TLS 1.2+)
  ▼
CloudFront (CDN + HTTPS)  ──OAC──►  S3 privado (index.html, styles.css, app.js, config.js)
  │
  ├─ POST /adapt  { cv, job } ──┐
  └─ GET  /stats  (costos) ─────┤
                                ▼
                    API Gateway (HTTP API, 3 req/s)
                                │  AWS_PROXY
                                ▼
                    Lambda (Node 22, 512 MB, 29 s)
                       │                      │
                   Converse           GetMetricStatistics
                       ▼                      ▼
            Bedrock (Nova Pro)      CloudWatch (métrica CostUsd + alarmas)
```

Además: **SNS + AWS Budgets** (avisos al 80 % / 100 % del presupuesto mensual) y alarmas de errores/throttles de Lambda y 5xx de API Gateway.

| Endpoint | Qué hace | Gasta tokens |
|---|---|---|
| `GET /health` | Verifica el deploy | No |
| `GET /stats` | Consultas, costo total, promedio y proyección mensual | No |
| `POST /adapt` | Adapta el CV a la oferta | Sí (~$0,001 texto · ~$0,008 PDF) |

## Modo PDF

El CV se puede pegar como texto **o** subir como PDF (máx. **3,5 MB**). El PDF
viaja en base64 dentro del body y la Lambda lo pasa a Bedrock como bloque
`document`; Nova Pro lo lee con visión, así que también funcionan los PDFs
escaneados.

```json
POST /adapt
{ "cvPdf": "<base64>", "cvPdfName": "cv.pdf", "job": "..." }
```

El límite de 3,5 MB no es arbitrario: en base64 ocupa ~4,7 MB y una Lambda
síncrona acepta 6 MB de payload. El recorrido completo, con la aritmética de
tamaños y el costo por página, está en [`docs/PDF.md`](docs/PDF.md).

Sin base de datos: el CV es un dato sensible y no se persiste ni se loguea.

```
cvfit/
  infra/bootstrap/       backend remoto + rol OIDC de GitHub Actions
  infra/modules/site/    bucket S3 privado + CloudFront (OAC, HTTPS y headers de seguridad)
  infra/modules/fn/      Lambda + rol IAM (bedrock:InvokeModel sobre UN modelo)
  infra/modules/api/     HTTP API + rutas + CORS + throttling
  infra/modules/observability/  SNS + alarmas CloudWatch + AWS Budget
  infra/envs/dev/        root module
  lambda/index.js        handler de la funcion (CommonJS, sin dependencias)
  lambda/core.js         logica pura testeable (parseo, normalizacion, guardarrail)
  tests/                 tests unitarios y del handler con `node --test`
  evals/                 casos + harness de evaluacion (--mock offline o API real)
  web/                   frontend estatico, sin build
  docs/BEDROCK.md        guia de Bedrock: model access, errores, cuotas, costos
```

## Componentes y cómo interactúan

### Quién hace qué

| Componente | Dónde vive | Qué hace | Con quién habla |
|---|---|---|---|
| **CloudFront + S3 (sitio)** | `modules/site` | Sirve `index.html`, `styles.css` y `app.js` por HTTPS. El bucket es privado: solo CloudFront lo lee vía Origin Access Control, con TLS 1.2+ y cabeceras de seguridad. | Navegador (HTTPS) |
| **`config.js`** | `envs/dev` | Archivo generado por Terraform con las URLs reales de la API. Es el único puente entre frontend y backend. | Navegador |
| **Navegador (`app.js`)** | `web/` | UI, contadores, validación de tamaño, base64 del PDF, `fetch`, render del resultado. | CloudFront (se carga) · API Gateway (consulta) |
| **API Gateway** | `modules/api` | Recibe HTTP, aplica CORS y throttling (3 req/s), enruta a la Lambda. No sabe nada del CV. | Navegador (entrada) · Lambda (invocación) |
| **Lambda** | `modules/fn` | Valida la entrada, arma el prompt, llama a Bedrock, normaliza la salida, aplica el guardarraíl y publica el costo. | Bedrock · CloudWatch |
| **Bedrock / Nova Pro** | Servicio AWS | Lee el CV (texto o PDF) y la oferta, y devuelve el JSON con las cinco salidas. | Solo la Lambda |
| **CloudWatch** | Servicio AWS | Guarda los logs (sin datos personales) y la métrica `CVFit/CostUsd` que alimenta la tabla. | Lambda (escribe por EMF, lee en `/stats`) |
| **Rol IAM** | `modules/fn` | Permite invocar **un** modelo, escribir en su log group y leer métricas. Nada más. | Lambda |
| **Terraform** | `infra/` | Crea todo lo anterior y lo puede borrar entero. | AWS |

### Los cinco recorridos

**1. Cargar la página** (no toca Lambda ni Bedrock)

```
navegador ──GET──► S3: index.html
                  ├─ styles.css
                  ├─ app.js
                  └─ config.js   ← generado por Terraform
                        │
                        └─► app.js lee apiUrl y statsUrl
```

Si Bedrock estuviera caído, la página igual carga y muestra la tabla de costos.

**2. Consulta en modo texto**

```
app.js ──POST /adapt {cv, job}──► API Gateway ──► Lambda
                                                   │ Converse
                                                   ▼
                                              Bedrock (Nova Pro)
                                                   │ JSON
                                                   ▼
app.js ◄──200 {score, cv, changes, tip, meta}── Lambda
```

1. `app.js` valida largos y hace `fetch`.
2. API Gateway aplica CORS y throttling, y pasa el evento (payload v2).
3. La Lambda valida, arma el system prompt y los delimitadores `<<<OFERTA>>>` / `<<<CV>>>`.
4. `ConverseCommand` a Nova Pro (`temperature 0.1`, `maxTokens 2200`).
5. La Lambda extrae el JSON, lo normaliza, recorta el tip a 200 caracteres y compara los faltantes contra el CV (guardarraíl).
6. Publica el costo en el log (formato EMF) y devuelve `meta` con tokens y USD.

**3. Consulta en modo PDF**

Igual que la anterior, con dos diferencias: el body lleva `cvPdf` en base64 y el contenido del mensaje es `[document, text]` en vez de `[text]`. El guardarraíl se saltea porque no hay texto contra el cual comparar. Detalle completo en [`docs/PDF.md`](docs/PDF.md).

**4. Tabla de costos**

```
app.js ──GET /stats──► API Gateway ──► Lambda ──GetMetricStatistics──► CloudWatch
                                          ◄── Sum + SampleCount ──────┘
```

La Lambda suma el costo (`Sum`) y las consultas (`SampleCount`) de los últimos 30 días, cuenta los días UTC con actividad y proyecta el mes. **No hay base de datos**: la serie temporal la guarda CloudWatch.

**5. Deploy**

```
terraform apply
  1. module.site   → bucket privado + CloudFront + subida de web/
  2. module.fn     → zip de lambda/ + rol IAM + log group
  3. module.api    → usa el invoke_arn de fn y el origin HTTPS de site
  4. aws_s3_object.config → sube config.js con la URL de la API
  5. module.observability → SNS + alarmas CloudWatch + AWS Budget
```

### Por qué `config.js` se sube al final

Hay una dependencia circular si se hace "natural":

- `site` necesitaría la URL de la API para escribir `config.js`.
- `api` necesita el **origen del sitio** para configurar CORS.

Terraform no permite ciclos entre módulos. La solución: el módulo `site` solo sube los archivos estáticos, y el objeto `config.js` se crea en el root module **después** de que existen `site` y `api`. Así el grafo queda acíclico:

```
module.site ──(origin)──────────────────► module.api
     ▲                                        ▲
     │ bucket_name                            │ invoke_arn
     │                                        │
aws_s3_object.config ◄──────────────── module.fn
```

### Si algo falla

| Falla | Síntoma | Componente responsable |
|---|---|---|
| Bucket mal configurado | 403 o `AccessDenied` al abrir la URL | `modules/site` (bucket policy / OAC) |
| `config.js` desactualizado | El botón falla con "falta config.js" o llama a una URL vieja | `aws_s3_object.config` o caché de CloudFront (crear invalidación) |
| CORS mal configurado | El navegador bloquea el `fetch`, la API responde bien por `curl` | `modules/api` (allow_origins) |
| Throttling | `429` en ráfaga | `modules/api` (rate/burst) |
| Modelo no habilitado | `502` "el modelo no está habilitado" | Cuenta AWS (Model access) |
| Rol sin permiso | `502` igual al anterior, pero el CLI funciona | `modules/fn` (ARN del modelo) |
| Lambda > 29 s | `503` de API Gateway | Prompt o tamaño del PDF |
| CloudWatch con retraso | La tabla muestra datos de hace un minuto | CloudWatch (no es un bug) |

## Requisitos

- Terraform >= 1.10
- AWS CLI v2 autenticado (`aws login --profile ajlg`)
- Permisos para crear S3, CloudFront, Lambda, API Gateway, IAM, CloudWatch Logs, SNS y Budgets
- Node.js 22+ solo si querés correr tests/evals en local

## Paso 0 — Habilitar el modelo en Bedrock

**Terraform no habilita modelos.** Si el modelo no está habilitado en la cuenta,
la Lambda falla con `AccessDeniedException` aunque el rol esté perfecto.

```powershell
# 1. Verificar que el modelo existe en la region
aws bedrock list-foundation-models --region us-east-1 --by-provider amazon `
  --query "modelSummaries[?contains(modelId,'nova')].modelId" --output table

# 2. Probar una invocacion real (no cuesta nada perceptible)
aws bedrock-runtime converse --region us-east-1 --model-id amazon.nova-pro-v1:0 `
  --messages '[{\"role\":\"user\",\"content\":[{\"text\":\"Responde solo: ok\"}]}]' `
  --inference-config '{\"maxTokens\":10}'
```

Si el paso 2 falla con `AccessDeniedException`: consola de AWS → **Bedrock** →
**Model access** → habilitar **Amazon Nova Pro**. Detalle completo, cuotas y
errores en [`docs/BEDROCK.md`](docs/BEDROCK.md).

## Paso 1 — Configurar credenciales y variables

`aws login` deja las credenciales en un cache que el CLI entiende pero el
provider de Terraform no. El script las exporta como variables de entorno:

```powershell
# desde la raiz del proyecto (cvfit/), con el punto adelante
. .\scripts\aws-creds.ps1
```

Ese script toma el perfil `ajlg`; para otro perfil: `. .\scripts\aws-creds.ps1 -Profile otro`.
Las credenciales duran ~12 h: si Terraform falla con `ExpiredToken`, volver a
correr `aws login --profile ajlg` y el script.

Después, las variables:

```powershell
cd infra/envs/dev
Copy-Item terraform.tfvars.example terraform.tfvars
```

`terraform.tfvars` trae `project`, `region` y `owner`. `aws_profile` queda vacío a
propósito: con variables de entorno cargadas, un perfil explícito haría que
Terraform las ignore. Solo completalo si usás credenciales estáticas en
`~/.aws/credentials`.

## Paso 2 — Estado remoto (opcional)

Sin esto, Terraform usa estado local. Para el backend en S3:

```powershell
cd ../../bootstrap
terraform init
terraform apply          # crea bucket + tabla de locks + rol OIDC de GitHub Actions
terraform output -raw backend_hcl > ..\envs\dev\backend.hcl
terraform output -raw github_actions_role_arn   # guardar como secret AWS_DEPLOY_ROLE_ARN
cd ../envs/dev
Copy-Item backend.tf.example backend.tf
terraform init -backend-config=backend.hcl
```

El mismo `terraform apply` del bootstrap crea el provider OIDC de GitHub y el rol
`cvfit-github-deploy`, que solo confía en pushes a `main` de `andres-lopez-g/cvfit`
y tiene permisos acotados a recursos `cvfit-*` (ver `infra/bootstrap/github_oidc.tf`).
Si la cuenta ya tiene el provider OIDC de GitHub, aplicar con
`-var create_github_oidc_provider=false -var github_oidc_provider_arn=<arn>`.

## Paso 3 — Desplegar

```powershell
cd infra/envs/dev
terraform init
terraform plan
terraform apply
```

Al final:

```
site_url  = "https://d111111abcdef8.cloudfront.net/"
adapt_url = "https://abc123.execute-api.us-east-1.amazonaws.com/adapt"
cloudfront_distribution_id = "E1234567890ABC"
```

Abrí `site_url` en el navegador (HTTPS). `config.js` se genera con la URL real de
la API. Si cambiás archivos de `web/` y ya existía un deploy, Terraform actualiza
los objetos en S3 pero CloudFront puede servir la versión anterior: invalidá la
caché con:

```bash
aws cloudfront create-invalidation --distribution-id <id> --paths "/*"
```

El workflow de deploy hace esa invalidación automáticamente.

## Probar la API sin el frontend

```powershell
$health = terraform output -raw health_url
Invoke-RestMethod $health

$adapt = terraform output -raw adapt_url
$body = @{
  cv  = "Juan Perez. Desarrollador backend. 3 anos con Node.js y AWS. Terraform y Docker."
  job = "Buscamos Backend Developer con Node.js, AWS, Terraform y Kubernetes."
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri $adapt -ContentType "application/json" -Body $body
```

## Tests y evals

Sin dependencias externas (Node 22+ trae `node:test` y `fetch`):

```bash
# 14 tests unitarios + handler (con AWS SDK stubbeado)
node --test tests/*.test.js

# Eval offline: valida esquema, guardarraíl y reparación sin gastar tokens
node evals/run.mjs --mock

# Eval real contra la API desplegada (6 casos, ≈ $0,02 en total con Nova Pro)
EVAL_API_URL="$(terraform output -raw adapt_url | sed 's#/adapt$##')" \
  node evals/run.mjs --json evals/report.json
```

Los tests cubren validación de entrada, PDF, costo, errores de Bedrock, el
guardarraíl anti-invención y que los logs no incluyan el CV. El harness de
`evals/` reporta por caso: esquema válido, fabricaciones detectadas, recall de
`missing_keywords` esperados, latencia (p50/p95) y costo. El umbral de recall se
ajusta con `--min-recall` (default 0.75).

## CI/CD con GitHub Actions y OIDC

- **`ci.yml`** (push/PR): `node --test tests/*.test.js`, `evals/run.mjs --mock`,
  `terraform fmt -check -recursive` y `terraform validate` de `dev` y `bootstrap`.
- **`deploy.yml`** (push a `main` o manual): asume el rol `cvfit-github-deploy`
  por **OIDC** (sin llaves de AWS de larga vida), corre `terraform init/plan/apply`
  contra el state remoto e invalida CloudFront.

Configuración única en GitHub (Settings → Secrets and variables → Actions):

| Tipo | Nombre | Valor |
|---|---|---|
| Secret | `AWS_DEPLOY_ROLE_ARN` | `terraform output -raw github_actions_role_arn` de `infra/bootstrap` |
| Variable | `TF_STATE_BUCKET` | `terraform output -raw state_bucket` de `infra/bootstrap` |
| Variable | `TF_LOCK_TABLE` | `terraform output -raw lock_table` de `infra/bootstrap` |
| Variable | `TF_STATE_KEY` (opcional) | default `cvfit/dev/terraform.tfstate` |
| Variable | `AWS_REGION` (opcional) | default `us-east-1` |
| Variable | `CVFIT_ALERT_EMAIL` (opcional) | email para alertas |

Mientras `TF_STATE_BUCKET` no esté configurado, el job `deploy` se omite (no falla)
y solo corre CI.

## Alertas y presupuesto

`modules/observability` crea un topic SNS `${project}-${environment}-alerts`,
suscripción por email opcional, alarmas de **errores y throttles** de Lambda y
**5xx** de API Gateway, y un **AWS Budget mensual** (a nivel de cuenta) con avisos
al 80 % (actual) y 100 % (proyectado). Se configura en `terraform.tfvars`:

```hcl
alert_email        = "tu@email.com"
monthly_budget_usd = 10
```

Sin `alert_email`, las alertas quedan publicadas en SNS pero no hay suscriptor
(útil si preferís engancharlas después a Slack/PagerDuty).

## Logs

```powershell
aws logs tail (terraform output -raw log_group) --follow --region us-east-1
```

Los logs tienen largo de entrada, tokens, costo y duración. **No** tienen el CV.

## Costos

Por consulta (≈1.600 tokens de entrada + 900 de salida, Nova Pro):

| Concepto | Precio | Costo |
|---|---|---|
| Entrada | $0,80 / M | $0,0013 |
| Salida | $3,20 / M | $0,0029 |
| **Total** | | **≈ $0,004** |

Con 1.000 consultas al mes: **≈ $4,30**, de los cuales $4,20 son Bedrock. La
infraestructura (S3 + API Gateway + Lambda + Logs) queda por debajo de $0,10.

El costo real de cada consulta se calcula en la Lambda y se muestra en la
pantalla (`meta.cost_usd`).

## Tabla de costos en pantalla

La app muestra abajo una tabla con **datos reales, no estimados por el modelo**:

| Consultas | Costo total | Promedio por consulta | Proyección mensual |
|---|---|---|---|
| 12 | $0,0418 | $0,003483 | $1,25 / mes |

Cómo funciona, sin base de datos:

1. La Lambda escribe **una línea de log en formato EMF** (Embedded Metric Format)
   con `CostUsd`. CloudWatch la convierte en métrica sola: no hace falta
   `PutMetricData` ni permisos extra de escritura.
2. `GET /stats` lee esa métrica con `GetMetricStatistics` (últimos 30 días) y
   devuelve `Sum` (costo) y `SampleCount` (cantidad de consultas).
3. La proyección mensual es `total / días con actividad × 30`.

Dos detalles que sorprenden:

- **CloudWatch tarda ~1 minuto** en publicar la métrica. Si acabás de consultar,
  el botón "Actualizar" puede no mostrarla todavía.
- Los datapoints se alinean a la medianoche UTC, así que la proyección usa
  *días con actividad*, no la diferencia entre timestamps.

Costo de la métrica: 1 métrica custom (~$0,30/mes, dentro del free tier de 10
métricas). No se publican tokens ni latencia como métricas para no multiplicar
ese costo: esos datos quedan en el log.

## Cambiar de modelo

```hcl
# terraform.tfvars
model_id                 = "amazon.nova-lite-v1:0"
price_input_per_million  = 0.06
price_output_per_million = 0.24
```

```powershell
terraform apply
```

La policy de IAM se regenera con el ARN del modelo nuevo. Si el modelo es un
perfil de inferencia (`us.amazon.nova-pro-v1:0`), ver la sección de
`docs/BEDROCK.md` sobre ARNs.

## Destruir

```powershell
terraform destroy
```

El bucket del sitio tiene `force_destroy = true` para que no queden objetos
huérfanos. El bucket de estado (si usaste bootstrap) **no** se borra.

## Troubleshooting

| Síntoma | Causa | Solución |
|---|---|---|
| `AccessDeniedException` en los logs | Modelo no habilitado en la cuenta | Paso 0 |
| `AccessDeniedException` con el modelo habilitado | ARN de la policy no coincide (región o perfil de inferencia) | Revisar `model_arn` en `envs/dev/main.tf` |
| La página carga pero el botón falla | `config.js` no se subió o CORS bloquea | `terraform apply`; abrir desde la URL de S3, no como archivo local |
| `ERR_NAME_NOT_RESOLVED` en la URL del sitio | Bucket recién creado | Esperar 1–2 minutos (propagación DNS de S3) |
| `429` | Throttling de API Gateway | Esperar o subir `throttle_rate` |
| `502` con "respuesta inesperada" | El modelo no devolvió JSON válido | Reintentar; bajar `temperature` ya está en 0.2 |
| `No valid credential sources found` en `terraform plan` | No se corrieron las credenciales | `. .\scripts\aws-creds.ps1` |
| `A Profile was specified along with the environment variables` | `aws_profile` con valor + credenciales de entorno | Dejar `aws_profile` vacío |
| `400` al subir un PDF | Pesa más de 3,5 MB o no es un PDF real | Comprimir, o pegar el texto |
| `413` sin JSON de error | El body superó los 6 MB de Lambda | Reducir el PDF (el cliente ya corta en 3,5 MB) |
| PDF con `502` "el modelo rechazó la solicitud" | PDF con perfil CMYK o SVG | Exportar de nuevo en RGB |
