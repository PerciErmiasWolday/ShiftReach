/**
 * Read-only access to Google Calendar, straight from the browser.
 *
 * Google hands this page a short-lived token after the user agrees. It is kept in memory only and
 * never sent to ShiftRun's server, so there is no stored credential to leak. When it runs out, the
 * user signs in again.
 *
 * The whole range is read each time, instead of asking for changes with a sync token. It is one or
 * two requests, it cannot drift, and there is no expired-token state to recover from.
 */
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
export const googleIsSetUp = Boolean(CLIENT_ID)

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events.readonly',
]
const API = 'https://www.googleapis.com/calendar/v3'
// Descriptions and guest lists are never requested.
const FIELDS =
  'nextPageToken,items(id,status,summary,location,recurringEventId,originalStartTime,start,end)'
const TRIES = 4
const MOST_WAIT = 30_000
/** The server takes no more than this in one go. */
const MOST_EVENTS = 5000

interface TokenReply {
  access_token?: string
  error?: string
  scope?: string
}
interface Gsi {
  initTokenClient(options: {
    client_id: string
    scope: string
    callback: (reply: TokenReply) => void
    error_callback: (error: { type?: string }) => void
  }): { requestAccessToken(): void }
  revoke(token: string, done: () => void): void
}
declare global {
  interface Window {
    google?: { accounts: { oauth2: Gsi } }
  }
}

export class SignInExpired extends Error {
  constructor() {
    super('Your Google sign-in has run out. Connect again to continue.')
  }
}

let token: string | null = null

/** Load Google's sign-in script. Done ahead of the click, or browsers block the pop-up. */
export function prepareGoogle(): Promise<void> {
  if (window.google) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Google sign-in could not be loaded.'))
    document.head.append(script)
  })
}

export function connectGoogle(): Promise<void> {
  return new Promise((resolve, reject) => {
    const gsi = window.google?.accounts.oauth2
    if (!gsi || !CLIENT_ID) return reject(new Error('Google sign-in is not ready yet. Try again.'))
    gsi
      .initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES.join(' '),
        callback: (reply) => {
          const granted = reply.scope?.split(' ') ?? []
          if (!reply.access_token) return reject(new Error('Google did not give access.'))
          if (!SCOPES.every((scope) => granted.includes(scope)))
            return reject(new Error('ShiftRun needs both boxes ticked to read your calendars.'))
          token = reply.access_token
          resolve()
        },
        error_callback: ({ type }) =>
          reject(
            new Error(
              type === 'popup_failed_to_open'
                ? 'Your browser blocked Google’s sign-in window. Allow pop-ups for this site and try again.'
                : 'Google’s sign-in window was closed before it finished. Nothing was connected.',
            ),
          ),
      })
      .requestAccessToken()
  })
}

/** Hand the permission back to Google, not only forget it here. */
export function disconnectGoogle() {
  if (token) window.google?.accounts.oauth2.revoke(token, () => undefined)
  token = null
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function get<T>(
  accessToken: string,
  path: string,
  query: Record<string, string>,
  wait: number,
) {
  for (let attempt = 1; ; attempt++) {
    let response: Response
    try {
      response = await fetch(`${API}${path}?${new URLSearchParams(query).toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(MOST_WAIT),
      })
    } catch {
      throw new Error('Google cannot be reached right now. Check your connection and try again.')
    }
    if (response.ok) return (await response.json()) as T
    if (response.status === 401) {
      token = null
      throw new SignInExpired()
    }
    const refused = response.status === 403 ? await response.text() : ''
    // Only the person who set up this copy can fix this one, so it should not look like a bad day.
    if (/accessNotConfigured|SERVICE_DISABLED/.test(refused))
      throw new Error(
        'The Google Calendar API is not turned on for this copy of ShiftRun. Tell whoever runs it.',
      )
    const busy =
      response.status === 429 || response.status >= 500 || /rateLimitExceeded/i.test(refused)
    if (!busy) throw new Error('Google would not open that calendar.')
    if (attempt === TRIES) throw new Error('Google Calendar is not answering. Try again soon.')
    // Wait 1, 2, then 4 seconds, plus a little so that everyone does not retry together.
    await pause(wait * 2 ** (attempt - 1) * (1 + Math.random() / 4))
  }
}

/** Every page of a list. */
export async function getAll<T>(
  accessToken: string,
  path: string,
  query: Record<string, string>,
  wait = 1000,
): Promise<T[]> {
  const items: T[] = []
  let page: string | undefined
  do {
    const reply = await get<{ items?: T[]; nextPageToken?: string }>(
      accessToken,
      path,
      page ? { ...query, pageToken: page } : query,
      wait,
    )
    items.push(...(reply.items ?? []))
    if (items.length > MOST_EVENTS)
      throw new Error('That calendar has too many events in the next six months to read at once.')
    page = reply.nextPageToken
  } while (page)
  return items
}

const signedIn = () => {
  if (!token) throw new SignInExpired()
  return token
}

export const listCalendars = async () =>
  getAll<{ id: string; summary: string; summaryOverride?: string }>(
    signedIn(),
    '/users/me/calendarList',
    { maxResults: '250', fields: 'nextPageToken,items(id,summary,summaryOverride)' },
  )

/** `before` is the first date not wanted. Both ends are generous; the server trims by local date. */
export const listEvents = async (calendarId: string, first: string, before: string) =>
  getAll<unknown>(signedIn(), `/calendars/${encodeURIComponent(calendarId)}/events`, {
    singleEvents: 'true',
    showDeleted: 'true',
    maxResults: '2500',
    timeMin: `${first}T00:00:00Z`,
    timeMax: `${before}T23:59:59Z`,
    fields: FIELDS,
  })
