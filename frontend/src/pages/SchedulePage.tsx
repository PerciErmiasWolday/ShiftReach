import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Agenda } from '../components/Agenda'
import { AnalysisProblem } from '../components/AnalysisProblem'
import { ClashNote } from '../components/ClashNote'
import { CommitmentEditor } from '../components/CommitmentEditor'
import { ConflictList } from '../components/ConflictList'
import { MonthGrid } from '../components/MonthGrid'
import { MonthNav } from '../components/MonthNav'
import { WeekGrid } from '../components/WeekGrid'
import { SyncLine } from '../components/sync/SyncLine'
import { WeekNav, type Week } from '../components/WeekNav'
import { addDays, chicagoToday, duration, money, monthStart } from '../format'
import { JOB_COLORS } from '../planner/display'
import { newCommitment, type Editing } from '../planner/drafts'
import { usePlanner } from '../planner/store'
import type { Item } from '../planner/types'
import { useAnalysis } from '../planner/useAnalysis'

const VIEW_NAMES = { week: 'Grid', list: 'List', month: 'Month' }

export function SchedulePage({ week }: { week: Week }) {
  const { plan } = usePlanner()
  const analysis = useAnalysis(week.start)
  const data = analysis.data
  const [editing, setEditing] = useState<Editing | null>(null)
  const [view, setView] = useState<'week' | 'list' | 'month'>(
    window.innerWidth < 1024 ? 'list' : 'week',
  )

  const open = (item: Item) => {
    const commitment = plan.commitments.find((c) => c.id === item.commitment_id)
    if (commitment) setEditing({ commitment, occurrence: item.date })
  }
  const add = (date: string, start?: string) => setEditing(newCommitment(plan, date, start))
  const today = chicagoToday()
  // A week can touch two months; its fourth day decides which one it belongs to.
  const month = monthStart(addDays(week.start, 3))
  const inWeek = today >= week.start && today <= addDays(week.start, 6)

  return (
    <div className="page">
      <title>Schedule | ShiftRun</title>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <h1 className="headline text-5xl">Schedule</h1>
        <div className="flex flex-wrap items-center gap-x-6">
          <Link to="/import" className="text-link py-2.5">
            Import a calendar
          </Link>
          <button type="button" className="btn" onClick={() => add(inWeek ? today : week.start)}>
            <Plus size={20} aria-hidden="true" /> Add
          </button>
        </div>
      </div>
      <SyncLine />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <div className="flex flex-wrap items-center">
          {view === 'month' ? (
            <MonthNav month={month} setStart={week.setStart} />
          ) : (
            <WeekNav {...week} />
          )}
          <span role="status" className="px-2 text-soft">
            {analysis.isFetching && data ? 'Updating…' : ''}
          </span>
        </div>
        <div className="flex gap-0.5" role="group" aria-label="View">
          {(['week', 'list', 'month'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              className={`min-h-11 px-4 font-semibold ${view === v ? 'bg-ink text-white' : 'bg-sky-pale hover:bg-sky'}`}
              onClick={() => setView(v)}
            >
              {VIEW_NAMES[v]}
            </button>
          ))}
        </div>
      </div>

      {analysis.isError && (
        <div className="mt-6">
          <AnalysisProblem error={analysis.error} />
        </div>
      )}
      {analysis.isPending && <p className="mt-6 text-lg">Working out your week…</p>}
      {view === 'month' && (
        <div className="mt-6">
          <h2 className="sr-only">Your month</h2>
          <MonthGrid month={month} onOpen={open} />
        </div>
      )}
      {data && view !== 'month' && (
        <>
          <dl className="mt-5 flex flex-wrap items-end gap-x-9 gap-y-3 border-t-4 border-ink pt-3">
            <div>
              <dt className="font-medium">Projected pay, before tax</dt>
              <dd className="font-display text-[2.75rem] font-black leading-none">
                {money(data.earnings.confirmed.gross)}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Paid hours</dt>
              <dd className="font-display text-[2.75rem] font-black leading-none">
                {duration(data.earnings.confirmed.minutes)}
              </dd>
            </div>
            {data.earnings.by_employer.map((e) => {
              const job = plan.employers.find((x) => x.id === e.employer_id)
              return (
                job &&
                e.confirmed.minutes > 0 && (
                  <div key={job.id}>
                    <dt className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 border-2 border-ink"
                        style={{ backgroundColor: JOB_COLORS[job.color] }}
                      />
                      {job.name}
                    </dt>
                    <dd className="font-semibold">
                      {money(e.confirmed.gross)}, {duration(e.confirmed.minutes)}
                    </dd>
                  </div>
                )
              )
            })}
          </dl>
          <ClashNote clashing={data.earnings.clashing} />
          {data.conflicts.length > 0 && (
            <section className="mt-7" aria-labelledby="clashes">
              <h2 id="clashes" className="mb-2 font-display text-2xl font-black">
                Worth sorting out
              </h2>
              <ConflictList conflicts={data.conflicts} />
            </section>
          )}
          <div className="mt-8">
            <h2 className="sr-only">Your week</h2>
            {view === 'week' ? (
              <WeekGrid data={data} plan={plan} onOpen={open} onAdd={add} />
            ) : (
              <Agenda data={data} plan={plan} onOpen={open} />
            )}
          </div>
        </>
      )}
      {editing && (
        <CommitmentEditor
          key={editing.commitment.id + String(editing.occurrence)}
          editing={editing}
          onClose={() => setEditing(null)}
          onDuplicate={setEditing}
        />
      )}
    </div>
  )
}
