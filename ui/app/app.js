// Atlas's own pages: start page, scouting report, goals, ratings, log, memory,
// Programs For You, bookmarks, history, settings.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const main = $('#main');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = { state: null, route: 'start', params: new URLSearchParams(), busy: null, reportId: null };

  async function api(method, path, body) {
    const r = await window.atlas.api(method, path, body);
    if (!r || !r.ok) throw new Error(r?.error || 'Something went wrong');
    return r.data;
  }
  const D = () => S.state.data;

  let toastTimer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `show${bad ? ' bad' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ''), 3200);
  }

  const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const fmtDay = (iso) => new Date(`${iso.slice(0, 10)}T12:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  const fmtStamp = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const fav = (u) => `<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(host(u))}&sz=64" alt="" data-letter="${esc((host(u)[0] || '•').toUpperCase())}">`;
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.dataset.letter) {
      const s = document.createElement('span');
      s.className = 'letter';
      s.textContent = img.dataset.letter;
      img.replaceWith(s);
    }
  }, true);

  function currentWeek(plan) {
    if (!plan?.weeks?.length) return 0;
    const n = Math.floor((Date.now() - new Date(plan.startedAt).getTime()) / (7 * 864e5)) + 1;
    return Math.max(1, Math.min(n, plan.weeks.length));
  }
  function progress(goal) {
    const tasks = (goal.plan?.weeks || []).flatMap((w) => w.tasks);
    const done = tasks.filter((t) => t.done).length;
    return { done, total: tasks.length, pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0 };
  }

  // Run an AI action with a live seconds counter on the button.
  async function aiAction(btn, label, fn) {
    if (S.busy) return toast('Atlas is still working on the last thing.');
    const original = btn.textContent;
    btn.disabled = true;
    const t0 = Date.now();
    const tick = () => (btn.textContent = `${label} ${Math.round((Date.now() - t0) / 1000)}s`);
    tick();
    S.busy = setInterval(tick, 1000);
    try {
      return await fn();
    } catch (e) {
      toast(e.message, true);
      return null;
    } finally {
      clearInterval(S.busy);
      S.busy = null;
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = original;
      }
    }
  }

  async function refresh() {
    S.state = await api('GET', '/api/state');
    render();
  }

  // ---------- start (new tab) ----------

  function viewStart() {
    document.body.classList.add('bare');
    const bm = D().browser.bookmarks.filter((x) => !x.folder?.length || x.source === 'atlas').slice(0, 12).concat(D().browser.bookmarks.filter((x) => x.folder?.length && x.source !== 'atlas')).slice(0, 12);
    const b = D().briefing;
    const today = localDate();
    return `
      <div class="start-mark"><img src="/icon.png" alt="">Atlas</div>
      <p class="start-sub">${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}${D().settings.userName ? `. Let's go, ${esc(D().settings.userName)}.` : ''}</p>
      <form class="start-search" id="start-search">
        ${icon('search')}
        <input type="search" name="q" placeholder="Search Google or type a URL" autofocus aria-label="Search">
      </form>
      ${bm.length ? `<div class="tiles">${bm.map((x) => `<a class="tile" href="${esc(x.url)}" data-go="${esc(x.url)}" title="${esc(x.title)}"><span class="ic">${fav(x.url)}</span><span>${esc(x.title)}</span></a>`).join('')}</div>` : ''}
      ${b && b.date === today ? `<div class="start-focus"><b>Today's focus</b>${esc(b.focus)}</div>` : ''}
      <div class="start-links">
        <a href="#/pfy" title="Programs For You">${icon('pfy')}</a>
        <a href="#/school" title="School Schedule">${icon('school')}</a>
        <a href="#/report" title="Scouting report">${icon('report')}</a>
        <a href="#/goals" title="Goals">${icon('goals')}</a>
        <a href="#/bookmarks" title="Bookmarks">${icon('bookmarks')}</a>
        <a href="#/downloads" title="Downloads">${icon('download')}</a>
        <a href="#/settings" title="Settings">${icon('settings')}</a>
      </div>`;
  }

  // ---------- scouting report ----------

  function scoutChart() {
    return `<div class="scout">${D().areas.map((a) => {
      const r = a.rating;
      const cls = r == null ? 'unrated' : r <= 4 ? 'weak' : '';
      return `<div class="scout-row ${cls}"><span>${esc(a.name)}</span>
        <span class="track" aria-hidden="true">${Array.from({ length: 10 }, (_, i) => `<i class="${r != null && i < r ? 'on' : ''}"></i>`).join('')}</span>
        <span class="num">${r ?? '–'}</span></div>`;
    }).join('')}</div>`;
  }

  function viewReport() {
    const reports = D().analyses;
    const report = reports.find((r) => r.id === S.reportId) || reports[0];
    const rated = D().areas.filter((a) => a.rating != null).length;
    const head = `
      <div class="report-head">
        <div><h1>Scouting report</h1>
        <p class="lede">Atlas reads your ratings, log, chats, calendar and which plan tasks you finish, then tells you straight where you're weakest.</p></div>
        <button class="btn big" id="run-report">${report ? 'Run a new report' : 'Run my first report'}</button>
      </div>`;
    if (!report) {
      return `${head}
        <ol class="steps">
          <li class="${rated ? 'done' : ''}"><div><strong>Rate the parts of your life</strong><div class="muted">${rated ? `${rated} areas rated.` : 'Takes two minutes.'}</div></div><a class="btn small quiet" href="#/ratings">Ratings</a></li>
          <li class="${D().logs.length ? 'done' : ''}"><div><strong>Log a few wins and struggles</strong><div class="muted">One line a day is plenty. You can also just tell Atlas in chat.</div></div><a class="btn small quiet" href="#/log">Log</a></li>
          <li><div><strong>Run the report</strong><div class="muted">Atlas finds your weak spots and suggests goals.</div></div></li>
        </ol>`;
    }
    const goalTitles = new Set(D().goals.map((g) => g.title.toLowerCase()));
    return `${head}
      ${reports.length > 1 ? `<div class="row" style="margin-top:14px"><label class="muted" for="pick-report">Report from</label>
        <select id="pick-report" style="width:auto">${reports.map((r) => `<option value="${r.id}" ${r.id === report.id ? 'selected' : ''}>${esc(fmtStamp(r.createdAt))}</option>`).join('')}</select></div>` : ''}
      <p class="summary">${esc(report.summary)}</p>
      <h2>How you rate yourself</h2>${scoutChart()}
      <h2>Weak spots</h2>
      <ol class="weak-list">${report.weakSpots.map((w) => `
        <li><h3><span class="mark">${esc(w.title)}</span><span class="sev" title="Severity ${w.severity} of 5">${Array.from({ length: 5 }, (_, i) => `<i class="${i < w.severity ? 'on' : ''}"></i>`).join('')}</span></h3>
          <p style="margin:2px 0"><span class="tag">${esc(w.area)}</span> ${esc(w.evidence)}</p>
          <p class="impact">${esc(w.impact)}</p></li>`).join('')}</ol>
      ${report.strengths.length ? `<h2>Going well</h2><ul class="strengths">${report.strengths.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      ${report.goals.length ? `<h2>Goals to fix them</h2><ul class="ruled suggest panel">${report.goals.map((g) => {
        const added = goalTitles.has(g.title.toLowerCase());
        return `<li><div><h3>${esc(g.title)}</h3><p class="muted">${esc(g.why)}</p>
          <p><strong>Measure:</strong> ${esc(g.metric)}. <strong>First step:</strong> ${esc(g.firstStep)}</p>
          <p class="meta">${esc(g.area)}, ${g.targetWeeks} weeks</p></div>
          <button class="btn small ${added ? 'quiet' : ''}" data-add-goal="${g.id}" ${added ? 'disabled' : ''}>${added ? 'Added' : 'Add goal'}</button></li>`;
      }).join('')}</ul>` : ''}`;
  }

  // ---------- goals ----------

  function goalCard(g) {
    const p = progress(g);
    const w = currentWeek(g.plan);
    let plan = '';
    if (g.plan) {
      plan = `<p class="muted" style="margin-top:8px">${esc(g.plan.overview)}</p>` + g.plan.weeks.map((wk) => {
        const tasks = wk.tasks.map((t) => `<label class="check ${t.done ? 'done' : ''}"><input type="checkbox" data-goal="${g.id}" data-task="${t.id}" ${t.done ? 'checked' : ''}><span class="text">${esc(t.text)}</span></label>`).join('');
        if (wk.week === w && g.status === 'active') return `<div class="now-week"><h4>This week: week ${wk.week}, ${esc(wk.focus)}</h4>${tasks}</div>`;
        return `<details class="week"><summary>Week ${wk.week}: ${esc(wk.focus)} <span class="muted">(${wk.tasks.filter((t) => t.done).length}/${wk.tasks.length})</span></summary>${tasks}</details>`;
      }).join('');
    } else if (g.firstStep) {
      plan = `<p style="margin-top:8px"><strong>First step:</strong> ${esc(g.firstStep)}</p>`;
    }
    return `<div class="goal-block">
      <h3>${esc(g.title)}</h3>
      <p class="meta">${esc(g.area || 'General')}${g.weakSpot ? `, fixes: ${esc(g.weakSpot)}` : ''}${g.metric ? `. Measure: ${esc(g.metric)}` : ''}</p>
      ${p.total ? `<div class="meter"><i style="width:${p.pct}%"></i></div><p class="meta">${p.done} of ${p.total} tasks done</p>` : ''}
      ${plan}
      <div class="row" style="margin-top:10px">
        ${g.status === 'active' ? `<button class="btn small" data-plan="${g.id}">${g.plan ? 'Remake plan' : 'Make a plan'}</button>` : ''}
        ${g.status === 'active' ? `<button class="btn small quiet" data-status="${g.id}" data-to="done">Mark done</button><button class="btn small quiet" data-status="${g.id}" data-to="paused">Pause</button>` : `<button class="btn small quiet" data-status="${g.id}" data-to="active">Make active again</button>`}
        <button class="btn danger small" data-del-goal="${g.id}">Delete</button>
      </div></div>`;
  }

  function viewGoals() {
    const by = (s) => D().goals.filter((g) => g.status === s);
    return `<h1>Goals</h1>
      <p class="lede">Each goal gets a week-by-week plan. This week's tasks also show in the Atlas panel under Today.</p>
      ${by('active').length ? by('active').map(goalCard).join('') : '<p class="muted" style="margin-top:20px">No goals yet. Run a <a href="#/report">scouting report</a> and add the ones it suggests, or add your own below.</p>'}
      <details class="panel"><summary><strong>Add your own goal</strong></summary>
        <form id="goal-form" style="margin-top:14px">
          <label class="field"><span>Goal</span><input type="text" name="title" required placeholder="Get to bed by 11 on school nights"></label>
          <div class="grid2">
            <label class="field"><span>Area</span><select name="area">${D().areas.map((a) => `<option>${esc(a.name)}</option>`).join('')}<option>Programs For You</option><option>General</option></select></label>
            <label class="field"><span>Weeks</span><input type="text" name="targetWeeks" value="4" inputmode="numeric"></label>
          </div>
          <label class="field"><span>How you'll measure it</span><input type="text" name="metric" placeholder="5 of 7 nights a week"></label>
          <button class="btn" type="submit">Add goal</button>
        </form></details>
      ${by('paused').length ? `<h2>Paused</h2>${by('paused').map(goalCard).join('')}` : ''}
      ${by('done').length ? `<h2>Done</h2>${by('done').map(goalCard).join('')}` : ''}`;
  }

  // ---------- ratings ----------

  function viewRatings() {
    const s = D().settings;
    return `<h1>Ratings</h1>
      <p class="lede">Rate each part of your life from 1 (weak) to 10 (strong). Be honest, it's just for you. Add a note on why.</p>
      <form id="ratings-form">
        <div class="panel">
          <div class="grid2"><label class="field"><span>Your name</span><input type="text" name="userName" value="${esc(s.userName)}"></label><span></span></div>
          <label class="field"><span>About you</span><textarea name="about" placeholder="What you're working toward, what a normal week looks like, what you want help with.">${esc(s.about)}</textarea></label>
        </div>
        <div id="areas">${D().areas.map(areaRow).join('')}</div>
        <button type="button" class="btn quiet small" id="add-area" style="margin-top:14px">Add an area</button>
        <div class="savebar"><button class="btn big" type="submit">Save ratings</button></div>
      </form>`;
  }

  function areaRow(a) {
    return `<div class="rate-row" data-id="${esc(a.id)}">
      <div class="rate-top"><input type="text" class="area-name" value="${esc(a.name)}" aria-label="Area name">
        <button type="button" class="btn danger small" data-remove-area>Remove</button></div>
      <div class="scale" role="group" aria-label="Rating for ${esc(a.name)}">${Array.from({ length: 10 }, (_, i) => `<button type="button" class="${i < 4 ? 'low' : ''}" aria-pressed="${a.rating === i + 1}" data-rate="${i + 1}">${i + 1}</button>`).join('')}</div>
      <div class="scale-hint"><span>weak</span><span>strong</span></div>
      <input type="text" class="notes" value="${esc(a.notes)}" placeholder="Why this number? (optional)" aria-label="Notes">
    </div>`;
  }

  // ---------- log ----------

  function viewLog() {
    const areas = D().areas.map((a) => a.name);
    const byDay = {};
    for (const l of D().logs) (byDay[l.date] ||= []).push(l);
    const days = Object.keys(byDay).sort().reverse();
    return `<h1>Log</h1>
      <p class="lede">A line a day about what went well and what didn't. This is the main thing Atlas uses to find your weak spots.</p>
      <form id="log-form" class="panel">
        <div class="row" style="margin-bottom:12px">
          <div class="seg">${[['win', 'Win'], ['struggle', 'Struggle'], ['note', 'Note']].map(([v, l], i) => `<label><input type="radio" name="kind" value="${v}" ${i === 1 ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
          <select name="area" style="width:auto">${['General', ...areas, 'Programs For You'].map((a) => `<option>${esc(a)}</option>`).join('')}</select>
          <input type="date" name="date" value="${localDate()}" style="width:auto">
        </div>
        <textarea name="text" required placeholder="Skipped the gym again, stayed up until 1 on my phone."></textarea>
        <div class="row" style="margin-top:10px"><button class="btn" type="submit">Save entry</button></div>
      </form>
      ${days.length ? days.map((d) => `<div class="day-head">${esc(fmtDay(d))}</div>${byDay[d].map((l) => `
        <div class="entry"><span class="tag ${l.kind}">${l.kind}</span><p>${esc(l.text)} <span class="meta">${esc(l.area)}</span></p>
        <button class="btn danger small" data-del-log="${l.id}">Delete</button></div>`).join('')}`).join('') : '<p class="muted" style="margin-top:22px">No entries yet.</p>'}`;
  }

  // ---------- memory ----------

  function viewMemory() {
    const kinds = [['me', 'About you'], ['people', 'People'], ['projects', 'Projects'], ['other', 'Other']];
    return `<h1>Memory</h1>
      <p class="lede">What Atlas remembers about you. It adds to this when you say "remember…" in chat. Edit or delete anything.</p>
      <form id="memory-form" class="panel">
        <div class="row"><select name="kind" style="width:auto">${kinds.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <input type="text" name="text" required placeholder="Arjun handles the PFY website; I handle hiring" style="flex:1;min-width:220px">
        <button class="btn" type="submit">Remember</button></div>
      </form>
      ${kinds.map(([k, label]) => {
        const items = D().memory.filter((m) => m.kind === k);
        if (!items.length) return '';
        return `<h2>${label}</h2><ul class="ruled panel" style="padding-top:4px;padding-bottom:4px">${items.map((m) => `<li class="row" style="justify-content:space-between">
          <span style="flex:1">${esc(m.text)}</span>
          <span><button class="btn small quiet" data-edit-mem="${m.id}">Edit</button><button class="btn danger small" data-del-mem="${m.id}">Delete</button></span></li>`).join('')}</ul>`;
      }).join('') || '<p class="muted" style="margin-top:20px">Nothing yet.</p>'}`;
  }

  // ---------- Programs For You ----------

  const STAGES = ['Applied', 'Interview', 'Offer', 'Hired', 'Passed'];

  function viewPfy() {
    const site = D().pfy.site;
    const apps = D().pfy.applicants;
    const edit = S.params.get('edit');
    const editing = apps.find((a) => a.id === edit);
    let status;
    if (!site) status = '<p class="muted">Atlas checks the site a few minutes after it starts, then every 3 hours.</p>';
    else status = `<div class="site-status"><span class="big-dot ${site.up ? '' : 'down'}"></span>
        <div><strong>programsforyou.com is ${site.up ? 'up' : 'down'}</strong>
        <div class="meta">Checked ${esc(fmtStamp(site.checkedAt))}${site.up ? `, loaded in ${(site.ms / 1000).toFixed(1)}s, ${site.pages.length} pages read` : `: ${esc(site.error)}`}</div></div></div>`;
    return `<div class="report-head"><div><h1>Programs For You</h1>
      <p class="lede">Your Programs For You apps, built into Atlas, plus a watch on programsforyou.com and your hiring pipeline.</p></div>
      <div class="row"><button class="btn quiet" data-go="https://programsforyou.com">Open the site</button><button class="btn" id="pfy-check">Check the site now</button></div></div>
      <h2>The apps</h2>
      <div class="apps">
        <a class="app-card" href="#/school">${icon('school')}<div><b>School Schedule</b><span>${S.state.data.school?.config ? 'Set up. Countdown is in the toolbar.' : 'Not set up yet.'}</span></div></a>
        <a class="app-card" href="#/settings">${icon('mail')}<div><b>Email Assistant</b><span>${S.state.google.gmail ? `Reading ${esc(S.state.google.email)}.` : 'Connect Gmail in Settings.'}</span></div></a>
        <div class="app-card">${icon('page')}<div><b>Screen Assistant</b><span>⌥Space on any page.</span></div></div>
      </div>
      <h2>programsforyou.com</h2>
      <div class="panel">${status}
        ${site?.changes?.length ? `<h3 style="margin-top:16px">Recent changes</h3><ul class="ruled">${site.changes.slice(0, 8).map((c) => `<li><strong>${esc(c.path)}</strong> ${esc(c.kind)} <span class="meta">${esc(fmtStamp(c.at))}</span></li>`).join('')}</ul>` : ''}
        ${site?.pages?.length ? `<details style="margin-top:14px"><summary>Pages Atlas knows about (${site.pages.length})</summary><ul class="ruled" style="margin-top:8px">${site.pages.map((p) => `<li><strong>${esc(p.title)}</strong> <span class="meta">${esc(p.path)}</span></li>`).join('')}</ul></details>` : ''}
      </div>
      <h2>Hiring pipeline</h2>
      <div class="board">${STAGES.map((st) => {
        const list = apps.filter((a) => a.stage === st);
        return `<div class="col"><h4>${st}<span class="muted">${list.length}</span></h4>${list.map((a) => `<div class="card" data-edit-app="${a.id}" tabindex="0"><b>${esc(a.name)}</b>${a.role ? `<small>${esc(a.role)}</small>` : ''}${a.next ? `<small>Next: ${esc(a.next)}</small>` : ''}</div>`).join('')}</div>`;
      }).join('')}</div>
      <form id="app-form" class="panel">
        <h3>${editing ? `Edit ${esc(editing.name)}` : 'Add someone'}</h3>
        <input type="hidden" name="id" value="${esc(editing?.id || '')}">
        <div class="grid2">
          <label class="field"><span>Name</span><input type="text" name="name" required value="${esc(editing?.name || '')}"></label>
          <label class="field"><span>Role</span><input type="text" name="role" value="${esc(editing?.role || '')}" placeholder="Summer intern"></label>
          <label class="field"><span>Stage</span><select name="stage">${STAGES.map((s) => `<option ${editing?.stage === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
          <label class="field"><span>Email</span><input type="email" name="email" value="${esc(editing?.email || '')}"></label>
        </div>
        <label class="field"><span>Next step</span><input type="text" name="next" value="${esc(editing?.next || '')}" placeholder="Interview Thursday 4pm"></label>
        <label class="field"><span>Notes</span><textarea name="notes">${esc(editing?.notes || '')}</textarea></label>
        <div class="row"><button class="btn" type="submit">${editing ? 'Save changes' : 'Add to pipeline'}</button>
        ${editing ? `<a class="btn quiet" href="#/pfy">Cancel</a><button type="button" class="btn danger" data-del-app="${editing.id}">Remove from pipeline</button>` : ''}</div>
      </form>`;
  }

  // ---------- School Schedule setup ----------

  async function viewSchool() {
    const r = await api('GET', '/api/school');
    const c = r.config;
    const today = r.today;
    const timeRow = (b = { name: '', start: '', end: '' }) => `<div class="row bell-row" style="margin-bottom:6px">
      <input type="text" class="b-name" value="${esc(b.name)}" placeholder="Period 1" style="flex:2;min-width:120px">
      <input type="time" class="b-start" value="${esc(b.start)}" style="flex:1;width:auto">
      <input type="time" class="b-end" value="${esc(b.end)}" style="flex:1;width:auto">
      <button type="button" class="btn danger small" data-del-row>Remove</button></div>`;
    let editor = '';
    if (c) {
      const slots = [...new Set([...c.bells.regular, ...c.bells.short].map((b) => b.name))].filter((n) => !/lunch|break|passing|homeroom|advisory/i.test(n));
      const days = c.cycle === 1 ? ['*'] : Array.from({ length: c.cycle }, (_, i) => String(i + 1));
      const dayHead = (d) => (d === '*' ? 'Every day' : c.dayNames[Number(d) - 1] ? `${esc(c.dayNames[Number(d) - 1])} day` : `Day ${d}`);
      editor = `
      <h2>Rotation</h2>
      <div class="panel"><div class="grid2">
        <label class="field"><span>Days in the rotation</span><input type="text" id="s-cycle" value="${c.cycle}" inputmode="numeric"><small>1 if every day is the same, 2 for A/B days, and so on.</small></label>
        <label class="field"><span>Day names (optional)</span><input type="text" id="s-names" value="${esc(c.dayNames.join(', '))}" placeholder="A, B"></label>
        <label class="field"><span>Today is</span><select id="s-today">${Array.from({ length: c.cycle }, (_, i) => `<option value="${i + 1}" ${today?.day === i + 1 ? 'selected' : ''}>${c.dayNames[i] ? `${esc(c.dayNames[i])} day` : `Day ${i + 1}`}</option>`).join('')}</select><small>Change this if Atlas has the wrong day.</small></label>
        <label class="field"><span>Weekends</span><label class="check"><input type="checkbox" id="s-weekends" ${c.skipWeekends ? 'checked' : ''}><span>No school on Saturday and Sunday</span></label></label>
      </div></div>
      <h2>Bell schedule</h2>
      <div class="panel"><p class="meta">Every block in order: periods, lunch, advisory. Names must match the class table below.</p>
        <div id="bells-regular">${c.bells.regular.map(timeRow).join('')}</div>
        <button type="button" class="btn small quiet" data-add-row="bells-regular">Add a block</button></div>
      <h2>Short days</h2>
      <div class="panel"><p class="meta">Early release or half days. Leave empty if your school doesn't have them.</p>
        <div id="bells-short">${c.bells.short.map(timeRow).join('')}</div>
        <button type="button" class="btn small quiet" data-add-row="bells-short">Add a block</button>
        <label class="field" style="margin-top:14px"><span>Short-day dates</span><input type="text" id="s-short" value="${esc(c.shortDays.join(', '))}" placeholder="2026-12-23, 2027-01-29"></label></div>
      <h2>Classes</h2>
      <div class="panel" style="overflow-x:auto"><table class="cls-table"><thead><tr><th></th>${days.map((d) => `<th>${dayHead(d)}</th>`).join('')}</tr></thead>
        <tbody>${slots.map((sl) => `<tr><th>${esc(sl)}</th>${days.map((d) => `<td><input type="text" data-day="${d}" data-slot="${esc(sl)}" value="${esc(c.classes[d]?.[sl] || '')}" placeholder="Free"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <h2>No-school days</h2>
      <div class="panel"><label class="field"><span>Dates with no school</span><textarea id="s-off" placeholder="2026-12-24, 2026-12-25">${esc(c.noSchool.join(', '))}</textarea><small>Comma-separated, as YYYY-MM-DD. Or just tell Atlas above, like "winter break Dec 24 to Jan 1".</small></label></div>
      <div class="savebar row"><button class="btn big" id="school-save">Save schedule</button><button class="btn danger" id="school-clear">Remove schedule</button></div>`;
    }
    const preview = today
      ? `<div class="panel"><h3>${today.school ? `Today${today.label ? `: ${esc(today.label)}` : ''}` : 'No school today'}</h3>
          ${today.school ? `<ul class="ruled">${today.blocks.map((b) => `<li class="row" style="justify-content:space-between"><span><strong>${esc(b.cls || b.name)}</strong>${b.cls ? ` <span class="meta">${esc(b.name)}</span>` : ''}</span><span class="meta">${esc(b.startLabel)} to ${esc(b.endLabel)}</span></li>`).join('')}</ul>` : ''}</div>`
      : '';
    return `<h1>School Schedule</h1>
      <p class="lede">Atlas shows what period it is and how many minutes are left right in the toolbar, plus your classes and homework in the School tab of the panel.</p>
      <div class="panel"><h3>${c ? 'Tell Atlas what changed' : 'Describe your schedule'}</h3>
        <p class="meta">Write it the way you'd explain it to a friend: how many periods, A/B or rotating days, start and end times, lunch, your classes, short days, breaks.</p>
        <textarea id="s-text" style="min-height:140px" placeholder="We have A/B days. Period 1 is 7:45 to 8:35, period 2 8:40 to 9:30... Lunch is 11:20 to 11:50. A days: Bio, Precalc, English, US History. B days: Chem, Spanish, Gym, CS. Today is a B day. No school Dec 24 to Jan 1.">${esc(r.setupText || '')}</textarea>
        <div class="row" style="margin-top:10px"><button class="btn" id="school-ai">${c ? 'Update with Atlas' : 'Set it up with Atlas'}</button><span class="meta">Then check the tables below.</span></div></div>
      ${preview}
      ${editor}`;
  }

  function collectSchool() {
    const rows = (id) => $$(`#${id} .bell-row`).map((r) => ({ name: $('.b-name', r).value.trim(), start: $('.b-start', r).value, end: $('.b-end', r).value })).filter((b) => b.name);
    const cycle = Math.max(1, Math.min(10, parseInt($('#s-cycle').value, 10) || 1));
    const classes = {};
    for (const inp of $$('.cls-table input')) {
      if (!inp.value.trim()) continue;
      (classes[inp.dataset.day] ||= {})[inp.dataset.slot] = inp.value.trim();
    }
    const list = (v) => v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    return {
      cycle,
      anchor: { date: localDate(), day: Number($('#s-today').value) || 1 },
      dayNames: $('#s-names').value.split(',').map((x) => x.trim()).filter(Boolean),
      skipWeekends: $('#s-weekends').checked,
      bells: { regular: rows('bells-regular'), short: rows('bells-short') },
      shortDays: list($('#s-short').value),
      noSchool: list($('#s-off').value),
      classes,
    };
  }

  // ---------- bookmarks ----------

  function viewBookmarks() {
    const q = (S.params.get('q') || '').toLowerCase();
    const list = D().browser.bookmarks.filter((b) => !q || `${b.title} ${b.url}`.toLowerCase().includes(q));
    const sync = D().browser.sync || {};
    return `<h1>Bookmarks</h1>
      <div class="panel"><div class="row" style="justify-content:space-between">
        <div><strong>Chrome sync</strong>
        <div class="meta">${sync.enabled === false ? 'Off.' : sync.error ? `<span class="err">${esc(sync.error)}</span>` : sync.lastSync ? `${sync.count} bookmarks from ${esc(sync.email || sync.profileName)}, updated ${esc(fmtStamp(sync.lastSync))}. Checks every hour.` : 'Syncing your personal Chrome bookmarks…'}</div></div>
        <div class="row"><button class="btn small quiet" id="sync-now">Sync now</button><button class="btn small quiet" id="sync-toggle">${sync.enabled === false ? 'Turn on' : 'Turn off'}</button></div></div></div>
      <details class="panel"><summary>Import from Edge or Brave</summary><p class="meta" style="margin-top:8px">Only personal profiles show up. School and work profiles are left out.</p><div id="import-list">Looking…</div></details>
      <div class="row" style="margin-top:18px"><input type="search" id="bm-search" placeholder="Search bookmarks" value="${esc(S.params.get('q') || '')}" style="max-width:320px"><span class="muted">${D().browser.bookmarks.length} saved</span></div>
      <div style="margin-top:8px">${list.slice(0, 600).map((b) => `<div class="link-row">${fav(b.url)}<a href="${esc(b.url)}" data-go="${esc(b.url)}"><b>${esc(b.title)}</b><small>${esc(b.folder?.length ? `${b.folder.join(' / ')} · ` : '')}${esc(b.url)}</small></a>
        <span class="acts">${b.source === 'chrome-sync' ? `<span class="meta" title="Synced from Chrome">Chrome</span>` : `<button class="ib" data-del-bm="${b.id}" title="Delete" aria-label="Delete">${icon('trash')}</button>`}</span></div>`).join('') || '<p class="muted">No bookmarks yet. Press ⌘D on any page.</p>'}</div>`;
  }

  async function loadImporters() {
    const box = $('#import-list');
    if (!box) return;
    try {
      const all = await api('GET', '/api/import/profiles');
      box.innerHTML = Object.entries(all).filter(([id]) => id !== 'chrome').map(([id, b]) => {
        if (!b.installed) return `<p class="muted">${esc(b.name)}: not installed on this Mac.</p>`;
        if (!b.profiles.length) return `<p class="muted">${esc(b.name)}: no personal profiles with bookmarks.</p>`;
        return b.profiles.map((p) => `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)">
          <span><strong>${esc(b.name)}</strong> ${esc(p.name)}${p.email ? ` <span class="meta">${esc(p.email)}</span>` : ''}</span>
          <button class="btn small" data-import="${id}" data-profile="${esc(p.folder)}">Import</button></div>`).join('');
      }).join('');
    } catch (e) {
      box.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  }

  // ---------- downloads ----------

  async function viewDownloads() {
    const d = await api('GET', '/api/downloads');
    const size = (n) => (!n ? '' : n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
    const rows = d.recent.map((x) => {
      const live = x.state === 'progressing';
      const pct = x.total ? Math.round((x.received / x.total) * 100) : 0;
      const status = live ? `${pct}% of ${size(x.total) || '?'}` : x.state === 'completed' ? `${size(x.total)} · ${fmtStamp(x.finishedAt || x.startedAt)}` : x.state === 'cancelled' ? 'Cancelled' : 'Failed';
      return `<div class="link-row">${fav(x.url)}
        <div class="name"><b>${esc(x.name)}</b><small>${esc(status)} · ${esc(host(x.url))}</small>${live ? `<div class="progress"><i style="width:${pct}%"></i></div>` : ''}</div>
        <span class="acts">${live
          ? `<button class="ib" data-dl-cancel="${x.id}" title="Cancel" aria-label="Cancel">${icon('close')}</button>`
          : x.state === 'completed'
            ? `<button class="ib" data-dl-open="${x.id}" title="Open" aria-label="Open">${icon('external')}</button><button class="ib" data-dl-show="${x.id}" title="Show in Finder" aria-label="Show in Finder">${icon('folder')}</button>`
            : ''}</span></div>`;
    });
    return `<div class="report-head"><h1>Downloads</h1>${d.recent.length ? '<button class="btn small quiet" id="dl-clear">Clear list</button>' : ''}</div>
      <p class="lede">Files save to your Downloads folder. ⌥⌘L opens this page.</p>
      <div style="margin-top:14px">${rows.join('') || '<p class="muted">Nothing downloaded yet.</p>'}</div>`;
  }

  // ---------- history ----------

  async function viewHistory() {
    const q = (S.params.get('q') || '').toLowerCase();
    const all = await api('GET', '/api/history');
    const list = all.filter((h) => !q || `${h.title} ${h.url}`.toLowerCase().includes(q));
    const byDay = {};
    for (const h of list) (byDay[localDate(new Date(h.at))] ||= []).push(h);
    return `<div class="report-head"><h1>History</h1><button class="btn quiet" id="clear-history">Clear history</button></div>
      <input type="search" id="hist-search" placeholder="Search history" value="${esc(S.params.get('q') || '')}" style="max-width:360px;margin-top:18px">
      ${Object.keys(byDay).map((d) => `<div class="day-head">${esc(fmtDay(d))}</div>${byDay[d].map((h) => `<div class="link-row">${fav(h.url)}<a href="${esc(h.url)}" data-go="${esc(h.url)}"><b>${esc(h.title)}</b><small>${esc(h.url)}</small></a>
        <span class="meta">${new Date(h.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div>`).join('')}`).join('') || '<p class="muted" style="margin-top:20px">Nothing here yet.</p>'}`;
  }

  // ---------- settings ----------

  async function viewSettings() {
    const [aiCfg, g, upd] = await Promise.all([api('GET', '/api/ai'), api('GET', '/api/google'), api('GET', '/api/update')]);
    S.update = upd;
    const s = D().settings;
    const b = D().browser;
    const app = S.state.app;
    const ad = S.state.adblock;
    const st = aiCfg.status;
    return `<h1>Settings</h1>

      <h2>Your assistant</h2>
      <form id="assistant-form" class="panel">
        <div class="grid2">
          <label class="field"><span>Assistant's name</span><input type="text" name="coachName" value="${esc(s.coachName)}"></label>
          <label class="field"><span>Your name</span><input type="text" name="userName" value="${esc(s.userName)}"></label>
        </div>
        <div class="field"><span style="display:block;font-weight:600;font-size:.9rem;margin-bottom:6px">How it talks to you</span>
          <div class="seg">${[['direct', 'Straight'], ['encouraging', 'Encouraging'], ['tough', 'Tough coach']].map(([v, l]) => `<label><input type="radio" name="tone" value="${v}" ${s.tone === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <button class="btn" type="submit">Save</button>
      </form>

      <h2>AI</h2>
      <div class="panel">
        <div class="row" style="justify-content:space-between">
          <div><strong>Apple Intelligence</strong>
            <div class="meta ${aiCfg.provider === 'apple' && !st.ready ? 'err' : ''}">${aiCfg.provider === 'apple' ? esc(st.message) : 'Not in use. Atlas is using another AI below.'}</div></div>
          <div class="row">
            ${st.apple === 'needs-tools' ? '<button class="btn small" id="apple-tools">Install Apple\'s tools</button>' : ''}
            <button class="btn small quiet" id="apple-retry">Check again</button>
          </div>
        </div>
        <p class="meta" style="margin:8px 0 0">Runs on this Mac: free, private, nothing leaves your computer. It's a small model, so long pages and big reports get trimmed to fit.</p>
      </div>
      <details class="panel" ${aiCfg.provider === 'apple' ? '' : 'open'}><summary>Other AI (optional)</summary>
      <form id="ai-form" style="margin-top:12px">
        <div class="seg" style="margin-bottom:12px">
          <label><input type="radio" name="provider" value="apple" ${aiCfg.provider === 'apple' ? 'checked' : ''}><span>Apple Intelligence</span></label>
          <label><input type="radio" name="provider" value="anthropic" ${aiCfg.provider === 'anthropic' ? 'checked' : ''}><span>Claude API</span></label>
          <label><input type="radio" name="provider" value="ollama" ${aiCfg.provider === 'ollama' ? 'checked' : ''}><span>Ollama</span></label>
        </div>
        <div id="cfg-anthropic" ${aiCfg.provider === 'anthropic' ? '' : 'hidden'}>
          <label class="field"><span>Claude API key</span><input type="password" name="anthropicKey" placeholder="${aiCfg.anthropicKey ? `Saved (${esc(aiCfg.anthropicKey)}). Paste a new one to replace it.` : 'sk-ant-…'}" autocomplete="off">
            <small>Get one at console.anthropic.com under API keys. It's stored encrypted in your Mac's Keychain and only sent to Anthropic.</small></label>
          <div class="grid2">
            <label class="field"><span>Model for chat, reports and plans</span><select name="anthropicModel">${aiCfg.anthropicModels.map((m) => `<option ${m === aiCfg.anthropicModel ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            <label class="field"><span>Model for search summaries</span><select name="summaryModel">${aiCfg.anthropicModels.map((m) => `<option ${m === aiCfg.summaryModel ? 'selected' : ''}>${m}</option>`).join('')}</select><small>Runs on every search, so the cheapest one is the default.</small></label>
          </div>
        </div>
        <div id="cfg-ollama" ${aiCfg.provider === 'ollama' ? '' : 'hidden'}>
          <p class="muted">Install Ollama from ollama.com, then in Terminal run <code>ollama pull qwen3.5:9b</code> (or <code>qwen3.5:4b</code> on an 8 GB Mac). Free and private, but slower and not as sharp as Claude.</p>
          <div class="grid2">
            <label class="field"><span>Ollama address</span><input type="url" name="ollamaUrl" value="${esc(aiCfg.ollamaUrl)}"></label>
            <label class="field"><span>Model</span><select name="ollamaModel" id="ollama-models"><option value="">Pick automatically</option>${aiCfg.ollamaModel ? `<option selected>${esc(aiCfg.ollamaModel)}</option>` : ''}</select></label>
          </div>
        </div>
        <div class="row"><button class="btn" type="submit">Save</button><button class="btn quiet" type="button" id="ai-test">Test it</button></div>
      </form></details>

      <h2>Google Calendar</h2>
      <div class="panel" id="google-box">
        ${g.connected
          ? `<p>✓ Connected as <strong>${esc(g.email)}</strong>. Atlas can read your calendar and add or change events when you confirm.${g.gmail ? ' Email Assistant can read your inbox and send the replies you approve.' : ''}</p>
             ${g.gmail ? '' : '<p class="err">Email Assistant is off because Gmail wasn\'t allowed. Disconnect, then connect again and allow Gmail.</p>'}
             <button class="btn quiet" id="g-disconnect">Disconnect</button>`
          : `<p>Atlas signs in with your <strong>personal</strong> Google account. School and work accounts are refused.</p>
             <details ${g.configured ? '' : 'open'}><summary><strong>One-time setup (about 10 minutes)</strong></summary>
             <ol style="margin:10px 0 14px;padding-left:1.3em;line-height:1.7">
               <li>Go to <a href="#" data-go="https://console.cloud.google.com/projectcreate">console.cloud.google.com</a> while signed in to your personal Gmail and create a project called Atlas.</li>
               <li>In APIs &amp; Services, open Library and enable <strong>Google Calendar API</strong> and <strong>Gmail API</strong>.</li>
               <li>Open OAuth consent screen (Google Auth Platform). Choose External, app name Atlas, your Gmail for the emails, and add yourself as a test user.</li>
               <li>Under Audience, click Publish app so the sign-in doesn't expire every 7 days. You'll see "Google hasn't verified this app" when you connect; that's expected for a personal app. Click Advanced, then Go to Atlas.</li>
               <li>Open Clients, click Create client, pick <strong>Desktop app</strong>, name it Atlas, and copy the Client ID and Client secret here.</li>
             </ol></details>
             <form id="google-form">
               <div class="grid2">
                 <label class="field"><span>Client ID</span><input type="text" name="clientId" value="${esc(g.clientId)}" placeholder="…apps.googleusercontent.com"></label>
                 <label class="field"><span>Client secret</span><input type="password" name="clientSecret" placeholder="${g.configured ? 'Saved' : 'GOCSPX-…'}" autocomplete="off"></label>
               </div>
               <div class="row"><button class="btn quiet" type="submit">Save</button><button class="btn" type="button" id="g-connect" ${g.configured ? '' : 'disabled'}>Connect Google Calendar</button></div>
               <p class="meta" style="margin-top:8px">Connecting opens Google's sign-in in your regular browser. Pick your personal account.</p>
             </form>`}
      </div>

      <h2>Browser</h2>
      <form id="browser-form" class="panel">
        <label class="field"><span>Search engine</span><select name="searchEngine" style="max-width:280px">${[['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['bing', 'Bing'], ['brave', 'Brave Search']].map(([v, l]) => `<option value="${v}" ${b.searchEngine === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" name="summaries" ${b.summaries.enabled ? 'checked' : ''}><span>AI summary on top of every search</span></label>
        <label class="check"><input type="checkbox" name="adblock" ${ad.enabled ? 'checked' : ''}><span>Block ads and trackers${ad.ready ? `. ${ad.total} blocked since Atlas opened.` : ad.error ? `. ${esc(ad.error)}` : '. Loading lists…'}</span></label>
        ${ad.allow.length ? `<p class="meta">Ads allowed on: ${ad.allow.map((h) => `${esc(h)} <button type="button" class="btn link" data-unallow="${esc(h)}">block again</button>`).join(', ')}</p>` : ''}
        <label class="check"><input type="checkbox" name="openAtLogin" ${app.openAtLogin ? 'checked' : ''}><span>Open Atlas when I log in (so reminders always fire)</span></label>
        <div class="row" style="margin-top:12px"><button class="btn" type="submit">Save</button>
          ${app.isDefaultBrowser ? '<span class="muted">Atlas is your default browser.</span>' : '<button type="button" class="btn quiet" id="make-default">Make Atlas my default browser</button>'}</div>
      </form>

      <h2>Updates</h2>
      <div class="panel" id="update-box">${(() => {
        const u = S.update || {};
        const line = { ready: `Atlas ${esc(u.latest)} is downloaded and installs when you quit.`, current: "You're on the latest version.", downloading: `Downloading Atlas ${esc(u.latest)}…`, checking: 'Checking…', error: esc(u.error || 'The last check failed.') }[u.status] || 'Atlas checks programsforyou.com for new versions every few hours and installs them on its own.';
        return `<p>${line}</p><p class="meta">You're on Atlas ${esc(app.version)}.${u.checkedAt ? ` Last checked ${esc(fmtStamp(u.checkedAt))}.` : ''}</p><button class="btn quiet" id="update-check">Check now</button>`;
      })()}</div>

      <h2>Your data</h2>
      <div class="panel"><p class="muted">Everything stays on this Mac in <code>${esc(app.dataDir)}</code>. Atlas makes a backup copy each day.</p>
        <button class="btn quiet" id="export">Save a backup file</button>
        <p class="meta" style="margin-top:12px">Atlas ${esc(app.version)}, Chromium ${esc(app.chrome)}</p></div>`;
  }

  async function fillOllamaModels() {
    const sel = $('#ollama-models');
    if (!sel) return;
    try {
      const { models } = await api('GET', '/api/ollama/models');
      const cur = sel.value;
      sel.innerHTML = `<option value="">Pick automatically</option>${models.map((m) => `<option ${m === cur ? 'selected' : ''}>${esc(m)}</option>`).join('')}`;
    } catch {}
  }

  // ---------- error page ----------

  function viewError() {
    const url = S.params.get('url') || '';
    const desc = S.params.get('desc') || '';
    const code = S.params.get('code');
    const friendly = {
      ERR_NAME_NOT_RESOLVED: "That address doesn't exist, or you're offline.",
      ERR_INTERNET_DISCONNECTED: "You're offline.",
      ERR_CONNECTION_REFUSED: 'The site refused to connect.',
      ERR_CONNECTION_TIMED_OUT: 'The site took too long to answer.',
      ERR_CERT_AUTHORITY_INVALID: "This site's security certificate isn't trusted.",
      ERR_BLOCKED_BY_CLIENT: 'Atlas blocked this because it is a known ad or tracker.',
    };
    return `<div class="errpage"><div class="face">${icon('info')}</div><h1>This page didn't load</h1>
      <p class="lede">${esc(friendly[desc] || (code === 'crash' ? 'The page crashed.' : desc || 'Something went wrong.'))}</p>
      <p><code>${esc(url)}</code></p>
      <div class="row" style="margin-top:20px"><button class="btn" data-go="${esc(url)}">Try again</button>
      <button class="btn quiet" data-search="${esc(url)}">Search Google for it</button></div></div>`;
  }

  // ---------- router ----------

  const VIEWS = { start: viewStart, report: viewReport, goals: viewGoals, ratings: viewRatings, log: viewLog, memory: viewMemory, pfy: viewPfy, school: viewSchool, bookmarks: viewBookmarks, downloads: viewDownloads, history: viewHistory, settings: viewSettings, error: viewError };
  const TITLES = { start: 'New tab', report: 'Scouting report', goals: 'Goals', ratings: 'Ratings', log: 'Log', memory: 'Memory', pfy: 'Programs For You', school: 'School Schedule', bookmarks: 'Bookmarks', downloads: 'Downloads', history: 'History', settings: 'Settings', error: 'Page didn\'t load' };

  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, query] = h.split('?');
    S.route = VIEWS[path] ? path : 'start';
    S.params = new URLSearchParams(query || '');
  }

  let renderSeq = 0;
  async function render() {
    if (!S.state) return;
    const seq = ++renderSeq;
    document.body.classList.toggle('bare', S.route === 'start' || S.route === 'error');
    document.title = TITLES[S.route];
    $$('.top [data-route]').forEach((a) => (a.removeAttribute('aria-current'), a.dataset.route === S.route && a.setAttribute('aria-current', 'page')));
    let html;
    try {
      html = await VIEWS[S.route]();
    } catch (e) {
      html = `<p class="err">${esc(e.message)}</p>`;
    }
    if (seq !== renderSeq) return;
    const y = window.scrollY;
    main.innerHTML = html;
    window.scrollTo(0, S.keepScroll ? y : 0);
    S.keepScroll = false;
    if (S.route === 'bookmarks') loadImporters();
    if (S.route === 'settings') fillOllamaModels();
  }

  const rerender = () => {
    S.keepScroll = true;
    return refresh();
  };

  window.addEventListener('hashchange', () => {
    parseRoute();
    render();
  });
  window.atlas.onChanged(() => {
    if (!S.busy && !main.contains(document.activeElement)) rerender();
  });

  // ---------- events ----------

  main.addEventListener('click', async (e) => {
    const el = e.target.closest('button, a, [data-edit-app]');
    if (!el) return;
    const d = el.dataset;
    try {
      if (d.go) {
        e.preventDefault();
        return window.atlas.open(d.go, e.metaKey);
      }
      if (d.search) return window.atlas.open(d.search);
      if (el.id === 'run-report') {
        const r = await aiAction(el, 'Scouting you…', () => api('POST', '/api/analyze'));
        if (r) {
          S.reportId = r.id;
          rerender();
        }
        return;
      }
      if (d.addGoal) {
        const report = D().analyses.find((r) => r.id === S.reportId) || D().analyses[0];
        const g = report.goals.find((x) => x.id === d.addGoal);
        await api('POST', '/api/goals', g);
        toast('Goal added. Make a plan for it on the Goals page.');
        return rerender();
      }
      if (d.plan) {
        const r = await aiAction(el, 'Planning…', () => api('POST', `/api/goals/${d.plan}/plan`));
        if (r) {
          toast('Plan ready');
          rerender();
        }
        return;
      }
      if (d.status) {
        await api('PATCH', `/api/goals/${d.status}`, { status: d.to });
        return rerender();
      }
      if (d.delGoal && confirm('Delete this goal and its plan?')) {
        await api('DELETE', `/api/goals/${d.delGoal}`);
        return rerender();
      }
      if (d.delLog) {
        await api('DELETE', `/api/logs/${d.delLog}`);
        return rerender();
      }
      if (d.delMem) {
        await api('DELETE', `/api/memory/${d.delMem}`);
        return rerender();
      }
      if (d.editMem) {
        const m = D().memory.find((x) => x.id === d.editMem);
        const text = prompt('Edit memory', m.text);
        if (text && text.trim()) {
          await api('PATCH', `/api/memory/${m.id}`, { text });
          rerender();
        }
        return;
      }
      if (d.editApp) {
        location.hash = `#/pfy?edit=${d.editApp}`;
        return setTimeout(() => $('#app-form')?.scrollIntoView({ behavior: 'smooth' }), 50);
      }
      if (d.delApp && confirm('Remove this person from the pipeline?')) {
        await api('DELETE', `/api/pfy/applicants/${d.delApp}`);
        location.hash = '#/pfy';
        return;
      }
      if (el.id === 'pfy-check') {
        const r = await aiAction(el, 'Checking…', () => api('POST', '/api/pfy/check'));
        if (r) {
          toast(r.up ? 'Site is up' : 'Site is down', !r.up);
          rerender();
        }
        return;
      }
      if (d.delBm) {
        await api('DELETE', `/api/bookmarks/${d.delBm}`);
        return rerender();
      }
      if (d.import) {
        el.disabled = true;
        const r = await api('POST', '/api/import', { browser: d.import, profile: d.profile });
        toast(`Imported ${r.added} bookmarks${r.skipped ? `, ${r.skipped} were already here` : ''}`);
        return rerender();
      }
      if (el.id === 'clear-history' && confirm('Clear all browsing history in Atlas?')) {
        await api('DELETE', '/api/history');
        return render();
      }
      if (el.id === 'ai-test') {
        const r = await aiAction(el, 'Testing…', () => api('POST', '/api/ai/test'));
        if (r) toast(`It works. The AI said: ${r.reply}`);
        return;
      }
      if (el.id === 'g-connect') {
        const r = await aiAction(el, 'Waiting for Google…', () => api('POST', '/api/google/connect'));
        if (r) {
          toast(`Connected as ${r.email}`);
          rerender();
        }
        return;
      }
      if (el.id === 'g-disconnect') {
        await api('POST', '/api/google/disconnect');
        toast('Google Calendar disconnected');
        return rerender();
      }
      if (el.id === 'make-default') {
        await api('POST', '/api/browser/default');
        toast('macOS will ask you to confirm.');
        return;
      }
      if (d.unallow) {
        await api('POST', '/api/browser/allow', { host: d.unallow, allow: false });
        return rerender();
      }
      if (el.id === 'export') {
        const r = await api('POST', '/api/export');
        if (r.saved) toast('Backup saved');
        return;
      }
      if (el.id === 'school-ai') {
        const text = $('#s-text').value.trim();
        if (!text) return toast('Describe your schedule first.', true);
        const r = await aiAction(el, 'Building your schedule…', () => api('POST', '/api/school/setup', { text }));
        if (r) {
          toast('Schedule saved. Check it below.');
          rerender();
        }
        return;
      }
      if (el.id === 'school-save') {
        await api('PUT', '/api/school', { config: collectSchool() });
        toast('Schedule saved');
        return rerender();
      }
      if (el.id === 'school-clear' && confirm('Remove your school schedule?')) {
        await api('DELETE', '/api/school');
        return rerender();
      }
      if (d.addRow) {
        const box = document.getElementById(d.addRow);
        box.insertAdjacentHTML('beforeend', `<div class="row bell-row" style="margin-bottom:6px"><input type="text" class="b-name" placeholder="Period" style="flex:2;min-width:120px"><input type="time" class="b-start" style="flex:1;width:auto"><input type="time" class="b-end" style="flex:1;width:auto"><button type="button" class="btn danger small" data-del-row>Remove</button></div>`);
        return box.lastElementChild.querySelector('input').focus();
      }
      if (d.delRow !== undefined) return el.closest('.bell-row').remove();
      if (el.id === 'apple-retry') {
        const r = await aiAction(el, 'Checking…', () => api('POST', '/api/apple/retry'));
        if (r) toast(r.message, r.status !== 'ready');
        return rerender();
      }
      if (el.id === 'apple-tools') {
        await api('POST', '/api/apple/install-tools');
        toast("Apple's installer is opening. When it finishes, click Check again.");
        return;
      }
      if (el.id === 'sync-now') {
        const r = await aiAction(el, 'Syncing…', () => api('POST', '/api/bookmarks/sync', {}));
        if (r) toast(r.error || `Synced ${r.count} bookmarks`, Boolean(r.error));
        return rerender();
      }
      if (el.id === 'sync-toggle') {
        const on = D().browser.sync?.enabled === false;
        await api('POST', '/api/bookmarks/sync', { enabled: on });
        return rerender();
      }
      if (d.dlOpen) {
        await api('POST', `/api/downloads/${d.dlOpen}/open`);
        return;
      }
      if (d.dlShow) {
        await api('POST', `/api/downloads/${d.dlShow}/show`);
        return;
      }
      if (d.dlCancel) {
        await api('POST', `/api/downloads/${d.dlCancel}/cancel`);
        return setTimeout(render, 400);
      }
      if (el.id === 'dl-clear') {
        await api('DELETE', '/api/downloads');
        return render();
      }
      if (el.id === 'update-check') {
        const r = await aiAction(el, 'Checking…', () => api('POST', '/api/update/check'));
        if (r) toast(r.status === 'ready' ? `Atlas ${r.latest} downloaded. It installs when you quit.` : r.status === 'current' ? "You're on the latest version." : r.error || r.status, r.status === 'error');
        return rerender();
      }
      if (d.rate) {
        $$('button', el.parentElement).forEach((b) => b.setAttribute('aria-pressed', String(b === el && b.getAttribute('aria-pressed') !== 'true')));
        return;
      }
      if (d.removeArea !== undefined) return el.closest('.rate-row').remove();
      if (el.id === 'add-area') {
        $('#areas').insertAdjacentHTML('beforeend', areaRow({ id: '', name: '', rating: null, notes: '' }));
        return $('#areas .rate-row:last-child .area-name').focus();
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  main.addEventListener('change', async (e) => {
    const t = e.target;
    try {
      if (t.dataset.task) {
        await api('PATCH', `/api/goals/${t.dataset.goal}/tasks/${t.dataset.task}`, { done: t.checked });
        return rerender();
      }
      if (t.id === 'pick-report') {
        S.reportId = t.value;
        return render();
      }
      if (t.name === 'provider') {
        $('#cfg-anthropic').hidden = t.value !== 'anthropic';
        $('#cfg-ollama').hidden = t.value !== 'ollama';
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  main.addEventListener('input', (e) => {
    if (e.target.id === 'bm-search' || e.target.id === 'hist-search') {
      clearTimeout(S.searchTimer);
      S.searchTimer = setTimeout(() => {
        const q = e.target.value;
        history.replaceState(null, '', `#/${S.route}${q ? `?q=${encodeURIComponent(q)}` : ''}`);
        S.params = new URLSearchParams(q ? `q=${q}` : '');
        S.keepScroll = true;
        render().then(() => {
          const box = $(`#${e.target.id}`);
          box.focus();
          box.setSelectionRange(box.value.length, box.value.length);
        });
      }, 200);
    }
  });

  main.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const data = Object.fromEntries(new FormData(f));
    try {
      switch (f.id) {
        case 'start-search':
          if (data.q.trim()) window.atlas.open(data.q.trim());
          return;
        case 'goal-form':
          await api('POST', '/api/goals', data);
          toast('Goal added');
          return rerender();
        case 'ratings-form': {
          const areas = $$('.rate-row', f).map((row) => ({
            id: row.dataset.id || undefined,
            name: $('.area-name', row).value,
            rating: Number($('[aria-pressed="true"]', row)?.dataset.rate) || null,
            notes: $('.notes', row).value,
          }));
          await api('PUT', '/api/areas', { areas });
          await api('PUT', '/api/settings', { userName: data.userName, about: data.about });
          toast('Ratings saved');
          return rerender();
        }
        case 'log-form':
          await api('POST', '/api/logs', data);
          toast('Entry saved');
          return rerender();
        case 'memory-form':
          await api('POST', '/api/memory', data);
          return rerender();
        case 'app-form':
          if (data.id) await api('PATCH', `/api/pfy/applicants/${data.id}`, data);
          else await api('POST', '/api/pfy/applicants', data);
          toast(data.id ? 'Saved' : 'Added to the pipeline');
          location.hash = '#/pfy';
          return rerender();
        case 'assistant-form':
          await api('PUT', '/api/settings', data);
          toast('Saved');
          return rerender();
        case 'ai-form': {
          const body = { provider: data.provider };
          if (data.provider === 'anthropic') Object.assign(body, { anthropicKey: data.anthropicKey, anthropicModel: data.anthropicModel, summaryModel: data.summaryModel });
          else if (data.provider === 'ollama') Object.assign(body, { ollamaUrl: data.ollamaUrl, ollamaModel: data.ollamaModel });
          const r = await api('PUT', '/api/ai', body);
          toast(r.status.ready ? 'Saved. Atlas is ready.' : r.status.message, !r.status.ready);
          return rerender();
        }
        case 'google-form':
          await api('PUT', '/api/google', data);
          toast('Saved. Now click Connect Google Calendar.');
          return rerender();
        case 'browser-form':
          await api('PUT', '/api/browser', { searchEngine: data.searchEngine, summaries: Boolean(data.summaries), adblock: Boolean(data.adblock), openAtLogin: Boolean(data.openAtLogin) });
          toast('Saved');
          return rerender();
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  parseRoute();
  refresh().catch((e) => (main.innerHTML = `<p class="err">${esc(e.message)}</p>`));
})();
