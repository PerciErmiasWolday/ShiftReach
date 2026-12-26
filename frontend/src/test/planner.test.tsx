import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, test, vi } from 'vitest'
import { App } from '../App'
import { GoalProgress } from '../components/Goals'
import { addDays, chicagoToday, minutesBetween, money, weekStart } from '../format'
import { rateOn } from '../planner/drafts'
import { deleteEmployer, deleteLocation, saveOneDate, setTravel } from '../planner/edit'
import { layOut } from '../planner/layout'
import { samplePlan } from '../planner/sample'
import { emptyPlan, parseSaved, reload } from '../planner/store'
import type { Analysis, Item, Plan } from '../planner/types'

const KEY = 'shiftrun.planner'
const MONDAY = '2027-01-04'
const none = { minutes: 0, gross: '0.00' }

/** Stands in for the server: enough to show items. The real maths is tested in the backend. */
function fakeAnalysis(plan: Plan, start: string, days: number): Analysis {
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i))
  const items: Item[] = plan.commitments
    .filter((c) => dates.includes(c.date))
    .map((c) => ({
      key: `${c.id}:${c.date}`,
      commitment_id: c.id,
      title: c.title || (plan.employers.find((e) => e.id === c.employer_id)?.name ?? ''),
      date: c.date,
      start: `${c.date}T15:00:00Z`,
      end: `${c.date}T19:00:00Z`,
      firm: c.status === 'confirmed',
      parts: [{ date: c.date, start_minute: 540, end_minute: 780 }],
      paid_minutes: 240,
      hourly: '20',
      gross: '80.00',
    }))
  return {
    start,
    dates,
    items,
    journeys: [],
    conflicts: [],
    earnings: {
      confirmed: { minutes: items.length * 240, gross: `${items.length * 80}.00` },
      optional: none,
      clashing: none,
      optional_that_do_not_fit: 0,
      optional_rivals: 0,
      shifts_without_rate: 0,
      confirmed_shifts: items.length,
      by_day: dates.map(() => none),
      by_employer: [],
      by_role: [],
      travel: { trips: 0, minutes: 0, cost: '0.00', unknown_trips: 0, unpriced_trips: 0 },
      after_travel: `${items.length * 80}.00`,
      hourly_after_travel: null,
      minutes_over_limit: 0,
    },
  }
}

let serverUp: boolean
beforeEach(() => {
  serverUp = true
  localStorage.clear()
  reload()
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!serverUp) return Promise.reject(new Error('offline'))
    if (url.includes('/earnings/outlook'))
      return Promise.resolve(
        new Response(JSON.stringify({ pay_periods: [], goals: [], paychecks: [] })),
      )
    if (url.includes('/data/status')) return Promise.resolve(new Response('{}', { status: 503 }))
    const { plan, start, days } = JSON.parse(String(init?.body)) as {
      plan: Plan
      start: string
      days: number
    }
    return Promise.resolve(new Response(JSON.stringify(fakeAnalysis(plan, start, days))))
  })
})

const show = (path: string) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  )
const stored = () => parseSaved(localStorage.getItem(KEY) ?? '').plan

async function addJob(name: string, rate: string) {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Add a job' }))
  await user.type(screen.getByLabelText('Employer'), name)
  await user.type(screen.getByLabelText('Role'), 'Assistant')
  await user.type(screen.getByLabelText('Hourly rate'), rate)
  await user.click(screen.getByRole('button', { name: 'Save job' }))
}

test('a job and a shift survive a refresh, and an edit replaces the shift', async () => {
  const user = userEvent.setup()
  const jobs = show('/jobs')
  await addJob('Library', '16.50')
  expect(screen.getByText('$16.50 an hour')).toBeInTheDocument()
  expect(stored().employers[0]?.roles[0]?.rates).toEqual([
    { hourly: '16.50', effective_from: null },
  ])
  jobs.unmount()

  const first = show('/schedule')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('$80.00')).toBeInTheDocument()
  first.unmount()
  reload() // what a page refresh does: forget memory, read storage

  show('/schedule')
  await user.click(await screen.findByRole('button', { name: /^Library ?9 AM to 1 PM/ }))
  fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '15:00' } })
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(stored().commitments).toHaveLength(1)
  expect(stored().commitments[0]?.end).toBe('15:00')
})

