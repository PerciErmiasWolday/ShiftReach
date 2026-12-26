import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { getFeed } from '../api'
import { Field } from '../components/Field'
import { copyText, isPrivateConnection } from '../device'
import { dateLabel } from '../format'
import { DEMO } from '../mode'
import { usePlanner } from '../planner/store'
import { describeTestNotes, readTestNotes, startTestNotes, stopTestNotes } from '../testNotes'
import { useTrouble } from '../trouble'
import { FEEDBACK_TO, VERSION } from '../version'

const START: ReactNode[] = [
  <>
    Add your <Link to="/jobs">jobs</Link> and what they pay.
  </>,
  <>
    Choose the nearest stop to your <Link to="/jobs#places">home and work</Link>.
  </>,
  <>
    <Link to="/schedule">Add your shifts and classes</Link>, or{' '}
    <Link to="/import">import a calendar</Link>.
  </>,
  <>
    Offered a shift? Add it as optional, and <Link to="/optimize">Optimize</Link> helps you choose.
  </>,
]

const DIFFERENT = [
  'Lines, stops and transit times are made up. The full app uses the published CTA schedule.',
  'Pay, clashes, trips and shift choices are worked out by the same code as the full app, running in this browser.',
  'Google Calendar and Outlook cannot be connected. Importing an .ics file works.',
  'What you change stays in this browser and is not sent anywhere.',
]

const LIMITS = [
  ...(DEMO
    ? []
    : [
        'Times are scheduled, not live. Check with CTA before the last ride of the night.',
        'Only CTA buses and trains are covered.',
      ]),
  'Step-free trips do not know when an elevator is out of service.',
  'Pay is before tax, without overtime rates, tips or deductions.',
  'Your weekly hours limit is not checked against visa or work rules.',
  'Changing a shift here does not tell your employer.',
]

export function HelpPage() {
  return (
    <div className="page max-w-3xl">
      <title>Help | ShiftRun</title>
      <h1 className="headline text-5xl">Help</h1>

      {DEMO && (
        <>
          <h2 id="demo" className="subhead mt-10 border-b-8 border-ink pb-3">
            About this demo
          </h2>
          <ul>
            {DIFFERENT.map((text) => (
              <li key={text} className="border-b border-rule py-3">
                {text}
              </li>
            ))}
          </ul>
          <p className="mt-3">
            <a href="https://github.com/PerciErmiasWolday/ShiftReach" className="text-link py-1">
              Source and how to run the full app
            </a>
          </p>
        </>
      )}

      <h2 className="subhead mt-10 border-b-8 border-ink pb-3">Get started</h2>
      <ol className="help-links">
        {START.map((text, i) => (
          <li key={i} className="flex items-center gap-4 border-b border-rule py-3">
            <span
              className="w-7 shrink-0 font-display text-3xl font-black leading-none"
              aria-hidden="true"
            >
              {i + 1}
            </span>
            <span>{text}</span>
          </li>
        ))}
      </ol>

      <h2 id="limits" className="subhead mt-14 border-b-8 border-ink pb-3">
        Good to know
      </h2>
      <ul>
        {LIMITS.map((text) => (
          <li key={text} className="border-b border-rule py-3">
            {text}
          </li>
        ))}
      </ul>

      <h2 id="privacy" className="subhead mt-14 border-b-8 border-ink pb-3">
        Your information
      </h2>
      <p className="mt-4 leading-relaxed">
        Your schedule is saved only in this browser.{' '}
        {DEMO
          ? 'The demo has no server, so it is never sent anywhere.'
          : 'Our server uses it to work out answers and does not keep it. If you choose to have a calendar read on the server, it keeps that calendar and your sign-in, encrypted, until you disconnect.'}
      </p>
      <p className="mt-3">
        <Link to="/settings#data" className="text-link py-1">
          Download, restore or delete it
        </Link>
      </p>

      <Report />
      <About />
    </div>
  )
}

const KINDS = [
  'Something is broken',
  'A trip looks wrong',
  'Pay looks wrong',
  'Something is confusing',
  'An idea',
]

