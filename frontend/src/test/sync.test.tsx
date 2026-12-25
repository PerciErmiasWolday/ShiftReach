/**
 * Keeping calendars up to date, from the first check to disconnecting.
 *
 * Google, Microsoft and ShiftRun's server are SIMULATED here, following their documentation. The
 * comparison itself is the server's and has its own tests. No real account was used.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, test, vi } from 'vitest'
import { App } from '../App'
import { readNote } from '../device'
import { connectGoogle, disconnectGoogle, readGoogle } from '../google'
import { connectMicrosoft, disconnectMicrosoft, listOutlook, readOutlook } from '../microsoft'
import { newCommitment } from '../planner/drafts'
import { applyImport, historyOf, takeBack, trustedChanges } from '../planner/edit'
import { current, deleteEverything, emptyPlan, replaceAll, update } from '../planner/store'
import type { Calendar, Change, Commitment, ImportPreview, Plan } from '../planner/types'
import { forgetSync, sync, syncNow, type Status } from '../sync/engine'

vi.hoisted(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-id')
  vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test-id')
})

const TODAY = '2027-01-05'
const slot = (start = '16:00:00', end = '20:00:00', date = '2027-01-07') => ({ date, start, end })
const shift = (id: string, at = slot(), more: Partial<Commitment> = {}): Commitment => ({
  ...newCommitment(emptyPlan, TODAY).commitment,
  id,
  title: 'Desk',
  ...at,
  source: {
    calendar_id: 'google:work', uid: id, instance: '', title: 'Desk', location: '', ...at,
  },
  ...more,
}) // prettier-ignore
const change = (state: Change['state'], id: string, more: Partial<Change> = {}): Change => ({
  key: `${id}|`, state, title: 'Desk', location: '', ...slot(), existing_id: null,
  commitment: null, keep: null, notes: [], ...more,
}) // prettier-ignore
const preview = (...changes: Change[]): ImportPreview => ({
  calendar_id: 'google:work', calendar_name: 'Work', source: 'google', changes, unreadable: 0,
  read_at: '2027-01-05T18:00:00Z',
}) // prettier-ignore
const work = (more: Partial<Calendar> = {}): Calendar => ({
  id: 'google:work', name: 'Work', rules: [], declined: [], imported_at: null, ...more,
}) // prettier-ignore
const plan = (commitments: Commitment[], calendar = work()): Plan => ({
  ...emptyPlan,
  commitments,
  calendars: [calendar],
})
const moved = (id: string) =>
  change('changed', id, {
    existing_id: id,
    commitment: shift(id, slot('17:00:00', '21:00:00')),
    keep: shift(id, slot(), { source: shift(id, slot('17:00:00', '21:00:00')).source }),
  })
const gone = (id: string) => change('removed', id, { existing_id: id })

// ---- what may be applied without asking

test('only changes that need no judgement are trusted', () => {
  const p = plan([
    shift('a'),
    shift('b'),
    shift('c'),
    shift('edited', slot(), { start: '15:00:00' }),
    shift('noted', slot(), { notes: 'Bring keys' }),
    shift('worked', slot('08:00:00', '09:00:00', '2027-01-04')),
  ])
  const trusted = trustedChanges(
    p,
    preview(
      change('new', 'n', { commitment: shift('n') }),
      moved('a'),
      gone('b'),
      gone('edited'),
      gone('noted'),
      gone('worked'),
      change('needs_answer', 'q'),
      change('duplicate', 'd', { commitment: shift('d') }),
      change('both_changed', 'c', { existing_id: 'c', commitment: shift('c'), keep: shift('c') }),
    ),
    TODAY,
  )
  expect([...trusted].sort()).toEqual(['a|', 'b|', 'n|'])
})

test('most of a schedule vanishing at once is asked about, not applied', () => {
  const p = plan(['a', 'b', 'c', 'd'].map((id) => shift(id)))
  expect(trustedChanges(p, preview(gone('a'), gone('b'), gone('c')), TODAY).size).toBe(0)
  expect(trustedChanges(p, preview(gone('a'), gone('b')), TODAY).size).toBe(2)
})

// ---- history

test('history holds the old and the new shift, and each can be taken back for good', () => {
  const before = plan([
    shift('a', slot(), { hourly_override: '25' }),
    shift('b', slot(), { notes: 'x' }),
  ])
  const found = preview(
    { ...moved('a'), commitment: shift('a', slot('17:00:00', '21:00:00'), { hourly_override: '25' }) },
    gone('b'),
    change('new', 'n', { commitment: shift('n') }),
  ) // prettier-ignore
  const all = new Set(['a|', 'b|', 'n|'])
  let after = applyImport(before, found, all)
  const [a, b, n] = historyOf(before, found, all, 'auto')
  expect([a?.what, b?.what, n?.what]).toEqual(['changed', 'removed', 'added'])
  expect([a?.before?.start, a?.after?.start]).toEqual(['16:00:00', '17:00:00'])

  // Edited since: taking the time back leaves the new pay alone.
  after = {
    ...after,
    commitments: after.commitments.map((c) => (c.id === 'a' ? { ...c, hourly_override: '30' } : c)),
  }
  for (const entry of [a, b, n]) if (entry) after = takeBack(after, entry)
  const back = Object.fromEntries(after.commitments.map((c) => [c.id, c]))
  expect([back.a?.start, back.a?.hourly_override]).toEqual(['16:00:00', '30'])
  expect(back.a?.source?.start).toBe('17:00:00') // so the next check sees nothing new
  expect([back.b?.notes, back.b?.source]).toEqual(['x', null])
  expect(back.n).toBeUndefined()
  expect(after.calendars[0]?.declined).toEqual(['n|'])
})

test('refusing a move or a cancellation is remembered, and a new id is taken over quietly', () => {
  const before = plan([shift('a'), shift('b'), shift('c')])
  const renamed = shift('c', slot(), { source: shift('c2').source })
  const found = preview(
    moved('a'),
    gone('b'),
    change('unchanged', 'c2', { existing_id: 'c', commitment: renamed }),
  )
  const [a, b, c] = applyImport(before, found, new Set()).commitments
  expect([a?.start, a?.source?.start]).toEqual(['16:00:00', '17:00:00'])
  expect(b?.source).toBeNull()
  expect(c?.source?.uid).toBe('c2')
  expect(historyOf(before, found, new Set(), 'you').map((e) => e.what)).toEqual(['kept', 'kept'])
})

// ---- simulated providers

type Answer = [number, unknown] | (() => Promise<Response>)
let routes: Record<string, Answer | Answer[]>
let asked: { url: URL; init?: RequestInit }[]
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  localStorage.clear()
  forgetSync()
  deleteEverything()
  disconnectGoogle()
  disconnectMicrosoft()
  asked = []
  routes = { '/api/v1/sync': [200, { providers: [], connections: [] }] }
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost')
    asked.push({ url, init })
    const key = `${init?.method === 'DELETE' ? 'DELETE ' : ''}${url.pathname}`
    const found = routes[key]
    const answer = Array.isArray(found) && Array.isArray(found[0]) ? found.shift() : found
    if (!answer) return json(404, { code: 'NOT_FOUND', message: 'Not simulated.' })
    if (typeof answer === 'function') return answer()
    return json(...(answer as [number, unknown]))
  })
  vi.stubGlobal('google', {
    accounts: {
      oauth2: {
        initTokenClient: ({ callback, scope }: { callback: (r: object) => void; scope: string }) => ({
          requestAccessToken: () => callback({ access_token: 'ya29', scope }),
        }),
        revoke: () => undefined,
      },
    },
  }) // prettier-ignore
})
const EVENTS = '/calendar/v3/calendars/work/events'
const PREVIEW = '/api/v1/calendar/preview'
const status = () => readNote<Record<string, Status>>('sync')?.['google:work']
const to = (path: string) => asked.filter(({ url }) => url.pathname === path)

test('Google: after the first time only changes are asked for, and a lost place starts over', async () => {
  await connectGoogle()
  const read = () => readGoogle('work', '2027-01-04', '2027-07-03')
  routes[EVENTS] = [
    [200, { items: [{ id: 'a' }, { id: 'b' }, { id: 'x', status: 'cancelled' }], nextSyncToken: 's1' }],
    [200, { items: [{ id: 'a', status: 'cancelled' }, { id: 'c' }], nextSyncToken: 's2' }],
    [410, {}],
    [200, { items: [{ id: 'd' }, { id: 's_1', recurringEventId: 's' }], nextSyncToken: 's3' }],
    [200, { items: [{ id: 's', status: 'cancelled' }], nextSyncToken: 's4' }],
    [200, { items: [{ id: 'd' }], nextSyncToken: 's5' }],
  ] // prettier-ignore
  expect(await read()).toEqual([{ id: 'a' }, { id: 'b' }])
  expect(await read()).toEqual([{ id: 'b' }, { id: 'c' }])
  expect(await read()).toHaveLength(2)
  expect(await read()).toEqual([{ id: 'd' }]) // a series changed, so everything was read again
  const tokens = to(EVENTS).map(({ url }) => url.searchParams.get('syncToken'))
  expect(tokens).toEqual([null, 's1', 's2', null, 's3', null])
  const times = to(EVENTS).map(({ url }) => url.searchParams.has('timeMin'))
  expect(times).toEqual([true, false, false, true, false, true]) // never both: Google refuses it
})

/** What the sign-in page sends back through signed-in.html. */
async function signInToMicrosoft(answer: (state: string) => string) {
  vi.stubGlobal('isSecureContext', true)
  const popup = { location: { href: '' } }
  vi.stubGlobal('open', () => popup)
  const done = connectMicrosoft()
  done.catch(() => undefined)
  await waitFor(() => expect(popup.location.href).not.toBe(''))
  const url = new URL(popup.location.href)
  const channel = new BroadcastChannel('shiftrun-sign-in')
  channel.postMessage('code=stolen&state=somebody-elses')
  channel.postMessage(answer(url.searchParams.get('state') ?? ''))
  await done.finally(() => channel.close())
  return url
}
const TOKEN = '/common/oauth2/v2.0/token'
const token = (n: number, seconds = 3600): Answer => [
  200,
  { access_token: `t${n}`, refresh_token: `r${n}`, expires_in: seconds },
]

