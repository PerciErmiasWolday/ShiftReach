# ShiftRun architecture

## Product, in short

**Question:** can I realistically manage my work schedule, get everywhere on time, and earn enough?
**First user:** a student or hourly worker with several jobs and no car.

**Pages:** `/` (what is next, this week), `/schedule`, `/jobs`, `/earnings`, `/hours`, `/optimize`,
`/what-if`, `/import`, `/settings`, a trip planner, and the original ride-home checker at `/commute` and `/results`, which works without a schedule.

## System

```mermaid
flowchart LR
  UI[React app] -->|JSON| API[main.py: validation, response shape]
  LS[(Browser storage)] <--> UI
  API --> CH[planner/choices.py: goals, optional shifts, what-ifs]
  CH --> OP[planner/optimize.py] --> PL
  CH --> PL
  API --> PL[planner/workout.py: calendar, conflicts, earnings, commute]
  API --> RH[ride_home.py: delays, limits, status]
  PL --> TR[planner/travel.py: your estimate, else the schedule]
  TR --> J[journeys.py: trips with changes]
  API --> IM[importer: read events, compare with the plan]
  IM --> PL
  API --> J
  RH --> J
  RH --> RT[routing.py: service days, direct rides]
  J --> R[raptor.py: the search]
  J --> TT[timetable.py: services in memory]
  RT --> DB[(schedule.sqlite3)]
  TT --> DB
  CTA[CTA GTFS zip] --> IN[ingest.py: validate and load] --> ST[(staging file)] -->|atomic rename| DB
```

| Module | Job | Must not know about |
|---|---|---|
| `gtfs_time.py` | Service-day seconds ↔ real instants | the database |
| `ingest.py` | Turn an untrusted zip into a checked database | requests |
| `routing.py` | Which vehicles go from A to B in a time window? | shifts, HTTP |
| `raptor.py` | Earliest arrival for each number of rides, on plain integers | dates, SQL, shifts |
| `timetable.py` | Load each service once, forwards and mirrored | searching |
| `journeys.py` | Leave-at and arrive-by searches on real dates; legs people can follow | shifts, HTTP |
| `ride_home.py` | Closing, walking, waiting, overtime, classification | HTTP |
| `planner/calendar.py` | Repeating commitments → dated occurrences | pay, travel |
| `planner/earnings.py` | All money arithmetic | travel, HTTP |
| `planner/conflicts.py` | Overlaps, and gaps too short to travel | where travel times come from |
| `planner/travel.py` | How long between two of the user's places? | clashes, pay |
| `planner/commute.py` | Minutes and money spent getting to work, each trip once | clashes |
| `planner/workout.py` | The one full calculation of a stretch of days | HTTP |
| `planner/periods.py` | First and last day of a week, month or pay period | pay |
| `planner/paycheck.py` | Planned, recorded and paid hours side by side | HTTP |
| `planner/optimize.py` | Which optional shifts to take | HTTP, how pay or clashes are worked out |
| `planner/choices.py` | Endpoints for goals, pay stubs, optional shifts, what-ifs | storage |
| `importer/events.py` | Read `.ics` text or Google events into one shape, series unrolled | the plan |
| `importer/compare.py` | What would importing change, and who changed what? | file formats, HTTP |
| `sync/` | Optional: read a calendar while the app is closed. Encrypted sign-ins and event copies | the plan: jobs, pay, places |
| `planner/api.py` | The analyze endpoint: shape one calculation as JSON | storage |
| `web.py` | Built pages, size limit, security headers | the API's meaning |
| `limits.py` | Requests per visitor, questions at once, time and size of one question | the API's meaning |
| `freshness.py` | The refresh job's note, and what an operator should look at | routing, HTTP |
| `main.py` | Validate input, shape output | transit rules |
| `frontend/src/sync` | When to check a calendar, where its events come from, how fresh it is | how events are compared |
| `frontend/src/planner` | Keep the plan in browser storage; pure edits | how totals are worked out |
| `frontend/src` | Ask and display | routing, pay or clash rules |

## Where the user's schedule lives

