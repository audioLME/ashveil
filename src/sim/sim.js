// Authoritative simulation. Runs only on the host at TICK_RATE.
import { DT, INTEREST_R, PARTY_HP_PER_PLAYER } from '../config.js';
import { dist, dist2, angDiff, clamp, r2 } from '../util.js';
import { FL } from './unit.js';
import { EnemyUnit, ENEMY_DEFS, AFFIX_IDS } from './enemies.js';
import { PlayerUnit } from './player.js';
import { onEnemyKilled, grantXp } from './progression.js';
import { overwhelmThreshold } from './champions.js';
import { NODES, MERCHANT_POS } from './world.js';
import { itemName } from './items.js';

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az; const L = vx * vx + vz * vz || 1;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / L, 0, 1);
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

export function inShape(sh, x, z, ur = 0) {
  const dx = x - sh.x, dz = z - sh.z; const d = Math.hypot(dx, dz);
  switch (sh.sh) {
    case 'circle': return d <= sh.r + ur * 0.5;
    case 'ring': return d <= sh.r && d >= sh.r2 - ur * 0.3;
    case 'cone': {
      if (d > sh.r + ur * 0.5) return false;
      if (d < 0.6) return true;
      const a = Math.atan2(dx, dz);
      return Math.abs(angDiff(sh.f, a)) <= (sh.arc * Math.PI / 360) + Math.atan2(ur * 0.5, d);
    }
    case 'line': {
      const fx = Math.sin(sh.f), fz = Math.cos(sh.f);
      const t = dx * fx + dz * fz; const p = Math.abs(dx * fz - dz * fx);
      return t >= -ur * 0.5 && t <= sh.l + ur * 0.5 && p <= sh.w / 2 + ur * 0.5;
    }
    default: return false;
  }
}

export class Sim {
  constructor(world, worldState = {}) {
    this.world = world;
    this.worldId = worldState.id || 'w' + Date.now().toString(36);
    this.ws = { id: this.worldId, lit: ['haven'], bosses: [], ...worldState };
    this.time = 0; this.tickN = 0; this._id = 1;
    this.ents = new Map();
    this.enemies = []; this.projs = []; this.areas = []; this.drops = []; this.remnants = []; this.objs = [];
    this.players = new Map(); this.playerList = [];
    this.ev = []; this.tasks = []; this.pending = [];
    this.bossUnit = null;
    this.camps = world.camps.map((c) => ({ ...c, units: [], hitBy: new Set(), cleared: false, xpPool: 0, clearedAt: 0 }));
    this.onWorldChange = null; // host app saves world state
    this.makeObjects();
    this.spawnAllCamps();
  }

  nextId() { return this._id++; }
  get(id) { return this.ents.get(id); }
  partyHpMult() { return 1 + PARTY_HP_PER_PLAYER * Math.max(0, this.players.size - 1); }

  // ---- objects ---------------------------------------------------------------
  makeObjects() {
    for (const s of this.world.shrines) {
      const o = { id: this.nextId(), kind: 'o', sub: 'shrine', sid: s.id, name: s.name, x: s.x, z: s.z, lit: this.ws.lit.includes(s.id), global: true };
      this.ents.set(o.id, o); this.objs.push(o);
    }
    const m = { id: this.nextId(), kind: 'o', sub: 'merchant', name: 'Odessa the Merchant', x: MERCHANT_POS.x, z: MERCHANT_POS.z, global: true };
    this.ents.set(m.id, m); this.objs.push(m);
  }
  shrineFor(p) {
    const s = this.world.shrines.find((q) => q.id === p.char.respawn && this.ws.lit.includes(q.id));
    return s || this.world.shrines[0];
  }

  // ---- camps -------------------------------------------------------------------
  spawnEnemy(type, lv, x, z, camp, affix = null) {
    const e = new EnemyUnit(this, type, lv, x, z, camp, affix);
    this.ents.set(e.id, e); this.enemies.push(e);
    if (camp) camp.units.push(e);
    return e;
  }
  spawnCamp(c) {
    c.units = []; c.hitBy = new Set(); c.cleared = false; c.xpPool = 0;
    if ((c.boss || c.miniboss) && this.ws.bosses.includes(c.id)) { c.cleared = true; c.dead = true; return; }
    let eliteIdx = c.elite ? Math.floor(Math.random() * c.members.length) : -1;
    c.members.forEach((m, i) => this.spawnEnemy(m.type, c.lv, m.x, m.z, c, i === eliteIdx ? AFFIX_IDS[Math.floor(Math.random() * AFFIX_IDS.length)] : null));
  }
  spawnAllCamps() { for (const c of this.camps) this.spawnCamp(c); }
  resetWorld() {
    for (const e of this.enemies) this.ents.delete(e.id);
    this.enemies = [];
    for (const a of [...this.areas]) if (a.team === 2) this.removeEnt(a.id);
    for (const p of [...this.projs]) if (p.team === 2) this.removeEnt(p.id);
    for (const [id, e] of this.ents) if (e.kind === 't') this.ents.delete(id);
    this.pending = [];
    if (this.bossUnit) { this.bossUnit = null; this.world.setGate(false); this.ev.push({ e: 'gate', closed: false, global: true }); }
    this.spawnAllCamps();
  }