/** Nothing is sent from here. The person reads the whole report, then sends or copies it. */
function Report() {
  const from = (useLocation().state as { from?: string } | null)?.from
  const { plan } = usePlanner()
  const trouble = useTrouble()
  const feed = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  const [kind, setKind] = useState(KINDS[0] ?? '')
  const [text, setText] = useState('')
  const [details, setDetails] = useState(true)
  const [notes, setNotes] = useState(readTestNotes)
  const [sendNotes, setSendNotes] = useState(true)
  const [copied, setCopied] = useState<boolean | null>(null)
  const report = useRef<HTMLTextAreaElement>(null)

  const full = [
    `${kind}\n\n${text.trim()}`,
    details &&
      [
        '-- About this copy of ShiftRun',
        `Version ${VERSION}`,
        from && `Page: ${from}`,
        `Browser: ${navigator.userAgent}`,
        `Window: ${window.innerWidth} by ${window.innerHeight}`,
        !isPrivateConnection() && 'Opened without https',
        feed.data
          ? `Schedule: ${feed.data.valid_from} to ${feed.data.valid_until}`
          : feed.isError && 'Schedule: not available',
        trouble && `Error: ${trouble}`,
      ]
        .filter(Boolean)
        .join('\n'),
    notes && sendNotes && ['-- Test notes', ...describeTestNotes(notes)].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n')

  const isForm = /^https:\/\//.test(FEEDBACK_TO)
  const isEmail = !isForm && FEEDBACK_TO.includes('@')
  const copy = async () => {
    const worked = await copyText(full)
    if (!worked) report.current?.select() // ready for the person to copy by hand
    setCopied(worked)
  }
  return (
    <>
      <h2 id="report" className="subhead mt-14 border-b-8 border-ink pb-3">
        Report a problem
      </h2>
      <p className="mt-4 leading-relaxed">
        Nothing is sent until you send it. Leave out names and addresses.
      </p>
      <div className="mt-5 space-y-5">
        <Field label="What is it about?">
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="What happened?" hint="For a trip: the two stops, the day and the time.">
          <textarea
            className="field h-32 py-2"
            maxLength={1200}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setCopied(null)
            }}
          />
        </Field>
        <div>
          <label className="flex min-h-11 items-center gap-3 font-semibold">
            <input
              type="checkbox"
              className="h-5 w-5 accent-ink"
              checked={details}
              onChange={(e) => setDetails(e.target.checked)}
            />
            Include the version, browser and page
          </label>
          {notes && (
            <label className="flex min-h-11 items-center gap-3 font-semibold">
              <input
                type="checkbox"
                className="h-5 w-5 accent-ink"
                checked={sendNotes}
                onChange={(e) => setSendNotes(e.target.checked)}
              />
              Include my test notes
            </label>
          )}
        </div>
        <Field label="Your report">
          <textarea
            ref={report}
            readOnly
            className="field h-52 bg-sky-pale py-2 text-sm"
            value={full}
          />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {isEmail && (
          <a
            className="btn"
            href={`mailto:${FEEDBACK_TO}?subject=${encodeURIComponent(`ShiftRun: ${kind}`)}&body=${encodeURIComponent(full)}`}
          >
            Open it in your email
          </a>
        )}
        <button type="button" className={isEmail ? 'btn-quiet' : 'btn'} onClick={() => void copy()}>
          Copy the report
        </button>
        {isForm && (
          <a className="btn-quiet" href={FEEDBACK_TO} target="_blank" rel="noreferrer">
            Open the feedback form
          </a>
        )}
      </div>
      <p role="status" className="mt-3 font-medium">
        {copied === true && 'Copied. Paste it where you want to send it.'}
        {copied === false && 'Your browser did not allow that. The report is selected: copy it.'}
      </p>
      {!isEmail && !isForm && (
        <p className="mt-3">Send it to the person who invited you to ShiftRun.</p>
      )}

      <details className="mt-8">
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">For testers</summary>
        <p className="mt-2 leading-relaxed">
          Counts and times are added to your report above. No names, places or pay.
        </p>
        {notes ? (
          <button
            type="button"
            className="text-link min-h-11"
            onClick={() => {
              stopTestNotes()
              setNotes(null)
            }}
          >
            Stop and delete the notes
          </button>
        ) : (
          <button
            type="button"
            className="btn-quiet mt-3"
            onClick={() => setNotes(startTestNotes(plan))}
          >
            Keep test notes
          </button>
        )}
      </details>
    </>
  )
}

function About() {
  const { data: feed } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  return (
    <p id="about" className="mt-14 text-sm text-soft">
      Version {VERSION}.{' '}
      {feed &&
        (feed.is_synthetic
          ? 'Made-up transit data. '
          : `Data provided by ${feed.agency_name}, until ${dateLabel(feed.valid_until)}. Not affiliated with CTA. `)}
      <a className="text-link" href="/licenses.txt">
        Fonts and software
      </a>
    </p>
  )
}
