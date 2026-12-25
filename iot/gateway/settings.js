const fs = require('fs');
const path = require('path');

const repo = path.resolve(__dirname, '..', '..');
const defaults = {
    GW_ID: 'pi-01',
    GW_MQTT_HOST: 'localhost',
    GW_MQTT_PORT: '8883',
    GW_CA_FILE: path.join(repo, 'tools', 'certs', 'ca.crt'),
    GW_AUTO_IRRIGATION: 'true'
};
for (const [name, value] of Object.entries(defaults)) {
    if (!process.env[name]) process.env[name] = value;
}
const gatewayId = process.env.GW_ID;
if (!process.env.GW_MQTT_USER) process.env.GW_MQTT_USER = gatewayId;
process.env.GW_CLIENT_ID = `${gatewayId}-gateway`;
process.env.GW_COMMAND_TOPIC = `greenpilot/${gatewayId}/down/cmd`;

// Several gateways (one per greenhouse) can run on the same PC: start-gateway.ps1 -GatewayId pi-02 -Port 1881.
// Each extra gateway gets its own copy of the flows (hence its own credentials file) and its own context store
// (offline buffer, configuration, last readings), so two gateways never share a broker login or a buffer.
// The copy is refreshed from flows.json at every start: edit the flows from the pi-01 gateway.
const isDefaultGateway = gatewayId === defaults.GW_ID;
const flowFile = isDefaultGateway ? 'flows.json' : `flows-${gatewayId}.json`;
if (!isDefaultGateway) fs.copyFileSync(path.join(__dirname, 'flows.json'), path.join(__dirname, flowFile));

// Node-RED does not read credentials from environment variables, so the broker login is written here at each start.
// Node-RED reads it from <flow file>_cred.json.
const credentials = { broker: { user: process.env.GW_MQTT_USER, password: process.env.GW_MQTT_PASSWORD } };
fs.writeFileSync(path.join(__dirname, flowFile.replace(/\.json$/, '_cred.json')), JSON.stringify(credentials, null, 4));

// The Thing Description names the greenhouse of this gateway (the file itself describes greenhouse-01).
const thingDescription = require('./things/esp32-node.json');
const siteId = process.env.GW_SITE_ID;
if (siteId) {
    thingDescription.id = `urn:greenpilot:${siteId}:esp32-node`;
    thingDescription.description = thingDescription.description.replace('greenhouse-01', siteId);
}

module.exports = {
    uiPort: Number(process.env.GW_HTTP_PORT || 1880),
    flowFile,
    flowFilePretty: true,
    credentialSecret: false,
    contextStorage: {
        default: {
            module: 'localfilesystem',
            config: { base: isDefaultGateway ? 'context' : `context-${gatewayId}` }
        }
    },
    functionGlobalContext: {
        thingDescription
    },
    logging: {
        console: { level: 'info', metrics: false, audit: false }
    },
    editorTheme: {
        projects: { enabled: false },
        tours: false
    }
};