  // ---- players ------------------------------------------------------------------
  addPlayer(pid, char, remote) {
    const rem = char.remnant && char.remnant.world === this.worldId ? char.remnant : null;
    if (char.remnant && !rem) char.remnant = null;
    const spawnS = this.world.shrines.find((s) => s.id === char.respawn && this.ws.lit.includes(s.id)) || this.world.shrines[0];
    const sp = this.world.nearestWalkable(spawnS.x + (Math.random() - 0.5) * 3, spawnS.z + 2.5);
    const before = this.players.size;
    const p = new PlayerUnit(this, pid, char, remote, sp);
    this.players.set(pid, p); this.playerList = [...this.players.values()];
    this.ents.set(p.id, p);
    if (rem) this.spawnRemnant(pid, rem.x, rem.z, rem.xp);
    this.rescaleEnemies(before);
    this.toastAll(`${char.name} joined the world`, 'info', pid);
    return p;
  }
  removePlayer(pid) {
    const p = this.players.get(pid); if (!p) return;
    const before = this.players.size;
    this.players.delete(pid); this.playerList = [...this.players.values()];
    this.ents.delete(p.id);
    for (const d of [...this.drops]) if (d.pid === pid) this.removeEnt(d.id);
    for (const r of [...this.remnants]) if (r.pid === pid) this.removeEnt(r.id);
    for (const e of this.enemies) { e.threat.delete(p.id); if (e.target === p) e.target = null; }
    this.rescaleEnemies(before);
    this.toastAll(`${p.name} left the world`, 'info');
  }
  rescaleEnemies() { for (const e of this.enemies) { if (e.dead) continue; const r = e.hp / e.stats.hp; e.recalc(); e.hp = r * e.stats.hp; } }
  respawnPlayer(p) {
    const s = this.shrineFor(p);
    const pos = this.world.nearestWalkable(s.x + (Math.random() - 0.5) * 2, s.z + 2.5);
    p.dead = false; p.downed = null; p.buffs = []; p.recalc(); p.hp = p.stats.hp; p.mp = p.stats.mp; p.flaskN = p.char.flask.max;
    p.cds = {}; p.charges = {}; p.combatT = 0;
    p.setPos(pos.x, pos.z);
    this.ev.push({ e: 'respawned', to: p.pid });
    this.fx('recallend', pos.x, pos.z, {});
    if (!this.playerList.some((q) => q !== p && !q.dead && !q.downed && !this.world.isSafe(q.x, q.z))) this.resetWorld();
  }
  onPlayerDied(p) {
    const alive = this.playerList.filter((q) => !q.dead && !q.downed);
    if (!alive.length) this.toastAll('Your party has been defeated. The world resets...', 'bad');
    if (this.bossUnit && !this.playerList.some((q) => !q.dead && !q.downed && this.world.inBossArena(q.x, q.z))) this.bossUnit.startReturn();
  }

  // ---- remnants & drops -----------------------------------------------------------
  placeRemnant(p) {
    for (const r of [...this.remnants]) if (r.pid === p.pid) { this.removeEnt(r.id); this.toastTo(p.pid, `Your previous remnant (${r.xp} XP) is lost forever.`, 'bad'); }
    if (p.char.remnant) this.spawnRemnant(p.pid, p.char.remnant.x, p.char.remnant.z, p.char.remnant.xp);
  }
  spawnRemnant(pid, x, z, xp) {
    const r = { id: this.nextId(), kind: 'r', pid, x, z, xp };
    this.ents.set(r.id, r); this.remnants.push(r);
  }
  remnantOf(pid) { return this.remnants.find((r) => r.pid === pid); }
  recoverRemnant(p, r) {
    this.removeEnt(r.id);
    p.char.remnant = null;
    grantXp(this, p, r.xp, 'Remnant');
    this.toastTo(p.pid, `Remnant recovered: +${r.xp} XP`, 'good');
    this.fx('remnant', r.x, r.z, {});
  }
  spawnDrop(pid, item, x, z) {
    const d = { id: this.nextId(), kind: 'd', pid, x, z, item, t: this.time };
    this.ents.set(d.id, d); this.drops.push(d);
    this.ev.push({ e: 'drop', to: pid, tier: item.tier, emp: item.emp, x, z });
  }
  pickup(p, d) {
    if (d.pid !== p.pid) return;
    const f = p.freeBag(); if (f < 0) return p.toast('Bag is full');
    p.char.bag[f] = d.item; p.dirtyChar = true;
    this.removeEnt(d.id);
    this.toastTo(p.pid, `Picked up ${itemName(d.item)}`, 'loot', { tier: d.item.tier, asc: d.item.asc });
  }

