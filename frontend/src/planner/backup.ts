/** Copies of the schedule as a file, and remembering to make them. */
import { readNote, writeNote } from '../device'
import { addDays, chicagoToday } from '../format'
import { exportText, unreadableCopy } from './store'
import type { Plan } from './types'

const REMIND_AFTER_DAYS = 14

interface BackupNote {
  /** The first day there was something worth copying. */
  since: string
  copied?: string
  /** "Not now" was chosen: stay quiet until this day. */
  quiet_until?: string
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

export function downloadBackup() {
  const today = chicagoToday()
  download(exportText(), `shiftrun-${today}.json`)
  noteCopied()
}
export function noteCopied() {
  const today = chicagoToday()
  writeNote('backup', { since: lastCopy()?.since ?? today, copied: today } satisfies BackupNote)
}
export const lastCopy = () => readNote<BackupNote>('backup')

export function downloadUnreadable() {
  const text = unreadableCopy()
  if (text) download(text, `shiftrun-unreadable-${chicagoToday()}.json`)
}

/** Whether to suggest a copy now. Starts counting the first time there is something to lose. */
export function shouldRemind(plan: Plan): boolean {
  if (!plan.commitments.length) return false
  const today = chicagoToday()
  const note = lastCopy()
  if (!note) {
    writeNote('backup', { since: today } satisfies BackupNote)
    return false
  }
  return (
    addDays(note.copied ?? note.since, REMIND_AFTER_DAYS) <= today &&
    (note.quiet_until ?? '') <= today
  )
}
export function remindLater() {
  const today = chicagoToday()
  writeNote('backup', {
    ...(lastCopy() ?? { since: today }),
    quiet_until: addDays(today, REMIND_AFTER_DAYS),
  } satisfies BackupNote)
}

const some = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : [])

/** What is in a plan, in words: "2 jobs, 14 shifts and other items, 3 places". */
export const contents = (plan: Plan) =>
  [
    ...some(plan.employers.length, 'job', 'jobs'),
    ...some(plan.commitments.length, 'shift or other item', 'shifts and other items'),
    ...some(plan.locations.length, 'place', 'places'),
    ...some(plan.goals.length, 'goal', 'goals'),
    ...some(plan.records.length, 'record of hours worked', 'records of hours worked'),
    ...some(plan.paychecks.length, 'pay stub', 'pay stubs'),
    ...some(plan.calendars.length, 'calendar connection', 'calendar connections'),
  ].join(', ') || 'nothing'
