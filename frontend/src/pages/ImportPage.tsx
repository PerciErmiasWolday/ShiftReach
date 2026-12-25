import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { previewImport, type ImportQuestion } from '../api'
import { AnswerForm } from '../components/import/AnswerForm'
import { ChangeGroup } from '../components/import/ChangeGroup'
import { addDays, chicagoToday, weekStart } from '../format'
import {
  connectGoogle,
  googleIsSetUp,
  listCalendars,
  listEvents,
  prepareGoogle,
  SignInExpired,
} from '../google'
import { acceptedByDefault, applyImport, setRules } from '../planner/edit'
import { replaceAll, usePlanner } from '../planner/store'
import type { Change, ImportPreview, Plan } from '../planner/types'
import { noteCount } from '../testNotes'

/** Half a year is a semester, or as far ahead as shifts are posted. */
const DAYS_AHEAD = 180
type Source = Pick<ImportQuestion, 'ics' | 'file_name' | 'google' | 'google_calendar_id'>

const SECTIONS: { state: Change['state']; title: string; hint?: string }[] = [
  { state: 'new', title: 'New' },
  { state: 'changed', title: 'Changed in the calendar', hint: 'Your pay, role and notes stay.' },
  {
    state: 'both_changed',
    title: 'Changed in both places',
    hint: 'Ticked: use the calendar’s time. Unticked: keep yours.',
  },
  { state: 'removed', title: 'No longer in the calendar', hint: 'Ticked ones will be deleted.' },
  {
    state: 'duplicate',
    title: 'Maybe already here',
    hint: 'Left out unless you tick them, so nothing is paid twice.',
  },
  {
    state: 'missing',
    title: 'Not in this file',
    hint: 'The file may cover only part of your calendar. Tick the ones to delete.',
  },
]

export function ImportPage() {
  const [source, setSource] = useState<Source | null>(null)
  return (
    <div className="page max-w-4xl">
      <title>Import a calendar | ShiftRun</title>
      <h1 className="headline text-5xl">Import a calendar</h1>
      {source ? (
        <Review source={source} onBack={() => setSource(null)} />
      ) : (
        <Choose onChoose={setSource} />
      )}
    </div>
  )
}

function Choose({ onChoose }: { onChoose: (source: Source) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <p className="mt-4 max-w-2xl text-lg leading-relaxed">
        Bring in shifts and classes from another calendar. You see every change first, and nothing
        is added until you say so.
      </p>
      <section className="mt-8 border-t-8 border-ink pt-5" aria-labelledby="from-file">
        <h2 id="from-file" className="subhead">
          From a file
        </h2>
        <p className="mt-3 max-w-2xl leading-relaxed">
          Google Calendar, Outlook, Apple Calendar and many scheduling sites can export an .ics
          file. Import a newer copy later, and only what changed is updated.
        </p>
        <button type="button" className="btn mt-4" onClick={() => input.current?.click()}>
          Choose an .ics file
        </button>
        <input
          ref={input}
          type="file"
          accept=".ics,text/calendar"
          className="hidden"
          aria-label="Calendar file"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void file.text().then((ics) => onChoose({ ics, file_name: file.name }))
          }}
        />
      </section>
      <section className="mt-10 border-t-8 border-ink pt-5" aria-labelledby="from-google">
        <h2 id="from-google" className="subhead">
          From Google Calendar
        </h2>
        {googleIsSetUp ? (
          <Google onChoose={onChoose} />
        ) : (
          <p className="mt-3 max-w-2xl leading-relaxed">
            Not available on this copy of ShiftRun yet. Until it is, export your Google calendar as
            a file: on a computer, open Google Calendar’s settings, choose the calendar, then
            “Export calendar”.
          </p>
        )}
      </section>
      <p className="mt-10 max-w-2xl leading-relaxed text-soft">
        WhenToWork shifts can come in the same way, if your schedule is already in one of your
        calendars. ShiftRun never asks for your WhenToWork password.
      </p>
    </>
  )
}

