# Privacy and accessibility review

Reviewed December 25, 2026, by reading the code and testing the built container in Chrome.

## Privacy

| Data | Where it goes | Kept? |
|---|---|---|
| Shifts, classes, wages, places, pay stubs | Browser storage. Sent to ShiftRun's server with each question | On the device only. The server answers and forgets |
| Calendar files | Read by the server for the preview | No |
| Google Calendar events | From Google to the browser, then as a calendar file above | Only what the user imports |
| Google sign-in token | The page's memory | Gone when the tab closes |
| Trip and ride-home questions | Sent in the request body, never in an address | In that tab's history only |
| Stop searches | In the address of the request, such as `?q=belmont` | No. The access log is off, but a host's own log could hold them |
| A visitor's network address | The server's memory, to limit requests | Forgotten about a minute after the last request |
| When a copy was last downloaded, and what was dismissed | The device | Until "Delete everything" |
| Test notes: times and counts, no names, places or pay | The device, only if switched on under Help | Until switched off |
| Reports | Written on the Help page, sent by the person's own email or form | Wherever they send them |

- No accounts, cookies, analytics or adverts. Fonts come from ShiftRun itself.
- No third party is contacted unless Google Calendar is set up and the import page is used.
- The access log is off. Error replies never contain what was typed, and API replies are marked `no-store`.
- Location access is switched off by a header, so the page cannot even ask.
- Delete everything, and download a copy, are both in Settings. Restoring asks first and can be undone.
- A backup holds only what the person entered. A Google sign-in is never in it; the calendar's identifier is, and for a
  main calendar that is a Google address.

**What remains**

- Anyone who can use the browser profile can read the schedule. It is not encrypted on the device.
  Settings says so.
- A backup file is plain text and includes wages.
- An unexpected crash writes a technical trace to the server log. It holds code locations and the error's
  own message, which in principle could quote a value.
- A host or proxy may keep its own access logs, with IP addresses. Choose and configure it accordingly.

## Accessibility

| Check | Result |
|---|---|
| Automated scan (axe) of the planner, earnings, optimizer, import, trip and settings pages | No violations |
| Keyboard: Tab through 12 pages | Every stop has a name and a visible focus ring |
| Zoom: 320 px wide, the same as 400% on a laptop | No sideways page scrolling. Wide tables scroll in their own box |
| Target size | At least 24 px, except links inside sentences |
| Colour | Clashes and statuses are always written in words too |
| Motion | None when the system asks for less |

Closing a form now returns the keyboard to the button that opened it, in Chrome and Firefox.

Fixed during the review: date fields lost their focus ring on the calendar button, and the footer link was
too small.

**What remains**

- No one has used it with a screen reader yet. Automated scans find only some problems. VoiceOver on
  the schedule grid is the first thing to try.
- Firefox and WebKit, the engine in Safari, were tested by script. Safari on a real iPhone was not.
- Step-free trips follow CTA's markings, not live elevator status, and walks between stops are not
  checked for kerbs or slopes.
