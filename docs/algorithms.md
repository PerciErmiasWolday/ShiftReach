# How the answers are worked out

## 1. Service-day time: `parse_gtfs_time`, `service_day_start`

**Problem.** GTFS writes 1:30 AM on Saturday as `25:30:00` on Friday. `datetime.time` cannot hold 25.

**Naive approach.** Add the seconds to local midnight. This is an hour out when clocks change.

**What we do.** Store plain integers (`25:30:00` → 91800) and count from "noon minus 12 hours" in UTC,
which is how the specification defines a service day.

## 2. Which services run: `active_services`

Start with a set of the services whose weekly pattern includes the date. Add exception type 1 and
remove type 2. A set suits this: adding, removing and membership tests are all O(1).

## 3. Direct rides: `find_rides`

**Naive approach.** For every trip in the city, check whether it visits A and then B. That is about
six million rows per question.

**What we do.** The index on `(stop, departure)` is sorted, so the database uses binary search to jump
to the first departure in the window. For each one it reads the rest of that trip. The join condition
`d.stop_sequence > o.stop_sequence` is what stops anyone travelling backwards.

Cost: O(log N + k·m), for k departures in the window and m stops per trip.

**The trap.** Both yesterday's and today's service day must be read. CTA uses both conventions in one
night. On the Orange Line on Friday 8 January 2027, the 12:28 AM train is Friday's `24:28`, and the
12:43 AM train is Saturday's `00:43`. Reading only Friday would put the last train 75 minutes too early.

**Another trap.** A trip can call at a stop twice, as Loop trains do. `_useful_pairs` keeps a pairing
only if no other pairing leaves later and arrives no later.

## 4. How late can I leave: `analyze`

```
reach stop = shift end + closing + delay + walk
usable     = departs ≥ reach stop + buffer
             and wait ≤ limit
             and home time − leaving time ≤ limit
```

**Tempting approach.** Binary search for the largest delay that works.

**Why it is wrong.** Binary search needs "works, works, works, fails, fails". Take trains at 00:15 and
01:30 with a 45-minute wait limit. Reaching the stop at 00:20 fails (70-minute wait) but 00:50 works
(40-minute wait). The pattern is yes, no, yes.

**What we do.** Test all 241 minutes from 0 to 240. With r rides in memory that is O(241·r), a few
tens of thousands of comparisons. The answer is the minute before the first failure. The results also
drive the slider, so moving it sends no requests.

**Choosing a ride.** Earliest arrival home, not earliest departure: in the demo network, the 23:20
express beats the 23:10 train.

## 5. How this is tested

- Expected times are read by hand from the timetable at the top of `app/synthetic.py`.
- A property test generates random timetables and limits, and compares the engine with a separate
  minutes-only calculation.
- The Roosevelt → Midway example was compared with the raw CTA files by a script sharing no code with
  the app.

# Planning the week

## 6. Repeating commitments: `expand`

**Input:** the plan and a date range. **Output:** occurrences sorted by start.
For each commitment, walk the dates in the range and ask `happens_on`. O(c·d) for c commitments and d
days, which is small (500 × 44 at most).

**The trap.** Do not turn "Mondays at 9:00" into an instant once and add 7 × 24 hours. When the clocks
change, class would move to 8:00 or 10:00. Keep the clock time, and convert it separately for each date.

## 7. Overlaps: `find_overlaps`

**Naive approach.** Compare every pair: O(n²).

**What we do.** Sort by start. For each item, look ahead only until something starts at or after its
end. Everything later starts later still, so stop. O(n log n + overlaps).

| Start | End | Looks ahead at | Result |
|---|---|---|---|
| A 9:00 | 14:00 | B (13:00 < 14:00), then C (17:00, stop) | A–B overlap 60 min |
| B 13:00 | 17:00 | C (17:00 is not before 17:00, stop) | none |
| C 17:00 | 19:00 | nothing | none |

**Correctness.** A test lists every quarter hour each shift covers as a set and intersects the sets.
That slow, obvious answer must match the fast one on random weeks.

**Exercise.** Return the longest stretch when three or more things overlap at once. Hint: turn starts
into +1 and ends into −1, sort, and keep a running count.

## 8. Can I get there: `check_travel`

```
available = next start − previous end
required  = closing up + travel + being early
spare     = available − required      (< 0: clash,  < your buffer: tight)
```

It checks neighbours, not all pairs, with three subtleties:

- **An optional shift must not hide a problem.** With confirmed A and C and optional B between them,
  A→B, B→C *and* A→C are checked, because B may be turned down.
- **An online class in between** needs no travel, but the trip must fit on one side of it. So
  `longest_gap` is measured, not the total free time.
- **A missing travel time is a question, not a zero.** The app asks for it.

After an 8-hour gap we assume you went home. That number is a judgement, not a law.

## 9. Pay: `pay_for`, `summarize`

**Naive approach.** `hours * rate` with floats. Then `0.1 + 0.2 == 0.30000000000000004`, and totals
drift by cents.

**What we do.** Whole minutes and `Decimal`, rounded to the cent once per shift.

**Splitting at midnight.** Saturday 22:00 to Sunday 03:00 counts 2 hours on Saturday and 3 on Sunday, so
any set of days adds up with nothing counted twice. Rounding both parts separately could lose a cent, so
the *running total* is rounded and each part is the difference:

| Part | Exact running total | Rounded | This part |
|---|---|---|---|
| 1 | 1.6683… | 1.67 | 1.67 |
| 2 | 3.3366… | 3.34 | 1.67 |

**Dated rates.** The rate used is the latest one that had started by that date. A raise never changes
what earlier shifts paid.

**Correctness.** On random weeks: days add up to the week, jobs add up to the week, reordering the input
changes nothing, and removing optional shifts leaves confirmed pay unchanged.