**In the browser** (`localStorage`, key `shiftrun.planner`, with a version number). Each question sends
the plan to `POST /api/v1/schedule/analyze`, which answers and forgets it.

- It keeps the app's existing promise: no account, nothing personal on the server, nobody else's
  records to keep apart.
- The maths still exists only once, in Python, where it is property-tested.
- The cost: no sync between devices, and clearing the browser deletes everything. Settings offers a
  backup file. Accounts would need the tables in the product brief, plus authentication and migrations.
- One optional exception: the calendar service, described under [Calendar sync](#decisions-in-calendar-sync).

## Decisions that differ from the original brief

- **One SQLite file per feed instead of a `feed_id` column on every table.** An import builds a new
  file and renames it into place. Mixing two feeds becomes impossible, a failed import cannot damage
  the active schedule, and six million rows are each smaller.
- **Plain `sqlite3`, no SQLAlchemy or Alembic yet.** The database is rebuilt from the feed, so there
  is nothing to migrate, and the SQL worth learning stays visible. Add them with PostgreSQL, or when
  the app first stores data that cannot be rebuilt.
- **No React Hook Form or Zod.** The browser checks required fields, the server checks everything, and
  the two editors stayed simple without them.
- **No employer or shift endpoints.** With browser storage they would have nothing to do.
- **ShiftRun has its own visual system** instead of the brief's navy and teal: Big Shoulders (a
  typeface drawn for Chicago) with Libre Franklin, flat lake blue, lamp yellow and ink, and
  transit-map lines and station markers. Red is reserved for the last ride and errors.

## Decisions in milestone 2

- **RAPTOR instead of the brief's Connection Scan.** In a three-hour window, CTA has about 200,000
  connections but only 864 stop patterns. RAPTOR walks patterns, and its rounds *are* the number of
  rides, which is what "at most two changes" means.
- **One search, run on a mirrored timetable, answers "arrive by".** There is no second algorithm to
  keep correct.
- **Timetables are cached per service, not per date.** The first version cached each date's full set
  of services. Weekdays share one service of 18,757 trips but differ in tiny ones, so the cache kept
  reloading the same trips. Analysing a new week fell from 5.7 s to 0.3 s, with identical output.
- **Direct rides stay first on the ride-home page.** Journeys with changes fill gaps only, so
  answers from before milestone 2 did not change.
- **Schema version.** A database from an older version is refused, and the log says to import it again. So is a damaged file,
  which the next automatic refresh replaces.

Measured on a laptop with the full CTA feed: loading everything 2.8 s (in the background at startup),
a new week 0.3 s, the same week again a few milliseconds, one trip search about 0.3 s including the
page, an evening of rides home with changes about 2.3 s, memory about 290 MB.

## Decisions in milestone 3

- **Files and Google share one comparison.** Only reading differs.
- **Every imported commitment carries a copy of what the calendar said** (`source`), apart from the
  user's own fields. That is what makes "who changed it?" answerable.
- **Import is a preview, then one undoable save.** Uncertain changes (possible duplicates, events missing
  from a file) start unticked.
- **Rules are answers.** A calendar event never becomes paid work until the user says what it is.
- **A calendar read in the browser keeps its token there.** See [calendar-sync.md](calendar-sync.md).
- **Libraries read the calendar format** (`icalendar`, `recurring-ical-events`). Rules that repeat
  hourly or faster are refused, since a tiny file could otherwise describe millions of events.

## Decisions in milestones 4 and 5

- **One calculation, `work_out`.** The week view, goals, optimizer results and what-ifs all call it, so
  the same week cannot have two different totals.
- **A trip counts once.** Gym to library is one trip, not "from the gym" plus "to the library".
- **Recorded hours never edit the plan.** A record keeps its own times and rate, so later changes to a
  job do not rewrite history. Pay stub differences are stated with common reasons, never as an accusation.
- **The optimizer borrows its rules** from `conflicts.py`. Its answer is checked again with the full
  rules before it is shown, and every total comes from `work_out`.
- **Confirmed shifts are fixed.** The optimizer only decides about optional ones, and nothing changes
  until the user presses a button.
