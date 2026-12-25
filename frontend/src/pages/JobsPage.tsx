import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Field, MinutesInput } from '../components/Field'
import { JobEditor } from '../components/JobEditor'
import { PlaceSelect } from '../components/PlaceSelect'
import { chicagoToday, dateLabel, money } from '../format'
import { JOB_COLORS } from '../planner/display'
import { newJob } from '../planner/drafts'
import { deleteLocation, setTravel, travelBetween } from '../planner/edit'
import { update, usePlanner } from '../planner/store'
import type { Employer, Role } from '../planner/types'

function ratesText(role: Role) {
  if (!role.rates.length) return 'No pay rate yet'
  const today = chicagoToday()
  const byDate = [...role.rates].sort((a, b) =>
    (a.effective_from ?? '').localeCompare(b.effective_from ?? ''),
  )
  const past = byDate.filter((r) => (r.effective_from ?? '') <= today)
  const next = byDate.filter((r) => (r.effective_from ?? '') > today)
  return [
    ...past.slice(-1).map((r) => `${money(r.hourly)} an hour`),
    ...next.map((r) => `${money(r.hourly)} from ${dateLabel(r.effective_from ?? today)}`),
  ].join(', then ')
}

export function JobsPage() {
  const { plan } = usePlanner()
  const [editing, setEditing] = useState<Employer | null>(null)
  return (
    <div className="page">
      <title>Jobs | ShiftRun</title>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="headline text-5xl">Jobs</h1>
        <button type="button" className="btn" onClick={() => setEditing(newJob(plan))}>
          <Plus size={20} aria-hidden="true" /> Add a job
        </button>
      </div>
      {plan.employers.length ? (
        <ul className="mt-6 grid gap-4 lg:grid-cols-2">
          {plan.employers.map((job) => (
            <li key={job.id} className="border-2 border-ink">
              <div
                className="flex items-center justify-between gap-4 border-b-2 border-ink px-4 py-3"
                style={{ backgroundColor: JOB_COLORS[job.color] }}
              >
                <h2 className="font-display text-[1.75rem] font-black leading-none">{job.name}</h2>
                <button
                  type="button"
                  className="text-link min-h-11"
                  aria-label={`Edit ${job.name}`}
                  onClick={() => setEditing(job)}
                >
                  Edit
                </button>
              </div>
              <dl className="px-4 py-3">
                {job.roles.map((role) => (
                  <div key={role.id} className="flex flex-wrap justify-between gap-x-6 py-1">
                    <dt className="font-semibold">{role.name}</dt>
                    <dd>{ratesText(role)}</dd>
                  </div>
                ))}
                <div className="flex flex-wrap justify-between gap-x-6 py-1 text-soft">
                  <dt>Workplace</dt>
                  <dd>{plan.locations.find((l) => l.id === job.location_id)?.name ?? 'Not set'}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-6 max-w-xl text-lg">
          Add each place you work, with your hourly rate. You can have more than one role at the
          same employer.
        </p>
      )}
      <Places />
      {editing && <JobEditor key={editing.id} job={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function Places() {
  const { plan } = usePlanner()
  const [name, setName] = useState('')
  const pairs = plan.locations.flatMap((a, i) =>
    plan.locations.slice(i + 1).map((b) => [a, b] as const),
  )
  return (
    <section className="mt-14" aria-labelledby="places">
      <h2 id="places" className="subhead border-b-8 border-ink pb-3">
        Places and travel
      </h2>
      <p className="mt-4 max-w-2xl leading-relaxed">
        Your own estimates, door to door. They are used in both directions to check that you can get
        from one commitment to the next. Leave a trip empty if you never make it.
      </p>
      <div className="mt-6 grid gap-x-14 gap-y-10 lg:grid-cols-2">
        <div className="space-y-5">
          <Field label="Where you live">
            <PlaceSelect
              value={plan.settings.home_location_id}
              onChange={(id) =>
                update((p) => ({ ...p, settings: { ...p.settings, home_location_id: id } }))
              }
            />
          </Field>
          <div>
            <h3 className="font-semibold">Your places</h3>
            <ul>
              {plan.locations.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-4 border-b border-rule"
                >
                  {l.name}
                  <button
                    type="button"
                    className="text-link min-h-11"
                    aria-label={`Delete ${l.name}`}
                    onClick={() => update((p) => deleteLocation(p, l.id), `${l.name} deleted.`)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const trimmed = name.trim()
                if (!trimmed) return
                update((p) => ({
                  ...p,
                  locations: [...p.locations, { id: crypto.randomUUID(), name: trimmed }],
                }))
                setName('')
              }}
            >
              <input
                className="field"
                aria-label="New place"
                placeholder="Campus"
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <button type="submit" className="btn-small whitespace-nowrap">
                Add place
              </button>
            </form>
          </div>
        </div>
        {pairs.length > 0 && (
          <div>
            <h3 className="font-semibold">Travel times</h3>
            <ul>
              {pairs.map(([a, b]) => (
                <li
                  key={a.id + b.id}
                  className="flex items-center justify-between gap-4 border-b border-rule py-1.5"
                >
                  {a.name} to {b.name}
                  <MinutesInput
                    label={`Minutes from ${a.name} to ${b.name}`}
                    max={600}
                    value={travelBetween(plan, a.id, b.id) ?? null}
                    onChange={(minutes) => update((p) => setTravel(p, a.id, b.id, minutes))}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