test('Outlook: signs in without a secret, renews by itself, and says when it is over', async () => {
  routes[TOKEN] = [token(1, 30), token(2), [400, { error: 'invalid_grant' }]]
  routes['/v1.0/me/calendars'] = [200, { value: [{ id: 'c', name: 'Work' }] }]
  const url = await signInToMicrosoft((state) => `code=good&state=${state}`)
  expect(url.searchParams.get('scope')).toBe(
    'https://graph.microsoft.com/Calendars.ReadBasic offline_access',
  )
  const form = to(TOKEN)[0]?.init?.body as URLSearchParams
  expect(form.get('code')).toBe('good')
  expect(form.has('client_secret')).toBe(false)
  expect(form.get('code_verifier')?.length).toBeGreaterThan(42)

  expect(await listOutlook(1)).toEqual([{ id: 'c', name: 'Work' }]) // the first token was over
  expect((to(TOKEN)[1]?.init?.body as URLSearchParams).get('refresh_token')).toBe('r1')
  expect(JSON.stringify(localStorage)).not.toMatch(/t1|r1|t2|r2/)

  routes['/v1.0/me/calendars/c/calendarView'] = [
    [429, {}],
    [200, { value: [1], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendars/c/calendarView?$skip=1' }],
    [200, { value: [2] }],
    [200, { value: [], '@odata.nextLink': 'https://evil.test/' }],
    [401, {}],
  ] // prettier-ignore
  expect(await readOutlook('c', '2027-01-04', '2027-07-04', 1)).toEqual([1, 2])
  await expect(readOutlook('c', '2027-01-04', '2027-07-04', 1)).rejects.toThrow('unusable')
  await expect(readOutlook('c', '2027-01-04', '2027-07-04', 1)).rejects.toThrow('run out')
  expect(asked.some(({ url }) => url.host === 'evil.test')).toBe(false)
})

test('Outlook: a refusal and a blocked window each say so', async () => {
  await expect(signInToMicrosoft((s) => `error=access_denied&state=${s}`)).rejects.toThrow(
    'did not give access',
  )
  vi.stubGlobal('open', () => null)
  await expect(connectMicrosoft()).rejects.toThrow('blocked')
})

// ---- the engine

test('review: nothing changes until the person decides. auto: it is applied and written down', async () => {
  replaceAll({ plan: plan([shift('a')]) })
  await connectGoogle()
  routes[EVENTS] = [200, { items: [], nextSyncToken: 's' }]
  routes[PREVIEW] = [200, preview(moved('a'), change('needs_answer', 'q'))]
  await sync()
  expect(current().plan.commitments[0]?.start).toBe('16:00:00')
  expect(status()).toMatchObject({ waiting: 2 })
  expect(current().history).toEqual([])

  update((p) => ({ ...p, calendars: [work({ updates: 'auto' })] }))
  await sync()
  expect(current().plan.commitments[0]?.start).toBe('17:00:00')
  expect(status()).toMatchObject({ waiting: 1 })
  expect(current().history).toMatchObject([{ what: 'changed', by: 'auto' }])

  routes[PREVIEW] = [200, preview(change('unchanged', 'a', { existing_id: 'a' }))]
  const same = current().plan
  await sync()
  expect(current().plan).toBe(same) // nothing new, nothing written, nothing worked out again
  expect(current().history).toHaveLength(1)
})

test('an edit made while a check is running is never overwritten', async () => {
  replaceAll({ plan: plan([shift('a')], work({ updates: 'auto' })) })
  await connectGoogle()
  routes[EVENTS] = [200, { items: [], nextSyncToken: 's' }]
  let first = true
  routes[PREVIEW] = () => {
    if (first) update((p) => ({ ...p, commitments: [shift('a', slot(), { notes: 'typed just now' })] }))
    const reply = first ? preview(moved('a')) : preview()
    first = false
    return Promise.resolve(json(200, reply))
  } // prettier-ignore
  await sync()
  expect(current().plan.commitments[0]).toMatchObject({
    notes: 'typed just now',
    start: '16:00:00',
  })
  expect(to(PREVIEW)).toHaveLength(2)
})

test('failures keep the schedule and the time of the last success', async () => {
  replaceAll({ plan: plan([shift('a')], work({ updates: 'auto' })) })
  await sync()
  expect(status()).toMatchObject({ needs_sign_in: true }) // opened again: no sign-in yet
  expect(to(EVENTS)).toHaveLength(0)

  routes[EVENTS] = [200, { items: [], nextSyncToken: 's' }]
  routes[PREVIEW] = [200, preview()]
  await syncNow() // signs in first
  const ok = status()?.ok_at
  expect(ok).toBeTruthy()
  expect(status()?.needs_sign_in).toBeFalsy()

  routes[EVENTS] = () => Promise.reject(new TypeError('Failed to fetch'))
  await sync()
  expect(status()).toMatchObject({
    ok_at: ok,
    problem: expect.stringContaining('reached') as string,
  })
  routes[EVENTS] = [401, {}]
  await sync()
  expect(status()).toMatchObject({ ok_at: ok, needs_sign_in: true })
  expect(current().plan.commitments).toHaveLength(1)
})

test('the sample week is never synced, and nothing secret is stored', async () => {
  await connectGoogle()
  replaceAll({ plan: plan([shift('a')]), is_sample: true })
  await sync()
  expect(asked).toEqual([])
  expect(JSON.stringify(localStorage)).not.toContain('ya29')
})

// ---- the server's calendar service

const server = (signed_in = true, more = {}) => {
  routes['/api/v1/sync'] = [
    200,
    {
      providers: ['google', 'microsoft'],
      connections: [
        {
          id: 'k', provider: 'google', signed_in,
          calendars: [{ id: 'f', calendar_id: 'work', instant: true }],
        },
      ],
    },
  ] // prettier-ignore
  const feed = {
    provider: 'google', calendar_id: 'work', name: 'Work', first: '2027-01-04', last: '2027-07-03',
    events: [], checked_at: '2027-01-05T17:00:00Z', problem: null, signed_in, ...more,
  } // prettier-ignore
  routes['/api/v1/sync/calendars/f'] = [200, feed]
  routes['/api/v1/sync/calendars/f/check'] = [200, feed]
}

test('what the server read while the app was closed is applied when it opens', async () => {
  server()
  routes[PREVIEW] = [200, preview(moved('a'))]
  replaceAll({ plan: plan([shift('a')], work({ updates: 'auto', where: 'server' })) })
  await sync()
  expect(current().plan.commitments[0]?.start).toBe('17:00:00')
  expect(status()?.ok_at).toBe('2027-01-05T17:00:00Z') // when Google was asked, not just now
  expect(asked.every(({ url }) => url.host === 'localhost')).toBe(true)
  const sent = JSON.parse(to(PREVIEW)[0]?.init?.body as string) as { first: string }
  expect(sent.first).toBe('2027-01-04') // the server's dates, or shifts outside would look gone

  server(false, { problem: 'The sign-in has ended.' })
  routes[PREVIEW] = [200, preview()]
  await sync()
  expect(status()).toMatchObject({ needs_sign_in: true, problem: 'The sign-in has ended.' })
})

const open = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  ) // prettier-ignore

test('disconnecting deletes on the server first, and says so if it could not', async () => {
  const user = userEvent.setup()
  server()
  routes[PREVIEW] = [200, preview()]
  replaceAll({ plan: plan([shift('a')], work({ where: 'server' })) })
  open('/settings')
  const leave = async (choice: string) => {
    await user.click(await screen.findByRole('button', { name: 'Disconnect Work' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Disconnect Work' })).getByRole('button', {
        name: choice,
      }),
    )
  }
  routes['DELETE /api/v1/sync/calendars/f'] = [503, { code: 'X', message: 'Try later.' }]
  await leave('Delete the shifts')
  expect(await screen.findByText('Try later.')).toBeVisible()
  expect(current().plan.calendars).toHaveLength(1)

  routes['DELETE /api/v1/sync/calendars/f'] = [200, { deleted: true }]
  await leave('Delete the shifts')
  await waitFor(() => expect(current().plan.calendars).toHaveLength(0))
  expect(current().plan.commitments).toHaveLength(0)
  expect(status()).toBeUndefined()
})

test('deleting everything stops if the server cannot delete its part', async () => {
  const user = userEvent.setup()
  server()
  routes[PREVIEW] = [200, preview()]
  replaceAll({ plan: plan([shift('a')], work({ where: 'server' })) })
  open('/settings')
  const wipe = async () => {
    await user.click(screen.getByRole('button', { name: 'Delete everything' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete everything?' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }))
    act(() => (dialog as HTMLDialogElement).close())
  }
  routes['DELETE /api/v1/sync'] = [503, { code: 'X', message: 'Try later.' }]
  await wipe()
  expect(await screen.findByText(/Nothing was deleted/)).toBeVisible()
  expect(current().plan.commitments).toHaveLength(1)
  routes['DELETE /api/v1/sync'] = [200, { deleted: true }]
  await wipe()
  await waitFor(() => expect(current().plan.commitments).toHaveLength(0))
})

test('the schedule shows how fresh it is, and a change can be seen and taken back', async () => {
  const user = userEvent.setup()
  await connectGoogle()
  routes[EVENTS] = [200, { items: [], nextSyncToken: 's' }]
  routes[PREVIEW] = [200, preview(moved('a'))]
  replaceAll({ plan: plan([shift('a')], work({ updates: 'auto' })) })
  open('/schedule')
  expect(await screen.findByText(/Calendars checked/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Sync now' })).toBeEnabled()
  await user.click(screen.getByRole('link', { name: 'What changed' }))
  expect(screen.getByText('Thu, Jan 7, 4:00 PM to 8:00 PM')).toBeVisible()
  expect(screen.getByText('Thu, Jan 7, 5:00 PM to 9:00 PM')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Use the old time/ }))
  expect(current().plan.commitments[0]?.start).toBe('16:00:00')
  expect(screen.getByText(/taken back/)).toBeVisible()
})

test('without a server service only this browser is offered', async () => {
  open('/import')
  expect(await screen.findByRole('button', { name: 'Connect Outlook' })).toBeVisible()
  expect(screen.queryByText('Where should it be read?')).not.toBeInTheDocument()
})