  // ---- shrines & merchant -----------------------------------------------------
  interact(p, o) {
    if (o.kind !== 'o') return;
    if (o.sub === 'merchant') return p.openShop();
    if (o.sub === 'shrine') {
      if (!o.lit) {
        o.lit = true; this.ws.lit.push(o.sid); this.saveWorld();
        this.fx('kindle', o.x, o.z, {}); this.toastAll(`Shrine kindled: ${o.name}`, 'good');
        p.char.respawn = o.sid; p.dirtyChar = true;
      }
      this.ev.push({ e: 'menu', to: p.pid, m: 'shrine', id: o.id, sid: o.sid, name: o.name, lit: this.ws.lit });
    }
  }
  rest(p, oid) {
    const o = this.get(oid);
    if (!o || o.sub !== 'shrine' || !o.lit || dist(p.x, p.z, o.x, o.z) > 4.5) return;
    if (this.playerList.some((q) => q.combatT > 0 && !q.dead)) return p.toast('Cannot rest while your party is in combat');
    p.hp = p.stats.hp; p.mp = p.stats.mp; p.flaskN = p.char.flask.max; p.char.respawn = o.sid; p.dirtyChar = true;
    p.shopSeed = Math.floor(Math.random() * 1e9);
    this.resetWorld();
    this.fx('rest', o.x, o.z, {});
    this.ev.push({ e: 'rested', to: p.pid, name: o.name });
    this.toastAll(`${p.name} rested at ${o.name}. Monsters have returned.`, 'info', p.pid);
  }
  travel(p, fromId, to) {
    const o = this.get(fromId);
    if (!o || o.sub !== 'shrine' || dist(p.x, p.z, o.x, o.z) > 4.5) return;
    if (p.combatT > 0) return p.toast('Cannot travel in combat');
    const s = this.world.shrines.find((q) => q.id === to && this.ws.lit.includes(q.id)); if (!s) return;
    const pos = this.world.nearestWalkable(s.x, s.z + 2.5);
    p.setPos(pos.x, pos.z); this.fx('recallend', pos.x, pos.z, {});
  }
  saveWorld() { this.onWorldChange?.(this.ws); }

  // ---- bosses -------------------------------------------------------------------
  bossEngage(e) {
    this.bossUnit = e;
    for (const p of this.playerList) if (this.world.gateCells.includes(this.world.idx(p.x, p.z))) { const q = this.world.nearestWalkable(NODES.boss.x, NODES.boss.z + NODES.boss.r - 2); p.setPos(q.x, q.z); }
    this.world.setGate(true);
    this.ev.push({ e: 'gate', closed: true, global: true });
    this.toastAll(`${e.def.name} awakens!`, 'boss');
  }
  bossReset(e) {
    if (this.bossUnit !== e) return;
    this.bossUnit = null; this.world.setGate(false);
    this.ev.push({ e: 'gate', closed: false, global: true });
    for (const s of this.enemies) if (s.summoned && !s.dead) { s.dead = true; s.deadT = this.time; }
  }

  // ---- entities -------------------------------------------------------------------
  removeEnt(id) {
    const e = this.ents.get(id); if (!e) return;
    this.ents.delete(id);
    const arr = e.kind === 'p' ? this.projs : e.kind === 'a' ? this.areas : e.kind === 'd' ? this.drops : e.kind === 'r' ? this.remnants : null;
    if (arr) { const i = arr.indexOf(e); if (i >= 0) arr.splice(i, 1); }
  }
  spawnProj(o) {
    const owner = o.owner;
    const p = { id: this.nextId(), kind: 'p', team: o.team ?? owner.team, owner: owner.id, x: o.x, z: o.z, y: 1.1, dx: o.dx || 0, dz: o.dz || 1,
      speed: o.speed, range: o.range, traveled: 0, r: o.r || 0.3, model: o.model, c: o.c, s: o.s || 0.3, homing: o.homing || 0, pierce: !!o.pierce,
      wallStop: !!o.wallStop, accel: o.accel || 0, maxSpeed: o.maxSpeed || o.speed, hit: new Set(), onHit: o.onHit, onEnd: o.onEnd, onTick: o.onTick };
    this.ents.set(p.id, p); this.projs.push(p);
    return p;
  }
  spawnArea(o) {
    const owner = o.owner;
    const a = { id: this.nextId(), kind: 'a', team: o.team ?? owner.team, owner: owner.id, model: o.model, c: o.c, x: o.x ?? owner.x, z: o.z ?? owner.z, r: o.r, rot: o.rot || 0,
      t: 0, dur: o.dur, follow: o.follow || 0, tick: o.tick, tickRate: o.tickRate || 0.5, _acc: 0, move: o.move, onEnd: o.onEnd,
      x1: o.x1, z1: o.z1, x2: o.x2, z2: o.z2 };
    this.ents.set(a.id, a); this.areas.push(a);
    return a;
  }
  spawnTele(o) {
    const t = { id: this.nextId(), kind: 't', sh: o.sh, x: o.x, z: o.z, f: o.f || 0, r: o.r || 0, r2: o.r2 || 0, l: o.l || 0, w: o.w || 0, arc: o.arc || 0, t0: this.time, dur: o.dur, lv: o.lv || 0, owner: o.owner };
    this.ents.set(t.id, t);
    return t.id;
  }
  after(delay, fn) { this.tasks.push({ t: this.time + delay, fn }); }

