# What works, and how we know

State of version 0.4.0-beta.1 on December 26, 2026. This page exists so that nobody has to guess what "works" means.

- [Status by feature](#status-by-feature)
- [Outside services](#outside-services)
- [Checks against something independent](#checks-against-something-independent)
- [Automated tests](#automated-tests)
- [Speed](#speed)
- [Known limits](#known-limits)
- [Not verified](#not-verified)

## Status by feature

| Word | Meaning |
|---|---|
| Tests | Automated tests in this repository cover it |
| Real CTA data | Compared with CTA's published files or printed timetables, not only with ShiftRun itself |
| By hand | Entered through the pages, with the result worked out separately first |

| Feature | Tests | Real CTA data | By hand |
|---|---|---|---|
| Jobs, roles, dated pay rates | Yes | | Yes |
| Shifts and classes: repeating, overnight, clock changes | Yes | | Yes |
| Pay by day, week, month, job and role | Yes | | Yes |
| Overlaps, and too little time to travel | Yes | Yes | Yes |
| Trips with up to 3 changes, leaving at or arriving by | Yes | Yes | |
| Step-free trips, from CTA's markings | Yes | Yes | |
| Last ride home, and how late you can stay | Yes | Yes | Yes |
| Choosing between optional shifts | Yes | Yes | Yes |
| What-ifs, goals, pay periods, pay stubs | Yes | | Yes |
| Calendar files (`.ics`) | Yes | | Yes |
| Backup, restore, undo, delete everything | Yes | | Yes |
| Automatic schedule refresh | Yes | Yes, including no network and a damaged file | |
| Google Calendar and Outlook | Against simulated accounts | | |
| Optional calendar service on the server | Against simulated accounts | | |

## Outside services

| Service | State |
|---|---|
| **CTA schedule** | Real. Downloaded from CTA and used daily in development |
| **Google Calendar** | **Not verified with a real account.** The real sign-in page opens, accepts the app and asks for the two read-only permissions. No real calendar has been read yet. Everything after that was tested against simulated replies that follow Google's documentation |
| **Outlook** | **Not verified.** Never connected to Microsoft. Simulated replies only |
| **WhenToWork** | **Not verified.** ShiftRun never talks to it. Shifts would arrive through its export to Google Calendar, which has not been tried |
| Live CTA arrivals and alerts, Metra, Pace | Not built |
| Hosting | Not deployed. The containers were tested on a laptop, `fly.toml` not on Fly.io |

**Needs credentials:** Google (client ID), Outlook (client ID), and the calendar service (IDs, secrets and a key). Everything else works without any.
**Needs hosting:** notices from Google and Microsoft, and any use on another person's device.

How to run the real calendar tests: [Google](google-calendar.md#test-it-with-your-account), [all providers](calendar-sync.md#test-it-with-a-real-account).

## Checks against something independent

These used separate programs that share no code with ShiftRun. They were run by hand and are not part of the test suite.

| Check | Result |
|---|---|
| 1,205 random trips on CTA's raw files: direct, with changes, overnight, weekend, holiday, step-free | Same arrival every time |
| 750 "arrive by" questions | On time, and no later departure existed |
| CTA's printed Yellow Line timetable, 5 kinds of day | 724 of 724 departures match to the minute |
| CTA's printed Red Line timetable, weekday and Saturday | 226 of 226 match to the minute |
| Pay for 12,954 random shifts, across both clock changes | Exact to the cent |
| 3,600 goal and pay period figures; 400 pay stub comparisons | All match |
| Optimizer against every combination: 72,000 made-up weeks, 368 questions on the CTA schedule | Same value every time |

About a quarter of the random trips had no answer; both programs agreed. Both assume the same walking speed and 2 spare minutes per change.
Nobody has walked the changes, and it was **not** compared with CTA's trip planner or Google Maps.

**Calendar changes, against simulated Google in Chrome.** Job A pays $20 an hour, job B $25.

| Step | Expected and shown |
|---|---|
| Import a 4-hour shift at job A | $80 |
| Add a 5-hour shift at job B | $205 |
| Lengthen the first to 6 hours | $245 |
| Check again, several times | Nothing doubled |
| Make them overlap; then leave too little time between | An overlap warning; "31 min short" |
| Delete one shift | $120 |
| Disconnect, connect again | Kept, recognised, not doubled |
| Change it while the page is open | Picked up at the next 5-minute check |

Also: lost network, expired sign-in, two calendars, an overnight shift, an unpaid class.

## Automated tests

| Check | Result |
|---|---|
| Backend (`pytest`, with Hypothesis) | 285 passed |
| Frontend (`vitest`) | 70 passed |
| Types (`mypy --strict`, `tsc`), lint, formatting | Clean |
| Both container images, 11 checks each | Passed |
| `docker compose up` with empty volumes and the real CTA download | Ready, `"status":"ok"` |
| Known vulnerabilities (`npm audit`, `pip-audit`) | None |
| Secrets in files and in every commit (gitleaks) | None |
| Install from a fresh copy with empty caches, following the README | Passed |
| Automatic accessibility scan (axe), 1280 and 360 px wide | No violations |

They need no network, accounts or CTA data: a small made-up transit network stands in. The same commands run in
[GitHub Actions](../.github/workflows/ci.yml) on every push to `main` and every pull request.

## Speed

`backend/benchmarks.py` on an Apple M1 laptop with 8 GB of memory and the full CTA schedule (about six million stop times):

| Question | Seconds |
|---|---|
| Load the schedule, once at the start | 2.9 |
| One trip, leaving at a time: median, slowest of 60 | 0.14, 0.34 |
| One trip, arriving by a time: median, slowest of 60 | 0.13, 0.38 |
| Check a new week; the same week again | 0.98; 0.001 |
| Choose among 21 offers | 0.73 |
| Choose, worst case ([explained](algorithms.md#the-worst-case-no-dropping-at-all)) | 1.2 |
| Memory | 324 MB |

30 people asking about new weeks at the same moment: all answered, the last after 6.7 seconds.

**Repeat it**

```bash
cd backend
.venv/bin/python -m app.ingest cta      # the real schedule
.venv/bin/python benchmarks.py          # about a minute; fails if a limit is exceeded
```

Those numbers are from a quiet laptop. With other programs busy, the same run took about 1.6 times as long.
Stops and times come from a fixed random seed, so runs are comparable. The CTA schedule changes about monthly, which shifts results a
little. A small shared server is slower than this laptop; **that has not been measured**.

## Known limits

| Area | Limit |
|---|---|
| **Overtime** | Not calculated. Hours over 40 are paid at the normal rate, which is too low where overtime applies |
| **Tax** | Pay is before tax and deductions. No tips |
| **Live service** | Published schedule only. No delays, cancellations or closed elevators |
| **Travel time** | Walks between stops are straight-line estimates. Walking, cycling and driving use your own numbers. A fare is one price per trip, without passes or transfer discounts |
| **Offline** | The page keeps the schedule you typed in, but answers need the server. There is no offline mode |
| **Calendar sync** | In the browser it runs only while ShiftRun is open, and Google asks for a click about every hour. No sync between devices |
| **Calendars** | All-day events, and events over 24 hours, are listed but not imported |
| **Optimizer** | One week at a time, and may not check every combination in rare large weeks. It says so |
| **Area** | CTA only |
| **Data** | One browser on one device. Clearing it deletes the plan, unless there is a backup |
| **Size** | One server process. Fine for tens of people, not thousands |

## Not verified

- Any real Google, Microsoft or WhenToWork account
- A real iPhone or Android phone. Safari's engine was tested on Linux, before calendar sync was added
- A screen reader, used by someone who relies on one
- Speed, memory and HTTPS on a real host
- Walking and change times on the street
- Whether people outside the project understand it. No beta has been held; the plan is in [beta-plan.md](beta-plan.md)
