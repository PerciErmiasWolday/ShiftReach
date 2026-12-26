// The Python packages the backend needs, taken from Pyodide's own list (checked against the hashes
// in its lock file) and from PyPI for the three that Pyodide does not carry.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { loadPyodide } from 'pyodide'

const here = new URL('./', import.meta.url)
export const PYODIDE = new URL('node_modules/pyodide/', here)
const CACHE = new URL('node_modules/.cache/wheels/', here)

const FROM_PYODIDE = [
  'annotated-doc', 'annotated-types', 'anyio', 'fastapi', 'pydantic', 'pydantic-core',
  'python-dateutil', 'six', 'starlette', 'typing-extensions', 'typing-inspection', 'tzdata',
] // prettier-ignore
const PYPI = 'https://files.pythonhosted.org/packages/'
const FROM_PYPI = [
  [
    `${PYPI}22/11/0a96984f795b7050a365b5999296f736226230d9633bf9bc3dc3dc500341/icalendar-7.3.3-py3-none-any.whl`,
    '8bc797aab033668a20228951b8106f01cdc5f4ceb44f48df9f3a303c5ad4a278',
  ],
  [
    `${PYPI}29/4d/0ebd9bcb32e02df8d7c377c4cb406ecf4dd0627dede7b11f85714c5ea8e9/recurring_ical_events-3.10.3-py3-none-any.whl`,
    '5f6cb2d464004ba990daae725e7557f6a81c0efdc7108171ca580541c57133f1',
  ],
  [
    `${PYPI}6d/52/bfda934c4f12ae82acb9863268e9536fe7033f89ff9541c50c870606c52f/x_wr_timezone-3.0.0-py3-none-any.whl`,
    'f3a81e02747520d2a02268be32db9757d8ee1c23433dc1b56e58f57aa1257e50',
  ],
]

export async function pyodideVersion() {
  return JSON.parse(await readFile(new URL('package.json', PYODIDE), 'utf8')).version
}

/** Every wheel, from the cache or the internet. A file with the wrong hash stops the build. */
export async function wheels() {
  const lock = JSON.parse(await readFile(new URL('pyodide-lock.json', PYODIDE), 'utf8'))
  const site = `https://cdn.jsdelivr.net/pyodide/v${await pyodideVersion()}/full/`
  const wanted = [
    ...FROM_PYODIDE.map((name) => {
      const found = lock.packages[name]
      if (!found) throw new Error(`Pyodide no longer carries ${name}`)
      return [site + found.file_name, found.sha256]
    }),
    ...FROM_PYPI,
  ]
  await mkdir(CACHE, { recursive: true })
  return Promise.all(
    wanted.map(async ([url, sha256]) => {
      const name = url.split('/').at(-1)
      const kept = new URL(name, CACHE)
      const right = (bytes) => createHash('sha256').update(bytes).digest('hex') === sha256
      const old = await readFile(kept).catch(() => null)
      if (old && right(old)) return { name, bytes: new Uint8Array(old) }
      const reply = await fetch(url)
      if (!reply.ok) throw new Error(`${reply.status} for ${url}`)
      const bytes = new Uint8Array(await reply.arrayBuffer())
      if (!right(bytes)) throw new Error(`${name} is not the file that was checked before`)
      await writeFile(kept, bytes)
      return { name, bytes }
    }),
  )
}

export const startPython = () => loadPyodide({ indexURL: PYODIDE.pathname })
