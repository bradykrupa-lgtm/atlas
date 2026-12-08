// Drives Atlas through every screen and saves screenshots of the whole window.
const { execFileSync } = require('child_process');
const path = require('path');

const OUT = process.env.SHOTS || '/tmp/shots';
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 4999}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

module.exports = async ({ app, win, tabs, store, api, send }) => {
  const shot = async (name) => {
    await wait(700);
    execFileSync('import', ['-window', 'root', '-crop', '1440x920+0+0', path.join(OUT, `${name}.png`)]);
    console.log('shot', name);
  };
  const call = async (m, p, b) => {
    const r = await api(m, p, b);
    if (!r.ok) {
      results.push(`FAIL ${m} ${p}: ${r.error}`);
      console.log('FAIL', m, p, r.error);
    } else results.push(`ok ${m} ${p}`);
    return r.data;
  };
  const go = async (url, ms = 1800) => {
    tabs.navigate(url);
    await wait(ms);
  };
  try {
    await wait(2500);
    // Seed: profile, ratings, log
    await call('PUT', '/api/settings', { userName: 'Brady', about: 'Junior, coach a youth basketball team, run Programs For You with Arjun.' });
    const areas = store.data.areas.map((a, i) => ({ ...a, rating: [6, 5, 3, 4, 4, 7, 6, 7, 6][i] }));
    await call('PUT', '/api/areas', { areas });
    for (const [kind, area, text, d] of [
      ['struggle', 'Sleep & energy', 'Up until 1:30 on my phone again', 1],
      ['struggle', 'Health & fitness', 'Skipped the gym', 2],
      ['win', 'Skills & career', 'Shipped the new PFY apply page', 2],
      ['struggle', 'Time management', 'Crammed the chem project the night before', 4],
    ]) {
      const dt = new Date(Date.now() - d * 864e5);
      await call('POST', '/api/logs', { kind, area, text, date: dt.toISOString().slice(0, 10) });
    }
    await call('POST', '/api/todos', { text: 'Finish history outline', due: new Date().toISOString().slice(0, 10) });
    await call('POST', '/api/todos', { text: 'Order new practice jerseys' });
    await call('POST', '/api/bookmarks', { title: 'Programs For You', url: 'https://programsforyou.com/' });
    await call('POST', '/api/bookmarks', { title: 'Schoology', url: 'https://app.schoology.com/' });
    await call('POST', '/api/bookmarks', { title: 'Gmail', url: 'https://mail.google.com/' });
    await call('POST', '/api/pfy/check');
    send('changed', 'all');
    await wait(1500);
    await shot('01-start-today');

    // Search summary + ad blocking on the results page
    await go(`${MOCK}/search?q=wake+forest+early+decision+deadline`, 4500);
    await shot('02-search-summary');
    const t = tabs.active;
    results.push(`summary status: ${t.summary?.status}`);
    results.push(`blocked on search page: ${tabs.state().tabs.find((x) => x.id === t.id).blocked}`);

    // Chat with actions, reading the page
    send('panel', { open: true, view: 'chat' });
    await call('POST', '/api/chat', { message: 'Summarize this page', includePage: true });
    await call('POST', '/api/chat', { message: 'Remind me to email Arjun tomorrow at 4 and put team practice on my calendar Thursday 6pm. Also add Maya Chen to the intern pipeline and remember Arjun runs the site.' });
    send('changed', 'chat');
    await wait(1200);
    await shot('03-chat-actions');
    const msg = store.data.chat[store.data.chat.length - 1];
    const idx = msg.actions.findIndex((a) => a.type === 'event');
    await call('POST', `/api/chat/${msg.id}/actions/${idx}`, { decision: 'confirm' });
    results.push(`event action: ${msg.actions[idx].status}`);

    // Scouting report
    await go('atlas://report');
    await call('POST', '/api/analyze');
    send('changed', 'analyses');
    tabs.active.wc.reload();
    await wait(1500);
    await shot('04-report');
    tabs.active.wc.executeJavaScript('window.scrollTo(0, 900)');
    await shot('04b-report-weakspots');

    // Goals + plan
    const rep = store.data.analyses[0];
    const g = await call('POST', '/api/goals', rep.goals[0]);
    await call('POST', `/api/goals/${g.id}/plan`);
    const t1 = store.data.goals[0].plan.weeks[0].tasks[0];
    await call('PATCH', `/api/goals/${g.id}/tasks/${t1.id}`, { done: true });
    await go('atlas://goals');
    await shot('05-goals');

    // Today with calendar + focus
    send('panel', { open: true, view: 'today' });
    await call('POST', '/api/today/focus');
    send('changed', 'briefing');
    await wait(1200);
    await shot('06-today-panel');

    // PFY
    await call('POST', '/api/pfy/applicants', { name: 'Jordan Lee', role: 'Web intern', stage: 'Applied', next: 'Review portfolio' });
    await call('POST', '/api/pfy/applicants', { name: 'Sam Patel', role: 'Teaching assistant', stage: 'Offer', next: 'Send offer letter' });
    await go('atlas://pfy');
    await shot('07-pfy');

    // To-dos panel
    send('panel', { open: true, view: 'todos' });
    await wait(800);
    await shot('08-todos');

    // Bookmarks import
    await go('atlas://bookmarks', 2200);
    await shot('09-bookmarks');
    const profiles = await call('GET', '/api/import/profiles');
    results.push(`chrome profiles offered: ${profiles.chrome.profiles.map((p) => p.email || p.name).join(', ')}`);
    const imp = await call('POST', '/api/import', { browser: 'chrome', profile: 'Default' });
    results.push(`imported: ${JSON.stringify(imp)}`);
    const bad = await api('POST', '/api/import', { browser: 'chrome', profile: 'Profile 1' });
    results.push(`school profile import refused: ${!bad.ok} (${bad.error})`);

    // Settings
    await go('atlas://settings', 2200);
    await shot('10-settings');

    // Ad test page
    await go(`${MOCK}/adtest`, 2500);
    results.push(`blocked on ad test page: ${tabs.state().tabs.find((x) => x.id === tabs.activeId).blocked}`);
    await shot('11-adtest');

    // Error page
    await go('http://nonexistent-host-for-atlas.invalid/', 3000);
    await shot('12-error');

    // School Schedule
    await call('POST', '/api/school/setup', { text: 'A/B days, 4 periods and lunch. Today is a B day.' });
    send('changed', 'school');
    send('panel', { open: true, view: 'school' });
    await wait(1500);
    await shot('13-school-panel');
    const now = await call('GET', '/api/school/now');
    results.push(`school chip: ${now.chip} (${now.current && now.current.cls})`);
    await go('atlas://school', 2000);
    await shot('14-school-setup');

    // Email Assistant: daily card, then send one of the suggested replies
    send('panel', { open: true, view: 'today' });
    await wait(2500);
    await win.webContents.executeJavaScript("document.getElementById('pv-today').scrollTop = 99999");
    await shot('15-email-card');
    const em = await call('GET', '/api/email');
    results.push(`email items: ${em.summary && em.summary.items.length}, important: ${em.summary && em.summary.items.filter((x) => x.important).length}`);
    const sent = await call('POST', '/api/email/m1/send', { text: em.summary.items[0].replies[0] });
    results.push(`email sent status: ${sent && sent.status}`);
    const again = await api('POST', '/api/email/m1/send', { text: 'again' });
    results.push(`double send refused: ${!again.ok}`);

    // Screen Assistant shortcut opens chat with the page attached
    await go(`${MOCK}/adtest`, 1200);
    send('panel', { open: true, view: 'chat', usePage: true });
    await wait(600);

    // PFY hub
    await go('atlas://pfy', 2000);
    await shot('16-pfy-apps');

    // Auto-update from the website
    const up = await call('POST', '/api/update/check');
    results.push(`update: ${up.status} ${up.latest || ''} ${up.error || ''}`);

    // Bookmarks synced from the personal Chrome profile at startup
    const sync = await call('GET', '/api/bookmarks/sync');
    results.push(`chrome sync: ${sync.count} from ${sync.email} ${sync.error || ''}`);

    // Downloads
    await go(`${MOCK}/download/report.pdf`, 2500);
    const dls = await call('GET', '/api/downloads');
    const fsx = require('fs');
    results.push(`download: ${dls.recent[0] && dls.recent[0].state} ${dls.recent[0] && dls.recent[0].name} exists=${dls.recent[0] && fsx.existsSync(dls.recent[0].path)}`);
    await go('atlas://downloads', 1500);
    await shot('17-downloads');

    // Apple Intelligence: switch to it, then ask about a very long page
    await call('PUT', '/api/ai', { provider: 'apple' });
    const ap = await call('POST', '/api/apple/retry');
    results.push(`apple status: ${ap && ap.status}`);
    await go(`${MOCK}/longpage`, 2000);
    const ch = await call('POST', '/api/chat', { message: 'Summarize this page', includePage: true });
    results.push(`apple chat: ${ch && ch.reply.content.slice(0, 40)}`);
    const sizes = fsx.readFileSync(process.env.FAKE_APPLE_LOG, 'utf8').trim().split('\n').map(Number);
    results.push(`apple max input chars: ${Math.max(...sizes)}`);
    await call('POST', '/api/analyze');
    results.push('apple report ok');
    await go('atlas://settings', 2000);
    await shot('18-settings-apple');
    await go('atlas://app/#/start', 1500);
    await shot('19-start');
    send('panel', { open: true, view: 'chat' });
    await wait(800);
    await shot('20-chat-panel');

    // Security: a web page must not reach the Atlas API
    await go(`${MOCK}/adtest`, 1500);
    const leaked = await tabs.active.wc.executeJavaScript('typeof window.atlas');
    results.push(`window.atlas on a web page: ${leaked}`);
    results.push(`reminder count: ${store.data.todos.length}, memory: ${store.data.memory.length}, applicants: ${store.data.pfy.applicants.length}`);
  } catch (e) {
    results.push(`CRASH ${e.stack}`);
  }
  console.log('RESULTS\n' + results.join('\n'));
  setTimeout(() => app.exit(0), 500);
};
