# Cómo se convierte un PDF en una consulta a Nova Pro

Documento de referencia del modo PDF de CVFit: qué pasa con el archivo desde que
el usuario lo elige hasta que el modelo lo lee, con los números reales medidos en
este proyecto.

---

## 0. El recorrido completo

```
[1] El usuario elige cv.pdf
        │  FileReader.readAsDataURL()
        ▼
[2] data:application/pdf;base64,JVBERi0xLjQK...
        │  se corta el prefijo "data:...,"
        ▼
[3] "JVBERi0xLjQK..."  (base64, +33% de tamaño)
        │  JSON.stringify({ cvPdf, cvPdfName, job })
        ▼
[4] POST /adapt   body ~86 KB
        │  API Gateway (límite 10 MB)
        ▼
[5] Lambda (límite de payload síncrono 6 MB)
        │  validaciones: largo, tamaño, firma "%PDF-"
        ▼
[6] Buffer.from(base64, "base64")  →  bytes del PDF
        │  Converse: content = [ { document: {...} }, { text: "..." } ]
        ▼
[7] Amazon Bedrock → Nova Pro
        │  procesa texto + elementos visuales de cada página
        ▼
[8] JSON de siempre: match_score, cv_adapted, changes, missing_keywords, tip
```

La clave del diseño: **el PDF nunca se guarda en ningún lado**. Se convierte en
base64 en el navegador, viaja en el body, se decodifica en memoria de la Lambda y
se descarta al terminar la invocación.

---

## 1. El archivo en el navegador

`web/app.js`, al detectar un archivo en el input:

```js
function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1)); // sin el prefijo data:
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
```

`readAsDataURL` devuelve algo así:

```
data:application/pdf;base64,JVBERi0xLjQKJcOkw7zDtsOfCjIgMCBvYmoKPDwv...
```

El `slice(indexOf(",") + 1)` se queda solo con la parte base64. **Se descarta el
prefijo `data:application/pdf;base64,`** porque el tipo ya lo declara el bloque
`document` del paso 6; mandarlo duplicado solo suma bytes.

**Por qué base64 y no `multipart/form-data`:** el endpoint ya habla JSON, y
multipart obliga a parsear boundaries en la Lambda (o a meter un middleware). Con
base64 el body sigue siendo un JSON normal: mismo `Content-Type`, mismo contrato,
mismo parseo. El costo es el +33% de tamaño, que está acotado por el límite de
3,5 MB.

### Validaciones del lado del cliente

| Chequeo | Por qué |
|---|---|
| `file.type === "application/pdf"` | Evita mandar imágenes o `.docx` que el backend va a rechazar |
| `file.size <= 3,5 MB` | Falla rápido, sin gastar una subida ni una invocación |
| Un solo archivo | El modelo acepta hasta 5 documentos, pero el caso de uso es un CV |

Si el PDF pasa, el textarea del CV se deshabilita y aparece un chip con el nombre
y el peso. El usuario puede quitarlo con la × y volver al modo texto.

---

## 2. La aritmética del tamaño (el paso que define el límite)

Base64 codifica 3 bytes en 4 caracteres: **+33%**. Sobre eso, el JSON agrega
comillas y el campo de la oferta.

| Etapa | Tamaño | Límite del servicio |
|---|---|---|
| PDF en disco | 3,5 MB | — (lo ponemos nosotros) |
| Base64 | 4,67 MB | — |
| Body JSON completo | ~4,7 MB | **API Gateway: 10 MB** |
| | | **Lambda síncrona: 6 MB** ← el que manda |

Por eso el tope es 3,5 MB y no 4: con 4 MB el base64 queda en 5,33 MB y el JSON
roza los 5,4 MB, dejando menos de 600 KB de margen. Con 3,5 MB quedan ~1,3 MB.

Si algún día hace falta aceptar un PDF de 20 MB, la solución no es subir el
límite: es el camino por S3 (sección 9).

---

## 3. El body que viaja

```json
{
  "cvPdf": "JVBERi0xLjQKJcOkw7zDtsOfCjIgMCBvYmoKPDwvVHlwZS9QYWdlcy9LaWRzWzMgMCBSXS9Db3VudCAy...",
  "cvPdfName": "cv-andres.pdf",
  "job": "Buscamos practicante de Cloud/DevOps con AWS, Terraform, Docker y Linux..."
}
```

Medición real con el CV de prueba (64 KB en disco):

```
tamaño del body: 86 KB
```

