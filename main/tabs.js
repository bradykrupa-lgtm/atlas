// Tabs: each tab is a WebContentsView placed in the window under the toolbar.

const { WebContentsView, Menu, clipboard, shell } = require('electron');

const START = 'atlas://app/#/start';
const SEARCH = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
};

// What you type in the address bar -> a URL.
function resolveInput(input, engine = 'google') {
  const s = String(input || '').trim();
  if (!s) return START;
  const atlas = s.match(/^atlas:\/\/(?!app\/)([\w-]+)\/?(.*)$/i);
  if (atlas) return `atlas://app/#/${atlas[1].toLowerCase()}${atlas[2] ? `/${atlas[2]}` : ''}`;
  if (/^(https?|file|atlas):\/\//i.test(s) || /^about:/i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(s)) return `http://${s}`;
  if (!/\s/.test(s) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) && /\.[a-z]{2,}(:\d+)?(\/|$)/i.test(s)) return `https://${s}`;
  return (SEARCH[engine] || SEARCH.google) + encodeURIComponent(s);
}

// What the address bar shows for a URL.
function displayUrl(url) {
  if (!url || url.startsWith(START)) return '';
  const m = url.match(/^atlas:\/\/app\/(?:index\.html)?#\/([^?]*)/);
  if (m) return `atlas://${m[1]}`;
  return url;
}

let nextId = 1;

class Tabs {
  constructor({ win, preload, hooks }) {
    this.win = win;
    this.preload = preload;
    this.hooks = hooks; // { state, pageReady, navigated, titled, blockedReset, isBlocked, contextMenu, engine }
    this.list = [];
    this.activeId = null;
    this.bounds = { x: 0, y: 0, width: 800, height: 600 };
    this.closed = []; // for Cmd+Shift+T
  }

  get active() {
    return this.list.find((t) => t.id === this.activeId) || null;
  }

  byWebContents(id) {
    return this.list.find((t) => !t.wc.isDestroyed() && t.wc.id === id);
  }

  create(url = START, { background = false, index } = {}) {
    const view = new WebContentsView({
      webPreferences: {
        preload: this.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: true,
        scrollBounce: true,
        plugins: true, // built-in PDF viewer
      },
    });
    view.setBackgroundColor(url.startsWith('atlas:') ? '#0e1615' : '#FFFFFF');
    const tab = { id: nextId++, view, wc: view.webContents, title: 'New tab', url, favicon: '', loading: true, failedUrl: '', summary: null, zoom: 0 };
    const at = index ?? (this.active ? this.list.indexOf(this.active) + 1 : this.list.length);
    this.list.splice(at, 0, tab);
    this.wire(tab);
    this.win.contentView.addChildView(view);
    view.setVisible(false);
    view.setBounds(this.bounds);
    tab.wc.loadURL(url).catch(() => {});
    if (!background || !this.active) this.activate(tab.id);
    else this.emit();
    return tab;
  }

  wire(tab) {
    const { wc } = tab;
    const emit = () => this.emit();
    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      if (disposition === 'new-window' && features) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 680, webPreferences: { sandbox: true } } };
      }
      this.create(url, { background: disposition === 'background-tab' });
      return { action: 'deny' };
    });
    wc.on('page-title-updated', (e, title) => {
      tab.title = title;
      this.hooks.titled?.(tab);
      emit();
    });
    wc.on('page-favicon-updated', (e, icons) => {
      tab.favicon = icons.find((i) => /^https?:/.test(i)) || '';
      emit();
    });
    wc.on('did-start-loading', () => {
      tab.loading = true;
      emit();
    });
    wc.on('did-stop-loading', () => {
      tab.loading = false;
      emit();
    });
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.hooks.blockedReset?.(tab);
        tab.view.setBackgroundColor(details.url.startsWith('atlas:') ? '#0e1615' : '#FFFFFF');
        if (!details.url.startsWith('atlas://app/#/error')) tab.failedUrl = '';
      }
    });
    wc.on('did-navigate', (e, url) => {
      tab.url = url;
      if (!url.startsWith('atlas:')) tab.favicon = tab.favicon && sameHost(tab.favicon, url) ? tab.favicon : '';
      this.hooks.navigated?.(tab);
      emit();
    });
    wc.on('did-navigate-in-page', (e, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      this.hooks.navigated?.(tab, { inPage: true });
      this.hooks.pageReady?.(tab);
      emit();
    });
    wc.on('did-finish-load', () => this.hooks.pageReady?.(tab));
    wc.on('dom-ready', () => this.hooks.domReady?.(tab));
    wc.on('update-target-url', (e, url) => this.hooks.targetUrl?.(tab, url));
    wc.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3 = navigation was replaced, not a real error
      tab.failedUrl = url;
      const q = new URLSearchParams({ url, desc, code: String(code) });
      wc.loadURL(`atlas://app/#/error?${q}`).catch(() => {});
    });
    wc.on('render-process-gone', () => {
      tab.failedUrl = tab.url;
      wc.loadURL(`atlas://app/#/error?${new URLSearchParams({ url: tab.url, desc: 'This page crashed.', code: 'crash' })}`).catch(() => {});
    });
    wc.on('found-in-page', (e, r) => this.hooks.found?.(r));
    wc.on('context-menu', (e, params) => this.contextMenu(tab, params));
    wc.on('zoom-changed', (e, dir) => (dir === 'in' ? this.zoom(1) : this.zoom(-1)));
  }

  contextMenu(tab, p) {
    const items = [];
    const sel = (p.selectionText || '').trim();
    if (p.linkURL) {
      items.push(
        { label: 'Open link in new tab', click: () => this.create(p.linkURL, { background: true }) },
        { label: 'Open link in your other browser', click: () => shell.openExternal(p.linkURL) },
        { label: 'Download linked file', click: () => tab.wc.downloadURL(p.linkURL) },
        { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' }
      );
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push(
        { label: 'Open image in new tab', click: () => this.create(p.srcURL, { background: true }) },
        { label: 'Save image', click: () => tab.wc.downloadURL(p.srcURL) },
        { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) },
        { type: 'separator' }
      );
    }
    if (sel) {
      const short = sel.length > 30 ? `${sel.slice(0, 30)}…` : sel;
      items.push(
        { label: `Ask Atlas about "${short}"`, click: () => this.hooks.ask?.(sel) },
        { label: `Search Google for "${short}"`, click: () => this.create(resolveInput(sel, 'google')) },
        { type: 'separator' }
      );
    }
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
    else if (sel) items.push({ role: 'copy' }, { type: 'separator' });
    items.push(
      { label: 'Back', enabled: tab.wc.navigationHistory.canGoBack(), click: () => tab.wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: tab.wc.navigationHistory.canGoForward(), click: () => tab.wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => this.reload() },
      { type: 'separator' },
      { label: 'Summarize this page with Atlas', click: () => this.hooks.ask?.(null, 'summarize') },
      { type: 'separator' },
      { label: 'Inspect', click: () => tab.wc.inspectElement(p.x, p.y) }
    );
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  activate(id) {
    const tab = this.list.find((t) => t.id === id);
    if (!tab) return;
    for (const t of this.list) if (t !== tab) t.view.setVisible(false);
    this.activeId = id;
    this.hooks.activated?.(tab);
    tab.view.setBounds(this.bounds);
    tab.view.setVisible(true);
    // Keep the active page on top of any other views.
    this.win.contentView.removeChildView(tab.view);
    this.win.contentView.addChildView(tab.view);
    if (!tab.url.startsWith(START)) tab.wc.focus();
    this.emit();
  }

  close(id) {
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [tab] = this.list.splice(i, 1);
    if (!tab.url.startsWith('atlas://app/#/error')) this.closed.push(tab.url);
    this.closed = this.closed.slice(-25);
    this.win.contentView.removeChildView(tab.view);
    tab.wc.close();
    if (!this.list.length) {
      this.create(START);
      return;
    }
    if (this.activeId === id) this.activate(this.list[Math.min(i, this.list.length - 1)].id);
    else this.emit();
  }

  closeOthers(id) {
    for (const t of [...this.list]) if (t.id !== id) this.close(t.id);
  }

  reopen() {
    const url = this.closed.pop();
    if (url) this.create(url);
  }

  cycle(step) {
    if (!this.active || this.list.length < 2) return;
    const i = this.list.indexOf(this.active);
    this.activate(this.list[(i + step + this.list.length) % this.list.length].id);
  }

  select(n) {
    const tab = n === 9 ? this.list[this.list.length - 1] : this.list[n - 1];
    if (tab) this.activate(tab.id);
  }

  move(id, toIndex) {
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [tab] = this.list.splice(i, 1);
    this.list.splice(Math.max(0, Math.min(toIndex, this.list.length)), 0, tab);
    this.emit();
  }

  navigate(input, id = this.activeId) {
    const tab = this.list.find((t) => t.id === id);
    if (!tab) return;
    const url = resolveInput(input, this.hooks.engine?.());
    tab.wc.loadURL(url).catch(() => {});
    tab.wc.focus();
  }

  back() {
    const h = this.active?.wc.navigationHistory;
    if (h?.canGoBack()) h.goBack();
  }

  forward() {
    const h = this.active?.wc.navigationHistory;
    if (h?.canGoForward()) h.goForward();
  }

  reload(hard = false) {
    const t = this.active;
    if (!t) return;
    if (t.failedUrl && t.url.startsWith('atlas://app/#/error')) return t.wc.loadURL(t.failedUrl).catch(() => {});
    hard ? t.wc.reloadIgnoringCache() : t.wc.reload();
  }

  stop() {
    this.active?.wc.stop();
  }

  zoom(dir) {
    const t = this.active;
    if (!t) return;
    t.zoom = dir === 0 ? 0 : Math.max(-4, Math.min(5, t.zoom + dir * 0.5));
    t.wc.setZoomLevel(t.zoom);
    this.emit();
  }

  setBounds(rect) {
    const r = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    };
    this.bounds = r;
    for (const t of this.list) t.view.setBounds(r);
  }

  find(text, { forward = true, findNext = false } = {}) {
    const t = this.active;
    if (!t) return;
    if (!text) return t.wc.stopFindInPage('clearSelection');
    t.wc.findInPage(text, { forward, findNext });
  }

  stopFind() {
    this.active?.wc.stopFindInPage('keepSelection');
  }

  state() {
    return {
      activeId: this.activeId,
      tabs: this.list.map((t) => ({
        id: t.id,
        title: t.title || displayUrl(t.url) || 'New tab',
        url: t.failedUrl && t.url.startsWith('atlas://app/#/error') ? t.failedUrl : t.url,
        display: t.failedUrl && t.url.startsWith('atlas://app/#/error') ? t.failedUrl : displayUrl(t.url),
        favicon: t.favicon,
        internal: t.url.startsWith('atlas:'),
        loading: t.loading,
        canGoBack: !t.wc.isDestroyed() && t.wc.navigationHistory.canGoBack(),
        canGoForward: !t.wc.isDestroyed() && t.wc.navigationHistory.canGoForward(),
        blocked: this.hooks.isBlocked?.(t) || 0,
        zoom: t.zoom,
        summary: t.summary,
      })),
    };
  }

  emit() {
    this.hooks.state?.(this.state());
  }
}

function sameHost(a, b) {
  try {
    return new URL(a).hostname.split('.').slice(-2).join('.') === new URL(b).hostname.split('.').slice(-2).join('.');
  } catch {
    return false;
  }
}

module.exports = { Tabs, resolveInput, displayUrl, START };
