import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { checkRideHome, type RideHome, type RideHomeRequest } from '../api'
import { OvertimeExplorer } from '../components/OvertimeExplorer'
import { clock, dateLabel, duration } from '../format'
import { noteCount } from '../testNotes'
import type { RideState } from './HomePage'

export function ResultsPage() {
  const state = useLocation().state as RideState | null
  if (!state) return <Navigate to="/commute" replace />
  return <Results state={state} />
}

function Results({ state }: { state: RideState }) {
  const { request } = state
  const result = useQuery({ queryKey: ['ride', request], queryFn: () => checkRideHome(request) })
  const outcome = result.isError
    ? 'failed'
    : result.data && (result.data.rides.length ? 'found' : 'none')
  useEffect(() => {
    if (outcome) noteCount(`trips_${outcome}`)
  }, [outcome])

  if (result.isPending)
    return (
      <p role="status" className="wrap pt-16 text-lg">
        Checking the schedule…
      </p>
    )
  if (result.isError)
    return (
      <div role="alert" className="wrap pt-16">
        <h1 className="headline text-6xl">We could not check this</h1>
        <p className="mt-4 max-w-2xl text-lg">{result.error.message}</p>
        <Link to="/commute" state={state} className="btn mt-6">
          Back to your answers
        </Link>
      </div>
    )

  const data = result.data
  const editState: RideState = { request, work: data.origin, home: data.destination }
  return (
    <>
      <title>Your ride home | ShiftRun</title>
      <header className={BAND[data.status]}>
        {data.feed.is_synthetic && (
          <p className="on-ink">
            <span className="wrap block py-3 font-medium">
              Demo: these stops and times are made up.
            </span>
          </p>
        )}
        <div className="wrap pb-10 pt-8 md:pt-12">
          <p className="font-medium">
            {state.isExample && 'Example: '}
            {data.origin.name} to {data.destination.name}, {dateLabel(request.work_date)}
          </p>
          <h1 className="headline mt-4 max-w-5xl text-[3.75rem] md:text-[6.5rem]">
            {HEADLINES[data.status]}
          </h1>
          <KeyTimes data={data} />
          <p className="mt-6 max-w-2xl text-lg leading-relaxed">{explain(data, request)}</p>
          <Link to="/commute" state={editState} className="text-link mt-4 inline-block py-2">
            Change your answers
          </Link>
        </div>
      </header>
      <div className="wrap">
        {data.scenarios.length > 0 && <OvertimeExplorer data={data} request={request} />}
        <Notes data={data} />
      </div>
    </>
  )
}

/** The band's colour repeats the answer; the headline always says it in words too. */
const BAND: Record<RideHome['status'], string> = {
  FEASIBLE: 'bg-sky',
  LIMITED_OPTIONS: 'bg-lamp',
  NO_RETURN_OPTION: 'on-ink',
  UNSUPPORTED_ROUTING: 'bg-sky-pale',
  OUTSIDE_DATA_COVERAGE: 'bg-sky-pale',
}

const HEADLINES: Record<RideHome['status'], string> = {
  FEASIBLE: 'You can get home after this shift.',
  LIMITED_OPTIONS: 'You can get home, but it’s tight.',
  NO_RETURN_OPTION: 'No scheduled ride home fits this shift.',
  UNSUPPORTED_ROUTING: 'This trip needs a transfer.',
  OUTSIDE_DATA_COVERAGE: 'We don’t have a schedule for that day.',
}

/** The times worth writing down. Shown only when there is a real cutoff. */
function KeyTimes({ data }: { data: RideHome }) {
  if (data.max_delay_minutes === null || data.reached_horizon || data.last_ride === null)
    return null
  const leaveBy = data.scenarios[data.max_delay_minutes]?.leaves_work
  const last = data.rides[data.last_ride]?.departure
  const next = data.problem?.next_departure
  const times = [
    ['Leave work by', leaveBy],
    ['Last ride that fits', last],
    ['Next ride after that', next],
  ] as const
  return (
    <dl className="mt-8 flex flex-wrap gap-x-12 gap-y-4 border-t-4 border-ink pt-4">
      {times.map(
        ([label, time]) =>
          time && (
            <div key={label}>
              <dt className="font-medium">{label}</dt>
              <dd className="font-display text-[2.75rem] font-black leading-tight">
                {clock(time)}
              </dd>
            </div>
          ),
      )}
    </dl>
  )
}

/** The one paragraph that matters most. Every number comes from the API's reply. */
function explain(data: RideHome, request: RideHomeRequest): string {
  if (data.status === 'UNSUPPORTED_ROUTING')
    return 'There may be a way home with a change. Change your answers to allow one.'
  if (data.status === 'OUTSIDE_DATA_COVERAGE')
    return `Pick a day from ${dateLabel(data.feed.valid_from)} to ${dateLabel(data.feed.valid_until)}.`

  const { problem } = data
  const after = () => {
    if (!problem?.next_departure || problem.next_wait_minutes === null)
      return 'No other ride leaves in the next 12 hours.'
    const next = clock(problem.next_departure)
    if (problem.code === 'MAXIMUM_COMMUTE_EXCEEDED')
      return `The next one leaves at ${next}, but gets you home past your ${duration(request.max_commute_minutes)} trip limit.`
    return `The next one leaves at ${next}, a ${duration(problem.next_wait_minutes)} wait. Your limit is ${duration(request.max_wait_minutes)}.`
  }

  if (data.max_delay_minutes === null) {
    if (!problem) return ''
    const missed = problem.missed_departure
      ? ` The last ride before that leaves at ${clock(problem.missed_departure)}, too early to catch.`
      : ''
    return `You would reach the stop at ${clock(problem.reaches_stop)}.${missed} ${after()}`
  }
  if (data.reached_horizon)
    return `Rides keep running for at least ${duration(data.checked_delay_minutes)} after your shift.`
  // KeyTimes above has the times. What it cannot show is that there is no next ride.
  const slack =
    data.max_delay_minutes === 0
      ? 'You need to leave on time.'
      : `You can stay up to ${duration(data.max_delay_minutes)} longer.`
  return problem?.next_departure ? slack : `${slack} ${after()}`
}

function Notes({ data }: { data: RideHome }) {
  return (
    <div className="mt-10 max-w-3xl space-y-1.5">
      {!data.feed.is_current && (
        <p className="font-medium text-signal">The schedule may be out of date.</p>
      )}
      {data.notes.map((note) => (
        <p key={note} className="font-medium">
          {note}
        </p>
      ))}
      <p className="text-soft">Scheduled times, not live.</p>
    </div>
  )
}
