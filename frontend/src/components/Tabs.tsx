import { NavLink } from 'react-router-dom'

/** Pages that belong together, under one entry in the main navigation. */
export const Tabs = ({ label, tabs }: { label: string; tabs: [string, string][] }) => (
  <nav aria-label={label} className="border-b-2 border-ink">
    <ul className="flex gap-0.5 px-5 py-2 md:px-10">
      {tabs.map(([to, name]) => (
        <li key={to}>
          <NavLink
            to={to}
            className={({ isActive }) =>
              `flex min-h-11 items-center px-4 font-semibold ${isActive ? 'bg-ink text-white' : 'bg-sky-pale hover:bg-sky'}`
            }
          >
            {name}
          </NavLink>
        </li>
      ))}
    </ul>
  </nav>
)

export const CommuteTabs = () => (
  <Tabs
    label="Commute"
    tabs={[
      ['/commute', 'Ride home'],
      ['/trip', 'Any trip'],
    ]}
  />
)
export const EarningsTabs = () => (
  <Tabs
    label="Earnings"
    tabs={[
      ['/earnings', 'Pay'],
      ['/hours', 'Hours and pay stubs'],
    ]}
  />
)
export const OptimizeTabs = () => (
  <Tabs
    label="Optimize"
    tabs={[
      ['/optimize', 'Choose shifts'],
      ['/what-if', 'What if'],
    ]}
  />
)
