# Algorithms

How ShiftRun works out its answers. Every section names the source file, so the text can be checked against the code.

| | Algorithm | File |
|---|---|---|
| [1](#1-service-day-time) | Service-day time | `backend/app/gtfs_time.py` |
| [2](#2-importing-and-validating-the-schedule) | Importing and validating the schedule | `backend/app/ingest.py` |
| [3](#3-trips-with-changes-raptor) | Trips with changes: RAPTOR | `backend/app/raptor.py`, `timetable.py`, `journeys.py` |
| [4](#4-arrive-by-searching-a-mirrored-timetable) | Arriving by a time | `backend/app/timetable.py`, `journeys.py` |
| [5](#5-the-last-ride-home) | The last ride home | `backend/app/ride_home.py`, `routing.py` |
| [6](#6-repeating-commitments) | Repeating commitments | `backend/app/planner/calendar.py` |
| [7](#7-overlaps) | Overlaps | `backend/app/planner/conflicts.py` |
| [8](#8-can-i-get-there-in-time) | Can I get there in time? | `backend/app/planner/conflicts.py`, `travel.py` |
| [9](#9-pay) | Pay, and pay after travel | `backend/app/planner/earnings.py`, `commute.py`, `paycheck.py` |
| [10](#10-choosing-shifts) | Choosing shifts | `backend/app/planner/optimize.py` |
| [11](#11-comparing-a-calendar-with-the-plan) | Comparing a calendar with the plan | `backend/app/importer/compare.py` |
| [12](#12-vehicles-and-calendar-lanes) | Vehicles, and calendar lanes | `backend/app/planner/conflicts.py`, `frontend/src/planner/layout.ts` |

Symbols: *n* items in the period, *T* trips in a line, *L* labels kept by the optimizer. File paths in the sections are
relative to `backend/app/` unless they say otherwise. Timings are in [verification.md](verification.md#speed).

---

## 1. Service-day time

`gtfs_time.py`: `parse_gtfs_time`, `service_day_start`, `local_instant`

**Problem.** GTFS writes 1:30 AM on Saturday as `25:30:00` on Friday. A normal time type cannot hold hour 25, and adding
seconds to local midnight is an hour out on the two days a year when clocks change.

**Input and output.** The text `25:30:00` → the integer 91800. A service date and time zone → an instant in UTC.

**Method.** Times stay plain integers until the last step. A service day starts at *noon minus 12 hours*, which is how the
GTFS specification defines it. Noon exists exactly once every day; midnight is not so lucky.

**Cost.** O(1) time and space.

**Edge cases.** Both clock changes; trips after midnight; malformed times are refused.

**Alternatives.** Storing real datetimes for each departure would need a copy for every date. Integers are stored once
per service.

**Limits.** One time zone per feed, as the specification requires.

---

## 2. Importing and validating the schedule

`ingest.py`: `import_feed`, `_load`, `_load_walks`, `_pack_timetable`, `refuse_surprises`, `refresh_forever`

**Problem.** Turn a 100 MB zip from the internet into a database that can be trusted, without ever breaking the one in use.

**Input and output.** A GTFS zip → `schedule.sqlite3`, or a `FeedError` and no change at all.

**Data structures.** Files are read as streams of rows and written in batches of 50,000, so memory does not grow with
the feed. A dictionary maps CTA's text ids to small integers. Each trip's times are also packed into one block of integers for loading.

**Method.**

1. Check sizes (500 MB zipped, 4 GB unpacked) and that the required files exist.
2. Load into a *staging* file, with foreign keys checked at the end.
3. Group platforms into places, and find every pair of stops within 400 m.
4. For automatic refreshes, refuse a feed that does not cover today or has lost over half its trips.
5. Rename the staging file over the live one. A rename is atomic: readers see the old file or the new one, never half.

**Nearby stops.** Comparing 11,000 stops with each other is about 60 million distances. Instead, stops go into a grid of
squares one walk wide, and each is compared only with its own and the 8 squares around it.

**Cost.** O(r) time for *r* rows, plus the index sort. The walk grid takes O(s · d) for *s* stops with *d* neighbours,
instead of O(s²). Memory O(stops + trips); disk twice the database while importing.

**Edge cases.** Services defined only by exceptions; wrong or missing references; `frequencies.txt` (refused, because
treating intervals as fixed times gives wrong answers); a crash halfway (the staging file is thrown away); a damaged live file (replaced at the next refresh).

**Alternatives.** Updating tables in place needs long transactions and can mix two feeds. A `feed_id` column on every
table makes every query and index bigger.

**Limits.** One agency. Transfer rules between whole stations are not used. Walks are straight lines × 1.3.

---

## 3. Trips with changes: RAPTOR

`raptor.py`: `search`, `_ride`, `_walk_on` · `timetable.py`: `without_overtaking` · `journeys.py`: `Router`

**Problem.** The earliest arrival from A to B, for each number of rides up to a limit.

**Input and output.** Timetables of the service days involved, starting stops with times, target stops, the most rides
allowed → a list of the best arrival for 1 ride, 2 rides and so on, each only if it is earlier than the one before.

**Data structures.**

| Structure | Why |
|---|---|
| `Line`: trips with the same stops, in order, one integer array per stop | Binary search for "the next trip I can catch" |
| `at_stop`: stop → (line, position) | Which lines can I board here? |
| `by_ride`, `best`: stop → earliest arrival | Two records; see the walking trap |
| `Label` with a link to the previous one | Rebuild the trip at the end |

**Method.** After round *k* we know the earliest arrival at every stop using at most *k* rides.

```
round 0: you are at A at 8:00
each round:
  for every line serving a stop reached in the last round:
      ride along it, always on the earliest trip you could have caught
      note each stop where you arrive earlier than before
  walk on from those stops to others nearby (one walk, never two in a row)
```

**Example.** Leave A at 8:00. Two minutes are kept free for each change.

| Line | Times |
|---|---|
| Red | A 8:05 → B 8:15 → C 8:40 |
| Blue | B 8:16 → D 8:25, and B 8:20 → D 8:29 |
| Green | A 8:10 → D 8:50 |

| Round | B | C | D |
|---|---|---|---|
| 1 | 8:15 | 8:40 | 8:50 (Green) |
| 2 | – | – | 8:29 (Red, then the 8:20 Blue) |

You are ready at B at 8:17, so the 8:16 has gone. Both answers for D are kept: one is simpler, the other sooner.

**Cost.** One round is O(Σ stops on the lines reached · log T + walks). With *k* rides, at most *k* rounds. Memory is
O(stops reached) per search, plus the shared timetable. Results are bounded by the best arrival found so far, so most lines are left early.

**Edge cases.**

- **Walking trap.** You can walk to S by 8:10, and a bus also reaches S at 8:12. Dropping the bus looks right, but the
  walker has used their one walk, while the bus passenger may still walk on. So rides are compared only with rides.
- **Overtaking trap.** Binary search needs trips in the same order at every stop. An express that passes a local goes in a line of its own.
- **Two service days.** At 12:30 AM, last night's service is still running. Every search reads both days.
- **Step-free.** Stops with steps start as "already reached before everything", so nothing can improve on them, and
  no loop needs an extra check. "Not stated" counts as "no".

**Alternatives.**

| | Why not |
|---|---|
| Dijkstra on a time-expanded graph | Six million timetable rows become edges, and "at most two changes" needs extra state |
| Connection Scan | Would look at about 200,000 connections in a three-hour window. CTA has 864 stop patterns |
| A routing service | Would be sent people's homes and workplaces, and needs a key |

**Limits.** Scheduled times only. Walks are straight-line estimates. A bus that continues as another route counts as a change. No journey over 4 hours.

---

## 4. Arrive by: searching a mirrored timetable

`timetable.py`: `mirror` · `journeys.py`: `arrive_by`, `best`, `every_journey`

**Problem.** "What is the latest I can leave and be there by 9:00?" is a different question from section 3.

**Method.** Turn every time *t* into −*t* and reverse every line. "Latest departure to arrive by 9:00" becomes "earliest
arrival when leaving at −9:00". The same tested search answers both. A second search in the other direction then
removes useless waiting: if you must leave at 8:20 either way, take the version that arrives soonest.

**All useful trips in an evening** (`every_journey`): find the earliest arrival, then the latest departure that still
makes it. Step one second past that departure and repeat.

**Cost.** The same as section 3, twice. `every_journey` runs two searches per useful trip, not per minute. The mirrored
timetable is made once per service and kept, which doubles timetable memory.

**Alternatives.** A second, backwards RAPTOR would be faster to start but is a second algorithm to keep correct. Trying many departure times gives approximate answers.

**Edge cases and limits.** Boarding and alighting rules swap when mirrored. Walks are reversed too, since a transfer rule can apply in one direction only.

---

## 5. The last ride home

`ride_home.py`: `analyze`, `Evening`, `_scenario`, `_explain` · `routing.py`: `find_rides`, `_useful_pairs`

**Problem.** After a shift, which ride gets me home, and how many minutes can I stay late before none does?

**Input and output.** A shift end, closing time, walks, limits on waiting and total time → the recommended and last
rides, and a result for every delay from 0 to 240 minutes.

**Finding direct rides.** An index on `(stop, departure)` is sorted, so the database jumps to the first departure in the
window. The condition `d.stop_sequence > o.stop_sequence` stops anyone travelling backwards.

**Method.** Test all 241 minutes:

```
reach stop = shift end + closing + delay + walk
usable     = departs ≥ reach stop + buffer
             and wait ≤ limit
             and home time − leaving time ≤ limit
```

**Why not binary search?** It needs "works, works, fails, fails". With trains at 00:15 and 01:30 and a 45-minute wait
limit, reaching the stop at 00:20 fails (70-minute wait) but 00:50 works (40). The pattern is yes, no, yes.

**Cost.** O(log N + k·m) to find *k* departures of trips with *m* stops, then O(241 · r) for *r* rides: a few tens of
thousands of comparisons. The results also drive the slider, so moving it sends no requests.

**Edge cases.** CTA files after-midnight trips under either day, sometimes both conventions in one night. A trip can call
at a stop twice, as Loop trains do. The earliest *arrival* is recommended, since an express can leave later and arrive sooner.

**Limits.** Delays beyond four hours are not examined. A scheduled ride says nothing about whether it runs.

---

## 6. Repeating commitments

`planner/calendar.py`: `expand`, `happens_on`, `instants`, `split_by_day`

**Problem.** "Mondays at 9:00" → a dated list, correct when clocks change.

**Method.** Walk the dates and ask each commitment whether it happens. Keep the *clock time*, and convert it separately for
each date. Adding 7 × 24 hours instead would move a class to 8:00 or 10:00 after a clock change.

**Cost.** O(c · d) for *c* commitments and *d* days, then a sort. The API allows 42 days. Memory O(occurrences), with 10,000 as the most.

**Edge cases.** Overnight shifts; a time that does not exist (2:30 AM in March) or exists twice; dates skipped in a series.

**Alternatives.** Full iCalendar rules in the plan itself. Weekly repeats cover shifts and classes; imported series with
other rules are unrolled by the `recurring-ical-events` library instead.

**Limits.** Weekly repeats only for items typed in by hand.

---

## 7. Overlaps

`planner/conflicts.py`: `find_overlaps`

**Problem.** Which commitments are at the same time?

**Method.** Sort by start. For each item, look ahead only until something starts at or after its end. Everything later starts later still, so stop.

| Start | End | Looks ahead at | Result |
|---|---|---|---|
| A 9:00 | 14:00 | B (13:00 < 14:00), then C (17:00, stop) | A–B overlap 60 min |
| B 13:00 | 17:00 | C (17:00 is not before 17:00, stop) | none |
| C 17:00 | 19:00 | nothing | none |

**Cost.** O(n log n + k) time for *k* overlaps, O(n + k) space. The worst case is still O(n²), when everything overlaps,
because the answer itself is that long. It stops with a message at 10,000.

**Edge cases.** One ending exactly when the next starts is not an overlap. A long item can overlap several later ones.

**Alternatives.** Comparing every pair is O(n²) always. An interval tree answers single questions quickly but is more code for the same total.

---

## 8. Can I get there in time?

`planner/conflicts.py`: `check_travel`, `connect`, `free_gaps` · `planner/travel.py`: `Travel`

**Problem.** Between two commitments, is there enough time to close up, travel and get ready?

**Input and output.** Sorted occurrences, the plan, something that finds trips → conflicts with minutes and suggestions,
and the trips themselves.

**Method.** Ask one question per free gap: *what is the latest I could leave and still be on time?*

```
spare = latest departure − (previous end + closing up)
spare < 0            clash: "31 min short"
spare < your buffer  tight
```

`Travel` looks for an answer in this order: the same place, your own estimate, the CTA schedule. If none has one, the result is
`UNKNOWN`, a question for the user, and never zero minutes.

**Cost.** O(n) pairs in an ordinary week: each commitment looks ahead to the next confirmed one, past the optional ones
between. With many optional items close together it is O(n²) pairs, limited to 10,000. Each pair costs at most two searches. The 2,000 most
recent answers are kept, so asking about the same week again takes about a millisecond.

**Edge cases.**

- **An optional shift must not hide a problem.** With confirmed A and C and optional B between them, A→B, B→C *and* A→C are checked, because B may be turned down.
- **An online class in between** needs no travel, but the trip must fit on one side of it.
- **No vehicle at all** is different from "too little time" and from "date not covered by the schedule".

**Alternatives.** Fixed travel times per pair are simpler but wrong at night. All pairs of commitments would report trips nobody makes.

**Limits.** After a gap of 8 hours you are assumed to have gone home: a judgement, not a law.

---

## 9. Pay

`planner/earnings.py`: `pay_for`, `summarize`, `hourly_after_travel` · `planner/commute.py`: `work_travel` · `planner/paycheck.py`: `reconcile` · `planner/periods.py`

**Problem.** Pay per day, week, month, pay period, job and role, where every view adds up to the same cent.

**Data structures.** `Decimal`, never `float`: `0.1 + 0.2` is not `0.3` in floats. Whole minutes. A `Tally` per day, employer and role.

**Method.** Shifts are split at midnight, so any set of days adds up with nothing counted twice. Rounding both halves
separately could lose a cent, so the *running total* is rounded and each part is the difference:

| Part | Exact running total | Rounded | This part |
|---|---|---|---|
| 1 | 1.6683… | 1.67 | 1.67 |
| 2 | 3.3366… | 3.34 | 1.67 |

**After travel.** `(pay − travel cost) ÷ (paid hours + travel hours)`. Each trip counts once: home → gym → library → home is
three trips, although each of the two shifts "needs" a trip there and back.

**Pay periods.** `days since the start // 14`. Floor division makes dates before the first period work without a special case.

**Pay stubs.** Recorded hours are looked up with the key `(commitment, date)`: O(shifts + records). A record keeps its own rate, so a raise never rewrites history.

**Cost.** O(n) time and space for *n* shifts.

**Edge cases.** A rate that changes on a date; unpaid breaks; overnight shifts across two pay periods; shifts whose rate is not
known; travel that costs more than the pay.

**Alternatives.** Integer cents need the same care with rounding, and hourly rates with minutes give fractions of a cent anyway.

**Limits.** Before tax. No overtime rates, tips or deductions. A fare is one price per trip.

---

## 10. Choosing shifts

`planner/optimize.py`: `Optimizer.best`, `_attend`, `_undominated` · used by `planner/choices.py`

**Problem.** Some shifts are confirmed; others are only offered. Which offers should be taken, for the most pay, the most after
travel, the best pay per hour, a target, or a favourite job, without a new clash, a missed trip, too little rest or too many hours?

**Input and output.** The plan, a week, a priority → the offers to take, and `exact`: whether every combination that could
win was considered.

### Why simple methods fail

| Shift | Time | Pay |
|---|---|---|
| A | 9–13 | 4 h × $22 = $88 |
| B | 11–17 | 6 h × $18 = $108 |
| C | 14–18 | 4 h × $20 = $80 |

- **Best paid first** takes B and blocks the others: $108. A and C together pay **$168**.
- **Every combination** is always right, but 21 offers have 2,097,152, each needing a check of the whole week.
- **Weighted interval scheduling**, the textbook dynamic program, is O(n log n). It assumes any two shifts that do not overlap can
  follow each other. Here that depends on where you are, when you last worked and where the car is.

### Method

Dynamic programming over partial schedules, called **labels**. Items are taken in time order:

```
for each commitment, in time order:
    for each label: also try attending it (if the trip and the rest allow)
    for an offer: also keep every label that skips it
    in each situation, drop labels that another label matches or beats
check the winner with the full rules; if it fails, try the next best
```

- A label's **situation** is everything that affects the future: place, last shift, last offer taken, online items to fit
  around, and where each vehicle is parked. Two labels in the same situation have the same future.
- One may be **dropped** if another in the same situation is at least as good in *everything that can still matter*. For the most
  pay that is pay. With an hours limit, hours count too: $100 in 5 h and $110 in 8 h must both stay. For pay per
  hour, money and time are kept apart, because a ratio cannot be built up step by step. This is Pareto dominance.
- Trips and their cost come from the same `connect` and `Travel` as section 8, so the optimizer has no rules of its own.

**Data structures.** Immutable `Label` objects; a dictionary from situation to labels; cached edges between pairs of commitments.

### Cost

With *n* items and *L* labels kept after each step:

| | Time | Space |
|---|---|---|
| Extending labels | O(n · L) | O(L · n) for the lists of shifts taken |
| Dropping labels | O(n · L²) at worst, usually far less: labels are compared only within one situation | O(L) |
| Trips | At most O(n²) pairs, each searched once | O(n²) |
| Checking the answer | One full check of the week per try. Usually the first try passes | |

Without a limit, *L* could grow as 2ⁿ. `MOST_LABELS = 4000` stops that. After a cut the search keeps the 4,000 best
partial schedules, sets `exact = False`, and the page says that a better answer may exist.

### The worst case: no dropping at all

When **two confirmed in-person commitments overlap and the plan uses a car or bike**, there is no single
order in which to follow the vehicle. The label cannot know where it is, so two labels in the "same" situation may have different
futures, and dropping either could lose the best answer. The search then (`self.tangled`) keeps **every combination** and leaves the
vehicle to the final check. This is exhaustive search with an upper bound:

| Offers in the week | Labels | Result |
|---|---|---|
| Up to 11 | At most 2¹¹ = 2,048 | Every possible combination is kept: exact |
| 12 or more | Up to 2ⁿ, cut at 4,000 | Exact only if clashes keep the number below 4,000. Otherwise `exact = False` |

Measured on an Apple M1, one priority, made-up weeks built to trigger it:

| Offers | 6 | 8 | 10 | 12 | 14 | 16 | 21 |
|---|---|---|---|---|---|---|---|
| Seconds | 0.01 | 0.01 | 0.04 | 0.12 | 0.34 | 0.58 | 0.93 |
| Exact | yes | yes | yes | yes | no | no | no |

A second cost hides at the end. Because the vehicle is judged only then, a best-looking schedule can fail and the next is
tried: up to 4,000 full checks of the week, O(L · n log n). A limit of 20 seconds for each request (`limits.check_time`)
stops it with a message instead of blocking the server.

### Edge cases

- Overlaps already in the confirmed schedule are not the optimizer's fault and do not stop it.
- Offers that cannot fit even alone are left out first, with the reason.
- When travel costs more than the pay, working longer would make pay per hour *look* better, so such schedules are ranked by the loss.
- If nothing passes the final check, the answer is to take none, marked as not exact.

### How it is tested

Trying every combination is slow but obviously right, so it is the *oracle*. Random weeks are solved both ways and must score the same for
every priority. The oracle judges with the planner, not with the optimizer's code. Situations too rare for random weeks, such as a
parked car or a loss-making trip, have tests of their own.

**Alternatives.** An integer programming solver would handle the limits well, but pay per hour is a ratio, travel depends on the
sequence, and it adds a large dependency for about 20 offers. A greedy or random search is faster, but cannot say how good its answer is.

**Limits.** One week at a time. It suggests; it never changes a shift by itself. Confirmed shifts are never dropped.

---

## 11. Comparing a calendar with the plan

`importer/compare.py`: `compare`, `_follow`, `_find_recreated`, `_link_again` · `importer/events.py`

**Problem.** A calendar is read again and again. Apply what changed there without losing pay, notes or edits made here, and without
making anything twice.

**Input and output.** The plan, the events in a date range, whether that list is complete → one `Change` per event. Nothing is
saved by the comparison itself.

**Data structures.** A dictionary of imported commitments by `uid|original start`. Each commitment carries `source`: a copy of what the
calendar said last time.

**Method.** A three-way comparison, as Git does for merges:

| Before | Now | Yours | Result |
|---|---|---|---|
| 4–8 | 4–8 | 4–8 | Nothing to do |
| 4–8 | 4–8 | 4–9 | Your edit stays |
| 4–8 | 5–9 | 4–8 | Offer the calendar's change |
| 4–8 | 5–9 | 4–9 | Both changed: you choose |

With only two versions, rows 2 and 3 look the same.

**No doubles**, in four layers:

1. The same event has the same key. A repeated event uses its *original* start, so a moved class is still that class.
2. A commitment's id is a hash of calendar and key, so saving twice writes the same item.
3. A shift deleted and made again under a new id is recognised: same title and time, or the only one with that title gone *and* the only one new that day.
4. After disconnecting, shifts that were kept are found again by their id when the calendar is connected again.

An event that merely looks like something typed in by hand is marked as a possible duplicate, and the user decides.

**Cost.** O(e + c) dictionary lookups for *e* events and *c* commitments, plus a sort of the changes. Recognising re-created shifts
is O(gone · new), both normally tiny. At most 1,500 events.

**Edge cases.** A file that covers only part of the range (missing events are then not treated as cancelled); all-day events
(listed, not imported); rules that repeat hourly or faster (refused, since a tiny file could describe millions of events).

**Alternatives.** Delete and import again loses pay and notes. "Newest wins" loses edits. Matching by title and time alone merges separate shifts.

**Limits.** Two re-created shifts with one title on one day are not guessed: all are shown.

---

## 12. Vehicles, and calendar lanes

**Where is the car?** `planner/conflicts.py`: `check_vehicles`, `move_vehicle`. Sort the trips and remember one thing: where the car
is. A trip by car must start there and moves it. O(n log n) time, O(n) space for the sort. If a trip has a time but no way of travel, the car's place becomes
*unknown*, and nothing is reported until the next trip by car. The optimizer uses the same one-step function.

**Side-by-side blocks.** `frontend/src/planner/layout.ts`: `layOut`. Give each block the first lane whose last block has ended, or open a
new one. When a block starts after every lane has ended, the group is finished and shares one lane count. O(n log n + n · lanes).

---

## Checked by separate means

| Part | Checked against |
|---|---|
| RAPTOR, both directions, step-free | Brute force over every sequence of rides on random networks |
| Ride home | A separate minutes-only calculation on random timetables |
| Overlaps | Sets of quarter hours |
| Pay | Days add up to weeks, jobs add up to weeks, order does not matter |
| Choosing shifts | Every combination |
| Calendar comparison | Importing twice must leave the plan byte for byte equal |

What was compared with real CTA data is in [verification.md](verification.md).
