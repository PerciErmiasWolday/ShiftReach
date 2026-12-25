/** Pure changes to a plan. Each returns a new plan and leaves the old one alone, for undo. */
import { newId } from '../id'
import type {
  Goal,
  Paycheck,
  WorkRecord,
  Calendar,
  Change,
  Commitment,
  Employer,
  ImportPreview,
  Plan,
  TravelTime,
  Rule,
} from './types'

const upsert = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item]

export const saveCommitment = (plan: Plan, c: Commitment): Plan => ({
  ...plan,
  commitments: upsert(plan.commitments, c),
})

/** An imported one is also marked as declined, or the next import would bring it back. */
export const deleteCommitment = (plan: Plan, id: string): Plan => {
  const source = plan.commitments.find((c) => c.id === id)?.source
  return {
    ...plan,
    commitments: plan.commitments.filter((c) => c.id !== id),
    calendars: plan.calendars.map((calendar) =>
      calendar.id === source?.calendar_id
        ? { ...calendar, declined: [...calendar.declined, `${source.uid}|${source.instance}`] }
        : calendar,
    ),
  }
}

/** Leave out one date of a repeating commitment. */
export const skipDate = (plan: Plan, id: string, date: string): Plan => ({
  ...plan,
  commitments: plan.commitments.map((c) =>
    c.id === id ? { ...c, skip_dates: [...c.skip_dates, date] } : c,
  ),
})

/** Change one date only: skip it in the series and add a one-off in its place. */
export const saveOneDate = (plan: Plan, c: Commitment, date: string, id: string = newId()): Plan =>
  saveCommitment(skipDate(plan, c.id, date), {
    ...c,
    id,
    date,
    repeat: null,
    skip_dates: [],
    source: null,
  })

export const saveEmployer = (plan: Plan, e: Employer): Plan => ({
  ...plan,
  employers: upsert(plan.employers, e),
})

const mapRules = (plan: Plan, change: (rules: Rule[]) => Rule[]): Calendar[] =>
  plan.calendars.map((calendar) => ({ ...calendar, rules: change(calendar.rules) }))

/** Shifts cannot exist without their job, so they go with it. */
export const deleteEmployer = (plan: Plan, id: string): Plan => ({
  ...plan,
  employers: plan.employers.filter((e) => e.id !== id),
  commitments: plan.commitments.filter((c) => c.employer_id !== id),
  calendars: mapRules(plan, (rules) => rules.filter((r) => r.employer_id !== id)),
  records: plan.records.filter((r) => r.employer_id !== id),
  paychecks: plan.paychecks.filter((p) => p.employer_id !== id),
  goals: plan.goals.filter((g) => g.employer_id !== id),
})

export const deleteLocation = (plan: Plan, id: string): Plan => {
  const clear = (value: string | null) => (value === id ? null : value)
  return {
    ...plan,
    settings: { ...plan.settings, home_location_id: clear(plan.settings.home_location_id) },
    locations: plan.locations.filter((l) => l.id !== id),
    travel_times: plan.travel_times.filter((t) => t.from_id !== id && t.to_id !== id),
    employers: plan.employers.map((e) => ({ ...e, location_id: clear(e.location_id) })),
    commitments: plan.commitments.map((c) => ({ ...c, location_id: clear(c.location_id) })),
    calendars: mapRules(plan, (rules) =>
      rules.map((r) => ({ ...r, location_id: clear(r.location_id) })),
    ),
  }
}

/** One estimate per pair of places, whichever way round. `null` removes it. */
export const setTravel = (
  plan: Plan,
  a: string,
  b: string,
  minutes: number | null,
  details: Pick<TravelTime, 'cost' | 'way'> = {},
): Plan => {
  const old = tripBetween(plan, a, b)
  const { cost, way } = { cost: old?.cost, way: old?.way, ...details }
  return {
    ...plan,
    travel_times: [
      ...plan.travel_times.filter((t) => t !== old),
      ...(minutes === null
        ? []
        : [{ from_id: a, to_id: b, minutes, ...(cost && { cost }), ...(way && { way }) }]),
    ],
  }
}

