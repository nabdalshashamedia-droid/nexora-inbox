'use strict';
/**
 * NEXORA server.
 *
 * One job: a message sent from the NEXORA marketplace lands in the owner's
 * inbox, the owner replies, the customer sees the reply.
 *
 *   node server.js
 *
 * Environment:
 *   PORT            default 8080
 *   OWNER_EMAIL     default inbox@nexora.market
 *   OWNER_PASSCODE  default NEXORA-INBOX
 *   DATABASE_URL    optional Postgres; without it messages are kept in ./data.json
 *   DATA_FILE       default ./data.json (only when DATABASE_URL is not set)
 *   ALLOWED_ORIGIN  default * (set to the marketplace origin in production)
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8080);
const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'inbox@nexora.market').toLowerCase();
const OWNER_PASSCODE = process.env.OWNER_PASSCODE || 'NEXORA-INBOX';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const DATABASE_URL = process.env.DATABASE_URL || '';


/* ------------------------------------------------------------------ settings */

let settingsCache = null;

async function getSettings() {
    if (settingsCache) return settingsCache;
    if (pool) {
        await pool.query('create table if not exists settings (key text primary key, value jsonb not null)');
        const { rows } = await pool.query("select value from settings where key = 'owner'");
        settingsCache = rows[0] ? rows[0].value : { passwordHash: '', passwordSet: false };
    } else {
        settingsCache = file.settings || { passwordHash: '', passwordSet: false };
    }
    return settingsCache;
}

async function saveSettings(next) {
    settingsCache = next;
    if (pool) {
        await pool.query(
            "insert into settings (key, value) values ('owner', $1) on conflict (key) do update set value = $1",
            [JSON.stringify(next)],
        );
        return;
    }
    file.settings = next;
    saveFile();
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}

function passwordMatches(password, stored) {
    if (!stored || !stored.includes(':')) return false;
    const [salt, hash] = stored.split(':');
    const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'));
}

const strongEnough = (password) => typeof password === 'string' && password.trim().length >= 8;


