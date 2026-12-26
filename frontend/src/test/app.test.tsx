import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Feed, Place, RideHome, RideHomeRequest, Scenario } from '../api'
import { App } from '../App'

const place = (id: string, name: string): Place => ({
  place_id: id,
  name,
  is_station: true,
  step_free: 'yes',
  routes: [
    { label: 'Demo Line', name: 'Demo Line', mode: 'train', color: '#2e5b47', text_color: '#fff' },
  ],
})
const WORK = place('w', 'Riverside Works')
const HOME = place('h', 'Maple Terrace')
const feed: Feed = {
  agency_name: 'Synthetic Demo Transit',
  is_synthetic: true,
  timezone: 'America/Chicago',
  retrieved_at: '2027-01-01T00:00:00Z',
  valid_from: '2026-12-01',
  valid_until: '2027-12-31',
  is_current: true,
}
const start = Date.parse('2027-01-05T05:10:00Z') // 11:10 PM Monday in Chicago
const plus = (minutes: number) => new Date(start + minutes * 60_000).toISOString()

/** One train, 11:40 PM. Reaching the stop takes 5 min, so 25 min late is the limit. */
const scenarios: Scenario[] = Array.from({ length: 241 }, (_, delay) => {
  const ok = delay <= 25
  return {
    delay_minutes: delay,
    leaves_work: plus(delay),
    reaches_stop: plus(delay + 5),
    option_count: ok ? 1 : 0,
    ride: ok ? 0 : null,
    wait_minutes: ok ? 25 - delay : null,
    total_minutes: ok ? 75 - delay : null,
  }
})
const answer: RideHome = {
  status: 'LIMITED_OPTIONS',
  origin: WORK,
  destination: HOME,
  shift_end: plus(-10),
  rides: [
    {
      departure: plus(30),
      arrival: plus(70),
      home_at: plus(75),
      from_stop: 'Riverside Works',
      to_stop: 'Maple Terrace',
      headsign: 'Demo',
      route: WORK.routes[0] ?? { label: '', name: '', mode: 'train', color: '', text_color: '' },
      legs: [
        {
          departure: plus(30),
          arrival: plus(70),
          from_stop: 'Riverside Works',
          to_stop: 'Maple Terrace',
          headsign: 'Demo',
          route: WORK.routes[0] ?? null,
        },
      ],
    },
  ],
  scenarios,
  max_delay_minutes: 25,
  checked_delay_minutes: 240,
  reached_horizon: false,
  last_ride: 0,
  rides_before_gap: 1,
  resumes_at_delay: null,
  problem: {
    code: 'MAXIMUM_WAIT_EXCEEDED',
    delay_minutes: 26,
    reaches_stop: plus(31),
    missed_departure: plus(30),
    next_departure: plus(350),
    next_wait_minutes: 319,
  },
  notes: [],
  feed,
}
const request: RideHomeRequest = {
  work_place_id: 'w',
  home_place_id: 'h',
  work_date: '2027-01-04',
  shift_end: '23:00:00',
  ends_next_day: false,
  closing_minutes: 10,
  walk_to_stop_minutes: 5,
  walk_home_minutes: 5,
  boarding_buffer_minutes: 2,
  max_wait_minutes: 45,
  max_commute_minutes: 90,
  max_transfers: 0,
  step_free: false,
}

let sent: { url: string; body?: unknown }[]
let reply: { status: number; body: unknown }

beforeEach(() => {
  sent = []
  reply = { status: 200, body: answer }
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }))
    if (url.includes('/data/status')) return json(feed)
    if (url.includes('/example')) return json(request)
    if (url.includes('q=river')) return json([WORK])
    if (url.includes('q=maple')) return json([HOME])
    return json(reply.body, reply.status)
  })
})

const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={['/commute']}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  )

async function openExample() {
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Try an example shift' }))
}

test('finds stops and submits using only the keyboard', async () => {
  const user = userEvent.setup()
  show()
  await user.click(screen.getByRole('combobox', { name: 'Stop near work' }))
  await user.keyboard('river')
  await screen.findByRole('option', { name: /Riverside Works/ })
  await user.keyboard('{Enter}')
  await user.tab()
  await user.keyboard('maple')
  await screen.findByRole('option', { name: /Maple Terrace/ })
  await user.keyboard('{Enter}')
  fireEvent.change(screen.getByLabelText('Shift ends'), { target: { value: '01:00' } })
  expect(screen.getByRole('checkbox', { name: /runs past midnight/ })).toBeChecked()
  await user.click(screen.getByRole('button', { name: /Check my ride home/ }))

  await screen.findByRole('heading', { level: 1, name: /tight/ })
  expect(sent.find((s) => s.url.endsWith('/ride-home'))?.body).toMatchObject({
    work_place_id: 'w',
    home_place_id: 'h',
    shift_end: '01:00',
    ends_next_day: true,
  })
})

test('asks for a stop instead of submitting without one', async () => {
  show()
  await userEvent.click(screen.getByRole('button', { name: /Check my ride home/ }))
  expect(screen.getAllByText('Pick a stop from the list.')).toHaveLength(2)
  expect(sent.some((s) => s.url.endsWith('/ride-home'))).toBe(false)
})

test('says how late you can leave and labels made-up data', async () => {
  await openExample()
  expect(await screen.findByText(/You can stay up to 25 min longer/)).toBeVisible()
  expect(screen.getByText('Last ride that fits').parentElement).toHaveTextContent('11:40 PM')
  expect(screen.getByText(/Demo: these stops and times are made up/)).toBeInTheDocument()
})

test('moving the slider past the cutoff shows no ride, without a new request', async () => {
  await openExample()
  const slider = await screen.findByRole('slider')
  const before = sent.length
  fireEvent.change(slider, { target: { value: '25' } })
  expect(screen.queryByText('No ride fits')).not.toBeInTheDocument()
  fireEvent.change(slider, { target: { value: '26' } })
  expect(screen.getByText('No ride fits')).toBeInTheDocument()
  expect(sent).toHaveLength(before)
})

test('an unchecked transfer is not reported as "no way home"', async () => {
  reply.body = { ...answer, status: 'UNSUPPORTED_ROUTING', scenarios: [], rides: [], problem: null }
  await openExample()
  await screen.findByRole('heading', { level: 1, name: /needs a transfer/ })
  expect(screen.getByText(/There may be a way home/)).toBeInTheDocument()
})

test('a schedule outage is shown as an outage', async () => {
  reply = { status: 503, body: { code: 'GTFS_FEED_UNAVAILABLE', message: 'No schedule loaded.' } }
  await openExample()
  expect(await screen.findByRole('alert')).toHaveTextContent('No schedule loaded.')
})
