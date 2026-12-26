import { AlertTriangle, Plus } from 'lucide-react'
import { chicagoToday, dateLabel, minuteLabel, money } from '../format'
import { describe, troubleWith } from '../planner/display'
import { layOut, type Block } from '../planner/layout'
import type { Analysis, Item, Plan } from '../planner/types'

const HOUR = 48 // pixels

export function WeekGrid({
  data,
  plan,
  onOpen,
  onAdd,
}: {
  data: Analysis
  plan: Plan
  onOpen: (item: Item) => void
  onAdd: (date: string, start?: string) => void
}) {
  const parts = data.items.flatMap((i) => i.parts.filter((p) => data.dates.includes(p.date)))
  const first = Math.floor(Math.min(8 * 60, ...parts.map((p) => p.start_minute)) / 60)
  const last = Math.ceil(Math.max(20 * 60, ...parts.map((p) => p.end_minute)) / 60)
  const hours = Array.from({ length: last - first }, (_, i) => first + i)
  const today = chicagoToday()

  return (
    // Focusable so keyboard users can scroll it sideways on narrow screens.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="overflow-x-auto" role="region" aria-label="Week, scrolls sideways" tabIndex={0}>
      <div className="grid min-w-[56rem] grid-cols-[3.5rem_repeat(7,1fr)]">
        <span />
        {data.dates.map((date, i) => {
          const pay = data.earnings.by_day[i]
          return (
            <div
              key={date}
              className={`flex items-start justify-between border-b-4 border-l border-l-rule border-b-ink px-2 pb-2 pt-1 ${
                date === today ? 'bg-lamp' : ''
              }`}
            >
              <h3>
                <span className="block whitespace-nowrap font-display text-xl font-black leading-tight">
                  {dateLabel(date)}
                </span>
                <span className="text-sm">
                  {pay && pay.minutes > 0 ? money(pay.gross) : 'No paid work'}
                </span>
              </h3>
              <button
                type="button"
                className="btn-icon -mr-1.5 h-8 w-7"
                aria-label={`Add on ${dateLabel(date, 0, 'long')}`}
                onClick={() => onAdd(date)}
              >
                <Plus size={18} aria-hidden="true" />
              </button>
            </div>
          )
        })}
        <div className="relative" style={{ height: hours.length * HOUR }} aria-hidden="true">
          {hours.slice(1).map((hour) => (
            <span
              key={hour}
              className="absolute right-2 -translate-y-1/2 whitespace-nowrap text-xs text-soft"
              style={{ top: (hour - first) * HOUR }}
            >
              {minuteLabel(hour * 60)}
            </span>
          ))}
        </div>
        {data.dates.map((date) => (
          // A shortcut for the mouse. The Add button above does the same from the keyboard.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div
            key={date}
            className="hours relative border-l border-rule"
            style={{ height: hours.length * HOUR, backgroundSize: `100% ${HOUR}px` }}
            onClick={(event) => {
              if (event.target !== event.currentTarget) return
              const y = event.clientY - event.currentTarget.getBoundingClientRect().top
              const hour = Math.min(23, first + Math.floor(y / HOUR))
              onAdd(date, `${String(hour).padStart(2, '0')}:00`)
            }}
          >
            {layOut(data.items, date).map((block) => (
              <EventBlock
                key={block.item.key}
                block={block}
                top={((block.start - first * 60) / 60) * HOUR}
                data={data}
                plan={plan}
                onOpen={onOpen}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function EventBlock({
  block,
  top,
  data,
  plan,
  onOpen,
}: {
  block: Block
  top: number
  data: Analysis
  plan: Plan
  onOpen: (item: Item) => void
}) {
  const { item, start, end, lane, lanes } = block
  const about = describe(
    plan,
    plan.commitments.find((c) => c.id === item.commitment_id),
  )
  const trouble = troubleWith(item, data)
  const height = Math.max(((end - start) / 60) * HOUR, 26)
  const times = `${minuteLabel(start)} to ${minuteLabel(end)}`
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className={`absolute flex flex-col justify-start overflow-hidden border-2 px-1.5 py-0.5 text-left text-xs leading-tight hover:z-[1] hover:ring-2 hover:ring-ink ${
        trouble === 'Clash' ? 'border-signal' : 'border-ink'
      } ${item.firm ? '' : 'border-dashed'}`}
      style={{
        top,
        height,
        left: `calc(${(lane / lanes) * 100}% + 2px)`,
        width: `calc(${100 / lanes}% - 4px)`,
        // Optional shifts stay white with a strip of the job's colour, so they read as undecided.
        background: item.firm
          ? about.color
          : `linear-gradient(to right, ${about.color} 6px, #fff 6px)`,
        paddingLeft: item.firm ? undefined : 11,
      }}
    >
      <span className="flex items-start justify-between gap-1 font-semibold">
        <span className="truncate">{item.title}</span>
        {trouble && (
          <AlertTriangle
            size={14}
            aria-hidden="true"
            className={`shrink-0 ${trouble === 'Clash' ? 'text-signal' : ''}`}
          />
        )}
      </span>
      {/* Short blocks hide lines from view, but screen readers always get the full text. */}
      <span className={height > 34 ? 'block truncate' : 'sr-only'}>{times}</span>
      <span className={height > 60 ? 'block truncate' : 'sr-only'}>
        {about.status ? `${about.status}: ` : ''}
        {about.detail}
      </span>
      {about.place && (
        <span className={height > 80 ? 'block truncate' : 'sr-only'}>{about.place}</span>
      )}
      {trouble && <span className="sr-only">{trouble}</span>}
    </button>
  )
}
