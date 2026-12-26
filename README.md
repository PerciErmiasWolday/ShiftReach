<h1 align="center">ShiftRun</h1>

<p align="center">
  <strong>Can I take this shift and still make it home?</strong>
</p>

<p align="center">
  A scheduling and earnings planner for people balancing multiple jobs, classes, and public transportation.
</p>

<p align="center">
  <img src="docs/images/train.gif" alt="ShiftRun homepage animation" width="100%">
</p>

<p align="center">
  <a href="#the-idea">The idea</a> ·
  <a href="#[demo](https://shiftrun.perciwolday2.workers.dev)">Demo</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#under-the-hood">Architecture</a> ·
  <a href="#what-i-learned">What I learned</a>
</p>

---

## The idea

As a college student balancing on campus jobs and classes in Chicago, I often find myself switching between my work schedules, Google Calendar, and transit apps just to figure out what my week looks like.

Sometimes the hardest part of accepting a shift is figuring out whether I can actually make it there.

If I finish work at 3 PM and have a class at 3:45 PM, my calendar says I'm available. But what if the commute takes 50 minutes?

What if I pick up a closing shift and miss the last train home?

What if the job that pays me more per hour actually earns me less once I account for transportation and commuting time?

I built ShiftRun to answer those questions in one place.

## Demo

### Your entire week in one place

![Weekly schedule](docs/images/schedule.png)

Bring together shifts, classes, appointments, and other commitments. ShiftRun checks whether you have enough time to get from one place to another and shows exactly where your schedule breaks down.

### Which shifts should I take?

![Shift optimizer](docs/images/optimize.png)

When multiple shifts are available, ShiftRun compares the possible combinations based on your existing commitments, travel time, availability, and personal priorities.

You can prioritize:

- Making the most money.
- Maximizing earnings after transportation costs.
- Getting the highest effective hourly rate.
- Reaching a weekly income goal.
- Working for a preferred employer.

Each recommendation includes an explanation of why a shift was accepted or left out.

### Can I still get home?

![Last ride home](docs/images/ride-home.png)

Using published Chicago Transit Authority schedules, ShiftRun finds available routes home after work.

You can also see what happens if you stay an extra 15, 30, or 60 minutes.

### How much am I actually making?

![Earnings breakdown](docs/images/earnings.png)

Track earnings across multiple jobs, compare pay periods, account for transportation costs, and see how much of your time goes toward commuting.

### On mobile

<p align="center">
  <img src="docs/images/mobile.png" alt="ShiftRun mobile interface" width="85%">
</p>

*All screenshots use fictional schedules and sample data.*

---

## A week with ShiftRun

Consider a student working four jobs while taking three classes.

| | Weekly breakdown |
|---|---:|
| Jobs | 4 |
| Classes | 3 |
| Scheduled working hours | 32 |
| Gross earnings | $672.50 |
| Transportation expenses | $20.00 |
| Earnings after transportation | **$652.50** |

At first glance, the schedule looks manageable.

After checking the actual travel requirements, ShiftRun finds a few problems.

- **Monday:** There are only five minutes to spare between two commitments.
- **Thursday:** An internship ends at 3 PM, but the commute to a 3:45 PM class takes 50 minutes.
- **Additional shifts:** One available shift adds $92 to the week. Another overlaps a class.

This example is available directly in the application through the sample week.

---

## Features

| Feature | Description |
|---|---|
| Multi-job scheduling | Manage multiple employers, roles, locations, and hourly rates. |
| Conflict detection | Identify overlapping commitments and insufficient commuting time. |
| Transit routing | Find scheduled bus and train connections using CTA data. |
| Last ride home | Determine how late you can leave work and still catch a scheduled ride. |
| Shift optimization | Compare combinations of available shifts against your priorities. |
| Earnings tracking | Calculate daily, weekly, monthly, and per-job earnings. |
| What-if scenarios | Experiment with schedule changes before committing to them. |
| Pay stub comparison | Compare recorded working hours with expected pay. |
| Calendar integration | Import calendar files and connect external calendar providers. |
| Accessibility | Support keyboard navigation and scheduled step-free transit searches. |
| Transportation tracking | Account for walking, cycling, driving, and shared rides. |

---

## Getting started

You can run ShiftRun locally without creating an account or obtaining API keys.

### Prerequisites

