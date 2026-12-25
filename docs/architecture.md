# ShiftReach architecture

## Product, in short

**Question:** can I realistically work this job given my transportation?
**First user:** an hourly worker without a car, deciding on or already working a shift.
**Phase 1 promise:** for one shift, say whether a direct ride home exists, which is the last, and how
late the person can leave. No account, nothing stored.

**User journey:** pick two stops, a day and a finishing time → read a one-sentence answer → drag the
slider to see what staying late does → change an answer or check the assumptions.

**Pages:** `/` (question), `/results` (answer and overtime), `/how-it-works` (method and limits).
Planned: weekly schedule, job comparison.

## System

```mermaid
flowchart LR
  UI[React app] -->|JSON| API[main.py: validation, response shape]
  API --> RH[ride_home.py: delays, limits, status]
  RH --> RT[routing.py: service days, direct rides]
  RT --> DB[(schedule.sqlite3)]
  CTA[CTA GTFS zip] --> IN[ingest.py: validate and load] --> ST[(staging file)] -->|atomic rename| DB
```

| Module | Job | Must not know about |
|---|---|---|
| `gtfs_time.py` | Service-day seconds ↔ real instants | the database |
| `ingest.py` | Turn an untrusted zip into a checked database | requests |
| `routing.py` | Which vehicles go from A to B in a time window? | shifts, HTTP |
| `ride_home.py` | Closing, walking, waiting, overtime, classification | HTTP |
| `main.py` | Validate input, shape output | transit rules |
| `frontend/src` | Ask and display. The API precomputes every delay | routing rules |

## Decisions that differ from the original brief

- **One SQLite file per feed instead of a `feed_id` column on every table.** An import builds a new
  file and renames it into place. Mixing two feeds becomes impossible, a failed import cannot damage
  the active schedule, and six million rows are each smaller.
- **Plain `sqlite3`, no SQLAlchemy or Alembic yet.** The database is rebuilt from the feed, so there
  is nothing to migrate, and the SQL worth learning stays visible. Add them with PostgreSQL, or when
  the app first stores data that cannot be rebuilt.
- **No React Hook Form or Zod yet.** One four-field form does not need them; the weekly editor will.
- **ShiftReach has its own visual system** instead of the brief's navy and teal: Big Shoulders (a
  typeface drawn for Chicago) with Libre Franklin, flat lake blue, lamp yellow and ink, and
  transit-map lines and station markers. Red is reserved for the last ride and errors.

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
| `idx_stops_place (place_id)` | Which platforms make up this place? |

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/health`, `/data/status` | Loaded feed, coverage, freshness |
| `GET /api/v1/stops/search?q=` | Stop autocomplete |
| `GET /api/v1/example` | A sample question for the loaded feed |
| `POST /api/v1/shifts/ride-home` | The full answer, including every delay from 0 to 240 minutes |

Errors are `{code, message}`. "No schedule loaded" (503), "stop not found" (404) and "no ride fits"
(200 with a status) are deliberately different things.

## Roadmap

1. **LastBusHome**: done, apart from Docker and CI.
2. **Weekly analyzer**: arrive-by search and a week editor. Reuses `find_rides`.
3. **Transfers**: Connection Scan. Replaces `find_rides`; `ride_home.py` should barely change.
4. **Commute economics**: pure `Decimal` functions, no transit dependency.
   `effective hourly = (gross − transport cost) / (paid hours + commute hours)`
5. **Job comparison**, 6. **shift optimizer**, 7. **addresses, maps, hosting**, 8. **live data**.

Why Connection Scan for phase 3: it is one pass over departures sorted by time, short enough to
write and explain. Time-dependent Dijkstra needs a priority queue and careful edge functions. RAPTOR
handles transfer limits more naturally, but has more moving parts. The catch is that a maximum
number of transfers needs one label per transfer count at each stop.

## Main risks

| Risk | Handling |
|---|---|
| After-midnight trips filed under either service day | Every search reads both days |
| "No direct route" read as "no way home" | Separate status and wording |
| Schedule expires unnoticed | Coverage shown on every page; dates outside it are refused |
| A schedule taken as a guarantee | Stated beside every result |
| Host needs a 255 MB database file | Decide when choosing hosting |
