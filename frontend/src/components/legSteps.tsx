import type { Leg } from '../api'
import { duration, minutesBetween } from '../format'
import { RouteTag } from './RouteTag'

/** Turn-by-turn steps, as rows for a <Track>. */
export function legSteps(legs: Leg[]): Step[] {
  return legs.flatMap((leg) =>
    leg.route
      ? [
          {
            time: leg.departure,
            color: leg.route.color,
            text: (
              <>
                Board <RouteTag route={leg.route} />
                {leg.headsign && ` toward ${leg.headsign}`} at {leg.from_stop}
              </>
            ),
          },
          { time: leg.arrival, color: null, text: `Get off at ${leg.to_stop}` },
        ]
      : [
          {
            time: leg.departure,
            color: null,
            text: `Walk to ${leg.to_stop}, about ${duration(Math.max(1, minutesBetween(leg.departure, leg.arrival)))}`,
          },
        ],
  )
}

export interface Step {
  time: string
  /** Colour of the track to the next step. Null means on foot or waiting. */
  color: string | null
  text: React.ReactNode
  detail?: string
}
