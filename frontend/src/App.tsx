import { useQuery } from '@tanstack/react-query'
import {
  Briefcase,
  CalendarDays,
  CircleHelp,
  House,
  Scale,
  Settings,
  TrainFront,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { getFeed } from './api'
import { ErrorScreen } from './components/ErrorScreen'
import type { Week } from './components/WeekNav'
import { DemoNotice } from './demo/DemoNotice'
import { demoWeek } from './demo/sample'
import { chicagoToday, weekStart } from './format'
import { ChangesPage } from './pages/ChangesPage'
import { EarningsPage } from './pages/EarningsPage'
import { HelpPage } from './pages/HelpPage'
import { HomePage } from './pages/HomePage'
import { HoursPage } from './pages/HoursPage'
import { ImportPage } from './pages/ImportPage'
import { JobsPage } from './pages/JobsPage'

import { OptimizePage } from './pages/OptimizePage'
import { OverviewPage } from './pages/OverviewPage'
import { ResultsPage } from './pages/ResultsPage'
import { SchedulePage } from './pages/SchedulePage'
import { SettingsPage } from './pages/SettingsPage'
import { WhatIfPage } from './pages/WhatIfPage'
import { TripPage } from './pages/TripPage'
import { isPrivateConnection } from './device'
import { DEMO } from './mode'
import { clearPlan, dismissUndo, undo, usePlanner } from './planner/store'
import { startSyncing } from './sync/engine'
import { useTestNotes } from './testNotes'
import { dismissTrouble, useTrouble } from './trouble'

const Wordmark = () => (
  <span className="flex items-center gap-2.5 font-display text-[2rem] font-black leading-none">
    <svg viewBox="0 0 44 24" className="h-6" aria-hidden="true">
      <path d="M0 8h26v8H0Z" fill="currentColor" />
      <circle cx="32" cy="12" r="9" fill="var(--lamp)" stroke="currentColor" strokeWidth="6" />
    </svg>
    ShiftRun
  </span>
)

const TABS: { to: string; label: string; icon: LucideIcon; also?: string[] }[] = [
  { to: '/', label: 'Overview', icon: House },
  { to: '/schedule', label: 'Schedule', icon: CalendarDays, also: ['/import', '/changes'] },
  { to: '/jobs', label: 'Jobs', icon: Briefcase },
  {
    to: '/commute',
    label: 'Commute',
    icon: TrainFront,
    also: ['/trip', '/results'],
  },
  { to: '/earnings', label: 'Earnings', icon: Wallet, also: ['/hours'] },
  { to: '/optimize', label: 'Optimize', icon: Scale, also: ['/what-if'] },
]
const SIDE: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/help', label: 'Help', icon: CircleHelp },
  { to: '/settings', label: 'Settings', icon: Settings },
]
/** Pages that show rides. The results page has its own warning. CTA is credited under Help. */
const TRANSIT_PAGES = ['/', '/schedule', '/commute', '/trip']

