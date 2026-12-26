// The backend as the demo ships it (dist/engine), started the way a browser does.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { startPython } from '../python.mjs'

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url))
let python, answer

before(async () => {
  python = await startPython()
  python.unpackArchive(new Uint8Array(await readFile(path('../dist/engine/shiftrun.zip'))), 'zip', {
    extractDir: '/shiftrun',
  })
  answer = await python.runPythonAsync(
    'import sys; sys.path.insert(0, "/shiftrun/site"); from engine import answer; answer',
  )
})
after(() => setImmediate(() => process.exit())) // Python keeps Node open otherwise

const ask = async (question) => (await answer(...question)).toJs()
const get = (url) => ['GET', `/api/v1${url}`, '']
const post = (url, body) => ['POST', `/api/v1${url}`, JSON.stringify(body)]

const MONDAY = '2027-03-01'
const place = (id, place_id) => ({ id, name: id, place_id, stop_name: id, walk_minutes: 5 })
const shift = (id, date, start, end, more = {}) => ({
  id, kind: 'shift', date, start, end, employer_id: 'job', role_id: 'role', location_id: 'work', ...more,
}) // prettier-ignore
const plan = {
  settings: { home_location_id: 'home', fare: '2.50' },
  locations: [place('home', 'station:H'), place('work', 'station:W'), place('shop', 'station:BOOK')],
  employers: [
    {
      id: 'job', name: 'Job', color: 'blue', location_id: 'work',
      roles: [{ id: 'role', name: 'Role', rates: [{ hourly: '17.35', effective_from: null }] }],
    },
  ],
  goals: [{ id: 'goal', period: 'week', amount: '500', employer_id: null, after_travel: true }],
  commitments: [
    shift('a', '2027-03-01', '09:00', '14:20'),
    shift('late', '2027-03-05', '18:00', '01:00'),
    { ...shift('class', '2027-03-01', '14:30', '16:00'), kind: 'class', title: 'Class', employer_id: null, role_id: null, location_id: 'shop' },
    shift('offer', '2027-03-02', '10:00', '15:00', { status: 'optional' }),
    shift('rival', '2027-03-02', '12:00', '19:00', { status: 'optional', location_id: 'shop' }),
  ],
} // prettier-ignore
const without = { ...plan, commitments: plan.commitments.slice(1) }
const choose = { plan, start: MONDAY, target: null, employer_id: null, today: MONDAY }
const ics = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//', 'BEGIN:VEVENT', 'UID:1',
  'SUMMARY:Role', 'DTSTART;TZID=America/Chicago:20270303T090000',
  'DTEND;TZID=America/Chicago:20270303T120000', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n') // prettier-ignore

const QUESTIONS = {
  stops: get('/stops/search?q=loop'),
  status: get('/data/status'),
  week: post('/schedule/analyze', { plan, start: MONDAY, days: 7 }),
  month: post('/schedule/analyze', { plan, start: MONDAY, days: 42 }),
  goals: post('/earnings/outlook', { plan, today: MONDAY, week_starts: 'monday' }),
  pay: post('/schedule/optimize', { ...choose, priority: 'pay' }),
  compare: post('/schedule/compare', { before: plan, after: without, start: MONDAY }),
  trip: post('/journeys/search', {
    from_place_id: 'station:HILL', to_place_id: 'station:DOCK', date: MONDAY, time: '09:00', arrive_by: true,
  }),
  home: post('/shifts/ride-home', {
    work_place_id: 'station:W', home_place_id: 'station:H', work_date: MONDAY, shift_end: '01:00', ends_next_day: true,
  }),
  file: post('/calendar/preview', { plan, first: MONDAY, last: '2027-04-01', ics, file_name: 'work.ics' }),
  same_stop: post('/journeys/search', { from_place_id: 'station:W', to_place_id: 'station:W', date: MONDAY, time: '09:00' }),
  nonsense: post('/schedule/analyze', { plan: { commitments: [{}] }, start: 'soon' }),
  sync: get('/sync'),
} // prettier-ignore

test('every answer is the one ordinary Python gives', async () => {
  const names = Object.keys(QUESTIONS)
  const here = []
  for (const name of names) here.push(await ask(QUESTIONS[name]))

  const data = mkdtempSync(join(tmpdir(), 'shiftrun-demo-'))
  writeFileSync(
    join(data, 'schedule.sqlite3'),
    python.FS.readFile('/shiftrun/data/schedule.sqlite3'),
  )
  const venv = path('../../backend/.venv/bin/python')
  const there = JSON.parse(
    execFileSync(process.env.PYTHON ?? (existsSync(venv) ? venv : 'python3'), [path('ask.py')], {
      input: JSON.stringify(Object.values(QUESTIONS)),
      env: { ...process.env, SHIFTREACH_DATA_DIR: data },
    }).toString(),
  )
  const read = ([status, body]) => {
    const { read_at: _, ...rest } =
      [JSON.parse(body)].flat().length === 1 ? JSON.parse(body) : { list: body }
    return { status, ...rest }
  }
  const expected = { same_stop: 400, nonsense: 422 }
  names.forEach((name, i) => {
    assert.equal(here[i][0], expected[name] ?? 200, `${name}: ${here[i][1].slice(0, 300)}`)
    assert.deepEqual(read(here[i]), read(there[i]), name)
  })
})

test('pay and clashes are worked out, not stored', async () => {
  const week = JSON.parse((await ask(QUESTIONS.week))[1])
  // 5 h 20 min and 7 h at $17.35. The first shift ends 10 minutes before a class elsewhere.
  assert.equal(week.earnings.confirmed.minutes, 740)
  assert.equal(week.earnings.confirmed.gross, '213.98')
  assert.ok(week.conflicts.some((c) => c.keys.length === 2 && c.travel_minutes > 10))
  const changed = structuredClone(plan)
  changed.employers[0].roles[0].rates[0].hourly = '20.00'
  const again = JSON.parse(
    (await ask(post('/schedule/analyze', { plan: changed, start: MONDAY })))[1],
  )
  assert.equal(again.earnings.confirmed.gross, '246.67')
})

test('transit is marked as made up, and the calendar service as off', async () => {
  const feed = JSON.parse((await ask(QUESTIONS.status))[1])
  assert.equal(feed.is_synthetic, true)
  assert.equal(feed.is_current, true)
  assert.match(feed.agency_name, /Made-up/)
  assert.deepEqual(JSON.parse((await ask(QUESTIONS.sync))[1]), { providers: [], connections: [] })
})

test('no made-up stop shares a name with a real CTA station', async () => {
  const real = [
    'Clark/Lake',
    'Roosevelt',
    'Midway',
    'Belmont',
    'Logan Square',
    'UIC-Halsted',
    'Polk',
  ]
  const network = await readFile(path('../network.py'), 'utf8')
  for (const name of real) assert.ok(!network.includes(name), name)
})
