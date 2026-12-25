import { Link, useNavigate } from 'react-router-dom'
import { SyncLine } from '../components/sync/SyncLine'
import { clockText, dateLabel, moment } from '../format'
import { canTakeBack, takeBack } from '../planner/edit'
import { replaceAll, usePlanner } from '../planner/store'
import type { Commitment, HistoryEntry } from '../planner/types'
import { lastFeed, syncNow, useSync } from '../sync/engine'
import { isSynced } from '../sync/sources'

const WHAT: Record<HistoryEntry['what'], string> = {
  added: 'Added',
  changed: 'Changed',
  removed: 'Removed',
  kept: 'You kept yours',
}
const takeBackText: Record<HistoryEntry['what'], string> = {
  added: 'Remove it',
  changed: 'Use the old time',
  removed: 'Put it back',
  kept: '',
}
/** More than this at once, usually a first import, is folded up. */
const SHOWN = 6

export function ChangesPage() {
  const { plan, history } = usePlanner()
  const { calendars, busy } = useSync()
  const navigate = useNavigate()
  const waiting = plan.calendars.filter((c) => isSynced(c) && calendars[c.id]?.waiting)
  const batches = new Map<string, HistoryEntry[]>()
  for (const entry of history)
    batches.set(entry.at + entry.calendar_id, [
      ...(batches.get(entry.at + entry.calendar_id) ?? []),
      entry,
    ])

  const review = async (id: string) => {
    if (!lastFeed(id)) await syncNow() // the page was reloaded since
    if (lastFeed(id)) void navigate(`/import?calendar=${encodeURIComponent(id)}`)
  }
  return (
    <div className="page max-w-3xl">
      <title>Calendar changes | ShiftRun</title>
      <h1 className="headline text-5xl">Calendar changes</h1>
      <SyncLine link={false} />
      {waiting.map((c) => (
        <section key={c.id} className="mt-6 border-4 border-ink px-5 py-4" aria-label={c.name}>
          <h2 className="text-lg font-semibold">
            {c.name}: {calendars[c.id]?.waiting}{' '}
            {calendars[c.id]?.waiting === 1 ? 'change' : 'changes'} to look at
          </h2>
          <p>Your schedule stays as it is until you decide.</p>
          <button
            type="button"
            className="btn-small mt-3"
            disabled={busy}
            onClick={() => void review(c.id)}
          >
            Review
          </button>
        </section>
      ))}

      <h2 className="subhead mt-12 border-b-8 border-ink pb-3">What changed</h2>
      {!history.length && (
        <p className="mt-4">
          Nothing yet. When a connected calendar adds, moves or cancels a shift, it is written down
          here.{' '}
          <Link to="/import" className="text-link">
            Connect a calendar
          </Link>
        </p>
      )}
      {[...batches].map(([key, entries]) => {
        const [first] = entries
        if (!first) return null
        const list = (
          <ul>
            {entries.map((entry) => (
              <Entry key={entry.id} entry={entry} />
            ))}
          </ul>
        )
        return (
          <section key={key} className="mt-7">
            <h3 className="font-semibold">
              {first.calendar}, {moment(first.at)}
              <span className="block font-normal text-soft">
                {first.by === 'auto' ? 'Updated automatically' : 'Saved by you'}
              </span>
            </h3>
            {entries.length > SHOWN ? (
              <details>
                <summary className="cursor-pointer py-2">{entries.length} changes</summary>
                {list}
              </details>
            ) : (
              list
            )}
          </section>
        )
      })}
    </div>
  )
}

const when = (c: Commitment) => `${dateLabel(c.date)}, ${clockText(c.start)} to ${clockText(c.end)}`

/** What changed besides the time, in the calendar's own words. */
function details({ what, before, after }: HistoryEntry): [string, string, string][] {
  const [was, now] = [before?.source, after?.source]
  if (what !== 'changed' || !was || !now) return []
  const rows: [string, string, string][] = [
    ['Title', was.title, now.title],
    ['Place', was.location || 'none', now.location || 'none'],
  ]
  return rows.filter(([, a, b]) => a !== b)
}

function Entry({ entry }: { entry: HistoryEntry }) {
  const { plan, history } = usePlanner()
  const { title, what, before, after, undone } = entry
  const shown = after ?? before
  if (!shown) return null
  const moved = before && after && when(before) !== when(after)
  const undoEntry = () => {
    replaceAll(
      {
        plan: takeBack(plan, entry),
        history: history.map((e) => (e.id === entry.id ? { ...e, undone: true } : e)),
      },
      `${title} is back to how it was.`,
    )
  }
  return (
    <li className="border-b border-rule py-3">
      <p>
        <strong className="font-semibold">{WHAT[what]}</strong> {title}
        {undone && ' (taken back)'}
      </p>
      {moved ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4">
          <dt className="text-soft">Was</dt>
          <dd>
            <s>{when(before)}</s>
          </dd>
          <dt className="text-soft">Now</dt>
          <dd>{when(after)}</dd>
        </dl>
      ) : (
        <p>{when(shown)}</p>
      )}
      {details(entry).map(([label, was, now]) => (
        <p key={label}>
          {label}: <s>{was}</s> {now}
        </p>
      ))}
      {canTakeBack(plan, entry) && (
        <button
          type="button"
          className="text-link min-h-11"
          aria-label={`${takeBackText[what]}: ${title}, ${when(shown)}`}
          onClick={undoEntry}
        >
          {takeBackText[what]}
        </button>
      )}
    </li>
  )
}
