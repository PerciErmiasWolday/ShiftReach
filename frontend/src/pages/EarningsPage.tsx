import { AnalysisProblem } from '../components/AnalysisProblem'
import { WeekNav, type Week } from '../components/WeekNav'
import { dateLabel, duration, money } from '../format'
import { JOB_COLORS } from '../planner/display'
import { usePlanner } from '../planner/store'
import type { Tally } from '../planner/types'
import { useAnalysis } from '../planner/useAnalysis'

/** Every figure here comes from the server's one pay calculation. Nothing is added up on screen. */
export function EarningsPage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  const analysis = useAnalysis(week.start)
  const pay = analysis.data?.earnings
  const dates = analysis.data?.dates ?? []
  return (
    <div className="page">
      <title>Earnings | ShiftRun</title>
      <h1 className="headline text-5xl">Earnings</h1>
      <div className="mt-4">
        <WeekNav {...week} />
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
          <ul className="mt-5 max-w-3xl space-y-0.5">
            {pay.clashing.minutes > 0 && (
              <li className="bg-sky-pale px-4 py-3">
                <strong className="font-semibold">{money(pay.clashing.gross)}</strong> of this comes
                from shifts that clash with something else, so you may not be able to earn all of
                it.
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
                Not included: <strong className="font-semibold">{money(pay.optional.gross)}</strong>{' '}
                more if you also work the optional shifts that fit ({duration(pay.optional.minutes)}
                ).
              </li>
            )}
            {pay.optional_that_do_not_fit > 0 && (
              <li className="bg-sky-pale px-4 py-3">
                Not included: {pay.optional_that_do_not_fit} optional{' '}
                {pay.optional_that_do_not_fit === 1 ? 'shift that clashes' : 'shifts that clash'}{' '}
                with something.
              </li>
            )}
          </ul>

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
          <p className="mt-6 max-w-2xl leading-relaxed text-soft">
            This is pay before tax, worked out from your planned hours and rates. Overtime rates are
            not applied. Hours after midnight count towards the day they fall on.
          </p>
        </>
      )}
    </div>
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
