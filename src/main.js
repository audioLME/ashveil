// App shell: menus, characters, and host / guest sessions.
import { World } from './sim/world.js';
import { CHAMPS, CHAMP_IDS } from './sim/champions.js';
import { newCharacter } from './sim/progression.js';
import { HostNet, GuestNet, fetchRooms } from './net/net.js';
import { ClientGame } from './client/game.js';
import { initAudio, setVolume, sfx } from './client/audio.js';
import { VERSION, MAX_PARTY, WORLD_SEED } from './config.js';
import { escapeHtml } from './util.js';
import { loadSettings, saveSettings, renderSettings } from './client/settings.js';
import { initKeyboardLayout } from './client/keys.js';

const $ = (s) => document.querySelector(s);
const screens = ['#title', '#chars', '#champsel', '#hostopts', '#joinscr', '#rooms', '#loading', '#settingsscr'];
function show(id) { for (const s of screens) $(s).classList.toggle('hidden', s !== id); $('#menu').classList.toggle('hidden', !id); }

// ---- persistence ------------------------------------------------------------
const store = {
  chars() { try { return JSON.parse(localStorage.getItem('ashveil_chars') || '{}'); } catch { return {}; } },
  saveChar(c) { const all = store.chars(); c.played = Date.now(); all[c.id] = c; localStorage.setItem('ashveil_chars', JSON.stringify(all)); },
  deleteChar(id) { const all = store.chars(); delete all[id]; localStorage.setItem('ashveil_chars', JSON.stringify(all)); },
  world() { try { return JSON.parse(localStorage.getItem('ashveil_world') || 'null'); } catch { return null; } },
  saveWorld(ws) { localStorage.setItem('ashveil_world', JSON.stringify(ws)); },
};
const settings = loadSettings();
setVolume(settings.volume);

let worldCache = null;
function getWorld() { if (!worldCache) worldCache = new World(WORLD_SEED); return worldCache; }

// ---- flow state -------------------------------------------------------------
const flow = { mode: null, char: null, join: null, game: null, session: null };

function migrateChar(c) {
  c.bag = c.bag || new Array(20).fill(null); c.equip = c.equip || new Array(7).fill(null);
  while (c.equip.length < 7) c.equip.push(null);
  c.flask = c.flask || { max: 3, pot: 0 }; c.ranks = c.ranks || { Q: 0, W: 0, E: 0, R: 0 };
  return c;
}

