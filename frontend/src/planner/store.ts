/**
 * The user's schedule, kept in this browser's localStorage and nowhere else.
 *
 * Components read it with usePlanner() and change it with update(). Every change is written
 * straight away, so a refresh loses nothing, and other open tabs pick it up.
 */
import { useSyncExternalStore } from 'react'
import { forgetEverything } from '../device'
import { VERSION as APP_VERSION } from '../version'
import type { Commitment, HistoryEntry, Location, Plan } from './types'

const KEY = 'shiftrun.planner'
/** The shape of what is saved and of backup files. Raise it when an older ShiftRun could not cope,
 * and convert older ones in parseSaved. */
const VERSION = 1

export interface Saved {
  version: number
  plan: Plan
  week_starts: 'monday' | 'sunday'
  is_sample: boolean
  /** What calendars changed, newest first. Saved with the plan so that undo covers both. */
  history: HistoryEntry[]
}
const MOST_HISTORY = 300
interface State extends Saved {
  /** Set when the last change could not be written, or saved data could not be read. */
  problem: string | null
  undo: { label: string; saved: Saved } | null
}

export const emptyPlan: Plan = {
  settings: {
    timezone: 'America/Chicago',
    currency: 'USD',
    home_location_id: null,
    buffer_minutes: 10,
    max_transfers: 2,
    step_free: false,
    fare: null,
    max_week_minutes: null,
    min_rest_minutes: null,
  },
  employers: [],
  locations: [],
  travel_times: [],
  commitments: [],
  calendars: [],
  records: [],
  paychecks: [],
  goals: [],
}
export const newPlace = (id: string, name: string): Location => ({
  id,
  name,
  place_id: null,
  stop_name: null,
  walk_minutes: 5,
})
const fresh: State = {
  version: VERSION,
  plan: emptyPlan,
  week_starts: 'monday',
  is_sample: false,
  history: [],
  problem: null,
  undo: null,
}

export class NewerVersion extends Error {
  constructor() {
    super('This was saved by a newer version of ShiftRun. Reload the page and try again.')
  }
}

/** The server never sees the history, so a damaged file is caught here. */
function isEntry(entry: Partial<HistoryEntry> | null): entry is HistoryEntry {
  const fits = (c?: Partial<Commitment> | null) =>
    c === null || [c?.id, c?.date, c?.start, c?.end].every((part) => typeof part === 'string')
  return (
    [entry?.id, entry?.title, entry?.calendar, entry?.calendar_id].every(
      (part) => typeof part === 'string',
    ) &&
    !Number.isNaN(Date.parse(entry?.at ?? '')) &&
    ['added', 'changed', 'removed', 'kept'].includes(entry?.what ?? '') &&
    fits(entry?.before) &&
    fits(entry?.after)
  )
}

/** Checks the outline only. The server checks every field before a backup file is accepted. */
export function parseSaved(text: string): Saved {
  const data = JSON.parse(text) as Partial<Saved> | null
  if (typeof data?.version === 'number' && data.version > VERSION) throw new NewerVersion()
  const plan = data?.plan
  const lists = [plan?.employers, plan?.locations, plan?.travel_times, plan?.commitments]
  if (data?.version !== VERSION || !plan?.settings || !lists.every(Array.isArray))
    throw new Error('This is not a ShiftRun schedule.')
  // Take only what belongs to a plan. Older saved schedules lack the fields added since.
  const known = Object.fromEntries(
    Object.entries(emptyPlan).map(([part, empty]) => [part, plan[part as keyof Plan] ?? empty]),
  ) as unknown as Plan
  return {
    version: VERSION,
    plan: {
      ...known,
      settings: { ...emptyPlan.settings, ...plan.settings },
      locations: plan.locations.map((l) => ({ ...newPlace(l.id, l.name), ...l })),
    },
    week_starts: data.week_starts === 'sunday' ? 'sunday' : 'monday',
    is_sample: data.is_sample === true,
    history: Array.isArray(data.history) ? data.history.filter(isEntry).slice(0, MOST_HISTORY) : [],
  }
}

const UNREADABLE = `${KEY}.unreadable`
const CANNOT_SAVE =
  'This browser is not letting ShiftRun save, so your changes will be lost when you close the page. Leave private browsing, or allow this site to store data.'

function read(): State {
  let text: string | null
  try {
    text = localStorage.getItem(KEY)
  } catch {
    return { ...fresh, problem: CANNOT_SAVE }
  }
  try {
    return text === null ? fresh : { ...fresh, ...parseSaved(text) }
  } catch {
    // Never overwrite something we could not read: put it aside first.
    try {
      if (text !== null) localStorage.setItem(UNREADABLE, text)
    } catch {
      /* No room for a second copy. The first is still there until something is changed. */
    }
    return {
      ...fresh,
      problem:
        'Your saved schedule could not be read. Nothing was deleted: download it under Settings, Your data.',
    }
  }
}

let state = read()
const listeners = new Set<() => void>()

function publish(next: State) {
  state = next
  listeners.forEach((listener) => listener())
}

function write({ version, plan, week_starts, is_sample, history }: Saved, undo: State['undo']) {
  const saved: Saved = { version, plan, week_starts, is_sample, history }
  let problem: string | null = null
  try {
    localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    problem = CANNOT_SAVE
  }
  publish({ ...saved, problem, undo })
}

const saved = (): Saved => ({
  version: state.version,
  plan: state.plan,
  week_starts: state.week_starts,
  is_sample: state.is_sample,
  history: state.history,
})
/** For code outside components. */
export const current = saved

/** Change the plan. Give `label` for anything the user may want to take back. */
export function update(change: (plan: Plan) => Plan, label?: string) {
  const undo = label ? { label, saved: saved() } : null
  write({ ...saved(), plan: change(state.plan) }, undo)
}
export const replaceAll = (next: Partial<Saved>, label?: string) =>
  write({ ...saved(), ...next }, label ? { label, saved: saved() } : null)
/** Save what a calendar changed, together with the record of it. */
export const saveChanges = (plan: Plan, entries: HistoryEntry[], label?: string) =>
  replaceAll({ plan, history: [...entries, ...state.history].slice(0, MOST_HISTORY) }, label)
export const undo = () => state.undo && write(state.undo.saved, null)
export const dismissUndo = () => publish({ ...state, undo: null })
/** Everything the user has entered, and nothing else: a Google sign-in is never part of it. */
export const exportText = () =>
  JSON.stringify(
    {
      app: 'ShiftRun',
      app_version: APP_VERSION,
      exported_at: new Date().toISOString(),
      ...saved(),
    },
    null,
    2,
  )
/** Something saved earlier that this version could not open. */
export function unreadableCopy(): string | null {
  try {
    return localStorage.getItem(UNREADABLE)
  } catch {
    return null
  }
}
/** Put the sample away. */
export function clearPlan() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* It was never stored. */
  }
  publish(fresh)
}
export function deleteEverything() {
  forgetEverything()
  publish(fresh)
}
/** Read storage again: used when another tab saves, and by tests. */
export const reload = () => publish(read())

window.addEventListener('storage', (event) => {
  if (event.key === KEY || event.key === null) reload()
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const usePlanner = () => useSyncExternalStore(subscribe, () => state)
