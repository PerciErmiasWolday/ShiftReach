# Connecting Google Calendar

The code is written and tested against made-up replies that follow Google's documentation. It has
**not been run against a real Google account**, because that needs a client ID only the project owner
can create.

## What you need to do

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Turn on the **Google Calendar API**.
3. Set up the OAuth consent screen. Add these two scopes, and add yourself as a test user:
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`: see your list of calendars
   - `https://www.googleapis.com/auth/calendar.events.readonly`: read events
4. Create an **OAuth client ID** of type **Web application**. Under "Authorized JavaScript origins",
   add `http://localhost:5173`, and later your real address. No redirect address is needed.
5. Create `frontend/.env.local` (git ignores it) with the ID, then restart `npm run dev`:

   ```
   VITE_GOOGLE_CLIENT_ID=your-id.apps.googleusercontent.com
   ```

A client ID is public by design. **Do not create or paste a client secret**: this app has no use for one.
Before people outside your test-user list can connect, Google must verify the app.

## How it works, and why

- The browser asks Google for a short-lived, read-only token and keeps it in memory. It is never saved
  and never sent to ShiftRun's server, so no credential is stored anywhere, encrypted or not.
- The browser reads titles, places and times for six months. Descriptions and guests are not requested.
- Those events go to `POST /api/v1/calendar/preview`, the same comparison used for files.
- **No sync tokens.** The brief asks for incremental sync where supported. Reading six months takes one
  or two requests, cannot drift, and has no expired-token state to recover from. Reconsider this if
  syncing ever happens in the background on a server.
- When the token runs out, the user is asked to connect again. Busy replies are retried three times.
- Disconnecting hands the permission back to Google while a token is held. It can always be removed at
  <https://myaccount.google.com/permissions>.

## WhenToWork

If a WhenToWork schedule already appears in one of your calendars, import that calendar and answer
"What are these?" once per kind of shift. WhenToWork's help site could not be reached while this was
written, so its export steps are not described here. ShiftRun does not log in to WhenToWork.
