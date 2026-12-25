/** Types mirror app/planner/models.py (what we send) and app/planner/api.py (what comes back). */

import type { Leg } from '../api'

export type Kind = 'shift' | 'class' | 'exam' | 'appointment' | 'study' | 'personal'
export type Status = 'confirmed' | 'optional' | 'requested'

/** Amounts of money stay strings from the input box to the server and back: no float rounding. */
export interface PayRate {
  hourly: string
  effective_from: string | null
}
export interface Role {
  id: string
  name: string
  rates: PayRate[]
  break_minutes: number
  preparation_minutes: number
  closing_minutes: number
}
export interface Employer {
  id: string
  name: string
  color: string
  location_id: string | null
  roles: Role[]
  pay_period?: PayPeriod | null
}
export interface PayPeriod {
  every: 'week' | 'two_weeks' | 'half_month' | 'month'
  starts: string
}
export interface Location {
  id: string
  name: string
  /** The transit stop used for this place. The name is kept so it can be shown offline. */
  place_id: string | null
  stop_name: string | null
  walk_minutes: number
}
export type Way = 'walk' | 'bike' | 'car' | 'shared_ride'
export interface TravelTime {
  from_id: string
  to_id: string
  minutes: number
  /** How you go. Empty when you have not said. */
  way?: Way | null
  /** Money for one trip, such as a shared ride. Empty means free. */
  cost?: string | null
}
export interface Commitment {
  id: string
  kind: Kind
  title: string
  date: string
  start: string
  end: string
  location_id: string | null
  online: boolean
  protected: boolean
  employer_id: string | null
  role_id: string | null
  status: Status
  hourly_override: string | null
  break_minutes: number | null
  preparation_minutes: number | null
  closing_minutes: number | null
  repeat: { weekdays: number[]; until: string | null } | null
  skip_dates: string[]
  notes: string
  /** Imported commitments remember what the calendar said, apart from the user's own edits. */
  source?: CalendarSource | null
}
export interface CalendarSource {
  calendar_id: string
  uid: string
  instance: string
  title: string
  location: string
  date: string
  start: string
  end: string
}
/** What events with a certain title are. The first rule that fits is used. */
export interface Rule {
  match: 'is' | 'contains' | 'all'
  text: string
  skip: boolean
  kind: Kind
  employer_id: string | null
  role_id: string | null
  location_id: string | null
  online: boolean
  protected: boolean
  status: Status
}
export interface Calendar {
  id: string
  name: string
  rules: Rule[]
  declined: string[]
  imported_at: string | null
  /** For calendars that are checked again and again. Left out: 'review'. */
  updates?: 'review' | 'auto'
  /** Who reads it. Left out: 'browser'. */
  where?: 'browser' | 'server'
}
export interface Change {
  key: string
  state:
    | 'new'
    | 'duplicate'
    | 'needs_answer'
    | 'changed'
    | 'both_changed'
    | 'unchanged'
    | 'removed'
    | 'missing'
    | 'declined'
    | 'unsupported'
  title: string
  location: string
  date: string
  start: string | null
  end: string | null
  existing_id: string | null
  commitment: Commitment | null
  keep: Commitment | null
  notes: string[]
}
export interface ImportPreview {
  calendar_id: string
  calendar_name: string
  source: 'file' | 'google' | 'outlook'
  changes: Change[]
  unreadable: number
  read_at: string
}
/** One thing a calendar changed, or tried to. `before` and `after` are whole, so it can be taken
 * back later with its pay and notes. */
export interface HistoryEntry {
  id: string
  /** Shared by everything saved together. */
  at: string
  calendar_id: string
  calendar: string
  title: string
  what: 'added' | 'changed' | 'removed' | 'kept'
  by: 'auto' | 'you'
  before: Commitment | null
  after: Commitment | null
  undone?: boolean
}
export interface Plan {
  settings: {
    timezone: string
    currency: string
    home_location_id: string | null
    buffer_minutes: number
    max_transfers: number
    step_free: boolean
    fare: string | null
    max_week_minutes: number | null
    min_rest_minutes: number | null
  }
  employers: Employer[]
  locations: Location[]
  travel_times: TravelTime[]
  commitments: Commitment[]
  calendars: Calendar[]
  records: WorkRecord[]
  paychecks: Paycheck[]
  goals: Goal[]
}
/** What really happened on one shift. The plan and the rate are copied, so history stays put. */
export interface WorkRecord {
  id: string
  commitment_id: string
  employer_id: string
  date: string
  planned_minutes: number
  planned_break: number
  hourly: string | null
  worked: boolean
  start: string
  end: string
  break_minutes: number
  extra_minutes: number
}
export interface Paycheck {
  id: string
  employer_id: string
  first: string
  last: string
  minutes: number | null
  gross: string | null
}
export interface Goal {
  id: string
  period: 'week' | 'month' | 'pay_period'
  amount: string
  employer_id: string | null
  after_travel: boolean
}

