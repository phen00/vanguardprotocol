// Vanguard Protocol server: co-op relay rooms plus player accounts.
// Rooms: one Durable Object per room code.
// Accounts: one Durable Object instance (named __ACCOUNTS__) stores users, password hashes
// (PBKDF2-SHA256, random salt) and saved profiles; clients sign in and get a bearer token.
// Clients connect to wss://<your-worker>/room/<CODE>?name=<callsign>.
// The first player in a room is the host; if the host leaves, the next oldest player takes over.
// The server only relays messages; the host's game runs the enemies.
// Lobby list: one more instance (named __LOBBY__) keeps what each room reports about itself; GET /api/rooms reads it.
// Dead connections: every client says something at least once a minute. Anyone silent for longer is dropped, and a player
// who comes back replaces their own old connection, so nobody appears twice.

const MAX_PLAYERS = 4, SILENT = 100000, CHECK = 30000, PROBE = 4000, ROOM_TTL = 100000, DECK = 16, WORLDS = ['kessa', 'ashara', 'wick', 'tallis', 'orrin', 'halden', 'cinder', 'bells', 'rest', 'unlit'];   // the shared deck (rooms ASTERVALE1, 2, …) holds more than a squad

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.seen = new Map(); this.meta = null; this.rooms = new Map(); this.deck = new Map();
  }

  async fetch(request) {
    const path0 = new URL(request.url).pathname;
    if (path0 === '/api/rooms' || path0 === '/lobby/report') return this.lobby(request, path0);
    if (path0 === '/api/front') return this.front();
    if (path0 === '/api/war') return this.warPost(request);
    if (path0.startsWith('/api/')) return this.api(request);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const url = new URL(request.url), cid = (url.searchParams.get('cid') || '').replace(/[^\w\-]/g, '').slice(0, 40);
    const k = +url.searchParams.get('k') || 0;   // when the client opened it: an abandoned attempt can arrive after the real one
    if (cid && this.players().some(p => p.a.cid === cid && (p.a.k || 0) > k)) return new Response('Superseded by a newer connection', { status: 409 });
    for (const p of this.players()) if ((cid && p.a.cid === cid) || this.isDead(p.a)) this.drop(p.ws, 4001);
    const live = this.players();
    if (live.length >= (/\/ASTERVALE\d$/i.test(path0) ? DECK : MAX_PLAYERS)) return new Response('Room is full', { status: 403 });

    const name = (url.searchParams.get('name') || 'Operator').replace(/[^\w .\-]/g, '').slice(0, 16) || 'Operator';
    const lvl = Math.max(1, Math.min(100, parseInt(url.searchParams.get('lvl') || '1', 10) || 1));

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const me = { id: crypto.randomUUID().slice(0, 8), name, lvl, cid, k, joined: Date.now() };
    server.serializeAttachment(me); this.seen.set(me.id, Date.now());
    const code = path0.split('/').pop().toUpperCase(); if ((await this.ctx.storage.get('code')) !== code) await this.ctx.storage.put('code', code);

    server.send(JSON.stringify({ t: 'welcome', id: me.id, host: this.hostId(), players: this.roster() }));
    this.broadcast(JSON.stringify({ t: 'join', id: me.id, name, lvl, host: this.hostId() }), server);
    // someone with this name is already here: probably the same player coming back. Ask the old connection; no answer, no seat
    const twins = this.players().filter(p => p.a.id !== me.id && p.a.name === name);
    if (twins.length) {
      const at = Date.now(); for (const p of twins) try { p.ws.send('{"t":"probe"}'); } catch (e) {}
      this.ctx.waitUntil(new Promise(r => setTimeout(r, PROBE)).then(async () => { let n = 0; for (const p of this.players()) if (twins.some(q => q.a.id === p.a.id) && (this.seen.get(p.a.id) || 0) < at) { this.drop(p.ws, 4000); n++; } if (n) await this.report(); }));
    }
    await this.ctx.storage.setAlarm(Date.now() + CHECK); await this.report();
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- accounts ----
  async api(request) {
    const url = new URL(request.url), path = url.pathname, st = this.ctx.storage;
    const body = request.method === 'POST' || request.method === 'PUT' ? await request.json().catch(() => ({})) : {};
    if (path === '/api/register' || path === '/api/login') {
      const name = String(body.user || '').trim(), pass = String(body.pass || '');
      if (!/^[A-Za-z0-9_.\-]{3,16}$/.test(name)) return json({ error: 'Usernames are 3-16 letters, numbers, dots, dashes or underscores.' }, 400);
      if (pass.length < 6 || pass.length > 128) return json({ error: 'Passwords need at least 6 characters.' }, 400);
      const key = 'u:' + name.toLowerCase();
      let u = await st.get(key);
      if (path === '/api/register') {
        if (u) return json({ error: 'That username is taken.' }, 409);
        const salt = crypto.getRandomValues(new Uint8Array(16));
        u = { name, salt: hex(salt), hash: await pbkdf2(pass, salt), created: Date.now(), profile: body.profile && JSON.stringify(body.profile).length < 64000 ? body.profile : null };
        await st.put(key, u);
      } else {
        const lockKey = 'f:' + name.toLowerCase(), lock = (await st.get(lockKey)) || { n: 0, t: 0 };
        if (lock.n >= 8 && Date.now() - lock.t < 15 * 60 * 1000) return json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
        if (!u || (await pbkdf2(pass, unhex(u.salt))) !== u.hash) {
          await st.put(lockKey, { n: (Date.now() - lock.t > 15 * 60 * 1000 ? 0 : lock.n) + 1, t: Date.now() });
          return json({ error: 'Wrong username or password.' }, 401);
        }
        await st.delete(lockKey);
      }
      const token = hex(crypto.getRandomValues(new Uint8Array(24)));
      await st.put('t:' + token, { u: key, exp: Date.now() + 60 * 24 * 3600 * 1000 });
      return json({ token, name: u.name, profile: u.profile || null });
    }
    const auth = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const t = auth && /^[0-9a-f]{48}$/.test(auth) ? await st.get('t:' + auth) : null;
    if (!t || t.exp < Date.now()) return json({ error: 'Signed out. Please sign in again.' }, 401);
    const u = await st.get(t.u);
    if (!u) return json({ error: 'Account not found.' }, 404);
    if (path === '/api/profile' && request.method === 'GET') return json({ name: u.name, profile: u.profile || null });
    if (path === '/api/profile' && request.method === 'PUT') {
      const prof = body.profile;
      if (!prof || typeof prof !== 'object' || JSON.stringify(prof).length > 64000) return json({ error: 'Profile too large.' }, 400);
      u.profile = prof; u.saved = Date.now(); await st.put(t.u, u);
      return json({ ok: true, saved: u.saved });
    }
    if (path === '/api/logout' && request.method === 'POST') { await st.delete('t:' + auth); return json({ ok: true }); }
    return json({ error: 'Not found' }, 404);
  }

  players() {
    return this.ctx.getWebSockets().map(ws => ({ ws, a: ws.deserializeAttachment() })).filter(p => p.a);
  }
  roster() {
    return this.players().map(p => ({ id: p.a.id, name: p.a.name, lvl: p.a.lvl }));
  }
  hostId() {
    let best = null;
    for (const p of this.players()) if (!best || p.a.joined < best.joined) best = p.a;
    return best ? best.id : null;
  }
  broadcast(text, except) {
    for (const p of this.players()) if (p.ws !== except) { try { p.ws.send(text); } catch (e) {} }
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 65536) return;
    const a = ws.deserializeAttachment();
    if (!a) return;
    this.seen.set(a.id, Date.now());
    let m;
    try { m = JSON.parse(data); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    m.from = a.id;
    if (m.t === 'meta') {   // the host describes the room for the lobby list
      if (a.id !== this.hostId()) return;
      const meta = { map: /^[a-z]{2,8}$/.test(m.map) ? m.map : 'kessa', st: m.st === 'game' ? 'game' : 'lobby', w: Math.max(0, Math.min(999, m.w | 0)), pub: !!m.pub };
      if (JSON.stringify(meta) !== JSON.stringify(this.meta)) { this.meta = meta; await this.ctx.storage.put('meta', meta); await this.report(); }
      return;
    }
    if (m.t === 'ping') { ws.send(JSON.stringify({ t: 'pong', at: m.at })); return; }
    const text = JSON.stringify(m);
    if (m.to) {
      for (const p of this.players()) if (p.a.id === m.to) { try { p.ws.send(text); } catch (e) {} }
    } else {
      this.broadcast(text, ws);
    }
  }

  async webSocketClose(ws, code) { this.drop(ws, code); await this.report(); }
  async webSocketError(ws) { this.drop(ws, 1011); await this.report(); }

  // seen lives in memory; after a restart everyone gets a fresh allowance
  isDead(a) { const t = this.seen.get(a.id); if (t === undefined) { this.seen.set(a.id, Date.now()); return false; } return Date.now() - t > SILENT; }
  async alarm() {
    for (const p of this.players()) if (this.isDead(p.a)) this.drop(p.ws, 4000);
    await this.report();
    if (this.players().length) await this.ctx.storage.setAlarm(Date.now() + CHECK);
  }
  async report() {
    const code = await this.ctx.storage.get('code'); if (!code || !this.env || !this.env.ROOMS) return;
    if (!this.meta) this.meta = (await this.ctx.storage.get('meta')) || null;
    const ps = this.players(), host = ps.find(p => p.a.id === this.hostId()), m = this.meta || {};
    const body = JSON.stringify({ code, n: ps.length, names: ps.map(p => p.a.name), host: host ? host.a.name : '', lvl: host ? host.a.lvl : 1, map: m.map || 'kessa', st: m.st || 'lobby', w: m.w || 0, pub: m.pub !== false && !!this.meta });
    try { await this.env.ROOMS.get(this.env.ROOMS.idFromName('__LOBBY__')).fetch('https://lobby/lobby/report', { method: 'POST', body }); } catch (e) {}
    if (!ps.length) { this.meta = null; await this.ctx.storage.delete('meta'); }
  }
  // the war front (instance __FRONT__): five missions on every world, rolled at random and replaced as they run out.
  // The server decides which, for how long and which are on high alert; the game works out names and details from the seed.
  async front() {
    const now = Date.now(); let F = this.fr || (await this.ctx.storage.get('front')) || {}, changed = false; const R = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
    const all = () => Object.values(F).flat().filter(m => m && m.e > now), jobs = [];
    for (const w of WORLDS) for (let s = 0; s < 5; s++) { const m = (F[w] = F[w] || [])[s]; if (!m || m.e <= now) jobs.push([w, s]); }
    for (let i = jobs.length - 1; i > 0; i--) { const j = R(i + 1); [jobs[i], jobs[j]] = [jobs[j], jobs[i]]; }
    for (const [w, s] of jobs) { const n = all().filter(m => m.h).length, h = !F[w].some(m => m && m.h && m.e > now) && R(100) < (n < 2 ? 40 : n < 4 ? 8 : 0) ? 1 : 0; F[w][s] = { i: 1 + R(999999999), h, e: now + (h ? 12 + R(14) : 18 + R(43)) * 60000 + R(60) * 1000 }; changed = true; }
    this.fr = F; if (changed) await this.ctx.storage.put('front', F); const W = await this.war(now); return json({ now, front: F, war: this.warView(W) });
  }
  // the shared war: how much of each world is ours, from 0 to 100. Every run anybody finishes pushes it up, left alone it drifts back to where it was.
  // One order at a time, the same for everyone: take a world, or hold one that is under attack.
  async war(now) {
    const st = this.ctx.storage, R = n => crypto.getRandomValues(new Uint32Array(1))[0] % n, HR = 3600000; let W = this.wr || (await st.get('war')), ch = false;
    if (!W) { W = { c: {}, at: now, n: [], o: null, l: [], nx: 0, id: 0 }; WORLDS.forEach((w, i) => { W.c[w] = i < 2 ? 48 + R(10) : 26 + R(26); }); ch = true; }
    const h = Math.max(0, (now - W.at) / HR), O = W.o; if (h > 0.02) { WORLDS.forEach((w, i) => { const r = i < 2 ? 45 : i < 5 ? 36 : 28, c = W.c[w] ?? r; W.c[w] = Math.max(8, r + (c - r) * Math.exp(-h * 0.018) - (O && O.k === 'hold' && O.w === w ? h * 1.0 : 0)); }); W.at = now; W.n = W.n.filter(t => now - t < 24 * HR); ch = true; }
    if (O && (O.k === 'take' ? W.c[O.w] >= O.g || now >= O.e : now >= O.e)) { W.l.push({ id: O.id, w: O.w, k: O.k, ok: W.c[O.w] >= O.g ? 1 : 0, t: now }); W.l = W.l.slice(-8); W.o = null; W.nx = now + 5 * 60000; ch = true; }
    // orders stay on the worlds a new ship can reach, for as long as the game is young
    if (W.o && WORLDS.indexOf(W.o.w) > 4) { W.o = null; W.nx = 0; ch = true; }
    if (!W.o && now >= W.nx) {
      const near = WORLDS.slice(0, 5), held = near.filter(w => W.c[w] > 52), open = near.filter(w => W.c[w] < 74), last = W.l.length ? W.l[W.l.length - 1].w : '', pick = L => { const M = L.filter(w => w !== last); const Q = (M.length ? M : L).flatMap(w => Array(WORLDS.indexOf(w) < 2 ? 9 : WORLDS.indexOf(w) < 5 ? 3 : 0).fill(w)); return Q[R(Q.length)]; };
      const hold = held.length && (!open.length || R(100) < 35), w = pick(hold ? held : open.length ? open : near), c = Math.round(W.c[w]); W.id++;
      W.o = hold ? { id: W.id, w, k: 'hold', s: c, g: Math.max(20, c - 8), e: now + (10 + R(5)) * HR } : { id: W.id, w, k: 'take', s: c, g: Math.min(95, c + 16 + R(6)), e: now + (28 + R(14)) * HR }; ch = true;
    }
    this.wr = W; if (ch) await st.put('war', W); return W;
  }
  warView(W) { const c = {}; for (const w of WORLDS) c[w] = Math.round(W.c[w] * 10) / 10; return { c, o: W.o, l: W.l, n: W.n.length }; }
  async warPost(request) {
    if (request.method !== 'POST') return json({ error: 'Not found' }, 404); const b = await request.json().catch(() => ({})), now = Date.now(), ip = request.headers.get('cf-connecting-ip') || 'local'; if (!WORLDS.includes(b.w)) return json({ error: 'Unknown world' }, 400);
    this.ips = this.ips || new Map(); const was = this.ips.get(ip) || []; const L = was.filter(t => now - t < 600000); if (L.length >= 6) return json({ error: 'Too soon' }, 429); L.push(now); this.ips.set(ip, L); if (this.ips.size > 4000) this.ips.clear();
    const W = await this.war(now), v = Math.max(0, Math.min(20, Math.floor(+b.v || 0))); let gain = 0;
    if (v > 0) { gain = Math.min(6, 0.45 * v) * Math.pow(Math.min(1, 30 / Math.max(30, W.n.length)), 0.75); gain = Math.min(gain, 100 - W.c[b.w]); W.c[b.w] += gain; W.n.push(now); if (W.n.length > 5000) W.n = W.n.slice(-5000); await this.ctx.storage.put('war', W); await this.war(now); }
    return json({ gain: Math.round(gain * 10) / 10, war: this.warView(this.wr) });
  }
  // the instance that keeps the list
  async lobby(request, path) {
    if (path === '/lobby/report') {
      const r = await request.json().catch(() => null); if (!r || !r.code) return json({ ok: false }, 400);
      const dk = /^ASTERVALE(\d)$/.exec(r.code); if (dk) { if (r.n) this.deck.set(dk[1], { names: r.names, at: Date.now() }); else this.deck.delete(dk[1]); return json({ ok: true }); }   // who is on which channel of the shared deck
      if (r.n && r.pub) this.rooms.set(r.code, { ...r, at: Date.now() }); else this.rooms.delete(r.code);
      return json({ ok: true });
    }
    const out = []; for (const [k, r] of this.rooms) { if (Date.now() - r.at > ROOM_TTL) { this.rooms.delete(k); continue; } out.push({ code: r.code, n: r.n, max: MAX_PLAYERS, names: r.names, host: r.host, lvl: r.lvl, map: r.map, st: r.st, w: r.w }); }
    const deck = {}; for (const [k, d] of this.deck) { if (Date.now() - d.at > ROOM_TTL) this.deck.delete(k); else deck[k] = d.names; }
    return json({ deck, rooms: out.sort((a, b) => (a.n >= MAX_PLAYERS) - (b.n >= MAX_PLAYERS) || b.n - a.n).slice(0, 40) });
  }

  drop(ws, code) {
    const a = ws.deserializeAttachment();
    ws.serializeAttachment(null); if (a) this.seen.delete(a.id);
    try { ws.close(code === 1005 ? 1000 : (code || 1000), 'bye'); } catch (e) {}
    if (a) this.broadcast(JSON.stringify({ t: 'leave', id: a.id, host: this.hostId() }), ws);
  }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '86400' };
function json(obj, status = 200) { return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...CORS } }); }
const hex = a => [...a].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(h => parseInt(h, 16)));
async function pbkdf2(pass, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256)));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/api/front' || url.pathname === '/api/war') return env.ROOMS.get(env.ROOMS.idFromName('__FRONT__')).fetch(request);
    if (url.pathname === '/api/rooms') return env.ROOMS.get(env.ROOMS.idFromName('__LOBBY__')).fetch(request);
    if (url.pathname.startsWith('/api/')) return env.ROOMS.get(env.ROOMS.idFromName('__ACCOUNTS__')).fetch(request);
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9]{3,12})$/);
    if (!m) {
      return new Response('Vanguard Protocol server is running. Rooms at /room/<CODE>, accounts at /api/.', { headers: { 'content-type': 'text/plain' } });
    }
    const id = env.ROOMS.idFromName(m[1].toUpperCase());
    return env.ROOMS.get(id).fetch(request);
  }
};
