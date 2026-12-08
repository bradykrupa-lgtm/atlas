// Programs For You site watch: Atlas loads programsforyou.com in a hidden window every few hours,
// reads each page (so it works even if the site is built with JavaScript), notes what changed,
// and tells you if the site goes down.

const crypto = require('crypto');
const { BrowserWindow, session } = require('electron');

const SITE = process.env.ATLAS_PFY_URL || 'https://programsforyou.com';
const EVERY_MS = 3 * 3600 * 1000;
const MAX_PAGES = 10;

const READ_PAGE = `(() => {
  const text = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
  const links = [...document.querySelectorAll('a[href]')].map((a) => a.href);
  return { title: document.title, text: text.slice(0, 6000), links };
})()`;

function hash(s) {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
}

class PfyWatch {
  constructor({ store, notify, onUpdate }) {
    this.store = store;
    this.notify = notify;
    this.onUpdate = onUpdate;
    this.running = false;
    this.timer = null;
  }

  start() {
    setTimeout(() => this.check().catch(() => {}), 15_000);
    this.timer = setInterval(() => this.check().catch(() => {}), EVERY_MS);
  }

  async readPage(win, url) {
    const t0 = Date.now();
    await Promise.race([
      win.loadURL(url),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timed out after 25s')), 25_000)),
    ]);
    await new Promise((r) => setTimeout(r, 1200)); // let client-side rendering finish
    const page = await win.webContents.executeJavaScript(READ_PAGE, true);
    return { ...page, ms: Date.now() - t0 };
  }

  async check() {
    if (this.running) return this.store.data.pfy.site;
    this.running = true;
    const prev = this.store.data.pfy.site || { pages: [], changes: [] };
    const now = new Date().toISOString();
    const win = new BrowserWindow({
      show: false,
      webPreferences: { session: session.fromPartition('atlas-pfy-watch'), sandbox: true, javascript: true, images: false },
    });
    win.webContents.setAudioMuted(true);
    const site = { checkedAt: now, up: false, ms: 0, error: '', pages: [], changes: [...(prev.changes || [])] };
    try {
      const origin = new URL(SITE).origin;
      const rootKey = new URL(SITE).pathname.replace(/\/+$/, '') || '/';
      const queue = [SITE];
      const seen = new Set();
      while (queue.length && site.pages.length < MAX_PAGES) {
        const url = queue.shift();
        const key = new URL(url).pathname.replace(/\/+$/, '') || '/';
        if (seen.has(key)) continue;
        seen.add(key);
        let page;
        try {
          page = await this.readPage(win, url);
        } catch (e) {
          if (key === rootKey) throw e;
          continue;
        }
        if (key === rootKey) {
          site.up = true;
          site.ms = page.ms;
        }
        site.pages.push({ path: key, title: page.title || key, text: page.text, hash: hash(page.text) });
        for (const link of page.links) {
          try {
            const u = new URL(link);
            const under = rootKey === '/' || u.pathname.startsWith(rootKey);
            if (u.origin === origin && under && !/\.(pdf|png|jpe?g|svg|zip)$/i.test(u.pathname)) queue.push(u.origin + u.pathname);
          } catch {}
        }
      }
    } catch (e) {
      site.error = e.message || 'no response';
    } finally {
      win.destroy();
    }

    if (site.up) {
      const before = new Map((prev.pages || []).map((p) => [p.path, p.hash]));
      if (before.size) {
        for (const p of site.pages) {
          if (!before.has(p.path)) site.changes.unshift({ path: p.path, kind: 'new page', at: now });
          else if (before.get(p.path) !== p.hash) site.changes.unshift({ path: p.path, kind: 'changed', at: now });
        }
        const nowPaths = new Set(site.pages.map((p) => p.path));
        for (const path of before.keys()) if (!nowPaths.has(path)) site.changes.unshift({ path, kind: 'gone', at: now });
      }
    } else {
      site.pages = prev.pages || [];
      if (prev.up !== false) this.notify?.('programsforyou.com is not responding', site.error || 'Atlas could not load the site.');
    }
    site.changes = site.changes.slice(0, 30);
    this.store.data.pfy.site = site;
    this.store.save();
    this.running = false;
    this.onUpdate?.(site);
    return site;
  }
}

module.exports = { PfyWatch, PFY_SITE: SITE };
