/**
 * Keeps calendars up to date while ShiftRun is open: when it opens, every few minutes, when the
 * person comes back to the tab or the internet, and when they press Sync now.
 *
 * Every check compares the whole calendar with the whole plan, so a missed or repeated check does
 * no harm. A failed one changes nothing.
 */
import { useSyncExternalStore } from 'react'
import { previewImport } from '../api'
import { readNote, writeNote } from '../device'
import { chicagoToday } from '../format'
import { connectGoogle, prepareGoogle } from '../google'
import { connectMicrosoft } from '../microsoft'
import { applyImport, historyOf, trustedChanges } from '../planner/edit'
import { current, saveChanges } from '../planner/store'
import type { Calendar, Change, ImportPreview } from '../planner/types'
import {
  asQuestion,
  isSynced,
  needsSignIn,
  providerOf,
  PROVIDERS,
  readCalendar,
  signedInHere,
  type Feed,
} from './sources'

export const EVERY = 5 * 60_000
const LONGEST_PAUSE = 60 * 60_000
const LOOK = 30_000
const NOTE = 'sync'

export interface Status {
  /** The last time the calendar was really read. */
  ok_at?: string
  problem?: string
  needs_sign_in?: boolean
  /** Changes the person has to look at. */
  waiting?: number
  /** Titles left unanswered when they last saved, so they are not asked about again. */
  passed?: string[]
}
interface View {
  busy: boolean
  calendars: Record<string, Status>
}