**Exercise.** Add a night premium of $1.50 an hour from 22:00 to 06:00. Hint: cut shifts at those times
too, as `split_by_day` does at midnight.

## 10. Side-by-side calendar blocks: `layOut` (TypeScript)

Give each block the first lane whose last block has ended; open a new lane if there is none. When a block
starts after every lane has ended, the group is finished and they all share its lane count.

# Trips with changes

## 11. The fewest rides, the earliest arrival: `raptor.search`

**Naive approach.** Try every ride from A, then every ride from everywhere those reach, and so on. The
number of combinations explodes.

**Why not plain Dijkstra?** It finds the earliest arrival but not "with at most two changes", and it
would treat six million timetable rows as edges.

**What we do.** RAPTOR works in rounds. After round k we know the earliest arrival at every stop using
at most k rides.

```
round 0: you are at A at 8:00
each round:
  for every line serving a stop reached in the last round:
      ride along it, always on the earliest trip you could have caught
      note each stop where you arrive earlier than before
  walk on from those stops to others nearby (one walk, never two in a row)
```

Each line is walked once per round, and finding "the earliest trip I can catch" is a binary search.
Cost per round: O(stops on the lines reached · log trips).

**Worked example.** Leave A at 8:00. Two minutes are kept free for each change.

| Line | Times |
|---|---|
| Red | A 8:05 → B 8:15 → C 8:40 |
| Blue | B 8:16 → D 8:25, and B 8:20 → D 8:29 |
| Green | A 8:10 → D 8:50 |

| Round | B | C | D |
|---|---|---|---|
| 1 | 8:15 | 8:40 | 8:50 (Green) |
| 2 | – | – | 8:29 (Red, then the 8:20 Blue) |

At B you are ready at 8:17, so the 8:16 has gone. Both answers for D are kept: one is simpler, the
other sooner.

**The walking trap.** Suppose you can *walk* to stop S by 8:10, and a bus also reaches S at 8:12. It is
tempting to discard the bus because it is later. But the walker has used their one walk, while the bus
passenger may still walk on from S. So rides are compared only with rides (`by_ride`). An early version
got this wrong, and the brute-force test caught it.

**The overtaking trap.** Binary search needs trips in order at every stop. An express that passes a
local breaks that, so `without_overtaking` puts it in a line of its own.

## 12. "Arrive by" without a second algorithm: `mirror`

Turn every time t into −t and reverse every line. "The latest I can leave and arrive by 9:00" becomes
"the earliest I can arrive, leaving at −9:00". The same tested search answers both.

Then search once more in the other direction from the answer. It removes pointless waiting: if you must
leave at 8:20 either way, take the version that arrives soonest.

## 13. Every journey in an evening: `every_journey`

Find the earliest arrival, then the latest departure that still makes it. That is one useful journey.
Step one second past its departure and repeat. The number of searches depends on the number of useful
journeys, not the number of minutes.

## 14. How trips with changes are tested

- On small random networks, a brute-force search tries every sequence of rides and walks. RAPTOR must
  find the same arrival for every number of rides, forwards and backwards.
- On the real CTA schedule, 80 random trips were compared with a separate script that scans all 201,227
  connections. 79 agreed. In the other, ShiftRun found a 7-minute walk the script does not consider.

**Exercise.** Prefer the journey with fewer changes when it arrives at most 5 minutes later. Hint:
`search` already returns one answer per number of rides.

# Importing a calendar

## 15. Who changed it: `compare`, `_follow`

**Naive approach.** Delete everything imported last time and import again. That loses your pay rates,
notes and edits. The next idea, "overwrite when different", loses them too.

**What we do.** A three-way comparison, the same idea Git uses to merge. For each event there are three
versions: what the calendar said **before** (saved in `source`), what it says **now**, and what **you**
have.

| Before | Now | Yours | Result |
|---|---|---|---|
| 4–8 | 4–8 | 4–8 | nothing to do |
| 4–8 | 4–8 | 4–9 | your edit stays |
| 4–8 | 5–9 | 4–8 | offer the calendar's change |
| 4–8 | 5–9 | 4–9 | both changed: you choose |

With only two versions, rows 2 and 3 look the same: "calendar and plan differ".

**Identity.** An event is found again by its UID, plus the *original* start for one repeat of a series.
Using the original start means a class moved from 9:00 to 11:00 is still the same class. Commitment ids
are a hash of that identity, so saving the same import twice cannot create two shifts.

**Cost.** One dictionary lookup per event: O(events + commitments).

**How it is tested.** Each row above is a test. Another imports twice and requires the plan to be
byte-for-byte equal.

**Exercise.** Do the same for the event's place: if the calendar's location text maps to one of your
places, offer to change the place too.

## Functions Perci Should Be Able to Implement Independently

Delete the body, keep the tests, and make them pass again. Easiest first:

1. `parse_gtfs_time`: validation and integer arithmetic
2. `active_services`: sets
3. `_useful_pairs`: sorting, then one sweep. This idea returns in transfer routing
4. `Evening.works` and `_scenario`: turning rules into conditions
5. The `_PAIRS` SQL: a self-join. Run it under `EXPLAIN QUERY PLAN`, drop the index, and compare
6. `happens_on` and `expand`: dates and conditions
7. `rate_on`: filter, then `max` with a key
8. `find_overlaps`: sorting, and knowing when to stop
9. `split_by_day` and `pay_for`: `Decimal`, and rounding a running total
10. `longest_gap`, then `check_travel`: the hardest here, because of the special cases
11. `mirror`: small, but draw it on paper first
12. `without_overtaking`: a greedy grouping, like `layOut`
13. `_follow`: write the four-row table as conditions
14. `_ride`, then `search`: RAPTOR itself. Start with one line and one round
