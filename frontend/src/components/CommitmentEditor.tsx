import { newId } from '../id'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { addDays, dateLabel, weekdayOf } from '../format'
import { KIND_NAMES, NOT_BLANK, WEEKDAYS } from '../planner/display'
import { deleteCommitment, saveCommitment, saveOneDate, skipDate } from '../planner/edit'
import { rateOn, type Editing } from '../planner/drafts'
import { update, usePlanner } from '../planner/store'
import type { Commitment, Kind, Status } from '../planner/types'
import { Field, MinutesInput, MoneyInput } from './Field'
import { PlaceSelect } from './PlaceSelect'
import { Sheet } from './Sheet'

const EXTRA_TIMES = [
  ['break_minutes', 'Unpaid break'],
  ['preparation_minutes', 'Arrive early by'],
  ['closing_minutes', 'Closing up takes'],
] as const

export function CommitmentEditor({
  editing,
  onClose,
  onDuplicate,
}: {
  editing: Editing
  onClose: () => void
  onDuplicate: (copy: Editing) => void
}) {
  const { plan } = usePlanner()
  const [c, setC] = useState(editing.commitment)
  const [error, setError] = useState<string | null>(null)
  const set = (change: Partial<Commitment>) => setC((old) => ({ ...old, ...change }))

  const { occurrence } = editing
  const inSeries = occurrence !== null && editing.commitment.repeat !== null
  const isShift = c.kind === 'shift'
  const job = plan.employers.find((e) => e.id === c.employer_id)
  const role = job?.roles.find((r) => r.id === c.role_id)

  const chooseKind = (kind: Kind) => {
    const first = plan.employers[0]
    set(
      kind === 'shift'
        ? {
            kind,
            protected: false,
            employer_id: c.employer_id ?? first?.id ?? null,
            role_id: c.role_id ?? first?.roles[0]?.id ?? null,
            location_id: c.location_id ?? first?.location_id ?? null,
          }
        : { kind, protected: kind !== 'study', status: 'confirmed' },
    )
  }
  const chooseJob = (id: string) => {
    const next = plan.employers.find((e) => e.id === id)
    if (next)
      set({ employer_id: id, role_id: next.roles[0]?.id ?? null, location_id: next.location_id })
  }

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (c.start === c.end) return setError('The start and end are the same time.')
    if (c.repeat && !c.repeat.weekdays.length)
      return setError('Choose at least one day to repeat on.')
    if (c.repeat?.until && c.repeat.until < c.date)
      return setError('The last day is before the first day.')
    const clean: Commitment = {
      ...c,
      title: c.title.trim(),
      hourly_override: c.hourly_override || null,
      ...(isShift ? {} : { employer_id: null, role_id: null }),
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    update((p) =>
      submitter?.value === 'one' && occurrence
        ? saveOneDate(p, clean, occurrence)
        : saveCommitment(p, clean),
    )
    onClose()
  }

  const remove = (oneDate: boolean) => {
    update(
      (p) => (oneDate && occurrence ? skipDate(p, c.id, occurrence) : deleteCommitment(p, c.id)),
      'Deleted.',
    )
    onClose()
  }

  if (isShift && !job)
    return (
      <Sheet title="Add a shift" onClose={onClose}>
        <div className="p-5">
          <p>Add the job first, so its pay rate can be used.</p>
          <Link to="/jobs" className="btn mt-5">
            Go to Jobs
          </Link>
          <button type="button" className="text-link ml-5" onClick={() => chooseKind('class')}>
            Add a class instead
          </button>
        </div>
      </Sheet>
    )

  return (
    <Sheet title={occurrence ? 'Edit' : 'Add to your week'} onClose={onClose}>
      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {c.source && (
            <p className="bg-sky-pale px-3 py-2 text-sm">
              Imported as “{c.source.title}”. Your changes here are kept when you import again.
            </p>
          )}
          <fieldset>
            <legend className="mb-1.5 font-semibold">What is it?</legend>
            <div className="flex flex-wrap gap-0.5">
              {(Object.keys(KIND_NAMES) as Kind[]).map((kind) => (
                <label key={kind} className="choice">
                  <input
                    type="radio"
                    name="kind"
                    className="sr-only"
                    checked={c.kind === kind}
                    onChange={() => chooseKind(kind)}
                  />
                  {KIND_NAMES[kind]}
                </label>
              ))}
            </div>
          </fieldset>

          {isShift ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Job">
                <select
                  className="field"
                  value={c.employer_id ?? ''}
                  onChange={(event) => chooseJob(event.target.value)}
                >
                  {plan.employers.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Role">
                <select
                  className="field"
                  value={c.role_id ?? ''}
                  onChange={(event) => set({ role_id: event.target.value })}
                >
                  {job?.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : (
            <Field label="Name">
              <input
                className="field"
                required
                maxLength={120}
                {...NOT_BLANK}
                placeholder={c.kind === 'class' ? 'Algorithms' : ''}
                value={c.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-[1.4fr_1fr_1fr]">
            <div className="col-span-2 sm:col-span-1">
              <Field label={c.repeat ? 'First day' : 'Day'}>
                <input
                  type="date"
                  className="field"
                  required
                  min="2000-01-01"
                  max="2099-12-31"
                  value={c.date}
                  onChange={(event) => set({ date: event.target.value })}
                />
              </Field>
            </div>
            <Field label="Starts">
              <input
                type="time"
                className="field"
                required
                value={c.start.slice(0, 5)}
                onChange={(event) => set({ start: event.target.value })}
              />
            </Field>
            <Field label="Ends">
              <input
                type="time"
                className="field"
                required
                value={c.end.slice(0, 5)}
                onChange={(event) => set({ end: event.target.value })}
              />
            </Field>
          </div>
          {c.end && c.date && c.end < c.start && (
            <p className="bg-sky-pale px-3 py-2 text-sm">
              Runs past midnight and ends the next day
              {c.repeat ? '' : `, ${dateLabel(c.date, 1)}`}.
            </p>
          )}

          <div>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="h-5 w-5 accent-ink"
                checked={c.repeat !== null}
                onChange={(event) =>
                  set({
                    repeat: event.target.checked
                      ? { weekdays: [weekdayOf(c.date)], until: null }
                      : null,
                  })
                }
              />
              Repeats every week
            </label>
            {c.repeat && (
              <div className="mt-1 space-y-4 border-l-8 border-sky pl-4">
                <fieldset>
                  <legend className="sr-only">Repeat on</legend>
                  <div className="flex flex-wrap gap-0.5">
                    {WEEKDAYS.map((name, i) => (
                      <label key={name} className="choice px-3">
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={c.repeat?.weekdays.includes(i) ?? false}
                          onChange={(event) => {
                            if (!c.repeat) return
                            const others = c.repeat.weekdays.filter((d) => d !== i)
                            set({
                              repeat: {
                                ...c.repeat,
                                weekdays: event.target.checked ? [...others, i].sort() : others,
                              },
                            })
                          }}
                        />
                        {name}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Field label="Last day (optional)">
                  <input
                    type="date"
                    className="field"
                    value={c.repeat.until ?? ''}
                    onChange={(event) =>
                      c.repeat &&
                      set({ repeat: { ...c.repeat, until: event.target.value || null } })
                    }
                  />
                </Field>
              </div>
            )}
          </div>

          <div>
            {!c.online && (
              <Field label="Where">
                <PlaceSelect value={c.location_id} onChange={(id) => set({ location_id: id })} />
              </Field>
            )}
            <label className="mt-1 flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="h-5 w-5 accent-ink"
                checked={c.online}
                onChange={(event) => set({ online: event.target.checked })}
              />
              Online, no travel needed
            </label>
          </div>

          {isShift && (
            <Field
              label="Status"
              hint={
                c.status === 'confirmed'
                  ? undefined
                  : 'Kept out of your projected pay until you confirm it.'
              }
            >
              <select
                className="field"
                value={c.status}
                onChange={(event) => set({ status: event.target.value as Status })}
              >
                <option value="confirmed">Confirmed</option>
                <option value="optional">Optional, still deciding</option>
                <option value="requested">Requested, waiting to hear</option>
              </select>
            </Field>
          )}
          {!isShift && (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="h-5 w-5 accent-ink"
                checked={c.protected}
                onChange={(event) => set({ protected: event.target.checked })}
              />
              Protected: optional shifts must work around it
            </label>
          )}

          <details>
            <summary className="w-fit cursor-pointer py-2 font-semibold">
              {isShift ? 'Pay, breaks and notes' : 'Extra time and notes'}
            </summary>
            <div className="space-y-4 pt-3">
              {isShift && (
                <Field
                  label="Different pay for this shift"
                  hint="Leave empty to use the job’s usual rate."
                >
                  <MoneyInput
                    value={c.hourly_override ?? ''}
                    placeholder={role && rateOn(role, c.date)?.hourly}
                    onChange={(amount) => set({ hourly_override: amount })}
                  />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {EXTRA_TIMES.filter(([key]) => isShift || key !== 'break_minutes').map(
                  ([key, label]) => (
                    <Field key={key} label={label}>
                      <MinutesInput
                        value={c[key]}
                        placeholder={isShift ? (role?.[key] ?? 0) : 0}
                        onChange={(minutes) => set({ [key]: minutes })}
                      />
                    </Field>
                  ),
                )}
              </div>
              <Field label="Notes">
                <textarea
                  className="field h-24 py-2"
                  maxLength={2000}
                  value={c.notes}
                  onChange={(event) => set({ notes: event.target.value })}
                />
              </Field>
            </div>
          </details>
        </div>

        <div className="border-t-2 border-ink px-5 py-4">
          {error && (
            <p role="alert" className="mb-3 font-medium text-signal">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="submit" value="all" className="btn">
              {inSeries ? 'Save every week' : 'Save'}
            </button>
            {inSeries && (
              <button type="submit" value="one" className="btn-small-quiet">
                Save {dateLabel(occurrence)} only
              </button>
            )}
          </div>
          {occurrence && (
            <div className="mt-3 flex flex-wrap gap-x-5 text-[0.9375rem]">
              {inSeries && (
                <button type="button" className="text-link min-h-11" onClick={() => remove(true)}>
                  Delete {dateLabel(occurrence)} only
                </button>
              )}
              <button type="button" className="text-link min-h-11" onClick={() => remove(false)}>
                {inSeries ? 'Delete every week' : 'Delete'}
              </button>
              <button
                type="button"
                className="text-link min-h-11"
                onClick={() =>
                  onDuplicate({
                    occurrence: null,
                    commitment: {
                      ...c,
                      id: newId(),
                      date: addDays(occurrence, 1),
                      repeat: null,
                      skip_dates: [],
                      source: null,
                    },
                  })
                }
              >
                Copy to the next day
              </button>
            </div>
          )}
        </div>
      </form>
    </Sheet>
  )
}