// ---- Host session ---------------------------------------------------------------
class HostSession {
  constructor(char, online, roomOpts) {
    this.world = getWorld();
    this.char = char;
    this.game = null; this.ping = null; this.pre = [];
    this.online = online; this.roomOpts = roomOpts; this.net = null; this.code = null; this.metaT = 0; this.saveT = 0;
    this.names = new Map();
    this.roster = { gate: false, ws: store.world() || {}, players: [{ pid: 'host', name: char.name, champ: char.champ, level: char.level, remote: false, x: 0, z: 88 }] };
    this.worker = new Worker(new URL('./sim/worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.onWorker(e.data);
    this.worker.onerror = (e) => { console.error('Simulation worker error', e); this.game?.hud.toast('Simulation error: ' + (e.message || 'see console'), 'bad'); };
    this.worker.postMessage({ t: 'init', pid: 'host', char, ws: store.world() });
  }
  get players() { return this.roster.players; }
  dbg(code) { return new Promise((res) => { this._dbg = res; this.worker.postMessage({ t: 'debug', code }); }); } // dev only
  onWorker(m) {
    if (m.t === 'world') { store.saveWorld(m.ws); this.roster.ws = m.ws; return; }
    if (m.t === 'roster') { this.roster = m.roster; return; }
    if (m.t === 'save') { store.saveChar(m.char); store.saveWorld(m.ws); return; }
    if (m.t === 'debug') { this._dbg?.(m.r); return; }
    if (m.t === 'frames') {
      if (m.roster) this.roster = m.roster;
      this.simMs = m.simMs;
      if (!this.game) { this.pre.push(m); if (this.pre.length > 60) this.pre.shift(); return; }
      for (const f of m.list) this.deliver(f);
    }
  }
  deliver(f) {
    if (f.pid === 'host') {
      this.game.onSnapshot(f.snap);
      if (f.events.length) this.game.onEvents(f.events);
      if (f.ps) this.game.onPstate(f.ps);
      if (f.char) { this.char = f.char; this.game.onChar(f.char); store.saveChar(f.char); }
    } else if (this.net) {
      this.net.send(f.pid, f.snap, false);
      if (f.events.length) this.net.send(f.pid, { t: 'ev', l: f.events });
      if (f.ps) this.net.send(f.pid, f.ps);
      if (f.char) this.net.send(f.pid, { t: 'c', char: f.char });
    }
  }
  attach(game) { this.game = game; for (const m of this.pre) for (const f of m.list) this.deliver(f); this.pre = []; }
  async openRoom() {
    if (!this.online) return;
    this.net = new HostNet({
      onPeerJoin: (pid, name) => { if (this.players.length >= this.roomOpts.max) return false; this.names.set(pid, name); },
      onPeerOpen: () => {},
      onMessage: (pid, m) => this.onPeerMsg(pid, m),
      onPeerLeave: (pid) => { const p = this.players.find((q) => q.pid === pid); this.joined.delete(pid); this.worker.postMessage({ t: 'remove', pid }); if (p) this.broadcastChat('', `${p.name} disconnected.`, true); },
      onLobbyClosed: () => this.game?.hud.toast('Lost connection to the lobby server — friends can no longer join (current players stay connected).', 'bad'),
    });
    this.code = await this.net.open({ name: this.roomOpts.name, max: this.roomOpts.max, password: this.roomOpts.password, public: this.roomOpts.public, meta: this.meta() });
  }
  meta() { const me = this.players.find((p) => p.pid === 'host') || { x: 0, z: 88 }; return { level: this.char.level, champ: this.char.champ, host: this.char.name, zone: this.world.zoneName(me.x, me.z), ver: VERSION }; }
  label() { return this.online ? (this.code ? `Room ${this.code} · ${this.players.length}/${this.roomOpts.max}` : 'Opening room…') : 'Solo'; }
  onPeerMsg(pid, m) {
    if (!this.joined) this.joined = new Set();
    if (m.t === 'hello') {
      if (this.joined.has(pid)) return;
      if (m.ver !== VERSION) { this.net.send(pid, { t: 'kicked', reason: `Version mismatch (host ${VERSION}, you ${m.ver})` }); return; }
      if (this.players.length >= this.roomOpts.max) { this.net.send(pid, { t: 'kicked', reason: 'Room is full.' }); return; }
      const ch = migrateChar(m.char);
      if (!CHAMPS[ch.champ]) return;
      this.joined.add(pid);
      this.worker.postMessage({ t: 'add', pid, char: ch });
      this.players.push({ pid, name: ch.name, champ: ch.champ, level: ch.level, remote: true, x: 0, z: 0 });
      this.net.send(pid, { t: 'welcome', pid, ws: this.roster.ws, gate: !!this.roster.gate, room: this.roomOpts.name, code: this.code });
      this.broadcastChat('', `${ch.name} joined (${CHAMPS[ch.champ].name}, level ${ch.level}).`, true);
      return;
    }
    if (!this.joined.has(pid)) return;
    if (m.t === 'cmd' && m.c) this.worker.postMessage({ t: 'cmd', pid, c: m.c });
    else if (m.t === 'pos') this.worker.postMessage({ t: 'cmd', pid, c: { ...m, c: 'pos' } });
    else if (m.t === 'chat') { const p = this.players.find((q) => q.pid === pid); this.broadcastChat(p ? p.name : '?', String(m.msg || '').slice(0, 140)); }
    else if (m.t === 'ping') this.net.send(pid, { t: 'pong', ts: m.ts });
  }
  broadcastChat(from, msg, sys = false) {
    const ev = { e: 'chat', from, msg, sys };
    this.game?.onEvents([ev]);
    if (this.net) for (const pid of this.joined || []) this.net.send(pid, { t: 'ev', l: [ev] });
  }
  cmd(c) { this.worker.postMessage({ t: 'cmd', pid: 'host', c }); }
  sendPos() {}
  chat(msg) { this.broadcastChat(this.char.name, msg); }
  update(dt) {
    this.metaT -= dt;
    if (this.net && this.metaT <= 0) { this.metaT = 5; this.net.update({ players: this.players.length, meta: this.meta() }); }
    this.saveT -= dt;
    if (this.saveT <= 0) { this.saveT = 10; this.saveNow(); }
  }
  saveNow() { this.worker.postMessage({ t: 'save', pid: 'host' }); store.saveChar(this.char); }
  close() { this.saveNow(); setTimeout(() => this.worker.postMessage({ t: 'stop' }), 300); this.net?.close(); }
  partyHtml() {
    const rows = this.players.map((p) => `<div class="prow"><b>${escapeHtml(p.name)}</b> <span>${CHAMPS[p.champ].name} · Lv ${p.level}</span>${p.remote ? `<button data-kick="${p.pid}">Kick</button>` : '<i>Host</i>'}</div>`).join('');
    if (!this.online) return `<div class="sub">You are playing solo. Leave to the title screen and choose <b>Host Co-op</b> to open a room for up to ${MAX_PARTY} players.</div>${rows}`;
    const link = `${location.origin}${location.pathname}?join=${this.code}`;
    return `<div class="roomcode">Room code <b>${this.code || '…'}</b> <button data-copy="${this.code}">Copy code</button> <button data-copy="${link}">Copy invite link</button></div>
      <div class="sub">${escapeHtml(this.roomOpts.name)} · ${this.roomOpts.public ? 'Listed publicly' : 'Private (code / link only)'}${this.roomOpts.password ? ' · Password protected' : ''} · ${this.players.length}/${this.roomOpts.max} players</div>${rows}`;
  }
  wireParty(p, game) {
    p.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard?.writeText(b.dataset.copy); game.hud.toast('Copied to clipboard', 'good'); }));
    p.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => { this.net.kick(b.dataset.kick); setTimeout(() => game.hud.renderPanel(), 400); }));
  }
}

