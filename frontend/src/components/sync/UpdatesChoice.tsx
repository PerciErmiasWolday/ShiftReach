import { useId } from 'react'
import { RadioOption } from '../RadioOption'

type Updates = 'review' | 'auto'

/** What happens when a calendar changes. Asking first is the default. */
export function UpdatesChoice({
  name,
  value,
  onChange,
}: {
  name: string
  value: Updates
  onChange: (value: Updates) => void
}) {
  const group = useId()
  const option = (own: Updates, title: string, hint?: string) => (
    <RadioOption
      group={group}
      title={title}
      hint={hint}
      checked={value === own}
      onChoose={() => onChange(own)}
    />
  )
  return (
    <fieldset>
      <legend className="font-semibold">When {name} changes</legend>
      {option('review', 'Show me first')}
      {option('auto', 'Update my schedule', 'You are still asked when it is not clear.')}
    </fieldset>
  )
}
