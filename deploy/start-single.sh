#!/bin/sh
# The server and the schedule refresh in one container. Starts as root, runs as shiftrun.
set -eu
chown shiftrun:shiftrun /data # a new disk belongs to root
as_shiftrun="setpriv --reuid=shiftrun --regid=shiftrun --clear-groups --no-new-privs"

hours="${REFRESH_HOURS:-24}" # 0 turns it off
if [ "$hours" != 0 ]; then
  # It handles its own failures. The loop is for the one it cannot: being killed for memory.
  (while :; do $as_shiftrun python -m app.ingest refresh --every "$hours" || true; sleep 600; done) &
fi
exec $as_shiftrun uvicorn app.main:app --host 0.0.0.0 --port 8000 --no-access-log
