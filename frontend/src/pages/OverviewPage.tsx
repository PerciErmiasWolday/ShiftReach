import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { getFeed } from '../api'
import { Agenda } from '../components/Agenda'
import { AnalysisProblem } from '../components/AnalysisProblem'
import { BackupReminder } from '../components/BackupReminder'
import { ClashNote } from '../components/ClashNote'
import { GetStarted } from '../components/GetStarted'
import { GoalProgress } from '../components/Goals'
import { RouteSummary } from '../components/Legs'
import { SyncLine } from '../components/sync/SyncLine'
import { TrainScene } from '../components/TrainScene'
import type { Week } from '../components/WeekNav'
import { chicagoToday, clock, day, duration, money, weekStart } from '../format'
import { firmClashes } from '../planner/display'
import { samplePlan } from '../planner/sample'
import { replaceAll, usePlanner } from '../planner/store'
import type { Analysis } from '../planner/types'
import { useAnalysis, useOutlook } from '../planner/useAnalysis'

/** The current time, refreshed every half minute so "next" stays true. */
function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function OverviewPage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  return plan.employers.length || plan.commitments.length ? <Dashboard week={week} /> : <Welcome />
}

function Welcome() {
  const { week_starts } = usePlanner()
  const { data: feed, isError } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  const cta = feed ? !feed.is_synthetic : !isError
  return (
    <>
      <title>ShiftRun</title>
      <section className="overflow-hidden bg-sky">
        <div className="wrap pt-10">
          <h1 className="headline max-w-4xl text-[3.5rem] md:text-[5.5rem]">
            All your jobs in one week that works.
          </h1>
          <p className="mt-4 max-w-2xl text-lg leading-snug md:text-xl">
            Put your shifts and classes together. See what you will earn, what clashes, and whether
            you can get from one to the next.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link to="/jobs" className="btn">
              Add your first job
            </Link>
            <button
              type="button"
              className="text-link min-h-11"
              onClick={() =>
                replaceAll({
                  plan: samplePlan(weekStart(chicagoToday(), 'monday'), cta),
                  week_starts,
                  is_sample: true,
                })
              }
            >
              Look around a sample week
            </button>
            <Link to="/commute" className="text-link py-2">
              Just check a ride home
            </Link>
          </div>
        </div>
        <TrainScene className="-ml-36 mt-6 block h-52 w-[calc(100%+9rem)] max-w-none md:ml-0 md:h-auto md:w-full" />
      </section>
      <div className="wrap pt-8">
        <p className="max-w-2xl leading-relaxed">
          There is no account. Your schedule is saved in this browser. It is sent to ShiftRun’s
          server only to work out pay and clashes, and is not kept there.
        </p>
        <p className="mt-2">
          <Link to="/help" className="text-link inline-block py-2">
            How it works, and what it does not know
          </Link>
        </p>
      </div>
    </>
  )
}

