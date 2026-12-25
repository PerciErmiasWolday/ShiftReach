// Microsoft's sign-in window ends here. Hand its answer to the ShiftRun page that opened it, which
// checks that it asked for it. A channel is used because the sign-in page can cut window.opener.
const answer = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
if (answer) new BroadcastChannel('shiftrun-sign-in').postMessage(answer)
setTimeout(() => window.close(), 100)
