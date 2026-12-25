import { chicagoToday, clock, dateLabel, money, weekStart } from '../format'
import { describe, troubleWith, WEEKDAYS } from '../planner/display'
import { usePlanner } from '../planner/store'
import type { Item } from '../planner/types'
import { useAnalysis } from '../planner/useAnalysis'
import { AnalysisProblem } from './AnalysisProblem'

/** Six weeks at a glance. Pay per day comes from the same calculation as everywhere else. */
export function MonthGrid({ month, onOpen }: { month: string; onOpen: (item: Item) => void }) {
  const { plan, week_starts } = usePlanner()
  const { data, error } = useAnalysis(weekStart(month, week_starts), 42)
  if (error) return <AnalysisProblem error={error} />
  if (!data) return <p className="text-lg">Working out your month…</p>
  const names = week_starts === 'monday' ? WEEKDAYS : [WEEKDAYS[6], ...WEEKDAYS.slice(0, 6)]
  return (
    <div>
      <div className="hidden grid-cols-7 border-b-4 border-ink md:grid" aria-hidden="true">
        {names.map((name) => (
          <span key={name} className="px-2 pb-1 font-semibold">
            {name}
          </span>
        ))}
      </div>
      <ol className="md:grid md:grid-cols-7">
        {data.dates.map((date, index) => {
          const items = data.items.filter((i) => i.date === date)
          const outside = date.slice(0, 7) !== month.slice(0, 7)
          const pay = data.earnings.by_day[index]
          return (
            <li
              key={date}
              className={`border-b border-rule py-2 md:min-h-28 md:border-r md:px-1.5 ${outside ? 'hidden bg-sky-pale md:block' : ''} ${items.length ? '' : 'hidden md:block'}`}
            >
              <h3 className="flex justify-between text-sm">
                <span
                  className={`font-semibold ${date === chicagoToday() ? 'bg-ink px-1.5 text-white' : ''}`}
                >
                  <span className="md:hidden">{dateLabel(date)}</span>
                  <span className="hidden md:inline" aria-hidden="true">
                    {Number(date.slice(8))}
                  </span>
                  <span className="sr-only">{dateLabel(date)}</span>
                </span>
                {pay && pay.minutes > 0 && <span>{money(pay.gross)}</span>}
              </h3>
              {items.map((item) => {
                const about = describe(
                  plan,
                  plan.commitments.find((c) => c.id === item.commitment_id),
                )
                const trouble = troubleWith(item, data)
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onOpen(item)}
                    className={`mt-1 block w-full border-2 px-1.5 py-1 text-left text-[0.8125rem] leading-tight ${trouble === 'Clash' ? 'border-signal' : 'border-ink'} ${item.firm ? '' : 'border-dashed'}`}
                    style={{ backgroundColor: about.color }}
                  >
                    <span className="block truncate font-semibold">{item.title}</span>
                    {clock(item.start)}
                    {about.status && `, ${about.status.toLowerCase()}`}
                    {trouble && <strong className="block">{trouble}</strong>}
                  </button>
                )
              })}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
