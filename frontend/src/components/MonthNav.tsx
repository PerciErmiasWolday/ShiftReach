import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, chicagoToday, monthLabel, monthStart } from '../format'
import type { Week } from './WeekNav'

/** Moves the same date the week views use, so switching view keeps your place. */
export function MonthNav({ month, setStart }: { month: string; setStart: Week['setStart'] }) {
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        className="btn-icon bg-sky-pale"
        aria-label="Previous month"
        onClick={() => setStart(monthStart(addDays(month, -1)))}
      >
        <ChevronLeft size={22} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn-icon bg-sky-pale"
        aria-label="Next month"
        onClick={() => setStart(monthStart(addDays(month, 32)))}
      >
        <ChevronRight size={22} aria-hidden="true" />
      </button>
      <p className="px-3 font-semibold" aria-live="polite">
        {monthLabel(month)}
      </p>
      {month !== monthStart(chicagoToday()) && (
        <button
          type="button"
          className="text-link min-h-11"
          onClick={() => setStart(chicagoToday())}
        >
          This month
        </button>
      )}
    </div>
  )
}
