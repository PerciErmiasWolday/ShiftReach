/** What a first-time user and a worried one rely on: plain http, backups, notices and reports. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../App'
import { newId } from '../id'
import { noteCopied, remindLater, shouldRemind } from '../planner/backup'
import { samplePlan } from '../planner/sample'
import {
  emptyPlan,
  exportText,
  NewerVersion,
  parseSaved,
  reload,
  replaceAll,
  update,
} from '../planner/store'
import type { Plan } from '../planner/types'
import { describeTestNotes, noteCount, readTestNotes, startTestNotes } from '../testNotes'
import { dismissTrouble } from '../trouble'

const KEY = 'shiftrun.planner'
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as { plan: Plan } | null

/** One of everything a plan can hold. */
const full: Plan = {
  ...samplePlan('2027-01-04'),
  calendars: [
    {
      id: 'google:me@example.com',
      name: 'Work',
      rules: [
        {
          match: 'is',
          text: 'Desk',
          skip: false,
          kind: 'shift',
          employer_id: 'library',
          role_id: 'desk',
          location_id: 'library',
          online: false,
          protected: false,
          status: 'confirmed',
        },
      ],
      declined: ['a|1'],
      imported_at: null,
    },
  ],
  records: [
    {
      id: 'r1',
      commitment_id: 's-shop',
      employer_id: 'bookstore',
      date: '2027-01-09',
      planned_minutes: 300,
      planned_break: 0,
      hourly: '16.00',
      worked: true,
      start: '10:00',
      end: '15:10',
      break_minutes: 0,
      extra_minutes: 0,
    },
  ],
  paychecks: [
    {
      id: 'p1',
      employer_id: 'bookstore',
      first: '2027-01-04',
      last: '2027-01-17',
      minutes: 600,
      gross: '160.00',
    },
  ],
}

let refuse: string | null
beforeEach(() => {
  refuse = null
  localStorage.clear()
  reload()
  vi.stubGlobal('scrollTo', vi.fn())
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', () =>
    Promise.resolve(new Response(JSON.stringify({ message: refuse ?? 'down' }), { status: 503 })),
  )
})
afterEach(() => {
  act(dismissTrouble)
  vi.restoreAllMocks()
})

function open(path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const serverAccepts = () =>
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('{}', { status: 200 })))
const choose = (text: string) =>
  fireEvent.change(screen.getByLabelText('Backup file'), {
    target: { files: [new File([text], 'copy.json')] },
  })

// ---- plain http

test('a job can be added without https, and the page says why https matters', async () => {
  vi.stubGlobal('isSecureContext', false)
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
    throw new TypeError('crypto.randomUUID is not a function')
  })
  const user = userEvent.setup()
  open('/jobs')
  expect(screen.getByText(/not on https, so others on your network could read/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add a job' }))
  const form = within(screen.getByRole('dialog'))
  await user.type(form.getByLabelText('Employer'), 'Café')
  await user.type(form.getByRole('textbox', { name: 'Role' }), 'Barista')
  await user.type(form.getByLabelText('Hourly rate'), '17')
  await user.click(form.getByRole('button', { name: 'Save job' }))
  expect(stored()?.plan.employers[0]?.name).toBe('Café')
})

test('ids are long, random and accepted by the server', () => {
  const ids = Array.from({ length: 500 }, newId)
  expect(new Set(ids).size).toBe(500)
  expect(ids.every((id) => /^[0-9a-f]{32}$/.test(id))).toBe(true)
})

test('a click that fails is not silent', async () => {
  open()
  const event = new ErrorEvent('error', { error: new TypeError('x is not a function') })
  act(() => void window.dispatchEvent(event))
  expect(screen.getByRole('alert')).toHaveTextContent('did not work')
  await userEvent.click(screen.getByRole('link', { name: 'Report it' }))
  expect(screen.getByLabelText('Your report')).toHaveTextContent('x is not a function')
})

test('blocked storage is announced at once', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('denied', 'SecurityError')
  })
  reload()
  open()
  expect(screen.getByRole('alert')).toHaveTextContent('not letting ShiftRun save')
})

// ---- backups

test('a copy holds everything, comes back the same, and has no sign-in in it', () => {
  replaceAll({ plan: { ...full, access_token: 'ya29.secret' } as Plan, week_starts: 'sunday' })
  // What another version or a tampered file may have added does not travel on.
  const back = parseSaved(exportText())
  expect(back).toEqual({
    version: 1,
    history: [],
    plan: full,
    week_starts: 'sunday',
    is_sample: false,
  })
  replaceAll(back)
  expect(exportText()).not.toMatch(/ya29|token|secret/)
  expect(JSON.parse(exportText())).toMatchObject({ app: 'ShiftRun', version: 1 })
})

test('copies from a newer version, and other files, are refused', () => {
  const newer = JSON.stringify({ ...(JSON.parse(exportText()) as object), version: 2 })
  expect(() => parseSaved(newer)).toThrow(NewerVersion)
  for (const text of ['', '[]', '{"version":1}', '{"version":1,"plan":{"settings":{}}}'])
    expect(() => parseSaved(text), text).toThrow()
})

