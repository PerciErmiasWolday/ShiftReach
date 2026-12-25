import { afterEach, expect, test, vi } from 'vitest'
import { getAll, SignInExpired } from '../google'
import {
  acceptedByDefault,
  applyImport,
  deleteCommitment,
  deleteEmployer,
  disconnect,
} from '../planner/edit'
import { newCommitment } from '../planner/drafts'
import { emptyPlan } from '../planner/store'
import type { Change, Commitment, ImportPreview, Plan } from '../planner/types'

const source = {
  calendar_id: 'file:Work',
  uid: 'u',
  instance: '',
  title: 'Desk',
  location: '',
  date: '2027-01-05',
  start: '09:00:00',
  end: '12:00:00',
}
const commitment = (id: string, more: Partial<Commitment> = {}): Commitment => ({
  ...newCommitment(emptyPlan, '2027-01-05').commitment,
  id,
  title: id,
  source,
  ...more,
})
const change = (key: string, state: Change['state'], more: Partial<Change> = {}): Change => ({
  key,
  state,
  title: key,
  location: '',
  date: '2027-01-05',
  start: '09:00:00',
  end: '12:00:00',
  existing_id: null,
  commitment: null,
  keep: null,
  notes: [],
  ...more,
})
const preview = (...changes: Change[]): ImportPreview => ({
  calendar_id: 'file:Work',
  calendar_name: 'Work',
  source: 'file',
  changes,
  unreadable: 0,
  read_at: '2027-01-04T12:00:00Z',
})
const ids = (plan: Plan) => plan.commitments.map((c) => c.id)

test('only what was ticked is saved, and what was refused is remembered', () => {
  const plan = {
    ...emptyPlan,
    commitments: [commitment('own', { source: null }), commitment('gone')],
  }
  const next = applyImport(
    plan,
    preview(
      change('yes|', 'new', { commitment: commitment('yes') }),
      change('no|', 'new', { commitment: commitment('no') }),
      change('gone|', 'removed', { existing_id: 'gone' }),
      change('what|', 'needs_answer'),
    ),
    new Set(['yes|', 'gone|']),
  )
  expect(ids(next)).toEqual(['own', 'yes'])
  expect(next.calendars[0]?.declined).toEqual(['no|'])
  expect(ids(plan)).toEqual(['own', 'gone']) // the old plan is untouched, for undo
})

test('nothing is deleted from a file that may be partial unless the user ticks it', () => {
  expect(acceptedByDefault('missing')).toBe(false)
  expect(acceptedByDefault('duplicate')).toBe(false)
  const plan = { ...emptyPlan, commitments: [commitment('a')] }
  const missing = preview(change('a|', 'missing', { existing_id: 'a' }))
  expect(ids(applyImport(plan, missing, new Set()))).toEqual(['a'])
})

test('keeping your own time stops the same question coming back', () => {
  const plan = { ...emptyPlan, commitments: [commitment('a', { end: '13:00' })] }
  const both = change('a|', 'both_changed', {
    existing_id: 'a',
    commitment: commitment('a', { end: '15:00' }),
    keep: commitment('a', { end: '13:00', source: { ...source, end: '15:00:00' } }),
  })
  const [kept] = applyImport(plan, preview(both), new Set()).commitments
  expect([kept?.end, kept?.source?.end]).toEqual(['13:00', '15:00:00'])
})

test('deleting, removing a job and disconnecting leave nothing pointing at what is gone', () => {
  const calendar = {
    id: 'file:Work', name: 'Work', declined: [], imported_at: null,
    rules: [{
      match: 'is' as const, text: 'Desk', skip: false, kind: 'shift' as const, employer_id: 'job',
      role_id: 'r', location_id: null, online: false, protected: false, status: 'confirmed' as const,
    }],
  } // prettier-ignore
  const plan = { ...emptyPlan, calendars: [calendar], commitments: [commitment('a')] }
  expect(deleteCommitment(plan, 'a').calendars[0]?.declined).toEqual(['u|'])
  expect(deleteEmployer(plan, 'job').calendars[0]?.rules).toEqual([])
  expect(disconnect(plan, 'file:Work', true).commitments[0]?.source).toBeNull()
  expect(disconnect(plan, 'file:Work', false).commitments).toEqual([])
})

// The replies below follow Google's documentation. No real account was used.
const replies = (...list: [number, unknown][]) => {
  const fetch = vi.fn()
  for (const [status, body] of list)
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => vi.unstubAllGlobals())

test('Google: follows pages and tries again when busy', async () => {
  const fetch = replies(
    [200, { items: [1], nextPageToken: 'p2' }],
    [503, {}],
    [403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } }],
    [200, { items: [2] }],
  )
  expect(await getAll('t', '/x', { a: 'b' }, 1)).toEqual([1, 2])
  expect(String(fetch.mock.calls[3]?.[0])).toContain('pageToken=p2')
})

test('Google: an expired sign-in asks to connect again, a refusal is not retried', async () => {
  replies([401, {}])
  await expect(getAll('t', '/x', {}, 1)).rejects.toThrow(SignInExpired)
  const fetch = replies([403, { error: { errors: [{ reason: 'forbidden' }] } }])
  await expect(getAll('t', '/x', {}, 1)).rejects.toThrow('would not open')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('Google: no network, a switched-off API and a flood each say what is wrong', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  await expect(getAll('t', '/x', {}, 1)).rejects.toThrow('Google cannot be reached')
  replies([403, { error: { errors: [{ reason: 'accessNotConfigured' }] } }])
  await expect(getAll('t', '/x', {}, 1)).rejects.toThrow('not turned on')
  replies([200, { items: Array.from({ length: 5001 }, () => 1), nextPageToken: 'more' }])
  await expect(getAll('t', '/x', {}, 1)).rejects.toThrow('too many events')
})
