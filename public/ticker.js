// Browsers slow down timers in background tabs, but not in workers.
// This keeps the end-of-session sound on time while you work elsewhere.
setInterval(() => postMessage(0), 1000);
