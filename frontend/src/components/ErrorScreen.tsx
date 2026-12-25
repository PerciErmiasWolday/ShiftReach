import { Component, type ReactNode } from 'react'
import { downloadBackup } from '../planner/backup'

/** Shown in place of a page that crashed, so the menu and the saved schedule stay in reach. */
export class ErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="wrap pt-16">
        <h1 className="headline text-6xl">This page broke</h1>
        <p className="mt-5 max-w-xl text-lg leading-relaxed">
          Your schedule is still saved in this browser. Reload to try again. If it keeps happening,
          download a backup, then report it from the Help page.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-6">
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" className="text-link min-h-11" onClick={downloadBackup}>
            Download a backup
          </button>
        </div>
      </div>
    )
  }
}
