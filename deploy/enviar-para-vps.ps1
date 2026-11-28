# Envia o painel do seu PC para a VPS e instala (ou atualiza, mantendo os dados).
# Uso (PowerShell, dentro da pasta do projeto):
#   .\deploy\enviar-para-vps.ps1 -Ip 123.45.67.89
#   .\deploy\enviar-para-vps.ps1 -Ip 123.45.67.89 -Dominio track.seusite.com
# A senha da VPS sera pedida pelo proprio ssh (digite voce mesmo).
param(
  [Parameter(Mandatory = $true)][string]$Ip,
  [string]$Dominio = "",
  [string]$Usuario = "root"
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$tmp = Join-Path $env:TEMP "painel-deploy"
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$tmp\painel\deploy" | Out-Null
Copy-Item "$root\server.js", "$root\package.json", "$root\marca.json" "$tmp\painel\"
Copy-Item -Recurse "$root\lib", "$root\public", "$root\scripts" "$tmp\painel\"
# garante quebras de linha Unix no script de instalacao
$sh = [IO.File]::ReadAllText("$root\deploy\instalar-vps.sh").Replace("`r`n", "`n")
[IO.File]::WriteAllText("$tmp\painel\deploy\instalar-vps.sh", $sh)

Write-Host ">> Enviando arquivos para $Usuario@$Ip ..."
ssh "${Usuario}@${Ip}" "rm -rf /tmp/painel"
scp -r "$tmp\painel" "${Usuario}@${Ip}:/tmp/"
Write-Host ">> Instalando na VPS ..."
ssh -t "${Usuario}@${Ip}" "sudo bash /tmp/painel/deploy/instalar-vps.sh $Dominio"
Remove-Item -Recurse -Force $tmp
