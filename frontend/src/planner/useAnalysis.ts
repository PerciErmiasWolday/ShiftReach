import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { analyzeSchedule } from '../api'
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
