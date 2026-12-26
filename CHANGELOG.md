# Changes

## Next

- **Online demo.** The same pages and the same Python backend, running in the visitor's browser on a made-up timetable.
  Static files only, for free hosting: [docs/demo.md](docs/demo.md).

## 0.4.0-beta.1

The first version meant for other people to use.

- **Works without https.** Adding a job or shift used to fail without a word on plain http. It works now, and the page
  says why https matters.
- **Limits.** Requests per visitor, questions at once, seconds per question, and how much one answer may contain. Before,
  300 items at the same time could use 3 GB of memory.
- **The schedule is watched.** `/api/v1/health` says when it is about to end or nothing is refreshing it. The refresh
  survives any broken feed.
- **Backups.** Restoring shows what is in the copy and what it replaces, and asks first. Copies from a newer version are
  refused with a reason. A reminder appears every two weeks.
- **Help page.** First steps, limits, where information is kept, and a way to report problems that sends nothing by itself.
- **No silent failures.** Failed clicks, blocked storage and browsers that are too old are announced.
- **Google Calendar.** Clear messages for blocked pop-ups, a lost connection and a calendar service that is not turned on.
- **Calendars stay up to date.** Google Calendar and Outlook are checked when ShiftRun opens, every five minutes, and with
  Sync now. Choose between being asked and automatic updates. A list shows old and new times, and each change can be
  taken back. Tested against simulated accounts only.
- **Optional calendar service.** Checks calendars on the server while ShiftRun is closed. Off unless set up.
- **Shifts re-created under a new id** by a scheduling site keep their pay, role and notes.
- **Refusing a change is remembered.** Before, an unticked change came back at every import.
- **Disconnecting and connecting a calendar again** finds the shifts that were kept, instead of overwriting pay and notes.
- **The sample week is complete without the CTA schedule**, so the app can be tried straight after cloning.
- **Fewer words.** Every page keeps only what is needed to use it. The page on how ShiftRun works is gone; the method is in
  [docs/algorithms.md](docs/algorithms.md).
- **Deployment.** Ready for Fly.io, or any server with Docker and a domain name.

## Before

0.2 and 0.3 were never tagged: planning several jobs, calendar import, pay, optimizer, what-ifs, step-free trips, and an
audit against independent programs ([results](docs/verification.md)).

## 0.1.0

The ride-home check for one shift, on the CTA schedule.
