// The finished demo in a real browser, served by Cloudflare's own local server with the real
// headers. Needs Chrome, and `npm run build` first.
import AxeBuilder from '@axe-core/playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as browsers from 'playwright-core'

const PORT = process.env.PORT ?? '8790'
const SITE = `http://localhost:${PORT}`
const PAGES = [
  '/', '/schedule', '/jobs', '/commute', '/trip', '/earnings', '/hours', '/optimize', '/what-if',
  '/import', '/changes', '/settings', '/help', '/no-such-page',
] // prettier-ignore
let server, browser

before(async () => {
  server = spawn('node_modules/.bin/wrangler', ['dev', '--port', PORT, '--inspector-port', '0'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    stdio: 'ignore',
    detached: true, // so that everything it starts can be stopped with it
  })
  for (let i = 0; ; i++) {
    if (await fetch(SITE).then((r) => r.ok, () => false)) break // prettier-ignore
    if (i > 60) throw new Error('The local server did not start')
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  const other = process.env.BROWSER // firefox or webkit, once Playwright has installed it
  browser = await (other
    ? browsers[other].launch()
    : browsers.chromium.launch({ channel: 'chrome' }))
})
after(async () => {
  await browser?.close()
  if (server) process.kill(-server.pid)
})

/** A new visitor. Anything the page asks of another address, or of an API, fails the test. */
async function visit(width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 860 } })
  const trouble = []
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin !== SITE || url.pathname.startsWith('/api')) trouble.push(request.url())
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => trouble.push(String(error)))
  page.on('console', (message) => message.type() === 'error' && trouble.push(message.text()))
  const ready = () =>
    page.getByText('Getting the planner ready').waitFor({ state: 'detached', timeout: 60_000 })
  return { context, page, trouble, ready }
}

test('from the train to choosing a shift, with real sums', async () => {
  const { context, page, trouble, ready } = await visit()
  await page.goto(SITE)
  await page.getByRole('heading', { name: 'All your jobs in one week' }).waitFor()
  await page.getByRole('button', { name: 'Look around a sample week' }).click()
  await ready()
  await page.getByText('$672.50').first().waitFor()

  await page.getByRole('link', { name: 'Schedule', exact: true }).click()
  await page.getByText('Not enough time to get from Internship to Seminar').first().waitFor()

  await page.getByRole('link', { name: 'Optimize' }).click()
  await page.getByRole('heading', { name: 'Take Recreation Center.' }).waitFor()
  await page.getByRole('button', { name: 'Mark as confirmed here' }).click()
  await page.getByRole('link', { name: 'Earnings' }).click()
  await page.getByText('$764.50').first().waitFor() // 672.50 + 4 h at $23

  await page.reload() // the change was kept, and the address still works
  await ready()
  await page.getByText('$764.50').first().waitFor()
  await page.getByRole('button', { name: 'Start over' }).click()
  await page.getByText('$672.50').first().waitFor()

  await page.goto(`${SITE}/what-if`)
  await page.getByLabel('Which one').selectOption({ index: 1 })
  await page.getByRole('button', { name: 'Try it' }).click()
  await page.getByText('What changes').waitFor()
  assert.deepEqual(trouble, [])
  await context.close()
})

test('a ride home on the made-up network says that it is made up', async () => {
  const { context, page, trouble, ready } = await visit()
  await page.goto(`${SITE}/commute`)
  await ready()
  await page.getByRole('button', { name: 'Try an example shift' }).click()
  await page.getByText('these stops and times are made up').waitFor()
  await page.getByText('Lantern Line').first().waitFor()
  assert.deepEqual(trouble, [])
  await context.close()
})

test('it keeps working without a connection once loaded', async () => {
  const { context, page, ready } = await visit()
  await page.goto(`${SITE}/earnings`)
  await ready()
  await page.getByText('$672.50').first().waitFor()
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Month' }).click()
  await page.getByRole('link', { name: 'Schedule', exact: true }).click()
  await page.getByText('Worth sorting out').waitFor()
  await context.close()
})

// Side by side: starting Python on every address takes a while.
describe('every address', { concurrency: 2 }, () => {
  for (const width of [1280, 360])
    test(`opens directly, fits and is accessible at ${width}`, async () => {
      const { context, page, trouble, ready } = await visit(width)
      for (const path of PAGES) {
        const reply = await page.goto(SITE + path)
        assert.equal(reply.status(), 200, path)
        await ready()
        await page.waitForLoadState('networkidle')
        await page.getByRole('status').first().waitFor({ state: 'attached' })
        await page.waitForTimeout(300)
        const { violations } = await new AxeBuilder({ page }).analyze()
        assert.deepEqual(violations.map((v) => `${path}: ${v.id}`), []) // prettier-ignore
        const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
        assert.equal(wide, false, `${path} is wider than the window`)
      }
      assert.deepEqual(trouble, [])
      await context.close()
    })
})
