#!/bin/sh
# Start a built image the way it runs for real and check that it answers. Cleans up after itself.
#   scripts/check-container.sh          the "app" image, as in compose.yaml
#   scripts/check-container.sh single   the "single" image, as in fly.toml
set -eu
kind="${1:-app}"
name="shiftrun-check-$$"
port="${PORT:-8099}"
trap 'docker rm -f "$name" >/dev/null 2>&1; docker volume rm "$name" "$name-sync" >/dev/null 2>&1 || true' EXIT
# "|| true": only "app" has the second volume, and dash would report a passed check as failed.

docker volume create "$name" >/dev/null
if [ "$kind" = single ]; then
  image=shiftrun-single
  set -- -e REFRESH_HOURS=0 -v "$name:/data"
else
  image=shiftrun
  docker run --rm -v "$name:/data" "$image" python -m app.ingest synthetic >/dev/null
  set -- --read-only --tmpfs /tmp --cap-drop ALL -v "$name:/data:ro"
fi
# Made-up credentials: enough for the calendar service to start. It contacts no one by itself.
sync_key=$(openssl rand -base64 32 | tr '+/' '-_')
if [ "$kind" != single ]; then set -- "$@" -e SHIFTREACH_SYNC_DIR=/sync -v "$name-sync:/sync"; fi
docker run -d --name "$name" -p "127.0.0.1:$port:8000" -e SHIFTREACH_REQUESTS_PER_MINUTE=30 \
  -e "SHIFTREACH_SYNC_KEY=$sync_key" -e SHIFTREACH_PUBLIC_URL=https://shiftrun.example \
  -e SHIFTREACH_GOOGLE_CLIENT_ID=made-up -e SHIFTREACH_GOOGLE_CLIENT_SECRET=made-up \
  "$@" "$image" >/dev/null

url="http://127.0.0.1:$port"
for _ in $(seq 1 30); do curl -fs "$url/api/v1/health/live" >/dev/null 2>&1 && break; sleep 1; done
# The disk was empty and owned by root. The server's own user must be able to write to it.
if [ "$kind" = single ]; then
  docker exec -u shiftrun "$name" python -m app.ingest synthetic >/dev/null
fi

expect() { # what, command
  if sh -c "$2" >/dev/null 2>&1; then echo "ok   $1"; else echo "FAIL $1"; exit 1; fi
}
expect "a page opens directly" "curl -fs $url/schedule | grep -q '<div id=\"root\">'"
expect "the schedule is read" "curl -fs $url/api/v1/health | grep -q '\"is_synthetic\":true'"
expect "security headers" "curl -fsI $url/ | grep -qi '^content-security-policy:'"
expect "replies are compressed" "curl -fs -o /dev/null -D - -H 'accept-encoding: gzip' $url/ | grep -qi '^content-encoding: gzip'"
expect "developer pages are off" "test \$(curl -s -o /dev/null -w '%{http_code}' $url/openapi.json) = 404"
expect "a week is worked out" "curl -fs -H 'content-type: application/json' \
  -d '{\"plan\":{},\"start\":\"2027-01-04\"}' $url/api/v1/schedule/analyze | grep -q '\"earnings\"'"
expect "the calendar service starts and can save" "curl -fs -X POST -d '{}' \
  -H 'content-type: application/json' $url/api/v1/sync/connect/google | grep -q accounts.google.com"
expect "the server is not root" "docker top $name | grep uvicorn | grep -q '^10001 '"
expect "too many requests are refused" "for i in \$(seq 1 40); do curl -s -o /dev/null \
  -w '%{http_code} ' '$url/api/v1/stops/search?q=main'; done | grep -q 429"
expect "health is still answered" "curl -fs $url/api/v1/health/live"
expect "nothing personal in the log" "! docker logs $name 2>&1 | grep -E 'stops/search|q=main'"
echo "container ok ($kind)"
