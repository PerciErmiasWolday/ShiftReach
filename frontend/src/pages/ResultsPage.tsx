import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { checkRideHome, type RideHome, type RideHomeRequest } from '../api'
import { OvertimeExplorer } from '../components/OvertimeExplorer'
import { clock, dateLabel, day, duration } from '../format'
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
              Demo network: these stops and times are made up, not real service.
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
        <Assumptions data={data} request={request} />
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
    return (
      'No single bus or train goes from your work stop to your home stop on any day in this ' +
      'schedule. You asked for direct rides only, so there may well be a way home with a ' +
      'change. Change your answers to allow one.'
    )
  if (data.status === 'OUTSIDE_DATA_COVERAGE')
    return (
      `The loaded schedule covers ${dateLabel(data.feed.valid_from)} to ` +
      `${dateLabel(data.feed.valid_until)}. Pick a day in that range.`
    )

  const { problem } = data
  const after = () => {
    if (!problem?.next_departure || problem.next_wait_minutes === null)
      return 'No other ride leaves in the following 12 hours.'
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
    return (
      `Rides keep running all through the ${duration(data.checked_delay_minutes)} after ` +
      'your shift that we checked, so staying late should not strand you.'
    )
  const last = data.last_ride === null ? undefined : data.rides[data.last_ride]
  const slack =
    data.max_delay_minutes === 0
      ? 'You need to leave on time.'
      : `You can leave work up to ${duration(data.max_delay_minutes)} later than planned and still get a ride.`
  return `${slack} The last one that fits leaves at ${last ? clock(last.departure) : ''}. ${after()}`
}

function Assumptions({ data, request }: { data: RideHome; request: RideHomeRequest }) {
  return (
    <section className="mt-16 max-w-3xl leading-relaxed">
      <h2 className="subhead">What this is based on</h2>
      <ul className="mt-4 list-[square] space-y-1.5 pl-5">
        <li>
          Your answers: shift ends {day(data.shift_end)} at {clock(data.shift_end)},{' '}
          {request.closing_minutes} min closing up, {request.walk_to_stop_minutes} min walk to the
          stop, {request.boarding_buffer_minutes} min to spare before boarding, and{' '}
          {request.walk_home_minutes} min walk home.
        </li>
        <li>
          The published schedule, imported {day(data.feed.retrieved_at)}. It is not live: rides can
          run late or be cancelled.
        </li>
        <li>
          {request.max_transfers
            ? `Direct rides first. Where those leave a gap, trips with up to ${request.max_transfers} ${request.max_transfers === 1 ? 'change' : 'changes'} are used, with at least 2 min for each change. Walks between stops are estimates.`
            : 'Direct rides only.'}
        </li>
        {!data.feed.is_current && (
          <li className="font-medium text-signal">
            The loaded schedule does not cover today, so it may be out of date.
          </li>
        )}
        {data.notes.map((note) => (
          <li key={note} className="font-medium">
            {note}
          </li>
        ))}
      </ul>
    </section>
  )
}
