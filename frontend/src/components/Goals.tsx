import { newId } from '../id'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { dateLabel, duration, money } from '../format'
import { remove, saveGoal } from '../planner/edit'
import { update, usePlanner } from '../planner/store'
import type { Goal, Outlook } from '../planner/types'
import { useOutlook } from '../planner/useAnalysis'
import { Field, MoneyInput } from './Field'

const PERIOD_NAMES = {
  week: 'a week',
  month: 'a month',
  pay_period: 'a pay period',
}

/** One goal: how far along, and what it would still take. */
export function GoalProgress({ goal, result }: { goal: Goal; result: Outlook['goals'][0] }) {
  const { plan } = usePlanner()
  const share = Math.min(100, (Number(result.projected) / Number(result.target)) * 100)
  const reached = Number(result.remaining) === 0
  const job = plan.employers.find((e) => e.id === goal.employer_id)
  return (
    <>
      <p className="text-lg font-semibold">
        {money(result.target)} {PERIOD_NAMES[goal.period]}
        {goal.period === 'pay_period' && job && ` at ${job.name}`}
        {goal.after_travel && ', after travel'}
      </p>
      <div
        className="mt-2 h-4 border-2 border-ink"
        role="img"
        aria-label={`${Math.round(share)} percent planned`}
      >
        <div className="h-full bg-ink" style={{ width: `${share}%` }} />
      </div>
      <p className="mt-2">
        {money(result.projected)} planned from {dateLabel(result.first)} to {dateLabel(result.last)}
        .{' '}
        {reached ? (
          <strong className="font-semibold">
            {Number(result.clashing) > 0
              ? 'That would reach it, if you could work every shift.'
              : 'Your confirmed shifts reach it.'}
          </strong>
        ) : (
          <strong className="font-semibold">{money(result.remaining)} to go.</strong>
        )}
      </p>
      {Number(result.clashing) > 0 && (
        <p className="mt-1">
          {money(result.clashing)} of it is from shifts that clash, so sort those out first.
        </p>
      )}
      {!reached && result.more_work.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer py-2">What that would take</summary>
          <ul className="border-l-8 border-sky pl-4">
            {result.more_work.map((m) => {
              const employer = plan.employers.find((e) => e.id === m.employer_id)
              const role = employer?.roles.find((r) => r.id === m.role_id)
              return (
                <li key={m.employer_id + m.role_id} className="py-1">
                  <strong className="font-semibold">{duration(m.minutes)}</strong> more as{' '}
                  {role?.name}, {employer?.name}, at {money(m.hourly)} an hour
                </li>
              )
            })}
          </ul>
          <p className="mt-1 text-sm text-soft">
            Hours needed, not hours on offer. ShiftRun does not know what your employers have.
          </p>
        </details>
      )}
      {!reached && Number(result.optional) > 0 && (
        <p className="mt-1">
          Optional shifts that fit would add {money(result.optional)}.{' '}
          <Link to="/optimize" className="text-link">
            Choose shifts
          </Link>
        </p>
      )}
    </>
  )
}

/** Progress in the week, month or pay period that `date` falls in. */
export function Goals({ date }: { date: string }) {
  const { plan } = usePlanner()
  const outlook = useOutlook(date)
  const [amount, setAmount] = useState('')
  const [period, setPeriod] = useState('week')
  const [afterTravel, setAfterTravel] = useState(false)
  const withPeriods = plan.employers.filter((e) => e.pay_period)
  return (
    <section className="mt-14 max-w-3xl" aria-labelledby="goals">
      <h2 id="goals" className="subhead border-b-8 border-ink pb-3">
        Goals
      </h2>
      <ul>
        {plan.goals.map((goal) => {
          const result = outlook.data?.goals.find((g) => g.id === goal.id)
          return (
            <li key={goal.id} className="border-b border-rule py-4">
              {result && <GoalProgress goal={goal} result={result} />}
              <button
                type="button"
                className="text-link min-h-11"
                onClick={() => update((p) => remove(p, 'goals', goal.id), 'Goal deleted.')}
              >
                Delete goal
              </button>
            </li>
          )
        })}
      </ul>
      <form
        className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-4"
        aria-label="Add a goal"
        onSubmit={(event) => {
          event.preventDefault()
          const job = withPeriods.find((e) => e.id === period)
          update((p) =>
            saveGoal(p, {
              id: newId(),
              amount,
              period: job ? 'pay_period' : (period as 'week' | 'month'),
              employer_id: job?.id ?? null,
              after_travel: afterTravel,
            }),
          )
          setAmount('')
        }}
      >
        <Field label="I want to earn">
          <MoneyInput required positive digits={6} unit="" value={amount} onChange={setAmount} />
        </Field>
        <Field label="Every">
          <select
            className="field w-auto min-w-40"
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
          >
            <option value="week">Week</option>
            <option value="month">Month</option>
            {withPeriods.map((e) => (
              <option key={e.id} value={e.id}>
                Pay period at {e.name}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-[3.25rem] items-center gap-3">
          <input
            type="checkbox"
            className="h-5 w-5 accent-ink"
            checked={afterTravel}
            onChange={(event) => setAfterTravel(event.target.checked)}
          />
          After travel costs
        </label>
        <button type="submit" className="btn-small h-[3.25rem]">
          Add goal
        </button>
      </form>
    </section>
  )
}
