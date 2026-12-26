# Readiness audit, December 25, 2026

> Written before version 0.4. What has been done about its blockers since is in
> [release-readiness.md](release-readiness.md).

Is ShiftRun ready for a private beta with real workers? This report covers the code up to commit `563a1a4`.

## 1. Summary

**Ready for a small, supervised beta once it runs behind HTTPS and the blockers in section 9 are done.
Not ready for open sign-up.** Testers would type in shifts or import a calendar file.

- The arithmetic and the transit search held up against separate programs written for this audit.
- The weak spots were around them: forms, wording, recovery and keyboard use. The audit confirmed and fixed
  16 defects. The worst let one odd value, such as a goal of 0, break every page.
- Google Calendar and WhenToWork have never been tried with a real account, so do not promise them yet.
- Everything is based on the published schedule. ShiftRun cannot see a late or cancelled train.

How to read the words used below:

| Word | Meaning |
|---|---|
| Tests | The project's own automated tests cover it |
| Verified | Checked by something that shares no code with ShiftRun, or by hand |
| Scripted | Used in a real browser by a script, and the result checked |
| Needs credentials | Built, but needs an account or key only you can create |
| Needs people | Only real users can settle it |
| Not built | Does not exist |

## 2. What works, and how we know

"Interface" means a page uses it. Everything in the first table has an implementation on both sides.

| Feature | Tests | Real-world check | Known limits |
|---|---|---|---|
| Jobs, roles, rates that change on a date | Yes | Scripted, verified | |
| Shifts and classes, repeating, overnight | Yes | Scripted, verified | Weekly repeats only |
| Pay by day, week, month, job, role | Yes | Verified: 12,954 random shifts, exact to the cent | Before tax, no overtime rates |
| Clocks changing | Yes | Verified: both changes in the random shifts | |
| Overlaps and too little time between places | Yes | Scripted | |
| Goals and pay periods | Yes | Verified: 3,600 figures | Travel cost in goals was only bounded, not recomputed |
| Hours worked against a pay stub | Yes | Verified: 400 periods | Explains differences, does not judge |
| Bus and train trips, up to 3 changes | Yes | Verified: see section 3 | Published schedule only |
| Step-free trips | Yes | Verified: about 1 in 5 of the random trips | No live elevator status |
| Last ride home, how late you can leave | Yes | Scripted | One evening at a time |
| Choosing shifts | Yes | Verified: see section 4 | One week, up to 4,000 partial plans kept |
| What if | Yes | Scripted: nothing is saved | |
| Own time, price and way (foot, bike, car, shared ride) | Yes | Verified within choosing shifts | You enter the time. No route is calculated |
| Calendar file (`.ics`) import | Yes | Scripted | All-day events are listed, not imported |
| Saving, undo, backup, restore, delete | Yes | Scripted: survives restarts, delete leaves nothing | One browser, no sync |
| Refreshing the CTA schedule | Yes | Done for real, including no network and a damaged file | |

| Feature | State |
|---|---|
| Google Calendar import | **Needs credentials.** Built, tested on made-up replies |
| WhenToWork through Google Calendar | **Needs credentials**, and a WhenToWork account |
| Live CTA arrivals and alerts | **Not built.** Needs a key you apply for |
| Metra, Pace | **Not built** |
| Calculated walking, cycling or driving times | **Not built** |
| Accounts, sync between devices, notifications | **Not built** |

There are 11 API endpoints. Pages use 10; `/health` is for whoever runs the server. No placeholders or fixed
demo results were found. "Look around a sample week" is a made-up week and says so. Six feed fields that the
API returns, such as `trip_count`, are not shown anywhere.

### The student week

A made-up student with 4 jobs, 2 classes and 8 confirmed shifts, 1 overnight and 2 overlapping, plus 3
optional ones, was entered through the pages. These figures were worked out by hand first:

| | By hand | ShiftRun |
|---|---|---|
| Week, before tax | $720.19 | $720.19 |
| Warehouse night, Friday and Saturday parts | $43.50 and $130.50 | Same |
| Pay at risk from the overlap | $160.31 | $160.31 |
| Best optional shifts | Library and Gym, +$152.25 | Same |
| Finishing 30 minutes late | +$8.25 | +$8.25 |
| Giving up the overlapping shift | -$87.00 | -$87.00 |

## 3. Transit

A second program read CTA's raw files and tried every trip, without ShiftRun's shortcuts.

| Check | Result |
|---|---|
| 1,205 random questions: direct, with changes, overnight, weekend, December 25, January 1, step-free | Same arrival every time. No invented vehicles |
| 750 "arrive by" questions | On time, and no later departure existed |
| Printed Yellow Line timetable, 5 kinds of day | 724 of 724 departures match to the minute |
| Printed Red Line timetable, weekday and Saturday | 226 of 226 times match to the minute |

