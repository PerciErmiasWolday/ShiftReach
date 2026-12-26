# Contributing

ShiftRun has no licence yet (see the [README](README.md#data-and-licensing)). Until it does, please open an issue before writing
code, so that nobody works on something that cannot be accepted. Bug reports are welcome at any time.

## Report a problem

Use the issue forms. Wrong trips and wrong pay matter most. **Leave out real names, addresses, wages and calendar files**: issues are
public. Made-up numbers that show the same problem are just as good. Security problems go [here](SECURITY.md) instead.

## Set up

Follow the [getting started steps](README.md#getting-started). The made-up network is enough for every test.

## Before a pull request

```bash
cd backend  && .venv/bin/pytest && .venv/bin/mypy && .venv/bin/ruff check . && .venv/bin/ruff format --check .
cd frontend && npm test && npm run lint && npx prettier --check src && npm run build
```

After changing the `Dockerfile`: `docker build --target app -t shiftrun . && sh scripts/check-container.sh`.
After changing a runtime dependency of the pages: `node scripts/licenses.mjs`.

## Rules that keep it trustworthy

1. **Never invent an answer.** When something is not known, say so. No sample data in place of real data.
2. **One place for each rule.** Pay, travel and conflicts are worked out in `backend/app/planner`. The browser only shows them.
3. **A bug fix comes with a test that failed before it.** Expected times are read by hand from the timetable in `backend/app/synthetic.py`,
   never copied from the program's own output.
4. **Money is `Decimal`, times are integers or have a time zone.**
5. **Nothing personal in logs, errors, web addresses or test data.** No CTA data or credentials in the repository.
6. **Words are part of the design.** Short sentences a tired person can follow at a bus stop. A warning says what to do next.

[docs/architecture.md](docs/architecture.md) shows where things belong. A change to an algorithm also changes [docs/algorithms.md](docs/algorithms.md).
