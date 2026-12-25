# Simulated ESP32 field node, for when the Wokwi simulator is not available. Start the gateway first.
# Keys: a/z zone A +/-, s/x zone B +/-, r reservoir empty/full, t send now, q quit.
# Field node of another greenhouse: start-esp32-sim.ps1 -Port 1881 -DeviceId esp32-node-02
#   -Port: the port of that greenhouse's gateway. -DeviceId: the id registered in the Back Office (Sites), unique
#   across all greenhouses.
param(
    [int]$Port = 1880,
    [string]$DeviceId = "esp32-node"
)
$Iot = Join-Path (Split-Path -Parent $PSScriptRoot) "iot"
$env:GW_FIELD_URL = "ws://localhost:$Port/ws/esp32"
$env:GW_DEVICE_ID = $DeviceId
Write-Host "Field node $DeviceId -> gateway $env:GW_FIELD_URL"
Set-Location $Iot
if (-not (Test-Path "node_modules")) { npm install }
node simulator\esp32-sim.js
