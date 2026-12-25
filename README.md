# ShiftRun

**All your jobs in one week that works.**

ShiftRun is for people balancing several jobs and classes. Put everything in one week and see what
you will earn, what clashes, and whether you can get from one commitment to the next. It also checks
rides home against the official Chicago Transit Authority schedule.

(It began as ShiftReach. The repository, and the `SHIFTREACH_DATA_DIR` setting, keep that name.)

**What it does today**

- **Schedule**: shifts, classes and appointments in one week, including repeating and overnight ones.
- **Jobs**: several employers, roles, and hourly rates that can change from a date.
- **Earnings**: projected pay before tax by day, week and job. Optional shifts are kept separate.
- **Clashes**: overlaps, and gaps too short to close up, travel and get ready. Travel times are your
  own estimates for now.
- **Commute**: for one shift, the last direct CTA ride home and how late you can leave.

Your schedule is saved in your browser. The server works out the answers and keeps nothing.

## Run it

Needs Python 3.12+ and Node 22+.

```bash
# 1. Backend
cd backend
python3.12 -m venv .venv
.venv/bin/pip install -e '.[dev]'
.venv/bin/python -m app.ingest cta      # downloads ~100 MB, builds a ~255 MB database, about a minute
.venv/bin/uvicorn app.main:app --port 8000 --no-access-log

# 2. Frontend, in a second terminal
cd frontend
npm install
npm run dev                             # http://localhost:5173
```

No connection? `python -m app.ingest synthetic` loads a small made-up network. The app labels its
results as made up. If no schedule is loaded, the app says so and never substitutes demo data.

Run `python -m app.ingest cta` again to refresh the schedule. If the new feed is invalid, the old
one stays active. API documentation is at http://localhost:8000/docs.

## Check it

```bash
cd backend  && .venv/bin/pytest && .venv/bin/mypy && .venv/bin/ruff check .
cd frontend && npm test && npm run lint && npm run build
```

## How it is built

React → FastAPI → planner (calendar, clashes, pay) or ride-home analysis → routing → SQLite ← GTFS importer.
See [docs/architecture.md](docs/architecture.md) for the design and roadmap, and
[docs/algorithms.md](docs/algorithms.md) for how the answers are worked out.

## Limits

- **Pay is before tax.** Overtime rules are not applied.
- **One browser.** There is no sync between devices. Settings has a backup and restore.
- **Scheduled, not live.** Delays and cancellations are invisible to it.
- **Direct rides only.** Trips needing a transfer are reported as "not checked", never as "impossible".
- Walking times are whatever you enter.
- Results stop at the end of the published schedule.
- A scheduled ride says nothing about how safe a stop or a walk is.

## Data

Data provided by Chicago Transit Authority, used under its
[Developer License Agreement](https://www.transitchicago.com/developers/terms/). ShiftRun is not
affiliated with or endorsed by CTA. The feed is downloaded, not stored in this repository.