function Dashboard({ week }: { week: Week }) {
  const { week_starts } = usePlanner()
  const navigate = useNavigate()
  const today = chicagoToday()
  // Starts today, so tomorrow is included even on the last day of the week.
  const ahead = useAnalysis(today)
  const thisWeek = useAnalysis(weekStart(today, week_starts))
  const { plan } = usePlanner()
  const error = ahead.error ?? thisWeek.error
  const pay = thisWeek.data?.earnings
  const clashes = ahead.data ? firmClashes(ahead.data) : []

  const outlook = useOutlook()
  const goals = plan.goals.flatMap((goal) => {
    const result = outlook.data?.goals.find((g) => g.id === goal.id)
    return result ? [[goal, result] as const] : []
  })

  const goToWeek = () => {
    week.setStart(weekStart(today, week_starts))
    void navigate('/schedule')
  }
  return (
    <>
      <title>Overview | ShiftRun</title>
      <div className={clashes.length ? 'bg-lamp' : 'bg-sky'}>
        <div className="wrap py-9">
          {ahead.data ? (
            <Next data={ahead.data} />
          ) : (
            <h1 className="headline text-5xl">Overview</h1>
          )}
        </div>
      </div>
      <div className="wrap space-y-12 pt-8">
        {error && <AnalysisProblem error={error} />}
        <SyncLine />
        <GetStarted />
        <BackupReminder />
        {!error && ahead.isPending && (
          <p role="status" className="text-lg">
            Working out your week…
          </p>
        )}
        {pay && (
          <section aria-labelledby="this-week">
            <h2 id="this-week" className="subhead">
              This week
            </h2>
            <dl className="mt-3 grid gap-x-10 border-t-4 border-ink sm:grid-cols-3">
              {[
                ['Projected pay, before tax', money(pay.confirmed.gross)],
                ['Paid hours', duration(pay.confirmed.minutes)],
                [
                  'If you also take the optional shifts that fit',
                  pay.optional.minutes
                    ? `+${money(pay.optional.gross)}`
                    : pay.optional_rivals
                      ? 'You have to choose'
                      : pay.optional_that_do_not_fit
                        ? 'None fit'
                        : 'None offered',
                ],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-col justify-between border-b border-rule py-3"
                >
                  <dt>{label}</dt>
                  <dd className="font-display text-[2.5rem] font-black leading-tight">{value}</dd>
                </div>
              ))}
            </dl>
            <ClashNote clashing={pay.clashing} />
            {pay.optional_rivals > 0 && (
              <p className="mt-3">
                {pay.optional_rivals} optional shifts clash only with each other.{' '}
                <Link to="/optimize" className="text-link">
                  See which to take
                </Link>
              </p>
            )}
            {goals.map(([goal, result]) => (
              <div key={goal.id} className="mt-5 max-w-2xl">
                <GoalProgress goal={goal} result={result} />
              </div>
            ))}
            <p className="mt-4 flex flex-wrap gap-x-6">
              <button type="button" className="text-link min-h-11" onClick={goToWeek}>
                Open the week
              </button>
              <Link to="/earnings" className="text-link py-2.5">
                See pay by job
              </Link>
            </p>
          </section>
        )}
        {ahead.data && (
          <section aria-labelledby="ahead">
            <h2 id="ahead" className="subhead mb-5">
              Today and tomorrow
            </h2>
            <Agenda
              data={ahead.data}
              plan={plan}
              dates={ahead.data.dates.slice(0, 2)}
              onOpen={goToWeek}
            />
          </section>
        )}
      </div>
    </>
  )
}

/** The one thing to know now: what is next, and when to leave for it. */
function Next({ data }: { data: Analysis }) {
  const now = useNow()
  const { plan } = usePlanner()
  const firm = data.items.filter((i) => i.firm)
  const current = firm.find((i) => Date.parse(i.start) <= now && Date.parse(i.end) > now)
  const next = firm.find((i) => Date.parse(i.start) > now)
  const clashes = firmClashes(data).length

  if (!next)
    return (
      <h1 className="headline text-5xl md:text-7xl">
        {current
          ? `${current.title} until ${clock(current.end)}, then nothing for a week.`
          : 'Nothing planned for the next 7 days.'}
      </h1>
    )
  const trip = data.journeys
    .filter((j) => j.to_key === next.key)
    // Skip trips that start from an optional shift: those may not happen.
    .find((j) => j.from_key === null || firm.some((i) => i.key === j.from_key))
  const from = plan.locations.find((l) => l.id === trip?.from_location)?.name
  const soon = Date.parse(next.start) - now < 20 * 3_600_000
  return (
    <>
      <p className="font-medium">
        {current ? `${current.title} until ${clock(current.end)}. Then:` : 'Next up'}
      </p>
      <h1 className="headline mt-2 text-5xl md:text-7xl">
        {next.title}, {soon ? '' : `${day(next.start)} at `}
        {clock(next.start)}
      </h1>
      {trip?.leave_by && trip.minutes ? (
        <p className="mt-4 text-xl">
          Leave {from} by <strong className="font-semibold">{clock(trip.leave_by)}</strong>. The
          trip takes {duration(trip.minutes)}
          {trip.legs.length ? (
            <>
              {' '}
              by <RouteSummary legs={trip.legs} />.
            </>
          ) : (
            ', by your estimate.'
          )}
        </p>
      ) : null}
      {clashes > 0 && (
        <p className="mt-3 text-xl">
          {clashes} {clashes === 1 ? 'clash' : 'clashes'} to sort out in the next 7 days.{' '}
          <Link to="/schedule" className="text-link">
            Open your schedule
          </Link>
        </p>
      )}
    </>
  )
}
