// School Schedule: which rotation day it is, which period you're in, and how many minutes are left.
//
// config = {
//   cycle: 1-10,                          days in the rotation (1 = same every day)
//   anchor: { date: 'YYYY-MM-DD', day: n } rotation day number on a known school day
//   dayNames: ['A', 'B'] (optional)       labels instead of "Day 1", "Day 2"
//   skipWeekends: true,
//   noSchool: ['YYYY-MM-DD', ...],
//   bells: { regular: [{ name, start: 'HH:MM', end: 'HH:MM' }], short: [...] },
//   shortDays: ['YYYY-MM-DD', ...],
//   classes: { '1': { 'Period 1': 'Biology', ... }, '2': {...} }   // per rotation day; '*' applies to every day
// }

const DAY = 864e5;

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const atMidnight = (s) => new Date(`${s}T00:00`);
const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const fmt12 = (hhmm) => {
  const t = toMin(hhmm);
  if (t == null) return hhmm;
  const h = Math.floor(t / 60);
  const m = t % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h < 12 ? ' AM' : ' PM'}`;
};

function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('No schedule given.');
  const dates = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map(String).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)))].sort();
  const blocks = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .map((b) => ({ name: String(b?.name || '').trim().slice(0, 40), start: String(b?.start || '').trim(), end: String(b?.end || '').trim() }))
      .filter((b) => b.name && toMin(b.start) != null && toMin(b.end) != null && toMin(b.end) > toMin(b.start))
      .sort((a, b) => toMin(a.start) - toMin(b.start));
  const cycle = Math.max(1, Math.min(10, Math.round(Number(raw.cycle) || 1)));
  const anchorDay = Math.max(1, Math.min(cycle, Math.round(Number(raw.anchor?.day) || 1)));
  const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.anchor?.date) ? raw.anchor.date : ymd(new Date());
  const classes = {};
  for (const [k, v] of Object.entries(raw.classes || {})) {
    if (!(k === '*' || (Number(k) >= 1 && Number(k) <= cycle)) || !v || typeof v !== 'object') continue;
    classes[k] = {};
    for (const [slot, name] of Object.entries(v)) if (String(name || '').trim()) classes[k][String(slot).slice(0, 40)] = String(name).trim().slice(0, 60);
  }
  const cfg = {
    cycle,
    anchor: { date: anchorDate, day: anchorDay },
    dayNames: (Array.isArray(raw.dayNames) ? raw.dayNames : []).map((s) => String(s).trim().slice(0, 12)).filter(Boolean).slice(0, cycle),
    skipWeekends: raw.skipWeekends !== false,
    noSchool: dates(raw.noSchool),
    bells: { regular: blocks(raw.bells?.regular), short: blocks(raw.bells?.short) },
    shortDays: dates(raw.shortDays),
    classes,
  };
  if (!cfg.bells.regular.length) throw new Error('Add at least one period with a start and end time.');
  if (cfg.dayNames.length && cfg.dayNames.length !== cycle) cfg.dayNames = [];
  return cfg;
}

function isSchoolDay(cfg, d) {
  const dow = d.getDay();
  if (cfg.skipWeekends && (dow === 0 || dow === 6)) return false;
  return !cfg.noSchool.includes(ymd(d));
}

// Rotation day number for a date (1..cycle), counting only school days from the anchor.
function rotationDay(cfg, d) {
  if (cfg.cycle === 1) return 1;
  const a = atMidnight(cfg.anchor.date);
  const t = atMidnight(ymd(d));
  const step = (x, n) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + n); // DST-safe
  let steps = 0;
  let guard = 0;
  if (t > a) {
    for (let x = step(a, 1); x <= t && guard++ < 800; x = step(x, 1)) if (isSchoolDay(cfg, x)) steps++;
  } else if (t < a) {
    for (let x = t; x < a && guard++ < 800; x = step(x, 1)) if (isSchoolDay(cfg, x)) steps--;
  }
  return ((((cfg.anchor.day - 1 + steps) % cfg.cycle) + cfg.cycle) % cfg.cycle) + 1;
}

function dayLabel(cfg, n) {
  if (cfg.cycle === 1) return '';
  return cfg.dayNames[n - 1] ? `${cfg.dayNames[n - 1]} day` : `Day ${n}`;
}

function dayPlan(cfg, d = new Date()) {
  if (!cfg) return null;
  const date = ymd(d);
  if (!isSchoolDay(cfg, d)) return { date, school: false, label: 'No school', blocks: [] };
  const n = rotationDay(cfg, d);
  const short = cfg.shortDays.includes(date) && cfg.bells.short.length;
  const bells = short ? cfg.bells.short : cfg.bells.regular;
  const names = { ...(cfg.classes['*'] || {}), ...(cfg.classes[String(n)] || {}) };
  return {
    date,
    school: true,
    day: n,
    label: [dayLabel(cfg, n), short ? 'Short day' : ''].filter(Boolean).join(', '),
    blocks: bells.map((b) => ({ ...b, cls: names[b.name] || '', startLabel: fmt12(b.start), endLabel: fmt12(b.end) })),
  };
}

// Short chip text like "P3 · 12m" (shown in the toolbar).
function shortName(b) {
  const m = /period\s*(\w+)/i.exec(b.name);
  if (m) return `P${m[1]}`;
  return b.name.length > 10 ? b.name.slice(0, 10) : b.name;
}

function status(cfg, now = new Date()) {
  const plan = dayPlan(cfg, now);
  if (!plan) return { state: 'unset' };
  if (!plan.school) return { state: 'none', plan };
  const mins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const blocks = plan.blocks;
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  const left = (end) => Math.max(0, Math.ceil(toMin(end) - mins));
  if (mins < toMin(first.start)) {
    const until = Math.ceil(toMin(first.start) - mins);
    return { state: 'before', plan, next: first, minutes: until, chip: until <= 90 ? `School in ${until}m` : '' };
  }
  if (mins >= toMin(last.end)) return { state: 'after', plan, chip: '' };
  const i = blocks.findIndex((b) => mins >= toMin(b.start) && mins < toMin(b.end));
  if (i >= 0) {
    const cur = blocks[i];
    const m = left(cur.end);
    return { state: 'in', plan, current: cur, next: blocks[i + 1] || null, minutes: m, chip: `${shortName(cur)} · ${m}m` };
  }
  const next = blocks.find((b) => toMin(b.start) > mins);
  const m = Math.ceil(toMin(next.start) - mins);
  return { state: 'between', plan, next, minutes: m, chip: `${shortName(next)} in ${m}m` };
}

function setupPrompt(text, today) {
  const system = `You turn a student's description of their school schedule into JSON for a schedule app.
Reply with only a JSON object in this exact shape:
{
  "cycle": number of days in the rotation (1 if every day is the same),
  "anchor": { "date": "YYYY-MM-DD", "day": the rotation day number on that date },
  "dayNames": [] or labels like ["A","B"] if they name days with letters,
  "skipWeekends": true,
  "noSchool": ["YYYY-MM-DD", ...] every no-school date they mention (expand ranges into each weekday),
  "bells": {
    "regular": [ { "name": "Period 1", "start": "HH:MM", "end": "HH:MM" }, { "name": "Lunch", ... } ],
    "short": [ same shape, only if they describe a short-day or early-release schedule ]
  },
  "shortDays": ["YYYY-MM-DD", ...],
  "classes": { "1": { "Period 1": "Biology", ... }, "2": { ... } }   (use "*" as the key if classes are the same every day)
}
Use 24-hour times. Block names must match exactly between bells and classes. If they don't say which rotation day today is, use day 1 for today (${today}).
Today is ${today}.`;
  return { system, messages: [{ role: 'user', content: text }] };
}

module.exports = { normalize, dayPlan, status, setupPrompt, rotationDay, ymd, toMin, fmt12 };
