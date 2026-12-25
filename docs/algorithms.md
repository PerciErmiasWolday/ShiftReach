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

## Write these yourself

Delete the body, keep the tests, and make them pass again. Easiest first:

1. `parse_gtfs_time`: validation and integer arithmetic
2. `active_services`: sets
3. `_useful_pairs`: sorting, then one sweep. This idea returns in transfer routing
4. `Evening.works` and `_scenario`: turning rules into conditions
5. The `_PAIRS` SQL: a self-join. Run it under `EXPLAIN QUERY PLAN`, drop the index, and compare
6. Next: Connection Scan for transfers
