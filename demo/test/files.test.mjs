// What would be put online: complete, within the free plan's limits, and with nothing private.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const files = readdirSync(dist, { recursive: true }).filter((f) => statSync(join(dist, f)).isFile())
const text = (file) => readFileSync(join(dist, file), 'utf8')
const ours = files.filter(
  (f) => /\.(html|js|css|json|webmanifest)$/.test(f) && !f.startsWith('engine'),
)

test('fits the free plan: 20,000 files of at most 25 MiB', () => {
  assert.ok(files.length < 20_000)
  for (const file of files) assert.ok(statSync(join(dist, file)).size < 25 * 1024 * 1024, file)
})

test('it is files only, so no code runs on Cloudflare and nothing can be billed', () => {
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
  const settings = JSON.parse(config.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'))
  assert.deepEqual(Object.keys(settings).sort(), [
    '$schema', 'assets', 'compatibility_date', 'name', 'send_metrics', 'workers_dev',
  ]) // prettier-ignore
  assert.equal(settings.assets.not_found_handling, 'single-page-application')
})

test('every file the pages name is there', () => {
  const named = [
    text('index.html'),
    text('manifest.webmanifest'),
    ...ours.filter((f) => /\.(js|css)$/.test(f)).map(text),
  ]
    .join('\n')
    .matchAll(/["'(](\/(?:assets|engine)\/[\w./-]+\.\w+|\/[\w-]+\.(?:svg|txt|webmanifest))["')]/g)
  const wanted = new Set([...named].map((m) => m[1].slice(1)))
  assert.ok(wanted.size > 5)
  for (const file of wanted) assert.ok(files.includes(file), file)
  for (const file of [
    'pyodide.mjs',
    'pyodide.asm.mjs',
    'pyodide.asm.wasm',
    'python_stdlib.zip',
    'pyodide-lock.json',
    'shiftrun.zip',
  ])
    assert.ok(files.includes(join('engine', file)), file)
})

test('no server address, sign-in or personal detail in the pages', () => {
  const all = ours.map(text).join('\n')
  assert.doesNotMatch(all, /localhost:\d|127\.0\.0\.1/)
  assert.doesNotMatch(all, /fetch\(["'`]\/api/) // how the full app asks its server
  assert.doesNotMatch(all, /\.apps\.googleusercontent\.com/)
  assert.doesNotMatch(all, /[\w.+-]+@(gmail|outlook|yahoo|hotmail|icloud)\.com/i)
  assert.doesNotMatch(all, /GOCSPX-|AIza[\w-]{30}|-----BEGIN/)
})

test('browsers are told to load nothing from elsewhere', () => {
  const policy = /Content-Security-Policy: (.+)/.exec(text('_headers'))?.[1] ?? ''
  assert.match(policy, /default-src 'self'/)
  assert.match(policy, /connect-src 'self';/)
  assert.doesNotMatch(policy, /https?:|\*|'unsafe-eval'/)
})
