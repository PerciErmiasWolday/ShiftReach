import { useEffect, useRef } from 'react'
import { clockText, dateLabel } from '../../format'
import type { Change } from '../../planner/types'

const when = (c: Change) =>
  `${dateLabel(c.date)}${c.start && c.end ? `, ${clockText(c.start)} to ${clockText(c.end)}` : ''}`

/** All events with one title: tick them together, or open the list and pick. */
export function ChangeGroup({
  title,
  changes,
  isTicked,
  onTick,
}: {
  title: string
  changes: Change[]
  isTicked: (change: Change) => boolean
  onTick: (changes: Change[], on: boolean) => void
}) {
  const all = useRef<HTMLInputElement>(null)
  const ticked = changes.filter(isTicked).length
  useEffect(() => {
    if (all.current) all.current.indeterminate = ticked > 0 && ticked < changes.length
  }, [ticked, changes.length])
  const [only] = changes
  if (!only) return null
  const notes = [...new Set(changes.flatMap((c) => c.notes))]
  return (
    <li className="border-b border-rule py-2">
      <label className="flex min-h-11 items-start gap-3 py-1">
        <input
          ref={all}
          type="checkbox"
          className="mt-0.5 h-5 w-5 shrink-0 accent-ink"
          checked={ticked === changes.length}
          onChange={(event) => onTick(changes, event.target.checked)}
        />
        <span className="font-semibold">
          {title}
          <span className="block font-normal">
            {changes.length === 1 ? when(only) : `${changes.length} events, first ${when(only)}`}
          </span>
        </span>
      </label>
      {(changes.length === 1 ? notes : notes.slice(0, 2)).map((note) => (
        <p key={note} className="pl-8 text-[0.9375rem] text-soft">
          {note}
        </p>
      ))}
      {changes.length > 1 && (
        <details className="pl-8">
          <summary className="w-fit cursor-pointer py-1.5 text-[0.9375rem]">
            Choose one by one
          </summary>
          <ul>
            {changes.map((c) => (
              <li key={c.key}>
                <label className="flex min-h-9 items-start gap-3 py-1.5 text-[0.9375rem]">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-5 w-5 shrink-0 accent-ink"
                    checked={isTicked(c)}
                    onChange={(event) => onTick([c], event.target.checked)}
                  />
                  <span>
                    {when(c)}
                    {c.notes.length > 0 && (
                      <span className="block text-soft">{c.notes.join(' ')}</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}
