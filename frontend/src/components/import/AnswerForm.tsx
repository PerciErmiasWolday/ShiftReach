import { useState } from 'react'
import { Link } from 'react-router-dom'
import { clockText, dateLabel } from '../../format'
import { KIND_NAMES } from '../../planner/display'
import { usePlanner } from '../../planner/store'
import type { Change, Kind, Rule } from '../../planner/types'
import { Field } from '../Field'
import { PlaceSelect } from '../PlaceSelect'

/** Ask what events with this title are. Nothing is guessed: not the job, the pay or the place. */
export function AnswerForm({
  title,
  changes,
  onAnswer,
}: {
  title: string
  changes: Change[]
  onAnswer: (rule: Rule) => void
}) {
  const { plan } = usePlanner()
  const [choice, setChoice] = useState('')
  const [text, setText] = useState(title)
  const [place, setPlace] = useState<string | null>(null)
  const roles = plan.employers.flatMap((e) => e.roles.map((r) => ({ job: e, role: r })))
  const picked = roles.find(({ role }) => `role:${role.id}` === choice)
  const [first] = changes

  return (
    <form
      className="border-2 border-ink"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        const kind = picked ? 'shift' : choice === 'skip' ? 'personal' : (choice as Kind)
        const wanted = text.trim() || title
        onAnswer({
          match: wanted === title ? 'is' : 'contains',
          text: wanted,
          skip: choice === 'skip',
          kind,
          employer_id: picked?.job.id ?? null,
          role_id: picked?.role.id ?? null,
          location_id: choice === 'skip' ? null : place,
          online: false,
          protected: kind === 'class' || kind === 'exam' || kind === 'appointment',
          status: 'confirmed',
        })
      }}
    >
      <div className="bg-sky px-4 py-2.5">
        <h4 className="text-lg font-semibold">{title}</h4>
        {first && (
          <p>
            {changes.length > 1 && `${changes.length} events, first `}
            {dateLabel(first.date)}, {first.start && clockText(first.start)} to{' '}
            {first.end && clockText(first.end)}
            {first.location && `, at ${first.location}`}
          </p>
        )}
      </div>
      <div className="grid items-end gap-4 px-4 py-4 sm:grid-cols-2">
        <Field label="This is">
          <select
            className="field"
            required
            value={choice}
            onChange={(event) => {
              setChoice(event.target.value)
              const job = roles.find(({ role }) => `role:${role.id}` === event.target.value)?.job
              if (job) setPlace(job.location_id)
            }}
          >
            <option value="">Choose…</option>
            {roles.length > 0 && (
              <optgroup label="A shift">
                {roles.map(({ job, role }) => (
                  <option key={role.id} value={`role:${role.id}`}>
                    {job.name}, {role.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Not paid work">
              {(Object.keys(KIND_NAMES) as Kind[])
                .filter((kind) => kind !== 'shift')
                .map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_NAMES[kind]}
                  </option>
                ))}
            </optgroup>
            <option value="skip">Leave these out</option>
          </select>
        </Field>
        {choice !== 'skip' && (
          <Field label="Where">
            <PlaceSelect value={place} onChange={setPlace} />
          </Field>
        )}
        <Field label="For titles with" hint="Shorten it to cover similar titles too.">
          <input
            className="field"
            maxLength={300}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <button type="submit" className="btn-small h-12 w-fit self-start sm:mt-8">
          Save answer
        </button>
      </div>
      {!roles.length && (
        <p className="px-4 pb-4 text-soft">
          Is this paid work?{' '}
          <Link to="/jobs" className="text-link">
            Add the job first
          </Link>
          , then import again.
        </p>
      )}
    </form>
  )
}
