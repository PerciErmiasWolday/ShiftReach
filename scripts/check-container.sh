#!/bin/sh
# Start the built image the way compose.yaml does and check that it answers. Cleans up after itself.
set -eu
name="shiftrun-check-$$"
port="${PORT:-8099}"
trap 'docker rm -f "$name" >/dev/null 2>&1; docker volume rm "$name" >/dev/null 2>&1' EXIT

docker volume create "$name" >/dev/null
docker run --rm -v "$name:/data" shiftrun python -m app.ingest synthetic >/dev/null
docker run -d --name "$name" --read-only --tmpfs /tmp --cap-drop ALL \
  -p "127.0.0.1:$port:8000" -v "$name:/data:ro" shiftrun >/dev/null

url="http://127.0.0.1:$port"
for _ in $(seq 1 30); do curl -fs "$url/" >/dev/null 2>&1 && break; sleep 1; done

curl -fs "$url/schedule" | grep -q '<div id="root">'            # pages open directly
curl -fs "$url/api/v1/health" | grep -q '"is_synthetic":true'   # the schedule is read
curl -fsI "$url/" | grep -qi '^content-security-policy:'
curl -fs -H 'content-type: application/json' -d '{"plan":{},"start":"2027-01-04"}' \
  "$url/api/v1/schedule/analyze" | grep -q '"earnings"'
test "$(docker exec "$name" id -u)" = 10001                     # not root
echo "container ok"