export interface Item {
  key: string
  commitment_id: string
  title: string
  date: string
  start: string
  end: string
  firm: boolean
  parts: { date: string; start_minute: number; end_minute: number }[]
  paid_minutes: number
  hourly: string | null
  gross: string | null
}
export interface Journey {
  from_key: string | null
  to_key: string | null
  from_location: string
  to_location: string
  minutes: number | null
  source: string | null
  leave_by: string | null
  arrive: string | null
  legs: Leg[]
}
export interface Conflict {
  id: string
  type:
    | 'OVERLAP'
    | 'PROTECTED_OVERLAP'
    | 'INSUFFICIENT_TRAVEL_TIME'
    | 'LIMITED_BUFFER'
    | 'UNKNOWN_TRAVEL'
    | 'NO_TRANSPORTATION'
    | 'SHORT_REST'
    | 'VEHICLE_ELSEWHERE'
  severity: 'blocking' | 'warning' | 'unknown'
  /** Two commitments, or one when the problem is getting to or from home. */
  keys: string[]
  summary: string
  available_minutes: number
  required_minutes: number | null
  deficit_minutes: number
  closing_minutes: number
  travel_minutes: number | null
  preparation_minutes: number
  from_location: string | null
  to_location: string | null
  leave_by: string | null
  free_from: string | null
  source: 'your_estimate' | 'same_place' | 'schedule' | null
  suggestions: string[]
}
export interface Tally {
  minutes: number
  gross: string
}
export interface Analysis {
  start: string
  dates: string[]
  items: Item[]
  journeys: Journey[]
  conflicts: Conflict[]
  earnings: Earnings
}
export interface Earnings {
  confirmed: Tally
  optional: Tally
  clashing: Tally
  optional_that_do_not_fit: number
  /** Clash only with each other, so one of them may still fit. */
  optional_rivals: number
  shifts_without_rate: number
  confirmed_shifts: number
  by_day: Tally[]
  by_employer: { employer_id: string; confirmed: Tally; optional: Tally; by_day: Tally[] }[]
  by_role: { employer_id: string; role_id: string; minutes: number; gross: string }[]
  travel: {
    trips: number
    minutes: number
    cost: string
    unknown_trips: number
    unpriced_trips: number
  }
  after_travel: string
  hourly_after_travel: string | null
  minutes_over_limit: number
}
export interface Outlook {
  pay_periods: { employer_id: string; first: string; last: string; pay: Tally }[]
  goals: {
    id: string
    first: string
    last: string
    target: string
    projected: string
    clashing: string
    remaining: string
    optional: string
    more_work: { employer_id: string; role_id: string; hourly: string; minutes: number }[]
  }[]
  paychecks: {
    id: string
    planned: Tally
    expected: Tally
    recorded_shifts: number
    unrecorded_shifts: number
    minutes_difference: number | null
    gross_difference: string | null
    notes: string[]
  }[]
}
export type Priority = 'pay' | 'after_travel' | 'hourly' | 'goal' | 'employer'
export interface Recommendation {
  now: Earnings
  offers: {
    key: string
    commitment_id: string
    date: string
    title: string
    gross: string
    minutes: number
  }[]
  options: {
    priorities: Priority[]
    take: string[]
    earnings: Earnings
    conflicts: Conflict[]
    added_gross: string
    added_minutes: number
    added_travel_minutes: number
    added_travel_cost: string
  }[]
  left_out: { key: string; reason: string }[]
  best_single: string | null
  target_reached: boolean | null
  exact: boolean
}
export interface Comparison {
  before: Earnings
  after: Earnings
  difference: {
    gross: string
    minutes: number
    travel_minutes: number
    travel_cost: string
    after_travel: string
    hourly_after_travel: string | null
  }
  new_conflicts: Conflict[]
  resolved_conflicts: Conflict[]
}
