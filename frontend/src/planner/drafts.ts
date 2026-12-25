/** Blank entries for the editors to start from. */
import { JOB_COLORS } from './display'
import type { Commitment, Employer, Plan, Role } from './types'

export interface Editing {
  commitment: Commitment
  /** The date that was clicked, when this already exists. */
  occurrence: string | null
}

/** A blank shift at the user's first job, or a class when there are no jobs yet. */
export function newCommitment(plan: Plan, date: string, start = '09:00'): Editing {
  const job = plan.employers[0]
  const endHour = Math.min(Number(start.slice(0, 2)) + 4, 23)
  return {
    occurrence: null,
    commitment: {
      id: crypto.randomUUID(),
      kind: job ? 'shift' : 'class',
      title: '',
      date,
      start,
      end: `${String(endHour).padStart(2, '0')}:00`,
      location_id: job?.location_id ?? null,
      online: false,
      protected: !job,
      employer_id: job?.id ?? null,
      role_id: job?.roles[0]?.id ?? null,
      status: 'confirmed',
      hourly_override: null,
      break_minutes: null,
      preparation_minutes: null,
      closing_minutes: null,
      repeat: null,
      skip_dates: [],
      notes: '',
    },
  }
}

export const newRole = (): Role => ({
  id: crypto.randomUUID(),
  name: '',
  rates: [{ hourly: '', effective_from: null }],
  break_minutes: 0,
  preparation_minutes: 0,
  closing_minutes: 0,
})

/** Starts with a colour no other job is using. */
export function newJob(plan: Plan): Employer {
  const names = Object.keys(JOB_COLORS)
  const unused = names.find((n) => !plan.employers.some((e) => e.color === n))
  return {
    id: crypto.randomUUID(),
    name: '',
    color: unused ?? 'steel',
    location_id: null,
    roles: [newRole()],
  }
}

/** The rate that applies on a date: the latest one that has started. */
export const rateOn = (role: Role, date: string) =>
  role.rates
    .filter((r) => (r.effective_from ?? '') <= date)
    .sort((a, b) => (a.effective_from ?? '').localeCompare(b.effective_from ?? ''))
    .at(-1)
