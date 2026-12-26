import { useState } from 'react'

import { downloadBackup, remindLater, shouldRemind } from '../planner/backup'
import { usePlanner } from '../planner/store'

/** Every two weeks at most, and never about the sample. */
export function BackupReminder() {
  const { plan, is_sample } = usePlanner()
  const [show, setShow] = useState(() => !is_sample && shouldRemind(plan))
  if (!show || is_sample) return null

  return (
    <section aria-label="Backup reminder" className="border-4 border-ink px-4 py-3">
      <p className="max-w-2xl">
        Your schedule is only in this browser. Download a copy so you do not lose it.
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
