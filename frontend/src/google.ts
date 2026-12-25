import { addDays } from './format'

/**
 * Read-only access to Google Calendar, straight from the browser.
 *
 * Google hands this page a short-lived token after the user agrees. It is kept in memory only and
 * never sent to ShiftRun's server, so there is no stored credential to leak. When it runs out, the
 * user signs in again.
 *
 * While the page is open, each calendar is read once in full and after that only for what changed.
 * That copy is in memory too. Google renews a sign-in only after a click, so nothing here can keep
 * a calendar up to date after the page is closed: that is what the server's calendar service is for.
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
  'nextPageToken,nextSyncToken,items(id,status,summary,location,recurringEventId,originalStartTime,start,end)'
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
  }): { requestAccessToken(options?: { prompt: string }): void }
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
export const signedInToGoogle = () => token !== null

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

/** `again`: they agreed before, so Google need not ask, only confirm who they are. */
export function connectGoogle(again = false): Promise<void> {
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
      .requestAccessToken({ prompt: again ? '' : 'select_account' })
  })
}

/** Hand the permission back to Google, not only forget it here. */
export function disconnectGoogle() {
  if (token) window.google?.accounts.oauth2.revoke(token, () => undefined)
  token = null
  copies.clear()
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
    if (response.status === 410) throw new StartOver()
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

/** Google no longer knows our place in its list of changes. */
class StartOver extends Error {}

/** Every page of a list, and our place in the list of changes if there is one. */
async function getPages<T>(
  accessToken: string,
  path: string,
  query: Record<string, string>,
  wait = 1000,
): Promise<{ items: T[]; marker?: string }> {
  const items: T[] = []
  let page: string | undefined
  let marker: string | undefined
  do {
    const reply = await get<{ items?: T[]; nextPageToken?: string; nextSyncToken?: string }>(
      accessToken,
      path,
      page ? { ...query, pageToken: page } : query,
      wait,
    )
    items.push(...(reply.items ?? []))
    if (items.length > MOST_EVENTS)
      throw new Error('That calendar has too many events in the next six months to read at once.')
    page = reply.nextPageToken
    marker = reply.nextSyncToken
  } while (page)
  return { items, marker }
}
export const getAll = async <T>(...ask: Parameters<typeof getPages>) =>
  (await getPages<T>(...ask)).items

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

interface GoogleItem {
  id: string
  status?: string
  recurringEventId?: string
}
interface Copy {
  first: string
  last: string
  marker?: string
  events: Map<string, GoogleItem>
}
const copies = new Map<string, Copy>()

/** Null when a series is involved. How Google reports its dates is not spelled out, so the whole
 * range is read again instead of guessing. The server's calendar service does the same. */
function merge(old: Map<string, GoogleItem>, items: GoogleItem[]) {
  const series = new Set([...old.values()].map((e) => e.recurringEventId))
  const events = new Map(old)
  for (const item of items) {
    if (item.recurringEventId || old.get(item.id)?.recurringEventId || series.has(item.id))
      return null
    if (item.status === 'cancelled') events.delete(item.id)
    else events.set(item.id, item)
  }
  return events
}

/** Everything the calendar has from `first` to `last`, asking only for what changed if possible. */
export async function readGoogle(id: string, first: string, last: string): Promise<unknown[]> {
  const access = signedIn()
  const path = `/calendars/${encodeURIComponent(id)}/events`
  const query = {
    singleEvents: 'true',
    showDeleted: 'true',
    maxResults: '2500',
    fields: FIELDS,
  }
  const keep = (events: Map<string, GoogleItem>, marker?: string) => {
    copies.set(id, { first, last, marker, events })
    return [...events.values()]
  }
  const old = copies.get(id)
  if (old?.marker && old.first === first && old.last === last) {
    try {
      const { items, marker } = await getPages<GoogleItem>(access, path, {
        ...query,
        syncToken: old.marker,
      })
      const events = merge(old.events, items)
      if (events) return keep(events, marker)
    } catch (error) {
      if (!(error instanceof StartOver)) throw error
    }
  }
  // Both ends are generous; the server trims by local date.
  const { items, marker } = await getPages<GoogleItem>(access, path, {
    ...query,
    timeMin: `${first}T00:00:00Z`,
    timeMax: `${addDays(last, 1)}T23:59:59Z`,
  })
  return keep(new Map(items.filter((e) => e.status !== 'cancelled').map((e) => [e.id, e])), marker)
}
