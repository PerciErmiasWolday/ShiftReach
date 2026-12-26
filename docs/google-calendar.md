# Connecting Google Calendar and WhenToWork

This is for calendars read **in the browser**. For Outlook, and for calendars checked while ShiftRun is closed, do this
first and then see [calendar-sync.md](calendar-sync.md).

**State:** Google's real sign-in page opens and asks for the two read-only permissions. **No real calendar has been read
yet.** Reading, comparing and updating were tested against simulated replies that follow Google's documentation.

You need a client ID, which takes about 15 minutes.

You will not be asked for a password, and nothing secret goes into the project.

## Choose who may connect

Google asks this when you set up the project ([Google's explanation](https://support.google.com/cloud/answer/15549945)):

| Choice | Who can connect | Catch |
|---|---|---|
| **External, in testing** | Up to 100 people you list | Each connects again after 7 days |
| Personal | Only the account that made it | Cannot be changed to another kind later |
| External, published, not verified | Anyone, at most 100 in total | Google shows a warning first |
| External, verified | Anyone | [Google's review](https://support.google.com/cloud/answer/13464321), with a demo video |

**Use "External, in testing" for the beta.** You and your testers can use the same client ID.

## Create the client ID

1. Open [Google Cloud Console](https://console.cloud.google.com/), sign in, and create a project named ShiftRun. No
   billing account is needed: the Calendar API's
   [standard level is free](https://developers.google.com/workspace/calendar/api/guides/quota).
2. Open [Enable the Calendar API](https://console.cloud.google.com/flows/enableapi?apiid=calendar-json.googleapis.com),
   check that your project is chosen, and enable it.
3. Go to **Menu, Google Auth platform, Branding**. Enter the app name and your email address.
4. Under **Audience**, choose **External**. Leave the status on **Testing**. Add your own Google address as a test
   user, and later each tester's.
5. Under **Data Access**, add these two permissions and no others:
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`: see the list of your calendars
   - `https://www.googleapis.com/auth/calendar.events.readonly`: read events
6. Under **Clients**, choose **Create Client**, then **Web application**. Under **Authorized JavaScript origins** add:
   - `http://localhost:5173` for development
   - `http://localhost:8080` for Docker on your computer
   - `https://your-name.fly.dev`, or your real address, once you have one

   Leave "Authorized redirect URIs" empty. Addresses must be https (localhost is the exception), without a path or a
   slash at the end.
7. Copy the **client ID**, which ends in `.apps.googleusercontent.com`. Google also shows a client
   secret, once. The browser has no use for it. Only the optional [calendar service](calendar-sync.md) needs it, as a
   server setting. Never put it in a file that git tracks.

## Give it to ShiftRun

| Where it runs | Put the ID in | Then |
|---|---|---|
| `npm run dev` | `frontend/.env.local`: `VITE_GOOGLE_CLIENT_ID=your-id` | Restart it |
| Docker | `.env` next to `compose.yaml`, same line | `docker compose up --build` |
| Fly.io | `[build.args]` in `fly.toml` | `fly deploy` |

Git ignores the first two files. The ID is public by design: every visitor's browser receives it.

## Test it with your account

Use a spare calendar called "ShiftRun test", so your real one stays out of it.

| Do | Expect |
|---|---|
| Add a shift tomorrow, a weekly event and an all-day event. In ShiftRun: Schedule, Import a calendar, Connect | Google lists exactly two permissions, both to see, not change |
| Read "ShiftRun test" and answer "What are these?" | The all-day event is listed and left out |
| Save, then import again | Nothing new, nothing doubled |
| Move the shift by an hour in Google, import again | "Changed in the calendar". Pay and notes stay |
| Delete one date of the weekly event, import again | Only that date is offered for removal |
| Change the same shift in both places, import again | ShiftRun asks which one to keep |
| Set your computer to another time zone, import again | No changes |
| Close Google's window halfway | A message, and nothing saved |
| Settings, Disconnect | ShiftRun is gone from [your Google permissions](https://myaccount.google.com/permissions) |

Disconnecting can hand the permission back only while you are signed in. Otherwise remove it on that page.

**If it does not work**

| You see | Reason |
|---|---|
| `origin_mismatch` | The address in the browser is not in the list from step 6. New ones can take a while to start working |
| `access_denied`, or "has not completed verification" | That address is not a test user (step 4) |
| "The Google Calendar API is not turned on" | Step 2 |
| "Needs both boxes ticked" | Tick both permissions on Google's screen |
| It worked last week | Testing permissions end after 7 days. Connect again |

## WhenToWork

ShiftRun does not log in to WhenToWork and never asks for that password. Shifts travel like this:

**WhenToWork → your Google Calendar → ShiftRun**

1. **In WhenToWork, turn on its export to Google Calendar.** Its [FAQ](https://whentowork.com/faq.htm) says employees
   can export their own schedule there, and that it updates when shifts are published or changed. The FAQ does not give
   the menu steps, and the help site did not answer when this was written. Look for calendar export or sync in your
   settings, or ask your manager.
2. **Check Google Calendar.** You should see your shifts, probably in a calendar of their own. Wait for them to arrive
   before going on.
3. **In ShiftRun, connect Google Calendar and read that calendar.**
4. **Answer "What are these?" once for each kind of title**: which job, which role, where. ShiftRun remembers.
5. **Choose what happens when it changes**: show me first, or update my schedule. ShiftRun then checks when it opens and
   every five minutes while it is open.

Nothing goes back to WhenToWork. Swapping or dropping a shift happens there.

**Without Google sign-in:** on a computer, open Google Calendar. Point to the calendar's name, then choose More,
Settings and sharing, Export calendar. Choose the `.ics` file in ShiftRun under Import a calendar. Google's
[instructions](https://support.google.com/calendar/answer/37111) say this does not work in the phone app.

## How it works

- The browser gets a short-lived, read-only token from Google and keeps it in memory. It is never saved, never in a
  backup, and never sent to ShiftRun's server.
- It reads titles, places and times for the next six months. Descriptions and guests are not requested.
- The events go to `POST /api/v1/calendar/preview`, the same comparison used for files. Nothing changes until you save.
- What you said events mean is kept in your browser with your schedule, and is part of a backup. The calendar's
  identifier is too, and for a main calendar that is your Google address.
- The first check reads the whole range, later ones only what changed. If Google no longer knows where we were, or a
  repeating event changed, the range is read again.
- Busy replies are retried three times. Google renews a sign-in only after a click, so after about an hour ShiftRun asks
  you to press "Sign in to Google and sync".
