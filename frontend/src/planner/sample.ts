import { addDays } from '../format'
import type { Commitment, Employer, Plan } from './types'

/** Made up, like the rest: people enter what they pay. */
const FARE = '2.50'
/** Used for the trips the CTA schedule would answer, when it is not loaded. Made up. */
const WITHOUT_CTA: [string, string, number][] = [
  ['home', 'campus', 35],
  ['home', 'library', 35],
  ['home', 'gym', 40],
  ['home', 'office', 30],
  ['home', 'shop', 35],
  ['office', 'gym', 25],
]

/**
 * A made-up week to explore. Four jobs, 32 confirmed hours, $672.50, and a few problems.
 * `cta`: whether the real CTA schedule is loaded, which knows the stations below.
 */
export function samplePlan(monday: string, cta = true): Plan {
  const job = (
    id: string, name: string, color: string, location_id: string,
    roles: [string, string, string][], closing = 0,
  ): Employer => ({
    id, name, color, location_id,
    roles: roles.map(([roleId, roleName, hourly]) => ({
      id: roleId, name: roleName, rates: [{ hourly, effective_from: null }],
      break_minutes: 0, preparation_minutes: 0, closing_minutes: closing,
    })),
  }) // prettier-ignore

  const item = (
    id: string, weekdays: number[], start: string, end: string, more: Partial<Commitment>,
  ): Commitment => ({
    id, kind: 'shift', title: '', date: addDays(monday, weekdays[0] ?? 0), start, end,
    location_id: null, online: false, protected: false, employer_id: null, role_id: null,
    status: 'confirmed', hourly_override: null, break_minutes: null, preparation_minutes: null,
    closing_minutes: null, repeat: { weekdays, until: null }, skip_dates: [], notes: '', ...more,
  }) // prettier-ignore

  const once = { repeat: null }
  return {
    settings: {
      timezone: 'America/Chicago',
      currency: 'USD',
      home_location_id: 'home',
      buffer_minutes: 10,
      max_transfers: 2,
      step_free: false,
      fare: FARE,
      max_week_minutes: null,
      min_rest_minutes: null,
    },
    locations: [
      // Real CTA stations, so trips without an estimate below come from the real schedule.
      ['home', 'Home', 'station:41020', 'Logan Square', 6],
      ['campus', 'Campus', 'station:40350', 'UIC-Halsted', 5],
      ['library', 'Library', 'station:40350', 'UIC-Halsted', 7],
      ['gym', 'Recreation Center', 'station:41030', 'Polk', 8],
      ['office', 'Downtown office', 'station:40380', 'Clark/Lake', 5],
      ['shop', 'Bookstore', 'station:41320', 'Belmont', 4],
    ].map(
      ([id, name, place_id, stop_name, walk_minutes]) =>
        ({
          id,
          name,
          place_id: cta ? place_id : null,
          stop_name: cta ? stop_name : null,
          walk_minutes,
        }) as Plan['locations'][0],
    ),
    travel_times: [
      ['campus', 'library', 10],
      ['library', 'gym', 25],
      ['campus', 'gym', 20],
      ['office', 'campus', 50],
    ]
      .map(([from_id, to_id, minutes]) => ({ from_id, to_id, minutes }) as Plan['travel_times'][0])
      .concat(
        cta
          ? []
          : WITHOUT_CTA.map(([from_id, to_id, minutes]) => ({
              from_id,
              to_id,
              minutes,
              cost: FARE,
            })),
      ),
    employers: [
      job('internship', 'Internship', 'coral', 'office', [['intern', 'Software Intern', '28.00']]),
      job('recreation', 'Recreation Center', 'yellow', 'gym', [
        ['assistant', 'Facility Assistant', '17.50'],
        ['events', 'Event Supervisor', '23.00'],
      ]),
      job('library', 'Library', 'blue', 'library', [['desk', 'Library Assistant', '16.50']]),
      job('bookstore', 'Bookstore', 'green', 'shop', [['clerk', 'Sales Clerk', '16.00']]),
    ],
    calendars: [],
    records: [],
    paychecks: [],
    goals: [{ id: 'goal', period: 'week', amount: '800', employer_id: null, after_travel: false }],
    commitments: [
      item('algorithms', [0, 2, 4], '09:00', '09:50', {
        kind: 'class', title: 'Algorithms', location_id: 'campus', protected: true,
      }),
      item('linear', [0, 2, 4], '11:00', '11:50', {
        kind: 'class', title: 'Linear Algebra', location_id: 'campus', protected: true,
      }),
      item('seminar', [3], '15:45', '17:15', {
        kind: 'class', title: 'Seminar', location_id: 'campus', protected: true,
      }),
      item('s-intern', [1, 3], '09:00', '15:00', {
        employer_id: 'internship', role_id: 'intern', location_id: 'office',
      }),
      item('s-rec', [0, 2], '16:00', '20:30', {
        employer_id: 'recreation', role_id: 'assistant', location_id: 'gym',
      }),
      item('s-library', [0, 4], '12:30', '15:30', {
        employer_id: 'library', role_id: 'desk', location_id: 'library',
      }),
      item('s-shop', [5], '10:00', '15:00', {
        employer_id: 'bookstore', role_id: 'clerk', location_id: 'shop',
      }),
      item('o-event', [4], '17:00', '21:00', {
        employer_id: 'recreation', role_id: 'events', location_id: 'gym', status: 'optional', ...once,
      }),
      item('o-intern', [2], '10:00', '14:00', {
        employer_id: 'internship', role_id: 'intern', location_id: 'office', status: 'optional',
        ...once,
      }),
    ],
  } // prettier-ignore
}
