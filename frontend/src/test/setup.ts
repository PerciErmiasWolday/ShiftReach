import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Busy machines, such as CI, are slow. Waiting longer changes nothing when a test passes.
configure({ asyncUtilTimeout: 5000 })

// jsdom has no modal dialogs. Opening and closing is all the tests need.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
HTMLDialogElement.prototype.close = function () {
  this.open = false
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
