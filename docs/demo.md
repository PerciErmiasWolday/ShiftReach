# The online demo

ShiftRun without a server: static files on Cloudflare's free plan. The full app is unchanged and still runs
with [Docker](deployment.md) or from source.

## How it works

The demo runs the real backend inside the visitor's browser. `backend/app` is Python;
[Pyodide](https://pyodide.org) is Python compiled to WebAssembly. A worker starts it and answers the same
questions the server would.

```mermaid
flowchart LR
    A[Same React pages] -->|transport.ts replaced| B[Web worker]
    B --> C[Pyodide]
    C --> D[backend/app, unchanged]
    D --> E[(Made-up timetable)]
    A --> F[(Browser storage)]
```

So pay, clashes, trips and shift choices have one implementation. A test asks both ordinary Python and the demo
13 questions and expects the same answers.

| Part | Where |
|---|---|
| Pages in demo mode, sample week, worker | `frontend/src/demo`, `frontend/vite.demo.config.ts` |
| Starts `app.main` without threads or the calendar service | `demo/engine.py` |
| The made-up network, imported by the real importer | `demo/network.py` |
| Build, tests, Cloudflare settings | `demo/` |

`DEMO` in `frontend/src/mode.ts` is false in the full app, and everything behind it is left out of that build.

## What is different

- **Transit is made up**, and every page says so. Stop names are invented. CTA data is not included.
- **Google Calendar and Outlook** cannot be connected. Importing an `.ics` file works.
- **Nothing is sent anywhere.** Changes stay in the visitor's browser. There is nothing to back up or leak.
- **The first visit downloads about 11 MB** and needs a few seconds. Later visits use the browser's copy.

## Why not the whole app on Cloudflare

Read from Cloudflare's documentation on December 26, 2026; the needs were measured on the full CTA schedule.

| Need | ShiftRun | Workers Free |
|---|---|---|
| Memory | 324 to 327 MB | [128 MB](https://developers.cloudflare.com/workers/platform/limits/), also on the paid plan |
| CPU, a new week | About 900 ms | [10 ms a request](https://developers.cloudflare.com/workers/platform/limits/) |
| Importing the schedule | 5,933,500 stop-time rows, 40 to 60 s | [100,000 rows written a day](https://developers.cloudflare.com/d1/platform/pricing/) in D1; 10 ms CPU per scheduled run |
| Storage | 312 MB, twice that while importing | [500 MB per D1 database](https://developers.cloudflare.com/d1/platform/limits/) |

[Python Workers](https://developers.cloudflare.com/workers/languages/python/) do run FastAPI. The limits are the
problem, not the language.

## Build and try it

Needs Node 22 or newer. Python is not needed, except for one comparison in the tests.

```bash
cd frontend && npm ci
cd ../demo && npm ci
npm run build      # writes demo/dist
npm run preview    # http://localhost:8787, with Cloudflare's own local server
```

```bash
npm test                # answers, files, limits. Uses backend/.venv
npm run test:browser    # needs Chrome
```

## Put it online for $0

You need a Cloudflare account on the **Workers Free** plan.
[No card is needed](https://workers.cloudflare.com/plans). If a page asks for a payment method or offers a paid
plan or trial, stop: the demo needs neither.

```bash
cd demo
npx wrangler login      # opens your browser. Sign in there, never in the terminal
npm run deploy
```

The first time, Cloudflare asks for your `workers.dev` name. It is public and part of the address, so do not use
your email address. The demo is then at `https://shiftrun.<your-name>.workers.dev`.

It cannot run up a bill: there is no Worker code, only files, and
[requests for static files are free and unlimited](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
Cloudflare suggests a domain of your own for anything business-critical; for a portfolio the free address is fine.

To update it, build and deploy again. To take it down: `npx wrangler delete`.
