import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { getExample, getFeed, type Place, type RideHomeRequest } from '../api'
import { CommuteTabs } from '../components/Tabs'
import { StopPicker } from '../components/StopPicker'
import { TrainScene } from '../components/TrainScene'
import { chicagoToday, dateLabel } from '../format'
import { usePlanner } from '../planner/store'

/** Passed between pages in memory, never in the URL: it holds where someone lives and works. */
export interface RideState {
  request: RideHomeRequest
  work?: Place
  home?: Place
  isExample?: boolean
}

const PREFERENCES = [
  ['closing_minutes', 'Minutes to close up after the shift', 0, 120],
  ['walk_to_stop_minutes', 'Walk from work to the stop', 0, 60],
  ['walk_home_minutes', 'Walk from the stop to home', 0, 60],
  ['max_wait_minutes', 'Longest wait you would accept', 1, 180],
  ['max_commute_minutes', 'Longest trip home, door to door', 5, 300],
  ['max_transfers', 'Most changes on the way', 0, 3],
] as const

type Preferences = Record<(typeof PREFERENCES)[number][0], number>

const DEFAULTS: Preferences = {
  closing_minutes: 10,
  walk_to_stop_minutes: 5,
  walk_home_minutes: 5,
  max_wait_minutes: 45,
  max_commute_minutes: 90,
  max_transfers: 2,
}

export function HomePage() {
  return (
    <>
      <title>Check a ride home | ShiftRun</title>
      <CommuteTabs />
      <section className="overflow-hidden bg-sky">
        <div className="wrap pt-8">
          <h1 className="headline text-[3.5rem] md:text-[5.5rem]">
            Can you get home after your shift?
          </h1>
          <p className="mt-4 max-w-md text-lg leading-snug md:max-w-none md:text-xl">
            See the last ride that works, and exactly how late you can leave before you miss it.
          </p>
        </div>
        <TrainScene className="-ml-36 mt-4 block h-52 w-[calc(100%+9rem)] max-w-none md:ml-0 md:mt-0 md:h-auto md:w-full" />
      </section>
      <RideForm />
      <Explainer />
    </>
  )
}