  // ---- events -------------------------------------------------------------------
  fx(n, x, z, p = {}) { this.ev.push({ e: 'fx', n, x, z, ...p }); }
  toastTo(pid, msg, kind = 'info', extra) { this.ev.push({ e: 'toast', to: pid, msg, kind, ...extra }); }
  toastAll(msg, kind = 'info', except) { for (const p of this.playerList) if (p.pid !== except) this.toastTo(p.pid, msg, kind); }
  toastNear(x, z, msg, kind = 'info') { for (const p of this.playerList) if (dist(p.x, p.z, x, z) < 30) this.toastTo(p.pid, msg, kind); }

  // ---- queries ----------------------------------------------------------------
  hostiles(team) {
    if (team === 1) return this.enemies.filter((e) => !e.dead && e.st !== 'return');
    return this.playerList.filter((p) => !p.dead && !p.downed && !p.untargetable);
  }
  alliesOf(team) { return team === 1 ? this.playerList.filter((p) => !p.dead && !p.downed) : this.enemies.filter((e) => !e.dead); }
  inCircle(x, z, r, team) { return this.hostiles(team).filter((u) => dist(u.x, u.z, x, z) <= r + u.r); }
  inLine(x, z, dx, dz, len, w, team) {
    return this.hostiles(team).filter((u) => { const ex = u.x - x, ez = u.z - z; const t = ex * dx + ez * dz; const p = Math.abs(ex * dz - ez * dx); return t >= -u.r && t <= len + u.r && p <= w / 2 + u.r; });
  }
  inCone(x, z, dx, dz, range, arc, team) {
    const f = Math.atan2(dx, dz);
    return this.hostiles(team).filter((u) => { const d = dist(u.x, u.z, x, z); if (d > range + u.r) return false; if (d < 0.5) return true; return Math.abs(angDiff(f, Math.atan2(u.x - x, u.z - z))) <= arc * Math.PI / 360 + Math.atan2(u.r, d); });
  }
  nearestHostile(x, z, maxR, team) {
    let best = null, bd = maxR;
    for (const u of this.hostiles(team)) { if (u.stealthed && dist(u.x, u.z, x, z) > 3) continue; const d = dist(u.x, u.z, x, z) - u.r; if (d < bd) { bd = d; best = u; } }
    return best;
  }