const load = (): View['calendars'] => readNote<View['calendars']>(NOTE) ?? {}
let view: View = { busy: false, calendars: load() }
const listeners = new Set<() => void>()
const publish = (next: Partial<View>) => {
  view = { ...view, ...next }
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useSync = () => useSyncExternalStore(subscribe, () => view)
window.addEventListener('storage', (event) => {
  if (event.key === `shiftrun.${NOTE}` || event.key === null) publish({ calendars: load() })
})

function setStatus(id: string, status: Status | null) {
  // From storage, since another tab may have written about another calendar.
  const { [id]: old, ...others } = load()
  const calendars = status ? { ...others, [id]: { passed: old?.passed, ...status } } : others
  writeNote(NOTE, Object.keys(calendars).length ? calendars : null)
  publish({ calendars })
}

/** What was read last, for the review page. */
const feeds = new Map<string, Feed>()
export const lastFeed = (id: string) => feeds.get(id)

export const needsAnswer = (c: Change, passed: string[] = []) =>
  c.state === 'needs_answer'
    ? !passed.includes(c.title)
    : c.state === 'new' ||
      c.state === 'changed' ||
      c.state === 'both_changed' ||
      c.state === 'duplicate' ||
      c.state === 'removed'

/** The answer is for the plan that was sent. If the person edits during the wait, ask again. */
async function compare(feed: Feed, id: string) {
  for (let attempt = 1; ; attempt++) {
    const { plan, is_sample } = current()
    const calendar = plan.calendars.find((c) => c.id === id)
    if (!calendar || is_sample) return null
    const preview = await previewImport(asQuestion(feed, plan))
    if (current().plan === plan)
      return { plan, calendar, preview: { ...preview, calendar_name: calendar.name } }
    if (attempt === 5) throw new Error('You were making changes, so ShiftRun will check later.')
  }
}

async function syncOne(id: string, calendar: Calendar, now: boolean) {
  const old = view.calendars[id]
  try {
    const feed = await readCalendar(calendar, now)
    const found = await compare(feed, id)
    if (!found) return
    feeds.set(id, feed)
    const { plan, preview } = found
    const trusted =
      found.calendar.updates === 'auto'
        ? trustedChanges(plan, preview, chicagoToday())
        : new Set<string>()
    const mine: ImportPreview = {
      ...preview,
      changes: preview.changes.filter(
        (c) => trusted.has(c.key) || (c.state === 'unchanged' && c.commitment),
      ),
    }
    if (mine.changes.length)
      saveChanges(applyImport(plan, mine, trusted), historyOf(plan, mine, trusted, 'auto'))
    setStatus(id, {
      ok_at: feed.read_at,
      problem: feed.problem,
      needs_sign_in: feed.needs_sign_in,
      waiting: preview.changes.filter((c) => !trusted.has(c.key) && needsAnswer(c, old?.passed))
        .length,
    })
    return !feed.problem
  } catch (error) {
    if (!current().plan.calendars.some((c) => c.id === id)) return // disconnected meanwhile
    // The time of the last success stays, so the page never claims to be fresher than it is.
    const signIn = needsSignIn(error)
    setStatus(id, {
      ok_at: old?.ok_at,
      waiting: old?.waiting,
      needs_sign_in: signIn,
      problem: signIn ? undefined : error instanceof Error ? error.message : 'It did not work.',
    })
    return signIn // asking again soon does not help with a sign-in, but nor is it a failure
  }
}

let running: Promise<void> | null = null
let next = 0
let failures = 0

/** One at a time, in this tab and across tabs. */
export function sync(now = false): Promise<void> {
  if (running) return now ? running.then(() => sync(true)) : running
  running = alone(async () => {
    const { plan, is_sample } = current()
    const calendars = is_sample ? [] : plan.calendars.filter(isSynced)
    if (!calendars.length) return
    publish({ busy: true })
    let ok = true
    for (const calendar of calendars)
      if ((await syncOne(calendar.id, calendar, now)) === false) ok = false
    failures = ok ? 0 : failures + 1
    next = Date.now() + Math.min(LONGEST_PAUSE, EVERY * 2 ** failures)
  }).finally(() => {
    running = null
    publish({ busy: false })
  })
  return running
}

async function alone(work: () => Promise<void>) {
  // Missing on plain http and in old browsers. Two tabs then do the same work twice, no more.
  if (!('locks' in navigator)) return work()
  await navigator.locks.request('shiftrun-sync', { ifAvailable: true }, (lock) =>
    lock ? work() : undefined,
  )
}

/** From a click only: it may open a sign-in window, and a browser allows one per click. */
export async function syncNow() {
  const { plan } = current()
  const closed = plan.calendars.find((c) => {
    const provider = providerOf(c.id)
    return provider && c.where !== 'server' && !signedInHere(provider)
  })
  const provider = closed && providerOf(closed.id)
  if (closed && provider) {
    try {
      if (!PROVIDERS[provider].here)
        throw new Error(`${PROVIDERS[provider].name} is not set up on this copy of ShiftRun.`)
      await (provider === 'google' ? connectGoogle(true) : connectMicrosoft())
    } catch (error) {
      setStatus(closed.id, {
        ...view.calendars[closed.id],
        needs_sign_in: true,
        problem: error instanceof Error ? error.message : undefined,
      })
    }
  }
  await sync(true)
}

/** After the person went through the changes themselves. */
export function noteReviewed(id: string, read_at: string, unanswered: string[]) {
  const old = view.calendars[id]
  setStatus(id, { ...old, ok_at: read_at, waiting: 0, passed: unanswered })
}
export function forgetCalendar(id: string) {
  feeds.delete(id)
  setStatus(id, null)
}
export const forgetSync = () => {
  feeds.clear()
  publish({ calendars: {} })
}

/** Runs for as long as the app is open. Returns how to stop it. */
export function startSyncing() {
  const uses = (provider: string) =>
    current().plan.calendars.some((c) => providerOf(c.id) === provider && c.where !== 'server')
  // Ahead of any click, or the browser blocks the sign-in window.
  if (PROVIDERS.google.here && uses('google')) prepareGoogle().catch(() => undefined)
  const look = () => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false && Date.now() >= next)
      void sync()
  }
  const online = () => {
    next = 0
    failures = 0
    look()
  }
  next = 0
  look()
  const timer = setInterval(look, LOOK)
  document.addEventListener('visibilitychange', look)
  window.addEventListener('online', online)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', look)
    window.removeEventListener('online', online)
  }
}
