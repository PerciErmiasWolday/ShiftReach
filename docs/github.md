# Publishing the code to a private GitHub repository

**Nothing has been pushed.** One thing has to change first.

## What is there now

Checked on December 25, 2026:

| | |
|---|---|
| Repository | `PerciErmiasWolday/ShiftReach`, already set as `origin` |
| **Visibility** | **Public**. Anyone could read whatever is pushed |
| Contents | Empty: no branches, no tags |
| Signed in | The `gh` tool, as `PerciErmiasWolday`, allowed to push and to add workflows |

## Steps

1. **Make it private.** On GitHub: Settings, General, Danger Zone, Change visibility. Or:

   ```bash
   gh repo edit PerciErmiasWolday/ShiftReach --visibility private --accept-visibility-change-consequences
   ```

2. **Push.** This checks the visibility and stops unless it is private:

   ```bash
   sh scripts/push-private.sh
   ```

   It sends the branches `main` and `feature/multi-job-planning`, and every tag. It never forces.
3. **Start the checks.** They run on pull requests and on `main`. Open one from the feature branch:

   ```bash
   gh pr create --base main --head feature/multi-job-planning --title "ShiftRun 0.4 beta" --body "See CHANGELOG.md"
   ```

   Three jobs should pass: backend, frontend and container.
4. **Settings worth choosing.** In Settings, Branches, protect `main` and require the three checks (private
   repositories may need a paid plan for this). In Settings, Actions, General, keep the workflow permission read-only.

No secrets are needed in GitHub. The workflow uses none.

## What was checked in the code

| Check | Result |
|---|---|
| Passwords, keys and tokens, in every commit | None |
| Real pay, shifts, calendars or places | None. The sample week is made up |
| Schedule databases, downloads, `node_modules`, `.venv`, `.env` files | Ignored, never committed |
| Largest file | `package-lock.json`, 0.2 MB |
| Exact versions | `frontend/package-lock.json`, `backend/constraints.txt` |
| Tags | `v0.1.0` is kept |

Every commit carries your name and the email address set in git. In a private repository only people you invite see
it. **If you ever make the repository public, that address becomes public too.** GitHub can give you a
[no-reply address](https://docs.github.com/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-email-preferences/setting-your-commit-email-address)
for future commits.

There is no licence file, so others have no right to reuse the code. That is right for a private project.
