// Saves everything to plain JSON files in Atlas's data folder.
// data.json   - ratings, log, reports, goals, chat, to-dos, memory, bookmarks, history
// config.json - AI and Google settings (secrets are encrypted with the macOS Keychain)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const newId = () => crypto.randomBytes(6).toString('hex');

const DEFAULT_AREAS = [
  'School & learning',
  'Health & fitness',
  'Sleep & energy',
  'Focus & habits',
  'Time management',
  'Skills & career',
  'Money',
  'Relationships',
  'Confidence & mindset',
];

function defaultData() {
  return {
    version: 2,
    settings: { coachName: 'Atlas', userName: '', tone: 'direct', about: '' },
    areas: DEFAULT_AREAS.map((name) => ({ id: newId(), name, rating: null, notes: '' })),
    logs: [],
    analyses: [],
    goals: [],
    chat: [],
    todos: [],
    memory: [],
    briefing: null,
    school: { config: null, setupText: '' },
    email: null,
    pfy: { applicants: [], site: null },
    browser: {
      searchEngine: 'google',
      adblock: { enabled: true, allow: [] },
      summaries: { enabled: true },
      panelOpen: true,
      session: { tabs: [], active: 0 },
      bookmarks: [],
      history: [],
    },
  };
}

function merge(base, d) {
  const out = { ...base, ...d };
  out.settings = { ...base.settings, ...(d.settings || {}) };
  out.browser = { ...base.browser, ...(d.browser || {}) };
  out.pfy = { ...base.pfy, ...(d.pfy || {}) };
  out.browser.adblock = { ...base.browser.adblock, ...((d.browser || {}).adblock || {}) };
  out.browser.summaries = { ...base.browser.summaries, ...((d.browser || {}).summaries || {}) };
  return out;
}

function writeAtomic(file, text, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.configFile = path.join(dir, 'config.json');
    fs.mkdirSync(dir, { recursive: true });
    this.data = this.load();
    this.config = this.loadConfig();
    this.timer = null;
  }

  load() {
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return defaultData();
      throw e;
    }
    try {
      return merge(defaultData(), JSON.parse(raw));
    } catch {
      // Never silently lose data: keep the unreadable file next to the new one.
      const keep = `${this.file}.unreadable-${Date.now()}`;
      fs.copyFileSync(this.file, keep);
      console.error(`data.json could not be read. A copy was kept at ${keep}`);
      return defaultData();
    }
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    this.backupDaily();
    writeAtomic(this.file, JSON.stringify(this.data));
  }

  // For chatty updates (history, tab session): write at most once a second.
  saveSoon() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.save(), 1000);
  }

  flush() {
    if (this.timer) this.save();
  }

  // One backup per day, last 7 days kept.
  backupDaily() {
    if (!fs.existsSync(this.file)) return;
    const day = new Date().toISOString().slice(0, 10);
    const dir = path.join(this.dir, 'backups');
    const target = path.join(dir, `data-${day}.json`);
    if (fs.existsSync(target)) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(this.file, target);
    const old = fs.readdirSync(dir).filter((f) => f.startsWith('data-')).sort().slice(0, -7);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  }

  loadConfig() {
    try {
      return JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
    } catch {
      return {};
    }
  }

  saveConfig(cfg) {
    this.config = cfg;
    writeAtomic(this.configFile, JSON.stringify(cfg, null, 2), 0o600);
    try { fs.chmodSync(this.configFile, 0o600); } catch {}
  }
}

module.exports = { Store, newId, defaultData };
