import { newId } from '../id'
import { useState } from 'react'
import { AnalysisProblem } from '../components/AnalysisProblem'
import { Field, HoursInput, MinutesInput, MoneyInput } from '../components/Field'
import { EarningsTabs } from '../components/Tabs'
import { WeekNav, type Week } from '../components/WeekNav'
import {
  addDays,
  clock,
  clockText,
  dateLabel,
  duration,
  durationChange,
  money,
  moneyChange,
} from '../format'
import { remove, savePaycheck, saveRecord } from '../planner/edit'
import { update, usePlanner } from '../planner/store'
import type { Item, WorkRecord } from '../planner/types'
import { useAnalysis, useOutlook } from '../planner/useAnalysis'

export function HoursPage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  const analysis = useAnalysis(week.start)
  const shifts =
    analysis.data?.items.filter(
      (i) => i.firm && plan.commitments.find((c) => c.id === i.commitment_id)?.kind === 'shift',
    ) ?? []
  return (
    <>
      <EarningsTabs />
      <div className="page max-w-4xl">
        <title>Hours and pay stubs | ShiftRun</title>
        <h1 className="headline text-5xl">Hours you worked</h1>
        <p className="mt-4 max-w-2xl leading-relaxed">
          Record what really happened, then compare it with your pay stub. Your planned schedule is
          left as it was.
        </p>
        <div className="mt-4">
          <WeekNav {...week} />
        </div>
        {analysis.error && <AnalysisProblem error={analysis.error} />}
        <ul className="mt-4 border-t-4 border-ink">
          {shifts.map((item) => (
            <Shift key={item.key} item={item} />
          ))}
          {analysis.data && !shifts.length && (
            <li className="py-4 text-soft">No confirmed shifts this week.</li>
          )}
        </ul>
        <PayStubs />
      </div>
    </>
  )
}

function Shift({ item }: { item: Item }) {
  const { plan } = usePlanner()
  const [editing, setEditing] = useState(false)
  const c = plan.commitments.find((x) => x.id === item.commitment_id)
  const role = plan.employers
    .find((e) => e.id === c?.employer_id)
    ?.roles.find((r) => r.id === c?.role_id)
  const existing = plan.records.find(
    (r) => r.commitment_id === item.commitment_id && r.date === item.date,
  )
  if (!c?.employer_id) return null
  const planned: WorkRecord = {
    id: existing?.id ?? newId(),
    commitment_id: c.id,
    employer_id: c.employer_id,
    date: item.date,
    planned_minutes: item.paid_minutes,
    planned_break: c.break_minutes ?? role?.break_minutes ?? 0,
    hourly: item.hourly,
    worked: true,
    start: c.start,
    end: c.end,
    break_minutes: c.break_minutes ?? role?.break_minutes ?? 0,
    extra_minutes: 0,
  }
  const save = (r: WorkRecord) => {
    update((p) => saveRecord(p, r))
    setEditing(false)
  }
  return (
    <li className="border-b border-rule py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6">
        <p>
          <span className="font-semibold">{item.title}</span>
          <span className="block">
            {dateLabel(item.date)}, {clock(item.start)} to {clock(item.end)}
          </span>
          {existing && (
            <span className="block font-medium">
              {existing.worked
                ? `Worked ${clockText(existing.start)} to ${clockText(existing.end)}, ${existing.break_minutes} min break${existing.extra_minutes ? `, ${existing.extra_minutes} min extra` : ''}`
                : 'Not worked'}
            </span>
          )}
        </p>
        {!editing && (
          <div className="flex flex-wrap gap-x-5">
            {!existing && (
              <button
                type="button"
                className="text-link min-h-11"
                aria-label={`${item.title} ${dateLabel(item.date)}: worked as planned`}
                onClick={() => save(planned)}
              >
                As planned
              </button>
            )}
            <button
              type="button"
              className="text-link min-h-11"
              aria-label={`${item.title} ${dateLabel(item.date)}: ${existing ? 'change' : 'different times'}`}
              onClick={() => setEditing(true)}
            >
              {existing ? 'Change' : 'Different times'}
            </button>
            {existing ? (
              <button
                type="button"
                className="text-link min-h-11"
                aria-label={`${item.title} ${dateLabel(item.date)}: clear`}
                onClick={() => update((p) => remove(p, 'records', existing.id), 'Record cleared.')}
              >
                Clear
              </button>
            ) : (
              <button
                type="button"
                className="text-link min-h-11"
                aria-label={`${item.title} ${dateLabel(item.date)}: did not work`}
                onClick={() => save({ ...planned, worked: false })}
              >
                Did not work
              </button>
            )}
          </div>
        )}
      </div>
      {editing && (
        <TimesForm
          // The plan and rate stay as they were when first recorded.
          initial={existing ? { ...existing, worked: true } : planned}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      )}
    </li>
  )
}

function TimesForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: WorkRecord
  onSave: (r: WorkRecord) => void
  onCancel: () => void
}) {
  const [r, setR] = useState(initial)
  return (
    <form
      className="mt-3 border-l-8 border-sky pl-4"
      aria-label="Times worked"
      onSubmit={(event) => {
        event.preventDefault()
        if (r.start !== r.end) onSave(r)
      }}
    >
      {r.start !== '' && r.start === r.end && (
        <p role="alert" className="mb-3 font-medium">
          The two times are the same.
        </p>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Field label="Clocked in">
          <input
            type="time"
            className="field"
            required
            value={r.start.slice(0, 5)}
            onChange={(event) => setR({ ...r, start: event.target.value })}
          />
        </Field>
        <Field label="Clocked out">
          <input
            type="time"
            className="field"
            required
            value={r.end.slice(0, 5)}
            onChange={(event) => setR({ ...r, end: event.target.value })}
          />
        </Field>
        <Field label="Unpaid break">
          <MinutesInput
            value={r.break_minutes}
            onChange={(m) => setR({ ...r, break_minutes: m ?? 0 })}
          />
        </Field>
        <Field label="Extra paid time">
          <MinutesInput
            value={r.extra_minutes}
            onChange={(m) => setR({ ...r, extra_minutes: m ?? 0 })}
          />
        </Field>
      </div>
      <div className="mt-4 flex items-center gap-5">
        <button type="submit" className="btn-small">
          Save times
        </button>
        <button type="button" className="text-link min-h-11" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function PayStubs() {
  const { plan } = usePlanner()
  const outlook = useOutlook()
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [job, setJob] = useState('')
  const [minutes, setMinutes] = useState<number | null>(null)
  const [gross, setGross] = useState('')
  const known = outlook.data?.pay_periods.find((p) => p.employer_id === job)

  return (
    <section className="mt-16" aria-labelledby="stubs">
      <h2 id="stubs" className="subhead border-b-8 border-ink pb-3">
        Pay stubs
      </h2>
      {outlook.error && <AnalysisProblem error={outlook.error} />}
      <ul>
        {plan.paychecks.map((p) => {
          const result = outlook.data?.paychecks.find((x) => x.id === p.id)
          return (
            <li key={p.id} className="border-b-2 border-ink py-5">
              <h3 className="text-lg font-semibold">
                {plan.employers.find((e) => e.id === p.employer_id)?.name}, {dateLabel(p.first)} to{' '}
                {dateLabel(p.last)}
              </h3>
              {result && (
                <>
                  <table className="mt-2 w-full max-w-xl text-right">
                    <thead className="text-sm">
                      <tr className="border-b-4 border-ink">
                        <td />
                        <th scope="col" className="py-1.5 font-semibold">
                          Hours
                        </th>
                        <th scope="col" className="font-semibold">
                          Pay before tax
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          [
                            'Planned',
                            duration(result.planned.minutes),
                            money(result.planned.gross),
                          ],
                          [
                            'Your records',
                            duration(result.expected.minutes),
                            money(result.expected.gross),
                          ],
                          [
                            'Pay stub',
                            p.minutes === null ? 'Not given' : duration(p.minutes),
                            p.gross === null ? 'Not given' : money(p.gross),
                          ],
                          [
                            'Pay stub compared with your records',
                            result.minutes_difference === null
                              ? ''
                              : durationChange(result.minutes_difference),
                            result.gross_difference === null
                              ? ''
                              : moneyChange(result.gross_difference),
                          ],
                        ] as const
                      ).map(([label, hours, pay]) => (
                        <tr key={label} className="border-b border-rule">
                          <th scope="row" className="py-2 pr-3 text-left font-semibold">
                            {label}
                          </th>
                          <td className="px-2">{hours}</td>
                          <td className="font-semibold">{pay}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <ul className="mt-3 max-w-2xl space-y-1">
                    {result.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </>
              )}
              <button
                type="button"
                className="text-link min-h-11"
                onClick={() => update((x) => remove(x, 'paychecks', p.id), 'Pay stub deleted.')}
              >
                Delete this pay stub
              </button>
            </li>
          )
        })}
      </ul>
      <form
        className="mt-6 grid items-end gap-x-6 gap-y-4 sm:grid-cols-3"
        aria-label="Add a pay stub"
        onSubmit={(event) => {
          event.preventDefault()
          update((p) =>
            savePaycheck(p, {
              id: newId(),
              employer_id: job,
              first,
              last,
              minutes,
              gross: gross || null,
            }),
          )
          setGross('')
          setMinutes(null)
        }}
      >
        <Field label="Job">
          <select
            className="field"
            required
            value={job}
            onChange={(event) => {
              setJob(event.target.value)
              const period = outlook.data?.pay_periods.find(
                (p) => p.employer_id === event.target.value,
              )
              if (period) {
                setFirst(period.first)
                setLast(period.last)
              }
            }}
          >
            <option value="">Choose…</option>
            {plan.employers.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="First day">
          <input
            type="date"
            className="field"
            required
            value={first}
            onChange={(event) => setFirst(event.target.value)}
          />
        </Field>
        <Field label="Last day">
          <input
            type="date"
            className="field"
            required
            min={first}
            max={first ? addDays(first, 62) : undefined}
            value={last}
            onChange={(event) => setLast(event.target.value)}
          />
        </Field>
        <Field label="Hours on the stub">
          <HoursInput max={999} value={minutes} onChange={setMinutes} />
        </Field>
        <Field label="Pay before tax on the stub">
          <MoneyInput digits={6} unit="" value={gross} onChange={setGross} />
        </Field>
        <button type="submit" className="btn-small h-[3.25rem] w-fit">
          Compare
        </button>
      </form>
      {known && <p className="mt-2 text-soft">Filled in with the current pay period.</p>}
    </section>
  )
}