function RideForm() {
  const navigate = useNavigate()
  const { plan } = usePlanner()
  const previous = useLocation().state as RideState | null
  const feed = useQuery({ queryKey: ['feed'], queryFn: getFeed })

  const [work, setWork] = useState<Place | null>(previous?.work ?? null)
  const [home, setHome] = useState<Place | null>(previous?.home ?? null)
  const [date, setDate] = useState(previous?.request.work_date ?? chicagoToday())
  const [end, setEnd] = useState(previous?.request.shift_end.slice(0, 5) ?? '23:00')
  const [nextDay, setNextDay] = useState(previous?.request.ends_next_day ?? false)
  const [preferences, setPreferences] = useState<Preferences>(() =>
    previous
      ? (Object.fromEntries(PREFERENCES.map(([k]) => [k, previous.request[k]])) as Preferences)
      : DEFAULTS,
  )
  const [submitted, setSubmitted] = useState(false)

  const example = useMutation({
    mutationFn: getExample,
    onSuccess: (request) =>
      navigate('/results', {
        state: {
          request: { ...request, step_free: plan.settings.step_free },
          isExample: true,
        } satisfies RideState,
      }),
  })

  const sameStop = work !== null && work.place_id === home?.place_id
  const morning = end !== '' && end < '12:00'

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (!work || !home || sameStop || !date || !end) return
    const request: RideHomeRequest = {
      work_place_id: work.place_id,
      home_place_id: home.place_id,
      work_date: date,
      shift_end: end,
      ends_next_day: morning && nextDay,
      boarding_buffer_minutes: 2,
      step_free: plan.settings.step_free,
      ...preferences,
    }
    navigate('/results', { state: { request, work, home } satisfies RideState })
  }

  return (
    <form onSubmit={submit} aria-label="Check my ride home" className="wrap pt-10 md:pt-12">
      {feed.isError && (
        <p role="alert" className="mb-6 border-l-8 border-signal bg-sky-pale px-4 py-3">
          {feed.error.message}
        </p>
      )}
      {/* The two stops, joined up like stations on a map: down the side on phones, across on wider screens. */}
      <div className="md:grid md:grid-cols-2 md:gap-x-10">
        <div className="relative pb-3 pl-11 md:pl-0 md:pt-9">
          <span
            aria-hidden="true"
            className="absolute left-2 top-3 h-full w-2 bg-ink md:left-3 md:top-2 md:h-2 md:w-[calc(100%+2.5rem)]"
          />
          <StationMark />
          <StopPicker
            label="Stop near work"
            value={work}
            onChange={setWork}
            error={submitted && !work ? 'Pick a stop from the list.' : undefined}
          />
        </div>
        <div className="relative pb-3 pl-11 md:pl-0 md:pt-9">
          <StationMark />
          <StopPicker
            label="Stop near home"
            value={home}
            onChange={setHome}
            error={
              submitted && !home
                ? 'Pick a stop from the list.'
                : sameStop
                  ? 'This is the same as your work stop.'
                  : undefined
            }
          />
        </div>
      </div>
      <div className="mt-2 grid items-end gap-x-10 gap-y-5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
        <div>
          <label htmlFor="date" className="mb-1.5 block font-semibold">
            Day you work
          </label>
          <input
            id="date"
            type="date"
            required
            className="field"
            value={date}
            min={feed.data?.valid_from}
            max={feed.data?.valid_until}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="end" className="mb-1.5 block font-semibold">
            Shift ends
          </label>
          <input
            id="end"
            type="time"
            required
            className="field"
            value={end}
            onChange={(event) => {
              setEnd(event.target.value)
              // A shift ending in the small hours almost always began the day before.
              setNextDay(event.target.value !== '' && event.target.value < '06:00')
            }}
          />
        </div>
        <button type="submit" className="btn sm:col-span-2 lg:col-span-1">
          Check my ride home <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>

      {morning && date && (
        <label className="mt-3 flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-ink"
            checked={nextDay}
            onChange={(event) => setNextDay(event.target.checked)}
          />
          This shift runs past midnight and ends on {dateLabel(date, 1)}
        </label>
      )}

      <details className="mt-4">
        <summary className="w-fit cursor-pointer py-2 font-semibold">
          Closing time, walking, waiting and changes
        </summary>
        <div className="grid gap-6 border-l-8 border-sky py-2 pl-5 sm:grid-cols-2 lg:grid-cols-3">
          {PREFERENCES.map(([key, label, min, max]) => (
            <label key={key} className="flex flex-col justify-between gap-1.5 text-sm">
              {label}
              <span className="flex items-center gap-2">
                <input
                  type="number"
                  required
                  min={min}
                  max={max}
                  className="field w-24"
                  value={Number.isNaN(preferences[key]) ? '' : preferences[key]}
                  onChange={(event) =>
                    setPreferences({ ...preferences, [key]: event.target.valueAsNumber })
                  }
                />
                {key !== 'max_transfers' && 'min'}
              </span>
            </label>
          ))}
        </div>
      </details>

      <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-3">
        <button
          type="button"
          className="text-link min-h-11"
          onClick={() => example.mutate()}
          disabled={example.isPending}
        >
          Try an example shift
        </button>
        {example.isError && (
          <p role="alert" className="font-medium text-signal">
            {example.error.message}
          </p>
        )}
      </div>
    </form>
  )
}

const StationMark = () => (
  <span
    aria-hidden="true"
    className="absolute left-0 top-0 h-6 w-6 rounded-full border-[6px] border-ink bg-white"
  />
)

function Explainer() {
  const items = [
    [
      'The whole evening, not just the timetable',
      'Closing up, the walk to the stop, the wait and the walk home are all counted.',
    ],
    [
      'What staying late does',
      'Every minute of overtime up to four hours is checked against the schedule.',
    ],
    [
      'Nights, weekends and holidays',
      'After midnight, a ride can belong to either day’s schedule. Both are checked, along with holiday changes.',
    ],
  ]
  return (
    <section className="wrap mt-20">
      <h2 className="subhead border-b-8 border-ink pb-3">What gets checked</h2>
      <dl>
        {items.map(([title, text]) => (
          <div
            key={title}
            className="grid gap-x-10 gap-y-1 border-b-2 border-ink py-5 md:grid-cols-[1fr_1.4fr]"
          >
            <dt className="text-lg font-semibold">{title}</dt>
            <dd className="max-w-2xl leading-relaxed">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-5 max-w-2xl leading-relaxed text-soft">
        Results come from the agency’s published schedule. A scheduled ride can still run late or be
        cancelled, so check for alerts before you travel.
      </p>
    </section>
  )
}
