// Changes of state, to be told to the server: kept until they have been, so that none is lost.
const PENDING_EVENTS = "goal-events-pending";
async function sendEvents(events = []) {
  let queue = [];
  try { queue = [...JSON.parse(localStorage.getItem(PENDING_EVENTS) || "[]"), ...events]; } catch {}
  try { localStorage.setItem(PENDING_EVENTS, JSON.stringify(queue)); } catch {}
  if (!queue.length) return;
  try {
    const reply = await fetch("/api/goal-events", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ events: queue.slice(0, 100) }) });
    if (reply.ok) { try { localStorage.setItem(PENDING_EVENTS, JSON.stringify(queue.slice(100))); } catch {} if (queue.length > 100) sendEvents(); }
  } catch {}
}