const INDEX_HTML = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\" />\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\" />\n<meta name=\"theme-color\" content=\"#0d0d0f\" />\n<title>NEXORA</title>\n<link rel=\"manifest\" href=\"/manifest.webmanifest\" />\n<style>\n  :root { --ink:#0d0d0f; --gold:#c3a15c; --line:#e6e1d8; --sand:#f7f4ef; --muted:#6f6a64; }\n  * { box-sizing: border-box; }\n  html, body { margin:0; height:100%; }\n  body { font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif; color:var(--ink); background:#fff; font-size:15px; line-height:1.55; }\n  .wrap { max-width:520px; margin:0 auto; padding:18px 18px calc(18px + env(safe-area-inset-bottom)); min-height:100%; display:flex; flex-direction:column; }\n  header.top { display:flex; align-items:flex-end; justify-content:space-between; border-bottom:1px solid var(--line); padding-bottom:12px; }\n  .eyebrow { display:block; font-size:10px; letter-spacing:.2em; text-transform:uppercase; color:var(--gold); }\n  h1 { margin:4px 0 0; font-size:26px; font-weight:400; }\n  .count { font-size:11px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); }\n  ul.list { list-style:none; margin:0; padding:0; flex:1; }\n  .row { display:flex; gap:12px; width:100%; text-align:left; background:none; border:0; border-bottom:1px solid var(--line); padding:14px 2px; cursor:pointer; }\n  .avatar { flex:none; width:42px; height:42px; border-radius:999px; background:var(--sand); border:1px solid var(--line); display:flex; align-items:center; justify-content:center; font-size:13px; color:var(--muted); }\n  .row.unread .avatar { background:var(--ink); color:#fff; border-color:var(--ink); }\n  .body { min-width:0; flex:1; display:flex; flex-direction:column; gap:2px; }\n  .line1 { display:flex; justify-content:space-between; gap:10px; font-size:14px; }\n  .time { font-size:10.5px; color:var(--muted); }\n  .listing { font-size:11px; color:var(--gold); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }\n  .last { font-size:12.5px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }\n  .row.unread .last { color:var(--ink); font-weight:600; }\n  .bar { display:flex; align-items:center; gap:12px; border-bottom:1px solid var(--line); padding-bottom:12px; }\n  .back { border:1px solid var(--line); background:#fff; width:38px; height:38px; border-radius:999px; font-size:16px; cursor:pointer; }\n  .who strong { display:block; font-size:14px; }\n  .who span { display:block; font-size:11.5px; color:var(--muted); }\n  .thread { flex:1; display:flex; flex-direction:column; gap:10px; padding:16px 0; }\n  .bubble { max-width:84%; padding:10px 13px; border-radius:14px; font-size:14px; display:flex; flex-direction:column; gap:3px; }\n  .bubble.customer { background:var(--sand); border:1px solid var(--line); align-self:flex-start; }\n  .bubble.owner { background:var(--ink); color:#f4efe6; align-self:flex-end; }\n  .bubble time { font-size:10px; opacity:.55; }\n  .composer { display:flex; gap:8px; align-items:flex-end; border-top:1px solid var(--line); padding-top:12px; }\n  textarea, input { width:100%; border:1px solid var(--line); border-radius:10px; padding:11px 13px; font:inherit; font-size:14px; outline:none; }\n  textarea { min-height:52px; resize:vertical; }\n  textarea:focus, input:focus { border-color:var(--ink); }\n  .btn { border:0; border-radius:999px; background:var(--ink); color:#fff; min-height:46px; padding:0 20px; font:inherit; cursor:pointer; }\n  .btn[disabled] { opacity:.4; }\n  .field { display:flex; flex-direction:column; gap:6px; margin-bottom:10px; }\n  label { font-size:10.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); }\n  .err { color:#b3261e; font-size:12.5px; margin:6px 0 0; }\n  .note { font-size:11.5px; color:var(--muted); text-align:center; margin:10px 0 0; }\n  .login { margin:auto; padding:40px 0; text-align:center; }\n  .mark { color:var(--gold); font-size:22px; }\n  .brand { font-size:24px; letter-spacing:.24em; margin:8px 0 0; }\n  .lead { font-size:13.5px; color:var(--muted); max-width:34ch; margin:14px auto 22px; }\n  .login form { text-align:left; }\n</style>\n</head>\n<body>\n<div class=\"wrap\" id=\"app\"></div>\n<script>\nconst state = { token: localStorage.getItem('nx-token') || '', threads: [], open: null };\n\nasync function api(path, options = {}) {\n  const res = await fetch(path, {\n    ...options,\n    headers: { 'content-type': 'application/json', ...(state.token ? { authorization: `Bearer ${state.token}` } : {}), ...(options.headers || {}) },\n  });\n  const data = await res.json().catch(() => ({}));\n  if (!res.ok) throw new Error(data.error || 'Request failed');\n  return data;\n}\n\nfunction esc(text) { return String(text).replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c])); }\nfunction initials(name) { return String(name).split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase(); }\nfunction when(iso) { return new Date(iso).toISOString().slice(5, 16).replace('T', ' '); }\n\nfunction renderLogin(error) {\n  document.getElementById('app').innerHTML = `\n    <div class=\"login\">\n      <div class=\"mark\">\u25c7</div>\n      <h1 class=\"brand\">NEXORA</h1>\n      <span class=\"eyebrow\">Messages</span>\n      <p class=\"lead\">Sign in to read and answer the messages customers send from the marketplace.</p>\n      <form id=\"f\">\n        <div class=\"field\"><label for=\"e\">Email</label><input id=\"e\" type=\"email\" autocomplete=\"username\" /></div>\n        <div class=\"field\"><label for=\"p\">Passcode</label><input id=\"p\" type=\"password\" autocomplete=\"current-password\" /></div>\n        <button class=\"btn\" style=\"width:100%\" type=\"submit\">Open inbox</button>\n        ${error ? `<p class=\"err\">${esc(error)}</p>` : ''}\n      </form>\n    </div>`;\n  document.getElementById('f').addEventListener('submit', async (event) => {\n    event.preventDefault();\n    try {\n      const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ email: document.getElementById('e').value, passcode: document.getElementById('p').value }) });\n      state.token = data.token;\n      localStorage.setItem('nx-token', data.token);\n      if (data.mustChangePassword) { renderPassword(''); return; }\n      await load();\n    } catch (error) {\n      renderLogin(error.message);\n    }\n  });\n}\n\n\nfunction renderPassword(error) {\n  document.getElementById('app').innerHTML = `\n    <div class=\"login\">\n      <div class=\"mark\">\u25c7</div>\n      <h1 class=\"brand\">NEXORA</h1>\n      <span class=\"eyebrow\">Messages</span>\n      <p class=\"lead\">Choose the password you will use from now on. Nobody else sees it, and it replaces the starting passcode.</p>\n      <form id=\"pw\">\n        <div class=\"field\"><label for=\"p1\">New password</label><input id=\"p1\" type=\"password\" autocomplete=\"new-password\" /></div>\n        <div class=\"field\"><label for=\"p2\">Repeat the password</label><input id=\"p2\" type=\"password\" autocomplete=\"new-password\" /></div>\n        <button class=\"btn\" style=\"width:100%\" type=\"submit\">Save password</button>\n        ${error ? `<p class=\"err\">${esc(error)}</p>` : ''}\n      </form>\n      <p class=\"note\">At least 8 characters.</p>\n    </div>`;\n  document.getElementById('pw').addEventListener('submit', async (event) => {\n    event.preventDefault();\n    const first = document.getElementById('p1').value;\n    const second = document.getElementById('p2').value;\n    if (first.length < 8) return renderPassword('Use at least 8 characters.');\n    if (first !== second) return renderPassword('The two passwords do not match.');\n    try {\n      await api('/api/password', { method: 'POST', body: JSON.stringify({ password: first }) });\n      await load();\n    } catch (error) {\n      renderPassword(error.message);\n    }\n  });\n}\n\nasync function load() {\n  try {\n    const data = await api('/api/threads');\n    state.threads = data.threads;\n    renderList();\n  } catch {\n    state.token = '';\n    localStorage.removeItem('nx-token');\n    renderLogin('Your session ended. Sign in again.');\n  }\n}\n\nfunction renderList() {\n  const unread = state.threads.filter((t) => t.unread).length;\n  document.getElementById('app').innerHTML = `\n    <header class=\"top\">\n      <div><span class=\"eyebrow\">NEXORA</span><h1>Messages</h1></div>\n      <span class=\"count\">${unread ? unread + ' new' : 'All read'}</span>\n    </header>\n    <ul class=\"list\">\n      ${state.threads.map((t) => {\n        const last = t.messages[t.messages.length - 1];\n        return `<li><button class=\"row ${t.unread ? 'unread' : ''}\" data-id=\"${t.id}\">\n          <span class=\"avatar\">${initials(t.customerName)}</span>\n          <span class=\"body\">\n            <span class=\"line1\"><strong>${esc(t.customerName)}</strong><span class=\"time\">${when(last.at)}</span></span>\n            <span class=\"listing\">${esc(t.ref)} \u00b7 ${esc(t.listing)}</span>\n            <span class=\"last\">${last.from === 'owner' ? 'You: ' : ''}${esc(last.text)}</span>\n          </span></button></li>`;\n      }).join('') || '<li><p class=\"note\">No messages yet.</p></li>'}\n    </ul>\n    <p class=\"note\">Every conversation starts from a paid contact on the marketplace. No customer phone number or email is shown.</p>`;\n  document.querySelectorAll('.row').forEach((row) => row.addEventListener('click', () => openThread(row.dataset.id)));\n}\n\nasync function openThread(id) {\n  const thread = state.threads.find((t) => t.id === id);\n  state.open = thread;\n  if (thread.unread) {\n    api(`/api/threads/${id}/read`, { method: 'POST' }).catch(() => {});\n    thread.unread = false;\n  }\n  document.getElementById('app').innerHTML = `\n    <div class=\"bar\">\n      <button class=\"back\" id=\"back\">\u2190</button>\n      <div class=\"who\"><strong>${esc(thread.customerName)}</strong><span>${esc(thread.ref)} \u00b7 ${esc(thread.listing)}</span></div>\n    </div>\n    <div class=\"thread\">\n      ${thread.messages.map((m) => `<div class=\"bubble ${m.from}\">${esc(m.text)}<time>${when(m.at)}</time></div>`).join('')}\n    </div>\n    <div class=\"composer\">\n      <textarea id=\"draft\" placeholder=\"Write a reply\"></textarea>\n      <button class=\"btn\" id=\"send\" disabled>Send</button>\n    </div>`;\n  const draft = document.getElementById('draft');\n  const send = document.getElementById('send');\n  draft.addEventListener('input', () => { send.disabled = !draft.value.trim(); });\n  document.getElementById('back').addEventListener('click', renderList);\n  send.addEventListener('click', async () => {\n    if (!draft.value.trim()) return;\n    send.disabled = true;\n    try {\n      const data = await api(`/api/threads/${thread.id}/reply`, { method: 'POST', body: JSON.stringify({ text: draft.value.trim() }) });\n      state.threads = state.threads.map((t) => (t.id === thread.id ? data.thread : t));\n      openThread(thread.id);\n    } catch (error) {\n      alert(error.message);\n      send.disabled = false;\n    }\n  });\n}\n\nif (state.token) load(); else renderLogin('');\nif ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});\n</script>\n</body>\n</html>\n";
const MANIFEST = "{\"name\": \"NEXORA\", \"short_name\": \"NEXORA\", \"start_url\": \"/inbox\", \"scope\": \"/\", \"display\": \"standalone\", \"background_color\": \"#ffffff\", \"theme_color\": \"#0d0d0f\", \"description\": \"Messages from the NEXORA marketplace.\", \"icons\": [{\"src\": \"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MTIgNTEyIj48cmVjdCB3aWR0aD0iNTEyIiBoZWlnaHQ9IjUxMiIgZmlsbD0iIzBkMGQwZiIvPjxwYXRoIGQ9Ik0yNTYgOTYgNDE2IDI1NiAyNTYgNDE2IDk2IDI1NloiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2MzYTE1YyIgc3Ryb2tlLXdpZHRoPSIyNCIvPjxwYXRoIGQ9Ik0yNTYgMTc2IDMzNiAyNTYgMjU2IDMzNiAxNzYgMjU2WiIgZmlsbD0iI2MzYTE1YyIvPjwvc3ZnPg==\", \"sizes\": \"any\", \"type\": \"image/svg+xml\", \"purpose\": \"any maskable\"}]}";
const SERVICE_WORKER = "const CACHE = 'nexora-inbox-v1';\nself.addEventListener('install', (event) => {\n  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/inbox'])).catch(() => {}));\n  self.skipWaiting();\n});\nself.addEventListener('activate', (event) => {\n  event.waitUntil(self.clients.claim());\n});\nself.addEventListener('fetch', (event) => {\n  if (event.request.method !== 'GET') return;\n  if (event.request.url.includes('/api/')) return;\n  event.respondWith(\n    fetch(event.request).catch(() => caches.match(event.request).then((hit) => hit || caches.match('/inbox')))\n  );\n});\n";
const ICON_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\"><rect width=\"512\" height=\"512\" fill=\"#0d0d0f\"/><path d=\"M256 96 416 256 256 416 96 256Z\" fill=\"none\" stroke=\"#c3a15c\" stroke-width=\"24\"/><path d=\"M256 176 336 256 256 336 176 256Z\" fill=\"#c3a15c\"/></svg>";

