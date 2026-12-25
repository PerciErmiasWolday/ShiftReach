/**
 * Notes a beta tester can choose to keep: how long the first steps took, and how often things
 * worked. Off until switched on. Kept on this device, holds no names, places, pay or dates, and
 * leaves only if the tester sends it with a report they can read first.
 */
import { useEffect } from 'react'
import { readNote, writeNote } from './device'
import { chicagoToday } from './format'
import { usePlanner } from './planner/store'
import type { Plan } from './planner/types'

const STEPS = {
  shift: 'First shift added',
  second_job: 'Second job added',
  clash: 'First clash shown',
} as const
const COUNTS = {
  trips_found: 'Trip searches that found a way',
  trips_none: 'Trip searches that found none',
  trips_failed: 'Trip searches that failed',
  calendars_imported: 'Calendars imported',
  calendars_failed: 'Calendar imports that failed',
} as const

export interface TestNotes {
  started: number
  /** Seconds since the start. Null: it was already done before the notes began. */
  steps: Partial<Record<keyof typeof STEPS, number | null>>
  counts: Partial<Record<keyof typeof COUNTS, number>>
  /** Dates are needed to count days of use. Only the count is ever shown or sent. */
  days: string[]
}
const NAME = 'testnotes'

export const readTestNotes = () => readNote<TestNotes>(NAME)
export const stopTestNotes = () => writeNote(NAME, null)

const done = (plan: Plan) => ({
  shift: plan.commitments.some((c) => c.kind === 'shift'),
  second_job: plan.employers.length > 1,
})

export function startTestNotes(plan: Plan) {
  const already = done(plan)
  const notes: TestNotes = {
    started: Date.now(),
    steps: {
      ...(already.shift && { shift: null, clash: null }),
      ...(already.second_job && { second_job: null }),
    },
    counts: {},
    days: [chicagoToday()],
  }
  writeNote(NAME, notes)
  return notes
}

export function noteStep(step: keyof typeof STEPS) {
  const notes = readTestNotes()
  if (!notes || step in notes.steps) return
  notes.steps[step] = Math.round((Date.now() - notes.started) / 1000)
  writeNote(NAME, notes)
}
export function noteCount(count: keyof typeof COUNTS) {
  const notes = readTestNotes()
  if (!notes) return
  notes.counts[count] = (notes.counts[count] ?? 0) + 1
  writeNote(NAME, notes)
}

/** Watches for the first steps. The sample week does not count. */
export function useTestNotes() {
  const { plan, is_sample } = usePlanner()
  useEffect(() => {
    const notes = readTestNotes()
    if (!notes) return
    const today = chicagoToday()
    if (!notes.days.includes(today)) writeNote(NAME, { ...notes, days: [...notes.days, today] })
    if (is_sample) return
    const { shift, second_job } = done(plan)
    if (shift) noteStep('shift')
    if (second_job) noteStep('second_job')
  }, [plan, is_sample])
}

export function describeTestNotes(notes: TestNotes): string[] {
  const time = (s: number) => `${Math.floor(s / 60)} min ${s % 60} s`
  return [
    `Days used: ${notes.days.length}`,
    ...Object.entries(STEPS).map(([step, label]) => {
      const seconds = notes.steps[step as keyof typeof STEPS]
      return `${label}: ${seconds === undefined ? 'not yet' : seconds === null ? 'before the notes began' : `after ${time(seconds)}`}`
    }),
    ...Object.entries(COUNTS).map(
      ([count, label]) => `${label}: ${notes.counts[count as keyof typeof COUNTS] ?? 0}`,
    ),
  ]
}