- Python 3.12+
- Node.js 22+
- Git

### Clone the repository

```bash
git clone https://github.com/PerciErmiasWolday/ShiftReach.git
cd ShiftReach
```

### Start the backend

```bash
cd backend

python3.12 -m venv .venv

.venv/bin/pip install -c constraints.txt -e '.[dev]'

.venv/bin/python -m app.ingest synthetic

.venv/bin/uvicorn app.main:app --port 8000 --no-access-log
```

### Start the frontend

Open another terminal from the repository root.

```bash
cd frontend

npm ci

npm run dev
```

Open [localhost:5173](http://localhost:5173) and explore the sample week.

### Using real Chicago transit data

From the backend directory:

```bash
.venv/bin/python -m app.ingest cta
```

To refresh an existing schedule:

```bash
.venv/bin/python -m app.ingest refresh
```

The importer validates each new schedule before replacing the previous one.

### Docker

Alternatively, run the application from the repository root.

```bash
docker compose up --build
```

Open [localhost:8080](http://localhost:8080).

Docker automatically downloads the CTA schedule on startup and checks for updates daily.

---

## Under the hood

One of the things I wanted to explore with this project was how scheduling, transportation, and financial calculations interact.

A change to a single shift can affect someone's commute, earnings, availability, and ability to accept another shift.

That relationship influenced how I designed the application.

### Architecture

```mermaid
flowchart TD
    A[React and TypeScript] --> B[FastAPI]
    A --> C[Browser Storage]

    B --> D[Scheduling Engine]
    B --> E[Earnings Engine]
    B --> F[Shift Optimizer]

    D --> G[Transit Routing Engine]
    F --> D
    F --> E

    G --> H[(SQLite)]

    I[CTA GTFS Data] --> J[Import and Validation]
    J --> H
```

### Technology stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS, Vite |
| Backend | Python, FastAPI, Pydantic |
| Database | SQLite |
| Transit data | GTFS, Chicago Transit Authority |
| State and requests | TanStack Query |
| Testing | Pytest, Hypothesis, Vitest |
| Infrastructure | Docker, GitHub Actions |

### Engineering decisions

#### Transit routing

I used the RAPTOR algorithm to search public transportation schedules.

Public transit introduces constraints that a simple shortest-path calculation doesn't capture easily. A route depends on departure times, transfer opportunities, service calendars, and how many connections someone is willing to make.

RAPTOR organizes the search into rounds based on the number of rides taken.

#### Shift optimization

Choosing the highest-paying shift first can prevent someone from accepting two other shifts that would earn them more.

The optimizer uses dynamic programming to compare compatible combinations of shifts while accounting for existing commitments and transportation constraints.

For smaller schedules, its results are tested against exhaustive combinations to check correctness.

#### Financial calculations

Earnings are calculated using Python's `Decimal` and whole minutes.

This keeps calculations consistent when combining multiple jobs, different hourly rates, unpaid breaks, and pay periods.

#### Transit data ingestion

The CTA schedule contains millions of individual stop times.

Instead of updating the active database directly, ShiftRun builds and validates a replacement database before switching over.

If an import fails, the previous schedule remains available.

#### Data ownership

I wanted someone to be able to use ShiftRun without creating another account or handing over their entire work history.

The default configuration stores the user's plan in their browser. The backend processes scheduling requests without permanently storing the plan.

The tradeoff is that users need to manage their own backups.

[Read the architecture documentation](docs/architecture.md) ·
[Explore the algorithms](docs/algorithms.md)

---

## Testing and performance

The most important part of this project is whether someone can trust the answers it gives them.

A schedule that incorrectly tells someone they can make it to work is worse than having no recommendation at all.

The test suite covers scheduling, financial calculations, transit routing, calendar imports, and optimization.

| Test suite | Passing tests |
|---|---:|
| Backend | 285 |
| Frontend | 77 |
| Online demo | 14 |
| **Total** | **376** |

Additional verification includes:

- Comparing optimization results against brute-force calculations.
- Checking transit results against published CTA timetables.
- Testing overnight shifts and daylight saving transitions.
- Testing calendar updates, cancellations, and duplicate prevention.
- Checking keyboard navigation and responsive layouts.

### Performance

Measured using the full CTA schedule on an Apple M1 laptop with 8 GB of memory.

| Operation | Execution time |
|---|---:|
| Typical transit search | 140 ms |
| Weekly schedule evaluation | 980 ms |
| Optimization across 21 shift offers | 730 ms |

[Full verification and benchmark methodology](docs/verification.md)

### Running tests

**Backend**

```bash
cd backend

.venv/bin/pytest
.venv/bin/mypy
.venv/bin/ruff check .
```

**Frontend**

```bash
cd frontend

npm test
npm run lint
npm run build
```

---

## Calendar integrations

ShiftRun supports importing schedules from external calendars.

| Integration | Current status |
|---|---|
| ICS file import | Available |
| Google Calendar | Implemented, real-account testing pending |
| Microsoft Outlook | Implemented, real-account testing pending |
| WhenToWork | Through Google Calendar export, verification pending |
| Background synchronization | Optional, disabled by default |

Calendar integrations use read-only permissions.

[Google Calendar setup](docs/google-calendar.md) ·
[Calendar synchronization](docs/calendar-sync.md)

---

## What I learned

Building ShiftRun gave me an opportunity to work on several problems outside traditional web development.

- Designing algorithms around real-world scheduling constraints.
- Working with large public transportation datasets.
- Understanding time zones and daylight saving transitions.
- Comparing optimization algorithms against exhaustive search.
- Handling financial calculations without floating-point inaccuracies.
- Designing systems that can recover from failed data imports.
- Thinking about accessibility and privacy early in product development.

The biggest lesson for me was how quickly a seemingly simple question like "Can I take this shift?" becomes a complex engineering problem once you account for everything that happens before and after it.

---

## Current limitations

ShiftRun is currently a locally runnable beta candidate.

- Transit routing uses published schedules rather than live arrivals.
- Public transportation coverage is currently limited to the CTA.
- Earnings exclude taxes, overtime premiums, tips, and deductions.
- Walking, cycling, and driving times rely on estimates or user input.
- Real-account calendar synchronization still requires validation.
- Plans are stored in a single browser unless manually backed up.
- Real-device and screen reader testing remain outstanding.

Check live transit conditions before relying on a last-ride recommendation.

## Roadmap

- [x] Multi-job scheduling
- [x] Schedule conflict detection
- [x] CTA transit routing
- [x] Last ride home calculations
- [x] Earnings and transportation expense calculations
- [x] Shift optimization
- [x] Calendar import functionality
- [x] Docker support
- [ ] Complete real-account calendar testing
- [ ] Public deployment and user testing
- [ ] Live CTA arrivals and service alerts
- [ ] Overtime calculations
- [ ] Metra and Pace integration
- [ ] Automatic walking, cycling, and driving estimates

---

## Documentation

| Resource | Description |
|---|---|
| [Architecture](docs/architecture.md) | System design and component interactions |
| [Algorithms](docs/algorithms.md) | Implementation details and complexity analysis |
| [Verification](docs/verification.md) | Testing methodology and performance results |
| [Deployment](docs/deployment.md) | Deployment and infrastructure |
| [Online demo](docs/demo.md) | How the backend runs in the browser, and free hosting |
| [Calendar synchronization](docs/calendar-sync.md) | External calendar integration |
| [Privacy and accessibility](docs/privacy-and-accessibility.md) | Data handling and accessibility |
| [Engineering study guide](docs/study-guide.md) | Core engineering concepts and exercises |
| [Changelog](CHANGELOG.md) | Release history |

## Contributing

If you work multiple jobs, rely on public transportation, or have experienced a scheduling problem that ShiftRun doesn't account for, I would genuinely like to hear about it.

Bug reports, suggestions, and contributions are welcome.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Data and licensing

Transit data provided by the Chicago Transit Authority under its [Developer License Agreement](https://www.transitchicago.com/developers/terms/).

ShiftRun is independently developed and is not affiliated with or endorsed by the CTA.

See [Third-party notices](THIRD_PARTY_NOTICES.md).

No license has been selected for ShiftRun's source code yet. All rights reserved.

---

## 100 Days of Intentional Engineering

**Day 1 of 100**

I started this challenge to become a better software engineer, understand problems outside my own field, and build things that people actually have a reason to use.

ShiftRun started with a problem I could relate to personally.

I'm interested in seeing how it holds up when other people use it.

**Built by [Perci Wolday](https://github.com/PerciErmiasWolday) · Chicago, IL**
