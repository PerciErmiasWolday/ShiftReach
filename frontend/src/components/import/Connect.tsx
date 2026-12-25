import { useMutation, useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { goTo } from '../../device'
import { connectGoogle, listCalendars, prepareGoogle } from '../../google'
import { connectMicrosoft, listOutlook } from '../../microsoft'
import { RadioOption } from '../RadioOption'
import type { Source } from '../../pages/ImportPage'
import { usePlanner } from '../../planner/store'
import { getOverview, serverName, startSignIn } from '../../sync/server'
import { needsSignIn, PROVIDERS, readHere, type Provider } from '../../sync/sources'

type Where = 'browser' | 'server'

export function Connect({
  provider,
  onChoose,
}: {
  provider: Provider
  onChoose: (source: Source) => void
}) {
  const { name, here } = PROVIDERS[provider]
  const id = `from-${provider}`
  const service = useQuery({ queryKey: ['sync-service'], queryFn: getOverview, retry: false })
  const onServer = service.data?.providers.includes(serverName(provider)) ?? false
  const [picked, setPicked] = useState<Where>('browser')
  const where: Where = !here ? 'server' : onServer ? picked : 'browser'
  return (
    <section className="mt-10 border-t-8 border-ink pt-5" aria-labelledby={id}>
      <h2 id={id} className="subhead">
        From {name}
      </h2>
      {!here && !onServer ? (
        <p className="mt-3 max-w-2xl leading-relaxed">
          Not available on this copy of ShiftRun yet. Until it is, export your calendar as an .ics
          file and choose it above.
        </p>
      ) : (
        <div className="mt-3 max-w-2xl">
          <p className="leading-relaxed">
            Connect once and ShiftRun looks for changes by itself. It can only read: it never
            changes your calendar.
          </p>
          {onServer && <WhereChoice here={here} value={where} onChange={setPicked} />}
          {where === 'server' ? (
            <OnServer provider={provider} />
          ) : (
            <Here provider={provider} onChoose={onChoose} />
          )}
        </div>
      )}
    </section>
  )
}

function WhereChoice({
  here,
  value,
  onChange,
}: {
  here: boolean
  value: Where
  onChange: (value: Where) => void
}) {
  const group = useId()
  const option = (own: Where, title: string, hint: string) => (
    <RadioOption
      group={group}
      title={title}
      hint={hint}
      checked={value === own}
      onChoose={() => onChange(own)}
    />
  )
  return (
    <fieldset className="mt-4">
      <legend className="font-semibold">Where should it be read?</legend>
      {here &&
        option(
          'browser',
          'In this browser',
          'Checked while ShiftRun is open. You sign in again each time you open it, and with Google about every hour. ShiftRun’s server keeps nothing.',
        )}
      {option(
        'server',
        'On ShiftRun’s server',
        'Checked day and night, and you sign in once. The server keeps your sign-in and this calendar’s titles, places and times, encrypted, until you disconnect. It does not get your jobs, pay or notes.',
      )}
    </fieldset>
  )
}

function OnServer({ provider }: { provider: Provider }) {
  const start = useMutation({ mutationFn: () => startSignIn(provider), onSuccess: goTo })
  return (
    <>
      <button
        type="button"
        className="btn mt-4"
        disabled={start.isPending || start.isSuccess}
        onClick={() => start.mutate()}
      >
        Connect {PROVIDERS[provider].name}
      </button>
      {start.isError && <Problem text={start.error.message} />}
    </>
  )
}

const Problem = ({ text }: { text: string }) => (
  <p role="alert" className="mt-4 font-medium text-signal">
    {text}
  </p>
)

function Here({ provider, onChoose }: { provider: Provider; onChoose: (source: Source) => void }) {
  const { plan } = usePlanner()
  const { name, account } = PROVIDERS[provider]
  const google = provider === 'google'
  const ready = useQuery({
    queryKey: ['google-script'],
    queryFn: () => prepareGoogle().then(() => true),
    staleTime: Infinity,
    enabled: google,
  })
  const calendars = useMutation({
    mutationFn: async () => {
      if (!google) {
        await connectMicrosoft()
        return (await listOutlook()).map((c) => ({ id: c.id, name: c.name }))
      }
      await connectGoogle()
      return (await listCalendars()).map((c) => ({
        id: c.id,
        name: c.summaryOverride ?? c.summary,
      }))
    },
  })
  const events = useMutation({
    mutationFn: (id: string) => readHere(provider, id),
    onSuccess: (feed, id) =>
      onChoose({
        ...feed,
        file_name: calendars.data?.find((c) => c.id === id)?.name,
        where: 'browser',
      }),
  })
  const error = (google ? ready.error : null) ?? events.error ?? calendars.error
  const expired = needsSignIn(events.error)
  // Microsoft's window can be closed without us knowing, so that button always works.
  const blocked = google && (!ready.data || calendars.isPending)
  return (
    <>
      {(!calendars.data || expired) && (
        <button
          type="button"
          className="btn mt-4"
          disabled={blocked}
          onClick={() => {
            events.reset()
            calendars.mutate()
          }}
        >
          {!google && calendars.isPending ? `Open ${account}’s window again` : `Connect ${name}`}
        </button>
      )}
      {!google && calendars.isPending && (
        <p role="status" className="mt-3">
          Finish signing in in Microsoft’s window.
        </p>
      )}
      {calendars.data && !expired && (
        <CalendarList
          calendars={calendars.data}
          known={(id) => plan.calendars.some((k) => k.id === `${provider}:${id}`)}
          busy={events.isPending}
          onRead={(id) => events.mutate(id)}
        />
      )}
      {events.isPending && (
        <p role="status" className="mt-3">
          Reading the calendar…
        </p>
      )}
      {error && <Problem text={error.message} />}
      {google && ready.isError && (
        <button type="button" className="text-link min-h-11" onClick={() => void ready.refetch()}>
          Try again
        </button>
      )}
    </>
  )
}

export function CalendarList({
  calendars,
  known,
  busy,
  onRead,
}: {
  calendars: { id: string; name: string }[]
  known: (id: string) => boolean
  busy: boolean
  onRead: (id: string) => void
}) {
  return (
    <ul className="mt-4 border-t border-rule">
      {calendars.map((c) => (
        <li key={c.id} className="flex items-center justify-between border-b border-rule py-1">
          {c.name}
          <button
            type="button"
            className="text-link min-h-11"
            disabled={busy}
            aria-label={`Read ${c.name}`}
            onClick={() => onRead(c.id)}
          >
            {known(c.id) ? 'Check again' : 'Read'}
          </button>
        </li>
      ))}
    </ul>
  )
}