test('deleting can be undone', async () => {
  const user = userEvent.setup()
  show('/jobs')
  await addJob('Library', '16.50')
  await user.click(screen.getByRole('button', { name: 'Edit Library' }))
  await user.click(screen.getByRole('button', { name: 'Delete job' }))
  expect(stored().employers).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  expect(stored().employers).toHaveLength(1)
})

test('refuses a shift that starts and ends at the same time', async () => {
  const user = userEvent.setup()
  show('/jobs')
  await addJob('Library', '16.50')
  await user.click(screen.getByRole('link', { name: 'Schedule' }))
  await user.click(screen.getByRole('button', { name: 'Add' }))
  fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '09:00' } })
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(screen.getByRole('alert')).toHaveTextContent('same time')
  expect(stored().commitments).toHaveLength(0)
})

test('a new class is protected and repeats on the days chosen', async () => {
  const user = userEvent.setup()
  show('/schedule')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  const sheet = within(screen.getByRole('dialog'))
  await user.type(sheet.getByLabelText('Name'), 'Algorithms')
  fireEvent.change(sheet.getByLabelText('Day'), { target: { value: MONDAY } })
  await user.click(sheet.getByLabelText('Repeats every week'))
  await user.click(sheet.getByLabelText('Wed'))
  await user.click(sheet.getByRole('button', { name: 'Save' }))
  expect(stored().commitments[0]).toMatchObject({
    kind: 'class',
    title: 'Algorithms',
    protected: true,
    employer_id: null,
    repeat: { weekdays: [0, 2], until: null },
  })
})

test('when the server is down, says so and keeps the schedule', async () => {
  serverUp = false
  localStorage.setItem(
    KEY,
    JSON.stringify({ version: 1, plan: samplePlan(MONDAY), week_starts: 'monday' }),
  )
  reload()
  show('/schedule')
  expect(await screen.findByRole('alert')).toHaveTextContent('still saved in this browser')
  expect(stored().commitments).toHaveLength(9)
})

test('unreadable saved data is put aside, not overwritten', () => {
  localStorage.setItem(KEY, '{broken')
  reload()
  show('/')
  expect(screen.getByRole('alert')).toHaveTextContent('could not be read')
  expect(localStorage.getItem(`${KEY}.unreadable`)).toBe('{broken')
})

test('everything can be deleted', async () => {
  const user = userEvent.setup()
  show('/')
  await user.click(screen.getByRole('button', { name: 'Look around a sample week' }))
  expect(stored().employers).toHaveLength(4)
  await user.click(await screen.findByRole('button', { name: 'Clear it and start mine' }))
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
})

test('the sample week is complete without the CTA schedule', () => {
  // On the made-up network most trips used to have no travel time.
  const { locations, travel_times } = samplePlan(MONDAY, false)
  expect(locations.every((l) => l.place_id === null)).toBe(true)
  const known = travel_times.map((t) => [t.from_id, t.to_id].sort().join())
  for (const l of locations)
    if (l.id !== 'home') expect(known).toContain(['home', l.id].sort().join())
  expect(samplePlan(MONDAY).travel_times).toHaveLength(4)
})

test('changing one date of a series leaves the rest', () => {
  const plan = samplePlan(MONDAY)
  const lecture = plan.commitments[0]
  if (!lecture) throw new Error('sample changed')
  const next = saveOneDate(plan, { ...lecture, start: '10:00' }, addDays(MONDAY, 2))
  expect(next.commitments[0]).toEqual({ ...lecture, skip_dates: [addDays(MONDAY, 2)] })
  expect(next.commitments.at(-1)).toMatchObject({
    start: '10:00',
    date: addDays(MONDAY, 2),
    repeat: null,
  })
  expect(plan.commitments[0]?.skip_dates).toEqual([]) // the original is untouched, for undo
})

