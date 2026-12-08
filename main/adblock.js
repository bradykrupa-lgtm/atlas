// Built-in ad and tracker blocking, using Ghostery's open-source filter engine
// (the EasyList-style lists that uBlock Origin and Brave also build on).

const fs = require('fs');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const REFRESH_MS = 3 * 24 * 3600 * 1000; // refresh filter lists every 3 days

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

class AdBlock {
  constructor({ session, cacheFile, store, onCount }) {
    this.session = session;
    this.cacheFile = cacheFile;
    this.store = store;
    this.onCount = onCount;
    this.blocker = null;
    this.counts = new Map(); // webContentsId -> blocked on current page
    this.total = 0;
    this.error = '';
  }

  get settings() {
    return this.store.data.browser.adblock;
  }

  allowed(host) {
    return Boolean(host) && this.settings.allow.includes(host);
  }

  async init() {
    try {
      if (fs.existsSync(this.cacheFile) && Date.now() - fs.statSync(this.cacheFile).mtimeMs > REFRESH_MS) {
        fs.rmSync(this.cacheFile, { force: true });
      }
      const caching = { path: this.cacheFile, read: fs.promises.readFile, write: fs.promises.writeFile };
      this.blocker = process.env.ATLAS_TEST_FILTERS
        ? ElectronBlocker.parse(fs.readFileSync(process.env.ATLAS_TEST_FILTERS, 'utf8'))
        : await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, caching);
    } catch (e) {
      this.error = 'Ad blocker lists could not be downloaded. Atlas will try again next launch.';
      console.error('adblock init failed:', e.message);
      return;
    }

    // Per-site switch: when you turn blocking off for a site, every request from its pages goes through.
    const b = this.blocker;
    const pageHost = (details) => {
      if (details.resourceType === 'mainFrame') return hostOf(details.url);
      try {
        return hostOf(details.webContents?.getURL() || details.referrer || '');
      } catch {
        return hostOf(details.referrer || '');
      }
    };
    const onBefore = b.onBeforeRequest;
    b.onBeforeRequest = (details, cb) => (this.allowed(pageHost(details)) ? cb({}) : onBefore(details, cb));
    const onHeaders = b.onHeadersReceived;
    b.onHeadersReceived = (details, cb) => (this.allowed(pageHost(details)) ? cb({}) : onHeaders(details, cb));
    const onCosmetic = b.onInjectCosmeticFilters;
    b.onInjectCosmeticFilters = async (event, url, msg) => (this.allowed(hostOf(url)) ? undefined : onCosmetic(event, url, msg));

    b.on('request-blocked', (request) => {
      this.total += 1;
      const id = request.tabId;
      if (id == null) return;
      this.counts.set(id, (this.counts.get(id) || 0) + 1);
      this.onCount?.(id, this.counts.get(id));
    });

    if (this.settings.enabled) b.enableBlockingInSession(this.session);
  }

  resetCount(webContentsId) {
    this.counts.set(webContentsId, 0);
  }

  count(webContentsId) {
    return this.counts.get(webContentsId) || 0;
  }

  setEnabled(on) {
    this.settings.enabled = Boolean(on);
    this.store.save();
    if (!this.blocker) return;
    const active = this.blocker.isBlockingEnabled(this.session);
    if (on && !active) this.blocker.enableBlockingInSession(this.session);
    if (!on && active) this.blocker.disableBlockingInSession(this.session);
  }

  setSiteAllowed(host, allow) {
    host = host.replace(/^www\./, '');
    const list = new Set(this.settings.allow);
    if (allow) list.add(host);
    else list.delete(host);
    this.settings.allow = [...list].sort();
    this.store.save();
  }

  status() {
    return {
      ready: Boolean(this.blocker),
      enabled: this.settings.enabled,
      allow: this.settings.allow,
      total: this.total,
      error: this.error,
    };
  }
}

module.exports = { AdBlock, hostOf };