- **What-ifs are ordinary edits on a copy of the plan**, compared by the server and then dropped.
- **No solver library.** A week has few enough offers for the search in `optimize.py`, and exhaustive
  search can check it.

Measured with 21 offers in one week on the real CTA schedule: at most 1.5 s the first time, 0.02 s after.

## Decisions in milestone 6

- **Step-free is a restriction on the same search**, not a second one. Stops with steps start out as
  "already reached before everything", so nothing can improve on them. Trips on vehicles with steps are
  kept in lines of their own, which can be skipped whole.
- **"Not stated" is treated as "no".** A wrong guess could strand someone. The page says which it was.
- **Walking, cycling, driving and shared rides are the user's own estimates.** Calculating them needs a
  street map and a routing engine. A public one would be sent people's home and work locations.
- **Cars and bikes are followed through the week** (`check_vehicles`), starting at home. This is a warning,
  never a clash, because ShiftRun only knows what it was told.

What each remaining provider needs:

| Provider | Needed from the project owner |
|---|---|
| Metra schedule | Accept the License Agreement at metra.com/developers. Then the importer needs to combine feeds: prefix each agency's ids, and use the dates that both cover |
| Pace schedule | The current download address from Pace, and acceptance of the terms inside the zip |
| Live CTA arrivals | Free Train Tracker and Bus Tracker API keys, kept on the server. Also a rule for how old an answer may be |
| Walking, cycling and driving times | A self-hosted routing engine with OpenStreetMap data, or a paid service and its privacy terms |
| Shared-ride prices | An official partner API. Until then, the user's own figure |

## Decisions in milestone 7

- **One container for pages and API.** One address means no cross-origin rules. `web.py` serves the
  built pages; in development Vite still does.
- **Refreshing is a separate process.** Importing needs memory and time that should not come from the
  one answering questions. The two meet only at a file that is renamed into place.
- **An unattended import is stricter than one run by hand.** It also refuses a feed that does not cover
  today or has lost half its trips.
- **No database migrations**, because nothing on the server needs to survive one. Calendars held by the calendar
  service can be connected again. See
  [deployment.md](deployment.md).
- **A strict content policy.** The page may load only its own files and, for calendars, Google and Microsoft.
- **A page that crashes is replaced by a message**, with the menu and a backup button still in reach.

Measured by `benchmarks.py` on a laptop with the CTA schedule: loading 3.0 s, a typical trip 0.14 s,
the slowest of 120 trips 0.38 s, a new week with 21 offers 1.0 s and again 0.001 s, choosing among
the offers 0.7 s, memory 324 MB.

## Database

```mermaid
erDiagram
  places ||--|{ stops : groups
  stops ||--o{ stop_times : "called at"
  trips ||--|{ stop_times : has
  routes ||--o{ trips : has
  service_calendars ||--o{ trips : "runs on"
  service_calendars ||--o{ calendar_exceptions : "changed by"
```

`places` is ours, not GTFS. It joins a station's platforms, or the kerbs around one intersection
(same street names, within 300 m), so nobody has to know which side of the road their bus uses.