test('deleting a job or a place leaves no loose ends', () => {
  const plan = samplePlan(MONDAY)
  expect(deleteEmployer(plan, 'library').commitments.some((c) => c.employer_id === 'library')).toBe(
    false,
  )
  expect(JSON.stringify(deleteLocation(plan, 'gym'))).not.toContain('"gym"')
})

test('a trip has one estimate, whichever way round it is set', () => {
  const plan = setTravel(setTravel(emptyPlan, 'a', 'b', 20), 'b', 'a', 25)
  expect(plan.travel_times).toEqual([{ from_id: 'b', to_id: 'a', minutes: 25 }])
  expect(setTravel(plan, 'a', 'b', null).travel_times).toEqual([])
})

test('overlapping blocks share the width; later ones get it back', () => {
  const item = (key: string, start_minute: number, end_minute: number) =>
    ({ key, parts: [{ date: MONDAY, start_minute, end_minute }] }) as Item
  const blocks = layOut(
    [item('a', 540, 840), item('b', 780, 1020), item('c', 840, 900), item('d', 1020, 1080)],
    MONDAY,
  )
  expect(blocks.map((b) => [b.item.key, b.lane, b.lanes])).toEqual([
    ['a', 0, 2],
    ['b', 1, 2],
    ['c', 0, 2],
    ['d', 0, 1],
  ])
})

test('weeks can start on Monday or Sunday, and money keeps its cents', () => {
  expect(weekStart('2027-01-10', 'monday')).toBe('2027-01-04') // a Sunday
  expect(weekStart('2027-01-10', 'sunday')).toBe('2027-01-10')
  expect(weekStart('2027-01-09', 'sunday')).toBe('2027-01-03')
  expect(money('1672.50')).toBe('$1,672.50')
})

test('a schedule saved before transit stops existed still opens', () => {
  const settings = { home_location_id: null, buffer_minutes: 10 }
  const old = { ...emptyPlan, settings, locations: [{ id: 'gym', name: 'Gym' }] }
  const { plan } = parseSaved(JSON.stringify({ version: 1, plan: old }))
  expect(plan.locations).toEqual([
    { id: 'gym', name: 'Gym', place_id: null, stop_name: null, walk_minutes: 5 },
  ])
  expect(plan.settings.max_transfers).toBe(2)
})

/** One bad value makes the server turn down the whole plan, so none may be saved. */
test('answers the server would refuse are never saved', async () => {
  const user = userEvent.setup()
  const jobs = show('/jobs')
  await user.click(screen.getByRole('button', { name: 'Add a job' }))
  await user.type(screen.getByLabelText('Employer'), '   ')
  await user.type(screen.getByLabelText('Role'), 'Assistant')
  await user.click(screen.getByRole('button', { name: 'Save job' }))
  expect(localStorage.getItem(KEY)).toBeNull()
  await user.type(screen.getByLabelText('Employer'), 'Library')
  await user.type(screen.getByLabelText('Hourly rate'), '50000')
  await user.click(screen.getByRole('button', { name: 'Save job' }))
  expect(localStorage.getItem(KEY)).toBeNull()
  await user.clear(screen.getByLabelText('Hourly rate'))
  await user.type(screen.getByLabelText('Hourly rate'), '16.50')
  await user.click(screen.getByRole('button', { name: 'Save job' }))
  expect(stored().employers[0]?.name).toBe('Library')
  jobs.unmount()

  const earnings = show('/earnings')
  await user.type(await screen.findByLabelText(/^I want to earn/), '0')
  await user.click(screen.getByRole('button', { name: 'Add goal' }))
  expect(stored().goals).toHaveLength(0)
  await user.type(screen.getByLabelText(/^I want to earn/), '.50')
  await user.click(screen.getByRole('button', { name: 'Add goal' }))
  expect(stored().goals[0]?.amount).toBe('0.50')
  earnings.unmount()

  show('/settings')
  const spare = await screen.findByRole('spinbutton', { name: /^Time to spare/ })
  fireEvent.change(spare, { target: { value: '-5' } })
  expect(stored().settings.buffer_minutes).toBe(0)
  fireEvent.change(spare, { target: { value: '9999' } })
  expect(stored().settings.buffer_minutes).toBe(240)
})

