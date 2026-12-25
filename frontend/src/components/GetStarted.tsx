import { useState } from 'react'
import { Link } from 'react-router-dom'
import { readNote, writeNote } from '../device'
import { lastCopy } from '../planner/backup'
import { usePlanner } from '../planner/store'
import type { Plan } from '../planner/types'

interface Step {
  done: boolean
  to: string
  title: string
  why: string
}

const steps = (plan: Plan): Step[] => [
  {
    done: plan.employers.length > 0,
    to: '/jobs',
    title: 'Add a job and its hourly pay',
    why: 'Pay is worked out from this.',
  },
  {
    done:
      Boolean(plan.settings.home_location_id) &&
      (plan.travel_times.length > 0 || plan.locations.filter((l) => l.place_id).length > 1),
    to: '/jobs#places',
    title: 'Say where you live and work',
    why: 'Pick the nearest stop for each, and travel is checked against the CTA schedule. Or enter your own time.',
  },
  {
    done: plan.commitments.some((c) => c.kind === 'shift'),
    to: '/schedule',
    title: 'Add your shifts',
    why: 'Type them in, or import a calendar.',
  },
  {
    done: plan.employers.length > 1 || plan.commitments.some((c) => c.kind === 'class'),
    to: '/schedule',
    title: 'Add your classes, or another job',
    why: 'Now ShiftRun can find what clashes.',
  },
  {
    done: Boolean(lastCopy()?.copied),
    to: '/settings#data',
    title: 'Download a copy',
    why: 'Your schedule is only in this browser.',
  },
]

/** The first steps, ticked off as they are done. Goes away when finished or dismissed. */
export function GetStarted() {
  const { plan, is_sample } = usePlanner()
  const [hidden, setHidden] = useState(() => readNote<boolean>('getstarted') === true)
  const all = steps(plan)
  if (hidden || is_sample || all.every((s) => s.done)) return null
  const next = all.find((s) => !s.done)
  return (
    <section aria-labelledby="get-started">
      <div className="flex flex-wrap items-end justify-between gap-x-6">
        <h2 id="get-started" className="subhead">
          Get started
        </h2>
        <button
          type="button"
          className="text-link min-h-11"
          onClick={() => {
            writeNote('getstarted', true)
            setHidden(true)
          }}
        >
          Hide this
        </button>
      </div>
      <ol className="mt-3 border-t-4 border-ink">
        {all.map((step, i) => (
          <li
            key={step.title}
            className={`flex items-center gap-4 border-b border-rule px-3 py-2.5 ${step === next ? 'bg-lamp' : ''}`}
          >
            <span
              className="w-7 shrink-0 font-display text-3xl font-black leading-none"
              aria-hidden="true"
            >
              {step.done ? '✓' : i + 1}
            </span>
            <span>
              {step.done ? (
                <span className="text-soft">
                  {step.title}
                  <span className="sr-only">, done</span>
                </span>
              ) : (
                <>
                  <Link to={step.to} className="text-link inline-block py-0.5">
                    {step.title}
                  </Link>
                  <span className="block">{step.why}</span>
                </>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
