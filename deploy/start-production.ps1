param(
  [Parameter(Mandatory=$true)][string]$PublicOrigin,
  [Parameter(Mandatory=$true)][string]$DataDir
)
$ErrorActionPreference = 'Stop'
if (-not [System.IO.Path]::IsPathRooted($DataDir)) { throw 'DataDir must be an absolute path' }
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$env:NODE_ENV = 'production'
$env:PUBLIC_ORIGIN = $PublicOrigin
$env:TRUSTED_PROXY = '127.0.0.1'
$env:HOST = '127.0.0.1'
$env:PORT = '8787'
$env:DATA_DIR = $DataDir
& $node (Join-Path $PSScriptRoot '..\server.mjs')
exit $LASTEXITCODE
