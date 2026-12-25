import { newId } from '../id'
import { useState } from 'react'
import { newPlace, update, usePlanner } from '../planner/store'

const NEW = '__new'

/** Choose a saved place, or name a new one without leaving the form. */
export function PlaceSelect({
  value,
  onChange,
  none = 'Not set',
}: {
  value: string | null
  onChange: (id: string | null) => void
  none?: string
}) {
  const { plan } = usePlanner()
  const [name, setName] = useState<string | null>(null)

  const add = () => {
    const trimmed = name?.trim()
    if (!trimmed) return
    const id = newId()
    update((p) => ({ ...p, locations: [...p.locations, newPlace(id, trimmed)] }))
    onChange(id)
    setName(null)
  }

  if (name !== null)
    return (
      <span className="flex gap-2">
        <input
          className="field"
          aria-label="Name of the new place"
          placeholder="Main library"
          maxLength={120}
          // The person has just asked to type a name.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            add()
          }}
        />
        <button type="button" className="btn-small" onClick={add}>
          Add
        </button>
        <button type="button" className="btn-small-quiet" onClick={() => setName(null)}>
          Cancel
        </button>
      </span>
    )
  return (
    <select
      className="field"
      value={value ?? ''}
      onChange={(event) =>
        event.target.value === NEW ? setName('') : onChange(event.target.value || null)
      }
    >
      <option value="">{none}</option>
      {plan.locations.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
      <option value={NEW}>Add a new place…</option>
    </select>
  )
}