function Google({ onChoose }: { onChoose: (source: Source) => void }) {
  const { plan } = usePlanner()
  const ready = useQuery({
    queryKey: ['google-script'],
    queryFn: () => prepareGoogle().then(() => true),
    staleTime: Infinity,
  })
  const calendars = useMutation({
    mutationFn: async () => {
      await connectGoogle()
      return listCalendars()
    },
  })
  const first = weekStart(chicagoToday(), 'monday')
  const events = useMutation({
    mutationFn: (id: string) => listEvents(id, first, addDays(first, DAYS_AHEAD + 1)),
    onSuccess: (google, id) => {
      const found = calendars.data?.find((c) => c.id === id)
      const name = found?.summaryOverride ?? found?.summary
      onChoose({ google, google_calendar_id: id, file_name: name })
    },
  })
  const error = ready.error ?? events.error ?? calendars.error
  const expired = events.error instanceof SignInExpired
  return (
    <div className="mt-3 max-w-2xl">
      <p className="leading-relaxed">
        ShiftRun can only read: it never changes your calendar. Your sign-in stays in this browser
        tab and is forgotten when you close it.
      </p>
      {(!calendars.data || expired) && (
        <button
          type="button"
          className="btn mt-4"
          disabled={!ready.data || calendars.isPending}
          onClick={() => {
            events.reset()
            calendars.mutate()
          }}
        >
          Connect Google Calendar
        </button>
      )}
      {calendars.data && !expired && (
        <ul className="mt-4 border-t border-rule">
          {calendars.data.map((c) => (
            <li key={c.id} className="flex items-center justify-between border-b border-rule py-1">
              {c.summaryOverride ?? c.summary}
              <button
                type="button"
                className="text-link min-h-11"
                disabled={events.isPending}
                aria-label={`Read ${c.summaryOverride ?? c.summary}`}
                onClick={() => events.mutate(c.id)}
              >
                {plan.calendars.some((k) => k.id === `google:${c.id}`) ? 'Check again' : 'Read'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-4 font-medium text-signal">
          {error.message}
        </p>
      )}
      {ready.isError && (
        <button type="button" className="text-link min-h-11" onClick={() => void ready.refetch()}>
          Try again
        </button>
      )}
    </div>
  )
}

function Review({ source, onBack }: { source: Source; onBack: () => void }) {
  const { plan, is_sample } = usePlanner()
  const navigate = useNavigate()
  // Answers are tried out on a copy. The real plan changes once, at the end.
  const [draft, setDraft] = useState<Plan>(plan)
  // A job or place added from an answer is saved to the real plan straight away; pick it up here.
  const working: Plan = { ...plan, calendars: draft.calendars }
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const first = weekStart(chicagoToday(), 'monday')
  const preview = useQuery({
    queryKey: ['import', source, first, working],
    queryFn: () =>
      previewImport({ ...source, plan: working, first, last: addDays(first, DAYS_AHEAD) }),
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
  })
  const heading = useRef<HTMLHeadingElement>(null)
  const data = preview.data
  const loaded = Boolean(data)
  useEffect(() => heading.current?.focus(), [loaded])
  const failed = preview.isError
  useEffect(() => {
    if (failed) noteCount('calendars_failed')
  }, [failed])

  if (preview.isError)
    return (
      <div role="alert" className="mt-6">
        <p className="text-lg">{preview.error.message}</p>
        <button type="button" className="btn mt-5" onClick={onBack}>
          Choose another calendar
        </button>
      </div>
    )
  if (!data)
    return (
      <p role="status" className="mt-6 text-lg">
        Reading the calendar…
      </p>
    )

  const name = source.google ? (source.file_name ?? data.calendar_name) : data.calendar_name
  const shown: ImportPreview = { ...data, calendar_name: name }
  const rules = working.calendars.find((c) => c.id === data.calendar_id)?.rules ?? []
  const isTicked = (c: Change) => ticks[c.key] ?? acceptedByDefault(c.state)
  const inState = (...states: Change['state'][]) =>
    data.changes.filter((c) => states.includes(c.state))
  const unanswered = byTitle(inState('needs_answer'))
  const actionable = SECTIONS.flatMap(({ state }) => inState(state))
  const declined = inState('declined').filter((c) => c.commitment)
  const count = [...actionable, ...declined].filter(isTicked).length
  const setMany = (changes: Change[], on: boolean) =>
    setTicks((old) => ({ ...old, ...Object.fromEntries(changes.map((c) => [c.key, on])) }))

  const apply = () => {
    const accepted = new Set([...actionable, ...declined].filter(isTicked).map((c) => c.key))
    const next = applyImport(working, shown, accepted)
    replaceAll(
      {
        plan: {
          ...next,
          calendars: next.calendars.map((c) => (c.id === data.calendar_id ? { ...c, name } : c)),
        },
      },
      `${name} imported.`,
    )
    noteCount('calendars_imported')
    void navigate('/schedule')
  }

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6">
        <h2 ref={heading} tabIndex={-1} className="subhead outline-none">
          {name}
        </h2>
        <button type="button" className="text-link min-h-11" onClick={onBack}>
          Choose another calendar
        </button>
      </div>
      <p className="text-soft">
        The next six months, {data.changes.length} {data.changes.length === 1 ? 'event' : 'events'}.
        {inState('unchanged').length > 0 && ` ${inState('unchanged').length} already up to date.`}
        {data.unreadable > 0 && ` ${data.unreadable} could not be read and were left out.`}
      </p>
      {is_sample && (
        <p className="mt-3 bg-sky-pale px-4 py-3">
          You are looking at the sample week. Clear it first if you want only your own shifts.
        </p>
      )}

      {unanswered.length > 0 && (
        <section className="mt-8" aria-labelledby="answers">
          <h3 id="answers" className="font-display text-2xl font-black">
            What are these?
          </h3>
          <p className="mb-3 text-soft">
            Answer once. ShiftRun remembers it for this calendar. Unanswered ones are not added.
          </p>
          <ul className="space-y-3">
            {unanswered.map(([title, changes]) => (
              <li key={title}>
                <AnswerForm
                  title={title}
                  changes={changes}
                  onAnswer={(rule) => setDraft(setRules(working, shown, [...rules, rule]))}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {SECTIONS.map(({ state, title, hint }) => {
        const changes = inState(state)
        return (
          changes.length > 0 && (
            <section key={state} className="mt-8" aria-label={title}>
              <h3 className="font-display text-2xl font-black">{title}</h3>
              {hint && <p className="text-soft">{hint}</p>}
              <ul className="mt-2 border-t-4 border-ink">
                {byTitle(changes).map(([name_, group]) => (
                  <ChangeGroup
                    key={name_}
                    title={name_}
                    changes={group}
                    isTicked={isTicked}
                    onTick={setMany}
                  />
                ))}
              </ul>
            </section>
          )
        )
      })}

      {declined.length > 0 && (
        <details className="mt-8">
          <summary className="cursor-pointer py-2 font-semibold">
            Left out before ({declined.length})
          </summary>
          <ul className="border-t-4 border-ink">
            {byTitle(declined).map(([title, group]) => (
              <ChangeGroup
                key={title}
                title={title}
                changes={group}
                isTicked={isTicked}
                onTick={setMany}
              />
            ))}
          </ul>
        </details>
      )}
      {inState('unsupported').length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer py-2 font-semibold">
            Cannot be added ({inState('unsupported').length})
          </summary>
          <ul className="border-t-4 border-ink">
            {byTitle(inState('unsupported')).map(([title, group]) => (
              <li key={title} className="border-b border-rule py-2">
                <span className="font-semibold">{title}</span>
                <span className="block text-soft">{group[0]?.notes[0]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {rules.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer py-2 font-semibold">
            Your answers ({rules.length})
          </summary>
          <ul className="border-t-4 border-ink">
            {rules.map((rule, i) => (
              <li
                key={i}
                className="flex flex-wrap items-center justify-between gap-x-6 border-b border-rule"
              >
                <span>
                  {rule.match === 'contains' ? 'Titles with ' : ''}“{rule.text}”:{' '}
                  {answerText(rule, plan)}
                </span>
                <button
                  type="button"
                  className="text-link min-h-11"
                  aria-label={`Forget the answer for ${rule.text}`}
                  onClick={() =>
                    setDraft(
                      setRules(
                        working,
                        shown,
                        rules.filter((_, j) => j !== i),
                      ),
                    )
                  }
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {(count > 0 || !unanswered.length) && (
        <div className="sticky bottom-16 mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 border-t-2 border-ink bg-white py-4 lg:bottom-0">
          <button type="button" className="btn" disabled={preview.isFetching} onClick={apply}>
            {count ? `Save ${count} ${count === 1 ? 'change' : 'changes'}` : 'Save without changes'}
          </button>
          <span role="status" className="text-soft">
            {preview.isFetching ? 'Checking…' : 'You can undo this.'}
          </span>
        </div>
      )}
    </div>
  )
}

function answerText(rule: Plan['calendars'][0]['rules'][0], plan: Plan) {
  if (rule.skip) return 'leave out'
  const job = plan.employers.find((e) => e.id === rule.employer_id)
  const role = job?.roles.find((r) => r.id === rule.role_id)
  return job ? `${job.name}, ${role?.name}` : rule.kind
}

function byTitle(changes: Change[]): [string, Change[]][] {
  const groups = new Map<string, Change[]>()
  for (const c of changes) groups.set(c.title, [...(groups.get(c.title) ?? []), c])
  return [...groups]
}
