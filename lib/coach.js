// What Atlas knows and how it thinks: builds the context the AI sees,
// the instructions for each job, and cleans up what comes back.

const { newId } = require('./store');

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;

const TONES = {
  direct: 'Be direct and honest, like a good coach who respects them. No sugarcoating and no filler, but never mean.',
  encouraging: 'Be warm and encouraging, and still honest about what needs work. Point out progress when it is real.',
  tough: 'Be blunt and demanding, like a tough coach who expects a lot. Hold a high standard. Never insult them.',
};

const STAGES = ['Applied', 'Interview', 'Offer', 'Hired', 'Passed'];

function localDate(d = new Date()) {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 10);
}

function localStamp(d = new Date()) {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}

function clip(s, n) {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function clamp(n, lo, hi, fallback) {
  n = Math.round(Number(n));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

// ---------- weeks & progress ----------

function currentWeek(plan, now = Date.now()) {
  if (!plan || !plan.weeks?.length) return 0;
  const n = Math.floor((now - new Date(plan.startedAt).getTime()) / WEEK) + 1;
  return Math.max(1, Math.min(n, plan.weeks.length));
}

function goalProgress(goal) {
  const tasks = (goal.plan?.weeks || []).flatMap((w) => w.tasks);
  const done = tasks.filter((t) => t.done).length;
  const w = currentWeek(goal.plan);
  const skipped = (goal.plan?.weeks || []).slice(0, Math.max(0, w - 1)).flatMap((x) => x.tasks).filter((t) => !t.done).length;
  return { done, total: tasks.length, skipped, pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0 };
}

// ---------- calendar ----------

function fmtWhen(ev) {
  if (ev.allDay) return `${ev.start} (all day)`;
  const s = new Date(ev.start);
  const e = new Date(ev.end);
  const day = s.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const t = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day} ${t(s)}-${t(e)}`;
}

function calendarLines(cal, { withIds = false, compact = false } = {}) {
  if (!cal) return [];
  if (!cal.connected) return ['', 'Google Calendar: not connected.'];
  const now = Date.now();
  const lines = [];
  const upcoming = cal.events.filter((e) => new Date(e.end || e.start).getTime() >= now).slice(0, compact ? 8 : 40);
  lines.push('', 'Their Google Calendar, next 7 days:');
  if (!upcoming.length) lines.push('- nothing scheduled');
  for (const e of upcoming) lines.push(`- ${fmtWhen(e)}: ${clip(e.title, 80)}${e.location ? ` @ ${clip(e.location, 40)}` : ''}${withIds ? ` [id ${e.id}]` : ''}`);

  const past = compact ? [] : cal.events.filter((e) => new Date(e.end || e.start).getTime() < now && !e.allDay);
  if (past.length) {
    const hours = past.reduce((h, e) => h + Math.max(0, (new Date(e.end) - new Date(e.start)) / 3.6e6), 0);
    const counts = {};
    for (const e of past) counts[e.title] = (counts[e.title] || 0) + 1;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12);
    lines.push(`Last 14 days: ${past.length} timed events, about ${Math.round(hours)} hours scheduled. Most common: ${top.map(([t, n]) => `${clip(t, 40)} x${n}`).join(', ')}`);
  }
  return lines;
}

// ---------- context ----------

function schoolLines(school) {
  if (!school?.today) return [];
  const lines = [''];
  const day = (p) => p.blocks.map((b) => `${b.name}${b.cls ? ` (${b.cls})` : ''} ${b.startLabel}-${b.endLabel}`).join('; ');
  if (school.today.school) lines.push(`School today${school.today.label ? ` (${school.today.label})` : ''}: ${day(school.today)}`);
  else lines.push('No school today.');
  const n = school.now;
  if (n?.state === 'in') lines.push(`Right now they are in ${n.current.name}${n.current.cls ? ` (${n.current.cls})` : ''}, ${n.minutes} minutes left.`);
  if (school.tomorrow) lines.push(school.tomorrow.school ? `Tomorrow${school.tomorrow.label ? ` (${school.tomorrow.label})` : ''}: ${day(school.tomorrow)}` : 'No school tomorrow.');
  return lines;
}

// compact = Apple Intelligence's small window: keep only the most useful bits.
function buildContext(data, { calendar, pfy, school, maxLogs = 60, logDays = 45, withIds = false, compact = false } = {}) {
  if (compact) maxLogs = Math.min(maxLogs, 10);
  const cap = (full, small) => (compact ? small : full);
  const s = data.settings;
  const now = new Date();
  const lines = [];
  lines.push(`Right now it is ${now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (local time ${localStamp(now)}).`);
  if (s.userName) lines.push(`Their name: ${s.userName}`);
  if (s.about) lines.push(`About them, in their words: ${clip(s.about, 1500)}`);

  if (data.memory.length) {
    lines.push('', 'Things they asked you to remember:');
    for (const m of data.memory.slice(0, cap(80, 12))) lines.push(`- (${m.kind}) ${clip(m.text, cap(240, 120))}`);
  }

  const rated = data.areas.filter((a) => a.rating != null);
  if (rated.length) {
    lines.push('', 'Self-ratings (1 = very weak, 10 = very strong):');
    for (const a of rated) lines.push(`- ${a.name}: ${a.rating}/10${a.notes ? ` (${clip(a.notes, 300)})` : ''}`);
  }
  const unrated = data.areas.filter((a) => a.rating == null);
  if (unrated.length) lines.push(`Areas not rated yet: ${unrated.map((a) => a.name).join(', ')}`);

  const since = localDate(new Date(Date.now() - logDays * DAY));
  const logs = data.logs.filter((l) => l.date >= since).slice(0, maxLogs);
  if (logs.length) {
    lines.push('', 'Their log, newest first (win = went well, struggle = went badly):');
    for (const l of logs) lines.push(`- ${l.date} [${l.area || 'General'}] ${l.kind}: ${clip(l.text, 300)}`);
  }

  const said = data.chat.filter((m) => m.role === 'user').slice(-cap(25, 5));
  if (said.length) {
    lines.push('', 'Things they said to you in chat recently (oldest first):');
    for (const m of said) lines.push(`- ${m.at.slice(0, 10)}: ${clip(m.content, 200)}`);
  }

  const open = data.todos.filter((t) => !t.done);
  const doneRecently = data.todos.filter((t) => t.done && t.doneAt && Date.now() - new Date(t.doneAt) < 14 * DAY).length;
  const overdue = open.filter((t) => t.due && new Date(t.due) < now);
  lines.push('', `To-dos: ${open.length} open, ${overdue.length} overdue, ${doneRecently} finished in the last 14 days.`);
  for (const t of open.slice(0, cap(40, 10))) {
    lines.push(`- ${clip(t.text, 140)}${t.tag === 'hw' ? ` [homework${t.cls ? `, ${t.cls}` : ''}]` : t.tag ? ` [${t.tag}]` : ''}${t.due ? ` (due ${t.due})` : ''}${withIds ? ` [id ${t.id}]` : ''}`);
  }

  const active = data.goals.filter((g) => g.status === 'active');
  if (active.length) {
    lines.push('', 'Goals they are working on (plan check-offs show follow-through):');
    for (const g of active) {
      const p = goalProgress(g);
      let line = `- "${g.title}" (${g.area || 'General'}), started ${g.createdAt.slice(0, 10)}`;
      if (p.total) {
        const w = currentWeek(g.plan);
        const left = g.plan.weeks[w - 1].tasks.filter((t) => !t.done).map((t) => clip(t.text, 100));
        line += `. ${p.done}/${p.total} tasks done, ${p.skipped} skipped from earlier weeks, now in week ${w} of ${g.plan.weeks.length}`;
        if (left.length) line += `. Still open this week: ${left.join('; ')}`;
      } else line += '. No plan yet.';
      lines.push(line);
    }
  }
  const finished = data.goals.filter((g) => g.status === 'done');
  if (finished.length) lines.push(`Goals they finished: ${finished.map((g) => `"${g.title}"`).join(', ')}`);

  const last = data.analyses[0];
  if (last) lines.push('', `Weak spots from the last scouting report (${last.createdAt.slice(0, 10)}): ${last.weakSpots.map((w) => w.title).join('; ')}`);

  lines.push(...schoolLines(school));
  lines.push(...calendarLines(calendar, { withIds, compact }));
  if (pfy && !compact) lines.push(...pfyLines(data, pfy));
  else if (pfy?.checkedAt) lines.push('', `programsforyou.com is ${pfy.up ? 'up' : 'DOWN'}. Hiring pipeline: ${(data.pfy?.applicants || []).map((a) => `${a.name} (${a.stage})`).slice(0, 8).join(', ') || 'empty'}.`);
  return lines.join('\n');
}

// ---------- Programs For You ----------

function pfyLines(data, site) {
  const lines = ['', 'Programs For You (programsforyou.com) is a venture they run with Arjun Bhanderi.'];
  if (site?.checkedAt) {
    lines.push(`Website last checked ${site.checkedAt.slice(0, 16).replace('T', ' ')}: ${site.up ? 'online' : `DOWN (${site.error || 'no response'})`}.`);
    for (const p of (site.pages || []).slice(0, 8)) lines.push(`- ${p.path}: ${clip(p.title, 80)}. ${clip(p.text, 400)}`);
    if (site.changes?.length) lines.push(`Recent site changes: ${site.changes.slice(0, 6).map((c) => `${c.path} (${c.kind}, ${c.at.slice(0, 10)})`).join(', ')}`);
  }
  const apps = data.pfy?.applicants || [];
  if (apps.length) {
    lines.push('Their intern/employee hiring pipeline:');
    for (const a of apps.slice(0, 40)) {
      lines.push(`- ${a.name}${a.role ? `, ${a.role}` : ''}: ${a.stage}${a.next ? `. Next: ${clip(a.next, 100)}` : ''}${a.notes ? `. Notes: ${clip(a.notes, 120)}` : ''}`);
    }
  }
  return lines;
}

function persona(data) {
  const s = data.settings;
  return [
    `You are ${s.coachName || 'Atlas'}, the personal assistant and coach built into ${s.userName ? `${s.userName}'s` : 'their'} web browser.`,
    'You help them run their day, remember what matters, keep Programs For You moving, and get better at the things holding them back.',
    TONES[s.tone] || TONES.direct,
    'Base what you say about them on what they told you. Never invent facts about them, their calendar, or their business.',
    'You are a coach, not a doctor or therapist. If anything points to a serious health, mental-health or safety issue, say plainly that it is worth talking to a trusted adult or a professional, and do not try to diagnose it.',
  ].join('\n');
}

// ---------- scouting report ----------

function analysisPrompt(data, extra) {
  const system = `${persona(data)}

Write a scouting report on this person: what is going well, where they are weakest, and which goals would help most.
Use every signal you have: self-ratings, their log, what they said in chat, how they spend time on their calendar, and which plan tasks and to-dos they finish or skip.
Reply with only a JSON object in this exact shape:
{
  "summary": "2-3 sentences, the honest big picture, spoken to them as 'you'",
  "strengths": ["short strength", "..."],
  "weakSpots": [
    {
      "area": "one of their areas, or General",
      "title": "the weak spot in under 8 words",
      "evidence": "what shows this: cite ratings, log dates, chat, calendar or skipped tasks",
      "impact": "what it costs them, one sentence",
      "severity": 1-5
    }
  ],
  "goals": [
    {
      "title": "a specific goal in under 10 words",
      "area": "the area it belongs to",
      "weakSpot": "title of the weak spot it fixes",
      "why": "one sentence on why this goal, why now",
      "metric": "how they will know it is working, measurable",
      "targetWeeks": 2-12,
      "firstStep": "something they can do today in under 15 minutes"
    }
  ]
}
Rules: 3-5 weak spots ranked from most to least important, 2-4 strengths, and one goal for each of the top 2-4 weak spots.${extra?.compact ? ' Keep every text field under 20 words.' : ''}
If an active goal already covers a weak spot, do not suggest a duplicate; mention its progress in the evidence instead.
If there is very little to go on, still give your best read and say in the summary that a week of log entries will sharpen the next report.`;
  const user = `Here is everything I know about them:\n\n${buildContext(data, extra)}\n\nWrite the scouting report as JSON.`;
  return { system, messages: [{ role: 'user', content: user }] };
}

function normalizeAnalysis(raw) {
  const arr = (x) => (Array.isArray(x) ? x : []);
  const weakSpots = arr(raw.weakSpots)
    .filter((w) => w && w.title)
    .slice(0, 6)
    .map((w) => ({
      id: newId(),
      area: clip(w.area || 'General', 60),
      title: clip(w.title, 90),
      evidence: clip(w.evidence, 600),
      impact: clip(w.impact, 300),
      severity: clamp(w.severity, 1, 5, 3),
    }))
    .sort((a, b) => b.severity - a.severity);
  if (!weakSpots.length) throw new Error('empty report');
  const goals = arr(raw.goals)
    .filter((g) => g && g.title)
    .slice(0, 5)
    .map((g) => ({
      id: newId(),
      title: clip(g.title, 100),
      area: clip(g.area || 'General', 60),
      weakSpot: clip(g.weakSpot, 90),
      why: clip(g.why, 300),
      metric: clip(g.metric, 200),
      targetWeeks: clamp(g.targetWeeks, 1, 12, 4),
      firstStep: clip(g.firstStep, 200),
    }));
  return {
    id: newId(),
    createdAt: new Date().toISOString(),
    summary: clip(raw.summary, 800),
    strengths: arr(raw.strengths).map((s) => clip(typeof s === 'string' ? s : s?.title || '', 160)).filter(Boolean).slice(0, 5),
    weakSpots,
    goals,
  };
}

// ---------- plans ----------

function planPrompt(data, goal, extra) {
  const weeks = clamp(goal.targetWeeks, 1, 12, 4);
  const system = `${persona(data)}

Build a week-by-week plan for one goal. Make tasks concrete and small: each one should take under an hour and be clearly done or not done.
Start easy in week 1 so they build momentum, then raise the bar. Fit it around their calendar and life.
Reply with only a JSON object in this exact shape:
{
  "overview": "2 sentences: the approach and what success looks like",
  "weeks": [ { "week": 1, "focus": "the theme of this week in under 8 words", "tasks": ["task", "task", "task"] } ]
}
Exactly ${weeks} weeks, 2-5 tasks per week.`;
  const user = `The goal: "${goal.title}"
Area: ${goal.area || 'General'}
${goal.why ? `Why: ${goal.why}\n` : ''}${goal.metric ? `How we'll measure it: ${goal.metric}\n` : ''}${goal.firstStep ? `Suggested first step: ${goal.firstStep}\n` : ''}
What I know about them:
${buildContext(data, { ...extra, maxLogs: 30 })}

Write the ${weeks}-week plan as JSON.`;
  return { system, messages: [{ role: 'user', content: user }] };
}

function normalizePlan(raw, weeksWanted) {
  const weeks = (Array.isArray(raw.weeks) ? raw.weeks : [])
    .slice(0, 12)
    .map((w, i) => ({
      week: i + 1,
      focus: clip(w?.focus || `Week ${i + 1}`, 80),
      tasks: (Array.isArray(w?.tasks) ? w.tasks : [])
        .map((t) => clip(typeof t === 'string' ? t : t?.text || t?.task || '', 200))
        .filter(Boolean)
        .slice(0, 6)
        .map((text) => ({ id: newId(), text, done: false })),
    }))
    .filter((w) => w.tasks.length);
  if (!weeks.length) throw new Error('empty plan');
  return { overview: clip(raw.overview, 500), startedAt: new Date().toISOString(), weeks, requestedWeeks: weeksWanted };
}

// ---------- chat with actions ----------

function actionGuide(calendarConnected) {
  const lines = [
    'You can do things for them. To act, end your reply with one line per action, exactly in this form:',
    'ACTION {"type":"todo","text":"Email Arjun the intern list","due":"2026-12-09T16:00","tag":"pfy"}',
    'Actions you can take:',
    '- todo: add a to-do. Optional "due" in local time, "YYYY-MM-DDTHH:MM" (they get a reminder then) or "YYYY-MM-DD". Optional "tag": "pfy" for Programs For You work or "hw" for homework, tests and school assignments (then add "class":"<class name>").',
    '- complete_todo: mark a to-do done: {"type":"complete_todo","id":"<to-do id>"}',
    '- remember: save a lasting fact about them, their people or projects: {"type":"remember","text":"...","kind":"me|people|projects|other"}',
    '- log: record a win or struggle they told you about: {"type":"log","kind":"win|struggle|note","area":"<one of their areas>","text":"..."}',
    `- applicant: add or update someone in the Programs For You hiring pipeline (matched by name): {"type":"applicant","name":"...","role":"...","stage":"${STAGES.join('|')}","next":"next step","email":"","notes":""}`,
  ];
  if (calendarConnected) {
    lines.push(
      '- event: add to their Google Calendar (they tap to confirm): {"type":"event","title":"...","start":"YYYY-MM-DDTHH:MM","end":"YYYY-MM-DDTHH:MM","location":""}',
      '- move_event: change an event using its id from the calendar list (they tap to confirm): {"type":"move_event","id":"...","title":"optional new title","start":"...","end":"..."}'
    );
  } else {
    lines.push('Google Calendar is not connected, so you cannot add events. If they ask, tell them to connect it in Atlas Settings, and offer a to-do instead.');
  }
  lines.push(
    'Only act when they ask or clearly want it ("remind me", "put it on my calendar", "remember that", "add her to the pipeline"). Use remember only for facts worth knowing weeks from now.',
    'Never show the ACTION syntax in the words of your reply. Say what you did in plain words, like "Added it to your to-dos for tomorrow at 4."'
  );
  return lines.join('\n');
}

function chatPrompt(data, message, { page, calendar, pfy, school, compact } = {}) {
  let system = `${persona(data)}

You are chatting in the side panel of their browser. Keep replies short and useful: usually under 150 words, plain sentences, a short list only when it helps.

${actionGuide(Boolean(calendar?.connected))}

What you know about them right now:
${buildContext(data, { calendar, pfy, school, compact, maxLogs: 30, withIds: true })}`;
  if (page?.text) {
    system += `\n\nThey have this page open in the browser. Use it when they say "this page", "this", "summarize", "reply to this", and so on.
Title: ${clip(page.title, 200)}
URL: ${page.url}
Page text (may be cut off):
${String(page.text).slice(0, compact ? 5000 : 14000)}`;
  }
  const history = data.chat.slice(compact ? -6 : -20).map((m) => ({ role: m.role, content: compact ? clip(m.content, 400) : m.content }));
  while (history.length && history[0].role !== 'user') history.shift(); // Claude needs user first
  return { system, messages: [...history, { role: 'user', content: message }] };
}

const ACTION_RE = /^\s*ACTION\s*:?\s*(\{.*\})\s*$/;

function parseActions(text) {
  const keep = [];
  const actions = [];
  for (const line of String(text).split('\n')) {
    const m = line.match(ACTION_RE);
    if (m) {
      try {
        const a = normalizeAction(JSON.parse(m[1]));
        if (a) actions.push(a);
        continue;
      } catch {
        continue; // a malformed action line is dropped rather than shown
      }
    }
    keep.push(line);
  }
  return { text: keep.join('\n').trim(), actions };
}

const isStamp = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/.test(s);

function normalizeAction(a) {
  if (!a || typeof a !== 'object') return null;
  switch (a.type) {
    case 'todo':
      if (!a.text) return null;
      return { type: 'todo', text: clip(a.text, 200), due: isStamp(a.due) ? a.due.slice(0, 16) : null, tag: ['pfy', 'hw'].includes(a.tag) ? a.tag : '', cls: clip(a.class || a.cls, 60) };
    case 'complete_todo':
      return a.id ? { type: 'complete_todo', id: String(a.id) } : null;
    case 'remember':
      if (!a.text) return null;
      return { type: 'remember', text: clip(a.text, 300), kind: ['me', 'people', 'projects', 'other'].includes(a.kind) ? a.kind : 'other' };
    case 'log':
      if (!a.text) return null;
      return { type: 'log', kind: ['win', 'struggle', 'note'].includes(a.kind) ? a.kind : 'note', area: clip(a.area, 60), text: clip(a.text, 600) };
    case 'applicant':
      if (!a.name) return null;
      return {
        type: 'applicant',
        name: clip(a.name, 80),
        role: clip(a.role, 80),
        stage: STAGES.includes(a.stage) ? a.stage : '',
        next: clip(a.next, 200),
        email: clip(a.email, 120),
        notes: clip(a.notes, 400),
      };
    case 'event':
      if (!a.title || !isStamp(a.start)) return null;
      return { type: 'event', title: clip(a.title, 120), start: a.start.slice(0, 16), end: isStamp(a.end) ? a.end.slice(0, 16) : '', location: clip(a.location, 120), status: 'pending' };
    case 'move_event':
      if (!a.id) return null;
      return { type: 'move_event', id: String(a.id), title: clip(a.title, 120), start: isStamp(a.start) ? a.start.slice(0, 16) : '', end: isStamp(a.end) ? a.end.slice(0, 16) : '', status: 'pending' };
    default:
      return null;
  }
}

// ---------- daily briefing ----------

function focusPrompt(data, extra) {
  const system = `${persona(data)}

Write today's briefing focus. Look at their calendar today, what is due, this week's plan tasks, Programs For You, and their weak spots.
Reply with only a JSON object: {"focus": "1-2 sentences: the one thing that matters most today and why", "priorities": ["up to 3 specific things to get done today"]}`;
  return { system, messages: [{ role: 'user', content: `${buildContext(data, { ...extra, maxLogs: 15 })}\n\nWrite today's focus as JSON.` }] };
}

// ---------- email assistant ----------

function emailPrompt(data, emails, { compact = false } = {}) {
  if (compact) emails = emails.slice(0, 10);
  const name = data.settings.userName;
  const system = `${persona(data)}

You are running the Email Assistant: once a day you sum up their inbox and suggest replies.
Reply with only a JSON object:
{
  "overview": "one short sentence about today's inbox",
  "items": [
    { "id": "<the email's id>", "important": true or false,
      "summary": "one sentence: what it is and what they need to do",
      "replies": ["a short, friendly reply in their voice", "a different reply, for example one that asks a question back"] }
  ]
}
Include every email in items. Mark important only what needs them: a teacher, coach, school, a real person waiting on an answer, a deadline, or Programs For You business. Newsletters, promotions and automatic notices are not important.
Give replies only for important emails that need a reply (otherwise "replies": []). Replies are 1-3 sentences${name ? ` and sign off as ${name}` : ''}. Never invent facts or commitments they did not make.`;
  const list = emails.map((e) => `[${e.id}] From: ${e.from} <${e.fromEmail}>\nSubject: ${e.subject}\n${compact ? '' : `Date: ${e.date}\n`}${clip(e.text, compact ? 350 : 1500)}`).join('\n\n---\n\n');
  return { system, messages: [{ role: 'user', content: `Their inbox from the last two days:\n\n${list}\n\nWrite the summary as JSON.` }] };
}

function normalizeEmail(raw, emails) {
  const byId = new Map(emails.map((e) => [e.id, e]));
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .filter((x) => x && byId.has(String(x.id)))
    .map((x) => {
      const e = byId.get(String(x.id));
      return {
        id: e.id,
        threadId: e.threadId,
        from: e.from,
        fromEmail: e.fromEmail,
        replyTo: e.replyTo,
        subject: e.subject,
        messageId: e.messageId,
        references: e.references,
        important: Boolean(x.important),
        summary: clip(x.summary, 300),
        replies: (Array.isArray(x.replies) ? x.replies : []).map((r) => String(r).trim().slice(0, 1200)).filter(Boolean).slice(0, 3),
        status: 'open',
      };
    })
    .sort((a, b) => Number(b.important) - Number(a.important));
  return { date: localDate(), at: new Date().toISOString(), overview: clip(raw.overview, 300), total: emails.length, items };
}

// ---------- search summaries ----------

function searchPrompt(query, results, { compact = false } = {}) {
  if (compact) results = results.slice(0, 6);
  const system = `You write the short AI summary shown above search results, like Apple Intelligence or Google's AI overview.
Use only the numbered results below. Answer the search directly in 2-4 sentences, or up to 4 short bullet lines starting with "- " if the search asks for a list or steps.
After each claim put the number of the result it came from in brackets, like [2]. No heading, no preamble, no closing offer.
If the results do not answer it, say in one sentence what they do cover.`;
  const list = results.map((r, i) => `[${i + 1}] ${clip(r.title, 140)} (${r.url})\n${clip(r.snippet, compact ? 220 : 420)}`).join('\n\n');
  return { system, messages: [{ role: 'user', content: `Search: ${query}\n\nResults:\n${list}` }] };
}

module.exports = {
  TONES,
  STAGES,
  localDate,
  localStamp,
  clip,
  currentWeek,
  goalProgress,
  buildContext,
  analysisPrompt,
  normalizeAnalysis,
  planPrompt,
  normalizePlan,
  chatPrompt,
  parseActions,
  emailPrompt,
  normalizeEmail,
  focusPrompt,
  searchPrompt,
};