- About a quarter of the random questions had no trip. ShiftRun said so each time, and the second program agreed.
- Both programs assume the same walking speed and 2 spare minutes per change. No one has walked the changes.
- It was **not** compared with Google Maps or CTA's own trip planner. Try some real trips against those.
- If you miss a connection, ShiftRun does not replan. Search again from where you are.

## 4. Choosing shifts

**Method.** Go through the week in time order. After each offer keep the best ways to have got this far, and
drop any that another matches or beats in every respect *in the same situation*. This is dynamic programming
with Pareto labels; [algorithms.md](algorithms.md), section 19, explains it. A greedy method fails because
taking the best-paid shift can block two that pay more together.

| | |
|---|---|
| Aim | Most pay, most after travel, most per hour, an amount in the least time, or one job first |
| Always respected | Confirmed shifts and classes, travel, rest, weekly hours, where the car or bike is |
| Situation remembered | Where you are, last shift, online items, where each vehicle is parked |
| Time and memory | O(n × L²) and O(n × L) for n items and L labels. L is capped at 4,000; then the page says a better answer may exist |

| Check against trying every combination | Result |
|---|---|
| 15,000 random crowded weeks | Same value every time |
| 324 questions on the real CTA schedule, with cars, bikes, paid rides, classes, rest and limits | Same value every time |

Confirmed items are never choices in the search, so it cannot drop them. Nothing changes until you press
"Mark as confirmed here".

## 5. Defects found and fixed

Each fix has a regression test, except the wording and layout ones marked *.

| Defect | Effect |
|---|---|
| A goal of 0, a blank name, a $50,000 rate, or minutes out of range were saved | Every page stopped working |
| Goals always used today's week | "$850.00 to go" beside a week that already had $736.69 |
| Goals reached only by overlapping shifts were called reached | A false promise |
| Totals with overlapping shifts had no caveat on Overview and Schedule * | Same |
| Choosing shifts ignored where the car or bike was | Could suggest a drive without the car |
| Choosing shifts hid warnings that came with its choice | Tight connections went unseen |
| "Most per hour" could prefer a longer loss | Wrong pick when travel costs more than the pay |
| Optional shifts that clash only with each other counted as impossible | Real options looked lost |
| A shift from 2:30 to 3:00 when the clocks go forward disappeared | Missing shift and pay |
| Extra paid time was rounded differently | One cent low at times |
| A trip of 0 minutes with a price was left out of totals | Costs too low |
| Trip lengths did not match the times beside them; walks were drawn late | Confusing |
| Closing a form lost the keyboard's place | Keyboard users began again from the top |
| A damaged schedule file crashed every refresh | Rides stayed down until someone stepped in |
| Readers were shown a server command when no schedule was loaded | Technical language |
| What-if and Optimize ignored some wrong answers without a word *; the suggested rate could be a future one | Confusing |

## 6. Test results

| Check | Result |
|---|---|
| Backend tests | 209 passed |
| Frontend tests | 38 passed |
| Types, lint, formatting, both sides | Clean |
| Install from a fresh copy, following the README | Works |
| Docker build without cache, then Compose | Works. Real CTA data 39 seconds after starting |
| Container check: read-only, not root, pages and API answer | Passed |
| Personal data in logs after a refused request | None |
| Known vulnerabilities in dependencies | None, Python and npm |
| GitHub Actions file | Passes a checker. **Never run on GitHub**, since nothing was pushed |
| 12 pages and the "not found" page at 1280 and 360 px, with and without data | No errors or sideways scrolling in Chrome and Firefox |
| Automated accessibility scan of those pages, Chrome | No violations |
| Adding a job, a shift and a trip by keyboard | Works in Chrome and Firefox |
| Job, shift, goal and trip in WebKit, Safari's engine | Works at desktop and phone size, on Linux |

| Speed on this laptop, full CTA schedule | |
|---|---|
| Loading the schedule | 2.8 s, in the background |
| One trip | 0.13 s, slowest 0.36 s |
| Checking a new week, then the same week again | 0.95 s, 0.001 s |
| Choosing among 21 offers | 0.70 s |
| 20 people searching for trips at the same moment | 1.6 s typical, 2.0 s slowest |
| Memory | 321 MB |

## 7. What is still wrong or missing

**Limits of the design**

- The plan lives in one browser. Clearing its data loses it unless there is a backup. This is the likeliest
  way for a tester to lose work.
- One server process does all the work, so a crowd waits in line. Fine for tens of people, not thousands.
- Wages sit unencrypted in the browser. Anyone using that browser profile can read them.
- An unexpected crash writes a technical trace to the server log, which could in principle quote a value.
- ShiftRun does not limit how many requests one visitor sends. The proxy in front must.

**Needs people**

