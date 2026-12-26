// Builds demo/dist: the ordinary pages in demo mode, and the backend packed to run in the browser.
//   npm run build        needs `npm ci` here and in ../frontend. No Python, keys or accounts.
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { pyodideVersion, PYODIDE, startPython, wheels } from './python.mjs'

const here = new URL('./', import.meta.url)
const dist = new URL('dist/', here)
const engine = new URL('engine/', dist)
const backend = new URL('../backend/app/', here)

// ---- the pages
const npx = (...args) =>
  execFileSync('npx', args, { cwd: new URL('../frontend/', here), stdio: 'inherit' })
await rm(dist, { recursive: true, force: true })
npx('tsc', '-b')
npx('vite', 'build', '--config', 'vite.demo.config.ts')

// ---- the backend
await mkdir(engine)
const python = await startPython()
const packages = await wheels()
for (const { bytes } of packages)
  python.unpackArchive(bytes, 'wheel', { extractDir: '/shiftrun/site' })

const { FS } = python
async function copy(from, to) {
  FS.mkdirTree(to)
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== '__pycache__')
        await copy(new URL(`${entry.name}/`, from), `${to}/${entry.name}`)
    } else if (entry.name.endsWith('.py'))
      FS.writeFile(`${to}/${entry.name}`, new Uint8Array(await readFile(new URL(entry.name, from))))
  }
}
await copy(backend, '/shiftrun/site/app')
for (const name of ['engine.py', 'network.py'])
  FS.writeFile(`/shiftrun/site/${name}`, new Uint8Array(await readFile(new URL(name, here))))

const licences = await python.runPythonAsync(`
import compileall, json, re, shutil, sys, zipfile
from pathlib import Path
from py_compile import PycInvalidationMode
from types import ModuleType

site = Path("/shiftrun/site")
sys.path.insert(0, str(site))
import engine
sys.modules["httpx"] = ModuleType("httpx")  # only used to download a timetable
from app.ingest import import_feed
from network import write_network

feed = Path("/tmp/feed.zip")
write_network(feed)
import_feed(feed, "made-up demo network", synthetic=True, target=Path("/shiftrun/data/schedule.sqlite3"))

texts = []
for info in sorted(site.glob("*.dist-info")):
    meta = (info / "METADATA").read_text()
    field = lambda name: (re.search(rf"^{name}: (.+)$", meta, re.M) or [None, ""])[1]
    kind = field("License-Expression") or field("License")
    found = [f.read_text().strip() for f in sorted(info.rglob("*")) if f.is_file() and "LICEN" in f.name.upper()]
    texts.append("\\n\\n".join([f"{field('Name')} {field('Version')}" + (f" ({kind})" if kind else ""), *found]))

# Not needed to answer questions, and not part of the demo.
for unused in [*site.glob("app/sync"), *site.rglob("tests"), *site.rglob("test")]:
    shutil.rmtree(unused)
for old in list(site.rglob("__pycache__")):
    shutil.rmtree(old)
# Compiled here, so that a phone does not have to. The readable text stays only where the licence
# (LGPL) asks that people can change that part; the rest is on GitHub and PyPI.
compileall.compile_dir(site, quiet=1, legacy=True, invalidation_mode=PycInvalidationMode.UNCHECKED_HASH)
for source in site.rglob("*.py"):
    if source.relative_to(site).parts[0] not in ("recurring_ical_events", "x_wr_timezone"):
        source.unlink()
with zipfile.ZipFile("/tmp/shiftrun.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
    for file in sorted(Path("/shiftrun").rglob("*")):
        if file.is_file():
            out.write(file, file.relative_to("/shiftrun"))
json.dumps(texts)
`)
await writeFile(new URL('shiftrun.zip', engine), FS.readFile('/tmp/shiftrun.zip'))
for (const name of [
  'pyodide.mjs',
  'pyodide.asm.mjs',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
])
  await cp(new URL(name, PYODIDE), new URL(name, engine))

// ---- what goes with them
const version = await pyodideVersion()
const line = `\n\n${'-'.repeat(72)}\n\n`
const own = [
  'The demo also contains the following, which run the backend in the browser.',
  `Pyodide ${version} (MPL-2.0)\n\nSource and licence: https://github.com/pyodide/pyodide/tree/${version}`,
  'CPython (PSF-2.0)\n\nLicence, including the software it contains: https://docs.python.org/3.14/license.html',
]
const pages = await readFile(new URL('licenses.txt', dist), 'utf8')
await writeFile(
  new URL('licenses.txt', dist),
  [pages.trimEnd(), ...own, ...JSON.parse(licences)].join(line) + '\n',
)
await cp(new URL('_headers', here), new URL('_headers', dist))
await writeFile(new URL('robots.txt', dist), 'User-agent: *\nAllow: /\n')
// Only for signing in to a calendar, which the demo cannot do.
for (const name of ['signed-in.html', 'signed-in.js']) await rm(new URL(name, dist))
console.log('demo/dist is ready')
process.exit(0) // Python keeps Node open otherwise