// ---- Guest session ------------------------------------------------------------
class GuestSession {
  constructor(char) { this.char = char; this.world = getWorld(); this.game = null; this.ping = null; this.pre = []; this.pingT = 0; this.room = ''; this.code = ''; }
  async connect(code, password) {
    this.code = code.toUpperCase();
    this.net = new GuestNet({ onMessage: (m) => this.onMsg(m), onClose: (r) => this.onClosed(r) });
    await this.net.join(code, password, this.char.name);
    return new Promise((resolve, reject) => {
      this._welcome = resolve;
      setTimeout(() => reject(new Error('Host did not respond.')), 8000);
      this.net.send({ t: 'hello', char: this.char, ver: VERSION });
    });
  }
  onMsg(m) {
    switch (m.t) {
      case 'welcome': this.pid = m.pid; this.ws = m.ws; this.room = m.room; this.world.setGate(!!m.gate); this._welcome?.(m); break;
      case 'kicked': this.kickReason = m.reason; this.net.close(); break;
      case 'pong': this.ping = performance.now() - m.ts; break;
      default:
        if (!this.game) { if (this.pre.length < 200) this.pre.push(m); return; }
        this.route(m);
    }
  }
  route(m) {
    const g = this.game;
    if (m.t === 's') { if (m.st <= (this.lastSt || 0)) return; this.lastSt = m.st; g.onSnapshot(m); }
    else if (m.t === 'ev') g.onEvents(m.l);
    else if (m.t === 'p') g.onPstate(m);
    else if (m.t === 'c') { g.onChar(m.char); store.saveChar(m.char); }
  }
  attach(game) { this.game = game; for (const m of this.pre) this.route(m); this.pre = []; }
  onClosed(reason) {
    const r = this.kickReason || reason;
    if (this.game) { this.game.destroy(); this.game = null; }
    toTitle(r);
  }
  label() { return `Room ${this.code}${this.room ? ' · ' + this.room : ''}`; }
  cmd(c) { this.net.send({ t: 'cmd', c }); }
  sendPos(p) { this.net.send({ t: 'pos', ...p }, false); }
  chat(msg) { this.net.send({ t: 'chat', msg }); }
  update(dt) { this.pingT -= dt; if (this.pingT <= 0) { this.pingT = 2; this.net.send({ t: 'ping', ts: performance.now() }); } }
  saveNow() {}
  close() { this.net?.close(); }
  partyHtml() {
    const link = `${location.origin}${location.pathname}?join=${this.code}`;
    const rows = this.game ? [...this.game.views.values()].filter((v) => v.kind === 'u' && v.n.pid).map((v) => `<div class="prow"><b>${escapeHtml(v.n.n)}</b> <span>${CHAMPS[v.n.ty].name} · Lv ${v.n.l}</span>${v.n.pid === 'host' ? '<i>Host</i>' : ''}</div>`).join('') : '';
    return `<div class="roomcode">Room code <b>${this.code}</b> <button data-copy="${link}">Copy invite link</button></div><div class="sub">Your progress (XP, items, gold) is saved on your own computer.</div>${rows}`;
  }
  wireParty(p, game) { p.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard?.writeText(b.dataset.copy); game.hud.toast('Copied invite link', 'good'); })); }
}

