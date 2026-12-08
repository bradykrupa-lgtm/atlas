// Stand-ins for Claude, Google Calendar, a Google results page and programsforyou.com, for local testing.
const http = require('http');

const PORT = Number(process.env.MOCK_PORT || 4999);
const today = new Date();
const stamp = (d, h, m = 0) => {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x.toISOString();
};
const addDays = (n) => new Date(Date.now() + n * 864e5);

const hhmm = (offsetMin) => {
  const d = new Date(Date.now() + offsetMin * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const ymdLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function claude(body) {
  const sys = body.system || '';
  const last = body.messages[body.messages.length - 1].content;
  if (sys.includes('connection test')) return 'ready';
  if (sys.includes("description of their school schedule")) {
    return JSON.stringify({
      cycle: 2, dayNames: ['A', 'B'], anchor: { date: ymdLocal(), day: 2 }, skipWeekends: true, noSchool: ['2026-12-24', '2026-12-25'],
      bells: { regular: [
        { name: 'Period 1', start: hhmm(-75), end: hhmm(-30) },
        { name: 'Period 2', start: hhmm(-25), end: hhmm(19) },
        { name: 'Lunch', start: hhmm(24), end: hhmm(54) },
        { name: 'Period 3', start: hhmm(59), end: hhmm(104) },
        { name: 'Period 4', start: hhmm(109), end: hhmm(154) },
      ], short: [] },
      shortDays: [],
      classes: { '1': { 'Period 1': 'Biology', 'Period 2': 'Precalc', 'Period 3': 'English', 'Period 4': 'US History' },
                 '2': { 'Period 1': 'Chemistry', 'Period 2': 'AP Computer Science', 'Period 3': 'Spanish', 'Period 4': 'Gym' } },
    });
  }
  if (sys.includes('running the Email Assistant')) {
    return JSON.stringify({
      overview: 'A quiz moved and Arjun needs an answer on the intern list.',
      items: [
        { id: 'm1', important: true, summary: 'Mr. Lee moved the Chemistry quiz from Wednesday to Friday and wants a quick reply so he knows you saw it.', replies: ['Thanks, see you Friday! - Brady', 'Thanks for the heads up. Could you share a study guide? - Brady'] },
        { id: 'm2', important: true, summary: 'Arjun wants the final intern shortlist before Thursday so he can send interview invites.', replies: ['On it, I will send the shortlist tonight. - Brady', 'Can we go over it on our call at 3:30? - Brady'] },
        { id: 'm3', important: false, summary: 'Newsletter from a coding site about new courses.', replies: [] },
      ],
    });
  }
  if (sys.includes('summary shown above search results')) {
    return 'Wake Forest\'s early decision deadline is **November 15**, and the regular decision deadline is January 1 [1]. Early decision is binding, so you commit to attend if admitted [2]. Most applicants submit the Common App plus one supplemental essay [3].';
  }
  if (sys.includes('scouting report')) {
    return JSON.stringify({
      summary: "You're driven and you start a lot of things, but sleep and follow-through are dragging everything else down. Your log shows the same late-night pattern four times in two weeks, and two plan-free goals stalled.",
      strengths: ['Shows up for the team you coach every week', 'Ships real projects (Programs For You, your site)', 'Honest about what is not working'],
      weakSpots: [
        { area: 'Sleep & energy', title: 'Late nights on your phone', evidence: 'Rated sleep 3/10. Logged staying up past 1am on Dec 2, Dec 4, Dec 6 and Dec 7.', impact: 'Tired mornings make school and workouts harder.', severity: 5 },
        { area: 'Time management', title: 'Big tasks left to the last minute', evidence: 'Rated 4/10; on Dec 3 you logged cramming a project the night before. Calendar shows few blocks for deep work.', impact: 'Rushed work and stress before every deadline.', severity: 4 },
        { area: 'Health & fitness', title: 'Skipping planned workouts', evidence: 'Logged skipping the gym on Dec 1 and Dec 5.', impact: 'Energy and confidence both take a hit.', severity: 3 },
        { area: 'Focus & habits', title: 'Phone breaks turn into an hour', evidence: 'Mentioned in chat that a 5-minute break became 50 minutes.', impact: 'Homework takes twice as long.', severity: 3 },
      ],
      goals: [
        { title: 'Phone out of the room by 11 on school nights', area: 'Sleep & energy', weakSpot: 'Late nights on your phone', why: 'Fixing sleep makes every other goal easier.', metric: '5 of 5 school nights per week', targetWeeks: 4, firstStep: 'Pick a charging spot outside your bedroom tonight.' },
        { title: 'Two 45-minute focus blocks before big deadlines', area: 'Time management', weakSpot: 'Big tasks left to the last minute', why: 'Starting early removes the night-before cram.', metric: 'Blocks on the calendar and done, 3 weeks in a row', targetWeeks: 3, firstStep: 'Put one focus block on your calendar for tomorrow.' },
      ],
    });
  }
  if (sys.includes('week-by-week plan')) {
    const weeks = Number((sys.match(/Exactly (\d+) weeks/) || [])[1] || 4);
    return JSON.stringify({
      overview: 'Start by making the phone hard to grab, then build a wind-down routine. Success is 5 of 5 school nights in bed with the phone outside by week 4.',
      weeks: Array.from({ length: weeks }, (_, i) => ({
        week: i + 1,
        focus: ['Set up the room', 'Build the wind-down', 'Hold the line', 'Make it automatic'][i] || 'Keep going',
        tasks: [
          ['Pick a charging spot outside your room', 'Set an 10:45 alarm labeled "phone out"', 'Buy a cheap alarm clock'],
          ['Read 15 minutes instead of scrolling', 'Tell your sisters your goal so they call you out', 'Log how you feel each morning'],
          ['Hit 4 of 5 school nights', 'Move homework earlier on practice days'],
          ['Hit 5 of 5 school nights', 'Write down what worked'],
        ][i] || ['Keep it up'],
      })),
    });
  }
  if (sys.includes("today's briefing focus")) {
    return JSON.stringify({ focus: 'Get the intern interview prep done before practice tonight, since Maya\'s interview is tomorrow and you have nothing scheduled after 4.', priorities: ['Send Maya the interview time', 'Finish the history outline (due Friday)', 'Phone out of the room by 11'] });
  }
  // chat
  const m = String(last).toLowerCase();
  const out = [];
  if (sys.includes('They have this page open')) out.push('This page is about Wake Forest admissions deadlines: early decision is Nov 15 and regular is Jan 1. It also says early decision is binding.');
  const tomorrow = new Date(Date.now() + 864e5);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (m.includes('remind')) {
    out.push("Got it. I added a reminder for tomorrow at 4 to email Arjun the intern list.");
    out.push(`ACTION {"type":"todo","text":"Email Arjun the intern list","due":"${ymd(tomorrow)}T16:00","tag":"pfy"}`);
  }
  if (m.includes('calendar')) {
    out.push('I can put team practice on your calendar Thursday at 6. Tap Add it to confirm.');
    out.push(`ACTION {"type":"event","title":"Team practice","start":"${ymd(addDays(2))}T18:00","end":"${ymd(addDays(2))}T19:30","location":"Middlebrook gym"}`);
  }
  if (m.includes('pipeline')) {
    out.push('Added Maya Chen to the pipeline at the interview stage.');
    out.push('ACTION {"type":"applicant","name":"Maya Chen","role":"Marketing intern","stage":"Interview","next":"Interview Thursday 4pm"}');
  }
  if (m.includes('remember')) {
    out.push("I'll remember that.");
    out.push('ACTION {"type":"remember","text":"Arjun runs the PFY website; Brady runs hiring","kind":"projects"}');
  }
  if (!out.length) out.push('Start with the intern interview prep. It is the only thing with a hard deadline today, and it unblocks Arjun.');
  return out.join('\n');
}

const SEARCH_PAGE = (q) => `<!doctype html><html><head><title>${q} - Google Search</title></head><body>
<div id="search"><div id="rso">
  ${[
    ['Wake Forest Admissions: Deadlines', 'https://admissions.wfu.edu/apply/deadlines/', 'Early Decision I: November 15. Regular Decision: January 1. Submit the Common App and the Wake Forest supplement.'],
    ['Early Decision Explained | College Board', 'https://bigfuture.collegeboard.org/plan-for-college/apply-to-college/early-decision', 'Early decision plans are binding. If you are accepted, you must attend and withdraw other applications.'],
    ['How to apply to Wake Forest - Common App', 'https://www.commonapp.org/explore/wake-forest-university', 'Wake Forest accepts the Common App with one required supplemental essay. Test-optional.'],
    ['Wake Forest ED acceptance rate (Reddit)', 'https://www.reddit.com/r/ApplyingToCollege/', 'Students discuss ED vs RD chances at Wake Forest.'],
  ].map(([t, u, s]) => `<div class="MjjYud"><div class="g"><a href="${u}"><h3>${t}</h3></a><div class="VwiC3b">${s}</div></div></div>`).join('')}
</div></div>
<script src="http://ads.doubleclick-test.invalid/ad.js"></script>
<img src="http://ads.doubleclick-test.invalid/pixel.gif">
</body></html>`;

const PFY = {
  '/': ['Programs For You', '<h1>Programs For You</h1><p>Simple apps that make your day easier. Now hiring Class of 2026 interns.</p><a href="/apply">Apply</a> <a href="/about">About</a> <a href="/programs">Programs</a>'],
  '/apply': ['Apply | Programs For You', '<h1>Intern applications</h1><p>Applications for summer interns close January 15.</p>'],
  '/about': ['About | Programs For You', '<h1>About</h1><p>Founded by Brady Krupa and Arjun Bhanderi.</p>'],
  '/programs': ['Apps | Programs For You', '<h1>Programs</h1><p>Apps built by the team.</p>'],
};

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  let body = '';
  for await (const c of req) body += c;
  const json = (o, s = 200) => (res.writeHead(s, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)));
  if (u.pathname === '/v1/messages') {
    const b = JSON.parse(body);
    await new Promise((r) => setTimeout(r, 400));
    return json({ content: [{ type: 'text', text: claude(b) }] });
  }
  if (u.pathname === '/search') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(SEARCH_PAGE(u.searchParams.get('q') || ''));
  }
  if (u.pathname.startsWith('/pfy')) {
    const p = u.pathname.slice(4) || '/';
    const page = PFY[p];
    if (!page) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><title>${page[0]}</title><body>${page[1].replace(/href="\//g, 'href="/pfy/')}</body>`);
  }
  if (u.pathname === '/token') return json({ access_token: 'at-test', expires_in: 3600 });
  if (u.pathname === '/gmail/v1/users/me/messages') return json({ messages: [{ id: 'm1', threadId: 't1' }, { id: 'm2', threadId: 't2' }, { id: 'm3', threadId: 't3' }] });
  const gm = u.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/(m\d)$/);
  if (gm) {
    const msgs = {
      m1: ['"Mr. Lee" <lee@wiltonps.org>', 'Chemistry quiz moved to Friday', 'Hi Brady, the quiz moved from Wednesday to Friday. Please reply so I know you saw this. Mr. Lee'],
      m2: ['Arjun Bhanderi <arjun@programsforyou.com>', 'Intern shortlist', 'Hey, can you send me the final intern shortlist before Thursday? I want to send interview invites.'],
      m3: ['CodeDaily <news@codedaily.example>', 'New courses this week', 'Check out our new courses on Rust and Go.'],
    };
    const [from, subject, text] = msgs[gm[1]];
    const b64 = (x) => Buffer.from(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    return json({ id: gm[1], threadId: `t${gm[1].slice(1)}`, labelIds: ['INBOX', 'UNREAD'], payload: { mimeType: 'multipart/alternative',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }, { name: 'Message-ID', value: `<${gm[1]}@mail.example>` }, { name: 'Date', value: new Date().toUTCString() }],
      parts: [{ mimeType: 'text/plain', body: { data: b64(text) } }] } });
  }
  if (u.pathname === '/gmail/v1/users/me/messages/send') {
    const b = JSON.parse(body);
    const raw = Buffer.from(b.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    console.log('SENT EMAIL headers:', raw.split('\r\n\r\n')[0].replace(/\r\n/g, ' | '), '| thread', b.threadId);
    return json({ id: 'sent1', threadId: b.threadId });
  }
  if (u.pathname === '/atlas/latest.json') {
    const zip = Buffer.from('fake zip for update test');
    return json({ version: '1.0.1', url: `http://127.0.0.1:${PORT}/atlas/Atlas-mac-1.0.1.zip`, sha256: require('crypto').createHash('sha256').update(zip).digest('hex'), notes: 'Test update' });
  }
  if (u.pathname === '/atlas/Atlas-mac-1.0.1.zip') {
    res.writeHead(200, { 'content-type': 'application/zip' });
    return res.end(Buffer.from('fake zip for update test'));
  }
  if (u.pathname.startsWith('/calendar/v3/calendars/primary/events')) {
    if (req.method === 'POST') {
      const e = JSON.parse(body);
      return json({ id: 'new1', summary: e.summary, start: { dateTime: e.start.dateTime }, end: { dateTime: e.end.dateTime } });
    }
    return json({
      items: [
        { id: 'e1', summary: 'AP History', start: { dateTime: stamp(today, 8) }, end: { dateTime: stamp(today, 9) } },
        { id: 'e2', summary: 'Call with Arjun (PFY)', start: { dateTime: stamp(today, 15, 30) }, end: { dateTime: stamp(today, 16) } },
        { id: 'e3', summary: 'Coach youth basketball', start: { dateTime: stamp(today, 18) }, end: { dateTime: stamp(today, 19, 30) } },
        { id: 'e4', summary: 'Maya Chen interview', start: { dateTime: stamp(addDays(1), 16) }, end: { dateTime: stamp(addDays(1), 16, 30) } },
        { id: 'e5', summary: 'Golf with Dad', start: { dateTime: stamp(addDays(-3), 9) }, end: { dateTime: stamp(addDays(-3), 13) } },
      ],
    });
  }
  if (u.pathname === '/download/report.pdf') {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="report.pdf"' });
    return res.end(Buffer.alloc(150000, 7));
  }
  if (u.pathname === '/longpage') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><title>Study habits</title><h1>How to study</h1>${'<p>Spacing out practice beats cramming because memory consolidates between sessions. '.repeat(900)}</p>`);
  }
  if (u.pathname === '/adtest') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><title>Ad test</title><h1>Article</h1><p>Some text.</p>
      <script src="http://ads.doubleclick-test.invalid/a.js"></script><img src="http://tracker-test.invalid/p.gif"><img src="http://tracker-test.invalid/q.gif">`);
  }
  res.writeHead(404).end();
}).listen(PORT, '127.0.0.1', () => console.log(`mock on ${PORT}`));
