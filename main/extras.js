// Browser extras: Chrome bookmark sync, downloads, the link-preview bubble, and Google's look.

const fs = require('fs');
const path = require('path');
const { WebContentsView, shell } = require('electron');
const importers = require('./importers');
const { newId } = require('../lib/store');

// ---------- bookmarks: mirror the personal Chrome profile ----------

function pickProfile(profiles, preferred, googleEmail) {
  return (
    profiles.find((p) => p.folder === preferred) ||
    (googleEmail && profiles.find((p) => p.email.toLowerCase() === googleEmail.toLowerCase())) ||
    profiles.find((p) => /@gmail\.com$/i.test(p.email)) ||
    profiles[0] ||
    null
  );
}

function syncChromeBookmarks(store, googleEmail) {
  const b = store.data.browser;
  b.sync = { enabled: true, ...(b.sync || {}) };
  if (!b.sync.enabled) return b.sync;
  const { installed, profiles } = importers.listProfiles('chrome');
  if (!installed) return Object.assign(b.sync, { error: 'Chrome is not installed on this Mac.', lastTry: new Date().toISOString() });
  const prof = pickProfile(profiles, b.sync.profile, googleEmail);
  if (!prof) return Object.assign(b.sync, { error: 'No personal Chrome profile with bookmarks was found.', lastTry: new Date().toISOString() });
  let items;
  try {
    items = importers.readBookmarks('chrome', prof.folder);
  } catch (e) {
    return Object.assign(b.sync, { error: `Couldn't read Chrome bookmarks: ${e.message}`, lastTry: new Date().toISOString() });
  }
  const synced = new Map(b.bookmarks.filter((x) => x.source === 'chrome-sync' || x.source === 'chrome').map((x) => [x.url, x]));
  const own = b.bookmarks.filter((x) => x.source !== 'chrome-sync' && x.source !== 'chrome');
  const ownUrls = new Set(own.map((x) => x.url));
  const seen = new Set();
  const mirrored = [];
  for (const it of items) {
    if (ownUrls.has(it.url) || seen.has(it.url)) continue;
    seen.add(it.url);
    const prev = synced.get(it.url);
    mirrored.push({ id: prev?.id || newId(), title: it.title, url: it.url, folder: it.folder, source: 'chrome-sync', addedAt: prev?.addedAt || new Date().toISOString() });
  }
  b.bookmarks = [...own, ...mirrored];
  Object.assign(b.sync, { profile: prof.folder, profileName: prof.name, email: prof.email, count: mirrored.length, lastSync: new Date().toISOString(), error: '' });
  store.save();
  return b.sync;
}

// ---------- downloads ----------

class Downloads {
  constructor({ store, send, notify, downloadsDir, onDone }) {
    this.onDone = onDone;
    this.store = store;
    this.send = send;
    this.notify = notify;
    this.dir = downloadsDir;
    this.active = new Map(); // id -> { item, entry }
  }

  get list() {
    const b = this.store.data.browser;
    b.downloads = b.downloads || [];
    return b.downloads;
  }

  snapshot() {
    const live = [...this.active.values()].map(({ item, entry }) => ({ ...entry, received: item.getReceivedBytes(), total: item.getTotalBytes(), state: 'progressing' }));
    const recent = [...live, ...this.list.filter((d) => !this.active.has(d.id))].slice(0, 30);
    let got = 0;
    let total = 0;
    for (const d of live) {
      got += d.received;
      total += d.total || 0;
    }
    return { active: live.length, progress: total ? got / total : live.length ? 0.05 : 1, recent };
  }

  emit() {
    this.send('downloads', this.snapshot());
  }

  handle(item) {
    const ext = path.extname(item.getFilename());
    const base = path.basename(item.getFilename(), ext) || 'download';
    let target = path.join(this.dir, item.getFilename() || `download${ext}`);
    for (let i = 1; fs.existsSync(target); i++) target = path.join(this.dir, `${base} (${i})${ext}`);
    item.setSavePath(target);
    const entry = { id: newId(), name: path.basename(target), path: target, url: item.getURL(), startedAt: new Date().toISOString(), total: item.getTotalBytes(), received: 0, state: 'progressing' };
    this.active.set(entry.id, { item, entry });
    this.emit();
    let last = 0;
    item.on('updated', () => {
      if (Date.now() - last > 300) {
        last = Date.now();
        this.emit();
      }
    });
    item.once('done', (e, state) => {
      this.active.delete(entry.id);
      const done = { ...entry, state, received: item.getReceivedBytes(), total: item.getTotalBytes() || item.getReceivedBytes(), finishedAt: new Date().toISOString() };
      this.list.unshift(done);
      if (this.list.length > 200) this.list.length = 200;
      this.store.save();
      this.emit();
      this.onDone?.();
      if (state === 'completed') {
        this.send('toast', { text: `Downloaded ${done.name}`, action: 'Show in Finder', path: done.path });
        this.notify('Download finished', done.name, () => shell.showItemInFolder(done.path));
      } else if (state !== 'cancelled') {
        this.send('toast', { text: `Download failed: ${done.name}`, bad: true });
      }
    });
  }

  find(id) {
    return this.list.find((d) => d.id === id) || this.active.get(id)?.entry;
  }

