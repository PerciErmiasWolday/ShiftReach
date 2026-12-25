# ShiftRun

**All your jobs in one week that works.**

ShiftRun is for people balancing several jobs and classes. Put everything in one week and see what
you will earn, what clashes, and whether you can get from one commitment to the next. It also checks
rides home against the official Chicago Transit Authority schedule.

(It began as ShiftReach. The repository, and the `SHIFTREACH_DATA_DIR` setting, keep that name.)

**What it does today**

- **Schedule**: shifts, classes and appointments in one week, including repeating and overnight ones.
- **Jobs**: several employers, roles, and hourly rates that can change from a date.
- **Earnings**: projected pay before tax by day, week, month, job and role, and what is left after
  travel. Optional shifts are kept separate. Set goals, and see each job's current pay period.
- **Hours and pay stubs**: record what you really worked and compare it with a pay stub.
- **Optimize**: which optional shifts to take, for the most pay, the most after travel, the best pay
  per hour, a target, or a favourite job. It checks clashes, travel, rest and your hours limit.
- **What if**: try a change, such as finishing late or losing a shift, before making it.
- **Clashes**: overlaps, and gaps too short to close up, travel and get ready. Travel comes from the
  CTA schedule once you pick a stop for each place, or from your own estimate.
- **Calendars**: bring shifts and classes in from an `.ics` file, or connect Google Calendar or Outlook once
  [set up](docs/calendar-sync.md). ShiftRun then looks for new, moved and cancelled shifts by itself, and either asks you
  or updates the schedule. Your pay rates, jobs, places and notes stay. Every change is listed and can be taken back.
- **Commute**: for one shift, the last CTA ride home and how late you can leave. Or plan any trip,
  leaving at or arriving by a time, with up to three changes. Both can be limited to step-free trips.
- **Backups and help**: download, check and restore a copy of everything; a help page with first steps,
  limits, and a way to report problems that sends nothing by itself.
- **Your own ways to travel**: give a time, a price and how you go (on foot, bike, car, shared ride).
  ShiftRun warns you when your car or bike would be somewhere else.

Your schedule is saved in your browser. The server works out the answers and keeps nothing, unless you
choose to have a calendar read on it while ShiftRun is closed.

## Run it

Needs Python 3.12+ and Node 22+.

```bash
# 1. Backend
cd backend
python3.12 -m venv .venv
.venv/bin/pip install -c constraints.txt -e '.[dev]'
.venv/bin/python -m app.ingest cta      # downloads ~100 MB, builds a ~310 MB database, about a minute
.venv/bin/uvicorn app.main:app --port 8000 --no-access-log

# 2. Frontend, in a second terminal
cd frontend
npm ci
npm run dev                             # http://localhost:5173
```

No connection? `python -m app.ingest synthetic` loads a small made-up network. The app labels its
results as made up. If no schedule is loaded, the app says so and never substitutes demo data.

Run `python -m app.ingest refresh` to fetch a newer schedule if there is one. If the new feed is invalid, the old
one stays active. API documentation is at http://localhost:8000/docs.

## Run it in Docker

```bash
docker compose up --build               # http://localhost:8080
```

This downloads the CTA schedule and then keeps it up to date.

## Put it online, and test it with people

| | |
|---|---|
| [Release readiness](docs/release-readiness.md) | What works, what is left, what only you can do |
| [Deployment](docs/deployment.md) | Hosts and prices, steps, watching it, going back |
| [Private GitHub repository](docs/github.md) | Publishing the code safely |
| [Google Calendar and WhenToWork](docs/google-calendar.md) | Connecting a real account |
| [Calendar sync](docs/calendar-sync.md) | Outlook, and calendars checked while ShiftRun is closed |
| [Beta plan](docs/beta-plan.md) and [guide for testers](docs/beta-guide.md) | Who, what to ask, what to measure |
| [Changes](CHANGELOG.md) | By version |

## Check it

```bash
cd backend  && .venv/bin/pytest && .venv/bin/mypy && .venv/bin/ruff check .
cd frontend && npm test && npm run lint && npm run build

cd backend  && .venv/bin/python benchmarks.py    # speed, on the real CTA schedule
```

## How it is built

React → FastAPI → planner (calendar, clashes, pay, choosing shifts) or ride-home analysis → routing → SQLite ← GTFS importer.
See [docs/architecture.md](docs/architecture.md) for the design and roadmap, and
[docs/algorithms.md](docs/algorithms.md) for how the answers are worked out. What is stored where, and what
was checked for accessibility, is in [docs/privacy-and-accessibility.md](docs/privacy-and-accessibility.md).
[docs/audit.md](docs/audit.md) says what was verified, what was not, and what to do before a beta.

## Limits

- **Pay is before tax.** Overtime rules are not applied.
- **Optimize looks at one week at a time**, and only suggests. Accept shifts with your employer yourself.
- **The weekly hours limit is a number you choose.** It is not legal, tax or immigration advice.
- **CTA fares are one price per trip** that you enter. Passes and transfer discounts are not modelled.
- **Calendar sync has not been tried with a real Google or Microsoft account.** It was tested against simulated ones. It
  needs client IDs only you can create; see [docs/calendar-sync.md](docs/calendar-sync.md).
- **All-day and multi-day events** are listed but not imported.
- **One browser.** There is no sync between devices. Settings has a backup and restore.
- **Not for plain http.** It works there, but others on the network could read what you send. The page says so.
- **Scheduled, not live.** Delays and cancellations are invisible to it.
- **Walks between stops are straight-line estimates**, up to 400 m. A river in the way makes one too short.
- **Step-free trips rely on CTA's own markings.** Elevators that are out of service are not known.
- **CTA only.** Metra and Pace are not included. Walking, cycling and driving use the times you enter.
- A bus that turns into another route at the end of the line counts as a change.
- Your own travel estimate always replaces the schedule for that pair of places.
- The server needs about 330 MB of memory for the full CTA schedule.
- Results stop at the end of the published schedule.
- A scheduled ride says nothing about how safe a stop or a walk is.

## Data

Data provided by Chicago Transit Authority, used under its
[Developer License Agreement](https://www.transitchicago.com/developers/terms/). ShiftRun is not
affiliated with or endorsed by CTA. The feed is downloaded, not stored in this repository.
