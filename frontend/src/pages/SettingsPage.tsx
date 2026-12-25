import { Link } from 'react-router-dom'
import { Field, HoursInput, MinutesInput, MoneyInput } from '../components/Field'
import { YourData } from '../components/YourData'
import { clock, day } from '../format'
import { disconnectGoogle } from '../google'
import { disconnect } from '../planner/edit'
import { replaceAll, update, usePlanner } from '../planner/store'
import type { Calendar } from '../planner/types'

export function SettingsPage() {
  const { plan, week_starts } = usePlanner()
  const setting = (change: Partial<typeof plan.settings>) =>
    update((p) => ({ ...p, settings: { ...p.settings, ...change } }))

  const stopFollowing = (calendar: Calendar, keepShifts: boolean) => {
    if (calendar.id.startsWith('google:')) disconnectGoogle()
    update((p) => disconnect(p, calendar.id, keepShifts), `${calendar.name} disconnected.`)
  }

  return (
    <div className="page max-w-3xl">
      <title>Settings | ShiftRun</title>
      <h1 className="headline text-5xl">Settings</h1>
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        <Field label="Your week starts on" hint="Weekly pay is added up from this day.">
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
        <Field label="Time to spare between places" hint="Anything less is marked as tight.">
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
            Uses only stops and vehicles marked wheelchair accessible. It does not know when an
            elevator is out of service.
          </p>
        </div>
        <Field label="What one bus or train trip costs you" hint="Leave empty if you have a pass.">
          <MoneyInput
            unit="a trip"
            value={plan.settings.fare ?? ''}
            onChange={(fare) => setting({ fare: /^\d{1,3}(\.\d{0,2})?$/.test(fare) ? fare : null })}
          />
        </Field>
        <Field label="Most hours you want to work in a week" hint="Used when choosing shifts.">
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
      <p className="mt-4 max-w-2xl text-soft">
        The hours limit is your own. ShiftRun does not know the rules of your visa, school or
        employer, and does not check them.
      </p>

      <h2 className="subhead mt-14 border-b-8 border-ink pb-3">Calendars</h2>
      {plan.calendars.length > 0 && (
        <ul>
          {plan.calendars.map((c) => (
            <li key={c.id} className="border-b border-rule py-3">
              <p className="font-semibold">{c.name}</p>
              <p className="text-soft">
                {c.id.startsWith('google:') ? 'Google Calendar' : 'File'}
                {c.imported_at &&
                  `, last imported ${day(c.imported_at)} at ${clock(c.imported_at)}`}
              </p>
              <div className="flex flex-wrap gap-x-5">
                <button
                  type="button"
                  className="text-link min-h-11"
                  onClick={() => stopFollowing(c, true)}
                >
                  Disconnect, keep its shifts
                </button>
                <button
                  type="button"
                  className="text-link min-h-11"
                  onClick={() => stopFollowing(c, false)}
                >
                  Disconnect and delete its shifts
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {plan.calendars.some((c) => c.id.startsWith('google:')) && (
        <p className="mt-3 text-soft">
          ShiftRun keeps no Google sign-in. To take back the permission as well, remove ShiftRun{' '}
          <a
            className="text-link"
            href="https://myaccount.google.com/permissions"
            target="_blank"
            rel="noreferrer"
          >
            in your Google account
          </a>
          .
        </p>
      )}
      <Link to="/import" className="text-link mt-3 inline-block py-2">
        Import a calendar
      </Link>

      <YourData />
      <p className="mt-14">
        <Link to="/help" className="text-link py-1">
          Help, limits and reporting a problem
        </Link>
      </p>
    </div>
  )
}
