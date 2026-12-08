// Sets up Apple Intelligence for Atlas: builds the small Swift bridge on this Mac
// (needs Apple's free command line tools), then checks the on-device model is ready.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: opts.timeout || 180_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })
    )
  );

const REASONS = {
  deviceNotEligible: "This Mac can't run Apple Intelligence (it needs Apple silicon, M1 or newer).",
  appleIntelligenceNotEnabled: 'Apple Intelligence is turned off. Turn it on in System Settings > Apple Intelligence & Siri.',
  modelNotReady: "Apple Intelligence is still downloading its model. Leave your Mac on Wi-Fi and plugged in; Atlas will try again.",
};

class AppleAI {
  constructor({ dir, source, onState }) {
    this.dir = dir; // where the built helper lives (survives Atlas updates)
    this.source = source; // AtlasAppleAI.swift shipped inside Atlas
    this.bin = process.env.ATLAS_APPLE_AI_BIN || path.join(dir, 'atlas-apple-ai');
    this.onState = onState;
    this.state = { status: 'unknown', message: '' };
    this.building = null;
  }

  set(status, message = '') {
    this.state = { status, message };
    this.onState?.(this.state);
    return this.state;
  }

  sourceHash() {
    try {
      return crypto.createHash('sha1').update(fs.readFileSync(this.source)).digest('hex').slice(0, 12);
    } catch {
      return '';
    }
  }

  // Build if needed, then check the model. Safe to call often.
  async ensure() {
    if (this.building) return this.building;
    this.building = (async () => {
      try {
        if (process.platform !== 'darwin' && !process.env.ATLAS_APPLE_AI_BIN) {
          return this.set('unsupported', 'Apple Intelligence only works on a Mac.');
        }
        const stamp = path.join(this.dir, 'atlas-apple-ai.version');
        const want = this.sourceHash();
        const have = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : '';
        if (!process.env.ATLAS_APPLE_AI_BIN && (!fs.existsSync(this.bin) || have !== want)) {
          await this.build();
          fs.writeFileSync(stamp, want);
        }
        return await this.check();
      } catch (e) {
        return this.set(e.status || 'error', e.message);
      } finally {
        this.building = null;
      }
    })();
    return this.building;
  }

  async build() {
    try {
      await run('/usr/bin/xcrun', ['--find', 'swiftc'], { timeout: 20_000 });
    } catch {
      throw Object.assign(new Error("Atlas needs Apple's free command line tools to connect to Apple Intelligence. Click Install below, then reopen Atlas."), { status: 'needs-tools' });
    }
    this.set('building', 'Connecting to Apple Intelligence (one time, about a minute)…');
    fs.mkdirSync(this.dir, { recursive: true });
    const out = `${this.bin}.tmp`;
    try {
      await run('/usr/bin/xcrun', ['swiftc', '-O', '-parse-as-library', '-target', 'arm64-apple-macos26.0', this.source, '-o', out]);
    } catch (e) {
      const msg = String(e.stderr || e.message);
      if (/no such module 'FoundationModels'/i.test(msg)) {
        throw Object.assign(new Error("Your command line tools are older than macOS 26. Update them in System Settings > General > Software Update, then reopen Atlas."), { status: 'needs-tools' });
      }
      throw Object.assign(new Error(`Couldn't build the Apple Intelligence bridge: ${msg.split('\n').find((l) => /error/i.test(l)) || msg.slice(0, 200)}`), { status: 'error' });
    }
    fs.renameSync(out, this.bin);
    fs.chmodSync(this.bin, 0o755);
  }

  async check() {
    let res;
    try {
      res = await run(this.bin, ['--check'], { timeout: 30_000 });
    } catch (e) {
      return this.set('error', `Apple Intelligence check failed: ${String(e.stderr || e.message).slice(0, 160)}`);
    }
    let out = {};
    try {
      out = JSON.parse(res.stdout);
    } catch {}
    if (out.available) return this.set('ready', 'Using Apple Intelligence on this Mac.');
    const key = Object.keys(REASONS).find((k) => String(out.reason || '').includes(k));
    return this.set('unavailable', REASONS[key] || `Apple Intelligence isn't available: ${out.reason || 'unknown reason'}.`);
  }

  installTools() {
    if (process.platform === 'darwin') spawn('/usr/bin/xcode-select', ['--install'], { detached: true, stdio: 'ignore' }).unref();
  }

  // One request to the on-device model.
  ask({ instructions, prompt, maxTokens = 800, timeoutMs = 120_000 }) {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(this.bin)) return reject(Object.assign(new Error(this.state.message || 'Apple Intelligence is still being set up. Check Settings.'), { status: 400 }));
      const child = spawn(this.bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(Object.assign(new Error('Apple Intelligence took too long to answer. Try again.'), { status: 504 }));
      }, timeoutMs);
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(Object.assign(new Error(`Couldn't start Apple Intelligence: ${e.message}`), { status: 502 }));
      });
      child.on('close', () => {
        clearTimeout(timer);
        let out;
        try {
          out = JSON.parse(stdout);
        } catch {
          return reject(Object.assign(new Error(`Apple Intelligence gave no answer. ${stderr.slice(0, 160)}`), { status: 502 }));
        }
        if (out.ok) return resolve(out.text || '');
        const e = new Error(
          out.error === 'context' ? 'That was too long for Apple Intelligence.'
            : out.error === 'guardrail' ? "Apple Intelligence wouldn't answer that one. Try rewording it."
              : out.error === 'unavailable' ? REASONS[Object.keys(REASONS).find((k) => String(out.reason).includes(k))] || 'Apple Intelligence is not available right now.'
                : `Apple Intelligence error: ${out.error}`
        );
        e.status = out.error === 'context' ? 413 : 502;
        e.code = out.error;
        reject(e);
      });
      child.stdin.end(JSON.stringify({ instructions, prompt, maxTokens }));
    });
  }
}

module.exports = { AppleAI };
