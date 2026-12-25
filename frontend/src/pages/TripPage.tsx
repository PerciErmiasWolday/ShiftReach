import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { searchJourneys, type JourneyOption, type Place } from '../api'
import { CommuteTabs } from '../components/Tabs'
import { Field } from '../components/Field'
import { RouteSummary, Track } from '../components/Legs'
import { legSteps } from '../components/legSteps'
import { StopPicker } from '../components/StopPicker'
import { chicagoToday, clock, duration, minutesBetween } from '../format'
import { usePlanner } from '../planner/store'
import { noteCount } from '../testNotes'

export function TripPage() {
  const { plan } = usePlanner()
  const [from, setFrom] = useState<Place | null>(null)
  const [to, setTo] = useState<Place | null>(null)
  const [date, setDate] = useState(chicagoToday)
  const [time, setTime] = useState('09:00')
  const [arriveBy, setArriveBy] = useState(true)
  const [tried, setTried] = useState(false)
  const search = useMutation({
    mutationFn: searchJourneys,
    onSuccess: ({ journeys }) => noteCount(journeys.length ? 'trips_found' : 'trips_none'),
    onError: () => noteCount('trips_failed'),
  })
  const missing = (stop: Place | null) =>
    tried && !stop ? 'Pick a stop from the list.' : undefined

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (from && to)
      search.mutate({
        from_place_id: from.place_id,
        to_place_id: to.place_id,
        date,
        time,
        arrive_by: arriveBy,
        max_transfers: plan.settings.max_transfers,
        step_free: plan.settings.step_free,
      })
  }

  return (
    <>
      <title>Plan a trip | ShiftRun</title>
      <CommuteTabs />
      <form onSubmit={submit} className="wrap pt-8" aria-label="Plan a trip">
        <h1 className="headline mb-6 text-5xl">Plan a trip</h1>
        <div className="grid gap-x-10 gap-y-3 md:grid-cols-2">
          <StopPicker label="From" value={from} onChange={setFrom} error={missing(from)} />
          <StopPicker label="To" value={to} onChange={setTo} error={missing(to)} />
        </div>
        <div className="mt-3 grid items-end gap-x-10 gap-y-4 sm:grid-cols-3 xl:grid-cols-[1fr_1fr_1fr_auto]">
          <Field label="When">
            <select
              className="field"
              value={arriveBy ? 'arrive' : 'leave'}
              onChange={(event) => setArriveBy(event.target.value === 'arrive')}
            >
              <option value="arrive">Arrive by</option>
              <option value="leave">Leave at</option>
            </select>
          </Field>
          <Field label="Day">
            <input
              type="date"
              className="field"
              required
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </Field>
          <Field label="Time">
            <input
              type="time"
              className="field"
              required
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </Field>
          <button type="submit" className="btn" disabled={search.isPending}>
            {search.isPending ? 'Searching…' : 'Find trips'}
          </button>
        </div>
      </form>
      <section className="wrap mt-10" aria-live="polite" aria-label="Trips">
        {search.isError && (
          <p role="alert" className="font-medium text-signal">
            {search.error.message}
          </p>
        )}
        {search.data?.journeys.length === 0 && (
          <p className="text-lg">
            {plan.settings.step_free
              ? 'No step-free trip found around that time with your limit on changes. Another stop nearby may be step-free.'
              : 'No scheduled trip found around that time with your limit on changes. You can raise the limit in Settings.'}
          </p>
        )}
        <ul className="grid items-start gap-6 lg:grid-cols-2">
          {search.data?.journeys.map((journey) => (
            <Option key={`${journey.transfers} ${journey.departure}`} journey={journey} />
          ))}
        </ul>
        {!!search.data?.journeys.length && (
          <p className="mt-6 max-w-2xl text-soft">
            From the published schedule, stop to stop. Your walks to the first stop and from the
            last one are not included. Rides can run late or be cancelled.
            {plan.settings.step_free &&
              ' These use only stops and vehicles marked step-free. An elevator may still be out of service, so check with CTA before you leave.'}
          </p>
        )}
      </section>
    </>
  )
}

function changesText(journey: JourneyOption) {
  if (journey.legs.every((leg) => !leg.route)) return 'on foot'
  if (journey.transfers === 0) return 'no changes'
  return `${journey.transfers} ${journey.transfers === 1 ? 'change' : 'changes'}`
}

const Option = ({ journey }: { journey: JourneyOption }) => (
  <li className="border-2 border-ink">
    <div className="border-b-2 border-ink bg-sky px-4 py-3">
      <h2 className="font-display text-3xl font-black leading-tight">
        {clock(journey.departure)} to {clock(journey.arrival)}
      </h2>
      <p>
        {duration(minutesBetween(journey.departure, journey.arrival))}, {changesText(journey)}{' '}
        <RouteSummary legs={journey.legs} />
      </p>
    </div>
    <div className="px-4 py-4">
      <Track steps={legSteps(journey.legs)} />
    </div>
  </li>
)
