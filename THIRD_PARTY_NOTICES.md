# Third-party notices

What ShiftRun uses that others made. Nothing here is a licence for ShiftRun itself.

## Transit data

Data provided by Chicago Transit Authority, under its [Developer License Agreement](https://www.transitchicago.com/developers/terms/).

- The schedule is **not in this repository**. Each copy of ShiftRun downloads it from
  [CTA](https://www.transitchicago.com/developers/gtfs/), and checks for a newer one daily when run with Docker.
- The agreement allows using and showing the data to help riders. It does not allow selling the data on its own or suggesting that CTA
  endorses the app, and CTA can end it. Whoever runs ShiftRun should read it.
- "CTA" and the names of its lines belong to CTA. ShiftRun uses no CTA logo.
- The network used by tests and the demo (`backend/app/synthetic.py`) is made up.

## In the pages

Full texts: [`frontend/public/licenses.txt`](frontend/public/licenses.txt), which also ships with the app.

| | Licence |
|---|---|
| Big Shoulders Display, Libre Franklin (fonts, through Fontsource) | SIL Open Font License 1.1 |
| Lucide (icons) | ISC |
| React, React Router, TanStack Query and their parts | MIT |

The wordmark, favicon and train illustration were drawn for ShiftRun.

## In the server

Installed from PyPI, not copied into this repository. Exact versions are in [`backend/constraints.txt`](backend/constraints.txt).

| | Licence |
|---|---|
| FastAPI, Pydantic, h11, AnyIO, cffi | MIT |
| Starlette, Uvicorn, HTTPX, httpcore, icalendar, idna, click, python-dateutil, pycparser | BSD |
| cryptography | Apache 2.0 or BSD |
| tzdata, opentelemetry-api | Apache 2.0 |
| typing_extensions | PSF 2.0 |
| certifi | MPL 2.0 |
| **recurring-ical-events, x-wr-timezone** | **LGPL 3.0 or later** |

The two LGPL libraries are used unchanged, as separate installed packages. Whoever passes on a *container image* passes on copies of all of the above,
and has to include their licences and, for the LGPL ones, let people replace them. The packages in the image carry their licence files.

## In the online demo

`npm run build` in [`demo/`](demo) adds these to the pages, downloaded and checked against fixed hashes. Nothing of it is in this repository.
Their licences are added to the demo's `licenses.txt`.

| | Licence |
|---|---|
| [Pyodide](https://github.com/pyodide/pyodide) | MPL 2.0 |
| CPython and its standard library | PSF 2.0 |
| The server's packages above that the planner uses | As above |

The two LGPL libraries are included as readable source, so they can be replaced.

Development tools (pytest, Hypothesis, mypy, Ruff, Vite, Vitest, ESLint, Tailwind and others) are not part of what is delivered.
