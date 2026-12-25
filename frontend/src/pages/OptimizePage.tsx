import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { chooseShifts } from '../api'
import { AnalysisProblem } from '../components/AnalysisProblem'
import { ClashNote } from '../components/ClashNote'
import { CommitmentEditor } from '../components/CommitmentEditor'
import { ConflictList } from '../components/ConflictList'
import { Field, MoneyInput } from '../components/Field'
import { OptimizeTabs } from '../components/Tabs'
import { WeekNav, type Week } from '../components/WeekNav'
import { chicagoToday, dateLabel, duration, durationChange, money, moneyChange } from '../format'
import { newCommitment, type Editing } from '../planner/drafts'
import { changeDate } from '../planner/edit'
import { update, usePlanner } from '../planner/store'
import type { Priority, Recommendation } from '../planner/types'

const PRIORITIES: Record<Priority, string> = {
  pay: 'The most pay',
  after_travel: 'The most pay after travel costs',
  hourly: 'The most per hour, counting travel',
  goal: 'Reach an amount in the least time',
  employer: 'One job first',
}

export function OptimizePage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  const [priority, setPriority] = useState<Priority>('pay')
  const [target, setTarget] = useState(
    () => plan.goals.find((g) => g.period === 'week' && !g.after_travel)?.amount ?? '',
  )
  const [employer, setEmployer] = useState(plan.employers[0]?.id ?? '')
  const [editing, setEditing] = useState<Editing | null>(null)
  const amount = priority === 'goal' && /^\d+(\.\d{1,2})?$/.test(target) ? target : null
  const question = {
    plan,
    start: week.start,
    priority,
    target: amount && Number(amount) > 0 ? amount : null,
    employer_id: priority === 'employer' ? employer || null : null,
    today: chicagoToday(),
  }
  const result = useQuery({
    queryKey: ['optimize', question],
    queryFn: () => chooseShifts(question),
    placeholderData: keepPreviousData,
    gcTime: 60_000,
  })
  const addOffer = () => {
    const today = chicagoToday()
    const draft = newCommitment(plan, today > week.start ? today : week.start)
    setEditing({ ...draft, commitment: { ...draft.commitment, status: 'optional' } })
  }

  return (
    <>
      <OptimizeTabs />
      <div className="page">
        <title>Choose shifts | ShiftRun</title>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="headline text-5xl">Which shifts to take</h1>
          <button type="button" className="btn" onClick={addOffer}>
            Add an offer
          </button>
        </div>
        <div className="mt-4">
          <WeekNav {...week} />
        </div>
        <div className="mt-6 flex flex-wrap items-end gap-x-6 gap-y-4">
          <Field label="What matters most">
            <select
              className="field w-auto max-w-full"
              value={priority}
              onChange={(event) => setPriority(event.target.value as Priority)}
            >
              {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITIES[p]}
                </option>
              ))}
            </select>
          </Field>
          {priority === 'goal' && (
            <Field label="Amount for the week">
              <MoneyInput positive digits={6} unit="" value={target} onChange={setTarget} />
            </Field>
          )}
          {priority === 'employer' && (
            <Field label="Job">
              <select
                className="field w-auto"
                value={employer}
                onChange={(event) => setEmployer(event.target.value)}
              >
                {plan.employers.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {priority === 'goal' && !question.target && (
          <p className="mt-4 bg-lamp px-4 py-3">
            Enter the amount you want to reach, such as 450.00. Until then this shows the most pay.
          </p>
        )}
        {result.error && (
          <div className="mt-6">
            <AnalysisProblem error={result.error} />
          </div>
        )}
        {result.isPending && <p className="mt-8 text-lg">Comparing your options…</p>}
        {result.data && <Answer data={result.data} priority={priority} />}
        {editing && (
          <CommitmentEditor
            key={editing.commitment.id}
            editing={editing}
            onClose={() => setEditing(null)}
            onDuplicate={setEditing}
          />
        )}
      </div>
    </>
  )
}

function Answer({ data, priority }: { data: Recommendation; priority: Priority }) {
  const [best, ...others] = data.options
  if (!best) return null
  if (!data.offers.length)
    return (
      <p className="mt-8 max-w-2xl text-lg leading-relaxed">
        No optional shifts to decide on this week. Add the ones you have been offered, and ShiftRun
        works out which go together. Your confirmed shifts and classes always stay.
      </p>
    )
  const offer = (key: string) => data.offers.find((o) => o.key === key)
  const names = (keys: string[]) =>
    new Intl.ListFormat('en-US').format(keys.map((k) => offer(k)?.title ?? ''))
  const single = data.best_single ? offer(data.best_single) : undefined
  // Worth pointing out when the best-paid shift is not part of the answer.
  const beatsSingle = single && best.take.length > 1 && !best.take.includes(single.key)

  const confirm = () =>
    update(
      (p) =>
        best.take.reduce((plan, key) => {
          const o = offer(key)
          return o ? changeDate(plan, o.commitment_id, o.date, { status: 'confirmed' }) : plan
        }, p),
      'Marked as confirmed.',
    )

  return (
    <>
      <section className="mt-8 border-2 border-ink" aria-labelledby="best">
        <div className="bg-sky px-5 py-5">
          <h2 id="best" className="headline text-4xl md:text-5xl">
            {best.take.length ? `Take ${names(best.take)}.` : 'Take none of them.'}
          </h2>
          <p className="mt-3 text-lg">
            {best.take.length
              ? `${moneyChange(best.added_gross)} before tax, for ${duration(best.added_minutes)} of work and ${durationChange(best.added_travel_minutes)} of travel.`
              : 'What you already have does better on what you asked for, or nothing else fits.'}
            {beatsSingle &&
              ` ${single.title} pays the most for one shift, ${money(single.gross)}, but these together pay more.`}
            {data.target_reached === true &&
              (best.earnings.clashing.minutes
                ? ' That would reach your amount, if you could work every shift.'
                : ' That reaches your amount.')}
            {data.target_reached === false &&
              ` Even so, the week comes to ${money(best.earnings.confirmed.gross)}, short of your amount.`}
          </p>
          {!data.exact && (
            <p className="mt-2 font-medium">
              There are very many combinations this week, so a slightly better one may exist.
            </p>
          )}
        </div>
        <div className="grid gap-x-10 gap-y-6 px-5 py-5 md:grid-cols-2">
          <div>
            <h3 className="font-semibold">Take</h3>
            <ul>
              {best.take.map((key) => {
                const o = offer(key)
                return (
                  o && (
                    <li key={key} className="flex justify-between border-b border-rule py-2">
                      <span>
                        {o.title}
                        <span className="block text-soft">
                          {dateLabel(o.date)}, {duration(o.minutes)}
                        </span>
                      </span>
                      <strong className="font-semibold">{money(o.gross)}</strong>
                    </li>
                  )
                )
              })}
              {!best.take.length && <li className="py-2 text-soft">Nothing.</li>}
            </ul>
          </div>
          <div>
            <h3 className="font-semibold">Leave</h3>
            <ul>
              {data.left_out.map(({ key, reason }) => {
                const o = offer(key)
                return (
                  o && (
                    <li key={key} className="border-b border-rule py-2">
                      {o.title}, {dateLabel(o.date)}
                      <span className="block text-soft">{reason}</span>
                    </li>
                  )
                )
              })}
              {!data.left_out.length && <li className="py-2 text-soft">Nothing.</li>}
            </ul>
          </div>
        </div>
        {best.take.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t-2 border-ink px-5 py-4">
            <button type="button" className="btn-small" onClick={confirm}>
              Mark as confirmed here
            </button>
            <p className="text-soft">
              This does not tell your employer. Accept the shifts there too.
            </p>
          </div>
        )}
      </section>
      {best.conflicts.length > 0 && (
        <section className="mt-8" aria-labelledby="before">
          <h2 id="before" className="mb-2 font-display text-2xl font-black">
            Know before you take {best.take.length === 1 ? 'it' : 'them'}
          </h2>
          <ConflictList conflicts={best.conflicts} />
        </section>
      )}
      <ClashNote clashing={best.earnings.clashing} />
      <Options data={data} priority={priority} names={names} />
      {others.length === 0 && (
        <p className="mt-3 text-soft">
          The same choice also comes out best for pay after travel and pay per hour.
        </p>
      )}
    </>
  )
}

