# ShiftRun

![The train from ShiftRun's start page pulling in to an elevated platform where someone is waiting](docs/images/train.gif)

ShiftRun checks whether a week of several jobs and classes can really be done: if there is time to get from one to the next, if there
is still a ride home after closing, and what is left of the pay once travel is counted.

This is a beta, 0.4.0-beta.1. It runs on your own computer and is not hosted anywhere. Calendar sync has not been tested with a real
Google or Microsoft account yet. [What was tested, and how](docs/verification.md)

[Quick start](#quick-start) ·
[How it works](#how-it-works) ·
[Development](#development-setup) ·
[Limits](#known-limitations) ·
[Documentation](#documentation)

## Why I built this

I'm a college student in Chicago, and I balance multiple jobs with my classes. A calendar can show me that one shift ends at 3:00 and a
class starts at 3:45. It can't tell me that the trip takes 50 minutes, that the last train leaves before we finish closing, or that a
shift across town pays less per hour than it looks once the ride is counted.

So I built something that checks the whole week against the CTA schedule. It is for students and hourly workers with more than one job
who get around by bus and train.

![A week in ShiftRun: four jobs and three classes, with clashes listed above the calendar](docs/images/schedule.png)

*Every screenshot shows the made-up sample week that comes with the app, not my own schedule.*

## What it finds

The sample week has four jobs and three classes. On paper it works: 32 paid hours, $672.50 before tax. ShiftRun points out what the
calendar hides:

- On Thursday the internship ends at 3:00 and the seminar starts at 3:45, but the trip takes 50 minutes. That is 5 minutes short,
  and $168.00 of the week's pay depends on sorting it out.
- On Monday there are only 5 minutes to spare between the library and the recreation center.
- After $20.00 in fares and 7 hours of travel, the week pays $652.50, or $16.68 for each hour given to it.
- Two more shifts are on offer. One fits and adds $92.00. The other overlaps a class.

These figures are for January 11 to 17, 2027, on the real CTA schedule. Without that schedule the sample uses made-up travel times,
so travel comes out slightly different.

| Which shifts to take | How late can I stay? |
|---|---|
| ![Optimizer result: take the Recreation Center shift, leave the Internship shift because it overlaps a class](docs/images/optimize.png) | ![Ride home result with the last train and a slider for staying late](docs/images/ride-home.png) |

It can also:

- plan any CTA trip with up to three changes, optionally step-free
- show pay by day, week, month, job and role, including rates that change on a date
- try a change before you make it, such as finishing late
- compare the hours you worked with your pay stub
- import shifts from an `.ics` file ([Google Calendar and Outlook](#calendar-integration) need your own client ID)

![Earnings: pay for the week, what is left after travel, and pay by job and day](docs/images/earnings.png)

![Overview, schedule and earnings on a phone](docs/images/mobile.png)

More screenshots: [start page](docs/images/welcome.png) · [overview](docs/images/overview.png) · [jobs](docs/images/jobs.png) · [calendar import](docs/images/import.png)

## Quick start

Needs Python 3.12 or newer and Node 22 or newer. No accounts, keys or CTA data are required.

```bash
git clone https://github.com/PerciErmiasWolday/ShiftReach.git
cd ShiftReach/backend
python3.12 -m venv .venv
.venv/bin/pip install -c constraints.txt -e '.[dev]'
.venv/bin/python -m app.ingest synthetic       # a small made-up transit network
.venv/bin/uvicorn app.main:app --port 8000 --no-access-log
```

In a second terminal:

```bash
cd ShiftReach/frontend
npm ci
npm run dev                                    # http://localhost:5173
```

Open <http://localhost:5173> and press **Look around a sample week**.

(The project began as ShiftReach. The repository and the `SHIFTREACH_` settings keep that name.)

### Use the real CTA schedule

```bash
cd backend
.venv/bin/python -m app.ingest cta             # downloads about 100 MB, builds a 310 MB database, about a minute
.venv/bin/python -m app.ingest refresh         # later: only if CTA has published a newer one
```

A new schedule is checked before it replaces the old one. CTA's data is never stored in this repository.

### With Docker

```bash
docker compose up --build                      # http://localhost:8080
```

This downloads the CTA schedule on the first start and looks for a newer one every day. Rides are available after a minute or two;
everything else works at once. `docker compose down` stops it, and `-v` also deletes the schedule.

## How it works

```mermaid
flowchart LR
  B["Browser: React, plan in localStorage"] -->|plan as JSON| A["FastAPI: checks, limits"]
  A --> P["Planner: conflicts, pay, optimizer"]
  P --> R["RAPTOR trip search"]
  R --> D[("SQLite schedule")]
  C["CTA schedule zip"] --> I["Importer: validate, then swap"] --> D
```

The schedule you type in stays in your browser. Each question sends it to the server, which answers and forgets it. The rules for pay, travel and conflicts exist once, in Python.

The main decisions, and what they cost:

| Decision | Instead of | Why, and the price |
|---|---|---|
| RAPTOR for trips | Dijkstra | Its rounds are the number of rides, so "at most two changes" is free. Timetables stay in memory, about 330 MB |
| Own dynamic program for choosing shifts | A solver library, or best paid first | It uses the planner's own rules and is tested against every combination. In rare large weeks it may stop early, and says so |
| The plan in the browser | Accounts and a database | No store of people's wages to protect. The price: one device, and backups by hand |
| A new database file for each schedule | Updating tables | A failed import cannot damage the one in use |
| `Decimal` and whole minutes for money | Floats | Days, weeks and jobs add up to the same cent |

| Technology | Why |
|---|---|
| Python 3.12, FastAPI, Pydantic | Typed request checks, and the same models throughout the planner |
| SQLite | The schedule is read-only and rebuilt from its source; no server to run |
| React 19, TypeScript, Vite, Tailwind | An interactive calendar with strict types and a small build |
| TanStack Query | Requests, retries and loading states without own code |
| pytest, Hypothesis, Vitest | Property tests suit time, money and search, where examples miss cases |

[Architecture](docs/architecture.md) covers the parts, data models and failure handling. [Algorithms](docs/algorithms.md) covers each method with its cost, alternatives and limits.

## Development setup

```bash
# backend/
.venv/bin/pytest
.venv/bin/mypy && .venv/bin/ruff check . && .venv/bin/ruff format --check .

# frontend/
npm test
npm run lint && npx prettier --check src && npm run build
```

285 backend and 70 frontend tests pass. They need no network, credentials or CTA data. API documentation is at <http://localhost:8000/docs> while the server runs.

### Settings

All are optional.

| File | For | Copy from |
|---|---|---|
| `frontend/.env.local` | Development | [`frontend/.env.example`](frontend/.env.example) |
| `.env` | Docker | [`.env.example`](.env.example) |

The examples describe every setting. Names that start with `VITE_` end up in the pages and are public. Never put a secret there.

### Calendar integration

`.ics` files work without any setup. Reading Google Calendar or Outlook directly needs a client ID that you create yourself:

| | State | Setup |
|---|---|---|
| Google Calendar | Built. Tested against simulated replies. The real sign-in page was reached, but no real calendar has been read | [Guide](docs/google-calendar.md) |
| Outlook | Built. Tested against simulated replies only | [Guide](docs/calendar-sync.md#2-microsoft-outlook) |
| WhenToWork | Would arrive through its export to Google Calendar. Not tried | [Guide](docs/google-calendar.md#whentowork) |

Access is read-only. ShiftRun never asks for an employer or WhenToWork password.

### Performance

On an Apple M1 laptop with 8 GB of memory and the full CTA schedule: a typical trip takes 0.14 s (slowest of 60: 0.34 s), checking a new week 0.98 s,
and choosing among 21 offers 0.73 s. Repeat it with `backend/benchmarks.py`; the [method and all results](docs/verification.md#speed) are documented.

## Privacy and security

- No accounts, analytics or adverts. Wages, places and shifts are stored only in your browser, unencrypted.
- Google sign-ins stay in the page's memory. They are never saved or put in a backup.
- The access log is off, and errors never repeat what was typed.
- An optional service can read calendars while the app is closed. It is off by default, and stores calendar data encrypted.
- Use HTTPS for anything beyond your own computer.

More: [privacy review](docs/privacy-and-accessibility.md), [security policy](SECURITY.md).

## Known limitations

- Published schedules, not live arrivals. Delays, cancellations and closed elevators are not known. Do not rely on it alone for the last ride home.
- Pay is before tax, without overtime rates, tips or deductions.
- Travel times are estimates. Walks between stops are straight lines. Walking, cycling and driving use the times you enter. A fare is one price per trip.
- No offline mode. Your schedule stays in the browser, but answers need the server.
- Calendars sync only while ShiftRun is open, unless the optional service runs, and not between devices.
- CTA only. Metra and Pace are not included.
- One browser. Clearing it deletes the plan unless you downloaded a backup.
- Not tested on a real phone or by a screen reader user.

The [full list](docs/verification.md#known-limits) has the details.

## Roadmap

1. Finish the test with a real Google account
2. Host it, and hold a [supervised beta](docs/beta-plan.md)
3. Live CTA arrivals and alerts, which need a key from CTA
4. Overtime rules
5. Metra and Pace

## Documentation

| | |
|---|---|
| [Architecture](docs/architecture.md) | Parts, data models, communication, failure handling, decisions |
| [Algorithms](docs/algorithms.md) | Each method, its cost and its limits |
| [Verification](docs/verification.md) | What was tested, against what, and what was not |
| [Deployment](docs/deployment.md) | Hosts, steps, settings, monitoring, going back |
| [Calendar sync](docs/calendar-sync.md), [Google setup](docs/google-calendar.md) | Connecting calendars |
| [Privacy and accessibility](docs/privacy-and-accessibility.md) | What is stored where; what was checked |
| [Beta plan](docs/beta-plan.md), [tester guide](docs/beta-guide.md) | Testing with people |
| [Study guide](docs/study-guide.md) | The core components, with exercises |
| [Changelog](CHANGELOG.md) | By version |

## Contributing

Bug reports are welcome, especially wrong trips, wrong pay and confusing words. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Data and licensing

Data provided by Chicago Transit Authority, used under its [Developer License Agreement](https://www.transitchicago.com/developers/terms/). ShiftRun is
not affiliated with or endorsed by CTA. Fonts and libraries by others are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

**No licence has been chosen for ShiftRun's own code yet.** Until there is one, all rights are reserved: you may read it here, but not reuse it.
