import { Link } from 'react-router-dom'
import { moment } from '../../format'
import { usePlanner } from '../../planner/store'
import { syncNow, useSync } from '../../sync/engine'
import { isSynced, providerOf, PROVIDERS } from '../../sync/sources'

/** One line on how fresh the calendars are. It says the oldest time, not the best one. */
export function SyncLine({ link = true }: { link?: boolean }) {
  const { plan, is_sample } = usePlanner()
  const { busy, calendars } = useSync()
  const followed = is_sample ? [] : plan.calendars.filter(isSynced)
  if (!followed.length) return null
  const states = followed.map((calendar) => ({ calendar, status: calendars[calendar.id] ?? {} }))
  const waiting = states.reduce((sum, { status }) => sum + (status.waiting ?? 0), 0)
  const closed = states.find(({ status }) => status.needs_sign_in)
  const failed = states.find(({ status }) => status.problem)
  const times = states.map(({ status }) => status.ok_at)
  const oldest = times.every((t) => t !== undefined) ? [...times].sort()[0] : undefined
  const provider = closed && providerOf(closed.calendar.id)
  const checked = oldest ? `Calendars checked ${moment(oldest)}.` : 'Calendars not checked yet.'
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-5">
      <span role="status">
        {busy ? 'Checking your calendars…' : checked}
        {!busy && failed && (
          <span className="block font-medium text-signal">
            {failed.calendar.name}: {failed.status.problem}
          </span>
        )}
      </span>
      {link && waiting > 0 && (
        <Link to="/changes" className="bg-lamp px-3 py-2.5 font-semibold underline">
          {waiting} {waiting === 1 ? 'change' : 'changes'} to look at
        </Link>
      )}
      {closed?.calendar.where === 'server' ? (
        <Link to="/settings#calendars" className="text-link py-2.5">
          Sign in to {provider && PROVIDERS[provider].account} again
        </Link>
      ) : (
        <button
          type="button"
          className="text-link min-h-11"
          disabled={busy}
          onClick={() => void syncNow()}
        >
          {provider ? `Sign in to ${PROVIDERS[provider].account} and sync` : 'Sync now'}
        </button>
      )}
      {link && (
        <Link to="/changes" className="text-link py-2.5">
          What changed
        </Link>
      )}
    </div>
  )
}