// ---- start game -------------------------------------------------------------------
async function startHost(char, online, roomOpts) {
  show('#loading'); $('#loadmsg').textContent = 'Shaping the Wilds…';
  await new Promise((r) => setTimeout(r, 30));
  try {
    const s = new HostSession(char, online, roomOpts);
    if (online) { $('#loadmsg').textContent = 'Opening room…'; await s.openRoom(); }
    launch(s, 'host', char, s.roster.ws);
    s.attach(flow.game);
  } catch (e) { console.error(e); toTitle(e.message || String(e)); }
}
async function startGuest(char, code, password) {
  show('#loading'); $('#loadmsg').textContent = `Connecting to room ${code.toUpperCase()}…`;
  await new Promise((r) => setTimeout(r, 30));
  const s = new GuestSession(char);
  try {
    getWorld();
    await s.connect(code, password);
    launch(s, s.pid, char, s.ws);
    s.attach(flow.game);
  } catch (e) {
    console.error(e);
    if (e.needPassword) { show('#joinscr'); $('#join-code').value = code; $('#join-pass-row').classList.remove('hidden'); $('#join-err').textContent = e.message; return; }
    s.close(); toTitle(e.message || String(e));
  }
}
function launch(session, pid, char, worldState) {
  show(null);
  $('#hud').classList.remove('hidden');
  flow.session = session;
  const game = new ClientGame({
    container: $('#game'), world: session.world, session, isHost: session instanceof HostSession, settings, char, pid, worldState,
    onLeave: () => { session.close(); flow.game = null; toTitle(); },
    onCharUpdate: (c) => { flow.char = c; },
  });
  session.game = game; flow.game = game;
  if (session instanceof HostSession && session.online) setTimeout(() => game.hud.toast(`Room ${session.code} is open — press P for the invite link`, 'good'), 800);
  setTimeout(() => game.hud.toast('Press H for controls and survival tips', 'info'), 1500);
}
function toTitle(err) {
  $('#hud').classList.add('hidden'); $('#game').innerHTML = '';
  show('#title');
  renderTitle();
  if (err) { $('#title-err').textContent = err; } else $('#title-err').textContent = '';
}

