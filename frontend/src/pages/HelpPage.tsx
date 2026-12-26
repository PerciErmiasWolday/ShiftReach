import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { getFeed } from '../api'
import { Field } from '../components/Field'
import { copyText, isPrivateConnection } from '../device'
import { dateLabel } from '../format'
import { usePlanner } from '../planner/store'
import { describeTestNotes, readTestNotes, startTestNotes, stopTestNotes } from '../testNotes'
import { useTrouble } from '../trouble'
import { FEEDBACK_TO, VERSION } from '../version'

const START: [string, ReactNode][] = [
  [
    'Add a job',
    <>
      Under <Link to="/jobs">Jobs</Link>, give the employer, your role and the hourly rate.
    </>,
  ],
  [
    'Say where things are',
    <>
      Further down on <Link to="/jobs#places">Jobs</Link>, choose where you live and the nearest
      stop for each place. Prefer to walk or drive? Enter your own time instead.
    </>,
  ],
  [
    'Add shifts and classes',
    <>
      Under <Link to="/schedule">Schedule</Link>, press Add, or{' '}
      <Link to="/import">import a calendar</Link>. Mark a shift you have only been offered as
      optional.
    </>,
  ],
  [
    'Look for clashes',
    <>
      The <Link to="/schedule">Schedule</Link> lists overlaps and trips you cannot make in time.
    </>,
  ],
  [
    'Check the money',
    <>
      <Link to="/earnings">Earnings</Link> adds up the week. <Link to="/optimize">Optimize</Link>{' '}
      helps you choose between optional shifts.
    </>,
  ],
  [
    'Keep a copy',
    <>
      <Link to="/settings#data">Download one</Link> now and then. To move to another device, or if
      you lose your schedule, open ShiftRun there and choose “Restore from a copy”.
    </>,
  ],
]

const LIMITS = [
  'Times are scheduled, not live. ShiftRun does not see delays, cancellations, detours or crowding. Before the last ride of the night, check with CTA as well.',
  'It covers CTA buses and trains only. Metra and Pace are missing.',
  'Walks between stops are estimated in a straight line. Step-free trips follow CTA’s markings and do not know when an elevator is out of service.',
  'Pay is an estimate before tax. Overtime rates, tips and deductions are not included. Your pay stub is what counts.',
  'The weekly hours limit is a number you choose. It is not legal, tax or immigration advice.',
  'Calendars are checked every few minutes while ShiftRun is open. A change can take that long to show, and longer if WhenToWork is slow to pass it on to Google. Check your employer’s schedule before a shift.',
  'It only suggests. Accept, swap or turn down shifts with your employer yourself.',
]

const DATA: [string, string, string][] = [
  [
    'Jobs, pay, shifts, places, hours, pay stubs',
    'In this browser, on this device',
    'Sent to ShiftRun’s server when it works something out, then forgotten',
  ],
  [
    'Trips you look up',
    'In this tab, until you close it',
    'Sent to the server for the answer, then forgotten',
  ],
  [
    'A calendar read in this browser',
    'The sign-in: in this tab only. The shifts you accept, and what changed: with your schedule',
    'Titles, places and times go to the server to be compared, then are forgotten',
  ],
  [
    'A calendar read on ShiftRun’s server, only if you choose that',
    'The server keeps the sign-in and the calendar’s titles, places and times, encrypted. Whoever runs the server holds the key',
    'Deleted when you disconnect it, delete everything, or have not opened ShiftRun for 90 days',
  ],
  [
    'Your network address',
    'In the server’s memory for about a minute, to stop floods of requests',
    'Not written down by ShiftRun. The company hosting it may keep its own records',
  ],
  ['Reports you write', 'On the page while you write', 'They go only where you send them'],
]

export function HelpPage() {
  return (
    <div className="page max-w-3xl">
      <title>Help | ShiftRun</title>
      <h1 className="headline text-5xl">Help</h1>
      <p className="mt-4 text-lg leading-relaxed">
        ShiftRun puts all your jobs and classes in one week, and shows what you earn, what clashes
        and whether you can get from one to the next.
      </p>

      <h2 className="subhead mt-12 border-b-8 border-ink pb-3">Get started</h2>
      <ol className="help-links">
        {START.map(([title, text], i) => (
          <li key={title} className="flex gap-4 border-b border-rule py-3">
            <span
              className="w-7 shrink-0 font-display text-3xl font-black leading-none"
              aria-hidden="true"
            >
              {i + 1}
            </span>
            <span className="leading-relaxed">
              <strong className="block font-semibold">{title}</strong>
              {text}
            </span>
          </li>
        ))}
      </ol>

      <h2 id="limits" className="subhead mt-14 border-b-8 border-ink pb-3">
        What it does not know
      </h2>
      <ul>
        {LIMITS.map((text) => (
          <li key={text} className="border-b border-rule py-3 leading-relaxed">
            {text}
          </li>
        ))}
      </ul>
      <p className="mt-3">
        <Link to="/how-it-works" className="text-link py-1">
          How ride checks work
        </Link>
      </p>

      <h2 id="privacy" className="subhead mt-14 border-b-8 border-ink pb-3">
        Where your information is
      </h2>
      <p className="mt-4 leading-relaxed">
        There are no accounts, adverts or trackers. ShiftRun keeps no copy of your schedule, so
        nobody can get it back for you if this browser loses it. It sets one cookie, and only if you
        have a calendar read on its server: that is how the server knows the calendar is yours.
      </p>
      <dl>
        {DATA.map(([what, where, leaves]) => (
          <div key={what} className="border-b border-rule py-3 leading-relaxed">
            <dt className="font-semibold">{what}</dt>
            <dd>{where}.</dd>
            <dd className="text-soft">{leaves}.</dd>
          </div>
        ))}
      </dl>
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
        Ideas are welcome too. Nothing is sent until you send it, and your schedule is never
        included. Leave out names, addresses and anything else you would not want to share.
      </p>
      <div className="mt-5 space-y-5">
        <Field label="What is it about?">
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field
          label="What happened?"
          hint="What you did, what you expected, and what you saw instead. For a trip: the two stops, the day and the time."
        >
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
        <Field label="Your report, exactly as it will be">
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

      <h3 className="mt-8 font-display text-2xl font-black">Test notes</h3>
      <p className="mt-2 leading-relaxed">
        Helping to test ShiftRun? You can keep a few numbers on this device: how long the first
        steps took, how many trip searches and calendar imports worked, and on how many days you
        used it. No names, places or pay. You see them in the report above, and they go nowhere
        unless you send it.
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
    </>
  )
}

function About() {
  const { data: feed } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  return (
    <>
      <h2 id="about" className="subhead mt-14 border-b-8 border-ink pb-3">
        About this version
      </h2>
      <p className="mt-4 leading-relaxed">
        ShiftRun {VERSION}, a test version.{' '}
        {feed?.is_synthetic && 'It is showing a made-up network, not real service. '}
        {feed &&
          !feed.is_synthetic &&
          `The CTA schedule was last updated ${dateLabel(feed.retrieved_at.slice(0, 10))} and covers ${dateLabel(feed.valid_from)} to ${dateLabel(feed.valid_until)}. Data provided by ${feed.agency_name}. `}
        ShiftRun is independent and not affiliated with any transit agency or employer.{' '}
        <a className="text-link" href="/licenses.txt">
          Fonts and software by others
        </a>
      </p>
    </>
  )
}