function Options({
  data,
  priority,
  names,
}: {
  data: Recommendation
  priority: Priority
  names: (keys: string[]) => string
}) {
  const rows = [
    { label: 'Now', take: 'Nothing more', pay: data.now },
    ...data.options.map((o) => ({
      label: o.priorities.map((p) => PRIORITIES[p]).join('. '),
      take: o.take.length ? names(o.take) : 'Nothing more',
      pay: o.earnings,
    })),
  ]
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="mt-12 overflow-x-auto" role="region" aria-label="Side by side" tabIndex={0}>
      <table className="w-full min-w-[44rem] text-right">
        <caption className="subhead pb-3 text-left">Side by side</caption>
        <thead>
          <tr className="border-b-8 border-ink text-sm">
            {['If you want', 'Take', 'Pay', 'After travel', 'Per hour', 'Work', 'Travel'].map(
              (h, i) => (
                <th
                  key={h}
                  scope="col"
                  className={`px-3 py-2 font-semibold ${i < 2 ? 'text-left' : ''}`}
                >
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.label} className={i === 1 ? 'bg-lamp' : 'border-b border-rule'}>
              <th scope="row" className="px-3 py-3 text-left font-semibold">
                {r.label}
                {i === 1 && <span className="sr-only">, chosen for {PRIORITIES[priority]}</span>}
              </th>
              <td className="px-3 text-left">{r.take}</td>
              <td className="px-3 font-semibold">{money(r.pay.confirmed.gross)}</td>
              <td className="px-3">{money(r.pay.after_travel)}</td>
              <td className="px-3">
                {r.pay.hourly_after_travel ? money(r.pay.hourly_after_travel) : 'None'}
              </td>
              <td className="whitespace-nowrap px-3">{duration(r.pay.confirmed.minutes)}</td>
              <td className="whitespace-nowrap px-3">{duration(r.pay.travel.minutes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
