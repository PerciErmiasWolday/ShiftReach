import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Busy machines, such as CI, are slow. Waiting longer changes nothing when a test passes.
configure({ asyncUtilTimeout: 5000 })

// jsdom has no modal dialogs. Opening and closing is all the tests need.
// Like a browser: closing gives focus back, but only while the dialog is still on the page.
const openers = new WeakMap<HTMLDialogElement, HTMLElement>()
HTMLDialogElement.prototype.showModal = function () {
  if (document.activeElement instanceof HTMLElement) openers.set(this, document.activeElement)
  this.open = true
}
HTMLDialogElement.prototype.close = function () {
  this.open = false
  if (this.isConnected) openers.get(this)?.focus()
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