export const tripBetween = (plan: Plan, a: string, b: string) =>
  plan.travel_times.find(
    (t) => (t.from_id === a && t.to_id === b) || (t.from_id === b && t.to_id === a),
  )
export const travelBetween = (plan: Plan, a: string, b: string) => tripBetween(plan, a, b)?.minutes

/** What happens to a change unless the user says otherwise. Anything doubtful needs a tick. */
export const acceptedByDefault = (state: Change['state']) =>
  state === 'new' || state === 'changed' || state === 'both_changed' || state === 'removed'

/**
 * Save what the user accepted from an import. The server worked out every new commitment, so this
 * only puts them in place. `accepted` holds the keys of the changes that are ticked.
 */
export function applyImport(plan: Plan, preview: ImportPreview, accepted: Set<string>): Plan {
  const calendar = calendarFor(plan, preview)
  const commitments = new Map(plan.commitments.map((c) => [c.id, c]))
  const declined = new Set(calendar.declined)
  for (const { key, state, commitment, keep, existing_id } of preview.changes) {
    const yes = accepted.has(key)
    if (state === 'removed' || state === 'missing') {
      if (yes && existing_id) commitments.delete(existing_id)
    } else if (yes && commitment) {
      commitments.set(commitment.id, commitment)
      declined.delete(key)
    } else if (keep) commitments.set(keep.id, keep)
    else if (state === 'new' || state === 'duplicate') declined.add(key)
  }
  return {
    ...plan,
    commitments: [...commitments.values()],
    calendars: upsert(plan.calendars, {
      ...calendar,
      declined: [...declined],
      imported_at: preview.read_at,
    }),
  }
}

const calendarFor = (plan: Plan, preview: ImportPreview): Calendar =>
  plan.calendars.find((c) => c.id === preview.calendar_id) ?? {
    id: preview.calendar_id,
    name: preview.calendar_name,
    rules: [],
    declined: [],
    imported_at: null,
  }

export const setRules = (plan: Plan, preview: ImportPreview, rules: Rule[]): Plan => ({
  ...plan,
  calendars: upsert(plan.calendars, { ...calendarFor(plan, preview), rules }),
})

/** Stop following a calendar. Its shifts either become the user's own, or go too. */
export const disconnect = (plan: Plan, id: string, keepShifts: boolean): Plan => ({
  ...plan,
  calendars: plan.calendars.filter((c) => c.id !== id),
  commitments: plan.commitments.flatMap((c) =>
    c.source?.calendar_id !== id ? [c] : keepShifts ? [{ ...c, source: null }] : [],
  ),
})

/** Change one date, whether or not it is part of a series. The id is predictable on purpose. */
export function changeDate(
  plan: Plan,
  id: string,
  date: string,
  change: Partial<Commitment>,
): Plan {
  const c = plan.commitments.find((x) => x.id === id)
  if (!c) return plan
  return c.repeat
    ? saveOneDate(plan, { ...c, ...change }, date, `${id.slice(0, 50)}~${date}`)
    : saveCommitment(plan, { ...c, ...change })
}
export const dropDate = (plan: Plan, id: string, date: string): Plan =>
  plan.commitments.find((c) => c.id === id)?.repeat
    ? skipDate(plan, id, date)
    : deleteCommitment(plan, id)

export const saveRecord = (plan: Plan, r: WorkRecord): Plan => ({
  ...plan,
  records: upsert(plan.records, r),
})
export const savePaycheck = (plan: Plan, p: Paycheck): Plan => ({
  ...plan,
  paychecks: upsert(plan.paychecks, p),
})
export const saveGoal = (plan: Plan, g: Goal): Plan => ({ ...plan, goals: upsert(plan.goals, g) })
export const remove = (plan: Plan, list: 'records' | 'paychecks' | 'goals', id: string): Plan => ({
  ...plan,
  [list]: plan[list].filter((x) => x.id !== id),
})
