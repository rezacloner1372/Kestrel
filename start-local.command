#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
envfile=.snapshot.local
if [ ! -f "$envfile" ]; then
    temp=$(mktemp .snapshot.local.XXXXXX)
    trap 'rm -f "$temp"' EXIT
    {
        printf 'CRM_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
        printf 'CRM_ADMIN_USER=admin\nCRM_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 16)"
    } > "$temp"
    ln "$temp" "$envfile" || test -f "$envfile"
    rm -f "$temp"
fi
# Load one dated export of the data folder as demo data; override with SNAPSHOT_DIR and SNAPSHOT_DATE.
if [ -z "${SNAPSHOT_DIR:-}" ]; then
    latest=$(ls ../raw 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort | tail -1)
    if [ -n "$latest" ]; then SNAPSHOT_DIR="../raw/$latest"; SNAPSHOT_DATE="$latest"; fi
fi
export SNAPSHOT_DIR SNAPSHOT_DATE
unset CRM_DB_PASSWORD CRM_ADMIN_USER CRM_ADMIN_PASSWORD
export CRM_SITE_ADDRESS=:80 CRM_HTTP_BIND=127.0.0.1:8088 CRM_HTTPS_BIND=127.0.0.1:8443
docker compose --env-file "$envfile" -p "${KESTREL_PROJECT:-kestrel-crm}" -f docker-compose.deploy.yml -f docker-compose.snapshot.yml up -d --build --wait --wait-timeout 240
curl -fsS http://127.0.0.1:8088/healthz >/dev/null
printf 'Kestrel CRM: http://127.0.0.1:8088\n'
sed -n '/^CRM_ADMIN_/p' "$envfile"
if command -v open >/dev/null; then open http://127.0.0.1:8088; fi
