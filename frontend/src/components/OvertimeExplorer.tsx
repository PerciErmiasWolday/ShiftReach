import { useState, type CSSProperties } from 'react'
import type { Ride, RideHome, RideHomeRequest, Scenario } from '../api'
import { clock, duration } from '../format'
import { RouteTag } from './RouteTag'

const STEPS = [0, 5, 10, 15, 20, 30, 45, 60]

/**
 * "What if I leave late?" The API already answered this for every minute, so moving the slider
 * only looks up a row. No request is sent and nothing is recalculated here.
 */
export function OvertimeExplorer({ data, request }: { data: RideHome; request: RideHomeRequest }) {
  const cutoff = data.max_delay_minutes
  // Leave room to see what happens past the cutoff.
  const max =
    cutoff === null || data.reached_horizon ? 120 : cutoff <= 40 ? 60 : cutoff <= 100 ? 120 : 240
  // How much of the slider is drawn solid: the part where you still get home.
  const solid = data.reached_horizon ? 1 : cutoff === null ? 0 : cutoff / max
  const [delay, setDelay] = useState(0)
  const scenario = data.scenarios[delay]
  if (!scenario) return null
  const ride = scenario.ride === null ? undefined : data.rides[scenario.ride]

  return (
    <>
      <section aria-labelledby="late" className="mt-14">
        <h2 id="late" className="subhead">
          What if you leave late?
        </h2>
        <div className="mt-6 grid gap-10 lg:grid-cols-[1.5fr_1fr] lg:gap-16">
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="delay" className="font-semibold">
                Time you stay after closing up
              </label>
              <output
                htmlFor="delay"
                className="whitespace-nowrap font-display text-[2.75rem] font-black leading-none"
              >
                {delay === 0 ? 'On time' : `+${duration(delay)}`}
              </output>
            </div>
            <input
              id="delay"
              type="range"
              min={0}
              max={max}
              value={delay}
              onChange={(event) => setDelay(event.target.valueAsNumber)}
              aria-valuetext={`${delay} minutes late: ${ride ? `home by ${clock(ride.home_at)}` : 'no ride fits'}`}
              style={{ '--cut': solid } as CSSProperties}
              className="line-slider mt-2"
            />
            <div className="mt-2 flex flex-wrap gap-0.5">
              {[0, 5, 10, 15, 30, 60].map((step) => (
                <button
                  key={step}
                  type="button"
                  aria-pressed={delay === step}
                  onClick={() => setDelay(step)}
                  className={`min-h-11 px-4 text-sm font-semibold ${
                    delay === step ? 'bg-ink text-white' : 'bg-sky-pale hover:bg-sky'
                  }`}
                >
                  {step === 0 ? 'On time' : `+${step} min`}
                </button>
              ))}
            </div>
            <EveningStrip data={data} scenario={scenario} max={max} />
          </div>
          <div aria-live="polite">
            {ride ? (
              <Journey scenario={scenario} ride={ride} />
            ) : (
              <NoRide data={data} scenario={scenario} request={request} />
            )}
          </div>
        </div>
      </section>
      <DelayTable data={data} />
    </>
  )
}

