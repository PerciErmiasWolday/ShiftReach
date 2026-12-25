import { expect, test } from 'vitest'
import { moneyChange } from '../format'
import { newCommitment } from '../planner/drafts'
import { setTravel, tripBetween } from '../planner/edit'
import { emptyPlan } from '../planner/store'
import type { Plan } from '../planner/types'
import { addMinutes, applyWhatIf } from '../planner/whatIf'

const weekly = {
  ...newCommitment(emptyPlan, '2027-01-04').commitment,
  id: 'w',
  status: 'optional' as const,
  start: '20:00',
  end: '23:50',
  repeat: { weekdays: [0], until: null },
}
const plan: Plan = { ...emptyPlan, commitments: [weekly] }

test('a what-if changes a copy, one date at a time, and gives the same plan every time', () => {
  const late = { type: 'late', id: 'w', date: '2027-01-11', minutes: 20 } as const
  const after = applyWhatIf(plan, late)
  expect(after.commitments[0]?.skip_dates).toEqual(['2027-01-11'])
  expect(after.commitments[1]).toMatchObject({ date: '2027-01-11', end: '00:10', repeat: null })
  expect(plan.commitments).toEqual([weekly])
  expect(applyWhatIf(plan, late)).toEqual(after)
})

test('taking or dropping one date leaves the rest of the series alone', () => {
  const on = { id: 'w', date: '2027-01-11' }
  const taken = applyWhatIf(plan, { type: 'accept', ...on })
  expect(taken.commitments.map((c) => c.status)).toEqual(['optional', 'confirmed'])
  expect(applyWhatIf(plan, { type: 'drop', ...on }).commitments).toHaveLength(1)
})

test('changing the minutes of a trip keeps its cost', () => {
  const priced = setTravel(emptyPlan, 'a', 'b', 20, { cost: '5.50' })
  expect(tripBetween(setTravel(priced, 'b', 'a', 25), 'a', 'b')).toMatchObject({
    minutes: 25,
    cost: '5.50',
  })
})

test('signs and clocks', () => {
  expect([moneyChange('20.00'), moneyChange('-4.50'), moneyChange('0.00')]).toEqual([
    '+$20.00',
    '−$4.50',
    'no change',
  ])
  expect(addMinutes('23:50:00', 20)).toBe('00:10')
})

test('how you go survives a new time, and a new way keeps the price', () => {
  const driven = setTravel(emptyPlan, 'a', 'b', 20, { way: 'car', cost: '3' })
  expect(tripBetween(setTravel(driven, 'a', 'b', 25), 'b', 'a')).toMatchObject({
    minutes: 25,
    way: 'car',
    cost: '3',
  })
  const shared = setTravel(driven, 'b', 'a', 20, { way: 'shared_ride' })
  expect(shared.travel_times).toEqual([
    { from_id: 'b', to_id: 'a', minutes: 20, way: 'shared_ride', cost: '3' },
  ])
})
