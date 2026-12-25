import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { compareWeeks } from '../api'
import { AnalysisProblem } from '../components/AnalysisProblem'
import { ClashNote } from '../components/ClashNote'
import { ConflictList } from '../components/ConflictList'
import { Field, MinutesInput, MoneyInput } from '../components/Field'
import { OptimizeTabs } from '../components/Tabs'
import { WeekNav, type Week } from '../components/WeekNav'
import { clock, dateLabel, duration, durationChange, money, moneyChange } from '../format'
import { usePlanner } from '../planner/store'
import type { Comparison, Item, Plan } from '../planner/types'
import { useAnalysis } from '../planner/useAnalysis'
import { applyWhatIf, type WhatIf } from '../planner/whatIf'

const TYPES: Record<WhatIf['type'], string> = {
  accept: 'I take an optional shift',
  drop: 'I give up something',
  late: 'I finish late',
  move: 'Something moves to another place',
  wage: 'My hourly pay changes',
  trip: 'I travel another way, such as a shared ride',
}

export function WhatIfPage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  const [changes, setChanges] = useState<WhatIf[]>([])
  const after = changes.reduce(applyWhatIf, plan)
  const items = useAnalysis(week.start).data?.items ?? []
  const result = useQuery({
    queryKey: ['compare', plan, after, week.start],
    queryFn: () => compareWeeks(plan, after, week.start),
    enabled: changes.length > 0,
    placeholderData: keepPreviousData,
    gcTime: 60_000,
  })
  return (
    <>
      <OptimizeTabs />
      <div className="page max-w-5xl">
        <title>What if | ShiftRun</title>
        <h1 className="headline text-5xl">What if…</h1>
        <p className="mt-4 max-w-2xl leading-relaxed">
          Try a change and see what it does to your week. Nothing here is saved, and your real
          schedule stays as it is.
        </p>
        <div className="mt-4">
          <WeekNav
            start={week.start}
            setStart={(date) => {
              week.setStart(date)
              setChanges([])
            }}
          />
        </div>
        <ChangeForm
          key={week.start}
          items={items}
          onAdd={(change) => setChanges([...changes, change])}
        />
        {changes.length > 0 && (
          <>
            <h2 className="mt-8 font-display text-2xl font-black">Trying out</h2>
            <ul className="border-t-4 border-ink">
              {changes.map((change, i) => (
                <li
                  key={i}
                  className="flex items-center justify-between gap-4 border-b border-rule py-1"
                >
                  {describeChange(change, plan, items)}
                  <button
                    type="button"
                    className="text-link min-h-11"
                    aria-label={`Remove change ${i + 1}`}
                    onClick={() => setChanges(changes.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="btn-small-quiet mt-3" onClick={() => setChanges([])}>
              Start again
            </button>
            {result.error && (
              <div className="mt-6">
                <AnalysisProblem error={result.error} />
              </div>
            )}
            {result.data && <Difference data={result.data} />}
          </>
        )}
      </div>
    </>
  )
}

function describeChange(c: WhatIf, plan: Plan, items: Item[]) {
  const place = (id: string) => plan.locations.find((l) => l.id === id)?.name ?? ''
  if (c.type === 'wage') {
    const job = plan.employers.find((e) => e.id === c.employer_id)
    return `${job?.name}: ${money(c.hourly)} an hour`
  }
  if (c.type === 'trip')
    return `${place(c.from)} to ${place(c.to)}: ${duration(c.minutes)}${c.cost ? `, ${money(c.cost)} a trip` : ''}`
  const item = items.find((i) => i.commitment_id === c.id && i.date === c.date)
  const what = `${item?.title ?? 'This'}, ${dateLabel(c.date)}`
  switch (c.type) {
    case 'accept':
      return `Take ${what}`
    case 'drop':
      return `Give up ${what}`
    case 'late':
      return `${what}: finish ${duration(c.minutes)} late`
    case 'move':
      return `${what}: at ${place(c.location_id)}`
  }
}

function ChangeForm({ items, onAdd }: { items: Item[]; onAdd: (change: WhatIf) => void }) {
  const { plan } = usePlanner()
  const [type, setType] = useState<WhatIf['type']>('late')
  const [key, setKey] = useState('')
  const [minutes, setMinutes] = useState<number | null>(20)
  const [place, setPlace] = useState('')
  const [from, setFrom] = useState('')
  const [role, setRole] = useState('')
  const [amount, setAmount] = useState('')
  const samePlace = type === 'trip' && from !== '' && from === place
  const roles = plan.employers.flatMap((e) => e.roles.map((r) => ({ job: e, role: r })))
  const usable = items.filter((i) => (type === 'accept' ? !i.firm : i.firm))
  const onItem = type === 'accept' || type === 'drop' || type === 'late' || type === 'move'

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const item = items.find((i) => i.key === key)
    const on = item && { id: item.commitment_id, date: item.date }
    if (type === 'wage') {
      const found = roles.find((r) => r.role.id === role)
      if (found) onAdd({ type, employer_id: found.job.id, role_id: role, hourly: amount })
    } else if (type === 'trip') {
      if (samePlace) return
      onAdd({ type, from, to: place, minutes: minutes ?? 0, cost: amount || null })
    } else if (on) {
      if (type === 'late') onAdd({ type, ...on, minutes: minutes ?? 0 })
      else if (type === 'move') onAdd({ type, ...on, location_id: place })
      else onAdd({ type, ...on })
    }
    setKey('')
  }
  const placeOptions = plan.locations.map((l) => (
    <option key={l.id} value={l.id}>
      {l.name}
    </option>
  ))
  return (
    <form
      onSubmit={submit}
      aria-label="Try a change"
      className="mt-6 grid items-end gap-x-6 gap-y-4 bg-sky-pale px-5 py-5 md:grid-cols-2"
    >
      <Field label="What if">
        <select
          className="field"
          value={type}
          onChange={(event) => {
            setType(event.target.value as WhatIf['type'])
            setKey('')
          }}
        >
          {(Object.keys(TYPES) as WhatIf['type'][]).map((t) => (
            <option key={t} value={t}>
              {TYPES[t]}
            </option>
          ))}
        </select>
      </Field>
      {onItem && (
        <Field label="Which one">
          <select
            className="field"
            required
            value={key}
            onChange={(event) => setKey(event.target.value)}
          >
            <option value="">{usable.length ? 'Choose…' : 'Nothing like that this week'}</option>
            {usable.map((i) => (
              <option key={i.key} value={i.key}>
                {i.title}, {dateLabel(i.date)}, {clock(i.start)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {type === 'wage' && (
        <>
          <Field label="Role">
            <select
              className="field"
              required
              value={role}
              onChange={(event) => setRole(event.target.value)}
            >
              <option value="">Choose…</option>
              {roles.map(({ job, role: r }) => (
                <option key={r.id} value={r.id}>
                  {job.name}, {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="New rate">
            <MoneyInput required value={amount} onChange={setAmount} />
          </Field>
        </>
      )}
      {type === 'trip' && (
        <Field label="From">
          <select
            className="field"
            required
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          >
            <option value="">Choose…</option>
            {placeOptions}
          </select>
        </Field>
      )}
      {(type === 'trip' || type === 'move') && (
        <Field label={type === 'trip' ? 'To' : 'New place'}>
          <select
            className="field"
            required
            value={place}
            onChange={(event) => setPlace(event.target.value)}
          >
            <option value="">Choose…</option>
            {placeOptions}
          </select>
        </Field>
      )}
      {(type === 'late' || type === 'trip') && (
        <Field label={type === 'late' ? 'How late' : 'Door to door'}>
          <MinutesInput value={minutes} onChange={setMinutes} />
        </Field>
      )}
      {type === 'trip' && (
        <Field label="Cost">
          <MoneyInput unit="a trip" value={amount} onChange={setAmount} />
        </Field>
      )}
      {samePlace && (
        <p role="alert" className="font-medium md:col-span-2">
          Choose two different places.
        </p>
      )}
      <button type="submit" className="btn w-fit">
        Try it
      </button>
    </form>
  )
}

function Difference({ data }: { data: Comparison }) {
  const { before, after, difference: d } = data
  const hourly = (value: string | null) => (value ? money(value) : 'None')
  const rows: [string, string, string, string][] = [
    [
      'Pay before tax',
      money(before.confirmed.gross),
      money(after.confirmed.gross),
      moneyChange(d.gross),
    ],
    [
      'Paid hours',
      duration(before.confirmed.minutes),
      duration(after.confirmed.minutes),
      durationChange(d.minutes),
    ],
    [
      'Travel time',
      duration(before.travel.minutes),
      duration(after.travel.minutes),
      durationChange(d.travel_minutes),
    ],
    [
      'Travel costs',
      money(before.travel.cost),
      money(after.travel.cost),
      moneyChange(d.travel_cost),
    ],
    [
      'Pay after travel',
      money(before.after_travel),
      money(after.after_travel),
      moneyChange(d.after_travel),
    ],
    [
      'Per hour, travel included',
      hourly(before.hourly_after_travel),
      hourly(after.hourly_after_travel),
      d.hourly_after_travel ? moneyChange(d.hourly_after_travel) : '',
    ],
  ]
  return (
    <div aria-live="polite">
      <table className="mt-8 w-full text-right">
        <caption className="subhead pb-3 text-left">What changes</caption>
        <thead>
          <tr className="border-b-8 border-ink text-sm">
            <td />
            <th scope="col" className="px-2 py-2 font-semibold">
              Now
            </th>
            <th scope="col" className="px-2 font-semibold">
              What if
            </th>
            <th scope="col" className="px-2 font-semibold">
              Difference
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, a, b, change]) => (
            <tr key={label} className="border-b border-rule">
              <th scope="row" className="py-3 pr-2 text-left font-semibold">
                {label}
              </th>
              <td className="px-2">{a}</td>
              <td className="px-2">{b}</td>
              <td
                className={`px-2 font-semibold ${change === 'no change' ? 'font-normal text-soft' : ''}`}
              >
                {change}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ClashNote clashing={after.clashing} />
      {data.new_conflicts.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 font-display text-2xl font-black">New problems</h2>
          <ConflictList conflicts={data.new_conflicts} />
        </section>
      )}
      {data.resolved_conflicts.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 font-display text-2xl font-black">Problems this solves</h2>
          <ul className="space-y-0.5">
            {data.resolved_conflicts.map((c) => (
              <li key={c.id} className="bg-sky-pale px-4 py-3">
                {c.summary}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!data.new_conflicts.length && !data.resolved_conflicts.length && (
        <p className="mt-5">No clashes appear or go away.</p>
      )}
    </div>
  )
}
