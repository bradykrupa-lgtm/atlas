// Atlas: a browser with a personal assistant built in.

const { app, BrowserWindow, ipcMain, session, protocol, net, Menu, shell, Notification, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const { Store } = require('../lib/store');
const ai = require('../lib/ai');
const secrets = require('./secrets');
const { Google } = require('./google');
const { AdBlock, hostOf } = require('./adblock');
const { SearchSummaries } = require('./search');
const { PfyWatch, PFY_SITE } = require('./pfy');
const { startReminders } = require('./reminders');
const { createApi } = require('./api');
const { Tabs, resolveInput, START } = require('./tabs');
const { buildMenu } = require('./menu');
const { Updater } = require('./updater');
const { AppleAI } = require('./appleai');
const { syncChromeBookmarks, Downloads, LinkBubble, GOOGLE_CSS, isGoogleSearch } = require('./extras');

const ROOT = path.join(__dirname, '..');
const UI = path.join(ROOT, 'ui');

app.setName('Atlas');
nativeTheme.themeSource = 'dark'; // always dark: menus, dialogs, scrollbars and sites that support dark mode
if (process.env.ATLAS_USER_DATA) app.setPath('userData', process.env.ATLAS_USER_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'atlas', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Look like regular Chrome to websites.
const major = process.versions.chrome.split('.')[0];
app.userAgentFallback = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let tabs = null;
let store;
let google;
let adblock;
let summaries;
let pfy;
let api;
let updater;
let appleAI;
let downloads;
let bubble = null;
const pendingUrls = [];

const aiConfig = () => ({ ...ai.resolveConfig({ ...store.config, anthropicKey: secrets.open(store.config.anthropicKey) }), appleAI });

function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  if (onClick) n.on('click', onClick);
  n.show();
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// Tell the side panel and any open Atlas pages that data changed.
function broadcastChanged(what) {
  send('changed', what);
  for (const t of tabs?.list || []) if (!t.wc.isDestroyed() && t.url.startsWith('atlas:')) t.wc.send('changed', what);
}

function saveSession() {
  if (!tabs) return;
  const urls = tabs.list.map((t) => (t.failedUrl && t.url.startsWith('atlas://app/#/error') ? t.failedUrl : t.url));
  store.data.browser.session = { tabs: urls, active: Math.max(0, tabs.list.indexOf(tabs.active)) };
  store.saveSoon();
}

function recordHistory(tab, { inPage } = {}) {
  if (!/^https?:/.test(tab.url)) return;
  const h = store.data.browser.history;
  if (h[0]?.url === tab.url) return;
  if (inPage && h[0] && hostOf(h[0].url) === hostOf(tab.url) && Date.now() - new Date(h[0].at) < 3000) h.shift();
  h.unshift({ url: tab.url, title: tab.title || tab.url, at: new Date().toISOString() });
  if (h.length > 3000) h.length = 3000;
  store.saveSoon();
}

async function getActivePage() {
  const t = tabs?.active;
  if (!t) return null;
  if (t.url.startsWith('atlas:')) return { title: t.title, url: t.url, text: '', internal: true };
  try {
    return await t.wc.executeJavaScript(
      `({ title: document.title, url: location.href, selection: String(getSelection()).slice(0, 4000), text: (document.body ? document.body.innerText : '').slice(0, 20000) })`,
      true
    );
  } catch {
    return { title: t.title, url: t.url, text: '' };
  }
}

function openUrl(url, { newTab = true } = {}) {
  if (!tabs) return pendingUrls.push(url);
  const resolved = resolveInput(url, store.data.browser.searchEngine);
  if (newTab || !tabs.active) tabs.create(resolved);
  else tabs.navigate(resolved);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
  }
}

function appInfo() {
  let openAtLogin = false;
  try {
    openAtLogin = app.getLoginItemSettings().openAtLogin;
  } catch {}
  return {
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    isDefaultBrowser: app.isDefaultProtocolClient('https'),
    openAtLogin,
    dataDir: store.dir,
  };
}

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 760,
    minHeight: 500,
    title: 'Atlas',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 15 },
    backgroundColor: '#0b1110',
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload', 'shell.js'),
      partition: 'persist:atlas-shell',
      sandbox: true,
      contextIsolation: true,
    },
  });
  if (process.env.ATLAS_TEST) win.setPosition(0, 0);
  win.loadFile(path.join(UI, 'shell', 'shell.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    openUrl(url);
    return { action: 'deny' };
  });

  tabs = new Tabs({
    win,
    preload: path.join(ROOT, 'preload', 'internal.js'),
    hooks: {
      engine: () => store.data.browser.searchEngine,
      state: (state) => {
        send('tabs', state);
        saveSession();
      },
      navigated: (tab, opts) => recordHistory(tab, opts),
      titled: (tab) => {
        const h = store.data.browser.history[0];
        if (h && h.url === tab.url) h.title = tab.title;
      },
      pageReady: (tab) => summaries.onPage(tab.id, tab.wc),
      blockedReset: (tab) => adblock.resetCount(tab.wc.id),
      isBlocked: (tab) => (tab.wc.isDestroyed() ? 0 : adblock.count(tab.wc.id)),
      found: (r) => send('found', { matches: r.matches, active: r.activeMatchOrdinal }),
      targetUrl: (tab, url) => (tab.id === tabs.activeId ? bubble?.show(url) : null),
      activated: () => bubble?.hide(),
      domReady: (tab) => {
        if (isGoogleSearch(tab.wc.getURL())) tab.wc.insertCSS(GOOGLE_CSS).catch(() => {});
      },
      ask: (text, mode) => send('ask', { text, mode }),
    },
  });

  bubble = new LinkBubble(win);

  win.on('close', () => {
    saveSession();
    store.flush();
  });
  win.on('closed', () => {
    for (const t of tabs.list) if (!t.wc.isDestroyed()) t.wc.close();
    win = null;
    tabs = null;
  });

  win.webContents.once('did-finish-load', () => {
    const s = store.data.browser.session;
    const urls = (s.tabs || []).filter(Boolean).slice(0, 40);
    if (urls.length) {
      urls.forEach((u, i) => tabs.create(u, { background: i !== (s.active || 0) }));
    } else {
      tabs.create(START);
    }
    while (pendingUrls.length) openUrl(pendingUrls.shift());
    send('panel', { open: store.data.browser.panelOpen });
    if (process.env.ATLAS_TEST_SCRIPT) require(path.resolve(process.env.ATLAS_TEST_SCRIPT))({ app, win, tabs, store, api, send });
  });
}

