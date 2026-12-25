/**
 * Mistakes in our code that happen after a click. The page looks fine but nothing happens, so
 * without this the person would never know. A page that cannot be drawn gets ErrorScreen instead.
 */
import { useSyncExternalStore } from 'react'

let trouble: string | null = null
const listeners = new Set<() => void>()
const publish = (next: string | null) => {
  trouble = next
  listeners.forEach((listener) => listener())
}

const ours = (error: unknown): error is Error =>
  error instanceof Error && // browser extensions and other sites give no usable error
  error.name !== 'AbortError' &&
  !/-extension:\/\//.test(error.stack ?? '')

window.addEventListener('error', (event) => {
  if (ours(event.error)) publish(`${event.error.name}: ${event.error.message}`)
})
window.addEventListener('unhandledrejection', (event) => {
  if (ours(event.reason)) publish(`${event.reason.name}: ${event.reason.message}`)
})

export const dismissTrouble = () => publish(null)
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useTrouble = () => useSyncExternalStore(subscribe, () => trouble)
