import { Fragment } from 'react'
import type { Leg } from '../api'
import { clock } from '../format'
import type { Step } from './legSteps'
import { RouteTag } from './RouteTag'

/** "Blue Line, then Bus 60": the vehicles only, for one line of text. */
export const RouteSummary = ({ legs }: { legs: Leg[] }) => {
  const rides = legs.filter((leg) => leg.route)
  return rides.map((leg, i) => (
    <Fragment key={leg.departure}>
      {i > 0 && ', then '}
      {leg.route && <RouteTag route={leg.route} />}
    </Fragment>
  ))
}

/** A journey as a vertical transit line, in the routes' own colours. */
export const Track = ({ steps }: { steps: Step[] }) => (
  <ol>
    {steps.map((step, index) => (
      <li key={index} className="relative grid grid-cols-[5rem_1fr] gap-3 pb-5 pl-9 last:pb-0">
        {index < steps.length - 1 && (
          <span
            aria-hidden="true"
            className={`absolute left-1.5 top-3 h-full w-2 ${step.color ? '' : 'hatch'}`}
            style={step.color ? { backgroundColor: step.color } : undefined}
          />
        )}
        <span
          aria-hidden="true"
          className="absolute left-0 top-0.5 h-5 w-5 rounded-full border-[5px] border-ink bg-white"
        />
        <span className="font-semibold">{clock(step.time)}</span>
        <span>
          {step.text}
          {step.detail && <span className="block text-sm text-soft">{step.detail}</span>}
        </span>
      </li>
    ))}
  </ol>
)