const sessions = new Map();
const rate = new Map();

/* ------------------------------------------------------------------ storage */

let pool = null;
if (DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: DATABASE_URL, ssl: DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false } });
}

let file = { threads: [] };

function loadFile() {
    try {
        file = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    } catch {
        file = { threads: [] };
    }
}

function saveFile() {
    fs.writeFileSync(DATA_FILE, JSON.stringify(file, null, 2));
}

async function init() {
    if (!pool) {
        loadFile();
        return;
    }
    await pool.query(`create table if not exists threads (
        id text primary key,
        ref text not null,
        listing text not null,
        customer_name text not null,
        customer_email text not null,
        customer_token text not null,
        unread boolean not null default true,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        messages jsonb not null default '[]'::jsonb
    )`);
}

const row = (r) => ({
    id: r.id,
    ref: r.ref,
    listing: r.listing,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    customerToken: r.customer_token,
    unread: r.unread,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    messages: r.messages,
});

async function findThread(ref, email) {
    if (pool) {
        const { rows } = await pool.query('select * from threads where ref = $1 and lower(customer_email) = lower($2) limit 1', [ref, email]);
        return rows[0] ? row(rows[0]) : null;
    }
    return file.threads.find((t) => t.ref === ref && t.customerEmail.toLowerCase() === email.toLowerCase()) || null;
}

