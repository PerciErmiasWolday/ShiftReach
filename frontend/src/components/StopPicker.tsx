import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { searchStops, type Place } from '../api'
import { usePlanner } from '../planner/store'
import { DEMO } from '../mode'

interface StopPickerProps {
  label: string
  value: Place | null
  onChange: (place: Place | null) => void
  error?: string
}

const describe = (place: Place) => {
  const trains = place.routes.filter((r) => r.mode === 'train').map((r) => r.label)
  const buses = place.routes.filter((r) => r.mode === 'bus').map((r) => r.label)
  const parts = [...trains]
  if (buses.length)
    parts.push(
      `${buses.length === 1 ? 'Bus' : 'Buses'} ${buses.slice(0, 5).join(', ')}${buses.length > 5 ? '…' : ''}`,
    )
  return parts.join(' · ')
}

const ACCESS: Record<Place['step_free'], string> = {
  yes: '',
  partly: 'Only some platforms are step-free.',
  no: 'No step-free access.',
  unknown: 'Step-free access not known.',
}

/** Autocomplete over official stops, following the ARIA combobox pattern. */
export function StopPicker({ label, value, onChange, error }: StopPickerProps) {
  const id = useId()
  const stepFree = usePlanner().plan.settings.step_free
  const access = (place: Place) => (stepFree ? ACCESS[place.step_free] : '')
  const [text, setText] = useState(value?.name ?? '')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  // Wait for a pause in typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 180)
    return () => clearTimeout(timer)
  }, [text])

  const search = useQuery({
    queryKey: ['stops', query],
    queryFn: ({ signal }) => searchStops(query, signal),
    enabled: open && query.length >= 2,
    placeholderData: (previous) => previous,
  })
  const settled = query === text.trim()
  const results = open && query.length >= 2 ? (search.data ?? []) : []
  const empty = open && settled && query.length >= 2 && search.isSuccess && !results.length

  const choose = (place: Place) => {
    onChange(place)
    setText(place.name)
    setOpen(false)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setOpen(false)
    if (!results.length) return
    if (event.key === 'ArrowDown') setActive((active + 1) % results.length)
    else if (event.key === 'ArrowUp') setActive((active - 1 + results.length) % results.length)
    else if (event.key === 'Enter') {
      const place = results[active]
      if (place) choose(place)
    } else return
    event.preventDefault()
  }

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      <input
        id={id}
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={results.length ? `${id}-${active}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-hint`}
        autoComplete="off"
        placeholder={DEMO ? 'Such as Loop Plaza' : 'Station or street corner'}
        className={`field ${error ? 'border-signal' : ''}`}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setOpen(true)
          setActive(0)
          if (value) onChange(null)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      <p id={`${id}-hint`} className="mt-1.5 min-h-5 text-sm text-soft" aria-live="polite">
        {error ? (
          <span className="font-medium text-signal">{error}</span>
        ) : search.isError && open ? (
          <span className="font-medium text-signal">{search.error.message}</span>
        ) : empty ? (
          'No stop matches. Try a cross street, like “Halsted 63rd”.'
        ) : value ? (
          <>
            {describe(value)} <strong>{access(value)}</strong>
          </>
        ) : null}
      </p>
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        hidden={!results.length}
        className="absolute inset-x-0 top-[5rem] z-10 max-h-80 overflow-auto border-2 border-ink bg-white"
      >
        {results.map((place, index) => (
          // Keyboard use goes through the input above, which keeps focus.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <li
            key={place.place_id}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            className={`cursor-pointer px-3 py-2.5 ${index === active ? 'bg-lamp' : ''}`}
            onMouseEnter={() => setActive(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(place)}
          >
            <span className="block font-semibold">{place.name}</span>
            <span className="block text-sm">{describe(place)}</span>
            {access(place) && <span className="block text-sm font-semibold">{access(place)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
