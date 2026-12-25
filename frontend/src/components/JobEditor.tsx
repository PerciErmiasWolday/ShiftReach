import { useState, type FormEvent } from 'react'
import { chicagoToday } from '../format'
import { JOB_COLORS, NOT_BLANK } from '../planner/display'
import { newRole } from '../planner/drafts'
import { deleteEmployer, saveEmployer } from '../planner/edit'
import { update, usePlanner } from '../planner/store'
import type { Employer, PayPeriod, Role } from '../planner/types'
import { Field, MinutesInput, MoneyInput } from './Field'
import { PlaceSelect } from './PlaceSelect'
import { Sheet } from './Sheet'

export function JobEditor({ job, onClose }: { job: Employer; onClose: () => void }) {
  const { plan } = usePlanner()
  const [e, setE] = useState(job)
  const exists = plan.employers.some((x) => x.id === job.id)
  const shiftsFor = (roleId?: string) =>
    plan.commitments.filter((c) => c.employer_id === job.id && (!roleId || c.role_id === roleId))
      .length
  const setRole = (id: string, change: Partial<Role>) =>
    setE((old) => ({
      ...old,
      roles: old.roles.map((r) => (r.id === id ? { ...r, ...change } : r)),
    }))

  const save = (event: FormEvent) => {
    event.preventDefault()
    const clean = {
      ...e,
      name: e.name.trim(),
      roles: e.roles.map((r) => ({
        ...r,
        name: r.name.trim(),
        rates: r.rates.filter((rate) => rate.hourly),
      })),
    }
    update((p) => saveEmployer(p, clean))
    onClose()
  }

  return (
    <Sheet title={exists ? 'Edit job' : 'Add a job'} onClose={onClose}>
      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <Field label="Employer">
            <input
              className="field"
              required
              maxLength={120}
              {...NOT_BLANK}
              value={e.name}
              onChange={(event) => setE({ ...e, name: event.target.value })}
            />
          </Field>
          <Field label="Usual workplace" hint="Used to check the travel between your commitments.">
            <PlaceSelect
              value={e.location_id}
              onChange={(location_id) => setE((old) => ({ ...old, location_id }))}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paid every">
              <select
                className="field"
                value={e.pay_period?.every ?? ''}
                onChange={(event) => {
                  const every = event.target.value as PayPeriod['every'] | ''
                  setE({
                    ...e,
                    pay_period: every
                      ? { every, starts: e.pay_period?.starts ?? chicagoToday() }
                      : null,
                  })
                }}
              >
                <option value="">Not set</option>
                <option value="week">Week</option>
                <option value="two_weeks">Two weeks</option>
                <option value="half_month">Half month (1st and 16th)</option>
                <option value="month">Month</option>
              </select>
            </Field>
            {(e.pay_period?.every === 'week' || e.pay_period?.every === 'two_weeks') && (
              <Field label="First day of any pay period">
                <input
                  type="date"
                  className="field"
                  required
                  value={e.pay_period.starts}
                  onChange={(event) =>
                    e.pay_period &&
                    setE({ ...e, pay_period: { ...e.pay_period, starts: event.target.value } })
                  }
                />
              </Field>
            )}
          </div>
          <fieldset>
            <legend className="mb-1.5 font-semibold">Colour in your calendar</legend>
            <div className="flex flex-wrap gap-2">
              {Object.entries(JOB_COLORS).map(([name, hex]) => (
                <label key={name} className="swatch" style={{ backgroundColor: hex }}>
                  <input
                    type="radio"
                    name="color"
                    className="sr-only"
                    aria-label={name}
                    checked={e.color === name}
                    onChange={() => setE({ ...e, color: name })}
                  />
                </label>
              ))}
            </div>
          </fieldset>

          {e.roles.map((r, index) => (
            <fieldset key={r.id} className="border-t-2 border-ink pt-4">
              <legend className="float-left mb-3 w-full font-display text-2xl font-black">
                {e.roles.length > 1 ? `Role ${index + 1}` : 'Role and pay'}
              </legend>
              <div className="clear-both space-y-4">
                <Field label="Role">
                  <input
                    className="field"
                    required
                    maxLength={120}
                    {...NOT_BLANK}
                    value={r.name}
                    onChange={(event) => setRole(r.id, { name: event.target.value })}
                  />
                </Field>
                <div>
                  <p className="mb-1.5 font-semibold">Pay before tax</p>
                  <ul className="space-y-2">
                    {r.rates.map((rate, i) => {
                      const change = (next: Partial<typeof rate>) =>
                        setRole(r.id, {
                          rates: r.rates.map((x, j) => (j === i ? { ...x, ...next } : x)),
                        })
                      return (
                        <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                          <MoneyInput
                            label={i ? `New rate ${i}` : 'Hourly rate'}
                            required={i > 0}
                            value={rate.hourly}
                            onChange={(hourly) => change({ hourly })}
                          />
                          {rate.effective_from !== null && (
                            <span className="flex items-center gap-2">
                              from
                              <input
                                type="date"
                                className="field w-44"
                                aria-label="Rate starts on"
                                required
                                value={rate.effective_from}
                                onChange={(event) => change({ effective_from: event.target.value })}
                              />
                              <button
                                type="button"
                                className="text-link min-h-11"
                                onClick={() =>
                                  setRole(r.id, { rates: r.rates.filter((_, j) => j !== i) })
                                }
                              >
                                Remove
                              </button>
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                  {exists && (
                    <button
                      type="button"
                      className="text-link mt-1 min-h-11"
                      onClick={() =>
                        setRole(r.id, {
                          rates: [...r.rates, { hourly: '', effective_from: chicagoToday() }],
                        })
                      }
                    >
                      Got a raise? Add a rate with a start date
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <Field label="Unpaid break">
                    <MinutesInput
                      value={r.break_minutes}
                      onChange={(m) => setRole(r.id, { break_minutes: m ?? 0 })}
                    />
                  </Field>
                  <Field label="Arrive early by">
                    <MinutesInput
                      value={r.preparation_minutes}
                      onChange={(m) => setRole(r.id, { preparation_minutes: m ?? 0 })}
                    />
                  </Field>
                  <Field label="Closing up takes">
                    <MinutesInput
                      value={r.closing_minutes}
                      onChange={(m) => setRole(r.id, { closing_minutes: m ?? 0 })}
                    />
                  </Field>
                </div>
                {e.roles.length > 1 &&
                  (shiftsFor(r.id) ? (
                    <p className="text-sm text-soft">
                      {shiftsFor(r.id)} of your shifts use this role, so it cannot be removed.
                    </p>
                  ) : (
                    <button
                      type="button"
                      className="text-link min-h-11"
                      onClick={() => setE({ ...e, roles: e.roles.filter((x) => x.id !== r.id) })}
                    >
                      Remove this role
                    </button>
                  ))}
              </div>
            </fieldset>
          ))}
          <button
            type="button"
            className="btn-small-quiet"
            onClick={() => setE({ ...e, roles: [...e.roles, newRole()] })}
          >
            Add another role
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 border-t-2 border-ink px-5 py-4">
          <button type="submit" className="btn">
            Save job
          </button>
          {exists && (
            <button
              type="button"
              className="text-link min-h-11"
              onClick={() => {
                update((p) => deleteEmployer(p, job.id), `${job.name} deleted.`)
                onClose()
              }}
            >
              Delete job{shiftsFor() ? ' and its shifts' : ''}
            </button>
          )}
        </div>
      </form>
    </Sheet>
  )
}
