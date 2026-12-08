// Google Calendar: sign in with a personal Google account (school and work accounts are refused),
// then read, add and change events on the primary calendar.

const http = require('http');
const crypto = require('crypto');
const { shell } = require('electron');
const secrets = require('./secrets');

const AUTH_URL = process.env.ATLAS_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.ATLAS_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const REVOKE_URL = process.env.ATLAS_GOOGLE_REVOKE_URL || 'https://oauth2.googleapis.com/revoke';
const CAL = process.env.ATLAS_GOOGLE_CAL_BASE || 'https://www.googleapis.com/calendar/v3';
const GMAIL = process.env.ATLAS_GOOGLE_GMAIL_BASE || 'https://gmail.googleapis.com/gmail/v1';
const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'];
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', ...GMAIL_SCOPES].join(' ');
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function decodeJwt(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return {};
  }
}

// "2026-12-09T16:00" (local) or "2026-12-09" (all day) -> Google's event time shape
function toGoogleTime(stamp) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return { date: stamp };
  return { dateTime: `${stamp.slice(0, 16)}:00`, timeZone: TZ };
}

function plusHour(stamp) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) {
    const d = new Date(`${stamp}T12:00`);
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  }
  const d = new Date(stamp);
  d.setHours(d.getHours() + 1);
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}

