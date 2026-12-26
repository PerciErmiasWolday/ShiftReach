import { Field, HoursInput, MinutesInput, MoneyInput } from '../components/Field'
import { Calendars } from '../components/sync/Calendars'
import { YourData } from '../components/YourData'
import { replaceAll, update, usePlanner } from '../planner/store'

export function SettingsPage() {
  const { plan, week_starts } = usePlanner()
  const setting = (change: Partial<typeof plan.settings>) =>
    update((p) => ({ ...p, settings: { ...p.settings, ...change } }))

  return (
    <div className="page max-w-3xl">
      <title>Settings | ShiftRun</title>
      <h1 className="headline text-5xl">Settings</h1>
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        <Field label="Your week starts on">
          <select
            className="field"
            value={week_starts}
            onChange={(event) =>
              replaceAll({ week_starts: event.target.value === 'sunday' ? 'sunday' : 'monday' })
            }
          >
            <option value="monday">Monday</option>
            <option value="sunday">Sunday</option>
          </select>
        </Field>
        <Field label="Time to spare between places">
          <MinutesInput
            value={plan.settings.buffer_minutes}
            onChange={(minutes) =>
              update((p) => ({
                ...p,
                settings: { ...p.settings, buffer_minutes: Math.min(minutes ?? 0, 240) },
              }))
            }
          />
        </Field>
        <Field label="Most changes on a bus or train trip">
          <select
            className="field"
            value={plan.settings.max_transfers}
            onChange={(event) =>
              update((p) => ({
                ...p,
                settings: { ...p.settings, max_transfers: Number(event.target.value) },
              }))
            }
          >
            <option value={0}>None, direct only</option>
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </Field>
        <div>
          <label className="flex min-h-11 items-center gap-3 font-semibold">
            <input
              type="checkbox"
              className="h-5 w-5 accent-ink"
              aria-describedby="step-free-hint"
              checked={plan.settings.step_free}
              onChange={(event) => setting({ step_free: event.target.checked })}
            />
            Only step-free bus and train trips
          </label>
          <p id="step-free-hint" className="text-sm text-soft">
            Does not know when an elevator is out of service.
          </p>
        </div>
        <Field label="What one bus or train trip costs you" hint="Leave empty if you have a pass.">
          <MoneyInput
            unit="a trip"
            value={plan.settings.fare ?? ''}
            onChange={(fare) => setting({ fare: /^\d{1,3}(\.\d{0,2})?$/.test(fare) ? fare : null })}
          />
        </Field>
        <Field label="Most hours you want to work in a week">
          <HoursInput
            max={168}
            value={plan.settings.max_week_minutes}
            onChange={(max_week_minutes) => setting({ max_week_minutes })}
          />
        </Field>
        <Field label="Least rest between shifts on different days">
          <HoursInput
            max={24}
            value={plan.settings.min_rest_minutes}
            onChange={(min_rest_minutes) => setting({ min_rest_minutes })}
          />
        </Field>
      </div>

      <Calendars />

      <YourData />
    </div>
  )
}