// ---------- IPC ----------

function fromTrusted(event) {
  if (win && event.sender === win.webContents) return true;
  const url = event.senderFrame?.url || '';
  return url.startsWith('atlas://app/');
}

function wireIpc() {
  ipcMain.handle('api', async (event, method, p, body) => {
    if (!fromTrusted(event)) return { ok: false, status: 403, error: 'Not allowed' };
    return api(method, p, body);
  });

  const shellOnly = (channel, fn) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!win || event.sender !== win.webContents) return null;
      return fn(...args);
    });

  shellOnly('tab:new', (url) => tabs.create(url ? resolveInput(url, store.data.browser.searchEngine) : START) && null);
  shellOnly('tab:close', (id) => tabs.close(id ?? tabs.activeId));
  shellOnly('tab:activate', (id) => tabs.activate(id));
  shellOnly('tab:move', (id, index) => tabs.move(id, index));
  shellOnly('tab:navigate', (input) => tabs.navigate(input));
  shellOnly('tab:back', () => tabs.back());
  shellOnly('tab:forward', () => tabs.forward());
  shellOnly('tab:reload', () => tabs.reload());
  shellOnly('tab:stop', () => tabs.stop());
  shellOnly('tab:state', () => tabs.state());
  shellOnly('tab:menu', (id) => {
    Menu.buildFromTemplate([
      { label: 'New tab to the right', click: () => tabs.create(START, { index: tabs.list.findIndex((t) => t.id === id) + 1 }) },
      { label: 'Reload', click: () => tabs.list.find((t) => t.id === id)?.wc.reload() },
      { label: 'Duplicate', click: () => tabs.create(tabs.list.find((t) => t.id === id)?.url || START) },
      { type: 'separator' },
      { label: 'Close tab', click: () => tabs.close(id) },
      { label: 'Close other tabs', click: () => tabs.closeOthers(id) },
    ]).popup({ window: win });
  });
  shellOnly('layout', (rect) => {
    tabs?.setBounds(rect);
    bubble?.setContent(rect);
  });
  shellOnly('downloads:menu', () => {
    const snap = downloads.snapshot();
    const size = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
    const items = snap.recent.slice(0, 8).map((d) => ({
      label: d.state === 'progressing' ? `${d.name}  ${d.total ? `${Math.round((d.received / d.total) * 100)}% of ${size(d.total)}` : size(d.received)}` : `${d.name}  ${d.state === 'completed' ? size(d.total) : d.state}`,
      click: () => (d.state === 'progressing' ? downloads.cancel(d.id) : d.state === 'completed' ? downloads.show(d.id) : null),
      toolTip: d.state === 'progressing' ? 'Click to cancel' : 'Show in Finder',
    }));
    Menu.buildFromTemplate([
      ...(items.length ? items : [{ label: 'No downloads yet', enabled: false }]),
      { type: 'separator' },
      { label: 'Show all downloads', click: () => openUrl('atlas://downloads') },
      { label: 'Open Downloads folder', click: () => shell.openPath(app.getPath('downloads')) },
    ]).popup({ window: win });
  });
  shellOnly('downloads:state', () => downloads.snapshot());
  shellOnly('find', (text, opts) => tabs.find(text, opts));
  shellOnly('find:stop', () => tabs.stopFind());
  shellOnly('panel', (open) => {
    store.data.browser.panelOpen = Boolean(open);
    store.saveSoon();
  });
  shellOnly('open', (url, opts) => openUrl(url, opts));
  shellOnly('summary:retry', () => {
    const t = tabs.active;
    if (t) {
      summaries.cache.clear();
      summaries.latest.delete(t.id);
      summaries.onPage(t.id, t.wc);
    }
  });
  shellOnly('shield:menu', () => {
    const t = tabs.active;
    const host = t && /^https?:/.test(t.url) ? hostOf(t.url) : '';
    const st = adblock.status();
    const siteAllowed = host && st.allow.includes(host);
    Menu.buildFromTemplate([
      { label: st.ready ? `${adblock.count(t?.wc.id)} ads and trackers blocked on this page` : st.error || 'Ad blocker is loading…', enabled: false },
      { type: 'separator' },
      ...(host
        ? [{
            label: siteAllowed ? `Block ads on ${host}` : `Allow ads on ${host}`,
            click: () => {
              adblock.setSiteAllowed(host, !siteAllowed);
              t.wc.reload();
              tabs.emit();
            },
          }]
        : []),
      {
        label: st.enabled ? 'Turn ad blocker off everywhere' : 'Turn ad blocker on',
        click: () => {
          adblock.setEnabled(!st.enabled);
          t?.wc.reload();
          broadcastChanged('adblock');
        },
      },
    ]).popup({ window: win });
  });
  shellOnly('bookmark:toggle', async () => {
    const t = tabs.active;
    if (!t || !/^https?:/.test(t.url)) return { bookmarked: false };
    const r = await api('POST', '/api/bookmarks/toggle', { url: t.url, title: t.title });
    return r.data;
  });
  shellOnly('bookmark:is', (url) => store.data.browser.bookmarks.some((b) => b.url === url));
}