test('goals follow the week on screen', async () => {
  const user = userEvent.setup()
  const asked: string[] = []
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.includes('/earnings/outlook'))
      asked.push((JSON.parse(String(init?.body)) as { today: string }).today)
    return answer(url, init)
  })
  const goal = { id: 'g', period: 'week', amount: '100', employer_id: null, after_travel: false }
  localStorage.setItem(
    KEY,
    JSON.stringify({ version: 1, plan: { ...emptyPlan, goals: [goal] }, week_starts: 'monday' }),
  )
  reload()
  show('/earnings')
  const today = chicagoToday()
  await waitFor(() => expect(asked).toEqual([today]))
  await user.click(screen.getByRole('button', { name: 'Next week' }))
  await waitFor(() => expect(asked).toEqual([today, addDays(weekStart(today, 'monday'), 7)]))
})

test('the usual rate is the one that applies on the day', () => {
  const role = {
    id: 'r',
    name: 'Main',
    break_minutes: 0,
    preparation_minutes: 0,
    closing_minutes: 0,
    rates: [
      { hourly: '20', effective_from: '2027-06-01' },
      { hourly: '16', effective_from: null },
    ],
  }
  expect(rateOn(role, '2027-05-31')?.hourly).toBe('16')
  expect(rateOn(role, '2027-06-01')?.hourly).toBe('20')
})

test('a length agrees with the clock times beside it', () => {
  // Shown as 8:30 to 8:51.
  expect(minutesBetween('2027-01-04T14:30:00Z', '2027-01-04T14:51:40Z')).toBe(21)
})

test('a what-if between one place and itself says what is wrong', async () => {
  const user = userEvent.setup()
  const plan = samplePlan(MONDAY)
  localStorage.setItem(KEY, JSON.stringify({ version: 1, plan, week_starts: 'monday' }))
  reload()
  show('/what-if')
  await user.selectOptions(await screen.findByLabelText('What if'), 'trip')
  const place = plan.locations[0]?.id ?? ''
  await user.selectOptions(screen.getByLabelText('From'), place)
  await user.selectOptions(screen.getByLabelText('To'), place)
  expect(screen.getByRole('alert')).toHaveTextContent('Choose two different places.')
})

test('closing a form puts the keyboard back where it was', async () => {
  const user = userEvent.setup()
  show('/jobs')
  await addJob('Library', '16.50')
  expect(screen.getByRole('button', { name: 'Add a job' })).toHaveFocus()
  // The button that opened this one goes away with the job.
  await user.click(screen.getByRole('button', { name: 'Edit Library' }))
  await user.click(screen.getByRole('button', { name: 'Delete job' }))
  await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
})

test('a goal is not called reached when shifts that clash are counted', () => {
  const goal = {
    id: 'g',
    period: 'week' as const,
    amount: '150',
    employer_id: null,
    after_travel: false,
  }
  const result = {
    id: 'g',
    first: MONDAY,
    last: '2027-01-10',
    target: '150',
    projected: '200.00',
    clashing: '200.00',
    remaining: '0.00',
    optional: '0.00',
    more_work: [],
  }
  render(<GoalProgress goal={goal} result={result} />)
  expect(screen.queryByText('Your confirmed shifts reach it.')).toBeNull()
  expect(screen.getByText(/from shifts that clash, so sort those out first/)).toBeInTheDocument()
})
