import { useId } from 'react'

/** A radio button and, if needed, what choosing it means. */
export function RadioOption({
  group,
  title,
  hint,
  checked,
  onChoose,
}: {
  group: string
  title: string
  hint?: string
  checked: boolean
  onChoose: () => void
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-3 py-2">
      <input
        type="radio"
        id={id}
        name={group}
        className="mt-1 h-5 w-5 shrink-0 accent-ink"
        aria-describedby={hint && `${id}-hint`}
        checked={checked}
        onChange={onChoose}
      />
      <div>
        <label htmlFor={id} className="cursor-pointer font-semibold">
          {title}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-soft">
            {hint}
          </p>
        )}
      </div>
    </div>
  )
}
