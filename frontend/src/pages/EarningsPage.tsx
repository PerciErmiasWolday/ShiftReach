import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AnalysisProblem } from '../components/AnalysisProblem'
import { Goals } from '../components/Goals'
import { MonthNav } from '../components/MonthNav'
import { EarningsTabs } from '../components/Tabs'
import { WeekNav, type Week } from '../components/WeekNav'
import {
  addDays,
  chicagoToday,
  dateLabel,
  daysInMonth,
  duration,
  money,
  monthStart,
} from '../format'
import { JOB_COLORS } from '../planner/display'
import { usePlanner } from '../planner/store'
import type { Earnings, Tally } from '../planner/types'
import { useAnalysis, useOutlook } from '../planner/useAnalysis'

/** Every figure here comes from the server's one pay calculation. Nothing is added up on screen. */
export function EarningsPage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  const [view, setView] = useState<'week' | 'month'>('week')
  const month = monthStart(addDays(week.start, 3))
  const isWeek = view === 'week'
  const analysis = useAnalysis(isWeek ? week.start : month, isWeek ? 7 : daysInMonth(month))
  const pay = analysis.data?.earnings
  const dates = analysis.data?.dates ?? []
  // Goals and pay periods follow the week or month on screen, or they would contradict it.
  const first = isWeek ? week.start : month
  const last = addDays(first, (isWeek ? 7 : daysInMonth(month)) - 1)
  const today = chicagoToday()
  const date = first <= today && today <= last ? today : first
  return (
    <>
      <EarningsTabs />
      <div className="page">
        <title>Earnings | ShiftRun</title>
        <h1 className="headline text-5xl">Earnings</h1>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
          {isWeek ? <WeekNav {...week} /> : <MonthNav month={month} setStart={week.setStart} />}
          <div className="flex gap-0.5" role="group" aria-label="Period">
            {(['week', 'month'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                className={`min-h-11 px-4 font-semibold ${view === v ? 'bg-ink text-white' : 'bg-sky-pale hover:bg-sky'}`}
                onClick={() => setView(v)}
              >
                {v === 'week' ? 'Week' : 'Month'}
              </button>
            ))}
          </div>
        </div>
        {analysis.isError && (
          <div className="mt-6">
            <AnalysisProblem error={analysis.error} />
          </div>
        )}
        {pay && (
          <>
            <p className="mt-6 font-medium">Projected pay, before tax</p>
            <p className="font-display mt-2 text-[4.5rem] font-black leading-none md:text-[6rem]">
              {money(pay.confirmed.gross)}
            </p>
            <p className="mt-2 text-lg">
              {duration(pay.confirmed.minutes)} of paid work in {pay.confirmed_shifts} confirmed{' '}
              {pay.confirmed_shifts === 1 ? 'shift' : 'shifts'}.
            </p>
            <AfterTravel pay={pay} />
            <ul className="mt-5 max-w-3xl space-y-0.5">
              {pay.minutes_over_limit > 0 && (
                <li className="bg-lamp px-4 py-3">
                  {duration(pay.minutes_over_limit)} over the weekly limit you set.
                </li>
              )}
              {pay.clashing.minutes > 0 && (
                <li className="bg-sky-pale px-4 py-3">
                  <strong className="font-semibold">{money(pay.clashing.gross)}</strong> of this
                  comes from shifts that clash with something else, so you may not be able to earn
                  all of it.
                </li>
              )}
              {pay.shifts_without_rate > 0 && (
                <li className="bg-sky-pale px-4 py-3">
                  {pay.shifts_without_rate}{' '}
                  {pay.shifts_without_rate === 1 ? 'shift has' : 'shifts have'} no pay rate, so the
                  total is missing some pay. Add the rate under Jobs.
                </li>
              )}
              {pay.optional.minutes > 0 && (
                <li className="bg-sky-pale px-4 py-3">
                  Not included:{' '}
                  <strong className="font-semibold">{money(pay.optional.gross)}</strong> more if you
                  also work the optional shifts that fit ({duration(pay.optional.minutes)}
                  ).
                </li>
              )}
              {pay.optional_that_do_not_fit > 0 && (
                <li className="bg-sky-pale px-4 py-3">
                  Not included: {pay.optional_that_do_not_fit} optional{' '}
                  {pay.optional_that_do_not_fit === 1 ? 'shift that clashes' : 'shifts that clash'}{' '}
                  with something confirmed.
                </li>
              )}
              {pay.optional_rivals > 0 && (
                <li className="bg-sky-pale px-4 py-3">
                  Not included: {pay.optional_rivals} optional shifts that clash only with each
                  other, so you can take some of them.{' '}
                  <Link to="/optimize" className="text-link">
                    See which
                  </Link>
                </li>
              )}
            </ul>

            {isWeek && (
              <>
                {/* Focusable so keyboard users can scroll it sideways on a phone. */}
                {/* eslint-disable jsx-a11y/no-noninteractive-tabindex */}
                <div
                  className="mt-10 overflow-x-auto"
                  role="region"
                  aria-label="Pay by job and day, scrolls sideways"
                  tabIndex={0}
                >
                  <table className="w-full whitespace-nowrap text-right">
                    <caption className="subhead pb-3 text-left">By job and day</caption>
                    <thead>
                      <tr className="border-b-8 border-ink text-sm">
                        <th scope="col" className="px-3 py-2 text-left font-semibold">
                          Job
                        </th>
                        {dates.map((d) => (
                          <th key={d} scope="col" className="px-3 py-2 font-semibold">
                            {dateLabel(d)}
                          </th>
                        ))}
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Week
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pay.by_employer.map((e) => {
                        const job = plan.employers.find((x) => x.id === e.employer_id)
                        return (
                          job && (
                            <tr key={job.id} className="odd:bg-sky-pale">
                              <th scope="row" className="px-3 py-3 text-left font-semibold">
                                <span
                                  aria-hidden="true"
                                  className="mr-2 inline-block h-4 w-4 border-2 border-ink align-[-2px]"
                                  style={{ backgroundColor: JOB_COLORS[job.color] }}
                                />
                                {job.name}
                              </th>
                              {e.by_day.map((t, i) => (
                                <PayCell key={dates[i]} tally={t} />
                              ))}
                              <PayCell tally={e.confirmed} bold />
                            </tr>
                          )
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-4 border-ink">
                        <th scope="row" className="px-3 py-3 text-left font-semibold">
                          All jobs
                        </th>
                        {pay.by_day.map((t, i) => (
                          <PayCell key={dates[i]} tally={t} bold />
                        ))}
                        <PayCell tally={pay.confirmed} bold />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
            <ByRole pay={pay} />
            <p className="mt-6 max-w-2xl leading-relaxed text-soft">
              This is pay before tax, worked out from your planned hours and rates. Overtime rates
              are not applied. Hours after midnight count towards the day they fall on.
            </p>
          </>
        )}
        <Goals date={date} />
        <PayPeriods date={date} />
      </div>
    </>
  )
}

/** What is left once getting there is paid for, and what each hour of your time earns. */
function AfterTravel({ pay }: { pay: Earnings }) {
  const { travel } = pay
  if (!travel.trips && !travel.unknown_trips) return null
  return (
    <section className="mt-6 max-w-3xl border-t-4 border-ink pt-3" aria-label="After travel">
      <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-3">
        {[
          ['After travel costs', money(pay.after_travel)],
          ['Getting to and from work', duration(travel.minutes)],
          [
            'Earned per hour, travel included',
            pay.hourly_after_travel ? money(pay.hourly_after_travel) : 'None yet',
          ],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col justify-between">
            <dt>{label}</dt>
            <dd className="font-display text-[2.5rem] font-black leading-tight">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-soft">
        {travel.trips} {travel.trips === 1 ? 'trip' : 'trips'}, {money(travel.cost)}.
        {travel.unpriced_trips > 0 && (
          <>
            {' '}
            {travel.unpriced_trips} by bus or train {travel.unpriced_trips === 1 ? 'has' : 'have'}{' '}
            no fare.{' '}
            <Link to="/settings" className="text-link">
              Set what a trip costs
            </Link>
          </>
        )}
        {travel.unknown_trips > 0 &&
          ` ${travel.unknown_trips} more with no travel time, so not counted.`}
      </p>
    </section>
  )
}

function ByRole({ pay }: { pay: Earnings }) {
  const { plan } = usePlanner()
  if (!pay.by_role.length) return null
  return (
    <table className="mt-12 w-full max-w-3xl text-right">
      <caption className="subhead pb-3 text-left">By role</caption>
      <thead>
        <tr className="border-b-8 border-ink text-sm">
          <th scope="col" className="py-2 pr-3 text-left font-semibold">
            Role
          </th>
          <th scope="col" className="px-3 py-2 font-semibold">
            Paid hours
          </th>
          <th scope="col" className="py-2 pl-3 font-semibold">
            Pay
          </th>
        </tr>
      </thead>
      <tbody>
        {pay.by_role.map((row) => {
          const job = plan.employers.find((e) => e.id === row.employer_id)
          const role = job?.roles.find((r) => r.id === row.role_id)
          return (
            <tr key={row.employer_id + row.role_id} className="border-b border-rule">
              <th scope="row" className="py-3 pr-3 text-left font-semibold">
                {role?.name}
                <span className="block font-normal text-soft">{job?.name}</span>
              </th>
              <td className="px-3">{duration(row.minutes)}</td>
              <td className="pl-3 font-semibold">{money(row.gross)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function PayPeriods({ date }: { date: string }) {
  const { plan } = usePlanner()
  const outlook = useOutlook(date)
  if (!outlook.data?.pay_periods.length) return null
  return (
    <section className="mt-14 max-w-3xl" aria-labelledby="periods">
      <h2 id="periods" className="subhead border-b-8 border-ink pb-3">
        Pay periods
      </h2>
      <ul>
        {outlook.data.pay_periods.map((p) => (
          <li key={p.employer_id} className="flex justify-between border-b border-rule py-3">
            <span>
              <span className="font-semibold">
                {plan.employers.find((e) => e.id === p.employer_id)?.name}
              </span>
              <span className="block text-soft">
                {dateLabel(p.first)} to {dateLabel(p.last)}
              </span>
            </span>
            <span className="text-right">
              <span className="font-semibold">{money(p.pay.gross)}</span>
              <span className="block text-soft">{duration(p.pay.minutes)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

const PayCell = ({ tally, bold }: { tally: Tally; bold?: boolean }) => (
  <td className={`px-3 py-3 ${bold ? 'font-semibold' : ''}`}>
    {tally.minutes > 0 && (
      <>
        {money(tally.gross)}
        <span className="block text-sm font-normal text-soft">{duration(tally.minutes)}</span>
      </>
    )}
  </td>
)
