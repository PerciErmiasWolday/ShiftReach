import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { goTo } from '../../device'
import { moment } from '../../format'
import { disconnectGoogle } from '../../google'
import { disconnectMicrosoft } from '../../microsoft'
import { disconnect } from '../../planner/edit'
import { current, update, usePlanner } from '../../planner/store'
import type { Calendar } from '../../planner/types'
import { forgetCalendar, syncNow, useSync } from '../../sync/engine'
import { findFollowed, getOverview, planId, startSignIn, unfollow } from '../../sync/server'
import { isSynced, providerOf, PROVIDERS } from '../../sync/sources'
import { UpdatesChoice } from './UpdatesChoice'

const PERMISSIONS = {
  google: 'https://myaccount.google.com/permissions',
  outlook: 'https://myapps.microsoft.com',
}

/** Take a calendar off the server first. If that fails, nothing else happens, so the person never
 * believes something is gone that is not. */
async function leave(calendar: Calendar, keepShifts: boolean) {
  if (calendar.where === 'server') {
    const found = findFollowed(await getOverview(), calendar.id)
    if (found) await unfollow(found.calendar.id)
  }
  update((p) => disconnect(p, calendar.id, keepShifts), `${calendar.name} disconnected.`)
  forgetCalendar(calendar.id)
  const provider = providerOf(calendar.id)
  const others = current().plan.calendars.some(
    (c) => providerOf(c.id) === provider && c.where !== 'server',
  )
  if (calendar.where !== 'server' && !others) {
    if (provider === 'google') disconnectGoogle()
    if (provider === 'outlook') disconnectMicrosoft()
  }
}

export function Calendars() {
  const { plan } = usePlanner()
  const { busy } = useSync()
  const synced = plan.calendars.filter(isSynced)
  const client = useQueryClient()
  const service = useQuery({ queryKey: ['sync-service'], queryFn: getOverview, retry: false })
  // Followed on the server but not here: another backup was restored, or a review was abandoned.
  const strays = (service.data?.connections ?? []).flatMap((k) =>
    k.calendars
      .map((c) => ({ id: c.id, provider: k.provider, plan_id: planId(k.provider, c.calendar_id) }))
      .filter((c) => !plan.calendars.some((p) => p.id === c.plan_id && p.where === 'server')),
  )
  const drop = useMutation({
    mutationFn: unfollow,
    onSettled: () => client.invalidateQueries({ queryKey: ['sync-service'] }),
  })
  return (
    <>
      <h2 id="calendars" className="subhead mt-14 border-b-8 border-ink pb-3">
        Calendars
      </h2>
      {synced.length > 0 && (
        <p className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          <button type="button" className="btn" disabled={busy} onClick={() => void syncNow()}>
            {busy ? 'Checking…' : 'Sync now'}
          </button>
          <Link to="/changes" className="text-link py-2.5">
            What changed
          </Link>
        </p>
      )}
      <ul>
        {plan.calendars.map((c) => (
          <CalendarRow key={c.id} calendar={c} />
        ))}
      </ul>
      {strays.map((stray) => (
        <div key={stray.id} className="border-b border-rule py-3">
          <p>
            ShiftRun’s server is reading {stray.provider === 'google' ? 'a Google' : 'an Outlook'}{' '}
            calendar that is not part of this schedule.
          </p>
          <button
            type="button"
            className="text-link min-h-11"
            disabled={drop.isPending}
            onClick={() => drop.mutate(stray.id)}
          >
            Stop, and delete it from the server
          </button>
        </div>
      ))}
      {drop.isError && (
        <p role="alert" className="mt-3 font-medium text-signal">
          {drop.error.message}
        </p>
      )}
      <Link to="/import" className="text-link mt-3 inline-block py-2">
        Import a calendar
      </Link>
    </>
  )
}

function CalendarRow({ calendar }: { calendar: Calendar }) {
  const { calendars } = useSync()
  const provider = providerOf(calendar.id)
  const status = calendars[calendar.id] ?? {}
  const onServer = calendar.where === 'server'
  const ask = useRef<HTMLDialogElement>(null)
  const [message, setMessage] = useState('')
  const stop = useMutation({
    mutationFn: (keepShifts: boolean) => leave(calendar, keepShifts),
  })
  const signIn = async () => {
    try {
      const found = findFollowed(await getOverview(), calendar.id)
      if (provider) goTo(await startSignIn(provider, found?.connection.id))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '')
    }
  }
  const problem = message || stop.error?.message || (!status.needs_sign_in && status.problem)
  return (
    <li className="border-b border-rule py-4">
      <p className="text-lg font-semibold">{calendar.name}</p>
      <p className="text-soft">
        {provider
          ? `${PROVIDERS[provider].name}, read ${onServer ? 'on ShiftRun’s server, day and night' : 'in this browser, while ShiftRun is open'}. ${
              status.ok_at ? `Last synced ${moment(status.ok_at)}.` : 'Not synced yet.'
            }`
          : `File${calendar.imported_at ? `, last imported ${moment(calendar.imported_at)}` : ''}.`}
      </p>
      {status.needs_sign_in && (
        <p className="mt-1">
          {onServer ? 'The sign-in has ended.' : 'Sign in to check it.'}{' '}
          <button
            type="button"
            className="text-link min-h-11"
            onClick={() => void (onServer ? signIn() : syncNow())}
          >
            Sign in to {provider && PROVIDERS[provider].account}
          </button>
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-1 font-medium text-signal">
          {problem}
        </p>
      )}
      {provider && (
        <div className="mt-3">
          <UpdatesChoice
            name={calendar.name}
            value={calendar.updates ?? 'review'}
            onChange={(updates) =>
              update((p) => ({
                ...p,
                calendars: p.calendars.map((c) => (c.id === calendar.id ? { ...c, updates } : c)),
              }))
            }
          />
        </div>
      )}
      <button
        type="button"
        className="text-link min-h-11"
        aria-label={`Disconnect ${calendar.name}`}
        onClick={() => ask.current?.showModal()}
      >
        Disconnect
      </button>
      <dialog ref={ask} className="notice" aria-label={`Disconnect ${calendar.name}`}>
        <h3 className="font-display text-3xl font-black">Disconnect {calendar.name}?</h3>
        <p className="mt-3">
          ShiftRun stops reading it
          {onServer && ', and its server deletes the sign-in and events it holds'}. What happens to
          the shifts that came from it? Kept shifts are recognised if you connect it again.
        </p>
        {provider && (
          <p className="mt-3 text-soft">
            To take the permission back as well, look for ShiftRun in{' '}
            <a className="text-link" href={PERMISSIONS[provider]} target="_blank" rel="noreferrer">
              your {PROVIDERS[provider].account} account
            </a>
            .
          </p>
        )}
        <form method="dialog" className="mt-6 flex flex-wrap gap-2">
          <button className="btn" onClick={() => stop.mutate(true)}>
            Keep the shifts
          </button>
          <button className="btn-quiet" onClick={() => stop.mutate(false)}>
            Delete the shifts
          </button>
          <button className="btn-quiet">Cancel</button>
        </form>
      </dialog>
    </li>
  )
}
