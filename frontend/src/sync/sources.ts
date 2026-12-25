/** Where a calendar's events come from. */
import type { ImportQuestion } from '../api'
import { addDays, chicagoToday, weekStart } from '../format'
import { googleIsSetUp, readGoogle, signedInToGoogle, SignInExpired } from '../google'
import {
  microsoftIsSetUp,
  MicrosoftSignInExpired,
  readOutlook,
  signedInToMicrosoft,
} from '../microsoft'
import type { Calendar, Plan } from '../planner/types'
import { checkNow, findFollowed, getOverview, getServerFeed } from './server'

export type Provider = 'google' | 'outlook'
export const PROVIDERS = {
  google: { name: 'Google Calendar', account: 'Google', here: googleIsSetUp },
  outlook: { name: 'Outlook', account: 'Microsoft', here: microsoftIsSetUp },
} as const

/** Null for a file, which cannot be checked again. */
export const providerOf = (calendarId: string): Provider | null =>
  calendarId.startsWith('google:') ? 'google' : calendarId.startsWith('outlook:') ? 'outlook' : null
export const isSynced = (c: Calendar) => providerOf(c.id) !== null

/** Half a year is a semester, or as far ahead as shifts are posted. The server uses the same. */
const DAYS_AHEAD = 180
export const syncWindow = () => {
  const first = weekStart(chicagoToday(), 'monday')
  return { first, last: addDays(first, DAYS_AHEAD) }
}

/** The person has to sign in before this calendar can be read again. */
export class SignInFirst extends Error {}
export const needsSignIn = (error: unknown) =>
  error instanceof SignInFirst ||
  error instanceof SignInExpired ||
  error instanceof MicrosoftSignInExpired

/** Everything a calendar has between two dates, as the comparison wants it. */
export type Feed = Omit<ImportQuestion, 'plan'> & {
  /** When the provider was last really asked. */
  read_at: string
  /** Set when that is not now: the events are from the last time it worked. */
  problem?: string
  needs_sign_in?: boolean
}

/** Only what the comparison needs to know. */
export const asQuestion = (feed: Feed, plan: Plan): ImportQuestion => ({
  plan,
  first: feed.first,
  last: feed.last,
  ics: feed.ics,
  file_name: feed.file_name,
  google: feed.google,
  google_calendar_id: feed.google_calendar_id,
  outlook: feed.outlook,
  outlook_calendar_id: feed.outlook_calendar_id,
})

const question = (provider: Provider, id: string, events: unknown[]) =>
  provider === 'google'
    ? { google: events, google_calendar_id: id }
    : { outlook: events, outlook_calendar_id: id }

export async function readHere(provider: Provider, id: string): Promise<Feed> {
  const { first, last } = syncWindow()
  const events =
    provider === 'google'
      ? await readGoogle(id, first, last)
      : await readOutlook(id, first, addDays(last, 1))
  return { first, last, read_at: new Date().toISOString(), ...question(provider, id, events) }
}

export async function readFromServer(followedId: string, now: boolean): Promise<Feed> {
  const feed = await (now ? checkNow(followedId) : getServerFeed(followedId))
  if (!feed.events || !feed.first || !feed.last || !feed.checked_at)
    throw feed.signed_in
      ? new Error(feed.problem ?? 'ShiftRun’s server has not read this calendar yet.')
      : new SignInFirst(feed.problem ?? '')
  return {
    first: feed.first,
    last: feed.last,
    read_at: feed.checked_at,
    problem: feed.problem ?? undefined,
    needs_sign_in: !feed.signed_in,
    ...question(feed.provider === 'google' ? 'google' : 'outlook', feed.calendar_id, feed.events),
  }
}

export const signedInHere = (provider: Provider) =>
  provider === 'google' ? signedInToGoogle() : signedInToMicrosoft()

export async function readCalendar(calendar: Calendar, now: boolean): Promise<Feed> {
  const provider = providerOf(calendar.id)
  if (!provider) throw new Error('A file cannot be checked again.')
  if (calendar.where === 'server') {
    const found = findFollowed(await getOverview(), calendar.id)
    if (!found) throw new Error('ShiftRun’s server is not reading this calendar. Connect it again.')
    return readFromServer(found.calendar.id, now)
  }
  if (!signedInHere(provider)) throw new SignInFirst()
  return readHere(provider, calendar.id.slice(provider.length + 1))
}
