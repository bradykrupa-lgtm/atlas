// To-do reminders: a Mac notification when something is due.
// Atlas keeps running in the Dock when you close its windows, so reminders still fire.

function dueTime(due) {
  if (!due) return null;
  // Date-only to-dos remind at 9 AM that day.
  const t = /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T09:00`) : new Date(due);
  return Number.isNaN(t.getTime()) ? null : t.getTime();
}

function startReminders({ store, notify }) {
  const check = () => {
    const now = Date.now();
    let changed = false;
    for (const t of store.data.todos) {
      if (t.done || t.notified) continue;
      const at = dueTime(t.due);
      if (at == null || at > now) continue;
      t.notified = true;
      changed = true;
      // Don't fire a pile of stale reminders after the Mac was off for days.
      if (now - at < 24 * 3600 * 1000) notify(t);
    }
    if (changed) store.save();
  };
  check();
  return setInterval(check, 30_000);
}

module.exports = { startReminders, dueTime };
