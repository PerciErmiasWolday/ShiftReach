/** The optional calendar service on ShiftRun's server. Who is asking travels in an HttpOnly cookie
 * that this code cannot see. */
import { Refusal, request } from '../api'
import type { Provider } from './sources'

type ServerProvider = 'google' | 'microsoft'
export const serverName = (p: Provider): ServerProvider => (p === 'google' ? 'google' : 'microsoft')

export interface Connection {
  id: string
  provider: ServerProvider
  signed_in: boolean
  calendars: { id: string; calendar_id: string; instant: boolean }[]
}
export interface ServerOverview {
  providers: ServerProvider[]
  connections: Connection[]
}
export interface ServerFeed {
  provider: ServerProvider
  calendar_id: string
  name: string
  first: string | null
  last: string | null
  events: unknown[] | null
  checked_at: string | null
  problem: string | null
  signed_in: boolean
}

const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(`/sync${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })

export const getOverview = () => request<ServerOverview>('/sync')
export const startSignIn = async (provider: Provider, connection_id?: string) =>
  (await send<{ url: string }>('POST', `/connect/${serverName(provider)}`, { connection_id })).url
export const getOffered = (connection: string) =>
  request<{ id: string; name: string }[]>(`/sync/connections/${connection}/calendars`)
export const follow = async (connection: string, calendar_id: string) =>
  (await send<{ id: string }>('POST', `/connections/${connection}/calendars`, { calendar_id })).id
export const getServerFeed = (id: string) => request<ServerFeed>(`/sync/calendars/${id}`)
export const checkNow = (id: string) => send<ServerFeed>('POST', `/calendars/${id}/check`)

/** Already gone counts as done. */
const gone = (error: unknown) => {
  if (!(error instanceof Refusal && error.code === 'NOT_CONNECTED')) throw error
}
export const unfollow = (id: string) => send('DELETE', `/calendars/${id}`).catch(gone)

/** Where the service keeps this plan calendar, if it does. */
export function findFollowed({ connections }: ServerOverview, planCalendarId: string) {
  for (const connection of connections)
    for (const calendar of connection.calendars)
      if (planId(connection.provider, calendar.calendar_id) === planCalendarId)
        return { connection, calendar }
  return null
}
export const planId = (provider: ServerProvider, id: string) =>
  `${provider === 'google' ? 'google' : 'outlook'}:${id}`

/** Before everything here is deleted: what the server holds goes first, so it cannot be left
 * behind without anyone knowing. */
export async function forgetServer(uses: boolean) {
  let overview: ServerOverview
  try {
    overview = await getOverview()
  } catch (error) {
    if (uses) throw error
    return
  }
  if (overview.connections.length) await send('DELETE', '')
}
