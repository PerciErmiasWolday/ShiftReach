/** Runs the real backend (backend/app, in Python) in a worker, so the page never freezes. */

export interface Question {
  id: number
  method: string
  path: string
  body: string
}
export interface Answer {
  id: number
  status: number
  body: string
}
type Ask = (method: string, path: string, body: string) => Promise<{ toJs: () => [number, string] }>
interface Python {
  unpackArchive: (bytes: ArrayBuffer, format: string, options: { extractDir: string }) => void
  runPythonAsync: (code: string) => Promise<unknown>
}

const FILES = '/engine/'

async function start(): Promise<Ask> {
  const packed = fetch(`${FILES}shiftrun.zip`).then((reply) => reply.arrayBuffer())
  packed.catch(() => undefined) // reported below, when it is awaited
  const { loadPyodide } = (await import(/* @vite-ignore */ `${FILES}pyodide.mjs`)) as {
    loadPyodide: (options: { indexURL: string }) => Promise<Python>
  }
  const python = await loadPyodide({ indexURL: FILES })
  python.unpackArchive(await packed, 'zip', { extractDir: '/shiftrun' })
  return (await python.runPythonAsync(
    'import sys; sys.path.insert(0, "/shiftrun/site"); from engine import answer; answer',
  )) as Ask
}

const ready = start()
ready.then(
  () => postMessage('ready'),
  (error: unknown) => {
    console.error(error)
    postMessage('failed')
  },
)

// One at a time and in order: there is one Python, and an answer never has to wait for itself.
let turn: Promise<unknown> = ready
onmessage = ({ data }: MessageEvent<Question>) => {
  turn = turn.then(async () => {
    const ask = await ready
    try {
      const [status, body] = (await ask(data.method, data.path, data.body)).toJs()
      postMessage({ id: data.id, status, body } satisfies Answer)
    } catch (error) {
      console.error(error)
      const body = JSON.stringify({
        code: 'INTERNAL',
        message: 'The demo could not work that out.',
      })
      postMessage({ id: data.id, status: 500, body } satisfies Answer)
    }
  })
  turn.catch(() => undefined)
}
