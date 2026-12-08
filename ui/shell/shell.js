// The browser frame: tabs, toolbar, AI search summary and the Atlas side panel.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = { tabs: [], activeId: null, panelOpen: true, view: 'today', state: null, ai: null, today: null, busy: false, focusTried: '', collapsed: false };

  async function api(method, path, body) {
    const r = await shell.invoke('api', method, path, body);
    if (!r || !r.ok) throw new Error(r?.error || 'Something went wrong');
    return r.data;
  }

  // Small, safe markdown: paragraphs, lists, bold, links.
  function md(text) {
    const lines = esc(text).split('\n');
    let html = '';
    let list = null;
    const inline = (s) => s
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" data-link="$2">$1</a>');
    for (const raw of lines) {
      const line = raw.trimEnd();
      const ul = line.match(/^\s*[-*•]\s+(.*)/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
      if (ul || ol) {
        const kind = ul ? 'ul' : 'ol';
        if (list !== kind) {
          if (list) html += `</${list}>`;
          html += `<${kind}>`;
          list = kind;
        }
        html += `<li>${inline((ul || ol)[1])}</li>`;
        continue;
      }
      if (list) {
        html += `</${list}>`;
        list = null;
      }
      if (line.trim()) html += `<p>${inline(line)}</p>`;
    }
    if (list) html += `</${list}>`;
    return html;
  }

  // ---------- tabs ----------

  const active = () => S.tabs.find((t) => t.id === S.activeId);

  function favicon(t) {
    if (t.internal) return `<span class="fav atlas">${icon('atlas')}</span>`;
    if (t.favicon) return `<span class="fav"><img src="${esc(t.favicon)}" alt="" onerror="this.parentNode.className='fav letter';this.parentNode.textContent='${esc((hostOf(t.url)[0] || '•').toUpperCase())}'"></span>`;
    return `<span class="fav letter">${esc((hostOf(t.url)[0] || '•').toUpperCase())}</span>`;
  }

  function hostOf(u) {
    try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; }
  }

  function renderTabs() {
    $('#tabs').innerHTML = S.tabs.map((t) => `
      <div class="tab ${t.id === S.activeId ? 'active' : ''} ${t.loading ? 'loading' : ''}" role="tab" draggable="true"
           aria-selected="${t.id === S.activeId}" data-id="${t.id}" title="${esc(t.title)}">
        ${favicon(t)}<span class="title">${esc(t.title)}</span>
        <button class="x" data-close="${t.id}" aria-label="Close tab">${icon('close')}</button>
      </div>`).join('');
  }

  let lastUrl = '';
  function renderToolbar() {
    const t = active();
    if (!t) return;
    $('#back').disabled = !t.canGoBack;
    $('#forward').disabled = !t.canGoForward;
    document.querySelector('.toolbar').classList.toggle('loading', t.loading);
    const addr = $('#addr');
    if (document.activeElement !== addr) addr.value = t.display;
    $('#site-icon').innerHTML = /^https:/.test(t.url) ? icon('lock') : /^http:/.test(t.url) ? icon('info') : '';
    $('#site-icon').classList.toggle('warn', /^http:/.test(t.url));
    $('#site-icon').title = /^http:/.test(t.url) ? 'Not secure' : /^https:/.test(t.url) ? 'Secure connection' : '';
    renderShield(t.blocked);
    $('#use-page-label').textContent = t.internal ? 'Use this page' : `Use this page: ${t.title}`;
    if (t.url !== lastUrl) {
      lastUrl = t.url;
      shell.invoke('bookmark:is', t.url).then((on) => $('#star').setAttribute('aria-pressed', String(Boolean(on))));
      $('#star').hidden = !/^https?:/.test(t.url);
    }
    renderSummary();
  }

  function renderShield(n) {
    const on = S.state?.adblock?.enabled !== false;
    $('#shield').classList.toggle('off', !on);
    $('#shield-count').textContent = on ? String(n || 0) : 'off';
    $('#shield').title = on ? `${n || 0} ads and trackers blocked on this page` : 'Ad blocker is off';
  }

  shell.on('tabs', (st) => {
    S.tabs = st.tabs;
    S.activeId = st.activeId;
    renderTabs();
    renderToolbar();
  });

  shell.on('blocked', ({ tabId, count }) => {
    const t = S.tabs.find((x) => x.id === tabId);
    if (t) t.blocked = count;
    if (tabId === S.activeId) renderShield(count);
  });

  $('#tabs').addEventListener('mousedown', (e) => {
    const close = e.target.closest('[data-close]');
    const tab = e.target.closest('.tab');
    if (!tab) return;
    if (e.button === 1 || close) {
      e.preventDefault();
      return shell.invoke('tab:close', Number(tab.dataset.id));
    }
    if (e.button === 0) shell.invoke('tab:activate', Number(tab.dataset.id));
  });
  $('#tabs').addEventListener('contextmenu', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) shell.invoke('tab:menu', Number(tab.dataset.id));
  });
  $('#tabs').addEventListener('dblclick', (e) => {
    if (!e.target.closest('.tab')) shell.invoke('tab:new');
  });
  let dragId = null;
  $('#tabs').addEventListener('dragstart', (e) => {
    const tab = e.target.closest('.tab');
    dragId = Number(tab?.dataset.id);
    tab?.classList.add('dragging');
  });
  $('#tabs').addEventListener('dragover', (e) => e.preventDefault());
  $('#tabs').addEventListener('drop', (e) => {
    e.preventDefault();
    const over = e.target.closest('.tab');
    if (dragId && over) shell.invoke('tab:move', dragId, S.tabs.findIndex((t) => t.id === Number(over.dataset.id)));
    dragId = null;
  });
  $('#tabs').addEventListener('dragend', () => document.querySelectorAll('.tab.dragging').forEach((t) => t.classList.remove('dragging')));

  $('#newtab').onclick = () => shell.invoke('tab:new').then(focusAddress);
  $('#back').onclick = () => shell.invoke('tab:back');
  $('#forward').onclick = () => shell.invoke('tab:forward');
  $('#reload').onclick = () => shell.invoke(active()?.loading ? 'tab:stop' : 'tab:reload');
  $('#omnibox').onsubmit = (e) => {
    e.preventDefault();
    const v = $('#addr').value.trim();
    if (!v) return;
    $('#addr').blur();
    shell.invoke('tab:navigate', v);
  };
  $('#addr').addEventListener('focus', () => setTimeout(() => $('#addr').select(), 0));
  $('#addr').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $('#addr').value = active()?.display || '';
      $('#addr').blur();
    }
  });
  function focusAddress() {
    $('#addr').focus();
    $('#addr').select();
  }
  shell.on('focus-address', focusAddress);

  const toggleBookmark = async () => {
    const r = await shell.invoke('bookmark:toggle');
    $('#star').setAttribute('aria-pressed', String(Boolean(r?.bookmarked)));
    toast(r?.bookmarked ? 'Bookmarked' : 'Bookmark removed');
  };
  $('#star').onclick = toggleBookmark;
  shell.on('bookmark:toggle', toggleBookmark);
  $('#shield').onclick = () => shell.invoke('shield:menu');
  $('#pfy').onclick = () => shell.invoke('open', 'atlas://pfy', { newTab: true });
  $('#pfy img').addEventListener('error', () => {
    $('#pfy').innerHTML = '<span style="font:700 12px/1 var(--cond)">PFY</span>';
  });

  // Keep the web page exactly over the content area.
  const content = $('#content');
  const sendLayout = () => {
    const r = content.getBoundingClientRect();
    shell.invoke('layout', { x: r.left, y: r.top, width: r.width, height: r.height });
  };
  new ResizeObserver(sendLayout).observe(content);
  window.addEventListener('resize', sendLayout);

  // ---------- AI search summary ----------

  shell.on('summary', ({ tabId, summary }) => {
    const t = S.tabs.find((x) => x.id === tabId);
    if (t) t.summary = summary;
    if (tabId === S.activeId) renderSummary();
  });

  function renderSummary() {
    const box = $('#summary');
    const s = active()?.summary;
    if (!s || s.status === 'off' || s.status === 'none') {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.classList.toggle('loading', s.status === 'loading');
    box.classList.toggle('collapsed', S.collapsed);
    $('#summary-query').textContent = s.query;
    const body = $('#summary-body');
    const sources = $('#summary-sources');
    if (s.status === 'loading') {
      body.innerHTML = '<div class="shimmer"><i></i><i></i><i></i></div>';
      sources.innerHTML = '';
    } else if (s.status === 'error') {
      body.innerHTML = `<p class="summary-note">${esc(s.error)}</p><button class="btn small quiet" id="summary-retry">Try again</button> <button class="btn small link" data-open="settings">AI settings</button>`;
      sources.innerHTML = '';
    } else {
      const byN = Object.fromEntries((s.sources || []).map((x) => [x.n, x]));
      body.innerHTML = md(s.text).replace(/\[(\d{1,2})\]/g, (m, n) => (byN[n] ? `<button class="cite" data-url="${esc(byN[n].url)}" title="${esc(byN[n].title)}">${n}</button>` : m));
      const used = new Set([...s.text.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])));
      sources.innerHTML = (s.sources || [])
        .filter((x) => used.has(x.n))
        .map((x) => `<button class="src" data-url="${esc(x.url)}" title="${esc(x.title)}"><img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOf(x.url))}&sz=32" alt=""><b>${x.n}</b><span>${esc(hostOf(x.url))}</span></button>`)
        .join('');
    }
  }

  $('#summary').addEventListener('click', (e) => {
    const link = e.target.closest('[data-url]');
    if (link) return shell.invoke('open', link.dataset.url, { newTab: e.metaKey });
    if (e.target.id === 'summary-retry') return shell.invoke('summary:retry');
  });
  $('#summary-collapse').onclick = () => {
    S.collapsed = !S.collapsed;
    renderSummary();
  };
  $('#summary-follow').onclick = () => {
    const s = active()?.summary;
    openPanel('chat');
    $('#chat-input').value = s ? `About my search "${s.query}": ` : '';
    $('#use-page').checked = true;
    $('#chat-input').focus();
  };

  // ---------- find ----------

  const showFind = () => {
    $('#findbar').hidden = false;
    $('#find-input').focus();
    $('#find-input').select();
  };
  const hideFind = () => {
    $('#findbar').hidden = true;
    $('#find-count').textContent = '';
    shell.invoke('find:stop');
  };
  shell.on('find:show', showFind);
  shell.on('find:next', ({ forward }) => {
    if ($('#findbar').hidden) return showFind();
    shell.invoke('find', $('#find-input').value, { forward, findNext: true });
  });
  $('#find-input').addEventListener('input', (e) => shell.invoke('find', e.target.value, { findNext: false }));
  $('#find-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') shell.invoke('find', e.target.value, { forward: !e.shiftKey, findNext: true });
    if (e.key === 'Escape') hideFind();
  });
  $('#find-next').onclick = () => shell.invoke('find', $('#find-input').value, { forward: true, findNext: true });
  $('#find-prev').onclick = () => shell.invoke('find', $('#find-input').value, { forward: false, findNext: true });
  $('#find-close').onclick = hideFind;
  shell.on('found', ({ matches, active: n }) => {
    $('#find-count').textContent = $('#find-input').value ? (matches ? `${n} of ${matches}` : 'No matches') : '';
  });

  // ---------- toast ----------

  let toastTimer;
  function toast(text, { action, path, bad } = {}) {
    $('#toast-text').textContent = text;
    $('#toast').classList.toggle('bad', Boolean(bad));
    const btn = $('#toast-action');
    btn.hidden = !action;
    if (action) {
      btn.textContent = action;
      btn.onclick = () => shell.invoke('show-file', path);
    }
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('#toast').hidden = true), 5000);
  }
  shell.on('toast', (t) => toast(t.text, t));

  // ---------- panel ----------

  function setPanel(open) {
    S.panelOpen = open;
    document.body.classList.toggle('panel-open', open);
    $('#atlas-btn').setAttribute('aria-pressed', String(open));
    shell.invoke('panel', open);
    if (open) refreshPanel();
  }

  function openPanel(view) {
    if (!S.panelOpen) setPanel(true);
    if (view) showView(view);
  }

  const VIEW_NAMES = { today: 'Today', chat: 'Chat', school: 'School', todos: 'To-dos' };
  function showView(view) {
    S.view = view;
    $('#panel-name').textContent = VIEW_NAMES[view] || '';
    document.querySelectorAll('.panel-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
    document.querySelectorAll('.pv').forEach((p) => (p.hidden = p.dataset.view !== view));
    refreshPanel();
    if (view === 'chat') setTimeout(() => $('#chat-input').focus(), 0);
  }

  $('#atlas-btn').onclick = () => setPanel(!S.panelOpen);
  $('#panel-close').onclick = () => setPanel(false);
  document.querySelector('.panel-tabs').onclick = (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) showView(b.dataset.view);
  };
  shell.on('panel', ({ open, toggle, view, usePage }) => {
    if (toggle) setPanel(!S.panelOpen);
    else if (open !== undefined && open !== S.panelOpen) setPanel(open);
    if (view) showView(view);
    if (usePage) {
      $('#use-page').checked = !active()?.internal;
      $('#chat-input').focus();
    }
  });
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) {
      e.preventDefault();
      shell.invoke('open', `atlas://${o.dataset.open}`, { newTab: true });
    }
    const l = e.target.closest('a[data-link]');
    if (l) {
      e.preventDefault();
      shell.invoke('open', l.dataset.link, { newTab: true });
    }
  });

  async function loadState() {
    S.state = await api('GET', '/api/state');
    renderShield(active()?.blocked);
  }

  async function checkAI() {
    try {
      S.ai = await api('GET', '/api/ai');
    } catch {
      S.ai = null;
    }
    const box = $('#ai-setup');
    if (S.ai && !S.ai.status.ready) {
      box.hidden = false;
      box.innerHTML = `<p>${esc(S.ai.status.message)}</p><button class="btn small quiet" data-open="settings">Settings</button>`;
    } else box.hidden = true;
  }

  async function refreshPanel() {
    if (!S.panelOpen) return;
    try {
      await loadState();
      if (S.view === 'today') await renderToday();
      if (S.view === 'chat') renderChat();
      if (S.view === 'todos') renderTodos();
      if (S.view === 'school') await renderSchool();
    } catch (e) {
      console.error(e);
    }
  }

  shell.on('changed', (what) => {
    if (what === 'ai') checkAI();
    if (what === 'school') pollSchool();
    refreshPanel();
  });

  // ---------- today ----------

  const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const greeting = () => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  };

  async function renderToday() {
    const d = await api('GET', '/api/today');
    S.today = d;
    const name = S.state?.data?.settings?.userName;
    const el = $('#pv-today');
    const dateLabel = new Date(`${d.date}T12:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

    let focus = '';
    if (d.focus) {
      focus = `<div class="focus"><p>${esc(d.focus.focus)}</p>
        ${d.focus.priorities.length ? `<ol>${d.focus.priorities.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>` : ''}
        <div class="row"><button class="btn small link" id="refocus">Redo</button></div></div>`;
    } else {
      focus = `<div class="focus"><p>Atlas can look at your calendar, to-dos and goals and pick what matters most today.</p>
        <div class="row"><button class="btn small" id="refocus">Plan my day</button></div></div>`;
    }

    let events;
    if (!d.calendar.connected) {
      events = '<p class="empty">Google Calendar isn\'t connected. <a href="#" data-open="settings">Connect it in Settings</a>.</p>';
    } else if (!d.events.length) {
      events = `<p class="empty">${d.calendar.error ? esc(d.calendar.error) : 'Nothing on your calendar today.'}</p>`;
    } else {
      events = '<div class="card-list">' + d.events.map((e) => `<div class="ev"><span class="t">${e.allDay ? 'All day' : esc(timeOf(e.start))}</span>
        <span>${esc(e.title)}</span><button class="ib sm x" data-del-event="${esc(e.id)}" title="Delete event" aria-label="Delete event">${icon('trash')}</button></div>`).join('') + '</div>';
    }
    const addEvent = d.calendar.connected ? `
      <details style="margin-top:8px"><summary class="btn small link">+ Add an event</summary>
        <form class="mini-form" id="event-form">
          <input name="title" placeholder="What" required>
          <div class="row"><input name="start" type="datetime-local" required style="flex:1"><select name="len"><option value="30">30 min</option><option value="60" selected>1 hr</option><option value="90">1.5 hr</option><option value="120">2 hr</option></select></div>
          <button class="btn small" type="submit">Add to calendar</button>
        </form></details>` : '';

    const due = d.due.length
      ? d.due.map((t) => todoRow(t)).join('')
      : '<p class="empty">Nothing due today.</p>';
    const tasks = d.tasks.length
      ? d.tasks.map((t) => `<label class="check ${t.done ? 'done' : ''}"><input type="checkbox" data-task="${t.goalId}:${t.id}" ${t.done ? 'checked' : ''}>
          <span><span class="text">${esc(t.text)}</span><span class="sub">${esc(t.goal)}, week ${t.week}</span></span></label>`).join('')
      : '<p class="empty">No plan tasks this week. <a href="#" data-open="report">Run a scouting report</a> to set goals.</p>';
    const site = d.site
      ? `<div class="site-line"><span class="dot ${d.site.up ? '' : 'down'}"></span>programsforyou.com ${d.site.up ? 'is up' : 'is down'}, checked ${esc(timeOf(d.site.checkedAt))}${d.site.changes.length ? `. Latest change: ${esc(d.site.changes[0].path)} (${esc(d.site.changes[0].kind)})` : ''}</div>`
      : '<p class="empty">Atlas checks programsforyou.com a few minutes after launch.</p>';

    el.innerHTML = `
      <h2>${greeting()}${name ? `, ${esc(name)}` : ''}</h2>
      <div class="date">${esc(dateLabel)}</div>
      ${focus}
      <h3>${icon('calendar')}Calendar</h3>${events}${addEvent}
      <h3>${icon('todos')}Due <span class="count">${d.openCount} open</span></h3>${due}
      <form class="mini-form" id="quick-todo"><div class="row"><input name="text" placeholder="Add a to-do" style="flex:1"><button class="btn small" type="submit">Add</button></div></form>
      <h3>${icon('goals')}This week's plan</h3>${tasks}
      <h3>${icon('mail')}Email</h3><div id="mail-box"></div>
      <h3>${icon('pfy')}Programs For You</h3>${site}`;

    $('#refocus').onclick = makeFocus;
    renderMail();
    if (!d.focus && S.ai?.status?.ready && S.focusTried !== d.date) {
      S.focusTried = d.date;
      makeFocus();
    }
  }

  async function makeFocus() {
    const b = $('#refocus');
    if (b) {
      b.disabled = true;
      b.textContent = 'Thinking…';
    }
    try {
      await api('POST', '/api/today/focus');
      await renderToday();
    } catch (e) {
      if (b) {
        b.disabled = false;
        b.textContent = 'Plan my day';
      }
      toast(e.message, { bad: true });
    }
  }

  // ---------- Email Assistant ----------

  S.mailTried = '';
  S.drafts = {};
  async function renderMail(force) {
    const box = $('#mail-box');
    if (!box) return;
    let r;
    try {
      r = await api('GET', '/api/email');
    } catch (e) {
      box.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
      return;
    }
    if (!r.google.connected || !r.google.gmail) {
      box.innerHTML = `<p class="empty">${r.google.connected ? 'Reconnect Google and allow Gmail' : 'Connect your personal Gmail'} in <a href="#" data-open="settings">Settings</a> to get a daily email summary with one-click replies.</p>`;
      return;
    }
    const sum = r.summary;
    const today = S.today?.date;
    if ((!sum || sum.date !== today) && S.ai?.status?.ready && S.mailTried !== today && !force) {
      S.mailTried = today;
      box.innerHTML = '<p class="empty">✦ Reading your inbox…</p>';
      try {
        await api('POST', '/api/email/refresh');
      } catch (e) {
        box.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        return;
      }
      return renderMail(true);
    }
    if (!sum) {
      box.innerHTML = '<button class="btn small" id="mail-refresh">Sum up my inbox</button>';
      return;
    }
    const imp = sum.items.filter((x) => x.important);
    const rest = sum.items.filter((x) => !x.important);
    const card = (m) => {
      const d = S.drafts[m.id];
      let body = '';
      if (m.status === 'sent') body = '<div class="row"><span class="tag win">Sent</span></div>';
      else if (m.status === 'skipped') body = '';
      else if (d !== undefined) {
        body = `<textarea data-draft="${m.id}" aria-label="Reply to ${esc(m.from)}">${esc(d)}</textarea>
          <div class="row"><button class="btn small" data-mail-send="${m.id}">Send</button><button class="btn small quiet" data-mail-cancel="${m.id}">Cancel</button>
          <span class="due">To ${esc(m.fromEmail)}</span></div>`;
      } else if (m.important) {
        body = `<div class="replies">${m.replies.map((t, i) => `<button data-mail-pick="${m.id}" data-i="${i}">${esc(t)}</button>`).join('')}
          <button data-mail-pick="${m.id}" data-i="-1">Type your own reply…</button></div>
          <div class="row"><button class="btn small link" data-mail-skip="${m.id}">Skip</button></div>`;
      }
      return `<div class="mail ${m.status}"><div class="who"><span>${esc(m.from)}</span>${m.status === 'skipped' ? '<span>Skipped</span>' : ''}</div>
        <div class="subj">${esc(m.subject)}</div><div class="sum">${esc(m.summary)}</div>${body}</div>`;
    };
    box.innerHTML = `<p class="empty" style="margin-top:0">${esc(sum.overview)} ${imp.length} of ${sum.total} important.</p>
      ${imp.map(card).join('')}
      ${rest.length ? `<details class="mail-more"><summary>${rest.length} more, not important</summary>${rest.map(card).join('')}</details>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn small link" id="mail-refresh">Check again</button></div>`;
  }

  document.getElementById('panel').addEventListener('input', (e) => {
    if (e.target.dataset.draft) S.drafts[e.target.dataset.draft] = e.target.value;
  });

  document.getElementById('panel').addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    try {
      if (t.id === 'mail-refresh') {
        t.disabled = true;
        t.textContent = 'Reading your inbox…';
        await api('POST', '/api/email/refresh');
        return renderMail(true);
      }
      if (d.mailPick) {
        const item = (await api('GET', '/api/email')).summary.items.find((x) => x.id === d.mailPick);
        S.drafts[d.mailPick] = Number(d.i) >= 0 ? item.replies[Number(d.i)] : '';
        await renderMail(true);
        const ta = document.querySelector(`[data-draft="${d.mailPick}"]`);
        ta?.focus();
        return;
      }
      if (d.mailCancel) {
        delete S.drafts[d.mailCancel];
        return renderMail(true);
      }
      if (d.mailSkip) {
        await api('POST', `/api/email/${d.mailSkip}/skip`);
        return renderMail(true);
      }
      if (d.mailSend) {
        const text = S.drafts[d.mailSend] || '';
        if (!text.trim()) return toast('Write a reply first.', { bad: true });
        t.disabled = true;
        t.textContent = 'Sending…';
        await api('POST', `/api/email/${d.mailSend}/send`, { text });
        delete S.drafts[d.mailSend];
        toast('Reply sent');
        return renderMail(true);
      }
      if (t.id === 'update-restart') {
        t.disabled = true;
        await api('POST', '/api/update/restart');
      }
    } catch (err) {
      toast(err.message, { bad: true });
      t.disabled = false;
    }
  });

  // ---------- updates ----------

  function renderUpdate(st) {
    const bar = $('#update-bar');
    if (st?.status === 'ready') {
      bar.hidden = false;
      bar.innerHTML = `<span><strong>Atlas ${esc(st.latest)} is ready.</strong> It installs when you quit.</span><button class="btn small" id="update-restart">Restart now</button>`;
    } else bar.hidden = true;
  }
  shell.on('update', renderUpdate);

  // ---------- School Schedule ----------

  let school = null; // latest /api/school/now
  const toMin = (hhmm) => {
    const [h, m] = String(hhmm).split(':').map(Number);
    return h * 60 + m;
  };
  const clockLeft = (end) => {
    const now = new Date();
    const secs = Math.max(0, Math.round(toMin(end) * 60 - (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds())));
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  };

  async function pollSchool() {
    try {
      school = await api('GET', '/api/school/now');
    } catch {
      school = null;
    }
    const chip = $('#school-chip');
    if (!school || school.state === 'unset' || !school.chip) {
      chip.hidden = true;
    } else {
      chip.hidden = false;
      chip.classList.toggle('live', school.state === 'in');
      $('#school-chip-text').textContent = school.chip;
      chip.title = school.current ? `${school.current.name}${school.current.cls ? `: ${school.current.cls}` : ''}` : 'School Schedule';
    }
  }
  $('#school-chip').onclick = () => openPanel('school');
  setInterval(pollSchool, 15_000);

  async function renderSchool() {
    const el = $('#pv-school');
    const r = await api('GET', '/api/school');
    if (!r.config) {
      el.innerHTML = `<h2>School Schedule</h2>
        <p class="date">Always know what period it is and how many minutes are left.</p>
        <div class="focus"><p>Tell Atlas your schedule once, like "7 periods, A/B days, first period 7:45 to 8:30, lunch 11:20…", and it sets everything up.</p>
        <div class="row"><span></span><button class="btn small" data-open="school">Set up my schedule</button></div></div>`;
      return;
    }
    const st = r.now;
    const plan = r.today;
    let now = '';
    if (!plan.school) now = `<div class="now-card"><div class="kicker">Today</div><div class="cls">No school</div>${r.tomorrow?.school ? `<div class="next">Tomorrow: ${esc(r.tomorrow.label || 'school day')}, starts ${esc(r.tomorrow.blocks[0].startLabel)}</div>` : ''}</div>`;
    else if (st.state === 'in') {
      const total = toMin(st.current.end) - toMin(st.current.start);
      now = `<div class="now-card"><div class="kicker">Now · ${esc(st.current.name)}</div>
        <div class="cls">${esc(st.current.cls || st.current.name)}</div>
        <div class="left"><span id="clock-left" data-end="${esc(st.current.end)}">${clockLeft(st.current.end)}</span> left</div>
        ${st.next ? `<div class="next">Next: ${esc(st.next.cls || st.next.name)} at ${esc(st.next.startLabel)}</div>` : '<div class="next">Last block of the day</div>'}
        <div class="bar"><i id="clock-bar" data-start="${esc(st.current.start)}" data-total="${total}"></i></div></div>`;
    } else if (st.state === 'before' || st.state === 'between') {
      now = `<div class="now-card"><div class="kicker">${st.state === 'before' ? 'Before school' : 'Between classes'}</div>
        <div class="cls">${esc(st.next.cls || st.next.name)}</div><div class="left">starts in ${st.minutes} min, at ${esc(st.next.startLabel)}</div></div>`;
    } else now = `<div class="now-card"><div class="kicker">School's out</div><div class="cls">Done for today</div>${r.tomorrow?.school ? `<div class="next">Tomorrow: ${esc(r.tomorrow.label || 'school day')}, first up ${esc(r.tomorrow.blocks[0].cls || r.tomorrow.blocks[0].name)} at ${esc(r.tomorrow.blocks[0].startLabel)}</div>` : ''}</div>`;

    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const blocks = plan.school
      ? plan.blocks.map((b) => {
          const cls = nowMin >= toMin(b.end) ? 'past' : nowMin >= toMin(b.start) ? 'cur' : '';
          return `<div class="blk ${cls}"><span class="t">${esc(b.startLabel)}</span><span class="n">${esc(b.cls || b.name)}${b.cls ? `<small>${esc(b.name)}</small>` : ''}</span></div>`;
        }).join('')
      : '';
    const classes = [...new Set(Object.values(r.config.classes).flatMap((m) => Object.values(m)))].sort();
    const hw = S.state.data.todos.filter((t) => t.tag === 'hw' && !t.done);
    el.innerHTML = `<h2>${plan.school ? esc(plan.label || 'Today') : 'School Schedule'}</h2>
      <div class="date">${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</div>
      ${now}
      ${blocks ? `<h3>Today's classes</h3><div class="blocks">${blocks}</div>` : ''}
      <h3>Homework <span class="count">${hw.length}</span></h3>
      ${hw.length ? hw.map((t) => todoRow({ ...t, text: t.cls ? `${t.cls}: ${t.text}` : t.text })).join('') : '<p class="empty">Nothing due. On an assignment page, try "Make to-dos" in Chat.</p>'}
      <form class="mini-form" id="hw-form">
        <div class="row"><input name="text" placeholder="Add homework" required style="flex:1"><button class="btn small" type="submit">Add</button></div>
        <div class="row"><select name="cls" style="flex:1"><option value="">Class</option>${classes.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
        <input name="due" type="date" style="flex:1" aria-label="Due date"></div>
      </form>
      <p style="margin-top:16px"><a href="#" data-open="school" class="btn small link">Edit schedule</a></p>`;
  }

  // Live seconds countdown in the School tab.
  setInterval(() => {
    const c = document.getElementById('clock-left');
    if (!c || document.getElementById('pv-school').hidden) return;
    c.textContent = clockLeft(c.dataset.end);
    const bar = document.getElementById('clock-bar');
    if (bar) {
      const now = new Date();
      const done = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 - toMin(bar.dataset.start);
      bar.style.width = `${Math.min(100, Math.max(0, (done / Number(bar.dataset.total)) * 100))}%`;
    }
    if (c.textContent === '0:00') renderSchool();
  }, 1000);

  // ---------- to-dos ----------

  function dueLabel(due) {
    if (!due) return '';
    const hasTime = due.length > 10;
    const d = new Date(hasTime ? due : `${due}T09:00`);
    const today = new Date().toDateString();
    const day = d.toDateString() === today ? 'Today' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const late = d < new Date() ? 'late' : '';
    return `<span class="due ${late}">${day}${hasTime ? ` ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</span>`;
  }

  function todoRow(t) {
    return `<div class="todo"><label class="check ${t.done ? 'done' : ''}"><input type="checkbox" data-todo="${t.id}" ${t.done ? 'checked' : ''}>
      <span><span class="text">${esc(t.text)}</span><span class="sub">${t.tag === 'pfy' ? '<span class="tag pfy">PFY</span> ' : ''}${dueLabel(t.due)}</span></span></label>
      <button class="ib sm del" data-del-todo="${t.id}" aria-label="Delete to-do" title="Delete">${icon('trash')}</button></div>`;
  }

  function renderTodos() {
    const all = S.state.data.todos;
    const open = all.filter((t) => !t.done);
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const isOver = (t) => t.due.slice(0, 10) < todayKey || (t.due.length > 10 && t.due.slice(0, 10) === todayKey && new Date(t.due) < today);
    const groups = [
      ['Overdue', open.filter((t) => t.due && isOver(t))],
      ['Today', open.filter((t) => t.due && !isOver(t) && t.due.slice(0, 10) === todayKey)],
      ['Coming up', open.filter((t) => t.due && t.due.slice(0, 10) > todayKey).sort((a, b) => (a.due < b.due ? -1 : 1))],
      ['Anytime', open.filter((t) => !t.due)],
    ];
    const seen = new Set();
    const html = groups
      .map(([name, list]) => {
        list = list.filter((t) => !seen.has(t.id) && seen.add(t.id));
        return list.length ? `<h3>${name} <span class="count">${list.length}</span></h3>${list.map(todoRow).join('')}` : '';
      })
      .join('');
    const done = all.filter((t) => t.done).slice(0, 15);
    $('#pv-todos').innerHTML = `
      <form class="mini-form" id="todo-form">
        <input name="text" placeholder="Add a to-do" required>
        <div class="row"><input name="due" type="datetime-local" style="flex:1" aria-label="Due (optional)">
          <label class="usepage"><input type="checkbox" name="pfy"> PFY</label>
          <button class="btn small" type="submit">Add</button></div>
      </form>
      ${html || '<p class="empty" style="margin-top:18px">No open to-dos. Add one above, or tell Atlas in Chat: "remind me to call Arjun at 4".</p>'}
      ${done.length ? `<details class="done-list"><summary>Done (${all.filter((t) => t.done).length})</summary>${done.map(todoRow).join('')}</details>` : ''}`;
  }

  document.getElementById('panel').addEventListener('change', async (e) => {
    const todo = e.target.dataset.todo;
    const task = e.target.dataset.task;
    try {
      if (todo) await api('PATCH', `/api/todos/${todo}`, { done: e.target.checked });
      if (task) {
        const [g, t] = task.split(':');
        await api('PATCH', `/api/goals/${g}/tasks/${t}`, { done: e.target.checked });
      }
    } catch (err) {
      toast(err.message, { bad: true });
    }
  });

  document.getElementById('panel').addEventListener('click', async (e) => {
    const delTodo = e.target.closest('[data-del-todo]');
    const delEvent = e.target.closest('[data-del-event]');
    const act = e.target.closest('[data-act]');
    try {
      if (delTodo) await api('DELETE', `/api/todos/${delTodo.dataset.delTodo}`);
      if (delEvent && confirm('Delete this event from your Google Calendar?')) await api('DELETE', `/api/calendar/events/${encodeURIComponent(delEvent.dataset.delEvent)}`);
      if (act) {
        act.disabled = true;
        await api('POST', `/api/chat/${act.dataset.msg}/actions/${act.dataset.idx}`, { decision: act.dataset.act });
      }
    } catch (err) {
      toast(err.message, { bad: true });
      if (act) act.disabled = false;
    }
  });

  document.getElementById('panel').addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'chat-form') return;
    e.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    try {
      if (f.id === 'hw-form') {
        await api('POST', '/api/todos', { text: data.text, due: data.due || null, tag: 'hw', cls: data.cls });
        toast('Homework added');
      }
      if (f.id === 'todo-form' || f.id === 'quick-todo') {
        await api('POST', '/api/todos', { text: data.text, due: data.due || null, tag: data.pfy ? 'pfy' : '' });
        toast('To-do added');
      }
      if (f.id === 'event-form') {
        const start = new Date(data.start);
        const end = new Date(start.getTime() + Number(data.len) * 60000);
        const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        await api('POST', '/api/calendar/events', { title: data.title, start: data.start, end: local(end) });
        toast('Added to your calendar');
      }
    } catch (err) {
      toast(err.message, { bad: true });
    }
  });

  // ---------- chat ----------

  function renderChat(pending) {
    const log = $('#chat-log');
    const msgs = S.state.data.chat.slice(-60);
    const coachName = S.state.data.settings.coachName || 'Atlas';
    let html = msgs.length
      ? ''
      : `<div class="welcome"><h2>${esc(coachName)}</h2>
          <p>Ask anything, or tell it what to do: "remind me to email Arjun at 4", "put practice on my calendar Thursday 6pm", "add Maya to the intern pipeline".</p>
          <p>Press ⌥Space on any page to ask about that page.</p></div>`;
    for (const m of msgs) {
      if (m.role === 'user') {
        html += `<div class="msg user">${esc(m.content)}${m.page ? `<span class="pg">${icon('page')}${esc(m.page.title || m.page.url)}</span>` : ''}</div>`;
      } else {
        const acts = (m.actions || []).map((a, i) => {
          if (a.status === 'pending') {
            return `<div class="act pending"><span>${esc(a.label)}</span>
              <button class="btn small" data-act="confirm" data-msg="${m.id}" data-idx="${i}">${a.type === 'event' ? 'Add it' : 'Change it'}</button>
              <button class="btn small quiet" data-act="skip" data-msg="${m.id}" data-idx="${i}">Skip</button></div>`;
          }
          return `<div class="act ${a.status}">${esc(a.label)}</div>`;
        }).join('');
        html += `<div class="msg assistant"><div class="md">${md(m.content)}</div>${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
      }
    }
    if (pending) html += pending;
    log.innerHTML = html;
    log.scrollTop = log.scrollHeight;
  }

  async function sendChat(text, includePage) {
    if (S.busy || !text.trim()) return;
    S.busy = true;
    $('#chat-send').disabled = true;
    const started = Date.now();
    const pendingHtml = (secs) => `<div class="msg user">${esc(text)}</div><div class="msg assistant thinking">${includePage ? 'Reading the page' : 'Thinking'}… ${secs}s</div>`;
    renderChat(pendingHtml(0));
    const tick = setInterval(() => renderChat(pendingHtml(Math.round((Date.now() - started) / 1000))), 1000);
    try {
      await api('POST', '/api/chat', { message: text, includePage });
      $('#chat-input').value = '';
      $('#use-page').checked = false;
      clearInterval(tick);
      await loadState();
      renderChat();
    } catch (e) {
      clearInterval(tick);
      renderChat(`<div class="msg user">${esc(text)}</div><div class="msg assistant err">${esc(e.message)}</div>`);
    } finally {
      S.busy = false;
      $('#chat-send').disabled = false;
    }
  }

  $('#chat-form').onsubmit = (e) => {
    e.preventDefault();
    sendChat($('#chat-input').value, $('#use-page').checked);
  };
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('#chat-form').requestSubmit();
    }
  });
  $('#chat-input').addEventListener('input', (e) => {
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(160, e.target.scrollHeight)}px`;
  });
  $('#chips').onclick = (e) => {
    const b = e.target.closest('button[data-prompt]');
    if (!b) return;
    if (b.dataset.page && active()?.internal) return toast('Open a web page first, then ask Atlas about it.');
    sendChat(b.dataset.prompt, Boolean(b.dataset.page));
  };

  shell.on('ask', ({ text, mode }) => {
    openPanel('chat');
    if (mode === 'summarize') return sendChat('Summarize this page for me.', true);
    $('#chat-input').value = `About "${text.slice(0, 400)}": `;
    $('#use-page').checked = true;
    $('#chat-input').focus();
  });

  // ---------- downloads ----------

  function renderDownloads(d) {
    const btn = $('#downloads');
    if (!d) return;
    btn.hidden = !d.recent.length;
    btn.classList.toggle('busy', d.active > 0);
    btn.style.setProperty('--p', String(d.progress || 0));
    btn.title = d.active ? `Downloading ${d.active} file${d.active > 1 ? 's' : ''}, ${Math.round((d.progress || 0) * 100)}%` : 'Downloads';
  }
  shell.on('downloads', renderDownloads);
  $('#downloads').onclick = () => shell.invoke('downloads:menu');

  // ---------- start ----------

  (async () => {
    shell.invoke('tab:state').then((st) => {
      if (!st) return;
      S.tabs = st.tabs;
      S.activeId = st.activeId;
      renderTabs();
      renderToolbar();
    });
    sendLayout();
    pollSchool();
    shell.invoke('downloads:state').then(renderDownloads).catch(() => {});
    api('GET', '/api/update').then(renderUpdate).catch(() => {});
    await checkAI();
    await refreshPanel();
  })();
})();
