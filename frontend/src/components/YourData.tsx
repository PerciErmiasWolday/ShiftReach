import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { analyzeSchedule } from '../api'
import { chicagoToday, dateLabel } from '../format'
import { disconnectGoogle } from '../google'
import { disconnectMicrosoft } from '../microsoft'
import {
  contents,
  downloadBackup,
  downloadUnreadable,
  lastCopy,
  noteCopied,
} from '../planner/backup'
import {
  deleteEverything,
  NewerVersion,
  parseSaved,
  replaceAll,
  unreadableCopy,
  usePlanner,
  type Saved,
} from '../planner/store'
import { forgetSync } from '../sync/engine'
import { forgetServer } from '../sync/server'

const MOST_BYTES = 4_000_000

/** Read a backup without changing anything. The server checks every field. */
async function readBackup(file: File): Promise<Saved> {
  if (file.size > MOST_BYTES)
    throw new Error('That file is too large to be a ShiftRun backup. Nothing was changed.')
  let saved
  try {
    saved = parseSaved(await file.text())
  } catch (error) {
    if (error instanceof NewerVersion) throw error
    throw new Error('That file is not a ShiftRun backup. Nothing was changed.')
  }
  try {
    await analyzeSchedule(saved.plan, chicagoToday(), 1)
  } catch (error) {
    throw new Error(
      `The copy could not be checked, so nothing was changed. ${error instanceof Error ? error.message : ''}`,
    )
  }
  return saved
}

export function YourData() {
  const { plan } = usePlanner()
  const file = useRef<HTMLInputElement>(null)
  const confirmDelete = useRef<HTMLDialogElement>(null)
  const confirmRestore = useRef<HTMLDialogElement>(null)
  const [copied, setCopied] = useState(() => lastCopy()?.copied)
  const check = useMutation({ mutationFn: readBackup })
  const found = check.data
  useEffect(() => {
    if (found) confirmRestore.current?.showModal()
  }, [found])

  // What the server holds goes first. If it cannot be reached, nothing is deleted.
  const wipe = useMutation({
    mutationFn: () => forgetServer(plan.calendars.some((c) => c.where === 'server')),
    onSuccess: () => {
      disconnectGoogle()
      disconnectMicrosoft()
      deleteEverything()
      forgetSync()
      setCopied(undefined)
    },
  })

  const copy = () => {
    downloadBackup()
    setCopied(chicagoToday())
  }
  const here = contents(plan)
  return (
    <>
      <h2 id="data" className="subhead mt-14 border-b-8 border-ink pb-3">
        Your data
      </h2>
      <p className="mt-4 leading-relaxed">
        Your schedule is saved in this browser, on this device, where anyone who uses it can see it.
        It is sent to ShiftRun’s server only to work out pay and clashes, and is not kept there. The
        exception is a calendar you chose to have read on the server. Clearing your browser’s data
        deletes it, and nobody can get it back for you, so download a copy now and then.
      </p>
      <p className="mt-3 leading-relaxed">
        A copy is one file with everything you entered: jobs and pay rates, shifts and classes,
        places and travel, goals, hours worked, pay stubs, and what your calendars’ events mean. It
        never contains a sign-in. Anyone who opens the file can read it, so keep it private.
      </p>
      <p className="mt-3 font-medium">
        Here now: {here}. {copied ? `Last copy: ${dateLabel(copied)}.` : 'No copy downloaded yet.'}
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={copy}>
          Download a copy
        </button>
        <button
          type="button"
          className="btn-quiet"
          disabled={check.isPending}
          onClick={() => file.current?.click()}
        >
          Restore from a copy
        </button>
        <button
          type="button"
          className="btn-quiet"
          onClick={() => confirmDelete.current?.showModal()}
        >
          Delete everything
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        className="hidden"
        aria-label="Backup file"
        onChange={(event) => {
          const chosen = event.target.files?.[0]
          if (chosen) check.mutate(chosen)
          event.target.value = ''
        }}
      />
      {check.isError && (
        <p role="alert" className="mt-4 font-medium text-signal">
          {check.error.message}
        </p>
      )}
      {wipe.isError && (
        <p role="alert" className="mt-4 font-medium text-signal">
          Nothing was deleted, because ShiftRun’s server could not delete the calendars it holds.{' '}
          {wipe.error.message}
        </p>
      )}
      {unreadableCopy() !== null && (
        <p className="mt-4 border-4 border-ink px-4 py-3">
          An earlier schedule in this browser could not be opened. It is still here.{' '}
          <button type="button" className="text-link min-h-11" onClick={downloadUnreadable}>
            Download it as it is
          </button>
        </p>
      )}

      <dialog
        ref={confirmRestore}
        className="notice"
        aria-labelledby="restore-title"
        onClose={() => check.reset()}
      >
        <h2 id="restore-title" className="font-display text-3xl font-black">
          Restore this copy?
        </h2>
        {found && (
          <>
            <p className="mt-3">
              <strong className="font-semibold">In the copy:</strong> {contents(found.plan)}.
            </p>
            <p className="mt-2">
              <strong className="font-semibold">Here now:</strong> {here}.
            </p>
            <p className="mt-3">
              The copy takes the place of what is here now. The two are not mixed, so nothing is
              added twice. You can undo it straight afterwards.
            </p>
          </>
        )}
        <form method="dialog" className="mt-6 flex flex-wrap gap-2">
          <button
            className="btn"
            onClick={() => {
              if (!found) return
              replaceAll(found, 'Copy restored.')
              noteCopied()
              setCopied(chicagoToday())
            }}
          >
            Restore the copy
          </button>
          <button className="btn-quiet">Cancel</button>
        </form>
      </dialog>

      <dialog ref={confirmDelete} className="notice" aria-labelledby="delete-title">
        <h2 id="delete-title" className="font-display text-3xl font-black">
          Delete everything?
        </h2>
        <p className="mt-3">
          This removes everything ShiftRun keeps in this browser: {here}. Calendars read on
          ShiftRun’s server are deleted there too. It cannot be undone. Copies you downloaded are
          not touched.
        </p>
        <p className="mt-2">
          <button type="button" className="text-link min-h-11" onClick={copy}>
            Download a copy first
          </button>
        </p>
        <form method="dialog" className="mt-4 flex flex-wrap gap-2">
          <button className="btn" onClick={() => wipe.mutate()}>
            Delete everything
          </button>
          <button className="btn-quiet">Keep it</button>
        </form>
      </dialog>
    </>
  )
}
