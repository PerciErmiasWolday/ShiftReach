import { clock, dateLabel, duration, money } from '../format'
import { describe, troubleWith } from '../planner/display'
import { RouteSummary } from './Legs'
import type { Analysis, Item, Journey, Plan } from '../planner/types'

/**
 * Days as a transit line: each commitment is a station, and the track between stations is the
 * travel. Works without a pointer, and is the default on phones.
 */
export function Agenda({
  data,
  plan,
  dates = data.dates,
  onOpen,
}: {
  data: Analysis
  plan: Plan
  dates?: string[]
  onOpen: (item: Item) => void
}) {
  return (
    <div className="space-y-9">
      {dates.map((date) => {
        const items = data.items.filter((i) => i.date === date)
        const pay = data.earnings.by_day[data.dates.indexOf(date)]
        return (
          <section key={date} aria-label={dateLabel(date, 0, 'long')}>
            <h3 className="flex items-baseline justify-between border-b-4 border-ink pb-1">
              <span className="font-display text-2xl font-black">{dateLabel(date, 0, 'long')}</span>
              {pay && pay.minutes > 0 && <span className="font-semibold">{money(pay.gross)}</span>}
            </h3>
            {items.length ? (
              <ol className="pt-3">
                {items.map((item) => (
                  <Stop key={item.key} item={item} data={data} plan={plan} onOpen={onOpen} />
                ))}
              </ol>
            ) : (
              <p className="pt-3 text-soft">Nothing planned.</p>
            )}
          </section>
        )
      })}
    </div>
  )
}

const Track = ({ children }: { children: React.ReactNode }) => (
  <p className="relative py-2 pl-9 text-[0.9375rem] text-soft">
    <span aria-hidden="true" className="hatch absolute inset-y-0 left-1.5 w-2" />
    {children}
  </p>
)

const HowLong = ({ trip }: { trip: Journey }) => (
  <>
    {duration(trip.minutes ?? 0)}
    {trip.legs.length ? (
      <>
        {' '}
        by <RouteSummary legs={trip.legs} />.
      </>
    ) : (
      ', your estimate.'
    )}
  </>
)

function Stop({
  item,
  data,
  plan,
  onOpen,
}: {
  item: Item
  data: Analysis
  plan: Plan
  onOpen: (item: Item) => void
}) {
  const about = describe(
    plan,
    plan.commitments.find((c) => c.id === item.commitment_id),
  )
  const trouble = troubleWith(item, data)
  // Of the trips that lead here, show the one from the commitment just before.
  const startOf = (j: Journey) => data.items.find((other) => other.key === j.from_key)?.start ?? ''
  const arriving = data.journeys
    .filter((j) => j.to_key === item.key)
    .sort((a, b) => startOf(b).localeCompare(startOf(a)))[0]
  // Only after the last commitment listed, even if what follows is an optional shift.
  const goesOn = data.journeys.some((j) => j.from_key === item.key && j.to_key !== null)
  const goingHome = goesOn
    ? undefined
    : data.journeys.find((j) => j.from_key === item.key && j.to_key === null)
  const placeName = (id: string) => plan.locations.find((l) => l.id === id)?.name ?? ''

  return (
    <li>
      {arriving && arriving.minutes !== 0 && (
        <Track>
          {arriving.leave_by && arriving.minutes !== null ? (
            <>
              Leave {placeName(arriving.from_location)} by {clock(arriving.leave_by)}.{' '}
              <HowLong trip={arriving} />
            </>
          ) : (
            `Travel time from ${placeName(arriving.from_location)} is not set.`
          )}
        </Track>
      )}
      <button
        type="button"
        onClick={() => onOpen(item)}
        className="relative grid w-full grid-cols-[1fr_auto] gap-x-4 py-2 pl-9 text-left hover:bg-sky-pale"
      >
        <span
          aria-hidden="true"
          className={`absolute left-0 top-2.5 h-5 w-5 rounded-full border-[5px] ${trouble === 'Clash' ? 'border-signal' : 'border-ink'}`}
          style={{ backgroundColor: about.color }}
        />
        <span>
          <span className="font-semibold">{item.title}</span>
          <span className="block">
            {clock(item.start)} to {clock(item.end)}
          </span>
          <span className="block text-[0.9375rem] text-soft">
            {[about.status, about.detail, about.place].filter(Boolean).join(', ')}
          </span>
        </span>
        <span className="text-right">
          {item.gross !== null && (
            <span className={item.firm ? 'font-semibold' : 'text-soft'}>{money(item.gross)}</span>
          )}
          {trouble && (
            <span
              className={`mt-0.5 block px-2 text-sm font-semibold ${trouble === 'Clash' ? 'bg-signal text-white' : 'bg-lamp'}`}
            >
              {trouble}
            </span>
          )}
        </span>
      </button>
      {goingHome?.arrive && item.firm && (
        <Track>
          Home by {clock(goingHome.arrive)}. <HowLong trip={goingHome} />
        </Track>
      )}
    </li>
  )
}