`cvPdfName` no se usa para nada funcional: viaja para que el log y los errores
sean legibles. **No** se usa como nombre de archivo en ningún lado (no hay
archivos).

---

## 4. Validación en la Lambda

`lambda/index.js`, antes de tocar Bedrock:

```js
// 3,5 MB: en base64 son ~4,7 MB, y una Lambda sincrona acepta 6 MB de payload.
const MAX_PDF_BYTES = Number(process.env.MAX_PDF_BYTES || 3670016);

if (cvPdfBase64) {
  // 1. Se corta antes de decodificar: no gastamos memoria en algo que no entra.
  const maxBase64 = Math.ceil(MAX_PDF_BYTES / 3) * 4;
  if (cvPdfBase64.length > maxBase64) return json(400, { error: "..." });

  // 2. Decodificar.
  cvBuffer = Buffer.from(cvPdfBase64, "base64");

  // 3. Tamaño real de los bytes.
  if (cvBuffer.length > MAX_PDF_BYTES) return json(400, { error: "..." });

  // 4. Firma de archivo: todo PDF empieza con "%PDF-".
  if (cvBuffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return json(400, { error: "El archivo no parece un PDF valido." });
  }
}
```

Tres detalles que importan:

1. **El chequeo de longitud va antes de decodificar.** `Buffer.from` sobre 5 MB
   de base64 asigna ~3,7 MB de memoria para después tirarlos. Cortar antes es más
   barato y más seguro.
2. **`Math.ceil(n / 3) * 4`** es el tamaño exacto en base64 de `n` bytes. Sin
   margen: si el string lo supera, el archivo no entra.
3. **La firma `%PDF-`** distingue un PDF real de cualquier cosa renombrada. Un
   `.txt` con extensión `.pdf` se rechaza acá, no en Bedrock (donde el error
   costaría una invocación y sería más confuso).

> Nota: el límite de la Lambda síncrona es de 6 MB de **payload de invocación**,
> no del body. Un archivo que pase estas validaciones pero acerque el body a 6 MB
> falla antes de llegar al código, con un 413 de la plataforma. Por eso el tope
> del cliente es 3,5 MB y no 5,5 MB.

---

## 5. De base64 a bytes

```js
cvBuffer = Buffer.from(cvPdfBase64, "base64");
```

`Buffer` es un `Uint8Array`, que es exactamente lo que el SDK espera en
`source.bytes`. No hay archivo temporal, no hay `/tmp`, no hay S3: el PDF vive en
la memoria de la invocación (512 MB de Lambda, un CV de 64 KB).

---

## 6. El bloque `document` de Converse

Acá está la conversión real, la que entiende el modelo:

```js
const content = [];
if (cvBuffer) {
  content.push({
    document: { format: "pdf", name: "cv", source: { bytes: cvBuffer } },
  });
}
content.push({ text: buildUserPrompt(cv, job, Boolean(cvBuffer)) });

const messages = [{ role: "user", content }];
```

Comparado con el modo texto, el mensaje cambia de:

```js
// modo texto
content = [{ text: "OFERTA... CV DEL CANDIDATO:\n<<<CV\n...\nCV>>>" }]
```

a:

```js
// modo PDF
content = [
  { document: { format: "pdf", name: "cv", source: { bytes: <Buffer> } } },
  { text: "OFERTA... CV DEL CANDIDATO: es el documento PDF adjunto." },
]
```

Y el prompt de usuario se adapta: ya no incluye el bloque `<<<CV ... CV>>>`
porque el CV **es** el documento adjunto. Los delimitadores siguen protegiendo la
oferta, que sigue siendo texto que el usuario pega.

El orden importa poco para Nova, pero documento-primero es el orden que usan los
ejemplos oficiales y el que mejor funciona en la práctica.

---

## 7. Qué hace Nova con el PDF

Verificado en la documentación de Amazon Nova:

| Aspecto | Comportamiento |
|---|---|
| Tipos de documento | PDF, DOCX, DOC, XLS/XLSX, CSV, HTML, MD, TXT |
| PDF y DOCX | Se procesan como **media**: texto **y** elementos visuales (tablas, gráficos, diagramas) |
| PDFs escaneados | Funcionan: los lee con visión, sin OCR aparte |
| Documentos por request | hasta 5 |
| Tamaño (subida directa) | sin límite por archivo; **25 MB combinados** |
| Tamaño (vía S3) | hasta 2 GB combinados |
| No soportado | PDFs con perfiles CMYK o SVG; JPEG2000 y JBIG2 dentro del PDF |