// ---------- browser plumbing ----------

function wireSession() {
  const ses = session.defaultSession;

  protocol.handle('atlas', (req) => {
    const u = new URL(req.url);
    if (u.host !== 'app') return new Response('Not found', { status: 404 });
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '' || p === '/index.html') p = '/app/index.html';
    const file = path.normalize(path.join(UI, p));
    if (!file.startsWith(UI + path.sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Ask before a site uses your camera, mic, location or notifications.
  const decided = new Map();
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'window-management'].includes(permission)) return callback(true);
    const askable = { media: 'use your camera and microphone', geolocation: 'see your location', notifications: 'send you notifications', 'display-capture': 'see your screen', midi: 'use MIDI devices' };
    if (!askable[permission]) return callback(false);
    const origin = (() => { try { return new URL(details.requestingUrl).origin; } catch { return ''; } })();
    const key = `${origin}|${permission}`;
    if (decided.has(key)) return callback(decided.get(key));
    if (!win) return callback(false);
    dialog
      .showMessageBox(win, {
        type: 'question',
        buttons: ['Allow', 'Block'],
        defaultId: 1,
        cancelId: 1,
        message: `Allow ${hostOf(origin) || 'this site'} to ${askable[permission]}?`,
      })
      .then(({ response }) => {
        decided.set(key, response === 0);
        callback(response === 0);
      });
  });

  ses.on('will-download', (event, item) => downloads.handle(item));
  ipcMain.handle('show-file', (event, p) => {
    if (win && event.sender === win.webContents && p && fs.existsSync(p)) shell.showItemInFolder(p);
  });
}

// ---------- start ----------

app.on('open-url', (event, url) => {
  event.preventDefault();
  openUrl(url);
});

