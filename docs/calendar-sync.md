# Keeping calendars up to date

**What is true today:** everything below is built and passes its tests against *simulated* Google and Microsoft
accounts. It has **not** been connected to a real one. That needs credentials only you can create, and the
[test with a real account](#test-it-with-a-real-account) comes before anyone relies on it.

ShiftRun only reads. It never asks for a WhenToWork or employer password, and cannot change a calendar.

## Two ways, chosen for each calendar

| | In this browser (default) | On ShiftRun's server (optional) |
|---|---|---|
| Checked | On opening, every 5 minutes while open, and with Sync now | Also while closed: every 15 minutes, or a few minutes after a notice from Google or Microsoft |
| Signing in | A click each time ShiftRun opens; with Google again after about an hour | Once, until the permission ends |
| Kept on the server | Nothing | The sign-in and that calendar's titles, places and times, encrypted |
| You need | Client IDs | Client IDs, secrets, a key, and a server that stays on |

"Connect once and forget it" is the second way. Google does not renew a browser's sign-in without a click.

The server never gets jobs, pay, places or notes. It keeps the *calendar* current; your schedule, pay, trips and clashes
are updated in the browser as soon as ShiftRun opens.

## 1. Google

Follow [google-calendar.md](google-calendar.md). That is all for reading in the browser. For the server way, also:

1. In Google Cloud, open **Google Auth platform, Clients** and your client. Under **Authorized redirect URIs** add:
   - `https://your-address/api/v1/sync/callback/google`
   - `http://localhost:8080/api/v1/sync/callback/google`, to try it with Docker on your computer
2. Get the **client secret**. Google shows it [only once](https://support.google.com/cloud/answer/15549257), when it is
   made. If you did not keep it, choose **Add Secret**.
3. Know about the 7 days: while the app's status is **Testing**, Google ends
   [every permission after 7 days](https://developers.google.com/identity/protocols/oauth2#expiration), and people have
   to sign in again. ShiftRun tells them. To avoid it, publish the app; the choices are in the table in
   [google-calendar.md](google-calendar.md#choose-who-may-connect).

## 2. Microsoft (Outlook)

Microsoft's [requirements](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) name an
Azure account with an active subscription. Registering an app is not described as something you pay for, but check what you
are asked to accept.

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com/), **App registrations**, **New registration**.
   Name it ShiftRun. For account types choose **Any Entra ID Tenant + Personal Microsoft accounts**.
2. Under **Manage, Authentication**, choose **Add Redirect URI**:
   - **Single-page application**: `https://your-address/signed-in.html`, for the browser way. For a test:
     `http://localhost:8080/signed-in.html`
   - **Web**: `https://your-address/api/v1/sync/callback/microsoft`, for the server way. For a test:
     `http://localhost:8080/api/v1/sync/callback/microsoft`

   The types matter. With the wrong one, Microsoft refuses the last step of signing in. Microsoft's pages do not say
   outright that one registration may have both; if it is refused, make two and use each one's ID below.
3. Under **API permissions**, add these **delegated** Microsoft Graph permissions, and no others:
   - `Calendars.ReadBasic`: titles, places and times, for the browser way
   - `Calendars.Read`: the server way needs it, because Microsoft
     [requires it](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions?view=graph-rest-1.0) to
     send notices of changes
   - `offline_access`: to renew the sign-in
4. For the server way: **Certificates & secrets, Client secrets, New client secret**. Copy the **Value** at once; it is
   [never shown again](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials). It lasts two years
   at most. Put the end date in your calendar: when it passes, Outlook calendars on the server stop.
5. Copy the **Application (client) ID** from the overview.

A school or employer can forbid outside apps. Then its administrator has to allow ShiftRun, or use an .ics file.

## 3. Turn it on

**In the browser**: the IDs are public, and become part of the pages when they are built.

| Where | What |
|---|---|
| `npm run dev` | `frontend/.env.local`: `VITE_GOOGLE_CLIENT_ID=…` and `VITE_MICROSOFT_CLIENT_ID=…`, then restart |
| Docker | The same two lines in `.env` next to `compose.yaml` |
| Fly.io | `[build.args]` in `fly.toml` |

**On the server**: these are secret, apart from the IDs. Make a key first:

```bash
openssl rand -base64 32 | tr '+/' '-_'
```

| Setting | Value |
|---|---|
| `SHIFTREACH_SYNC_KEY` | That key. Without it the service is off |
| `SHIFTREACH_PUBLIC_URL` | The address people open, such as `https://that-name.fly.dev` |
| `SHIFTREACH_GOOGLE_CLIENT_ID`, `SHIFTREACH_GOOGLE_CLIENT_SECRET` | From step 1. Leave both out for no Google |
| `SHIFTREACH_MICROSOFT_CLIENT_ID`, `SHIFTREACH_MICROSOFT_CLIENT_SECRET` | From step 2. Leave both out for no Outlook |
| `SHIFTREACH_SYNC_MOST_PEOPLE` | Optional. How many people may use it; 200 |

- **Docker:** put them in `.env` (git ignores it), then `docker compose up --build`.
- **Fly.io:** type them at the prompt instead of on the command line, so they stay out of your shell's history:
  `fly secrets import`, one `NAME=value` per line, then Ctrl-D.
- **`npm run dev`:** export them before starting the server, with `SHIFTREACH_PUBLIC_URL=http://localhost:5173`, and use
  port 5173 in the redirect addresses above.

A mistake stops the server at the start with a sentence saying which setting is wrong. When it runs, **Import a calendar**
asks "Where should it be read?".

Google and Microsoft send notices only to a public https address. On localhost the service checks every 15 minutes.

**The key**

- Keep a copy in a password manager. Without it the stored calendars cannot be read, and everyone has to connect again.
- To replace it, set `new-key,old-key` and restart. Everything is saved again with the first one. Then remove the old one.
- If it may have leaked, replace it, and create new client secrets as well.

## WhenToWork

**WhenToWork → your Google Calendar → ShiftRun.** Set up its export as described in
[google-calendar.md](google-calendar.md#whentowork) and connect that calendar. How soon WhenToWork passes a change on to
Google is up to WhenToWork, and not known.

If WhenToWork deletes a shift and adds it again instead of changing it, ShiftRun recognises it by title and time, and
your pay, role and notes stay.

## What happens to a change

| In the calendar | Show me first | Update my schedule |
|---|---|---|
| New shift with a title you explained before | Waits for you | Added |
| Moved or renamed | Waits | Updated; pay, job, place and notes stay |
| Cancelled | Waits | Removed |
| New title | Waits | Waits |
| Looks like something you typed in yourself | Waits | Waits |
| You changed it too | Waits, you choose | Waits, you choose |
| Cancelled, but you edited it, wrote a note, or the day has passed | Waits | Waits |
| Three or more, and over half of your shifts, gone at once | Waits | Waits |

**What changed** lists old and new times. Each change can be taken back, and the next check does not bring it back. Your
calendar is never touched. The newest 300 changes are kept.

If a shift moves twice while ShiftRun is closed, the list shows where it was and where it ended up.

## Test it with a real account

Use a spare calendar called "ShiftRun test". Do it once for each provider and each way.

| Do | Expect |
|---|---|
| Connect | The provider lists read permissions only |
| Add a shift and a weekly event, read the calendar, answer, save | Both appear with the right pay |
| Set a different pay rate for the shift, then move it in the calendar. Press Sync now | The new time, your pay rate, and both times under What changed |
| Cancel one date of the weekly event | Only that date goes |
| Delete the shift and make it again with the same title and time | Nothing changes in ShiftRun |
| Turn off Wi-Fi, press Sync now | A message, and the old "last synced" time |
| Server way: close ShiftRun, move the shift, wait 20 minutes, open it | The change is there without a click |
| Take the permission back in your Google or Microsoft account | "The sign-in has ended", and your shifts stay |
| Sign in again | Goes on with the same calendar, nothing doubled |
| Disconnect, keep the shifts | They stay as your own, and nothing is read any more |
| Move one in Google, connect the same calendar again | It is recognised, with its pay and notes, and ShiftRun asks which time to keep |

For Outlook, check two things the documentation leaves open: that a repeating event keeps its dates apart, and that notices
arrive (a change shows within a few minutes on an https address).

## If it does not work

| You see | Reason |
|---|---|
| `redirect_uri_mismatch`, `AADSTS50011` | The redirect address is not registered exactly as above. Google's changes can take hours |
| "This copy of ShiftRun is not set up correctly" | The client secret is wrong or has ended |
| "The sign-in did not finish" | It took over 10 minutes, a box was left unticked, or another browser finished it |
| "The sign-in has ended" every week | Google's Testing status, see step 1 |
| "The calendar service is not answering" | An outage. ShiftRun tries again after 2 minutes, then more slowly, up to every 6 hours |

## What the server keeps, and for how long

- For each account: the sign-in, encrypted. For each chosen calendar: its name, titles, places and times from this Monday
  to six months ahead, encrypted. Not encrypted: when it was checked and which provider it is.
- People are known only by a random secret in a cookie. Clearing cookies loses the connection; the server then deletes
  its part after 90 days without a visit.
- **Disconnect** and **Delete everything** remove it at once and tell Google to end the permission. Microsoft documents
  no way for an app to do that: people can remove ShiftRun at [myapps.microsoft.com](https://myapps.microsoft.com) or in
  their Microsoft account.
- If the server cannot be reached, ShiftRun says that nothing was deleted, instead of pretending.
- Whoever runs the server has the key and could read these calendars. Tell your testers.
