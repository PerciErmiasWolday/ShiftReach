import { addDays, chicagoToday, weekStart } from '../format'
import { samplePlan } from '../planner/sample'
import { readNote, writeNote } from '../device'
import { current, replaceAll } from '../planner/store'
import type { Plan } from '../planner/types'

/** The sample's places on the demo's own network (demo/network.py), instead of real CTA stations. */
const STOPS: Record<string, [string, string]> = {
  home: ['station:H', 'Maple Terrace'],
  campus: ['station:COLL', 'College Green'],
  library: ['station:COLL', 'College Green'],
  gym: ['station:FIELD', 'Fieldhouse'],
  office: ['station:W', 'Riverside Works'],
  shop: ['station:BOOK', 'Bookbinder Row'],
}

const thisMonday = () => weekStart(chicagoToday(), 'monday')

export function demoPlan(monday = thisMonday()): Plan {
  const plan = samplePlan(monday)
  // Offers are for one day. Without next week's, there would be nothing to choose by the weekend.
  const offers = plan.commitments
    .filter((c) => !c.repeat)
    .map((c) => ({ ...c, id: `${c.id}-next`, date: addDays(c.date, 7) }))
  return {
    ...plan,
    commitments: [...plan.commitments, ...offers],
    locations: plan.locations.map((place) => {
      const [place_id, stop_name] = STOPS[place.id] ?? [null, null]
      return { ...place, place_id, stop_name }
    }),
  }
}

/** The first week to show: this one while its offers are still ahead (from Wednesday), else next. */
export function demoWeek() {
  const today = chicagoToday()
  return today < addDays(thisMonday(), 2) ? today : addDays(today, 7)
}

export const startOver = () =>
  replaceAll({ plan: demoPlan(), is_sample: true, history: [] }, 'Back to the sample week.')

const SEEN = 'demo'
const same = (a: Plan, b: Plan) => JSON.stringify(a) === JSON.stringify(b)
/** The sample is there from the first visit, on every page. Later visits keep what was changed. */
export function seedDemo() {
  const { plan, is_sample } = current()
  // Back in a later week with nothing changed: bring the offers up to date.
  const from = plan.commitments[0]?.date
  if (is_sample && from && from !== thisMonday() && same(plan, demoPlan(from)))
    return replaceAll({ plan: demoPlan() })
  if (readNote(SEEN) !== null || plan.employers.length || plan.commitments.length) return
  writeNote(SEEN, 'welcome')
  replaceAll({ plan: demoPlan(), is_sample: true })
}
/** Whether to show the front page before the sample week. */
export const isFirstLook = () => readNote(SEEN) === 'welcome'
export const lookAround = () => writeNote(SEEN, 'started')
