/** Pure changes to a plan. Each returns a new plan and leaves the old one alone, for undo. */
import type { Commitment, Employer, Plan } from './types'

const upsert = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item]

export const saveCommitment = (plan: Plan, c: Commitment): Plan => ({
  ...plan,
  commitments: upsert(plan.commitments, c),
})

export const deleteCommitment = (plan: Plan, id: string): Plan => ({
  ...plan,
  commitments: plan.commitments.filter((c) => c.id !== id),
})

/** Leave out one date of a repeating commitment. */
export const skipDate = (plan: Plan, id: string, date: string): Plan => ({
  ...plan,
  commitments: plan.commitments.map((c) =>
    c.id === id ? { ...c, skip_dates: [...c.skip_dates, date] } : c,
  ),
})

/** Change one date only: skip it in the series and add a one-off in its place. */
export const saveOneDate = (plan: Plan, c: Commitment, date: string): Plan =>
  saveCommitment(skipDate(plan, c.id, date), {
    ...c,
    id: crypto.randomUUID(),
    date,
    repeat: null,
    skip_dates: [],
  })

export const saveEmployer = (plan: Plan, e: Employer): Plan => ({
  ...plan,
  employers: upsert(plan.employers, e),
})

/** Shifts cannot exist without their job, so they go with it. */
export const deleteEmployer = (plan: Plan, id: string): Plan => ({
  ...plan,
  employers: plan.employers.filter((e) => e.id !== id),
  commitments: plan.commitments.filter((c) => c.employer_id !== id),
})

export const deleteLocation = (plan: Plan, id: string): Plan => {
  const clear = (value: string | null) => (value === id ? null : value)
  return {
    settings: { ...plan.settings, home_location_id: clear(plan.settings.home_location_id) },
    locations: plan.locations.filter((l) => l.id !== id),
    travel_times: plan.travel_times.filter((t) => t.from_id !== id && t.to_id !== id),
    employers: plan.employers.map((e) => ({ ...e, location_id: clear(e.location_id) })),
    commitments: plan.commitments.map((c) => ({ ...c, location_id: clear(c.location_id) })),
  }
}

/** One estimate per pair of places, whichever way round. `null` removes it. */
export const setTravel = (plan: Plan, a: string, b: string, minutes: number | null): Plan => {
  const others = plan.travel_times.filter(
    (t) => !((t.from_id === a && t.to_id === b) || (t.from_id === b && t.to_id === a)),
  )
  return {
    ...plan,
    travel_times: minutes === null ? others : [...others, { from_id: a, to_id: b, minutes }],
  }
}

export const travelBetween = (plan: Plan, a: string, b: string) =>
  plan.travel_times.find(
    (t) => (t.from_id === a && t.to_id === b) || (t.from_id === b && t.to_id === a),
  )?.minutes
