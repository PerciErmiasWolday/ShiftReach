import type {
  Analysis,
  Comparison,
  ImportPreview,
  Outlook,
  Plan,
  Priority,
  Recommendation,
} from './planner/types'
import { send } from './transport'

/** Types mirror the Pydantic models in backend/app/main.py. */

export interface RouteBadge {
  label: string
  name: string
  mode: 'bus' | 'train'
  color: string
  text_color: string
}

export interface Place {
  place_id: string
  name: string
  is_station: boolean
  routes: RouteBadge[]
  /** 'partly': only some platforms. 'unknown': the agency does not say. */
  step_free: 'yes' | 'partly' | 'no' | 'unknown'
}

export interface Feed {
  agency_name: string
  is_synthetic: boolean
  timezone: string
  retrieved_at: string
  valid_from: string
  valid_until: string
  is_current: boolean
}

export interface RideHomeRequest {
  work_place_id: string
  home_place_id: string
  work_date: string
  shift_end: string
  ends_next_day: boolean
  closing_minutes: number
  walk_to_stop_minutes: number
  walk_home_minutes: number
  boarding_buffer_minutes: number
  max_wait_minutes: number
  max_commute_minutes: number
  max_transfers: number
  step_free: boolean
}

/** One ride, or a walk between stops when `route` is null. */
export interface Leg {
  departure: string
  arrival: string
  from_stop: string
  to_stop: string
  headsign: string
  route: RouteBadge | null
}

export interface Ride {
  departure: string
  arrival: string
  home_at: string
  from_stop: string
  to_stop: string
  headsign: string
  route: RouteBadge
  legs: Leg[]
}

/** What happens when leaving this many minutes late. `ride` indexes into `rides`. */
export interface Scenario {
  delay_minutes: number
  leaves_work: string
  reaches_stop: string
  option_count: number
  ride: number | null
  wait_minutes: number | null
  total_minutes: number | null
}

export interface Problem {
  code: 'NO_LATER_SERVICE' | 'MAXIMUM_WAIT_EXCEEDED' | 'MAXIMUM_COMMUTE_EXCEEDED'
  delay_minutes: number
  reaches_stop: string
  missed_departure: string | null
  next_departure: string | null
  next_wait_minutes: number | null
}

export interface RideHome {
  status:
    | 'FEASIBLE'
    | 'LIMITED_OPTIONS'
    | 'NO_RETURN_OPTION'
    | 'UNSUPPORTED_ROUTING'
    | 'OUTSIDE_DATA_COVERAGE'
  origin: Place
  destination: Place
  shift_end: string
  rides: Ride[]
  scenarios: Scenario[]
  max_delay_minutes: number | null
  checked_delay_minutes: number
  reached_horizon: boolean
  last_ride: number | null
  rides_before_gap: number
  resumes_at_delay: number | null
  problem: Problem | null
  notes: string[]
  feed: Feed
}

const MOST_WAIT = 45_000 // longer than the server ever takes

/** A refusal from ShiftRun's server. `code` is stable; the message is for people. */
export class Refusal extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await send(path, { signal: AbortSignal.timeout(MOST_WAIT), ...init })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError')
      throw new Error('ShiftRun took too long to answer. Try again in a minute.')
    throw new Error('ShiftRun cannot be reached right now. Check your connection and try again.')
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const { code, message } = (body ?? {}) as { code?: string; message?: string }
    throw new Refusal(
      code ?? 'NO_ANSWER',
      message ?? 'ShiftRun’s server is not responding, so nothing was checked.',
    )
  }
  return body as T
}

export const getFeed = () => request<Feed>('/data/status')
export const getExample = () => request<RideHomeRequest>('/example')
export const searchStops = (q: string, signal?: AbortSignal) =>
  request<Place[]>(`/stops/search?q=${encodeURIComponent(q)}`, { signal })
export const checkRideHome = (body: RideHomeRequest) =>
  request<RideHome>('/shifts/ride-home', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
/** The plan is analysed and forgotten: the server keeps no copy. */
export const analyzeSchedule = (plan: Plan, start: string, days: number) =>
  request<Analysis>('/schedule/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan, start, days }),
  })

export interface JourneyOption {
  departure: string
  arrival: string
  transfers: number
  legs: Leg[]
}
export interface JourneyQuestion {
  from_place_id: string
  to_place_id: string
  date: string
  time: string
  arrive_by: boolean
  max_transfers: number
  step_free: boolean
}
export const searchJourneys = (question: JourneyQuestion) =>
  request<{ origin: Place; destination: Place; journeys: JourneyOption[] }>('/journeys/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(question),
  })

export interface ImportQuestion {
  plan: Plan
  first: string
  last: string
  ics?: string
  file_name?: string
  google?: unknown[]
  google_calendar_id?: string
  outlook?: unknown[]
  outlook_calendar_id?: string
}
export const previewImport = (question: ImportQuestion) =>
  request<ImportPreview>('/calendar/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(question),
  })

const post = <T>(path: string, body: unknown) =>
  request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
export const getOutlook = (plan: Plan, today: string, week_starts: string) =>
  post<Outlook>('/earnings/outlook', { plan, today, week_starts })
export interface OptimizeQuestion {
  plan: Plan
  start: string
  priority: Priority
  target: string | null
  employer_id: string | null
  today: string
}
export const chooseShifts = (question: OptimizeQuestion) =>
  post<Recommendation>('/schedule/optimize', question)
export const compareWeeks = (before: Plan, after: Plan, start: string) =>
  post<Comparison>('/schedule/compare', { before, after, start })