- A screen reader. Start with VoiceOver on the schedule grid, the stop search and the forms.
- Safari on a real iPhone, and an Android phone.
- Walking times and change times on the street.
- Whether the words make sense to someone who has never seen the app.

## 8. Outside services

| Service | Now | What it takes |
|---|---|---|
| Google Calendar | Built, never used with a real account | Your client ID; steps in section 10. Sign-in happens in the browser and no secret is used. Free at the [standard level](https://developers.google.com/workspace/calendar/api/guides/quota) |
| WhenToWork | Through Google Calendar only | Its [FAQ](https://whentowork.com/faq.htm) says employees can export their schedule there and that it updates. Exact steps, price and whether it is read-only were not found; the help site was down |
| Calendar files | Built | Nothing |
| CTA schedule | Built | [Free](https://www.transitchicago.com/developers/gtfs/). [Terms](https://www.transitchicago.com/developers/terms/) allow caching and riders' use, not selling the data |
| CTA live trains and buses | Not built | Accept the terms and apply for a key: [trains](https://www.transitchicago.com/developers/ttdocs/), [buses](https://www.transitchicago.com/developers/bustracker/). 100,000 requests a day each. Bus predictions reach about half an hour ahead |
| CTA alerts | Not built | [An XML service](https://www.transitchicago.com/developers/alerts/) under the same terms. The page does not say whether it covers elevators |
| Metra | Not built | The [developer page](https://metra.com/developers) requires a licence agreement, which is yours to accept. It refused automated reading, so its terms were not reviewed |
| Pace | Not built | A [schedule file](https://pacebus.com/route-timetable-data-services) is public; no live data. The page allows redistribution but also says "non commercial use". Ask Pace if ShiftRun will ever charge |
| Walking, cycling, driving | You enter times | [Valhalla](https://github.com/valhalla/valhalla) is free (MIT) and runs on your own server, on [OpenStreetMap data](https://www.openstreetmap.org/copyright) that must be credited. [Google Routes](https://developers.google.com/maps/documentation/routes/usage-and-billing) needs a key, with 10,000 basic requests a month free, then $5 per 1,000 |

To test any of these: record a few real replies with your key, remove personal details, and use them as test
data. Then compare one day of live answers with what you see at the stop.

## 9. Before you deploy

**Blockers**

- [ ] Choose a host with 1 GB of memory and 2 GB of lasting disk. See [deployment.md](deployment.md).
- [ ] Put HTTPS in front. **Without it, adding a job or shift does not work at all.**
- [ ] Limit requests per visitor in the proxy, and turn off or shorten its address log.
- [ ] Push to GitHub and see the checks pass there.
- [ ] Try it on a real iPhone.
- [ ] Give testers a contact address and tell them: scheduled times only, pay is before tax, download a copy.

**Soon after**

- [ ] Watch `/api/v1/health` from outside, and check that `retrieved_at` keeps moving.
- [ ] One full session with VoiceOver.
- [ ] Try restoring a backup on another computer.

**Next improvements, in order**

1. Remind people to download a copy when they have not for a while.
2. Finish Google Calendar with a real account.
3. CTA alerts, then live arrivals, once you have accepted the terms.
4. Calculated walking times.

## 10. Try it yourself

### Connect your calendar

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable **Google
   Calendar API**.
2. Under **Google Auth platform**, fill in Branding. Under Audience, choose **External**, keep it in
   **Testing**, and add your own address as a test user.
3. Under Data access, add the two read-only permissions listed in [google-calendar.md](google-calendar.md).
4. Under **Clients**, create a **Web application**. Add `http://localhost:5173` to "Authorized JavaScript
   origins". Copy the client ID. Do not create a secret.
5. Put `VITE_GOOGLE_CLIENT_ID=your-id` in `frontend/.env.local`, then restart `npm run dev`.
6. Open **Schedule**, then **Import a calendar**, and connect. Nothing is saved until you accept the preview.

While in Testing, Google makes you allow access again after 7 days. For WhenToWork, first turn on its export
to Google Calendar, then do the same with that calendar.

No Google account? Export an `.ics` file from your calendar app and choose it on the same page.

### Test with your own week

1. Add your jobs and rates under **Jobs**. Pick the nearest stop for each place, and where you live.
2. Enter next week's shifts and classes under **Schedule**.
3. Work out the week's pay on paper before looking at **Earnings**. Compare.
4. Take one trip it suggests. Note when you really left and arrived.
5. Compare two trips with the CTA trip planner or Google Maps.
6. Add a shift you were offered as **Optional** and open **Optimize**. Would you choose the same?
7. On payday, enter what you worked and your stub under **Earnings**, **Hours and pay stubs**.
8. Under **Settings**, download a copy. Then delete everything and restore it.

Write down anything that made you stop and think. That is what this audit could not measure.
