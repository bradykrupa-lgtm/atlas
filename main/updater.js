// Automatic updates from programsforyou.com.
// Atlas reads https://programsforyou.com/atlas/latest.json:
//   { "version": "1.1.0", "url": "https://programsforyou.com/atlas/Atlas-mac-1.1.0.zip", "sha256": "…", "notes": "What's new" }
// When the version is newer, it downloads the zip, checks the SHA-256, prepares the new app,
// and swaps it in when you quit or click Restart.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const FEED = process.env.ATLAS_UPDATE_URL || 'https://programsforyou.com/atlas/latest.json';
const EVERY_MS = 6 * 3600 * 1000;

function newer(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, (err, out) => (err ? reject(err) : resolve(out))));

class Updater {
  constructor({ app, onState }) {
    this.app = app;
    this.onState = onState;
    this.state = { status: 'idle', current: app.getVersion() };
    this.staged = null; // path to the new Atlas.app, ready to swap in
    this.busy = false;
  }

  set(patch) {
    this.state = { ...this.state, ...patch, current: this.app.getVersion() };
    this.onState?.(this.state);
    return this.state;
  }

  start() {
    setTimeout(() => this.check().catch(() => {}), 30_000);
    setInterval(() => this.check().catch(() => {}), EVERY_MS);
  }

  async check() {
    if (this.busy || this.staged) return this.state;
    this.busy = true;
    this.set({ status: 'checking', error: '' });
    try {
      let res;
      try {
        res = await fetch(FEED, { signal: AbortSignal.timeout(15_000), headers: { 'cache-control': 'no-cache' } });
      } catch {
        return this.set({ status: 'error', error: "Couldn't reach programsforyou.com.", checkedAt: new Date().toISOString() });
      }
      if (res.status === 404) return this.set({ status: 'current', checkedAt: new Date().toISOString(), latest: this.app.getVersion() });
      if (!res.ok) return this.set({ status: 'error', error: `Update check failed (${res.status}).`, checkedAt: new Date().toISOString() });
      const feed = await res.json().catch(() => null);
      if (!feed?.version || !feed?.url || !/^[a-f0-9]{64}$/i.test(feed.sha256 || '')) {
        return this.set({ status: 'error', error: 'The update file on the website is missing its version, link or checksum.', checkedAt: new Date().toISOString() });
      }
      // The checksum comes from programsforyou.com; the zip itself may live there or on PFY's GitHub releases.
      const allowed = new URL(FEED).host;
      const target = new URL(feed.url, FEED);
      const onGitHub = target.host === 'github.com' && target.pathname.startsWith('/Programs-For-You/');
      if (target.protocol !== 'https:' && !process.env.ATLAS_TEST) throw new Error('Updates must come over HTTPS.');
      if (target.host !== allowed && !onGitHub) throw new Error(`Updates must come from ${allowed} or the Programs For You GitHub.`);
      if (!newer(feed.version, this.app.getVersion())) {
        return this.set({ status: 'current', latest: feed.version, checkedAt: new Date().toISOString() });
      }
      this.set({ status: 'downloading', latest: feed.version, notes: String(feed.notes || '').slice(0, 600) });
      const zip = await this.download(target.toString(), feed.sha256);
      if (process.platform !== 'darwin') {
        return this.set({ status: 'downloaded', file: zip, checkedAt: new Date().toISOString() });
      }
      this.staged = await this.prepare(zip);
      this.set({ status: 'ready', checkedAt: new Date().toISOString() });
    } catch (e) {
      this.set({ status: 'error', error: e.message, checkedAt: new Date().toISOString() });
    } finally {
      this.busy = false;
    }
    return this.state;
  }

  async download(url, sha256) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`Download failed (${res.status}).`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got.toLowerCase() !== sha256.toLowerCase()) throw new Error("The downloaded update didn't match its checksum, so Atlas threw it away.");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-update-'));
    const file = path.join(dir, 'Atlas-update.zip');
    fs.writeFileSync(file, buf);
    return file;
  }

  // Unzip, find Atlas.app, clear the download mark and give it a local signature (same as install.sh).
  async prepare(zip) {
    const dir = path.join(path.dirname(zip), 'unpacked');
    fs.mkdirSync(dir, { recursive: true });
    await run('/usr/bin/ditto', ['-x', '-k', zip, dir]);
    const find = (d, depth = 0) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (f === 'Atlas.app') return p;
        if (depth < 2 && fs.statSync(p).isDirectory() && !f.endsWith('.app')) {
          const hit = find(p, depth + 1);
          if (hit) return hit;
        }
      }
      return null;
    };
    const appPath = find(dir);
    if (!appPath) throw new Error('The update zip has no Atlas.app inside.');
    await run('/usr/bin/xattr', ['-cr', appPath]).catch(() => {});
    await run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', appPath]).catch(() => {});
    return appPath;
  }

  // Swap the new app in after Atlas quits. Runs on quit automatically, or now with relaunch.
  apply({ relaunch = false } = {}) {
    if (!this.staged || process.platform !== 'darwin') return false;
    const bundle = path.resolve(this.app.getPath('exe'), '../../..');
    if (!bundle.endsWith('.app')) return false;
    try {
      fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    } catch {
      this.set({ status: 'error', error: `Atlas can't write to ${path.dirname(bundle)}. Run install.sh with the new version instead.` });
      return false;
    }
    const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
    const script = path.join(os.tmpdir(), `atlas-swap-${Date.now()}.sh`);
    fs.writeFileSync(
      script,
      [
        '#!/bin/bash',
        `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done`,
        `rm -rf ${q(`${bundle}.old`)}`,
        `mv ${q(bundle)} ${q(`${bundle}.old`)} && mv ${q(this.staged)} ${q(bundle)} && rm -rf ${q(`${bundle}.old`)} || { [ -d ${q(`${bundle}.old`)} ] && [ ! -d ${q(bundle)} ] && mv ${q(`${bundle}.old`)} ${q(bundle)}; }`,
        relaunch ? `open ${q(bundle)}` : '',
        `rm -f ${q(script)}`,
      ].join('\n'),
      { mode: 0o755 }
    );
    spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' }).unref();
    this.staged = null;
    return true;
  }
}

module.exports = { Updater, newer, FEED };
