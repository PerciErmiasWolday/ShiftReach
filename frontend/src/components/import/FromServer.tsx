import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Source } from '../../pages/ImportPage'
import { usePlanner } from '../../planner/store'
import { sync } from '../../sync/engine'
import { follow, getOffered, getOverview, planId } from '../../sync/server'
import { readFromServer } from '../../sync/sources'
import { CalendarList } from './Connect'

/** Back from signing in, for a calendar that ShiftRun's server will read. */
export function FromServer({
  connection,
  onChoose,
  onBack,
}: {
  connection: string
  onChoose: (source: Source) => void
  onBack: () => void
}) {
  const { plan } = usePlanner()
  const navigate = useNavigate()
  const overview = useQuery({ queryKey: ['sync-service'], queryFn: getOverview, retry: false })
  const mine = overview.data?.connections.find((c) => c.id === connection)
  // They only signed in again. Their calendars are known, so go on where they were.
  const again = Boolean(mine?.calendars.length)
  useEffect(() => {
    if (!again) return
    void sync(true)
    void navigate('/settings#calendars', { replace: true })
  }, [again, navigate])
  const offered = useQuery({
    queryKey: ['offered', connection],
    queryFn: () => getOffered(connection),
    enabled: Boolean(mine) && !again,
    retry: false,
  })
  const read = useMutation({
    mutationFn: async (id: string) => readFromServer(await follow(connection, id), false),
    onSuccess: (feed, id) =>
      onChoose({
        ...feed,
        file_name: offered.data?.find((c) => c.id === id)?.name,
        where: 'server',
      }),
  })
  const lost = overview.isSuccess && !mine
  const error = overview.error ?? offered.error ?? read.error
  return (
    <section className="mt-6 max-w-2xl" aria-label="Choose a calendar">
      {offered.data && mine ? (
        <>
          <p className="text-lg leading-relaxed">
            Which calendar has your shifts? ShiftRun’s server reads only the ones you choose.
          </p>
          <CalendarList
            calendars={offered.data}
            known={(id) => plan.calendars.some((k) => k.id === planId(mine.provider, id))}
            busy={read.isPending}
            onRead={(id) => read.mutate(id)}
          />
        </>
      ) : (
        !error && !lost && <p role="status">Looking for your calendars…</p>
      )}
      {read.isPending && (
        <p role="status" className="mt-3">
          Reading the calendar…
        </p>
      )}
      {(error || lost) && (
        <p role="alert" className="mt-4 font-medium text-signal">
          {error?.message ?? 'That connection is not there any more. Connect again.'}
        </p>
      )}
      <button type="button" className="text-link mt-4 min-h-11" onClick={onBack}>
        Choose another way
      </button>
    </section>
  )
}