| Index | Question it answers |
|---|---|
| `stop_times` primary key `(trip_key, stop_sequence)` | What comes later on this trip? |
| `idx_stop_times_departures (stop_key, departure_seconds)` | What leaves here between these times? |
| `patterns`, `packed_trips` | Each trip's times as one block of integers, for fast loading |
| `walks` | Which stops are within 400 m on foot? |
| `idx_stops_place (place_id)` | Which platforms make up this place? |

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/health` | Version, loaded feed, and what needs attention. 503 without a schedule |
| `GET /api/v1/health/live` | The process is up, for the container and the host |
| `GET /api/v1/data/status` | Loaded feed and coverage |
| `GET /api/v1/stops/search?q=` | Stop autocomplete |
| `GET /api/v1/example` | A sample question for the loaded feed |
| `POST /api/v1/journeys/search` | Trips between two stops, leaving at or arriving by a time |
| `POST /api/v1/calendar/preview` | What importing a file or Google calendar would change |
| `POST /api/v1/schedule/analyze` | Items, journeys, clashes and pay for 1 to 42 days of a plan |
| `POST /api/v1/earnings/outlook` | Current pay periods, goals and pay stub comparisons |
| `POST /api/v1/schedule/optimize` | Which optional shifts to take this week, and why not the others |
| `POST /api/v1/schedule/compare` | Two versions of a plan: pay, travel, and new or solved clashes |
| `POST /api/v1/shifts/ride-home` | The full answer, including every delay from 0 to 240 minutes |

Errors are `{code, message}`. "No schedule loaded" (503), "stop not found" (404) and "no ride fits"
(200 with a status) are deliberately different things.

## Roadmap

| Milestone | State |
|---|---|
| 0. Preserve the first version | Done: tag `v0.1.0` |
| 1. Jobs, week calendar, pay, clashes with your own travel times | Done |
| 2. Transfers, arrive-by search, schedule-based travel between commitments | Done |
| 3. Calendar import: `.ics` files, then Google Calendar | Files done. Google written, waiting for an OAuth client ID that only the project owner can create |
| 4. Months, pay periods, transport costs, income goals, actual hours | Done |
| 5. Choosing between optional shifts, what-if scenarios | Done, one week at a time |
| 6. More transport providers | Step-free trips and your own ways to travel are done. Other agencies and live data wait for the table above |
| 7. Docker, CI, automatic refresh, benchmarks, reviews | Done, except choosing a host. CI has not run on GitHub yet, because nothing is pushed |

How each requested feature stands against the code:

| Feature | Class |
|---|---|
| Direct rides, overtime simulation, holidays, clock changes | Already implemented |
| Employers, roles, dated rates, overrides, week view, overlap and travel checks | Implemented in milestone 1 |
| Limits on weekly hours and rest, monthly view | Implemented in milestone 4 |
| Transfers, latest departure, travel-aware clashes | Implemented in milestone 2 |
| Step-free journeys, and where the car or bike is parked | Implemented in milestone 6 |
| `.ics` import, Google Calendar reading | Implemented in milestone 3 |
| Income goals, pay reconciliation, optimizer, what-ifs | Implemented in milestones 4 and 5 |
| Metra, Pace, walking routes, live data | Requires an external integration |
| Park-and-ride within one trip, rideshare prices | Requires future research |

## Main risks

| Risk | Handling |
|---|---|
| After-midnight trips filed under either service day | Every search reads both days |
| "No direct route" read as "no way home" | Separate status and wording |
| Schedule expires unnoticed | Coverage shown on every page; dates outside it are refused |
| A schedule taken as a guarantee | Stated beside every result |
| Optional shifts mistaken for income | Separate totals everywhere; ones that clash are left out |
| Browser storage cleared or unreadable | Backup file; unreadable data is set aside, never overwritten |
| Host needs a 310 MB database file and 320 MB of memory | Listed in [deployment.md](deployment.md) |

## Decisions in calendar sync

- **The server holds a copy of the calendar, not of the plan.** The browser compares and applies when it opens. Wages stay
  on the device, and there are never two versions of a plan to merge. The cost: while ShiftRun is closed, the server
  knows a shift moved, but pay and clashes are worked out on opening.
- **Every check compares everything.** Only the reading is incremental. A missed, repeated or reordered check does no harm.
- **Notices only bring a check forward.** Google says some get lost, so the timetable is what is relied on: every
  hour with notices, every 15 minutes without.
- **An error is never an empty calendar.** Expired sign-ins, outages and missing calendars keep the last copy and its time.
- **Google's incremental list is used directly for single events.** When a series is involved, the range is read again:
  Google does not spell out how a changed series is reported.
- **Outlook's list of changes is used only to ask "did anything change?"** Microsoft documents it for the default calendar
  only, and it always carries event texts and guests, which ShiftRun does not want.
- **Asking first is the default.** Automatic updates never cover unknown titles, possible duplicates, shifts edited by the
  user, shifts already worked, or most of a schedule vanishing at once.
- **History is saved with the plan**, so undo covers both. The server never receives it.
