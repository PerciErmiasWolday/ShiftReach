/** What only the online demo does. The backend it runs is tested in demo/test. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('../mode', () => ({ DEMO: true }))
const asked: { id: number; path: string }[] = []
let worker: { onmessage?: (event: { data: unknown }) => void; onerror?: () => void } = {}
vi.mock('../demo/engine.worker?worker', () => ({
  default: class {
    constructor() {
      worker = this as typeof worker
    }
    postMessage(question: { id: number; path: string }) {
      asked.push(question)
    }
  },
}))
// The same swap as in vite.demo.config.ts.
vi.mock('../transport', () => import('../demo/transport'))

const load = async () => ({
  ...(await import('../App')),
  ...(await import('../demo/sample')),
  ...(await import('../demo/transport')),
  store: await import('../planner/store'),
})
const network = vi.fn()

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  asked.length = 0
  window.scrollTo = vi.fn()
  vi.stubGlobal('fetch', network)
  network.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  expect(network).not.toHaveBeenCalled()
})

async function open(path: string) {
  const parts = await load()
  parts.seedDemo()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <parts.App />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return parts
}

test('questions go to the worker, never to a server', async () => {
  const { send } = await load()
  const reply = send('/data/status')
  expect(asked).toMatchObject([{ path: '/api/v1/data/status' }])
  worker.onmessage?.({ data: { id: asked[0]?.id, status: 404, body: '{"code":"X"}' } })
  const response = await reply
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ code: 'X' })
})

test('if Python cannot start, waiting and later questions are refused with a reason', async () => {
  const { send } = await load()
  const early = send('/data/status')
  worker.onmessage?.({ data: 'failed' })
  for (const reply of [await early, await send('/example')]) {
    expect(reply.status).toBe(503)
    expect(((await reply.json()) as { message: string }).message).toMatch(/could not start/)
  }
})

test('the first page has the train and leads to the sample week', async () => {
  await open('/')
  expect(screen.getByRole('heading', { name: /All your jobs/ })).toBeVisible()
  expect(screen.getByText(/Made-up week and transit/)).toBeVisible()
  expect(screen.getByText(/Getting the planner ready/)).toBeVisible()
  act(() => worker.onmessage?.({ data: 'ready' }))
  expect(screen.queryByText(/Getting the planner ready/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Look around a sample week' }))
  expect(screen.queryByRole('heading', { name: /All your jobs/ })).toBeNull()
})

test('a page opened directly already has the sample, on made-up stops only', async () => {
  const { store } = await open('/jobs')
  expect(screen.getAllByText('Internship').length).toBeGreaterThan(0)
  const { plan, is_sample } = store.current()
  expect(is_sample).toBe(true)
  expect(plan.locations.every((l) => l.place_id && !/^station:4\d{4}$/.test(l.place_id))).toBe(true)
})

test('clear, start over and undo', async () => {
  const { store } = await open('/help')
  await userEvent.click(screen.getByRole('button', { name: 'Clear it' }))
  expect(store.current().plan.employers).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'Show the sample week' }))
  expect(store.current().plan.employers).toHaveLength(4)
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(store.current().plan.employers).toHaveLength(0)
})

test('what the demo cannot do is said', async () => {
  await open('/import')
  expect(screen.getByText(/Outlook cannot be connected in the demo/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Connect/ })).toBeNull()
})

test('offers are always ahead, and an untouched sample moves along with the weeks', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime('2027-03-06T18:00:00Z') // a Saturday
  const { seedDemo, demoWeek, store } = await load()
  seedDemo()
  const next = () =>
    store.current().plan.commitments.filter((c) => !c.repeat && c.date > '2027-03-06')
  expect(next()).toHaveLength(2)
  expect(demoWeek()).toBe('2027-03-13')

  vi.setSystemTime('2027-04-05T18:00:00Z')
  expect(demoWeek()).toBe('2027-04-05')
  seedDemo()
  expect(store.current().plan.commitments[0]?.date).toBe('2027-04-05')

  // Once something is changed it belongs to the visitor.
  store.update((p) => ({ ...p, goals: [] }))
  vi.setSystemTime('2027-05-03T18:00:00Z')
  seedDemo()
  expect(store.current().plan.commitments[0]?.date).toBe('2027-04-05')
})
