# Architecture

- [Overview](#overview)
- [Modules](#modules)
- [How browser and server talk](#how-browser-and-server-talk)
- [Data models](#data-models)
- [Schedule import](#schedule-import)
- [Calendar sync](#calendar-sync)
- [When something fails](#when-something-fails)
- [Privacy boundaries](#privacy-boundaries)
- [Deployment](#deployment)
- [Decisions and tradeoffs](#decisions-and-tradeoffs)
- [Risks](#risks)

The algorithms have their own page: [algorithms.md](algorithms.md). What was tested is in [verification.md](verification.md).

## Overview

ShiftRun answers one question: *can I realistically manage my work schedule, get everywhere on time, and earn enough?*

The plan (jobs, shifts, pay, places) lives in the browser. The server holds the public transit schedule, works out answers and forgets the
question. All rules about pay, clashes and travel exist once, in Python; the browser only edits and displays.

```mermaid
flowchart LR
  subgraph Browser
    UI[React pages] <--> LS[(localStorage: the plan)]
    SY[sync engine] <--> LS
  end
  subgraph Server["Server: one FastAPI process"]
    API[API: validation, limits] --> PL[planner: conflicts, pay, travel, optimizer]
    API --> RH[ride home]
    API --> IM[importer: calendar comparison]
    IM --> PL
    PL --> J[journeys and RAPTOR]
    RH --> J
    J --> TT[timetables in memory]
    CS["calendar service (optional, off)"]
  end
  DB[(schedule.sqlite3)]
  SDB[(sync.sqlite3, encrypted)]
  CTA[CTA schedule zip] --> RF[refresh process] -->|atomic rename| DB
  UI -->|plan as JSON| API
  SY -->|events + plan| API
  SY <-->|sign-in, read only| G[Google or Microsoft]
  TT --> DB
  CS --> SDB
  CS -.-> G
```


## Modules

Each module has one job, and something it must not know about. That second column keeps them testable on their own.

| Module in `backend/app` | Job | Must not know about |
|---|---|---|
| `gtfs_time.py` | Service-day seconds ↔ real instants | The database |
| `ingest.py`, `db.py` | Turn an untrusted zip into a checked database | Requests |
| `raptor.py` | Earliest arrival for each number of rides, on plain integers | Dates, SQL, shifts |
| `timetable.py` | Load each service once, forwards and mirrored | Searching |
| `journeys.py` | Leave-at and arrive-by searches on real dates | Shifts, HTTP |
| `routing.py` | Direct rides, and which services run on a date | Shifts, HTTP |
| `ride_home.py` | Closing, walking, waiting, overtime, classification | HTTP |
| `planner/calendar.py` | Repeating commitments → dated occurrences | Pay, travel |
| `planner/conflicts.py` | Overlaps, gaps too short to travel, rest, vehicles | Where travel times come from |
| `planner/travel.py` | How long between two of the user's places? | Conflicts, pay |
| `planner/earnings.py`, `periods.py`, `paycheck.py` | All money arithmetic | Travel, HTTP |
| `planner/commute.py` | Time and money spent getting to work, each trip once | Conflicts |
| `planner/workout.py` | The one full calculation of a stretch of days | HTTP |
| `planner/optimize.py` | Which optional shifts to take | HTTP, how pay or conflicts are worked out |
| `planner/choices.py`, `planner/api.py` | Endpoints: shape results as JSON | Storage |
| `importer/events.py` | Read `.ics`, Google or Outlook events into one shape | The plan |
| `importer/compare.py` | What changed, and who changed it? | File formats, HTTP |
| `sync/` | Optional: read calendars while the app is closed | Jobs, pay, places |
| `limits.py` | Requests per visitor, time and size of one question | What the API means |
| `freshness.py`, `web.py` | Health; pages, size limit and security headers | What the API means |

| Folder in `frontend/src` | Job |
|---|---|
| `planner/` | The plan in browser storage, and pure functions that edit it |
| `sync/` | When to check a calendar, where its events come from, how fresh it is |
| `pages/`, `components/` | Ask and display |
| `api.ts` | Every request to the server |

## How browser and server talk

JSON over HTTPS, on one address, so there are no cross-origin rules. Each question carries the whole plan. Identical questions are remembered by
the page for a moment (TanStack Query).

```mermaid
sequenceDiagram
  participant P as Page
  participant S as localStorage
  participant A as API
  participant W as work_out
  P->>S: save the edit
  P->>A: POST /api/v1/schedule/analyze (plan, first day, days)
  A->>A: limits, then validation (Pydantic)
  A->>W: expand, conflicts, travel, pay
  W-->>A: one result
  A-->>P: items, trips, conflicts, earnings
  Note over A: nothing is stored
```

| Endpoint, under `/api/v1` | Purpose |
|---|---|
| `POST /schedule/analyze` | Items, trips, conflicts and pay for 1 to 42 days |
| `POST /schedule/optimize` | Which optional shifts to take this week, and why not the others |
| `POST /schedule/compare` | Two versions of a plan side by side |
| `POST /earnings/outlook` | Pay periods, goals and pay stub comparisons |
| `POST /calendar/preview` | What importing a calendar would change |
| `POST /journeys/search` | Trips between two stops, leaving at or arriving by a time |
| `POST /shifts/ride-home` | The last ride home, and every delay from 0 to 240 minutes |
| `GET /stops/search?q=` | Find a stop |
| `GET /data/status`, `GET /example` | The loaded schedule; a sample question for it |
| `GET /health`, `GET /health/live` | For whoever runs it |
| `/sync/…` | The optional calendar service. Not found (404) unless it is set up, except for a list that is then empty |

Errors are `{code, message}`, with a sentence a person can act on. "No schedule loaded" (503), "stop not found" (404) and "no ride fits" (200 with a
status) are deliberately different things. In development, `http://localhost:8000/docs` lists every field.

## Data models

### The plan, in the browser

```mermaid
erDiagram
  PLAN ||--|| SETTINGS : has
  PLAN ||--o{ EMPLOYER : has
  EMPLOYER ||--|{ ROLE : has
  ROLE ||--o{ PAY_RATE : "from a date"
  PLAN ||--o{ LOCATION : has
  LOCATION ||--o{ TRAVEL_TIME : "own estimate"
  PLAN ||--o{ COMMITMENT : has
  EMPLOYER |o--o{ COMMITMENT : "for a shift"
  LOCATION |o--o{ COMMITMENT : at
  CALENDAR ||--o{ RULE : "titles mean"
  CALENDAR |o--o{ COMMITMENT : "source"
  COMMITMENT ||--o{ RECORD : "hours worked"
  EMPLOYER ||--o{ PAYCHECK : has
  PLAN ||--o{ GOAL : has
```

`backend/app/planner/models.py` is the definition; `frontend/src/planner/types.ts` mirrors it. A few points that are easy to miss:

- A **commitment** is a shift, class or appointment, with a `status` of confirmed, optional or requested. Only confirmed ones count as pay.
- An `end` at or before `start` means the next day.
- `source` is a copy of what the calendar said last time. It is what makes "who changed this?" answerable.
- A **record** keeps its own times and rate, so a raise or edit later does not rewrite what was worked.
- Every reference is checked on the server: a commitment cannot point at a job that does not exist.

### The transit schedule, on the server

```mermaid
erDiagram
  places ||--|{ stops : groups
  stops ||--o{ stop_times : "called at"
  trips ||--|{ stop_times : has
  routes ||--o{ trips : has
  service_calendars ||--o{ trips : "runs on"
  service_calendars ||--o{ calendar_exceptions : "changed by"
  patterns ||--o{ packed_trips : "same stops"
  trips ||--|| packed_trips : "as one block"
  stops ||--o{ walks : "within 400 m"
```

`places` is ours, not GTFS: a station's platforms, or the kerbs around one intersection, so nobody has to know which side of the road their bus uses.

| Index | Question it answers |
|---|---|
| `stop_times` primary key `(trip_key, stop_sequence)` | What comes later on this trip? |
| `idx_stop_times_departures (stop_key, departure_seconds)` | What leaves here between these times? |
| `idx_stops_place`, `idx_trips_service` | Which platforms make up this place? Which trips run in this service? |

## Schedule import

```mermaid
flowchart LR
  Z[Zip] --> C{Sizes and files fine?} -->|yes| S[Load into a staging file] --> K{References valid?}
  K -->|yes| T{Covers today, not half empty?} -->|yes| R[Rename over the live file]
  C & K & T -->|no| X[Throw it away. The old schedule stays]
```

It is a separate process, because it needs memory and time that should not come from the one answering questions. The two meet only at a file that is
renamed into place. The server notices the new file at the next question. Details: [algorithms.md, section 2](algorithms.md#2-importing-and-validating-the-schedule).

## Calendar sync

In the default mode the browser reads the calendar, and the server only compares.

```mermaid
sequenceDiagram
  participant E as Sync engine (browser)
  participant G as Google or Microsoft
  participant A as /calendar/preview
  participant S as Plan
  E->>G: read events, with a token kept in memory only
  alt sign-in ended, or no network
    G-->>E: error
    E->>S: nothing changes, only show the reason and the last good time
  else it worked
    G-->>E: events
    E->>A: events + plan
    A-->>E: new, changed, both changed, removed, duplicate …
    E->>E: plan edited meanwhile? ask again
    E->>S: apply only what the user allowed, save history for undo
    E-->>E: everything else waits for the user
  end
```

- **When.** On opening, every 5 minutes, on returning to the tab or the internet, and on *Sync now*. One tab at a time.
- **Every check compares everything.** A missed, repeated or reordered check does no harm.
- **Asking first is the default.** Automatic updates never cover unknown titles, possible duplicates, shifts the user edited, shifts already worked, or most of a schedule vanishing at once.
- **The optional service** (`sync/`) does the reading while the app is closed. It keeps an encrypted copy of the *calendar*, never of the plan, so there are never two plans to merge.

Setup and behaviour: [calendar-sync.md](calendar-sync.md). How duplicates are prevented: [algorithms.md, section 11](algorithms.md#11-comparing-a-calendar-with-the-plan).

## When something fails

| Failure | What happens |
|---|---|
| No schedule, or a damaged one | Pay and overlaps still work. Trips are shown as unknown, never as made up |
| Broken or shrunken CTA feed | Refused; the old one stays; another try after an hour; `/health` says so after 3 days |
| Date outside the schedule | Said in words. No guess |
| Calendar outage, expired sign-in | Never read as an empty calendar. The last copy and its time stay; retries slow down |
| A question that is too big or slow | Stopped at 20 seconds or 10,000 results, with a message |
| Browser storage full, blocked or damaged | The user is told. Unreadable data is set aside, not overwritten |
| A page crashes | A message replaces it, with the menu and a backup button |
| Wrong edit, import or restore | Undo; for calendar changes, one by one |

## Privacy boundaries

| Data | Browser | ShiftRun's server | Others |
|---|---|---|---|
| Jobs, pay, shifts, places | Stored | Seen while answering, never stored | Never |
| Calendar events, browser mode | What the user accepts | Seen while comparing | Come from Google or Microsoft |
| Calendar events, server mode | The same | Stored, encrypted | The same |
| Sign-in token, browser mode | Memory only | Never | Issued by Google or Microsoft |

More in [privacy-and-accessibility.md](privacy-and-accessibility.md) and [SECURITY.md](../SECURITY.md).

## Deployment

```mermaid
flowchart LR
  V[Browser] -->|HTTPS| X["Caddy, or the host's proxy"] --> W["web: pages + API, no root, read-only disk"]
  W -->|reads| D[(schedule volume)]
  R["refresh: looks daily"] -->|writes| D
  C[CTA] --> R
  W <-->|only if the calendar service is on| Y[(calendars volume)]
```

One container image serves pages and API. `compose.yaml` runs it twice, as `web` and `refresh`. For hosts where only one container may use a disk, the
`single` image holds both (`fly.toml`). Nothing is deployed. Steps, prices and settings: [deployment.md](deployment.md).

## Decisions and tradeoffs

| Decision | Why | Cost |
|---|---|---|
| The plan stays in the browser | No accounts, and no store of wages and schedules to protect | One device; clearing the browser loses it without a backup |
| All rules in Python, once | One set of property-tested rules. The same week cannot have two totals | Needs the server for every answer |
| `work_out` is the only calculation | Week view, goals, optimizer and what-ifs always agree | Recalculates the whole week each time (cached trips make this about 1 ms) |
| SQLite, one file per feed | Replacing it is one rename. No database server | One writer, one machine |
| Plain `sqlite3`, no ORM or migrations | The database is rebuilt from the feed, so there is nothing to migrate | SQL by hand |
| Timetables in memory, by service | Weekday dates share one service. Loading by date kept reloading the same trips | About 330 MB |
| RAPTOR | Its rounds *are* the number of rides ([comparison](algorithms.md#3-trips-with-changes-raptor)) | Needs loading ahead of the first question |
| Own dynamic program for shifts, no solver | Uses the planner's own rules, and can be checked against every combination | Worst case is cut at 4,000 labels, and says so |
| "Not stated" means "no" for step-free trips | A wrong guess could strand someone | Some usable trips are hidden |
| Walking, cycling and driving are the user's own times | A routing service would be sent home and work addresses | The user types them in |
| Imports are previews | A calendar event becomes paid work only when the user says what it is | An extra step |
| One process | Each would hold its own timetable | Questions wait in line; fine for tens of people |
| No hidden second source | A missing schedule is said, never replaced by sample data | Some answers are "not known" |

## Risks

| Risk | Handling |
|---|---|
| After-midnight trips filed under either service day | Every search reads both days |
| "No direct route" read as "no way home" | Separate status and wording |
| A schedule taken as a guarantee | Stated beside every result |
| Optional shifts mistaken for income | Separate totals everywhere |
| CTA changes its feed or terms | Unusable feeds are refused; nothing from CTA is in the repository |
