// Writes frontend/public/licenses.txt: the licences of everything that ends up in the built pages.
// Run after changing a runtime dependency:  node scripts/licenses.mjs   (needs `npm ci` first)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const frontend = new URL('../frontend/', import.meta.url)
const { packages } = JSON.parse(readFileSync(new URL('package-lock.json', frontend), 'utf8'))
const parts = []
for (const [path, { dev, version, license }] of Object.entries(packages)) {
  // Type definitions are not part of the pages.
  if (!path || dev || path.includes('@types/') || path.endsWith('/csstype')) continue
  const folder = new URL(`${path}/`, frontend)
  const file = existsSync(folder) && readdirSync(folder).find((f) => /^licen[cs]e/i.test(f))
  if (!file) throw new Error(`No licence file for ${path}`)
  const name = path.split('node_modules/').at(-1)
  const text = readFileSync(new URL(file, folder), 'utf8').replace(/[ \t]+$/gm, '').trim()
  parts.push(`${name} ${version} (${license})\n\n${text}`)
}
const line = `\n\n${'-'.repeat(72)}\n\n`
const intro = 'ShiftRun\u2019s pages contain the following fonts and software by others.'
writeFileSync(new URL('public/licenses.txt', frontend), [intro, ...parts].join(line) + '\n')
console.log(`${parts.length} licences written`)