  cancel(id) {
    this.active.get(id)?.item.cancel();
  }

  open(id) {
    const d = this.find(id);
    if (d && fs.existsSync(d.path)) return shell.openPath(d.path);
    throw Object.assign(new Error('That file was moved or deleted.'), { status: 404 });
  }

  show(id) {
    const d = this.find(id);
    if (d && fs.existsSync(d.path)) return shell.showItemInFolder(d.path);
    shell.openPath(this.dir);
  }

  clear() {
    this.store.data.browser.downloads = [];
    this.store.save();
    this.emit();
  }
}

// ---------- link-preview bubble (bottom-left, like Chrome) ----------

const BUBBLE_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden}
div{display:inline-block;max-width:100%;box-sizing:border-box;padding:3px 9px;font:12px -apple-system,BlinkMacSystemFont,sans-serif;
color:#dfe5dc;background:#151f1e;border:1px solid rgba(244,244,238,.14);border-radius:0 6px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style><div id="u"></div>`;

class LinkBubble {
  constructor(win) {
    this.win = win;
    this.view = new WebContentsView({ webPreferences: { sandbox: true, javascript: true } });
    this.view.setBackgroundColor('#00000000');
    this.view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(BUBBLE_HTML)}`);
    this.view.setVisible(false);
    this.win.contentView.addChildView(this.view);
    this.content = { x: 0, y: 0, width: 800, height: 600 };
  }

  setContent(rect) {
    this.content = rect;
  }

  show(url) {
    if (!url || this.win.isDestroyed()) return this.hide();
    const text = url.length > 300 ? `${url.slice(0, 300)}…` : url;
    const width = Math.min(Math.round(this.content.width * 0.6), 20 + text.length * 6.6);
    this.view.webContents.executeJavaScript(`document.getElementById('u').textContent = ${JSON.stringify(text)}`).catch(() => {});
    this.view.setBounds({ x: this.content.x, y: this.content.y + this.content.height - 22, width: Math.max(80, width), height: 22 });
    // Keep the bubble above the page.
    this.win.contentView.removeChildView(this.view);
    this.win.contentView.addChildView(this.view);
    this.view.setVisible(true);
  }

  hide() {
    if (!this.win.isDestroyed()) this.view.setVisible(false);
  }
}

// ---------- Google Search in Atlas colors ----------

const GOOGLE_CSS = `
html, body, #main, #cnt, #rcnt, #center_col, #search, #rso, #botstuff, #appbar, #top_nav, #searchform, .sfbg, .minidiv .sfbg,
#hdtb, #hdtbMenus, .MjjYud, .ULSxyf, .g, .GyAeWb, .s6JM6d, .dodTBe, .appbar, .k8XOCe, .e9EfHf, .yg51vc, footer, #footcnt, .fbar {
  background-color: #0b1110 !important;
}
body, #rso, #center_col { color: #dfe5dc !important; }
a h3, h3.LC20lb, .DKV0Md { color: #cef79e !important; }
a:visited h3, a:visited .LC20lb { color: #a7d483 !important; }
a { color: #a7e26e; }
cite, .VuuXrf, .qLRx3b, .tjvcx, .byrV5b, .GvPZzd { color: #a3bab6 !important; }
.VwiC3b, .yXK7lf, .lEBKkf, .ITZIwc { color: #c9d3cf !important; }
.RNNXgb, .A8SBwf .RNNXgb, .emcav .RNNXgb { background: #1d2b29 !important; border: 1px solid rgba(244,244,238,.12) !important; box-shadow: none !important; }
.gLFyf, textarea.gLFyf, input.gLFyf { color: #f1f1ec !important; }
.aajZCb, .UUbT9, .erkvQe { background: #151f1e !important; border-color: rgba(244,244,238,.12) !important; }
.sbct, .sbl1, .wM6W7d span { color: #dfe5dc !important; }
.hdtb-mitem a, .hdtb-mitem, .YmvwI, .LatpMc, .nPDzT { color: #a3bab6 !important; }
.hdtb-msel, .YmvwI[aria-current="page"], [selected] > .YmvwI { color: #a7e26e !important; border-color: #a7e26e !important; }
hr, .O3JH7, .GmE3X, .appbar, #appbar, .sfbg { border-color: rgba(244,244,238,.1) !important; }
.kp-wholepage, .xpdopen, .ifM9O, .cUnQKe, .related-question-pair, .wDYxhc, .Ww4FFb, .liYKde, .wHYlTd, .MBeuO {
  background-color: #151f1e !important; border-color: rgba(244,244,238,.1) !important; color: #dfe5dc !important;
}
.related-question-pair span, .wDYxhc span, .kno-rdesc span { color: #dfe5dc !important; }
::selection { background: rgba(167,226,110,.35); }
`;

function isGoogleSearch(url) {
  try {
    const u = new URL(url);
    return /(^|\.)google\.[a-z.]+$/.test(u.hostname) && (u.pathname === '/search' || u.pathname === '/');
  } catch {
    return false;
  }
}

module.exports = { syncChromeBookmarks, Downloads, LinkBubble, GOOGLE_CSS, isGoogleSearch };
