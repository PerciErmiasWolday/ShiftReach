# Changes

## 0.4.0-beta.1 (not released yet)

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
- **Deployment.** Ready for Fly.io, or any server with Docker and a domain name.

## Before

0.2 and 0.3 were never tagged: planning several jobs, calendar import, pay, optimizer, what-ifs, step-free trips, and the
readiness audit in [docs/audit.md](docs/audit.md).

## 0.1.0

The ride-home check for one shift, on the CTA schedule.
