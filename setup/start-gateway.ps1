# Starts the Node-RED gateway that plays the Raspberry Pi: editor and local API on http://localhost:<Port> (1880).
# Start Mosquitto first (start-mosquitto.ps1). Needs Node.js.
# Against a deployed server: -MqttHost mqtt.<domain> -CaFile <ca.crt copied from the server> -Password <gateway password>
# Another greenhouse on the same PC (one gateway per greenhouse), in its own window:
#   start-gateway.ps1 -GatewayId pi-02 -Port 1881
#   The broker account comes from $MqttGateways (setup\env.ps1, created by make-mqtt-auth.ps1); the greenhouse must
#   exist with gateway id pi-02 (Back Office > Sites). -SiteId only names the greenhouse in the Thing Description
#   (default: pi-02 -> greenhouse-02).
param(
    [string]$MqttHost = "localhost",
    [string]$CaFile,
    [string]$Password,
    [string]$GatewayId,
    [int]$Port = 1880,
    [string]$SiteId
)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\env.ps1"
if (-not $GatewayId) { $GatewayId = $MqttGatewayUser }
if ($GatewayId -notmatch '^[A-Za-z0-9_-]+$') { throw "Invalid gateway id '$GatewayId' (letters, digits, - and _ only)." }
if (-not $Password) {
    $Password = $MqttGateways[$GatewayId]
    if (-not $Password) {
        throw "No development password for gateway '$GatewayId': add it to `$MqttGateways in setup\env.ps1, run make-mqtt-auth.ps1 and restart Mosquitto, or pass -Password."
    }
}
if (-not $SiteId) { $SiteId = if ($GatewayId -match '^pi-(\d+)$') { "greenhouse-$($Matches[1])" } else { $GatewayId } }

$env:GW_ID            = $GatewayId
$env:GW_MQTT_USER     = $GatewayId
$env:GW_MQTT_PASSWORD = $Password
$env:GW_MQTT_HOST     = $MqttHost
$env:GW_MQTT_PORT     = "8883"
$env:GW_CA_FILE       = if ($CaFile) { (Resolve-Path $CaFile).Path } else { "$Certs\ca.crt" }
$env:GW_HTTP_PORT     = "$Port"
$env:GW_SITE_ID       = $SiteId

Write-Host "Gateway $GatewayId (greenhouse $SiteId), broker ${MqttHost}:8883"
Write-Host "  editor and local API: http://localhost:$Port   field node: ws://localhost:$Port/ws/esp32"
Set-Location "$Root\iot"
if (-not (Test-Path "node_modules")) { npm install }
npm run gateway
