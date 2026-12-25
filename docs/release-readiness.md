# Release readiness: 0.4.0-beta.1

December 25, 2026.

**Ready for a supervised beta of 10 to 30 people, once it is hosted.** Nothing has been pushed, deployed or paid for.
Those steps need you (section 3).

## 1. What is finished

| Area | State |
|---|---|
| Jobs, shifts, classes, pay, goals, clashes, trips, optimizer, what-ifs, hours and pay stubs, calendar files | Working |
| Adding jobs and shifts without https | Fixed. Browsers offer `crypto.randomUUID` only on https and localhost, and every "add" button used it. It is no longer used, and the page warns when the address is not https |
| Limits | Requests per visitor, questions at once, seconds per question, size of request and of answer |
| Schedule upkeep | Daily check, retry after an hour, bad feeds refused, health check that says what is wrong |
| Backups | One file with everything, checked before restoring, a preview first, undo, delete everything |
| Help, first steps, problem reports, backup reminder, version | Added in the existing look |
| Containers, HTTPS, checks for GitHub | Ready |
| Google Calendar and Outlook, kept up to date | Built and tested against simulated accounts only |
| Calendar service on the server | Optional and off. Built and tested against simulated accounts only |

### What was tested

| Test | Result |
|---|---|
| Backend and frontend tests | 283 and 69 pass. Before calendar sync was added (240 and 53) they also passed in a fresh copy made by following the README |
| Type checks, style checks, known weaknesses in frontend packages | Clean |
| First visit in Chrome over plain http, at 1280 and 375 px: sample, two jobs, places, shifts, a clash, pay, a copy | Pass. Pay matched a sum done by hand |
| Restoring that copy in an empty browser | Identical |
| Every page in Chrome and Firefox at 1280 and 360 px | No errors, no sideways scrolling, no problems from the automatic accessibility scan (Chrome) |
| Main tasks with the keyboard only, Chrome and Firefox | Pass |
| WebKit, the engine in Safari: job, shift, goal, trip; delete and restore | Pass |
| Google: blocked pop-up, one permission missing, no network, repeats, a moved and a cancelled shift, no doubles, expiry, disconnect | Pass, against simulated Google |
| Calendar sync in Chrome and Firefox: connect, changes while closed, outage, permission taken back, disconnect | Pass, against simulated Google and Microsoft. Not tried in Safari's engine |
| Both containers with the made-up network; one with the live CTA download inside 1 GB | Pass. Ready 40 seconds after starting with an empty disk |
| HTTPS through Caddy, and visitors who fake their address | Redirects to https; the limit still holds |
| 30 people with new weeks at the same moment, on a laptop | All answered. The last after 6.7 s; asking again takes 0.01 s |
| Optimizer against trying every combination | 72,000 made-up weeks and 368 questions on the CTA schedule, no differences |

### Problems found and fixed on the way

- **300 items at the same time used 3 GB of memory**, enough to stop a server. Such a request is now refused at once.
- **The optimizer suggested nothing** when two confirmed commitments overlapped and a car or bike was used. Found by a
  random test in the fresh copy.
- The refresh job stopped on some kinds of broken feed, and would have downloaded it again and again.
- Clicks that failed inside the page showed nothing. They now show a message.

## 2. What is still in the way

| | Blocks the beta? |
|---|---|
| It is not hosted | **Yes** |
| No contact address for reports. Without one, the page says "Send it to the person who invited you" | No, but choose one |
| Never tried on a real iPhone or Android phone | Try yours first |
| The checks have never run on GitHub | No |
| Google Calendar and Outlook have never met a real account. Calendar files work without them | Only for those |
| `fly.toml` was not tried on Fly.io. Speed there is unknown | You will see on the first deploy |
| No session with a screen reader by someone who uses one | No, but plan it |

## 3. What needs you

| | Where | Steps |
|---|---|---|
| 1 | **GitHub.** `PerciErmiasWolday/ShiftReach` is **public** and empty. Make it private before anything is pushed | [github.md](github.md) |
| 2 | **Fly.io.** An account, a payment card, and your go-ahead for about $7 a month | [deployment.md](deployment.md#deploy-to-flyio) |
| 3 | **A contact address** for reports. Every visitor can see it | `VITE_FEEDBACK_TO` in `fly.toml` |
| 4 | **Google.** A client ID from your account. Free | [google-calendar.md](google-calendar.md) |
| 5 | **WhenToWork.** Turn on its export to Google Calendar | [google-calendar.md](google-calendar.md#whentowork) |

## 4. Hosting

**Fly.io**: one machine with 1 GB of memory and a 2 GB disk. It includes an https address, and there is no server to look
after. A DigitalOcean server works too and is prepared. The free plans that were checked do not fit or cannot be relied
on. The comparison is in [deployment.md](deployment.md#which-host).

## 5. Monthly cost

| | Fly.io | DigitalOcean |
|---|---|---|
| Machine | $6.70 | $6.00 |
| Disk, 2 GB | $0.30 | Included |
| https address | Included | A domain name; price depends on the seller |
| CTA data, Google Calendar | Free | Free |
| **Total** | **About $7.00** | **$6.00 and the domain** |

Listed prices on December 25, 2026, before tax. Fly.io's is for its cheapest regions; Chicago's was not shown. Traffic is
extra there, at $0.02 per GB, which is cents for a beta. If the machine is too slow, the next size was $13.39.

## 6. Deploying

1. Make the GitHub repository private, then `sh scripts/push-private.sh`.
2. Open a pull request. Wait for the three checks to pass, then merge.
3. Follow [Deploy to Fly.io](deployment.md#deploy-to-flyio).
4. See `"status":"ok"` at `/api/v1/health`, and point a monitor at it.
5. Use it for your own week before inviting anyone.

## 7. Known limits

- Scheduled times only. No delays, cancellations or elevators out of service.
- CTA only. No Metra or Pace.
- Pay is before tax, without overtime, tips or deductions.
- One browser on one device. Moving means copying a file.
- A calendar read in the browser is checked only while ShiftRun is open, after a sign-in click. Checking while it is
  closed needs the optional [calendar service](calendar-sync.md).
- One server. If it stops, trips and pay stop until it is back. Schedules are safe in people's browsers.
- People on one network share a request limit (240 a minute). A full classroom might reach it; raise it then.
- When two confirmed commitments overlap, a car or bike is used, and there are many offers, the optimizer may not check
  every combination. The page says so.

## 8. Running the beta

Use it yourself for a week, then watch 5 people for 30 minutes each, then let 10 or more use it for two weeks. Tasks, what
to write down, and when to stop are in [beta-plan.md](beta-plan.md). Send testers [beta-guide.md](beta-guide.md).

**Stop inviting people the same day** if a trip could strand someone, pay is wrong, or a schedule is lost.

## 9. Going back

Redeploy the earlier image on Fly.io, or check out the earlier tag on your own server. The steps are in
[deployment.md](deployment.md#going-back-to-an-earlier-version). People's schedules are not touched, and 0.4 did not
change how they are saved.

## 10. Next version

**`v0.4.0-beta.1`.** The code already says so. Tag it after the checks pass on GitHub:

```bash
git tag -a v0.4.0-beta.1 -m "First beta" && sh scripts/push-private.sh
```

Fixes during the beta become `beta.2` and so on. Change the version in `backend/app/__init__.py` and
`frontend/package.json`; a test checks that they agree. Call it 0.4.0 when the beta meets the marks in the plan.