  // ---- combat ---------------------------------------------------------------------
  damage(src, tgt, amt, type, o = {}) {
    if (!tgt || tgt.dead || tgt.downed || !(amt > 0)) return 0;
    if (tgt.invuln) { if (!o.dot) this.ev.push({ e: 'dmg', id: tgt.id, a: 0, ty: 4, x: tgt.x, z: tgt.z, src: src ? src.id : 0 }); return 0; }
    let d = amt;
    if (src && src.stats) d *= 1 + (src.stats.dmgDealt || 0);
    if (src && tgt.isPlayer && src.team === 2) { const g = src.level - tgt.level; if (g > 0) d *= 1 + 0.1 * g; }
    if (src && src.isPlayer && tgt.team === 2) { const g = tgt.level - src.level; if (g > 0) d *= Math.max(0.5, 1 - 0.08 * g); }
    if (src && type !== 'true' && tgt.frontalDR && src !== tgt) {
      const a = Math.atan2(src.x - tgt.x, src.z - tgt.z);
      if (Math.abs(angDiff(tgt.f, a)) < 1.15) d *= 1 - tgt.frontalDR;
    }
    let res = 0;
    if (type === 'phys') res = tgt.stats.armor * (1 - (src && src.stats ? src.stats.apen || 0 : 0));
    else if (type === 'magic') res = tgt.stats.mr * (1 - (src && src.stats ? src.stats.mpen || 0 : 0));
    d *= res >= 0 ? 100 / (100 + res) : 2 - 100 / (100 - res);
    d *= Math.max(0.1, 1 + (tgt.stats.dmgTaken || 0));
    d = Math.max(1, d);
    let left = d;
    for (const b of tgt.buffs) if (b.shield > 0 && left > 0) { const a = Math.min(b.shield, left); b.shield -= a; left -= a; }
    tgt.hp -= left;
    tgt.combatT = 5; if (src && src.combatT !== undefined) src.combatT = 5;
    tgt._lastHitOpts = o;
    this.ev.push({ e: 'dmg', id: tgt.id, a: Math.round(d), ty: type === 'phys' ? 0 : type === 'magic' ? 1 : 2, cr: o.crit ? 1 : 0, dot: o.dot ? 1 : 0, src: src ? src.id : 0, x: tgt.x, z: tgt.z });
    if (src && src.stats && !src.dead) {
      let v = src.stats.omni || 0; if (o.onhit) v += src.stats.ls || 0;
      if (o.aoe || o.dot) v *= 0.33;
      if (v > 0) this.heal(src, src, d * v, { quiet: true, ls: true });
    }
    if (tgt.team === 2 && src && src.isPlayer) tgt.addThreat(src, d * src.threatMult);
    if (tgt.team === 2 && src) tgt.onHurt?.(src);
    if (src && src.isPlayer) src.onDealt?.(tgt, d, type, o);
    tgt.onTaken?.(src, d, type, o);
    this.checkExecute(tgt);
    if (tgt.hp <= 0 && !tgt.dead && !tgt.downed) {
      if (tgt.isPlayer) tgt.onLethal(src); else this.kill(tgt, src);
    }
    return d;
  }
  checkExecute(t) {
    if (t.team !== 2 || t.dead || t.isBoss || t.isMini || t.hp <= 0) return;
    const b = t.getBuff('overwhelm'); if (!b) return;
    const owner = this.get(b.overwhelmBy); if (!owner || !owner.isPlayer) return;
    if (t.hp <= overwhelmThreshold(owner, b.stacks)) {
      t.hp = 0; this.fx('execute', t.x, t.z, { c: 0xffd76a });
      for (const a of this.alliesOf(1)) if (dist(a.x, a.z, owner.x, owner.z) < 8) this.heal(owner, a, a.stats.hp * 0.04, { quiet: true });
      this.kill(t, owner);
    }
  }
  kill(e, killer) {
    if (e.dead) return;
    e.dead = true; e.deadT = this.time; e.hp = 0; e.forced = null;
    e.onDeath?.(killer);
    this.fx('death', e.x, e.z, { id: e.id });
    if (!e.summoned || true) onEnemyKilled(this, e, killer);
    if (e.isBoss || e.isMini) {
      if (e.camp && !this.ws.bosses.includes(e.camp.id)) { this.ws.bosses.push(e.camp.id); this.saveWorld(); }
      if (this.bossUnit === e) this.bossReset(e);
      for (const p of this.playerList) if (dist(p.x, p.z, e.x, e.z) < 40) this.ev.push({ e: 'victory', to: p.pid, name: e.def.name, boss: e.isBoss });
    }
  }
  heal(src, tgt, amt, o = {}) {
    if (!tgt || tgt.dead || tgt.downed || !(amt > 0)) return 0;
    let a = amt;
    if (src && src.isPlayer && src !== tgt) a *= 1 + (src.stats.hsp || 0);
    a *= 1 + (tgt.stats.hrecv || 0);
    if (tgt.getBuff('wounds')) a *= 0.6;
    const missing = tgt.stats.hp - tgt.hp;
    const real = Math.min(missing, a);
    tgt.hp += real;
    if (o.ls && tgt.isPlayer && tgt.hasPassive?.('thirst') && a > real) {
      const pas = tgt.hasPassive('thirst'); const cap = (pas.asc ? 75 : 60) + (pas.asc ? 12 : 10) * tgt.level;
      const b = tgt.getBuff('thirst_sh'); const cur = b ? b.shield : 0;
      tgt.addBuff({ id: 'thirst_sh', name: 'Crimson Overflow', icon: '🗡', color: '#ff4a6a', dur: 25, shield: Math.min(cap, cur + (a - real)), shieldOnly: true });
    }
    if (!o.quiet && real >= 6) this.ev.push({ e: 'dmg', id: tgt.id, a: Math.round(real), ty: 3, x: tgt.x, z: tgt.z, src: src ? src.id : 0 });
    if (src && src.isPlayer && src !== tgt && src.hasPassive?.('radiant')) this.radiant(src, tgt);
    return real;
  }
  shield(src, tgt, amt, dur, id = 'shield') {
    if (!tgt || tgt.dead) return;
    let a = amt * (1 + (src && src.isPlayer ? src.stats.hsp || 0 : 0)) * (1 + (tgt.stats.hrecv || 0));
    tgt.addBuff({ id, name: 'Shield', icon: '⛉', color: '#dfe7ff', dur, shield: a, shieldOnly: true });
    if (src && src.isPlayer && src !== tgt && src.hasPassive?.('radiant')) this.radiant(src, tgt);
  }
  radiant(src, tgt) {
    const asc = src.hasPassive('radiant').asc;
    tgt.addBuff({ id: 'radiant_ally', name: 'Radiance', icon: '☼', color: '#ffe07a', dur: 4, mods: { asPct: asc ? 0.26 : 0.2 } });
  }
  cc(t, o) {
    if (!t || t.dead) return;
    const type = o.type;
    if (type !== 'slow' && (t.invuln || t.unstoppable)) return;
    if (t.team === 2 && (t.isBoss || t.isMini) && type !== 'slow' && !o.self) {
      t.poise -= (o.dur || 0.5) * 55 + 12;
      this.fx('poise', t.x, t.z, { id: t.id });
      if (t.poise <= 0) {
        t.poise = t.poiseMax;
        t.cancelAct(true);
        t.addBuff({ id: 'stagger', name: 'Staggered', icon: '✷', color: '#ffd94a', dur: 3, stun: true, mods: { dmgTaken: 0.3 } });
        this.toastNear(t.x, t.z, `${t.def.name.split(',')[0]} is STAGGERED!`, 'good');
        this.fx('stagger', t.x, t.z, { id: t.id });
      }
      return;
    }
    if (type === 'slow' && (t.isBoss || t.isMini)) o = { ...o, amount: o.amount * 0.5 };
    let dur = o.dur;
    if (t.elite && type !== 'slow') dur *= 0.6;
    if (type !== 'knockup') dur *= 1 - Math.min(0.6, t.stats.tenacity || 0);
    if (dur <= 0) return;
    const id = o.id || type;
    switch (type) {
      case 'stun': t.addBuff({ id, name: 'Stunned', icon: '✷', color: '#ffd94a', dur, stun: true }); break;
      case 'knockup': t.addBuff({ id, name: 'Airborne', icon: '⇡', color: '#ffd94a', dur, knockup: true }); this.fx('knockup', t.x, t.z, { id: t.id, d: dur }); break;
      case 'root': t.addBuff({ id, name: 'Rooted', icon: '⌘', color: '#9cff5a', dur, root: true }); break;
      case 'silence': t.addBuff({ id, name: 'Silenced', icon: '⊘', color: '#c58bff', dur, silence: true }); break;
      case 'slow': t.addBuff({ id, name: 'Slowed', icon: '❄', color: '#8fd8ff', dur, mods: { slow: o.amount } }); break;
    }
    if (type === 'stun' || type === 'knockup') { if (t.interrupt) t.interrupt(); if (t.isPlayer) { t.windup = null; t.charging = null; t.cancelRecall(); } }
  }
  interrupt(t) { if (t && t.interrupt) t.interrupt(); }
  dash(u, tx, tz, o = {}) {
    const d = dist(u.x, u.z, tx, tz);
    u.forced = { sx: u.x, sz: u.z, tx, tz, t: 0, dur: Math.max(0.05, o.dur ?? d / (o.speed || 15)), h: o.h || 0, speed: o.speed || 15, follow: o.follow || 0, stopAt: o.stopAt, onTick: o.onTick, onEnd: o.onEnd, ghost: !!o.ghost };
    if (u.isPlayer) { u.windup = null; u.path = null; }
  }
  knockback(t, fx, fz, d, dur, src) {
    if (!t || t.dead || t.invuln || t.unstoppable) return;
    if (t.team === 2 && (t.isBoss || t.isMini)) return this.cc(t, { type: 'stun', dur: 0.4, src });
    let dx = t.x - fx, dz = t.z - fz; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    if (t.elite) d *= 0.6;
    this.dash(t, t.x + dx * d, t.z + dz * d, { dur, h: 0.5 });
    if (t.interrupt) t.interrupt();
    if (t.isPlayer) t.cancelRecall();
  }

