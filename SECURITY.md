# Security

## Report a problem

Please do not open a public issue. On GitHub, open the **Security** tab and choose **Report a vulnerability**. Only the maintainer sees it.
Include the steps, and leave out real schedules, wages and tokens. This is a one-person project, so there is no promised response time.

Only the latest version is maintained.

## What is protected, and how

| Risk | Handling |
|---|---|
| Wages and schedules leaking from a server | They are not stored there. The plan lives in the browser |
| Other websites reading answers | Pages and API share one address. No cross-origin access is given |
| Injected scripts | React escapes text; a strict content policy allows only own files, Google and Microsoft |
| Calendar sign-ins | Read-only permissions. In the browser: memory only. On the optional server service: encrypted (Fernet), with key rotation |
| Hostile calendar files and schedules | Size limits before reading, unpacked size limits, a cap on repeats and events, validation before use |
| Overload | Limits on requests per visitor, questions at once, seconds, request size and answer size |
| Leaks through logs | No access log. Errors do not repeat input |
| Dependencies | Exact versions. Continuous integration runs `npm audit` |
| Container | Not root, read-only disk, no extra privileges |

## Known gaps

- The plan and backup files are **not encrypted** on the device. Anyone who can use that browser profile can read them.
- An unexpected crash writes a trace to the server log, which could in principle quote a value.
- Whoever runs a server with the calendar service has the key, and could read those calendars.
- Plain `http` exposes everything sent. The page warns about it. Use HTTPS beyond your own computer.
- Nobody outside the project has reviewed its security.
