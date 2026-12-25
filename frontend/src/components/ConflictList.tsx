import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { clock, duration } from '../format'
import { setTravel } from '../planner/edit'
import { update, usePlanner } from '../planner/store'
import type { Conflict } from '../planner/types'
import { noteStep } from '../testNotes'
import { MinutesInput } from './Field'

/** Problems first, then tight connections, then travel times still to be filled in. */
export function ConflictList({ conflicts }: { conflicts: Conflict[] }) {
  const { is_sample } = usePlanner()
  const problems = conflicts.filter((c) => c.severity === 'blocking')
  const clash = problems.length > 0 && !is_sample
  useEffect(() => {
    if (clash) noteStep('clash')
  }, [clash])
  const tight = conflicts.filter((c) => c.severity === 'warning')
  // One question per pair of places, however many times that trip comes up.
  const unknown = new Map<string, Conflict>()
  for (const c of conflicts)
    if (c.severity === 'unknown') unknown.set([c.from_location, c.to_location].sort().join('|'), c)

  return (
    <ul className="space-y-0.5">
      {problems.map((c) => (
        <ConflictRow key={c.id} conflict={c} tag="Clash" tagClass="bg-signal text-white" />
      ))}
      {tight.map((c) => (
        <ConflictRow key={c.id} conflict={c} tag={WARNINGS[c.type] ?? 'Tight'} tagClass="bg-lamp" />
      ))}
      {[...unknown].map(([pair, c]) => (
        <TravelQuestion key={pair} conflict={c} />
      ))}
    </ul>
  )
}

const WARNINGS: Partial<Record<Conflict['type'], string>> = {
  SHORT_REST: 'Rest',
  VEHICLE_ELSEWHERE: 'Vehicle',
}
const ROW = 'grid gap-x-4 gap-y-1 bg-sky-pale px-4 py-3 sm:grid-cols-[4.5rem_1fr]'

function ConflictRow({
  conflict: c,
  tag,
  tagClass,
}: {
  conflict: Conflict
  tag: string
  tagClass: string
}) {
  const { plan } = usePlanner()
  const from = plan.locations.find((l) => l.id === c.from_location)?.name
  const parts = [
    c.closing_minutes > 0 && `${duration(c.closing_minutes)} closing up`,
    c.travel_minutes !== null &&
      c.travel_minutes > 0 &&
      `${duration(c.travel_minutes)} travel (your estimate)`,
    c.preparation_minutes > 0 && `${duration(c.preparation_minutes)} to be early`,
  ].filter(Boolean)
  return (
    <li className={ROW}>
      <span className={`h-fit w-fit px-2 py-0.5 text-sm font-semibold ${tagClass}`}>{tag}</span>
      <div>
        <p className="font-semibold">{c.summary}</p>
        {c.source === 'schedule' && c.leave_by && c.free_from && (
          <p className="text-[0.9375rem]">
            To be on time by bus or train, leave {from} by {clock(c.leave_by)}. You are free at{' '}
            {clock(c.free_from)}.
          </p>
        )}
        {c.source !== 'schedule' &&
          c.type !== 'SHORT_REST' &&
          parts.length > 0 &&
          c.required_minutes !== null && (
            <p className="text-[0.9375rem]">
              You need {duration(c.required_minutes)}: {parts.join(', ')}. You have{' '}
              {duration(Math.max(0, c.available_minutes))}.
            </p>
          )}
        <p className="text-[0.9375rem] text-soft">{c.suggestions.join(' Or: ')}</p>
      </div>
    </li>
  )
}

function TravelQuestion({ conflict: c }: { conflict: Conflict }) {
  const { plan } = usePlanner()
  const [minutes, setMinutes] = useState<number | null>(null)
  const name = (id: string | null) => plan.locations.find((l) => l.id === id)?.name ?? ''
  const { from_location: from, to_location: to } = c
  if (!from || !to) return null
  return (
    <li className={ROW}>
      <span className="h-fit w-fit border-2 border-ink px-2 text-sm font-semibold">To do</span>
      <form
        className="flex flex-wrap items-center gap-x-4 gap-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (minutes !== null) update((p) => setTravel(p, from, to, minutes))
        }}
      >
        <p className="font-semibold">
          How long does {name(from)} to {name(to)} take?
        </p>
        <MinutesInput
          label={`Minutes from ${name(from)} to ${name(to)}`}
          max={600}
          value={minutes}
          onChange={setMinutes}
        />
        <button type="submit" className="btn-small">
          Save
        </button>
        <Link to="/jobs" className="text-link">
          Or choose transit stops
        </Link>
      </form>
    </li>
  )
}
