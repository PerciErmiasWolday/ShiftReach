/** The demo's way to the backend: a worker in this browser. No request leaves the device. */
import { useSyncExternalStore } from 'react'
import EngineWorker from './engine.worker?worker'
import type { Answer, Question } from './engine.worker'

type Stage = 'starting' | 'ready' | 'failed'
let stage: Stage = 'starting'
const listeners = new Set<() => void>()
function setStage(next: Stage) {
  stage = next
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useEngine = () => useSyncExternalStore(subscribe, () => stage)

const NOT_STARTED =
  'The demo could not start in this browser. Reload the page, or try a current Chrome, Safari, Firefox or Edge.'

const waiting = new Map<number, (answer: Answer) => void>()
const refuse = (id: number): Answer => ({
  id,
  status: 503,
  body: JSON.stringify({ code: 'DEMO_NOT_STARTED', message: NOT_STARTED }),
})
function fail() {
  setStage('failed')
  for (const [id, give] of waiting) give(refuse(id))
  waiting.clear()
}

let worker: Worker | null = null
/** Starts loading. Safe to call again. */
export function startEngine() {
  if (worker) return
  worker = new EngineWorker()
  worker.onmessage = ({ data }: MessageEvent<'ready' | 'failed' | Answer>) => {
    if (data === 'ready') setStage('ready')
    else if (data === 'failed') fail()
    else {
      waiting.get(data.id)?.(data)
      waiting.delete(data.id)
    }
  }
  worker.onerror = fail
}

let last = 0
export async function send(path: string, init?: RequestInit): Promise<Response> {
  startEngine()
  const id = ++last
  const { status, body } =
    stage === 'failed'
      ? refuse(id)
      : await new Promise<Answer>((give) => {
          waiting.set(id, give)
          worker?.postMessage({
            id,
            method: init?.method ?? 'GET',
            path: `/api/v1${path}`,
            body: typeof init?.body === 'string' ? init.body : '',
          } satisfies Question)
        })
  return new Response(body, { status })
}
