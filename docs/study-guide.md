# Study guide

Five components carry most of the engineering in ShiftRun. For each: where it is, how it runs, what to rebuild yourself, and questions an
interviewer might ask. The full explanations are in [algorithms.md](algorithms.md).

**How to use it.** Take one component at a time. Read the test file first, then trace one small example on paper. Then make a branch, delete
the body of a function marked *rebuild*, and make its tests pass again without looking:

```bash
git switch -c study
cd backend && .venv/bin/pytest tests/test_planner.py -k overlap     # run only what you are rebuilding
```

| | Component | The idea to take away |
|---|---|---|
| [1](#1-schedule-import) | Schedule import | Build aside, check, swap in one step |
| [2](#2-trip-search) | Trip search | Dynamic programming in rounds |
| [3](#3-conflict-detection) | Conflict detection | Sort, sweep, and know when to stop |
| [4](#4-choosing-shifts) | Choosing shifts | State design and Pareto dominance |
| [5](#5-calendar-comparison) | Calendar comparison | Three-way merge and idempotency |

## 1. Schedule import

**Files.** `backend/app/ingest.py`, `db.py`, `gtfs_time.py`. Tests: `test_ingest.py`, `test_gtfs_time.py`, `test_production.py`

**Flow.** `refresh_forever` → `refresh` → `download` → `import_feed` → `_load` into a staging file → `refuse_surprises` → `os.replace` → the server
opens the new file at the next question.

**Data structures.** Generators that stream rows; dictionaries from text ids to integers; a grid (dictionary from square to stops) for nearby stops; SQLite indexes.

**Tradeoff.** A full rebuild every time costs a minute and twice the disk. In return there are no migrations, no half-updated schedule, and going back is trivial.

**Rebuild, easiest first.** `parse_gtfs_time` · `active_services` in `routing.py` · the grid in `_load_walks`

**Questions**

1. *The process is killed in the middle of an import. What do users see, and why?*
   <details><summary>Points to make</summary>The old schedule. All writing went to another file; a rename on one filesystem is atomic, and open readers keep the old file. The leftover staging file is deleted at the start of the next import.</details>
2. *How would you find all pairs of 11,000 stops within 400 m without comparing every pair?*
   <details><summary>Points to make</summary>Put stops in squares as wide as the limit and compare with 9 squares. Near-linear when stops are spread out, still O(n²) if all share a square. Mention that a degree of longitude shrinks with latitude, and alternatives such as a k-d tree.</details>

## 2. Trip search

**Files.** `backend/app/raptor.py`, `timetable.py`, `journeys.py`. Tests: `test_journeys.py`

**Flow.** `Router.best` → `_layers` picks the service days → `search` → each round: collect lines, `_ride` along each, `_walk_on` → `_legs` follows the
labels backwards → a second search the other way trims waiting.

**Data structures.** Integer arrays per stop for binary search; `at_stop` from stop to lines; two dictionaries of earliest arrivals; labels linked to their predecessors.

**Tradeoff.** Fast answers for "at most *k* changes", paid for with about 330 MB of memory and 3 seconds of loading.

**Rebuild, easiest first.** `mirror` (draw it first) · `without_overtaking` · `_ride` · `search`, starting with one line and one round

**Questions**

1. *Why RAPTOR and not Dijkstra?*
   <details><summary>Points to make</summary>Two criteria: arrival time and number of rides. Rounds give the second for free. Lines are scanned as arrays instead of pushing millions of timetable edges through a priority queue. Dijkstra works, with the number of rides added to the state.</details>
2. *You have an "earliest arrival" search. How do you answer "latest departure to arrive by 9:00" without writing a second one?*
   <details><summary>Points to make</summary>Negate times and reverse lines, walks, and boarding rules. The benefit is one algorithm to test; the cost is a second copy of the timetable in memory.</details>

## 3. Conflict detection

**Files.** `backend/app/planner/calendar.py`, `conflicts.py`, `travel.py`, `workout.py`. Tests: `test_planner.py`

**Flow.** `work_out` → `expand` turns repeats into dated items → `find_overlaps` → `check_travel` → `connect` asks `Travel.arrive_by` for each gap → `check_vehicles` → one `WorkOut`.

**Data structures.** One list sorted by start; `Occurrence` objects with instants in UTC; a cache of recent trips.

**Tradeoff.** `Travel` is passed in as a small interface (`TravelFinder`), so rules can be tested with a made-up travel time. It is one more layer to follow while reading.

**Rebuild, easiest first.** `happens_on` · `find_overlaps` · `split_by_day` · `free_gaps` · `check_travel`

**Questions**

1. *Find all overlapping pairs among n intervals. What is the cost, and when is it still quadratic?*
   <details><summary>Points to make</summary>Sort, then look ahead until a start is at or after this end: O(n log n + k). When everything overlaps, k itself is n²/2, so no method that lists them can do better. Say what a server should do then.</details>
2. *A class is every Monday at 9:00. How do you store it so it survives a clock change?*
   <details><summary>Points to make</summary>Store local date, clock time and time zone; convert each date separately. Adding 7 × 24 hours to an instant is an hour out. Mention times that do not exist or happen twice.</details>

## 4. Choosing shifts

**Files.** `backend/app/planner/optimize.py`, `choices.py`. Tests: `test_choices.py`

**Flow.** `optimize` → `Optimizer(...)` sorts items → `best(priority)` → for each item `_attend` extends labels, `_undominated` drops the hopeless ones → the best finished schedule
passes `problems`, the full rules, or the next is tried.

**Data structures.** Immutable `Label`; a dictionary from *situation* to labels; cached `Edge` objects.

**Tradeoff.** Exact in ordinary weeks and honest about the rest: at most 4,000 labels, then `exact = False`. When confirmed shifts overlap and a car is used, nothing can be dropped
safely, and it becomes a bounded exhaustive search ([details](algorithms.md#the-worst-case-no-dropping-at-all)).

**Rebuild, easiest first.** `_undominated` · weighted interval scheduling on a list with `bisect` (new code, compare it with every combination) · `best` without travel, rest or limits, then add one rule at a time

**Questions**

1. *Why does taking the best-paid shift first fail, and what do you do instead?*
   <details><summary>Points to make</summary>One shift can block two that pay more together: $108 against $168. Weighted interval scheduling: sort by end; best(i) = max(skip, pay + best before it starts). O(n log n).</details>
2. *When is it safe to throw a partial solution away?*
   <details><summary>Points to make</summary>When another in the same state is at least as good in everything the future can depend on. If the state forgets something, such as where the car is, answers become wrong without any error. Say how you would catch that: compare with every combination on random small cases.</details>

## 5. Calendar comparison

**Files.** `backend/app/importer/compare.py`, `events.py`; `frontend/src/sync/engine.ts`, `planner/edit.ts`. Tests: `test_importer.py`, `frontend/src/test/sync.test.tsx`

**Flow.** `sync` → `readCalendar` → `POST /calendar/preview` → `compare`: match by key, `_find_recreated`, `_follow` or `_classify` → the browser applies what the user allowed (`applyImport`) and saves history for undo.

**Data structures.** A dictionary from `uid|original start` to commitment; `source`, the last known calendar version; ids made from a hash.

**Tradeoff.** Every check compares the whole range. More work than applying a list of changes, but a lost or repeated check cannot cause damage.

**Rebuild, easiest first.** `_follow` from its four-row table · `_find_recreated` · `compare` without duplicates

**Questions**

1. *Calendar and plan differ. How do you know who changed it?*
   <details><summary>Points to make</summary>Two versions cannot tell you. Keep the last known calendar version as the common ancestor and do a three-way comparison, as Git does. If both changed, ask.</details>
2. *How do you make "sync" safe to run twice, or in two tabs at once?*
   <details><summary>Points to make</summary>Stable ids from the event's identity, so writing twice gives the same item; comparing full state instead of applying steps; a lock across tabs; checking that the plan is still the one that was sent before saving the answer.</details>

## More to build

1. Return the longest stretch when three or more things overlap at once. Hint: starts are +1, ends are −1.
2. Add a night premium of $1.50 an hour from 22:00 to 06:00. Hint: cut shifts at those times too, as `split_by_day` does at midnight.
3. Prefer a trip with fewer changes when it arrives at most 5 minutes later. Hint: `search` already returns one answer per number of rides.
4. Remove `last_shift` from `Label.situation`. Predict which test fails, then run them.
5. Run the SQL in `routing.py` under `EXPLAIN QUERY PLAN`, drop an index, and compare.
