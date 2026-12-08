// AI summaries above search results. When a Google (or Bing, DuckDuckGo, Brave Search)
// results page loads, Atlas reads the top results and writes a short answer with numbered sources.

const coach = require('../lib/coach');

function searchInfo(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  const q = (u.searchParams.get('q') || '').trim();
  if (!q) return null;
  const h = u.hostname;
  if (/(^|\.)google\.[a-z.]+$/.test(h) && u.pathname === '/search') {
    // Skip images, videos, news, shopping and other non-web result tabs.
    if (u.searchParams.get('tbm') || ['2', '7', '28', '39'].includes(u.searchParams.get('udm'))) return null;
    return { engine: 'google', query: q };
  }
  if (/(^|\.)bing\.com$/.test(h) && u.pathname === '/search') return { engine: 'bing', query: q };
  if (/(^|\.)duckduckgo\.com$/.test(h) && (u.searchParams.get('ia') || 'web') === 'web') return { engine: 'duckduckgo', query: q };
  if (h === 'search.brave.com' && u.pathname === '/search') return { engine: 'brave', query: q };
  if (process.env.ATLAS_TEST_SEARCH && rawUrl.startsWith(process.env.ATLAS_TEST_SEARCH)) return { engine: 'google', query: q };
  return null;
}

// Runs inside the results page and returns the top organic results.
const EXTRACT = `(() => {
  const out = [];
  const seen = new Set();
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const add = (a, title, box, snippetSel) => {
    if (!a || !a.href || !/^https?:/.test(a.href)) return;
    let host = '';
    try { host = new URL(a.href).hostname; } catch { return; }
    if (/(^|\\.)(google|bing|duckduckgo|brave)\\.[a-z.]+$/.test(host) && !/\\/url\\?/.test(a.href)) return;
    if (seen.has(a.href)) return;
    title = clean(title);
    if (!title) return;
    let snippet = '';
    if (box) {
      const s = snippetSel && box.querySelector(snippetSel);
      snippet = clean(s ? s.innerText : box.innerText).replace(title, '').slice(0, 500);
    }
    seen.add(a.href);
    out.push({ title: title.slice(0, 200), url: a.href, snippet });
  };
  // Google
  document.querySelectorAll('#search a h3, #rso a h3').forEach((h3) => {
    const a = h3.closest('a');
    const box = h3.closest('.MjjYud, .g, [data-hveid], [data-sokoban-container]') || a.parentElement;
    add(a, h3.innerText, box, '.VwiC3b, [data-sncf], .ITZIwc');
  });
  // Bing
  document.querySelectorAll('li.b_algo').forEach((li) => add(li.querySelector('h2 a'), li.querySelector('h2')?.innerText, li, '.b_caption p, p'));
  // DuckDuckGo
  document.querySelectorAll('article[data-testid="result"]').forEach((art) =>
    add(art.querySelector('a[data-testid="result-title-a"]'), art.querySelector('h2')?.innerText, art, '[data-result="snippet"]'));
  // Brave Search
  document.querySelectorAll('#results .snippet[data-type="web"]').forEach((el) =>
    add(el.querySelector('a'), (el.querySelector('.title') || el.querySelector('a'))?.innerText, el, '.snippet-description, .generic-snippet'));
  // Anything else that looks like a results page
  if (out.length < 2) document.querySelectorAll('main h3 a, main h2 a, h3 > a').forEach((a) => add(a, a.innerText, a.closest('li, article, div'), null));
  return out.slice(0, 8);
})()`;

class SearchSummaries {
  constructor({ enabled, complete, send, compact }) {
    this.compact = compact || (() => false);
    this.enabled = enabled; // () => boolean
    this.complete = complete; // (prompt) => Promise<string>
    this.send = send; // (tabId, payload)
    this.cache = new Map(); // query -> { text, sources }
    this.latest = new Map(); // tabId -> query being summarized
  }

  clear(tabId) {
    this.latest.delete(tabId);
    this.send(tabId, null);
  }

  async onPage(tabId, webContents) {
    const info = searchInfo(webContents.getURL());
    if (!info) return this.clear(tabId);
    if (!this.enabled()) return this.send(tabId, { status: 'off', query: info.query });
    if (this.latest.get(tabId) === info.query && this.cache.has(info.query)) {
      return this.send(tabId, { status: 'done', query: info.query, ...this.cache.get(info.query) });
    }
    this.latest.set(tabId, info.query);
    if (this.cache.has(info.query)) return this.send(tabId, { status: 'done', query: info.query, ...this.cache.get(info.query) });

    this.send(tabId, { status: 'loading', query: info.query });
    await new Promise((r) => setTimeout(r, 600)); // let late results render
    if (this.latest.get(tabId) !== info.query || webContents.isDestroyed()) return;

    let results = [];
    try {
      results = await webContents.executeJavaScript(EXTRACT, true);
    } catch {}
    if (this.latest.get(tabId) !== info.query) return;
    if (!results || results.length < 2) return this.send(tabId, { status: 'none', query: info.query });

    try {
      const text = await this.complete(coach.searchPrompt(info.query, results, { compact: this.compact() }));
      const sources = results.map((r, i) => ({ n: i + 1, title: r.title, url: r.url }));
      const entry = { text: text.trim(), sources };
      this.cache.set(info.query, entry);
      if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value);
      if (this.latest.get(tabId) === info.query) this.send(tabId, { status: 'done', query: info.query, ...entry });
    } catch (e) {
      if (this.latest.get(tabId) === info.query) this.send(tabId, { status: 'error', query: info.query, error: e.message });
    }
  }
}

module.exports = { SearchSummaries, searchInfo };
