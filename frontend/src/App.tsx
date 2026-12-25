import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { getFeed } from './api'
import { dateLabel } from './format'
import { HomePage } from './pages/HomePage'
import { MethodologyPage } from './pages/MethodologyPage'
import { ResultsPage } from './pages/ResultsPage'

const Wordmark = () => (
  <span className="flex items-center gap-2.5 font-display text-[2rem] font-black leading-none">
    <svg viewBox="0 0 44 24" className="h-6" aria-hidden="true">
      <path d="M0 8h26v8H0Z" fill="currentColor" />
      <circle cx="32" cy="12" r="9" fill="var(--lamp)" stroke="currentColor" strokeWidth="6" />
    </svg>
    ShiftReach
  </span>
)

export function App() {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const firstRender = useRef(true)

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
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only bg-ink px-4 py-2 text-white focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-20"
      >
        Skip to content
      </a>
      <header className="wrap flex flex-wrap items-center justify-between gap-x-10 gap-y-2 py-4">
        <Link to="/" aria-label="ShiftReach, home">
          <Wordmark />
        </Link>
        <nav aria-label="Main">
          <ul className="flex gap-x-7">
            {[
              { to: '/', label: 'Check a ride home' },
              { to: '/how-it-works', label: 'How it works' },
            ].map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  className={({ isActive }) =>
                    `inline-block border-b-4 py-2 text-[0.9375rem] font-medium ${
                      isActive ? 'border-ink' : 'border-transparent hover:border-rule'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" ref={main} tabIndex={-1} className="flex-1 pb-20 outline-none">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/results" element={<ResultsPage />} />
          <Route path="/how-it-works" element={<MethodologyPage />} />
          <Route
            path="*"
            element={
              <div className="wrap pt-16">
                <h1 className="headline text-6xl">That page does not exist</h1>
                <Link to="/" className="text-link mt-6 inline-block">
                  Check a ride home
                </Link>
              </div>
            }
          />
        </Routes>
      </main>
      <Footer />
    </div>
  )
}

function Footer() {
  const { data: feed } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  return (
    <footer className="on-ink">
      <div className="wrap flex flex-wrap justify-between gap-x-10 gap-y-5 py-10 text-sm leading-relaxed">
        <Wordmark />
        <p className="max-w-xl">
          {feed?.is_synthetic && 'Showing a made-up demo network, not real service. '}
          {feed && !feed.is_synthetic && `Data provided by ${feed.agency_name}. `}
          {feed &&
            `Schedule covers ${dateLabel(feed.valid_from)} to ${dateLabel(feed.valid_until)}. `}
          ShiftReach is independent and not affiliated with any transit agency.
        </p>
      </div>
    </footer>
  )
}
