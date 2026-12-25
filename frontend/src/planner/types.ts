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
}
export interface Location {
  id: string
  name: string
  /** The transit stop used for this place. The name is kept so it can be shown offline. */
  place_id: string | null
  stop_name: string | null
  walk_minutes: number
}
export interface TravelTime {
  from_id: string
  to_id: string
  minutes: number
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
}
export interface Plan {
  settings: {
    timezone: string
    currency: string
    home_location_id: string | null
    buffer_minutes: number
    max_transfers: number
  }
  employers: Employer[]
  locations: Location[]
  travel_times: TravelTime[]
  commitments: Commitment[]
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
  earnings: {
    confirmed: Tally
    optional: Tally
    clashing: Tally
    optional_that_do_not_fit: number
    shifts_without_rate: number
    confirmed_shifts: number
    by_day: Tally[]
    by_employer: { employer_id: string; confirmed: Tally; optional: Tally; by_day: Tally[] }[]
  }
}
