# Carga las credenciales temporales de 'aws login' como variables de entorno.
#
# Por que: el provider de Terraform (AWS SDK for Go) no lee el cache de
# 'aws login' igual que el CLI, asi que con profile = "ajlg" falla con
# "No valid credential sources found". Exportando las credenciales a variables
# de entorno, Terraform las toma sin tocar el perfil.
#
# Uso (importante el punto del principio, para que afecte a la sesion actual):
#   . .\scripts\aws-creds.ps1
#   . .\scripts\aws-creds.ps1 -Profile otro-perfil
#
# Las credenciales duran ~12 h. Si terraform falla con ExpiredToken, volver a
# correr 'aws login --profile ajlg' y despues este script.

param(
    [string]$Profile = "ajlg"
)

$raw = aws configure export-credentials --profile $Profile 2>$null

if (-not $raw) {
    Write-Error "No se pudieron leer credenciales del perfil '$Profile'. Corre: aws login --profile $Profile"
    return
}

try {
    $creds = $raw | ConvertFrom-Json
} catch {
    Write-Error "La salida de 'aws configure export-credentials' no es JSON valido."
    return
}

$env:AWS_ACCESS_KEY_ID     = $creds.AccessKeyId
$env:AWS_SECRET_ACCESS_KEY = $creds.SecretAccessKey
$env:AWS_SESSION_TOKEN     = $creds.SessionToken

$expira = if ($creds.Expiration) { $creds.Expiration } else { "desconocido" }
Write-Host "Credenciales cargadas (perfil: $Profile). Expiran: $expira" -ForegroundColor Green