test('restoring shows what will be replaced, asks, never doubles, and can be undone', async () => {
  const user = userEvent.setup()
  replaceAll({ plan: full })
  const copy = exportText()
  update((p) => ({ ...p, employers: p.employers.slice(0, 1), commitments: [] }))
  serverAccepts()
  open('/settings')

  choose(copy)
  const dialog = await screen.findByRole('dialog', { name: 'Restore this copy?' })
  expect(dialog).toHaveTextContent('In the copy: 4 jobs, 9 shifts and other items')
  expect(dialog).toHaveTextContent('Here now: 1 job, 6 places')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(stored()?.plan.employers).toHaveLength(1)

  for (let twice = 0; twice < 2; twice++) {
    choose(copy)
    await user.click(await screen.findByRole('button', { name: 'Restore the copy' }))
    expect(stored()?.plan).toEqual(full)
  }
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  expect(stored()?.plan).toEqual(full) // the second restore is undone, the first remains
})

test('a copy the server refuses changes nothing', async () => {
  replaceAll({ plan: full })
  const before = localStorage.getItem(KEY)
  refuse = 'A goal has an answer that cannot be used.'
  open('/settings')
  choose(exportText())
  expect(await screen.findByText(/nothing was changed. A goal has/)).toBeVisible()
  expect(localStorage.getItem(KEY)).toBe(before)
})

test('deleting everything asks first and leaves nothing of ours behind', async () => {
  const user = userEvent.setup()
  replaceAll({ plan: full })
  noteCopied()
  startTestNotes(full)
  localStorage.setItem('another.site', 'stays')
  open('/settings')
  await user.click(screen.getByRole('button', { name: 'Delete everything' }))
  const dialog = screen.getByRole('dialog', { name: 'Delete everything?' })
  expect(dialog).toHaveTextContent('4 jobs')
  await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }))
  expect(Object.keys(localStorage)).toEqual(['another.site'])
})

test('something that could not be opened can still be downloaded', () => {
  localStorage.setItem(KEY, '{broken')
  reload()
  open('/settings')
  expect(screen.getByRole('button', { name: 'Download it as it is' })).toBeVisible()
})

test('the reminder waits two weeks, and again after "Not now"', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const days = (n: number) => vi.setSystemTime(Date.now() + n * 86_400_000)
  try {
    expect(shouldRemind(emptyPlan)).toBe(false)
    expect(shouldRemind(full)).toBe(false) // counting starts
    days(13)
    expect(shouldRemind(full)).toBe(false)
    days(1)
    expect(shouldRemind(full)).toBe(true)
    remindLater()
    expect(shouldRemind(full)).toBe(false)
    days(14)
    expect(shouldRemind(full)).toBe(true)
    noteCopied()
    expect(shouldRemind(full)).toBe(false)
    days(14)
    expect(shouldRemind(full)).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

// ---- first steps, notes and reports

test('first steps are ticked off, and never shown over the sample', async () => {
  replaceAll({ plan: { ...emptyPlan, employers: full.employers.slice(0, 1) } })
  const view = open()
  const list = screen.getByRole('region', { name: 'Get started' })
  expect(within(list).getByText('Add a job and its hourly pay')).toHaveTextContent('done')
  expect(within(list).getByRole('link', { name: 'Add your shifts' })).toBeVisible()
  await userEvent.click(within(list).getByRole('button', { name: 'Hide this' }))
  expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull()
  view.unmount()

  localStorage.clear()
  replaceAll({ plan: full, is_sample: true })
  open()
  expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull()
  expect(screen.getByText(/made-up sample week/)).toBeVisible()
})

test('test notes are off until asked for, skip the sample, and hold no details', async () => {
  noteCount('trips_found')
  replaceAll({ plan: full, is_sample: true })
  const view = open()
  expect(readTestNotes()).toBeNull()

  startTestNotes(emptyPlan)
  act(() => update((p) => ({ ...p })))
  expect(readTestNotes()?.steps).toEqual({})
  act(() => replaceAll({ is_sample: false }))
  await waitFor(() => expect(readTestNotes()?.steps).toHaveProperty('second_job'))
  noteCount('trips_found')
  view.unmount()
  const notes = readTestNotes()
  expect(notes && describeTestNotes(notes)).toContain('Trip searches that found a way: 1')
  expect(JSON.stringify(notes)).not.toMatch(/Internship|Bookstore|16\.00/)
})

test('a report shows exactly what will be sent, without the schedule', async () => {
  const user = userEvent.setup()
  replaceAll({ plan: full })
  open('/help')
  await user.type(screen.getByLabelText(/^What happened/), 'The train was wrong')
  const report = screen.getByLabelText<HTMLTextAreaElement>('Your report')
  expect(report.value).toMatch(/The train was wrong[\s\S]*Version \d/)
  expect(report.value).not.toMatch(/Internship|Bookstore|Logan Square|\$/)
  await user.click(screen.getByLabelText(/Include the version/))
  expect(report.value).not.toMatch(/Version/)
})