async function threadById(id) {
    if (pool) {
        const { rows } = await pool.query('select * from threads where id = $1', [id]);
        return rows[0] ? row(rows[0]) : null;
    }
    return file.threads.find((t) => t.id === id) || null;
}

async function allThreads() {
    if (pool) {
        const { rows } = await pool.query('select * from threads order by updated_at desc');
        return rows.map(row);
    }
    return [...file.threads].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

async function createThread(thread) {
    if (pool) {
        await pool.query(
            `insert into threads (id, ref, listing, customer_name, customer_email, customer_token, unread, created_at, updated_at, messages)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [thread.id, thread.ref, thread.listing, thread.customerName, thread.customerEmail, thread.customerToken, thread.unread, thread.createdAt, thread.updatedAt, JSON.stringify(thread.messages)],
        );
        return;
    }
    file.threads.unshift(thread);
    saveFile();
}

async function pushMessage(thread, message, unread) {
    const messages = [...thread.messages, message];
    const updatedAt = new Date().toISOString();
    if (pool) {
        await pool.query('update threads set messages = $1, unread = $2, updated_at = $3 where id = $4', [JSON.stringify(messages), unread, updatedAt, thread.id]);
        return;
    }
    thread.messages = messages;
    thread.unread = unread;
    thread.updatedAt = updatedAt;
    saveFile();
}

async function markRead(id, unread) {
    if (pool) {
        await pool.query('update threads set unread = $1 where id = $2', [unread, id]);
        return;
    }
    const thread = file.threads.find((t) => t.id === id);
    if (thread) {
        thread.unread = unread;
        saveFile();
    }
}

/* ------------------------------------------------------------------- helpers */

const id = (prefix) => `${prefix}-${crypto.randomBytes(8).toString('hex')}`;

function send(res, status, body) {
    const isText = typeof body === 'string';
    res.writeHead(status, {
        'content-type': isText ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
        'access-control-allow-origin': ALLOWED_ORIGIN,
        'access-control-allow-headers': 'content-type, authorization',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'cache-control': 'no-store',
    });
    res.end(isText ? body : JSON.stringify(body));
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 100_000) reject(new Error('body too large'));
        });
        req.on('end', () => {
            if (!raw) return resolve({});
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error('invalid json'));
            }
        });
        req.on('error', reject);
    });
}

function authorised(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const expiry = sessions.get(token);
    if (!expiry) return false;
    if (expiry < Date.now()) {
        sessions.delete(token);
        return false;
    }
    return true;
}

function limited(ip) {
    const now = Date.now();
    const entry = rate.get(ip);
    if (!entry || entry.reset < now) {
        rate.set(ip, { count: 1, reset: now + 60_000 });
        return false;
    }
    entry.count += 1;
    return entry.count > 30;
}

const publicThread = (t) => ({
    id: t.id,
    ref: t.ref,
    listing: t.listing,
    customerName: t.customerName,
    customerEmail: t.customerEmail,
    unread: t.unread,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    messages: t.messages,
});

/* -------------------------------------------------------------------- routes */

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const ip = req.socket.remoteAddress || 'unknown';

    try {
        if (req.method === 'OPTIONS') return send(res, 204, '');

        if (req.method === 'POST' && url.pathname === '/api/messages') {
            if (limited(ip)) return send(res, 429, { error: 'Too many messages. Try again shortly.' });
            const body = await readBody(req);
            const text = String(body.text || '').trim().slice(0, 4000);
            if (!text) return send(res, 400, { error: 'A message needs text.' });
            const ref = String(body.ref || '').trim().slice(0, 40) || 'SUPPORT';
            const email = String(body.email || '').trim().slice(0, 200) || 'guest@nexora.market';
            const name = String(body.name || '').trim().slice(0, 120) || 'Customer';
            const listing = String(body.listing || '').trim().slice(0, 200) || 'NEXORA support';

            let thread = await findThread(ref, email);
            if (!thread) {
                thread = {
                    id: id('t'),
                    ref,
                    listing,
                    customerName: name,
                    customerEmail: email,
                    customerToken: crypto.randomBytes(24).toString('hex'),
                    unread: true,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    messages: [],
                };
                await createThread(thread);
            }
            await pushMessage(thread, { id: id('m'), from: 'customer', text, at: new Date().toISOString() }, true);
            return send(res, 201, { threadId: thread.id, customerToken: thread.customerToken });
        }

        if (req.method === 'GET' && url.pathname.startsWith('/api/customer/')) {
            const threadId = url.pathname.split('/')[3];
            const token = url.searchParams.get('token') || '';
            const thread = await threadById(threadId);
            if (!thread || thread.customerToken !== token) return send(res, 404, { error: 'Not found' });
            return send(res, 200, { thread: publicThread(thread) });
        }

        if (req.method === 'POST' && url.pathname === '/api/login') {
            const body = await readBody(req);
            const email = String(body.email || '').trim().toLowerCase();
            const passcode = String(body.passcode || '');
            if (email !== OWNER_EMAIL) return send(res, 401, { error: 'That email and passcode do not match.' });
            const settings = await getSettings();
            const ok = settings.passwordSet
                ? passwordMatches(passcode, settings.passwordHash)
                : passcode.trim().toUpperCase() === OWNER_PASSCODE.toUpperCase();
            if (!ok) return send(res, 401, { error: 'That email and passcode do not match.' });
            const token = crypto.randomBytes(32).toString('hex');
            sessions.set(token, Date.now() + 1000 * 60 * 60 * 24 * 30);
            return send(res, 200, { token, mustChangePassword: !settings.passwordSet });
        }

        if (req.method === 'POST' && url.pathname === '/api/password') {
            if (!authorised(req)) return send(res, 401, { error: 'Sign in first.' });
            const body = await readBody(req);
            const password = String(body.password || '');
            if (!strongEnough(password)) return send(res, 400, { error: 'Use at least 8 characters.' });
            const settings = await getSettings();
            await saveSettings({ ...settings, passwordHash: hashPassword(password), passwordSet: true });
            return send(res, 200, { ok: true });
        }

        if (req.method === 'GET' && url.pathname === '/api/session') {
            if (!authorised(req)) return send(res, 401, { error: 'Sign in first.' });
            const settings = await getSettings();
            return send(res, 200, { mustChangePassword: !settings.passwordSet });
        }

        if (req.method === 'GET' && url.pathname === '/api/threads') {
            if (!authorised(req)) return send(res, 401, { error: 'Sign in first.' });
            return send(res, 200, { threads: (await allThreads()).map(publicThread) });
        }

        if (req.method === 'POST' && /^\/api\/threads\/[^/]+\/reply$/.test(url.pathname)) {
            if (!authorised(req)) return send(res, 401, { error: 'Sign in first.' });
            const thread = await threadById(url.pathname.split('/')[3]);
            if (!thread) return send(res, 404, { error: 'Not found' });
            const body = await readBody(req);
            const text = String(body.text || '').trim().slice(0, 4000);
            if (!text) return send(res, 400, { error: 'A reply needs text.' });
            await pushMessage(thread, { id: id('m'), from: 'owner', text, at: new Date().toISOString() }, false);
            return send(res, 201, { thread: publicThread(await threadById(thread.id)) });
        }

        if (req.method === 'POST' && /^\/api\/threads\/[^/]+\/read$/.test(url.pathname)) {
            if (!authorised(req)) return send(res, 401, { error: 'Sign in first.' });
            const thread = await threadById(url.pathname.split('/')[3]);
            if (!thread) return send(res, 404, { error: 'Not found' });
            await markRead(thread.id, false);
            return send(res, 200, { ok: true });
        }

        if (req.method === 'GET' && url.pathname === '/api/health') {
            return send(res, 200, { ok: true, storage: pool ? 'postgres' : 'file' });
        }

        if (url.pathname === '/' || url.pathname === '/inbox' || url.pathname === '/index.html') {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            return res.end(INDEX_HTML);
        }
        if (url.pathname === '/manifest.webmanifest') {
            res.writeHead(200, { 'content-type': 'application/manifest+json', 'cache-control': 'public, max-age=3600' });
            return res.end(MANIFEST);
        }
        if (url.pathname === '/sw.js') {
            res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600' });
            return res.end(SERVICE_WORKER);
        }
        if (url.pathname === '/icon.svg') {
            res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' });
            return res.end(ICON_SVG);
        }

        const relative = url.pathname.replace(/^\//, '');
        const safe = path.normalize(relative).replace(/^(\.\.[/\\])+/, '');
        const full = path.join(__dirname, 'public', safe);
        if (!full.startsWith(path.join(__dirname, 'public'))) return send(res, 403, 'Forbidden');
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            const ext = path.extname(full);
            const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
            res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=3600' });
            return res.end(fs.readFileSync(full));
        }

        return send(res, 404, 'Not found');
    } catch (error) {
        return send(res, 500, { error: error.message || 'Server error' });
    }
});

init()
    .then(() => server.listen(PORT, '0.0.0.0', () => console.log(`NEXORA inbox server on port ${PORT} (${pool ? 'postgres' : 'file'})`)))
    .catch((error) => {
        console.error('startup failed', error);
        process.exit(1);
    });