app.on('second-instance', (event, argv) => {
  const url = argv.find((a) => /^https?:\/\//.test(a));
  if (url) openUrl(url);
  else if (win) win.focus();
});

app.whenReady().then(async () => {
  store = new Store(path.join(app.getPath('userData'), 'atlas-data'));
  if (process.env.ATLAS_TEST_DOWNLOADS) app.setPath('downloads', process.env.ATLAS_TEST_DOWNLOADS);
  downloads = new Downloads({ store, send, notify, downloadsDir: app.getPath('downloads'), onDone: () => broadcastChanged('downloads') });
  appleAI = new AppleAI({
    dir: path.join(app.getPath('userData'), 'bin'),
    // Packed apps keep this file outside the archive so Apple's compiler can read it.
    source: path.join(ROOT, 'native', 'AtlasAppleAI.swift').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`),
    onState: () => broadcastChanged('ai'),
  });
  google = new Google(store);
  adblock = new AdBlock({
    session: session.defaultSession,
    cacheFile: path.join(app.getPath('userData'), 'adblock-engine.bin'),
    store,
    onCount: (wcId, n) => {
      const t = tabs?.byWebContents(wcId);
      if (t && t.id === tabs.activeId) send('blocked', { tabId: t.id, count: n });
    },
  });
  summaries = new SearchSummaries({
    enabled: () => store.data.browser.summaries.enabled,
    complete: async (prompt) => {
      const cfg = aiConfig();
      return ai.complete(cfg, { ...prompt, maxTokens: 600, model: cfg.summaryModel, timeoutMs: 120_000 });
    },
    compact: () => aiConfig().provider === 'apple',
    send: (tabId, payload) => {
      const t = tabs?.list.find((x) => x.id === tabId);
      if (t) t.summary = payload;
      send('summary', { tabId, summary: payload });
    },
  });
  pfy = new PfyWatch({ store, notify, onUpdate: () => broadcastChanged('pfy') });
  updater = new Updater({
    app,
    onState: (st) => {
      send('update', st);
      if (st.status === 'ready') notify(`Atlas ${st.latest} is ready`, 'It installs when you quit Atlas, or restart now from the Atlas panel.');
    },
  });

  api = createApi({
    store,
    google,
    adblock,
    pfy,
    pfyUrl: PFY_SITE,
    updater,
    appleAI,
    downloads,
    syncBookmarks: () => syncChromeBookmarks(store, google.status().email),
    quit: () => app.quit(),
    aiConfig,
    getActivePage,
    openUrl,
    appInfo,
    onChanged: broadcastChanged,
    setOpenAtLogin: (on) => app.setLoginItemSettings({ openAtLogin: on }),
    makeDefaultBrowser: () => app.setAsDefaultProtocolClient('http') && app.setAsDefaultProtocolClient('https'),
    exportData: async () => {
      const { filePath, canceled } = await dialog.showSaveDialog(win, {
        defaultPath: path.join(app.getPath('documents'), `atlas-backup-${new Date().toISOString().slice(0, 10)}.json`),
      });
      if (canceled || !filePath) return { saved: false };
      fs.writeFileSync(filePath, JSON.stringify(store.data, null, 2));
      return { saved: true, path: filePath };
    },
  });

  wireSession();
  wireIpc();
  Menu.setApplicationMenu(
    buildMenu({
      app,
      tabs: () => tabs,
      send,
      openUrl,
      newWindow: () => !win && createWindow(),
      savePage: async () => {
        const t = tabs?.active;
        if (!t || !/^https?:/.test(t.url)) return;
        const name = `${(t.title || 'page').replace(/[\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page'}.html`;
        const { filePath, canceled } = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name) });
        if (!canceled && filePath) {
          await t.wc.savePage(filePath, 'HTMLComplete');
          send('toast', { text: `Saved ${path.basename(filePath)}`, action: 'Show in Finder', path: filePath });
        }
      },
      checkUpdates: () => {
        send('panel', { open: true, view: 'today' });
        updater.check();
      },
    })
  );
  createWindow();
  adblock.init().then(() => broadcastChanged('adblock'));
  startReminders({
    store,
    notify: (t) => {
      notify('Atlas reminder', t.text, () => {
        if (!win) createWindow();
        win.show();
        send('panel', { open: true, view: 'todos' });
      });
      broadcastChanged('todos');
    },
  });
  pfy.start();
  updater.start();
  appleAI.ensure(); // builds the bridge the first time, then checks the model
  // Keep bookmarks in step with the personal Chrome profile.
  const doSync = () => {
    try {
      syncChromeBookmarks(store, google.status().email);
      broadcastChanged('bookmarks');
    } catch (e) {
      console.error('bookmark sync:', e.message);
    }
  };
  setTimeout(doSync, 3000);
  setInterval(doSync, 3600 * 1000);

  app.on('activate', () => {
    if (!win) createWindow();
  });
});

// On a Mac, Atlas keeps running in the Dock after its window closes, so reminders still go off.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || process.env.ATLAS_TEST) app.quit();
});

app.on('before-quit', () => {
  store?.flush();
  updater?.apply({ relaunch: false }); // install a downloaded update while Atlas is closed
});