// ---- screens -------------------------------------------------------------------------
function renderTitle() {
  const chars = Object.values(store.chars());
  $('#title-sub').textContent = chars.length ? `${chars.length} character${chars.length > 1 ? 's' : ''} saved on this computer` : 'A co-op souls-like in the Wilds';
}
function renderChars() {
  const chars = Object.values(store.chars()).sort((a, b) => (b.played || 0) - (a.played || 0));
  const modeTxt = { solo: 'Play Solo', host: 'Host Co-op', join: `Join room ${flow.join?.code || ''}` }[flow.mode];
  $('#chars-mode').textContent = modeTxt;
  $('#charlist').innerHTML = chars.map((c) => { const ch = CHAMPS[c.champ]; return `<div class="ccard" data-char="${c.id}" style="--c:${ch.color};--a:${ch.accent}"><div class="cface">${ch.name[0]}</div><div class="cinfo"><b>${escapeHtml(c.name)}</b><span>${ch.name}, ${ch.title}</span><span>Level ${c.level} · ${c.deaths} deaths</span></div><button class="del" data-del="${c.id}" title="Delete">✕</button></div>`; }).join('') || '<div class="empty">No characters yet — create one.</div>';
  $('#charlist').querySelectorAll('[data-char]').forEach((el) => el.addEventListener('click', (e) => { if (e.target.dataset.del) return; pickChar(store.chars()[el.dataset.char]); }));
  $('#charlist').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const c = store.chars()[b.dataset.del]; if (confirm(`Delete ${c.name} (level ${c.level}) forever?`)) { store.deleteChar(c.id); renderChars(); } }));
}
function pickChar(c) {
  c = migrateChar(c);
  flow.char = c; sfx('ui');
  if (flow.mode === 'solo') startHost(c, false);
  else if (flow.mode === 'host') { show('#hostopts'); $('#host-name').value = $('#host-name').value || `${c.name}'s World`; }
  else if (flow.mode === 'join') startGuest(c, flow.join.code, flow.join.password);
}
let selChamp = 'kaelen';
function renderChampSel() {
  $('#champgrid').innerHTML = CHAMP_IDS.map((id) => { const c = CHAMPS[id]; return `<div class="champ ${id === selChamp ? 'sel' : ''}" data-ch="${id}" style="--c:${c.color};--a:${c.accent}"><div class="cface big">${c.name[0]}</div><b>${c.name}</b><span>${c.role}</span></div>`; }).join('');
  $('#champgrid').querySelectorAll('[data-ch]').forEach((el) => el.addEventListener('click', () => { selChamp = el.dataset.ch; sfx('ui'); renderChampSel(); }));
  const c = CHAMPS[selChamp];
  const s = { ad: c.base.ad, ap: c.base.ap || 0, hp: c.base.hp, level: 1 };
  const abil = ['Q', 'W', 'E', 'R'].map((k) => {
    const a = c.abilities[k]; const list = a.id ? [a] : Object.values(a);
    return list.map((ab) => `<div class="cab"><div class="cic" style="background:linear-gradient(145deg, ${ab.colors[0]}, #050a12)">${ab.glyph}</div><div><b>${k} — ${ab.name}</b>${list.length > 1 ? ` <i>(${Object.keys(a).find((f) => a[f] === ab)})</i>` : ''}<p>${ab.desc(1, s)}</p></div></div>`).join('');
  }).join('');
  $('#champinfo').innerHTML = `<div class="ch-head" style="--c:${c.color};--a:${c.accent}"><div class="cface big">${c.name[0]}</div><div><h2>${c.name}</h2><div class="ch-title">${c.title}</div><div class="ch-tags"><span>${c.role}</span><span>${c.rangeType}</span><span>Difficulty ${'◆'.repeat(c.difficulty)}${'◇'.repeat(3 - c.difficulty)}</span></div></div></div>
    <p class="lore">${c.lore}</p>
    <div class="cab"><div class="cic" style="background:linear-gradient(145deg, ${c.color}, #050a12)">${c.passive.glyph}</div><div><b>Passive — ${c.passive.name}</b><p>${c.passive.desc()}</p></div></div>
    ${abil}
    <div class="basestats">HP ${c.base.hp} · AD ${c.base.ad}${c.base.ap ? ' · AP ' + c.base.ap : ''} · Armor ${c.base.armor} · MR ${c.base.mr} · AS ${c.base.as} · Range ${Math.round(c.base.range * 100)}</div>`;
}

