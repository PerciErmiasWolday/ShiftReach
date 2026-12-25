import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, chicagoToday, dateLabel, weekStart } from '../format'
import { usePlanner } from '../planner/store'

export interface Week {
  start: string
  setStart: (date: string) => void
}

export function WeekNav({ start, setStart }: Week) {
  const { week_starts } = usePlanner()
  const current = weekStart(chicagoToday(), week_starts)
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        className="btn-icon bg-sky-pale"
        aria-label="Previous week"
        onClick={() => setStart(addDays(start, -7))}
      >
        <ChevronLeft size={22} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn-icon bg-sky-pale"
        aria-label="Next week"
        onClick={() => setStart(addDays(start, 7))}
      >
        <ChevronRight size={22} aria-hidden="true" />
      </button>
      <p className="px-3 font-semibold" aria-live="polite">
        {dateLabel(start)} to {dateLabel(start, 6)}
      </p>
      {start !== current && (
        <button type="button" className="text-link min-h-11" onClick={() => setStart(current)}>
          This week
        </button>
      )}
    </div>
  )
}
