import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { analyzeSchedule, getOutlook } from '../api'
import { chicagoToday } from '../format'
import { usePlanner } from './store'

/**
 * Pay, clashes and journeys for a stretch of days. The plan is part of the key, so any edit asks
 * again; the previous answer stays on screen until the new one arrives.
 */
export function useAnalysis(start: string, days = 7) {
  const { plan } = usePlanner()
  return useQuery({
    queryKey: ['analysis', start, days, plan],
    queryFn: () => analyzeSchedule(plan, start, days),
    placeholderData: keepPreviousData,
    gcTime: 60_000,
  })
}

/** Goals and pay periods that contain `date` (today unless given), and pay stub checks. */
export function useOutlook(date?: string) {
  const { plan, week_starts } = usePlanner()
  const today = date ?? chicagoToday()
  return useQuery({
    queryKey: ['outlook', today, week_starts, plan],
    queryFn: () => getOutlook(plan, today, week_starts),
    enabled:
      plan.goals.length + plan.paychecks.length > 0 || plan.employers.some((e) => e.pay_period),
    placeholderData: keepPreviousData,
    gcTime: 60_000,
  })
}