function bindMenus() {
  document.addEventListener('pointerdown', () => initAudio(), { once: true });
  $('#btn-solo').onclick = () => { flow.mode = 'solo'; show('#chars'); renderChars(); sfx('ui'); };
  $('#btn-host').onclick = () => { flow.mode = 'host'; show('#chars'); renderChars(); sfx('ui'); };
  $('#btn-join').onclick = () => { show('#joinscr'); $('#join-err').textContent = ''; $('#join-pass-row').classList.add('hidden'); sfx('ui'); };
  $('#btn-rooms').onclick = () => { show('#rooms'); loadRooms(); sfx('ui'); };
  $('#btn-settings').onclick = () => { show('#settingsscr'); renderSettings($('#settings-title-root'), settings, (k, v) => { if (k === 'volume') setVolume(v); }); sfx('ui'); };
  document.querySelectorAll('[data-back]').forEach((b) => b.onclick = () => { show(b.dataset.back); renderTitle(); sfx('ui'); });
  $('#btn-newchar').onclick = () => { show('#champsel'); renderChampSel(); $('#newname').value = settings.name || ''; };
  $('#btn-create').onclick = () => {
    const name = $('#newname').value.trim().slice(0, 16) || CHAMPS[selChamp].name;
    settings.name = name; saveSettings(settings);
    const c = newCharacter(name, selChamp); store.saveChar(c); pickChar(c);
  };
  $('#btn-hoststart').onclick = () => {
    const opts = { name: $('#host-name').value.trim().slice(0, 40) || 'Ashveil Room', public: $('#host-public').checked, password: $('#host-pass').value.trim(), max: +$('#host-max').value };
    startHost(flow.char, true, opts);
  };
  $('#btn-joingo').onclick = () => {
    const code = $('#join-code').value.trim().toUpperCase();
    if (code.length < 4) { $('#join-err').textContent = 'Enter a room code.'; return; }
    flow.mode = 'join'; flow.join = { code, password: $('#join-pass').value };
    show('#chars'); renderChars();
  };
  $('#btn-refresh').onclick = loadRooms;
}
async function loadRooms() {
  const el = $('#roomlist'); el.innerHTML = '<div class="empty">Loading rooms…</div>';
  try {
    const rooms = await fetchRooms();
    el.innerHTML = rooms.length ? `<div class="rhead"><span>Room</span><span>Host</span><span>Players</span><span>Zone</span><span></span></div>` + rooms.sort((a, b) => b.players - a.players).map((r) => `<div class="room" data-code="${r.code}" data-locked="${r.locked ? 1 : 0}"><span><b>${escapeHtml(r.name)}</b>${r.locked ? ' 🔒' : ''}</span><span>${escapeHtml(r.meta?.host || '')} ${r.meta?.champ ? '· ' + (CHAMPS[r.meta.champ]?.name || '') : ''} ${r.meta?.level ? 'Lv ' + r.meta.level : ''}</span><span>${r.players}/${r.max}</span><span>${escapeHtml(r.meta?.zone || '')}</span><span><button>Join</button></span></div>`).join('') : '<div class="empty">No public rooms right now. Host one!</div>';
    el.querySelectorAll('.room').forEach((row) => row.addEventListener('click', () => {
      let password = '';
      if (row.dataset.locked === '1') { password = prompt('Room password:') || ''; }
      flow.mode = 'join'; flow.join = { code: row.dataset.code, password }; show('#chars'); renderChars();
    }));
  } catch (e) { el.innerHTML = `<div class="empty err">Could not reach the lobby server.<br><small>Run <code>npm run dev</code> (starts the lobby on port 8787), or set <code>?lobby=wss://your-lobby</code>.</small></div>`; }
}

// ---- boot ------------------------------------------------------------------------
await initKeyboardLayout();
bindMenus();
show('#title'); renderTitle();
const jc = new URLSearchParams(location.search).get('join');
if (jc) { show('#joinscr'); $('#join-code').value = jc.toUpperCase(); }
addEventListener('beforeunload', () => { try { flow.session?.saveNow?.(); } catch {} });
if (import.meta.env.DEV) window.__av = flow; // debugging handle (dev server only)