function b64text(data) {
  try {
    return Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function findPart(part, type) {
  if (!part) return null;
  if (part.mimeType === type && part.body?.data) return part;
  for (const p of part.parts || []) {
    const hit = findPart(p, type);
    if (hit) return hit;
  }
  return null;
}

function parseMessage(m) {
  const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
  let text = '';
  const plain = findPart(m.payload, 'text/plain');
  if (plain) text = b64text(plain.body.data);
  else {
    const html = findPart(m.payload, 'text/html');
    if (html) text = b64text(html.body.data).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }
  // Drop quoted earlier messages so the assistant reads only the new part.
  text = text.split(/\n>|\nOn .{10,80}wrote:/)[0].replace(/\s+/g, ' ').trim().slice(0, 2500);
  const from = h.from || '';
  const fromEmail = (from.match(/<([^>]+)>/) || [, from])[1].trim();
  const fromName = from.replace(/<[^>]+>/, '').replace(/"/g, '').trim() || fromEmail;
  return {
    id: m.id,
    threadId: m.threadId,
    from: fromName,
    fromEmail,
    replyTo: h['reply-to'] || from,
    subject: h.subject || '(no subject)',
    date: h.date || '',
    messageId: h['message-id'] || '',
    references: h.references || '',
    text: text || m.snippet || '',
    unread: (m.labelIds || []).includes('UNREAD'),
  };
}

function normalizeEvent(e) {
  return {
    id: e.id,
    title: e.summary || '(no title)',
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
    allDay: Boolean(e.start?.date),
    location: e.location || '',
    link: e.htmlLink || '',
  };
}

class Google {
  constructor(store) {
    this.store = store;
    this.cache = null; // { at, events }
    this.pending = null;
  }

  get cfg() {
    return this.store.config.google || {};
  }

  setCfg(patch) {
    const next = { ...this.store.config, google: { ...this.cfg, ...patch } };
    for (const k of Object.keys(next.google)) if (next.google[k] === undefined) delete next.google[k];
    this.store.saveConfig(next);
  }

  status() {
    const c = this.cfg;
    const scopes = String(c.scopes || '');
    return {
      configured: Boolean(c.clientId && c.clientSecret),
      connected: Boolean(c.refreshToken),
      gmail: Boolean(c.refreshToken) && GMAIL_SCOPES.every((x) => scopes.includes(x)),
      email: c.email || '',
      clientId: c.clientId || '',
    };
  }

  saveClient({ clientId, clientSecret }) {
    const patch = {};
    if (clientId !== undefined) patch.clientId = String(clientId).trim();
    if (clientSecret) patch.clientSecret = secrets.seal(String(clientSecret).trim());
    this.setCfg(patch);
    return this.status();
  }

  async connect() {
    const c = this.cfg;
    if (!c.clientId || !c.clientSecret) throw Object.assign(new Error('Add your Google OAuth client ID and secret in Settings first.'), { status: 400 });
    if (this.pending) throw Object.assign(new Error('A Google sign-in is already open in your browser.'), { status: 409 });

    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));

    const { code, redirectUri } = await new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/') return res.writeHead(404).end();
        const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><meta charset="utf-8"><title>Atlas</title><body style="font:18px -apple-system,sans-serif;padding:48px;color:#16202E">
          <h2>${ok ? 'Atlas got the sign-in.' : 'Sign-in was cancelled.'}</h2><p>You can close this tab and go back to Atlas.</p></body>`);
        clearTimeout(timer);
        server.close();
        this.pending = null;
        if (ok) resolve({ code: u.searchParams.get('code'), redirectUri: `http://127.0.0.1:${server.address()?.port || port}` });
        else reject(Object.assign(new Error(u.searchParams.get('error') === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in failed. Try again.'), { status: 400 }));
      });
      let port = 0;
      const timer = setTimeout(() => {
        server.close();
        this.pending = null;
        reject(Object.assign(new Error('Google sign-in timed out after 5 minutes.'), { status: 408 }));
      }, 5 * 60 * 1000);
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        const redirect = `http://127.0.0.1:${port}`;
        const url = new URL(AUTH_URL);
        url.search = new URLSearchParams({
          client_id: c.clientId,
          redirect_uri: redirect,
          response_type: 'code',
          scope: SCOPES,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          access_type: 'offline',
          prompt: 'consent select_account',
          state,
        }).toString();
        this.pending = server;
        // Google blocks sign-in inside embedded browsers, so this opens in your regular browser.
        shell.openExternal(url.toString());
      });
    });

    const tokens = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    });
    const claims = decodeJwt(tokens.id_token || '');
    if (claims.hd) {
      await this.revoke(tokens.refresh_token || tokens.access_token);
      throw Object.assign(
        new Error(`${claims.email || 'That account'} is a school or work Google account. Atlas only connects personal Google accounts.`),
        { status: 403 }
      );
    }
    if (!tokens.refresh_token) throw Object.assign(new Error('Google did not return a long-term sign-in. Disconnect Atlas in your Google Account settings and try again.'), { status: 400 });
    this.setCfg({
      refreshToken: secrets.seal(tokens.refresh_token),
      accessToken: secrets.seal(tokens.access_token),
      expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
      email: claims.email || '',
      scopes: tokens.scope || '',
    });
    this.cache = null;
    return this.status();
  }

  async disconnect() {
    const token = secrets.open(this.cfg.refreshToken);
    if (token) await this.revoke(token);
    this.setCfg({ refreshToken: undefined, accessToken: undefined, expiresAt: undefined, email: undefined, scopes: undefined });
    this.cache = null;
    return this.status();
  }

  async revoke(token) {
    if (!token) return;
    try {
      await fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST' });
    } catch {}
  }

  async tokenRequest(params) {
    const c = this.cfg;
    let res;
    try {
      res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: c.clientId, client_secret: secrets.open(c.clientSecret), ...params }).toString(),
      });
    } catch {
      throw Object.assign(new Error("Couldn't reach Google. Check your internet connection."), { status: 502 });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (body.error === 'invalid_grant') {
        this.setCfg({ refreshToken: undefined, accessToken: undefined });
        throw Object.assign(new Error('Your Google sign-in expired. Connect Google Calendar again in Settings.'), { status: 401 });
      }
      throw Object.assign(new Error(`Google sign-in error: ${body.error_description || body.error || res.status}`), { status: 400 });
    }
    return body;
  }

  async accessToken() {
    const c = this.cfg;
    if (!c.refreshToken) throw Object.assign(new Error('Google Calendar is not connected. Connect it in Settings.'), { status: 400 });
    if (c.accessToken && c.expiresAt && Date.now() < c.expiresAt - 60_000) return secrets.open(c.accessToken);
    const t = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: secrets.open(c.refreshToken) });
    this.setCfg({ accessToken: secrets.seal(t.access_token), expiresAt: Date.now() + (t.expires_in || 3600) * 1000 });
    return t.access_token;
  }

  async call(method, path, body, base = CAL) {
    const token = await this.accessToken();
    let res;
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw Object.assign(new Error("Couldn't reach Google Calendar. Check your internet connection."), { status: 502 });
    }
    if (res.status === 204) return {};
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      const what = base === GMAIL ? 'Gmail' : 'Google Calendar';
      if (res.status === 403 && base === GMAIL) throw Object.assign(new Error('Gmail access is off. Reconnect Google in Settings and allow Gmail.'), { status: 403 });
      throw Object.assign(new Error(`${what} error: ${out.error?.message || res.status}`), { status: 502 });
    }
    return out;
  }

  // ---------- Gmail ----------

  async recentEmails({ max = 25 } = {}) {
    const q = new URLSearchParams({ q: 'in:inbox newer_than:2d category:primary -from:me', maxResults: String(max) });
    const list = await this.call('GET', `/users/me/messages?${q}`, null, GMAIL);
    const out = [];
    for (const m of list.messages || []) {
      try {
        const full = await this.call('GET', `/users/me/messages/${m.id}?format=full`, null, GMAIL);
        out.push(parseMessage(full));
      } catch {}
    }
    return out;
  }

  async sendReply({ to, subject, messageId, references, threadId, text }) {
    const subj = /^re:/i.test(subject) ? subject : `Re: ${subject}`;
    const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
    const headers = [
      `To: ${to}`,
      `Subject: ${enc(subj)}`,
      messageId ? `In-Reply-To: ${messageId}` : '',
      messageId ? `References: ${[references, messageId].filter(Boolean).join(' ')}` : '',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
    ].filter(Boolean);
    const raw = `${headers.join('\r\n')}\r\n\r\n${Buffer.from(text).toString('base64')}`;
    const b64 = Buffer.from(raw).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return this.call('POST', '/users/me/messages/send', { raw: b64, threadId }, GMAIL);
  }

  async events(fromMs, toMs) {
    const q = new URLSearchParams({
      timeMin: new Date(fromMs).toISOString(),
      timeMax: new Date(toMs).toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
    });
    const out = await this.call('GET', `/calendars/primary/events?${q}`);
    return (out.items || []).filter((e) => e.status !== 'cancelled').map(normalizeEvent);
  }

  // The window the assistant looks at: last 14 days and next 7. Cached for 5 minutes.
  async context() {
    if (!this.status().connected) return { connected: false, events: [] };
    if (this.cache && Date.now() - this.cache.at < 5 * 60 * 1000) return { connected: true, events: this.cache.events };
    try {
      const day = 24 * 3600 * 1000;
      const events = await this.events(Date.now() - 14 * day, Date.now() + 7 * day);
      this.cache = { at: Date.now(), events };
      return { connected: true, events };
    } catch (e) {
      return { connected: true, events: this.cache?.events || [], error: e.message };
    }
  }

  async createEvent({ title, start, end, location }) {
    const ev = await this.call('POST', '/calendars/primary/events', {
      summary: title,
      location: location || undefined,
      start: toGoogleTime(start),
      end: toGoogleTime(end || plusHour(start)),
    });
    this.cache = null;
    return normalizeEvent(ev);
  }

  async updateEvent(id, { title, start, end }) {
    const patch = {};
    if (title) patch.summary = title;
    if (start) {
      patch.start = toGoogleTime(start);
      patch.end = toGoogleTime(end || plusHour(start));
    }
    const ev = await this.call('PATCH', `/calendars/primary/events/${encodeURIComponent(id)}`, patch);
    this.cache = null;
    return normalizeEvent(ev);
  }

  async deleteEvent(id) {
    await this.call('DELETE', `/calendars/primary/events/${encodeURIComponent(id)}`);
    this.cache = null;
    return { ok: true };
  }
}

module.exports = { Google };
