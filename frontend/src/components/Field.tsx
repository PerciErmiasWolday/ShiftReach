import type { ReactNode } from 'react'

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-soft">{hint}</span>}
    </label>
  )
}

/** Whole minutes from 0 to `max`. An empty box means "not set" and is reported as null. */
export function MinutesInput({
  value,
  onChange,
  placeholder,
  max = 240,
  label,
}: {
  value: number | null
  onChange: (minutes: number | null) => void
  placeholder?: number
  max?: number
  label?: string
}) {
  return (
    <span className="flex items-center gap-2">
      <input
        type="number"
        className="field w-24"
        min={0}
        max={max}
        aria-label={label}
        placeholder={placeholder?.toString()}
        value={value ?? ''}
        onChange={(event) =>
          onChange(
            event.target.value === ''
              ? null
              : Math.min(Math.max(0, Math.round(event.target.valueAsNumber)), max),
          )
        }
      />
      min
    </span>
  )
}

/** `digits` before the decimal point: 4 for a rate, 6 for a whole pay cheque. The server has the
 * same limits, and turns down everything if one amount is outside them. */
export function MoneyInput({
  value,
  onChange,
  required,
  placeholder,
  label,
  unit = 'an hour',
  digits = 4,
  positive = false,
}: {
  value: string
  unit?: string
  digits?: number
  positive?: boolean
  onChange: (amount: string) => void
  required?: boolean
  placeholder?: string
  label?: string
}) {
  return (
    <span className="flex items-center gap-2">
      $
      <input
        type="text"
        inputMode="decimal"
        className="field w-28"
        pattern={`${positive ? '(?=.*[1-9])' : ''}\\d{1,${digits}}(\\.\\d{1,2})?`}
        title={`An amount like 17.50${positive ? ', more than zero' : ''}`}
        aria-label={label}
        required={required}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value.trim())}
      />
      {unit}
    </span>
  )
}

/** Whole and half hours, kept as minutes. */
export const HoursInput = ({
  value,
  onChange,
  max,
  label,
}: {
  value: number | null
  onChange: (minutes: number | null) => void
  max: number
  label?: string
}) => (
  <span className="flex items-center gap-2">
    <input
      type="number"
      className="field w-24"
      min={0}
      max={max}
      step="any"
      aria-label={label}
      value={value === null ? '' : Math.round((value / 60) * 100) / 100}
      onChange={(event) =>
        onChange(
          event.target.value === ''
            ? null
            : Math.min(Math.max(0, Math.round(event.target.valueAsNumber * 60)), max * 60),
        )
      }
    />
    hr
  </span>
)