  // Favor-the-dodger telegraph resolution: guests are judged on their own reported
  // position at the moment the telegraph completed (their clock), not a stale one.
  resolveTele(sh, fn) {
    const T = this.time;
    for (const p of this.playerList) {
      if (p.dead || p.downed) continue;
      if (!p.remote) { if (!p.untargetable && inShape(sh, p.x, p.z, p.r)) fn(p); }
      else this.pending.push({ sh, T, fn, pid: p.pid });
    }
  }

  // ---- main tick -------------------------------------------------------------
  tick() {
    const dt = DT;
    this.time += dt; this.tickN++;
    // scheduled tasks
    if (this.tasks.length) {
      const due = this.tasks.filter((t) => t.t <= this.time);
      if (due.length) { this.tasks = this.tasks.filter((t) => t.t > this.time); for (const t of due) t.fn(); }
    }
    for (const p of this.playerList) {
      const ox = p.x, oz = p.z;
      p.update(dt);
      if (!p.remote) { p.vx = (p.x - ox) / dt; p.vz = (p.z - oz) / dt; }
    }
    // enemies (sleep when no player is near)
    for (const e of this.enemies) {
      if (e.dead) continue;
      let near = e.st !== 'idle';
      if (!near) for (const p of this.playerList) if (dist2(p.x, p.z, e.x, e.z) < 55 * 55) { near = true; break; }
      if (!near) continue;
      e.recalc(); e.update(dt);
    }
    this.separate();
    this.updateProjectiles(dt);
    this.updateAreas(dt);
    this.updatePending();
    // cleanup
    for (const [id, e] of this.ents) if (e.kind === 't' && this.time > e.t0 + e.dur + 3) this.ents.delete(id);
    if (this.tickN % 30 === 0) {
      this.enemies = this.enemies.filter((e) => { if (e.dead && this.time - e.deadT > 3) { this.ents.delete(e.id); return false; } return true; });
      for (const d of [...this.drops]) if (this.time - d.t > 180) this.removeEnt(d.id);
      // timed camp respawn when nobody is around
      for (const c of this.camps) if (c.cleared && !c.dead && !c.boss && !c.miniboss && this.time - c.clearedAt > 300 && !this.playerList.some((p) => dist(p.x, p.z, c.x, c.z) < 32)) this.spawnCamp(c);
    }
  }