export function App() {
  const { pathname, hash } = useLocation()
  const { week_starts } = usePlanner()
  const main = useRef<HTMLElement>(null)
  const firstRender = useRef(true)
  useTestNotes()
  useEffect(startSyncing, [])

  // Schedule and Earnings show the same week, so moving between them keeps your place.
  const [picked, setStart] = useState(DEMO ? demoWeek : chicagoToday)
  const week: Week = { start: weekStart(picked, week_starts), setStart }

  // Moving to a new page: start at the top and tell screen readers where they are.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [pathname])

  // A link to one part of a page, such as /settings#data.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [pathname, hash])

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <a
        href="#main"
        className="sr-only bg-ink px-4 py-2 text-white focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-30"
      >
        Skip to content
      </a>
      <header className="on-ink flex items-center justify-between px-5 py-3 lg:sticky lg:top-0 lg:h-screen lg:w-56 lg:shrink-0 lg:flex-col lg:items-stretch lg:justify-start lg:px-3 lg:py-6">
        <Link to="/" aria-label="ShiftRun, home" className="lg:px-3">
          <Wordmark />
        </Link>
        {/* A rail on wide screens; a bar within thumb reach on phones. */}
        <nav
          aria-label="Main"
          className="on-ink fixed inset-x-0 bottom-0 z-20 pb-[env(safe-area-inset-bottom)] lg:static lg:mt-8 lg:pb-0"
        >
          <ul className="grid grid-cols-6 lg:block lg:space-y-1">
            {TABS.map(({ to, label, icon: Icon, also }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end
                  className={({ isActive }) =>
                    `tab ${isActive || also?.includes(pathname) ? 'bg-lamp text-ink' : 'hover:bg-white hover:text-ink'}`
                  }
                >
                  <Icon size={22} aria-hidden="true" />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex lg:mt-auto lg:block lg:space-y-1">
          {SIDE.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              // Lets a report say which page it is about.
              state={{ from: pathname }}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 px-3 font-semibold ${isActive ? 'bg-lamp text-ink' : 'hover:bg-white hover:text-ink'}`
              }
            >
              <Icon size={22} aria-hidden="true" />
              <span className="sr-only lg:not-sr-only">{label}</span>
            </NavLink>
          ))}
        </div>
      </header>
      <div className="flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
        <Notices />
        <main id="main" ref={main} tabIndex={-1} className="flex-1 pb-20 outline-none">
          {/* A new address gets a fresh start after a crash. */}
          <ErrorScreen key={pathname}>
            <Routes>
              <Route path="/" element={<OverviewPage week={week} />} />
              <Route path="/schedule" element={<SchedulePage week={week} />} />
              <Route path="/jobs" element={<JobsPage />} />
              <Route path="/earnings" element={<EarningsPage week={week} />} />
              <Route path="/import" element={<ImportPage />} />
              <Route path="/changes" element={<ChangesPage />} />
              <Route path="/hours" element={<HoursPage week={week} />} />
              <Route path="/optimize" element={<OptimizePage week={week} />} />
              <Route path="/what-if" element={<WhatIfPage week={week} />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/help" element={<HelpPage />} />
              <Route path="/commute" element={<HomePage />} />
              <Route path="/trip" element={<TripPage />} />
              <Route path="/results" element={<ResultsPage />} />
              <Route path="/how-it-works" element={<Navigate to="/help" replace />} />
              <Route
                path="*"
                element={
                  <div className="wrap pt-16">
                    <h1 className="headline text-6xl">That page does not exist</h1>
                    <Link to="/" className="text-link mt-6 inline-block">
                      Go to Overview
                    </Link>
                  </div>
                }
              />
            </Routes>
          </ErrorScreen>
        </main>
        {TRANSIT_PAGES.includes(pathname) && <Footer />}
      </div>
    </div>
  )
}

function Notices() {
  const { is_sample, problem, undo: undoable } = usePlanner()
  const trouble = useTrouble()
  const { pathname } = useLocation()
  return (
    <section aria-label="Notices">
      {DEMO && <DemoNotice />}
      {!isPrivateConnection() && (
        <p className="bg-lamp px-5 py-3 font-medium md:px-10">
          This page is not on https, so others on your network could read your schedule.
        </p>
      )}
      {trouble && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-x-5 bg-signal px-5 py-1 font-medium text-white md:px-10"
        >
          Something did not work. Check your last change.
          <Link to="/help#report" state={{ from: pathname }} className="text-link min-h-11 py-2.5">
            Report it
          </Link>
          <button type="button" className="text-link min-h-11" onClick={dismissTrouble}>
            Dismiss
          </button>
        </p>
      )}
      {problem && (
        <p role="alert" className="bg-signal px-5 py-3 font-medium text-white md:px-10">
          {problem}
        </p>
      )}
      {is_sample && !DEMO && (
        <p className="flex flex-wrap items-center gap-x-5 border-b-2 border-ink px-5 py-1 md:px-10">
          This is a made-up sample week.
          <button type="button" className="text-link min-h-11" onClick={clearPlan}>
            Clear it and start mine
          </button>
        </p>
      )}
      <div role="status">
        {undoable && (
          <p className="on-ink fixed bottom-20 left-5 z-20 flex items-center gap-5 border-2 border-white px-4 py-1 lg:bottom-6 lg:left-64">
            {undoable.label}
            <button type="button" className="text-link min-h-11" onClick={undo}>
              Undo
            </button>
            <button type="button" className="min-h-11" onClick={dismissUndo}>
              Dismiss
            </button>
          </p>
        )}
      </div>
    </section>
  )
}

/** Only when the rides shown could mislead. */
function Footer() {
  const { data: feed } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  if (!feed || (!feed.is_synthetic && feed.is_current)) return null
  return (
    <footer className="wrap border-t-2 border-ink py-5 font-medium">
      {feed.is_synthetic
        ? 'These rides are made up, for a demo.'
        : 'The transit schedule is out of date, so today’s rides cannot be checked.'}
    </footer>
  )
}
