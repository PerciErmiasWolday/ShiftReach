import { useState } from 'react'
import { dateLabel } from '../format'
import { downloadBackup, lastCopy, remindLater, shouldRemind } from '../planner/backup'
import { usePlanner } from '../planner/store'

/** Every two weeks at most, and never about the sample. */
export function BackupReminder() {
  const { plan, is_sample } = usePlanner()
  const [show, setShow] = useState(() => !is_sample && shouldRemind(plan))
  if (!show || is_sample) return null
  const copied = lastCopy()?.copied
  return (
    <section aria-label="Backup reminder" className="border-4 border-ink px-4 py-3">
      <p className="max-w-2xl">
        {copied
          ? `You last downloaded a copy of your schedule on ${dateLabel(copied)}.`
          : 'You have not downloaded a copy of your schedule yet.'}{' '}
        It is only in this browser, so clearing the browser’s data would delete it.
      </p>
      <p className="mt-1 flex flex-wrap gap-x-6">
        <button
          type="button"
          className="text-link min-h-11"
          onClick={() => {
            downloadBackup()
            setShow(false)
          }}
        >
          Download a copy
        </button>
        <button
          type="button"
          className="text-link min-h-11"
          onClick={() => {
            remindLater()
            setShow(false)
          }}
        >
          Not now
        </button>
      </p>
    </section>
  )
}