En CVFit se manda **un** documento (`name: "cv"`), muy por debajo de los 5
permitidos y de los 25 MB.

---

## 8. Costo real del modo PDF (medido)

La misma oferta, dos modos:

| Modo | Tokens entrada | Tokens salida | Costo |
|---|---|---|---|
| Texto (CV de 268 caracteres) | 711 | 295 | **$0,0015** |
| PDF (CV de 2 páginas, 64 KB) | 4.293 | 1.508 | **$0,0083** |

**El PDF cuesta ~5,5× más.** No es por el tamaño del archivo: es porque las
páginas se tokenizan como imagen además de texto. Regla práctica: **entre 1.000 y
2.000 tokens por página**.

Con Nova Pro ($0,80 / M entrada, $3,20 / M salida):

```
(4.293 × 0,80 + 1.508 × 3,20) / 1.000.000 = $0,0083
```

Sigue siendo menos de un centavo por consulta. Pero si el objetivo es el costo
mínimo, el modo texto es 5 veces más barato y además es más rápido.

---

## 9. Qué se pierde en modo PDF

**El guardarraíl determinístico deja de funcionar.** En modo texto, la Lambda
compara las palabras que el modelo marcó como faltantes contra el texto del CV:

```js
const invented = cvBuffer ? [] : findFabrications(cv, parsed.cv_adapted, parsed.missing_keywords);
```

Con PDF no hay texto contra el cual comparar (el CV está en bytes), así que la
verificación queda solo en el prompt. Es una limitación consciente y está
anotada en el código.

Si hiciera falta cerrarla, hay dos caminos:

1. **Extraer el texto del PDF** en la Lambda con una librería (`pdf-parse`,
   `pdfjs-dist`) y comparar contra eso. Suma ~2 MB al paquete y ~200 ms.
2. **Doble pasada**: pedirle al modelo el CV en texto y comparar contra el
   original. Duplica el costo.

Para el alcance del proyecto, el prompt alcanza.

---

## 10. Errores y qué significan

| Respuesta | Causa | Dónde se detecta |
|---|---|---|
| `400` "El PDF supera 3 MB" | El archivo no entra | Lambda, antes de decodificar |
| `400` "El archivo no parece un PDF valido" | Firma `%PDF-` ausente | Lambda, sobre los bytes |
| `413` / `502` sin body JSON | El payload superó los 6 MB | Plataforma (Lambda), antes del código |
| `502` "El modelo rechazo la solicitud" | PDF con CMYK, SVG o un formato no soportado | Bedrock (`ValidationException`) |
| `502` "respuesta inesperada" | El modelo no devolvió JSON parseable | Lambda, al parsear |

El `413` es el único que no devuelve el JSON de error propio: lo genera AWS antes
de invocar la función. Por eso el cliente corta en 3,5 MB.

---

## 11. Por qué no S3 (y cuándo sí)

| | Base64 en el body (lo implementado) | Pre-signed URL + S3 |
|---|---|---|
| Recursos de Terraform | 0 extra | +3 (bucket, policy, lifecycle) |
| Permisos IAM extra | ninguno | `s3:GetObject` en el rol de la Lambda |
| Tamaño máximo | ~3,5 MB | 2 GB |
| Latencia | una sola llamada | subida + consulta |
| Complejidad para explicar | 1 paso | 3 pasos |
| Costo de storage | $0 | centavos, pero hay que limpiar |

Para un CV, el camino simple gana. S3 se justifica cuando el documento es grande
(un contrato de 200 páginas) o cuando hay que procesarlo de forma asíncrona.

---

## 12. Cómo probarlo

**Desde la UI:** abrir la URL del sitio → "Subir PDF" → elegir el archivo → pegar
la oferta → "Adaptar mi CV". El chip muestra el peso y el textarea queda
deshabilitado.

**Desde la API:**

```powershell
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("cv.pdf"))
$body = @{ cvPdf = $b64; cvPdfName = "cv.pdf"; job = "..." } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri $adaptUrl -ContentType "application/json" `
  -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 90
```

**Verificar que entró como PDF** (y no como texto):

```powershell
(Invoke-RestMethod ...).meta.source   # "pdf"
```

**Ver el tamaño del body antes de mandarlo:**

```powershell
"tamano del body: {0:N0} KB" -f ($body.Length / 1KB)
```
