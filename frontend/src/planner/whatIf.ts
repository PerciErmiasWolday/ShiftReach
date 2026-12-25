/** Changes to try out. They are applied to a copy of the plan and never saved. */
import { changeDate, dropDate, setTravel } from './edit'
import type { Plan } from './types'

export type WhatIf =
  | { type: 'accept' | 'drop'; id: string; date: string }
  | { type: 'late'; id: string; date: string; minutes: number }
  | { type: 'move'; id: string; date: string; location_id: string }
  | { type: 'wage'; employer_id: string; role_id: string; hourly: string }
  | { type: 'trip'; from: string; to: string; minutes: number; cost: string | null }

/** Clock arithmetic, past midnight if need be. */
export function addMinutes(time: string, minutes: number) {
  const [h = 0, m = 0] = time.split(':').map(Number)
  const total = (h * 60 + m + minutes) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function applyWhatIf(plan: Plan, change: WhatIf): Plan {
  switch (change.type) {
    case 'accept':
      return changeDate(plan, change.id, change.date, { status: 'confirmed' })
    case 'drop':
      return dropDate(plan, change.id, change.date)
    case 'move':
      return changeDate(plan, change.id, change.date, {
        location_id: change.location_id,
        online: false,
      })
    case 'late': {
      const c = plan.commitments.find((x) => x.id === change.id)
      return c
        ? changeDate(plan, c.id, change.date, { end: addMinutes(c.end, change.minutes) })
        : plan
    }
    case 'wage':
      return {
        ...plan,
        employers: plan.employers.map((e) =>
          e.id === change.employer_id
            ? {
                ...e,
                roles: e.roles.map((r) =>
                  r.id === change.role_id
                    ? { ...r, rates: [{ hourly: change.hourly, effective_from: null }] }
                    : r,
                ),
              }
            : e,
        ),
      }
    case 'trip':
      return setTravel(plan, change.from, change.to, change.minutes, {
        cost: change.cost,
        way: null,
      })
  }
}
