# ShiftReach

**Know your commute before you accept the shift.**

A higher wage is not much use if the last train leaves before the shift ends. ShiftReach takes a
work stop, a home stop and a finishing time, and answers from the official schedule: can you get
home, what is the last ride that works, and how many minutes late can you leave before you miss it?

This is Phase 1 (LastBusHome). It covers direct Chicago Transit Authority buses and trains.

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

React → FastAPI → ride-home analysis → routing → SQLite ← GTFS importer.
See [docs/architecture.md](docs/architecture.md) for the design and roadmap, and
[docs/algorithms.md](docs/algorithms.md) for how the answers are worked out.

## Limits

- **Scheduled, not live.** Delays and cancellations are invisible to it.
- **Direct rides only.** Trips needing a transfer are reported as "not checked", never as "impossible".
- Walking times are whatever you enter.
- Results stop at the end of the published schedule.
- A scheduled ride says nothing about how safe a stop or a walk is.

## Data

Data provided by Chicago Transit Authority, used under its
[Developer License Agreement](https://www.transitchicago.com/developers/terms/). ShiftReach is not
affiliated with or endorsed by CTA. The feed is downloaded, not stored in this repository.
