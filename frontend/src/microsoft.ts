/**
 * Read-only access to Outlook calendars through Microsoft Graph, straight from the browser.
 *
 * Follows Microsoft's documented sign-in for pages without a server (authorization code with PKCE).
 * There is no secret. The tokens are kept in memory only and never sent to ShiftRun's server.
 *
 * Calendars.ReadBasic covers titles, places and times, and not the text of an event or its
 * attachments. Microsoft's list of changes needs more than that, so here the range is read whole
 * each time, one or two requests, and compared.
 */
const CLIENT_ID = import.meta.env.VITE_MICROSOFT_CLIENT_ID as string | undefined
export const microsoftIsSetUp = Boolean(CLIENT_ID)

const LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0'
const API = 'https://graph.microsoft.com/v1.0'
const SCOPE = 'https://graph.microsoft.com/Calendars.ReadBasic offline_access'
const FIELDS = 'id,subject,location,start,end,isAllDay,isCancelled,seriesMasterId,originalStart'
const TRIES = 4
const MOST_WAIT = 30_000
const MOST_EVENTS = 5000
const SIGN_IN_TIME = 5 * 60_000

export class MicrosoftSignInExpired extends Error {
  constructor() {
    super('Your Microsoft sign-in has run out. Connect again to continue.')
  }
}

interface Tokens {
  access: string
  until: number
  refresh?: string
}
let tokens: Tokens | null = null
export const signedInToMicrosoft = () => tokens !== null
export const disconnectMicrosoft = () => {
  tokens = null
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)))
const redirect = () => `${window.location.origin}/signed-in.html`

let giveUp: (() => void) | null = null

/** Call it straight from a click, or the browser blocks the window. */
export async function connectMicrosoft(): Promise<void> {
  if (!CLIENT_ID) throw new Error('Outlook is not set up on this copy of ShiftRun.')
  if (!window.isSecureContext)
    throw new Error('Outlook can only be connected on ShiftRun’s https address.')
  giveUp?.() // an earlier window they closed; there is no reliable way to notice that
  const popup = window.open('', 'shiftrun-microsoft', 'width=520,height=680')
  if (!popup)
    throw new Error(
      'Your browser blocked Microsoft’s sign-in window. Allow pop-ups for this site and try again.',
    )
  const [state, verifier] = [random(), random()]
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const answer = waitForAnswer(state)
  popup.location.href = `${LOGIN}/authorize?${new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    response_mode: 'fragment', // so that the code never reaches a server
    redirect_uri: redirect(),
    scope: SCOPE,
    state,
    code_challenge: base64url(new Uint8Array(hash)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()}`
  await redeem({
    grant_type: 'authorization_code',
    code: await answer,
    code_verifier: verifier,
    redirect_uri: redirect(),
  })
}

function waitForAnswer(state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel('shiftrun-sign-in')
    const stop = (error?: Error) => {
      channel.close()
      clearTimeout(timer)
      giveUp = null
      if (error) reject(error)
    }
    const timer = setTimeout(
      () => stop(new Error('Microsoft’s sign-in took too long. Nothing was connected.')),
      SIGN_IN_TIME,
    )
    giveUp = () => stop(new Error('Microsoft’s sign-in was started again.'))
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      const reply = new URLSearchParams(String(data))
      if (reply.get('state') !== state) return // not the answer to this question
      const code = reply.get('code')
      if (code) {
        stop()
        resolve(code)
      } else
        stop(
          new Error(
            'Microsoft did not give access, so nothing was connected. For a work or school account, an administrator may have to allow ShiftRun first.',
          ),
        )
    }
  })
}

async function redeem(form: Record<string, string>) {
  let response: Response
  try {
    response = await fetch(`${LOGIN}/token`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: CLIENT_ID ?? '', scope: SCOPE, ...form }),
      signal: AbortSignal.timeout(MOST_WAIT),
    })
  } catch {
    throw new Error('Microsoft cannot be reached right now. Check your connection and try again.')
  }
  if (response.status === 429 || response.status >= 500)
    throw new Error('Microsoft is not answering. Try again soon.')
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
  }
  if (!response.ok || !body.access_token) {
    tokens = null
    throw new MicrosoftSignInExpired()
  }
  tokens = {
    access: body.access_token,
    until: Date.now() + (body.expires_in ?? 3600) * 1000,
    // Every use replaces it.
    refresh: body.refresh_token ?? form.refresh_token,
  }
}

async function access(): Promise<string> {
  if (tokens && tokens.until < Date.now() + 60_000) {
    if (!tokens.refresh) tokens = null
    else await redeem({ grant_type: 'refresh_token', refresh_token: tokens.refresh })
  }
  if (!tokens) throw new MicrosoftSignInExpired()
  return tokens.access
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function getAll<T>(path: string, query: Record<string, string>, wait: number): Promise<T[]> {
  const items: T[] = []
  let url: string | undefined = `${API}${path}?${new URLSearchParams(query).toString()}`
  for (let attempt = 1; url;) {
    const token = await access()
    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Prefer: 'IdType="ImmutableId", outlook.timezone="UTC"',
        },
        signal: AbortSignal.timeout(MOST_WAIT),
      })
    } catch {
      throw new Error('Microsoft cannot be reached right now. Check your connection and try again.')
    }
    if (response.status === 401) {
      tokens = null
      throw new MicrosoftSignInExpired()
    }
    if (response.status === 429 || response.status >= 500) {
      if (attempt === TRIES) throw new Error('Outlook is not answering. Try again soon.')
      const asked = Number(response.headers.get('Retry-After')) * 1000
      const longer = wait * 2 ** (attempt++ - 1) * (1 + Math.random() / 4)
      if (asked > MOST_WAIT) throw new Error('Outlook is busy. Try again in a few minutes.')
      await pause(Math.max(asked || 0, longer))
      continue
    }
    if (!response.ok) throw new Error('Outlook would not open that calendar.')
    const reply = (await response.json()) as { value?: T[]; '@odata.nextLink'?: string }
    items.push(...(reply.value ?? []))
    if (items.length > MOST_EVENTS)
      throw new Error('That calendar has too many events in the next six months to read at once.')
    url = reply['@odata.nextLink']
    // The token must not follow a link to anywhere else.
    if (url && !url.startsWith(`${API}/`)) throw new Error('Outlook gave an unusable answer.')
    attempt = 1
  }
  return items
}

export const listOutlook = (wait = 1000) =>
  getAll<{ id: string; name: string }>('/me/calendars', { $select: 'id,name', $top: '100' }, wait)

/** `before` is the first date not wanted. Both ends are generous; the server trims by local date. */
export const readOutlook = (id: string, first: string, before: string, wait = 1000) =>
  getAll<unknown>(
    `/me/calendars/${encodeURIComponent(id)}/calendarView`,
    {
      startDateTime: `${first}T00:00:00Z`,
      endDateTime: `${before}T23:59:59Z`,
      $select: FIELDS,
      $top: '500',
    },
    wait,
  )
