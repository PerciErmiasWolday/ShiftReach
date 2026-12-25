import { NavLink } from 'react-router-dom'

const TABS = [
  { to: '/commute', label: 'Ride home' },
  { to: '/trip', label: 'Any trip' },
]

export const CommuteTabs = () => (
  <nav aria-label="Commute" className="border-b-2 border-ink">
    <ul className="wrap flex gap-0.5 py-2">
      {TABS.map(({ to, label }) => (
        <li key={to}>
          <NavLink
            to={to}
            className={({ isActive }) =>
              `flex min-h-11 items-center px-4 font-semibold ${isActive ? 'bg-ink text-white' : 'bg-sky-pale hover:bg-sky'}`
            }
          >
            {label}
          </NavLink>
        </li>
      ))}
    </ul>
  </nav>
)