  separate() {
    const act = this.enemies.filter((e) => !e.dead && e.st !== 'idle' && !e.forced);
    for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
      const a = act[i], b = act[j];
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), min = (a.r + b.r) * 0.9;
      if (d > 0.001 && d < min) {
        const push = (min - d) * 0.5, nx = dx / d * push, nz = dz / d * push;
        if (this.world.free(a.x - nx, a.z - nz, 0.4)) { a.x -= nx; a.z -= nz; }
        if (this.world.free(b.x + nx, b.z + nz, 0.4)) { b.x += nx; b.z += nz; }
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i];
      if (!this.ents.has(p.id)) { this.projs.splice(i, 1); continue; }
      let target = null;
      if (p.homing) {
        target = this.get(p.homing);
        if (!target || target.dead) { this.removeEnt(p.id); continue; }
        const d = dist(p.x, p.z, target.x, target.z) || 1; p.dx = (target.x - p.x) / d; p.dz = (target.z - p.z) / d;
      }
      if (p.accel) p.speed = Math.min(p.maxSpeed, p.speed + p.accel * dt);
      const px = p.x, pz = p.z, step = p.speed * dt;
      p.x += p.dx * step; p.z += p.dz * step; p.traveled += step;
      p.onTick?.(this, p, px, pz);
      let done = false;
      if (target) {
        if (dist(p.x, p.z, target.x, target.z) <= target.r + p.r + 0.25) { p.onHit?.(this, p, target); done = true; }
      } else {
        for (const u of this.hostiles(p.team)) {
          if (p.hit.has(u.id)) continue;
          if (segDist(u.x, u.z, px, pz, p.x, p.z) <= u.r + p.r) {
            p.hit.add(u.id);
            const consumed = p.onHit ? p.onHit(this, p, u) : true;
            if (consumed !== false && !p.pierce) { done = true; break; }
          }
        }
      }
      if (!done && p.wallStop && !this.world.walkable(p.x, p.z)) { p.onEnd?.(this, p); done = true; }
      if (!done && p.traveled >= p.range) { p.onEnd?.(this, p); done = true; }
      if (done) this.removeEnt(p.id);
    }
  }

  updateAreas(dt) {
    for (let i = this.areas.length - 1; i >= 0; i--) {
      const a = this.areas[i];
      if (!this.ents.has(a.id)) { this.areas.splice(i, 1); continue; }
      a.t += dt;
      if (a.follow) { const u = this.get(a.follow); if (u && !u.dead) { a.x = u.x; a.z = u.z; } }
      a.move?.(this, a, dt);
      if (a.tick) { a._acc += dt; while (a._acc >= a.tickRate) { a._acc -= a.tickRate; a.tick(this, a); } }
      if (a.t >= a.dur) { a.onEnd?.(this, a); this.removeEnt(a.id); }
    }
  }

  updatePending() {
    if (!this.pending.length) return;
    const keep = [];
    for (const h of this.pending) {
      const p = this.players.get(h.pid);
      if (!p || p.dead || p.downed) continue;
      if (p.lastCst >= h.T || this.time > h.T + 0.3) {
        const pos = p.lastCst >= h.T ? p.posAt(h.T) : { x: p.x, z: p.z };
        if (!p.untargetable && !p.invuln && inShape(h.sh, pos.x, pos.z, p.r)) h.fn(p);
      } else keep.push(h);
    }
    this.pending = keep;
  }

  // ---- network frames ------------------------------------------------------------
  encode(e) {
    if (e._nt === this.tickN) return e._net;
    let n;
    switch (e.kind) {
      case 'u': {
        n = { i: e.id, k: 'u', ty: e.tpl, x: r2(e.x), z: r2(e.z), f: r2(e.f), h: Math.ceil(Math.max(0, e.hp)), H: Math.round(e.stats.hp), l: e.level, tm: e.team, fl: e.netFlags ? e.netFlags() : e.flags() };
        if (e.y) n.y = r2(e.y);
        const sh = e.shield; if (sh > 0) n.s = Math.round(sh);
        if (e.isPlayer) {
          n.n = e.name; n.pid = e.pid; n.ch = e.form || ''; n.mp = Math.round(e.mp); n.MP = Math.round(e.stats.mp);
          if (e.downed) { n.fl |= FL.DOWNED; n.dn = r2(e.downed.t); n.rv = r2(e.reviveP); }
          if (e.recall) n.fl |= FL.CHANNEL;
          if (this.world.brushAt(e.x, e.z)) n.fl |= FL.BRUSH;
          n.bf = e.buffs.filter((b) => !b.hidden && b.name).slice(0, 8).map((b) => [b.icon || '•', b.color || '#ccc', r2(b.t), b.stacks || 1]);
        } else {
          if (e.affix) n.af = e.affix;
          if (e.isBoss || e.isMini) { n.po = r2(e.poise / (e.poiseMax || 1)); n.ph = e.phase; }
          if (e.act && e.act.phase === 'wind') n.w = r2(e.act.t / e.act.wind);
          const ow = e.getBuff('overwhelm'); if (ow) n.ow = ow.stacks;
        }
        break;
      }
      case 'p': n = { i: e.id, k: 'p', m: e.model, c: e.c, s: e.s, x: r2(e.x), z: r2(e.z), tm: e.team }; break;
      case 'a': n = { i: e.id, k: 'a', m: e.model, c: e.c, x: r2(e.x), z: r2(e.z), r: e.r, rot: r2(e.rot), t: r2(e.t), d: r2(e.dur), tm: e.team }; break;
      case 't': n = { i: e.id, k: 't', sh: e.sh, x: r2(e.x), z: r2(e.z), f: r2(e.f), r: e.r, r2: e.r2, l: e.l, w: e.w, arc: e.arc, t0: r2(e.t0), d: r2(e.dur), lv: e.lv }; break;
      case 'd': n = { i: e.id, k: 'd', x: r2(e.x), z: r2(e.z), it: e.item }; break;
      case 'r': n = { i: e.id, k: 'r', x: r2(e.x), z: r2(e.z), xp: e.xp }; break;
      case 'o': n = { i: e.id, k: 'o', sub: e.sub, sid: e.sid, x: e.x, z: e.z, lit: e.lit ? 1 : 0, n: e.name }; break;
      default: return null;
    }
    e._nt = this.tickN; e._net = n;
    return n;
  }

  frameFor(p) {
    const R2 = INTEREST_R * INTEREST_R;
    const out = [];
    for (const e of this.ents.values()) {
      if ((e.kind === 'd' || e.kind === 'r') && e.pid !== p.pid) continue;
      const glob = e.global || e.isPlayer || (e === this.bossUnit);
      if (!glob && dist2(e.x, e.z, p.x, p.z) > R2) continue;
      if (e.kind === 'u' && e.team === 2 && e.stealthed && dist(e.x, e.z, p.x, p.z) > 3.2) continue;
      const n = this.encode(e); if (n) out.push(n);
    }
    const evs = [];
    for (const ev of this.ev) {
      if (ev.to !== undefined) { if (ev.to === p.pid) evs.push(ev); continue; }
      if (ev.global || ev.x === undefined || dist2(ev.x, ev.z, p.x, p.z) < R2) evs.push(ev);
    }
    return { snap: { t: 's', st: r2(this.time), e: out }, events: evs };
  }
  clearEvents() { this.ev = []; }
}
