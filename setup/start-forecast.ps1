# Starts the gateway's soil-moisture forecasting service (iot/edge-ml/forecast_service.py).
# Start the gateway first (start-gateway.ps1). Needs Python 3 (standard library only).
# Other options are passed through, e.g.: start-forecast.ps1 --every 30
# Forecast for another greenhouse's gateway: start-forecast.ps1 -GatewayId pi-02 -Port 1881
#   (its own state folder, so the two services never mix their reading histories).
[CmdletBinding(PositionalBinding = $false)]
param(
    [string]$GatewayId,
    [int]$Port = 1880,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ServiceArgs
)
$Root = Split-Path -Parent $PSScriptRoot
. "$PSScriptRoot\env.ps1"
$service = Join-Path $Root "iot\edge-ml\forecast_service.py"
$env:GW_LOCAL_URL = "http://localhost:$Port"
if ($GatewayId -and $GatewayId -ne $MqttGatewayUser) {
    $env:GW_FORECAST_STATE = Join-Path $Root "iot\edge-ml\state-$GatewayId"
}
Write-Host "Forecast service -> gateway $env:GW_LOCAL_URL"
if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 $service @ServiceArgs
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    & python $service @ServiceArgs
} else {
    throw "Python 3 not found. Install it from https://www.python.org/downloads/ (tick 'Add python.exe to PATH')."
}
