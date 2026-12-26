import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { clearPlan, usePlanner } from '../planner/store'
import { startOver } from './sample'
import { startEngine, useEngine } from './transport'

/** On every page, so that nobody takes the demo's trains for real ones. */
export function DemoNotice() {
  const { is_sample } = usePlanner()
  const stage = useEngine()
  useEffect(startEngine, []) // some pages ask nothing, and the next one should not have to wait
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-5 border-b-2 border-ink px-5 py-1 md:px-10">
        <span>
          <strong>Demo.</strong> {is_sample ? 'Made-up week and transit.' : 'Made-up transit.'}
        </span>
        <Link to="/help#demo" className="text-link min-h-11 py-2.5">
          What is different
        </Link>
        <button type="button" className="text-link min-h-11" onClick={startOver}>
          {is_sample ? 'Start over' : 'Show the sample week'}
        </button>
        {is_sample && (
          <button type="button" className="text-link min-h-11" onClick={clearPlan}>
            Clear it
          </button>
        )}
      </p>
      <p role="status">
        {stage === 'starting' && (
          <span className="block bg-lamp px-5 py-3 font-medium md:px-10">
            Getting the planner ready. The first visit downloads about 11 MB.
          </span>
        )}
      </p>
      {stage === 'failed' && (
        <p role="alert" className="bg-signal px-5 py-3 font-medium text-white md:px-10">
          The demo could not start in this browser. Reload the page, or try a current Chrome,
          Safari, Firefox or Edge.
        </p>
      )}
    </>
  )
}
