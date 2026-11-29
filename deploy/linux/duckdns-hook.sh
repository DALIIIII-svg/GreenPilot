#!/usr/bin/env bash
# certbot DNS-01 auth hook for DuckDNS: publishes CERTBOT_VALIDATION as the
# _acme-challenge TXT record, then waits until public resolvers see it.
# DuckDNS keeps one TXT per name: the next issuance simply overwrites it, so no cleanup hook is needed.
# Called by certbot: CERTBOT_DOMAIN and CERTBOT_VALIDATION are in the environment.
set -euo pipefail
. /etc/greenpilot/greenpilot.conf

: "${DUCKDNS_TOKEN:?Set DUCKDNS_TOKEN in /etc/greenpilot/greenpilot.conf}"
sub=${CERTBOT_DOMAIN%.duckdns.org}
api="https://www.duckdns.org/update?domains=$sub&token=$DUCKDNS_TOKEN"

resp=$(curl -fsS "$api&txt=$CERTBOT_VALIDATION")
[ "$resp" = OK ] || { echo "DuckDNS refused the TXT update: $resp" >&2; exit 1; }

# check through a public resolver (DoH, so no dnsutils needed on the VM)
name=_acme-challenge.$CERTBOT_DOMAIN
for _ in $(seq 1 24); do
    if curl -fsS -H 'accept: application/dns-json' \
        "https://cloudflare-dns.com/dns-query?name=$name&type=TXT" \
        | grep -qF "$CERTBOT_VALIDATION"; then exit 0; fi
    sleep 5
done
echo "TXT record for $name not visible after 2 minutes" >&2
exit 1