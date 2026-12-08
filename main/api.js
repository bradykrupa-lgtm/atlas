// Every action the Atlas pages and side panel can take, in one place.
// Called over IPC as api(method, path, body); returns plain JSON.

const { newId } = require('../lib/store');
const ai = require('../lib/ai');
const coach = require('../lib/coach');
const importers = require('./importers');
const secrets = require('./secrets');
const school = require('../lib/school');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (what) => new HttpError(404, `${what} not found`);
const str = (v, max = 5000) => String(v ?? '').trim().slice(0, max);
// "2026-12-09T16:00" -> "Wed, Dec 9, 4:00 PM"
const friendly = (stamp) => {
  if (!stamp) return '';
  const d = new Date(stamp.length > 10 ? stamp : `${stamp}T12:00`);
  if (Number.isNaN(d.getTime())) return stamp;
  const opts = { weekday: 'short', month: 'short', day: 'numeric', ...(stamp.length > 10 ? { hour: 'numeric', minute: '2-digit' } : {}) };
  return d.toLocaleString('en-US', opts);
};
const isStamp = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(s);

function createApi(ctx) {
  const { store, google, adblock, pfy } = ctx;
  const D = () => store.data;
  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
    routes.push({ method, re, keys, handler });
  };
  const changed = (what) => ctx.onChanged?.(what);
  const save = (what) => {
    store.save();
    changed(what);
  };

  // AI jobs (chat, reports, plans, briefing, email) take turns so a laptop model isn't
  // asked to do three things at once. Search summaries run separately.
  let chain = Promise.resolve();
  const withAI = (fn) => {
    const run = chain.then(() => fn(ctx.aiConfig()));
    chain = run.catch(() => {});
    return run;
  };
  const schoolInfo = () => {
    const cfg = D().school?.config;
    if (!cfg) return null;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return { today: school.dayPlan(cfg), tomorrow: school.dayPlan(cfg, tomorrow), now: school.status(cfg) };
  };
  const extra = async () => ({ calendar: await google.context(), pfy: D().pfy.site || {}, school: schoolInfo(), compact: ctx.aiConfig().provider === 'apple' });

  // ---------- state ----------

  route('GET', '/api/state', async () => {
    const { history, ...browser } = D().browser;
    const cfg = ctx.aiConfig();
    return {
      data: { ...D(), browser },
      ai: { provider: cfg.provider, model: cfg.provider === 'anthropic' ? cfg.anthropicModel : cfg.ollamaModel || 'auto', hasKey: Boolean(cfg.anthropicKey) },
      google: google.status(),
      adblock: adblock.status(),
      app: ctx.appInfo(),
    };
  });

  route('PUT', '/api/settings', async (body) => {
    const s = D().settings;
    if ('coachName' in body) s.coachName = str(body.coachName, 40) || 'Atlas';
    if ('userName' in body) s.userName = str(body.userName, 60);
    if ('tone' in body) s.tone = coach.TONES[body.tone] ? body.tone : 'direct';
    if ('about' in body) s.about = str(body.about, 3000);
    save('settings');
    return s;
  });

  // ---------- ratings & log ----------

  route('PUT', '/api/areas', async (body) => {
    if (!Array.isArray(body.areas)) throw bad('areas must be a list');
    D().areas = body.areas
      .filter((a) => str(a.name))
      .slice(0, 20)
      .map((a) => {
        const r = Number(a.rating);
        return {
          id: a.id ? str(a.id, 20) : newId(),
          name: str(a.name, 60),
          rating: a.rating == null || a.rating === '' || !Number.isFinite(r) ? null : Math.max(1, Math.min(10, Math.round(r))),
          notes: str(a.notes, 1000),
        };
      });
    save('areas');
    return D().areas;
  });

  const addLog = ({ date, area, kind, text }) => {
    const entry = {
      id: newId(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : coach.localDate(),
      area: str(area, 60),
      kind: ['win', 'struggle', 'note'].includes(kind) ? kind : 'note',
      text: str(text, 2000),
      createdAt: new Date().toISOString(),
    };
    D().logs.unshift(entry);
    D().logs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return entry;
  };

  route('POST', '/api/logs', async (body) => {
    if (!str(body.text)) throw bad('Write something first.');
    const entry = addLog(body);
    save('logs');
    return entry;
  });

  route('DELETE', '/api/logs/:id', async (body, p) => {
    D().logs = D().logs.filter((l) => l.id !== p.id);
    save('logs');
    return { ok: true };
  });

  // ---------- scouting report, goals, plans ----------

  route('POST', '/api/analyze', async () =>
    withAI(async (cfg) => {
      const raw = await ai.completeJSON(cfg, { ...coach.analysisPrompt(D(), await extra()), maxTokens: 3500 });
      let report;
      try {
        report = coach.normalizeAnalysis(raw);
      } catch {
        throw new HttpError(502, "The AI's report came back empty. Try again.");
      }
      D().analyses.unshift(report);
      D().analyses = D().analyses.slice(0, 30);
      save('analyses');
      return report;
    })
  );

  route('DELETE', '/api/analyses/:id', async (body, p) => {
    D().analyses = D().analyses.filter((a) => a.id !== p.id);
    save('analyses');
    return { ok: true };
  });

  const findGoal = (id) => D().goals.find((g) => g.id === id) || (() => { throw notFound('Goal'); })();

  route('POST', '/api/goals', async (body) => {
    const title = str(body.title, 100);
    if (!title) throw bad('Give the goal a name.');
    const goal = {
      id: newId(),
      title,
      area: str(body.area, 60),
      why: str(body.why, 300),
      metric: str(body.metric, 200),
      firstStep: str(body.firstStep, 200),
      weakSpot: str(body.weakSpot, 90),
      targetWeeks: Math.max(1, Math.min(12, Math.round(Number(body.targetWeeks) || 4))),
      status: 'active',
      createdAt: new Date().toISOString(),
      plan: null,
    };
    D().goals.unshift(goal);
    save('goals');
    return goal;
  });

  route('PATCH', '/api/goals/:id', async (body, p) => {
    const g = findGoal(p.id);
    if (['active', 'paused', 'done'].includes(body.status)) {
      g.status = body.status;
      if (body.status === 'done') g.finishedAt = new Date().toISOString();
    }
    for (const k of ['title', 'why', 'metric', 'area']) if (k in body) g[k] = str(body[k], 300);
    save('goals');
    return g;
  });

  route('DELETE', '/api/goals/:id', async (body, p) => {
    findGoal(p.id);
    D().goals = D().goals.filter((g) => g.id !== p.id);
    save('goals');
    return { ok: true };
  });

  route('POST', '/api/goals/:id/plan', async (body, p) => {
    const g = findGoal(p.id);
    return withAI(async (cfg) => {
      const raw = await ai.completeJSON(cfg, { ...coach.planPrompt(D(), g, await extra()), maxTokens: 3500 });
      try {
        g.plan = coach.normalizePlan(raw, g.targetWeeks);
      } catch {
        throw new HttpError(502, 'The AI sent back an empty plan. Try again.');
      }
      save('goals');
      return g;
    });
  });

  route('PATCH', '/api/goals/:id/tasks/:taskId', async (body, p) => {
    const g = findGoal(p.id);
    const task = (g.plan?.weeks || []).flatMap((w) => w.tasks).find((t) => t.id === p.taskId);
    if (!task) throw notFound('Task');
    task.done = Boolean(body.done);
    task.doneAt = task.done ? new Date().toISOString() : undefined;
    save('goals');
    return task;
  });

  // ---------- to-dos ----------

  const addTodo = ({ text, due, tag, cls }) => {
    const t = {
      id: newId(),
      text: str(text, 300),
      due: isStamp(due) ? due : null,
      tag: ['pfy', 'hw'].includes(tag) ? tag : '',
      cls: str(cls, 60),
      done: false,
      notified: false,
      createdAt: new Date().toISOString(),
    };
    D().todos.unshift(t);
    return t;
  };

  route('POST', '/api/todos', async (body) => {
    if (!str(body.text)) throw bad('Write the to-do first.');
    const t = addTodo(body);
    save('todos');
    return t;
  });

  route('PATCH', '/api/todos/:id', async (body, p) => {
    const t = D().todos.find((x) => x.id === p.id);
    if (!t) throw notFound('To-do');
    if ('done' in body) {
      t.done = Boolean(body.done);
      t.doneAt = t.done ? new Date().toISOString() : undefined;
    }
    if ('text' in body && str(body.text)) t.text = str(body.text, 300);
    if ('due' in body) {
      t.due = isStamp(body.due) ? body.due : null;
      t.notified = false;
    }
    if ('tag' in body) t.tag = ['pfy', 'hw'].includes(body.tag) ? body.tag : '';
    if ('cls' in body) t.cls = str(body.cls, 60);
    save('todos');
    return t;
  });

  route('DELETE', '/api/todos/:id', async (body, p) => {
    D().todos = D().todos.filter((t) => t.id !== p.id);
    save('todos');
    return { ok: true };
  });

  // ---------- memory ----------

  const KINDS = ['me', 'people', 'projects', 'other'];
  route('POST', '/api/memory', async (body) => {
    if (!str(body.text)) throw bad('Write what Atlas should remember.');
    const m = { id: newId(), text: str(body.text, 400), kind: KINDS.includes(body.kind) ? body.kind : 'other', createdAt: new Date().toISOString() };
    D().memory.unshift(m);
    save('memory');
    return m;
  });

  route('PATCH', '/api/memory/:id', async (body, p) => {
    const m = D().memory.find((x) => x.id === p.id);
    if (!m) throw notFound('Memory');
    if (str(body.text)) m.text = str(body.text, 400);
    if (KINDS.includes(body.kind)) m.kind = body.kind;
    save('memory');
    return m;
  });

  route('DELETE', '/api/memory/:id', async (body, p) => {
    D().memory = D().memory.filter((m) => m.id !== p.id);
    save('memory');
    return { ok: true };
  });

  // ---------- Programs For You ----------

  route('GET', '/api/pfy', async () => ({ site: D().pfy.site, applicants: D().pfy.applicants, url: ctx.pfyUrl }));
  route('POST', '/api/pfy/check', async () => {
    const site = await pfy.check();
    changed('pfy');
    return site;
  });

  const upsertApplicant = (a) => {
    const list = D().pfy.applicants;
    let x = list.find((p) => p.name.toLowerCase() === a.name.toLowerCase());
    if (!x) {
      x = { id: newId(), name: a.name, role: '', stage: 'Applied', next: '', email: '', notes: '', createdAt: new Date().toISOString() };
      list.unshift(x);
    }
    for (const k of ['role', 'next', 'email', 'notes']) if (a[k]) x[k] = a[k];
    if (coach.STAGES.includes(a.stage)) x.stage = a.stage;
    x.updatedAt = new Date().toISOString();
    return x;
  };

  route('POST', '/api/pfy/applicants', async (body) => {
    const name = str(body.name, 80);
    if (!name) throw bad('Add a name.');
    const a = upsertApplicant({ name, role: str(body.role, 80), stage: body.stage, next: str(body.next, 200), email: str(body.email, 120), notes: str(body.notes, 600) });
    save('pfy');
    return a;
  });

  route('PATCH', '/api/pfy/applicants/:id', async (body, p) => {
    const a = D().pfy.applicants.find((x) => x.id === p.id);
    if (!a) throw notFound('Applicant');
    for (const k of ['name', 'role', 'next', 'email', 'notes']) if (k in body) a[k] = str(body[k], k === 'notes' ? 600 : 200);
    if (coach.STAGES.includes(body.stage)) a.stage = body.stage;
    a.updatedAt = new Date().toISOString();
    save('pfy');
    return a;
  });

  route('DELETE', '/api/pfy/applicants/:id', async (body, p) => {
    D().pfy.applicants = D().pfy.applicants.filter((a) => a.id !== p.id);
    save('pfy');
    return { ok: true };
  });

  // ---------- chat ----------

  async function runAction(a) {
    const label = (s) => ({ ...a, status: 'done', label: s });
    switch (a.type) {
      case 'todo': {
        const t = addTodo(a);
        return label(`Added ${t.tag === 'hw' ? 'homework' : 'to-do'}: ${t.text}${t.cls ? ` (${t.cls})` : ''}${t.due ? `, ${friendly(t.due)}` : ''}`);
      }
      case 'complete_todo': {
        const t = D().todos.find((x) => x.id === a.id);
        if (!t) return { ...a, status: 'failed', label: "Couldn't find that to-do" };
        t.done = true;
        t.doneAt = new Date().toISOString();
        return label(`Checked off: ${t.text}`);
      }
      case 'remember':
        D().memory.unshift({ id: newId(), text: a.text, kind: a.kind, createdAt: new Date().toISOString() });
        return label(`Remembered: ${a.text}`);
      case 'log':
        addLog(a);
        return label(`Logged a ${a.kind}: ${coach.clip(a.text, 80)}`);
      case 'applicant': {
        const x = upsertApplicant(a);
        return label(`Pipeline: ${x.name} is at ${x.stage}${x.next ? `, next: ${x.next}` : ''}`);
      }
      case 'event':
        return { ...a, status: 'pending', label: `Add "${a.title}" to your calendar, ${friendly(a.start)}?` };
      case 'move_event':
        return { ...a, status: 'pending', label: `Change calendar event${a.title ? ` to "${a.title}"` : ''}${a.start ? `, ${friendly(a.start)}` : ''}?` };
      default:
        return { ...a, status: 'failed', label: 'Unknown action' };
    }
  }

  route('POST', '/api/chat', async (body) => {
    const message = str(body.message, 4000);
    if (!message) throw bad('Type a message first.');
    const page = body.includePage ? await ctx.getActivePage() : null;
    return withAI(async (cfg) => {
      const x = await extra();
      const raw = await ai.complete(cfg, { ...coach.chatPrompt(D(), message, { page, ...x }), maxTokens: 1500 });
      const { text, actions } = coach.parseActions(raw);
      const done = [];
      for (const a of actions) done.push(await runAction(a));
      const now = new Date().toISOString();
      const user = { id: newId(), role: 'user', content: message, at: now, ...(page ? { page: { title: page.title, url: page.url } } : {}) };
      const reply = { id: newId(), role: 'assistant', content: text || (done.length ? 'Done.' : '(no reply)'), at: now, actions: done };
      D().chat.push(user, reply);
      D().chat = D().chat.slice(-300);
      save('chat');
      return { user, reply };
    });
  });

  route('POST', '/api/chat/:msgId/actions/:idx', async (body, p) => {
    const msg = D().chat.find((m) => m.id === p.msgId);
    const a = msg?.actions?.[Number(p.idx)];
    if (!a) throw notFound('Action');
    if (a.status !== 'pending') return a;
    if (body.decision === 'skip') {
      a.status = 'skipped';
      a.label = a.label.replace(/\?$/, ' (skipped)');
    } else if (a.type === 'event') {
      const ev = await google.createEvent(a);
      a.status = 'done';
      a.label = `Added to calendar: ${ev.title}, ${friendly(a.start)}`;
    } else if (a.type === 'move_event') {
      const ev = await google.updateEvent(a.id, a);
      a.status = 'done';
      a.label = `Updated calendar: ${ev.title}`;
    }
    save('chat');
    return a;
  });

  route('DELETE', '/api/chat', async () => {
    D().chat = [];
    save('chat');
    return { ok: true };
  });

  route('POST', '/api/page', async () => ctx.getActivePage());
  route('POST', '/api/open', async (body) => {
    const url = str(body.url, 4000);
    if (!url) throw bad('Nothing to open.');
    ctx.openUrl(url, { newTab: Boolean(body.newTab) });
    return { ok: true };
  });

  // ---------- today ----------

  route('GET', '/api/today', async () => {
    const today = coach.localDate();
    const cal = await google.context();
    const start = new Date(`${today}T00:00`).getTime();
    const end = start + 24 * 3600 * 1000;
    const events = (cal.events || []).filter((e) => {
      const s = new Date(e.allDay ? `${e.start}T00:00` : e.start).getTime();
      return s >= start && s < end;
    });
    const todos = D().todos.filter((t) => !t.done);
    const due = todos.filter((t) => t.due && t.due.slice(0, 10) <= today);
    const tasks = [];
    for (const g of D().goals.filter((x) => x.status === 'active' && x.plan)) {
      const w = coach.currentWeek(g.plan);
      for (const t of g.plan.weeks[w - 1].tasks) tasks.push({ goalId: g.id, goal: g.title, week: w, ...t });
    }
    const b = D().briefing;
    return {
      date: today,
      calendar: { connected: cal.connected, error: cal.error || '' },
      events,
      due,
      openCount: todos.length,
      tasks,
      focus: b && b.date === today ? b : null,
      site: D().pfy.site ? { up: D().pfy.site.up, checkedAt: D().pfy.site.checkedAt, changes: (D().pfy.site.changes || []).slice(0, 3) } : null,
    };
  });

  route('POST', '/api/today/focus', async () =>
    withAI(async (cfg) => {
      const raw = await ai.completeJSON(cfg, { ...coach.focusPrompt(D(), await extra()), maxTokens: 800 });
      D().briefing = {
        date: coach.localDate(),
        focus: coach.clip(raw.focus, 400),
        priorities: (Array.isArray(raw.priorities) ? raw.priorities : []).map((p) => coach.clip(p, 160)).filter(Boolean).slice(0, 3),
        at: new Date().toISOString(),
      };
      save('briefing');
      return D().briefing;
    })
  );

  // ---------- calendar ----------

  route('GET', '/api/calendar', async () => google.context());
  route('POST', '/api/calendar/events', async (body) => {
    if (!str(body.title)) throw bad('Give the event a name.');
    if (!isStamp(body.start)) throw bad('Pick a start time.');
    const ev = await google.createEvent({ title: str(body.title, 120), start: body.start, end: isStamp(body.end) ? body.end : '', location: str(body.location, 120) });
    changed('calendar');
    return ev;
  });
  route('DELETE', '/api/calendar/events/:id', async (body, p) => {
    const out = await google.deleteEvent(p.id);
    changed('calendar');
    return out;
  });

  route('GET', '/api/google', async () => google.status());
  route('PUT', '/api/google', async (body) => google.saveClient(body));
  route('POST', '/api/google/connect', async () => {
    const s = await google.connect();
    changed('google');
    return s;
  });
  route('POST', '/api/google/disconnect', async () => {
    const s = await google.disconnect();
    changed('google');
    return s;
  });

  // ---------- AI settings ----------

  route('GET', '/api/ai', async () => {
    const cfg = ctx.aiConfig();
    return {
      provider: cfg.provider,
      anthropicKey: ai.maskKey(cfg.anthropicKey),
      anthropicModel: cfg.anthropicModel,
      summaryModel: cfg.summaryModel,
      anthropicModels: ai.ANTHROPIC_MODELS,
      ollamaUrl: cfg.ollamaUrl,
      ollamaModel: cfg.ollamaModel,
      status: await ai.status(cfg),
    };
  });

  route('PUT', '/api/ai', async (body) => {
    const next = { ...store.config };
    if (['apple', 'anthropic', 'ollama'].includes(body.provider)) next.provider = body.provider;
    if (typeof body.anthropicKey === 'string' && body.anthropicKey.trim()) next.anthropicKey = secrets.seal(body.anthropicKey.trim());
    if (body.clearKey) delete next.anthropicKey;
    for (const k of ['anthropicModel', 'summaryModel', 'ollamaUrl', 'ollamaModel']) if (k in body) next[k] = str(body[k], 200);
    for (const k of Object.keys(next)) if (next[k] === '') delete next[k];
    store.saveConfig(next);
    changed('ai');
    return { ok: true, status: await ai.status(ctx.aiConfig()) };
  });

  route('POST', '/api/ai/test', async () =>
    withAI(async (cfg) => {
      const reply = await ai.complete(cfg, { system: 'You are a connection test.', messages: [{ role: 'user', content: 'Reply with exactly: ready' }], maxTokens: 20, timeoutMs: 120_000 });
      return { ok: true, reply: reply.slice(0, 80) };
    })
  );

  route('POST', '/api/apple/retry', async () => {
    const st = await ctx.appleAI.ensure();
    changed('ai');
    return st;
  });
  route('POST', '/api/apple/install-tools', async () => {
    ctx.appleAI.installTools();
    return { ok: true };
  });

  route('GET', '/api/ollama/models', async () => {
    try {
      return { models: await ai.ollamaModels(ctx.aiConfig()) };
    } catch (e) {
      return { models: [], error: e.message };
    }
  });

  // ---------- browser ----------

  route('PUT', '/api/browser', async (body) => {
    const b = D().browser;
    if (['google', 'duckduckgo', 'bing', 'brave'].includes(body.searchEngine)) b.searchEngine = body.searchEngine;
    if ('summaries' in body) b.summaries.enabled = Boolean(body.summaries);
    if ('adblock' in body) adblock.setEnabled(Boolean(body.adblock));
    if ('openAtLogin' in body) ctx.setOpenAtLogin(Boolean(body.openAtLogin));
    save('browser');
    return { browser: { searchEngine: b.searchEngine, summaries: b.summaries }, adblock: adblock.status(), app: ctx.appInfo() };
  });

  route('POST', '/api/browser/allow', async (body) => {
    const host = str(body.host, 200);
    if (!host) throw bad('No site given.');
    adblock.setSiteAllowed(host, Boolean(body.allow));
    changed('adblock');
    return adblock.status();
  });

  route('POST', '/api/browser/default', async () => ({ ok: ctx.makeDefaultBrowser() }));

  route('POST', '/api/bookmarks', async (body) => {
    const url = str(body.url, 2000);
    if (!/^https?:\/\//.test(url)) throw bad('Only web pages can be bookmarked.');
    const list = D().browser.bookmarks;
    if (list.some((b) => b.url === url)) return list.find((b) => b.url === url);
    const bm = { id: newId(), title: str(body.title, 200) || url, url, folder: [], source: 'atlas', addedAt: new Date().toISOString() };
    list.unshift(bm);
    save('bookmarks');
    return bm;
  });

  route('DELETE', '/api/bookmarks/:id', async (body, p) => {
    D().browser.bookmarks = D().browser.bookmarks.filter((b) => b.id !== p.id);
    save('bookmarks');
    return { ok: true };
  });

  route('POST', '/api/bookmarks/toggle', async (body) => {
    const url = str(body.url, 2000);
    const list = D().browser.bookmarks;
    const hit = list.find((b) => b.url === url);
    if (hit) D().browser.bookmarks = list.filter((b) => b !== hit);
    else if (/^https?:\/\//.test(url)) list.unshift({ id: newId(), title: str(body.title, 200) || url, url, folder: [], source: 'atlas', addedAt: new Date().toISOString() });
    save('bookmarks');
    return { bookmarked: !hit };
  });

  route('GET', '/api/import/profiles', async () => {
    const out = {};
    for (const [id, r] of Object.entries(importers.ROOTS)) out[id] = { name: r.name, ...importers.listProfiles(id) };
    return out;
  });

  route('POST', '/api/import', async (body) => {
    if (!importers.ROOTS[body.browser]) throw bad('Pick Chrome, Edge or Brave.');
    let items;
    try {
      items = importers.readBookmarks(body.browser, str(body.profile, 60));
    } catch (e) {
      if (e.status) throw e;
      throw bad(`Couldn't read those bookmarks: ${e.message}`);
    }
    const list = D().browser.bookmarks;
    const have = new Set(list.map((b) => b.url));
    let added = 0;
    for (const it of items) {
      if (have.has(it.url)) continue;
      have.add(it.url);
      list.push({ id: newId(), title: str(it.title, 200), url: it.url, folder: it.folder, source: body.browser, addedAt: new Date().toISOString() });
      added += 1;
    }
    save('bookmarks');
    return { added, skipped: items.length - added };
  });

  route('GET', '/api/history', async () => D().browser.history.slice(0, 500));

  route('GET', '/api/bookmarks/sync', async () => D().browser.sync || { enabled: true });
  route('POST', '/api/bookmarks/sync', async (body) => {
    const b = D().browser;
    b.sync = { enabled: true, ...(b.sync || {}) };
    if ('enabled' in body) b.sync.enabled = Boolean(body.enabled);
    if (body.profile) b.sync.profile = str(body.profile, 60);
    const out = b.sync.enabled ? ctx.syncBookmarks() : b.sync;
    save('bookmarks');
    return out;
  });

  route('GET', '/api/downloads', async () => ctx.downloads.snapshot());
  route('POST', '/api/downloads/:id/open', async (body, p) => {
    await ctx.downloads.open(p.id);
    return { ok: true };
  });
  route('POST', '/api/downloads/:id/show', async (body, p) => {
    ctx.downloads.show(p.id);
    return { ok: true };
  });
  route('POST', '/api/downloads/:id/cancel', async (body, p) => {
    ctx.downloads.cancel(p.id);
    return { ok: true };
  });
  route('DELETE', '/api/downloads', async () => {
    ctx.downloads.clear();
    return { ok: true };
  });
  route('DELETE', '/api/history', async () => {
    D().browser.history = [];
    save('history');
    return { ok: true };
  });

  route('POST', '/api/export', async () => ctx.exportData());

  // ---------- School Schedule ----------

  route('GET', '/api/school', async () => {
    const info = schoolInfo();
    return { config: D().school?.config || null, setupText: D().school?.setupText || '', ...(info || {}) };
  });

  // Called every few seconds by the toolbar chip, so it stays tiny.
  route('GET', '/api/school/now', async () => {
    const cfg = D().school?.config;
    if (!cfg) return { state: 'unset' };
    const st = school.status(cfg);
    return {
      state: st.state,
      chip: st.chip || '',
      label: st.plan?.label || '',
      current: st.current ? { name: st.current.name, cls: st.current.cls, end: st.current.end, start: st.current.start } : null,
      next: st.next ? { name: st.next.name, cls: st.next.cls, start: st.next.start } : null,
      minutes: st.minutes ?? null,
    };
  });

  route('PUT', '/api/school', async (body) => {
    let cfg;
    try {
      cfg = school.normalize(body.config);
    } catch (e) {
      throw bad(e.message);
    }
    D().school = { ...(D().school || {}), config: cfg };
    save('school');
    return { config: cfg, ...schoolInfo() };
  });

  route('POST', '/api/school/setup', async (body) => {
    const text = str(body.text, 6000);
    if (!text) throw bad('Describe your schedule first.');
    return withAI(async (cfg) => {
      const raw = await ai.completeJSON(cfg, { ...school.setupPrompt(text, coach.localDate()), maxTokens: 3000 });
      let conf;
      try {
        conf = school.normalize(raw);
      } catch (e) {
        throw new HttpError(502, `Atlas couldn't build a schedule from that: ${e.message} Try adding the start and end time of each period.`);
      }
      D().school = { config: conf, setupText: text };
      save('school');
      return { config: conf, ...schoolInfo() };
    });
  });

  route('DELETE', '/api/school', async () => {
    D().school = { config: null, setupText: D().school?.setupText || '' };
    save('school');
    return { ok: true };
  });

  // ---------- Email Assistant ----------

  route('GET', '/api/email', async () => ({ google: google.status(), summary: D().email || null }));

  route('POST', '/api/email/refresh', async () => {
    const st = google.status();
    if (!st.connected) throw bad('Connect your personal Google account in Settings first.');
    if (!st.gmail) throw bad('Reconnect Google in Settings and allow Gmail to turn on Email Assistant.');
    return withAI(async (cfg) => {
      const emails = await google.recentEmails();
      if (!emails.length) {
        D().email = { date: coach.localDate(), at: new Date().toISOString(), overview: 'Nothing new in your inbox from the last two days.', total: 0, items: [] };
      } else {
        const raw = await ai.completeJSON(cfg, { ...coach.emailPrompt(D(), emails, { compact: cfg.provider === 'apple' }), maxTokens: 4000 });
        D().email = coach.normalizeEmail(raw, emails);
      }
      save('email');
      return D().email;
    });
  });

  const findEmail = (id) => (D().email?.items || []).find((x) => x.id === id) || (() => { throw notFound('Email'); })();

  // Sends only when you press Send after previewing the reply.
  route('POST', '/api/email/:id/send', async (body, p) => {
    const item = findEmail(p.id);
    const text = str(body.text, 6000);
    if (!text) throw bad('The reply is empty.');
    if (item.status === 'sent') throw bad('You already replied to this one.');
    await google.sendReply({ to: item.replyTo || item.fromEmail, subject: item.subject, messageId: item.messageId, references: item.references, threadId: item.threadId, text });
    item.status = 'sent';
    item.sentText = text;
    item.sentAt = new Date().toISOString();
    save('email');
    return item;
  });

  route('POST', '/api/email/:id/skip', async (body, p) => {
    const item = findEmail(p.id);
    item.status = 'skipped';
    save('email');
    return item;
  });

  // ---------- updates ----------

  route('GET', '/api/update', async () => ctx.updater.state);
  route('POST', '/api/update/check', async () => ctx.updater.check());
  route('POST', '/api/update/restart', async () => {
    const ok = ctx.updater.apply({ relaunch: true });
    if (!ok) throw bad('No update is ready to install.');
    setTimeout(() => ctx.quit(), 200);
    return { ok: true };
  });

  // ---------- dispatcher ----------

  return async function handle(method, rawPath, body = {}) {
    const path = String(rawPath).split('?')[0];
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = path.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try {
        return { ok: true, data: await r.handler(body || {}, params) };
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) console.error(`${method} ${path}:`, e);
        return { ok: false, status, error: e.message || 'Something went wrong' };
      }
    }
    return { ok: false, status: 404, error: `No such action: ${method} ${path}` };
  };
}

module.exports = { createApi };
