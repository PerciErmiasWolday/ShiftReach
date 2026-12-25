# Running ShiftRun on a server

Nothing is deployed yet. This is what to do when you decide to.

## On your own computer

```bash
docker compose up --build        # http://localhost:8080
```

Two containers start from one image:

- **web** serves the pages and the API on one address.
- **refresh** downloads the CTA schedule the first time (about 100 MB), then checks once a day.

Until the first download finishes, planning works and rides say that no schedule is loaded.
`docker compose down` stops it. Adding `-v` also deletes the downloaded schedule.

## How the schedule stays fresh

`python -m app.ingest refresh` asks CTA when its feed last changed and downloads it only if it is newer.
A new schedule replaces the old one only if it loads without errors, covers today, and has at least half
as many trips as before. Otherwise the old one stays and the log says why. A damaged file counts as
missing: planning keeps working, and the next check replaces it. The web container looks
for a new file every minute and loads it by itself, so there is no restart.

Without Docker, run that command daily from cron.

## What a host needs

| Need | Why |
|---|---|
| 1 GB of memory for web | About 320 MB in use with the CTA schedule loaded |
| 2 GB of disk that survives restarts | A 310 MB schedule, a second copy during import, and the download |
| One web process | Each one holds its own copy of the timetable |
| HTTPS in front | Required. The plan travels to the server with every question, and without HTTPS browsers switch off a feature that adding jobs and shifts needs |
| A request limit in front | ShiftRun caps the size of a request, not how many one visitor sends |

`compose.yaml` listens on this computer only. That is deliberate: put a proxy such as Caddy in front
before opening it to others.

## Settings

| Name | When | Meaning |
|---|---|---|
| `SHIFTREACH_DATA_DIR` | Running | Folder of the schedule database. `/data` in the container |
| `SHIFTREACH_WEB_DIR` | Running | Folder of the built pages. Unset in development, where Vite serves them |
| `VITE_GOOGLE_CLIENT_ID` | Building | Turns on Google Calendar. See [google-calendar.md](google-calendar.md) |

There are no secrets: ShiftRun has no accounts, no keys and no stored credentials.

## Changing what is stored

- **The schedule database** has no migrations, because it can always be rebuilt. Raise `SCHEMA_VERSION`
  in `db.py` when the tables change. Older files are then refused with a message asking for a new import.
- **A user's plan** lives in their browser. New fields get a default in `emptyPlan`. A change that
  a default cannot cover needs a higher `VERSION` in `store.ts` and a step that converts the old shape.

## Checks

`.github/workflows/ci.yml` runs the tests, type checks and builds, then starts the container and calls
it (`scripts/check-container.sh`). It runs on pull requests and on pushes to `main`.
`backend/benchmarks.py` times real questions on the CTA schedule; run it by hand, since it needs the feed.
