import { useQuery } from '@tanstack/react-query'
import {
  Briefcase,
  CalendarDays,
  House,
  Scale,
  Settings,
  TrainFront,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { getFeed } from './api'
import { ErrorScreen } from './components/ErrorScreen'
import type { Week } from './components/WeekNav'
import { chicagoToday, dateLabel, weekStart } from './format'
import { EarningsPage } from './pages/EarningsPage'
import { HomePage } from './pages/HomePage'
import { HoursPage } from './pages/HoursPage'
import { ImportPage } from './pages/ImportPage'
import { JobsPage } from './pages/JobsPage'
import { MethodologyPage } from './pages/MethodologyPage'
import { OptimizePage } from './pages/OptimizePage'
import { OverviewPage } from './pages/OverviewPage'
import { ResultsPage } from './pages/ResultsPage'
import { SchedulePage } from './pages/SchedulePage'
import { SettingsPage } from './pages/SettingsPage'
import { WhatIfPage } from './pages/WhatIfPage'
import { TripPage } from './pages/TripPage'
import { deleteEverything, dismissUndo, undo, usePlanner } from './planner/store'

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
  { to: '/schedule', label: 'Schedule', icon: CalendarDays, also: ['/import'] },
  { to: '/jobs', label: 'Jobs', icon: Briefcase },
  {
    to: '/commute',
    label: 'Commute',
    icon: TrainFront,
    also: ['/trip', '/results', '/how-it-works'],
  },
  { to: '/earnings', label: 'Earnings', icon: Wallet, also: ['/hours'] },
  { to: '/optimize', label: 'Optimize', icon: Scale, also: ['/what-if'] },
]
/** Pages that show CTA rides, which must credit the agency. */
const TRANSIT_PAGES = ['/', '/schedule', '/commute', '/trip', '/results', '/how-it-works']

export function App() {
  const { pathname } = useLocation()
  const { week_starts } = usePlanner()
  const main = useRef<HTMLElement>(null)
  const firstRender = useRef(true)

  // Schedule and Earnings show the same week, so moving between them keeps your place.
  const [picked, setStart] = useState(chicagoToday)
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
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            `flex min-h-11 items-center gap-3 px-3 font-semibold lg:mt-auto ${isActive ? 'bg-lamp text-ink' : 'hover:bg-white hover:text-ink'}`
          }
        >
          <Settings size={22} aria-hidden="true" />
          <span className="sr-only lg:not-sr-only">Settings</span>
        </NavLink>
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
              <Route path="/hours" element={<HoursPage week={week} />} />
              <Route path="/optimize" element={<OptimizePage week={week} />} />
              <Route path="/what-if" element={<WhatIfPage week={week} />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/commute" element={<HomePage />} />
              <Route path="/trip" element={<TripPage />} />
              <Route path="/results" element={<ResultsPage />} />
              <Route path="/how-it-works" element={<MethodologyPage />} />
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
  return (
    <section aria-label="Notices">
      {problem && (
        <p role="alert" className="bg-signal px-5 py-3 font-medium text-white md:px-10">
          {problem}
        </p>
      )}
      {is_sample && (
        <p className="flex flex-wrap items-center gap-x-5 border-b-2 border-ink px-5 py-1 md:px-10">
          This is a made-up sample week. Change anything you like.
          <button type="button" className="text-link min-h-11" onClick={deleteEverything}>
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

function Footer() {
  const { data: feed } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  return (
    <footer className="border-t-2 border-ink">
      <div className="wrap flex flex-wrap justify-between gap-x-10 gap-y-5 py-7 text-sm leading-relaxed">
        <Link to="/how-it-works" className="text-link py-1">
          How ride checks work
        </Link>
        <p className="max-w-xl">
          {feed?.is_synthetic && 'Showing a made-up demo network, not real service. '}
          {feed && !feed.is_synthetic && `Data provided by ${feed.agency_name}. `}
          {feed &&
            `Schedule covers ${dateLabel(feed.valid_from)} to ${dateLabel(feed.valid_until)}. `}
          ShiftRun is independent and not affiliated with any transit agency.
        </p>
      </div>
    </footer>
  )
}