/** The evening drawn to scale: walking time, and each departure as caught or missed. */
function EveningStrip({
  data,
  scenario,
  max,
}: {
  data: RideHome
  scenario: Scenario
  max: number
}) {
  const first = data.scenarios[0]
  const final = data.scenarios[max]
  if (!first || !final) return null
  const start = Date.parse(first.leaves_work) - 10 * 60_000
  const end = Date.parse(final.reaches_stop) + 30 * 60_000
  const at = (iso: string) => ((Date.parse(iso) - start) / (end - start)) * 100
  const visible = data.rides.filter((r) => at(r.departure) >= 0 && at(r.departure) <= 100)
  const last = data.last_ride === null ? undefined : data.rides[data.last_ride]
  const chosen = scenario.ride === null ? undefined : data.rides[scenario.ride]
  const leave = at(scenario.leaves_work)
  const reach = at(scenario.reaches_stop)

  return (
    <div className="mt-8" aria-hidden="true">
      <div className="relative h-24">
        <div className="absolute inset-x-0 top-[2.875rem] h-1 bg-rule" />
        <div
          className="absolute hatch z-[1] top-[2.375rem] h-5 border-2 border-ink bg-white"
          style={{ left: `${leave}%`, width: `max(0.75rem, ${reach - leave}%)` }}
        />
        <p
          className="absolute top-2 whitespace-nowrap text-sm font-semibold"
          style={leave > 70 ? { right: `${100 - reach}%` } : { left: `${leave}%` }}
        >
          Leave {clock(scenario.leaves_work)}
        </p>
        {visible.map((ride) => {
          const caught = Date.parse(ride.departure) >= Date.parse(scenario.reaches_stop)
          return (
            <span
              key={ride.departure + ride.from_stop + ride.route.label}
              className={`absolute top-12 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                ride === chosen
                  ? 'z-[1] h-7 w-7 border-[6px] border-ink bg-lamp'
                  : caught
                    ? 'h-4 w-4 border-4 border-ink bg-white'
                    : 'h-3 w-3 bg-rule'
              }`}
              style={{ left: `${at(ride.departure)}%` }}
            />
          )
        })}
        {last && !data.reached_horizon && at(last.departure) <= 100 && (
          <p
            className="absolute top-[4.25rem] whitespace-nowrap text-sm font-semibold text-signal"
            style={
              at(last.departure) > 60
                ? { right: `${100 - at(last.departure)}%` }
                : { left: `${at(last.departure)}%` }
            }
          >
            Last that fits {clock(last.departure)}
          </p>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-soft">
        <li className="flex items-center gap-1.5">
          <span className="hatch h-3.5 w-6 border-2 border-ink" /> Walking to the stop
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-4 w-4 rounded-full border-4 border-ink" /> Still to come
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-rule" /> Already gone
        </li>
      </ul>
    </div>
  )
}

function Journey({ scenario, ride }: { scenario: Scenario; ride: Ride }) {
  const steps = [
    [scenario.leaves_work, 'Leave work', null],
    [
      scenario.reaches_stop,
      `Reach ${ride.from_stop}`,
      `Wait ${duration(scenario.wait_minutes ?? 0)}`,
    ],
    [ride.departure, null, null],
    [ride.arrival, `Get off at ${ride.to_stop}`, null],
    [ride.home_at, 'Home', `${duration(scenario.total_minutes ?? 0)} after leaving work`],
  ] as const
  return (
    <>
      <p className="font-semibold">Home by</p>
      <p className="font-display text-[5rem] font-black leading-none">{clock(ride.home_at)}</p>
      <ol className="mt-5">
        {steps.map(([time, title, detail], index) => (
          <li key={index} className="relative grid grid-cols-[5rem_1fr] gap-3 pb-5 pl-9 last:pb-0">
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute left-1.5 top-3 h-full w-2 ${index === 2 ? '' : 'hatch'}`}
                style={index === 2 ? { backgroundColor: ride.route.color } : undefined}
              />
            )}
            <span
              aria-hidden="true"
              className="absolute left-0 top-0.5 h-5 w-5 rounded-full border-[5px] border-ink bg-white"
            />
            <span className="font-semibold">{clock(time)}</span>
            <span>
              {title ?? (
                <>
                  Board <RouteTag route={ride.route} />
                  {ride.headsign && ` toward ${ride.headsign}`}
                </>
              )}
              {detail && <span className="block text-sm text-soft">{detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-5 text-sm text-soft">
        {scenario.option_count === 1
          ? 'This is the only ride within your limits.'
          : `${scenario.option_count} rides are within your limits. This one gets you home first.`}
      </p>
    </>
  )
}

function NoRide({
  data,
  scenario,
  request,
}: {
  data: RideHome
  scenario: Scenario
  request: RideHomeRequest
}) {
  const reach = Date.parse(scenario.reaches_stop)
  const margin = reach + request.boarding_buffer_minutes * 60_000
  const tooClose = data.rides.find(
    (r) => Date.parse(r.departure) >= reach && Date.parse(r.departure) < margin,
  )
  const next = data.rides.find((r) => Date.parse(r.departure) >= margin)
  return (
    <div className="on-ink p-6">
      <p className="headline text-[3.5rem]">No ride fits</p>
      <p className="mt-3 leading-relaxed">
        You would reach the stop at {clock(scenario.reaches_stop)}.{' '}
        {tooClose &&
          `The ${clock(tooClose.departure)} ride leaves less than ${request.boarding_buffer_minutes} min later, too close to count on. `}
        {next
          ? `The next direct ride leaves at ${clock(next.departure)}, which is outside your limits.`
          : 'No other direct ride is scheduled for hours after that.'}{' '}
        You would need another way home.
      </p>
    </div>
  )
}

function DelayTable({ data }: { data: RideHome }) {
  const cutoff = data.max_delay_minutes
  // Always include the last minute that works and the first that does not.
  const extra = cutoff === null || data.reached_horizon ? [] : [cutoff, cutoff + 1]
  const delays = [...new Set([...STEPS, ...extra])].sort((a, b) => a - b)
  return (
    <section aria-labelledby="table-title" className="mt-14">
      <h2 id="table-title" className="subhead">
        If you leave later
      </h2>
      {extra.length > 0 && (
        <p className="mt-3">
          Below the red line, you have missed the last ride that fits your limits.
        </p>
      )}
      {/* Focusable so keyboard users can scroll it sideways on a phone. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-tabindex */}
      <div
        className="mt-4 overflow-x-auto"
        role="region"
        aria-label="Table, scrolls sideways"
        tabIndex={0}
      >
        <table className="w-full whitespace-nowrap text-left">
          <thead>
            <tr className="border-b-8 border-ink text-sm">
              {['Leave work', 'Ride leaves', 'Wait', 'Home by', 'Options', 'Result'].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {delays.map((delay) => {
              const s = data.scenarios[delay]
              if (!s) return null
              const ride = s.ride === null ? undefined : data.rides[s.ride]
              return (
                <tr
                  key={delay}
                  className={`odd:bg-sky-pale ${
                    delay === cutoff && !data.reached_horizon ? 'border-b-4 border-signal' : ''
                  }`}
                >
                  <th scope="row" className="px-3 py-3 font-semibold">
                    {clock(s.leaves_work)}{' '}
                    <span className="font-normal text-soft">
                      {delay === 0 ? 'on time' : `+${duration(delay)}`}
                    </span>
                  </th>
                  <td className="px-3 py-3">{ride ? clock(ride.departure) : 'None'}</td>
                  <td className="px-3 py-3">
                    {s.wait_minutes === null ? '' : duration(s.wait_minutes)}
                  </td>
                  <td className="px-3 py-3">{ride ? clock(ride.home_at) : ''}</td>
                  <td className="px-3 py-3">{s.option_count}</td>
                  <td className="px-3 py-3 font-semibold">
                    {!ride ? (
                      <span className="bg-ink px-2 py-1 text-white">No ride</span>
                    ) : s.option_count === 1 ? (
                      <span className="bg-lamp px-2 py-1">Only one</span>
                    ) : (
                      'Works'
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
