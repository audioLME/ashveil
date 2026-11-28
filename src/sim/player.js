// Player champion on the host: orders, attacks, casting, items, flask, death/downed, shop & shrines.
import { Unit, emptyStats, FL } from './unit.js';
import { CHAMPS, abilityFor, allAbilities, rankFor, canRankUp } from './champions.js';
import { equipStats, FAMILIES, shopStock, buyPrice, sellPrice, reforgeCost, FLASK_CHARGE_COST, FLASK_POTENCY_COST, RARITIES } from './items.js';
import { driveMove, orderRange } from './walker.js';
import { xpReq, applyDeathPenalty, grantXp } from './progression.js';
import { dist, faceAngle, clamp, r2 } from '../util.js';
import { NODES, MERCHANT_POS } from './world.js';
import { MOVE_SPEED_MULT } from '../config.js';

export const BOOT_SLOT = 6;

export class PlayerUnit extends Unit {
  constructor(sim, pid, char, remote, spawn) {
    super(sim, { tpl: char.champ, team: 1, name: char.name, level: char.level, x: spawn.x, z: spawn.z, r: 0.5 });
    this.isPlayer = true; this.pid = pid; this.remote = remote; this.char = char;
    this.champ = CHAMPS[char.champ];
    this.form = this.champ.forms ? this.champ.forms[0] : null;
    this.ranks = char.ranks;
    this.cds = {}; this.charges = {}; this.order = null; this.path = null; this.repathT = 0;
    this.attackT = 0; this.windup = null; this.charging = null; this.chargeFrac = 0;
    this.flashCd = 0; this.flaskCd = 0; this.itemCds = {};
    this.flaskN = char.flask.max;
    this.threatMult = this.champ.threat;
    this.epoch = 0; this.hist = []; this.lastCst = -1; this.lastRepT = 0;
    this.downed = null; this.respawnT = 0; this.recall = null; this.reviveP = 0;
    this.vx = 0; this.vz = 0; this.wasForced = false;
    this.stormN = 0; this.rbCd = 0; this.echoCd = 0; this.emberT = 0; this.phoenixCd = 0; this.windCd = 0;
    this.shop = null; this.shopSeed = Math.floor(Math.random() * 1e9);
    this.toastT = 0;
    this.refreshEquip();
    this.champ.init?.(this);
    this.recalc(); this.hp = this.stats.hp; this.mp = this.stats.mp;
    this.dirtyChar = true;
  }

  get untargetable() { return this.hasBuff('stasis'); }
  get isMelee() { return this.champ.isMelee ? this.champ.isMelee(this) : !!this.champ.melee; }
  ability(key) { return abilityFor(this.champ, key, this.form); }
  rank(key) { return rankFor(this.champ, key, this.ranks, this.level); }
  hasPassive(k) { return this.eq.passives[k]; }
  refreshEquip() { this.eq = equipStats(this.char.equip); }

  baseStats() {
    const c = this.champ, b = c.base, g = c.growth, s = emptyStats();
    const L = this.level, le = Math.min(L, 18) - 1 + Math.max(0, L - 18) * 0.5;
    s.hp = b.hp + g.hp * le; s.mp = b.mp + g.mp * le; s.ad = b.ad + g.ad * le; s.ap = (b.ap || 0) + (g.ap || 0) * le;
    s.armor = b.armor + g.armor * le; s.mr = b.mr + g.mr * le;
    s.as = b.as * (1 + g.as * le); s.ms = b.ms * MOVE_SPEED_MULT; s.range = b.range;
    s.hpRegen = b.hpRegen + g.hpRegen * le; s.mpRegen = b.mpRegen + g.mpRegen * le;
    const it = this.eq.stats;
    for (const k in it) {
      if (k === 'as') s.as += b.as * it.as;
      else if (k === 'ms') s.ms *= 1 + it.ms;
      else s[k] = (s[k] || 0) + it[k];
    }
    const m = Math.max(0, L - 18); s.dmgDealt += 0.015 * m; s.hp *= 1 + 0.015 * m;
    c.statMod?.(this, s);
    return s;
  }

  setForm(f) { this.form = f; this.windup = null; this.recalc(); }
  toast(msg, kind = 'bad') { if (this.toastT > 0 && kind === 'bad') return; this.toastT = 0.6; this.sim.toastTo(this.pid, msg, kind); }

  // -------------------------------------------------------------------------
  command(c) {
    if (this.dead && c.c !== 'chat') return;
    if (this.downed && !['pos', 'chat'].includes(c.c)) return;
    switch (c.c) {
      case 'move': this.setOrder({ t: 'move', x: +c.x, z: +c.z }); break;
      case 'amove': this.setOrder({ t: 'amove', x: +c.x, z: +c.z }); break;
      case 'attack': this.setOrder({ t: 'attack', id: c.id }); break;
      case 'stop': this.setOrder(null); break;
      case 'cast': this.castCmd(c); break;
      case 'lvl': this.rankUp(c.k); break;
      case 'flask': this.useFlask(); break;
      case 'flash': this.flash(+c.x, +c.z); break;
      case 'recall': this.startRecall(); break;
      case 'item': this.useItem(c.s | 0); break;
      case 'pickup': this.setOrder({ t: 'pickup', id: c.id }); break;
      case 'interact': this.setOrder({ t: 'interact', id: c.id }); break;
      case 'pos': this.report(c); break;
      case 'equip': this.equip(c.i | 0, c.s); break;
      case 'unequip': this.unequip(c.s | 0); break;
      case 'destroy': this.destroyItem(c.i | 0); break;
      case 'swapbag': this.swapBag(c.a | 0, c.b | 0); break;
      case 'buy': this.buy(c.i); break;
      case 'sell': this.sell(c.i | 0); break;
      case 'reforge': this.reforge(c.i | 0, c.eq); break;
      case 'rest': this.sim.rest(this, c.id); break;
      case 'travel': this.sim.travel(this, c.id, c.to); break;
      default: break;
    }
  }

  setOrder(o, fromHost = false) {
    if (this.windup && (!o || o.t !== 'attack' || o.id !== this.windup.id)) { this.windup = null; this.attackT = Math.min(this.attackT, 0.05); }
    if (this.recall && o) this.cancelRecall();
    this.order = o; this.path = null;
    if (fromHost && this.remote) this.sim.ev.push({ e: 'order', to: this.pid, o });
  }

  // ---- guest movement reports ------------------------------------------
  report(c) {
    if ((c.ep | 0) !== this.epoch) return;
    if (this.forced || this.stunned || this.rooted || this.castLock > 0 || this.dead || this.downed) { this.lastCst = Math.max(this.lastCst, +c.cst || 0); return; }
    const x = +c.x, z = +c.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const dtR = Math.max(0.033, this.sim.time - this.lastRepT);
    const maxD = this.stats.ms * dtR * 1.5 + 0.5;
    let nx = x, nz = z;
    const d = dist(this.x, this.z, x, z);
    if (d > maxD) { nx = this.x + (x - this.x) / d * maxD; nz = this.z + (z - this.z) / d * maxD; }
    if (!this.sim.world.free(nx, nz, 0.3)) return;
    this.vx = (nx - this.x) / dtR; this.vz = (nz - this.z) / dtR;
    this.x = nx; this.z = nz; if (Number.isFinite(+c.f)) this.f = +c.f;
    this.lastRepT = this.sim.time;
    const cst = +c.cst || this.sim.time;
    this.lastCst = Math.max(this.lastCst, cst);
    this.hist.push({ t: cst, x: nx, z: nz });
    while (this.hist.length > 60) this.hist.shift();
    if (this.recall && d > 0.05) this.cancelRecall();
  }
  posAt(T) {
    const h = this.hist;
    if (!h.length) return { x: this.x, z: this.z };
    if (T >= h[h.length - 1].t) return { x: h[h.length - 1].x, z: h[h.length - 1].z };
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].t <= T) { const a = h[i - 1], b = h[i]; const k = (T - a.t) / Math.max(1e-4, b.t - a.t); return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k }; }
    }
    return { x: h[0].x, z: h[0].z };
  }
  setPos(x, z) {
    this.x = x; this.z = z; this.path = null; this.forced = null; this.y = 0;
    this.epoch++; this.hist = [];
    this.sim.ev.push({ e: 'setpos', to: this.pid, x, z, ep: this.epoch });
  }

  // ---- per tick ----------------------------------------------------------
  update(dt) {
    const sim = this.sim;
    if (this.toastT > 0) this.toastT -= dt;
    if (this.dead) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) sim.respawnPlayer(this);
      return;
    }
    this.updateBase(dt);
    if (this.downed) { this.updateDowned(dt); return; }
    this.frontalDR = this.isMelee ? 0.15 : 0;
    for (const k in this.cds) if (this.cds[k] > 0) this.cds[k] -= dt;
    for (const k in this.charges) {
      const c = this.charges[k];
      if (c.n < c.max) { c.t -= dt; if (c.t <= 0) { c.n++; c.t = c.n < c.max ? c.full : 0; } }
    }
    for (const k in this.itemCds) if (this.itemCds[k] > 0) this.itemCds[k] -= dt;
    if (this.flashCd > 0) this.flashCd -= dt;
    if (this.flaskCd > 0) this.flaskCd -= dt;
    if (this.attackT > 0) this.attackT -= dt;
    if (this.rbCd > 0) this.rbCd -= dt;
    if (this.echoCd > 0) this.echoCd -= dt;
    if (this.phoenixCd > 0) this.phoenixCd -= dt;
    if (this.windCd > 0) this.windCd -= dt;
    this.champ.tick?.(sim, this, dt);
    this.updateThreatMods(dt);
    this.itemsTick(dt);

    // forced movement just ended -> tell the guest where it is now
    if (this.wasForced && !this.forced && this.remote) this.setPos(this.x, this.z);
    this.wasForced = !!this.forced;

    // recall channel
    if (this.recall) {
      this.recall.t += dt;
      if (this.recall.t >= 6) { this.recall = null; this.removeBuff('recall'); const s = sim.shrineFor(this); const p = sim.world.nearestWalkable(s.x, s.z + 2.5); this.setPos(p.x, p.z); sim.fx('recallend', p.x, p.z, {}); }
    }
    // charging (Brakka Q)
    if (this.charging) {
      this.charging.t += dt; this.chargeFrac = clamp(this.charging.t / 1.25, 0, 1);
      if (this.charging.t > 3.5) { const ab = this.charging.ab; this.cds[ab.id] = ab.cd[this.charging.r - 1] * 0.5; this.charging = null; this.chargeFrac = 0; this.removeBuff('charging'); }
    }

    // movement
    const ctx = this.moveCtx();
    if (!this.remote) {
      const ox = this.x, oz = this.z;
      driveMove(this, ctx, dt);
      if (this.recall && (this.x !== ox || this.z !== oz)) this.cancelRecall();
    }

    // order actions
    const o = this.order;
    if (o) {
      if (o.t === 'amove') {
        const t = sim.nearestHostile(this.x, this.z, this.stats.range + 3, this.team);
        if (t) this.setOrder({ t: 'attack', id: t.id }, true);
      } else if (o.t === 'attack') this.doAttackOrder(dt);
      else if (o.t === 'cast') this.doPendingCast();
      else if (o.t === 'pickup' || o.t === 'interact') {
        const e = sim.get(o.id);
        if (!e) this.setOrder(null, true);
        else if (dist(this.x, this.z, e.x, e.z) <= orderRange(o, e, 0, 0, 0) + (this.remote ? 0.6 : 0.1)) {
          this.setOrder(null, true);
          if (o.t === 'pickup') sim.pickup(this, e); else sim.interact(this, e);
        }
      }
    }
    // auto-attack windup
    if (this.windup) {
      if (!this.canAct) this.windup = null;
      else {
        this.windup.t -= dt;
        if (this.windup.t <= 0) { const t = sim.get(this.windup.id); this.windup = null; if (t && !t.dead) this.fireAttack(t); }
      }
    }
    // remnant recovery
    const rem = sim.remnantOf(this.pid);
    if (rem && dist(this.x, this.z, rem.x, rem.z) < 1.6) sim.recoverRemnant(this, rem);
    // town fountain heals fast
    if (sim.world.isSafe(this.x, this.z) && dist(this.x, this.z, NODES.haven.x, NODES.haven.z + 3) < 9) {
      this.hp = Math.min(this.stats.hp, this.hp + this.stats.hp * 0.12 * dt); this.mp = Math.min(this.stats.mp, this.mp + this.stats.mp * 0.12 * dt);
    }
    this.recalc();
  }

  moveCtx() {
    const sim = this;
    return {
      world: this.sim.world, ms: this.stats.ms, canMove: this.canMove && !this.downed,
      targetPos: (id) => { const e = this.sim.get(id); return e && !e.dead ? e : null; },
      rangeFor: (o, tp) => {
        if (o.t === 'cast') { const ab = this.ability(o.k); return orderRange(o, tp, 0, this.r, ab && ab.range ? ab.range(this.rank(o.k), this) : 2); }
        return orderRange(o, tp, this.stats.range, this.r, 0);
      },
    };
  }

  updateThreatMods(dt) {
    this._tmT = (this._tmT || 0) - dt;
    if (this._tmT > 0) return;
    this._tmT = 0.25;
    let n = 0, close = false;
    for (const e of this.sim.enemies) {
      if (e.dead || e.st !== 'combat') continue;
      const d = dist(e.x, e.z, this.x, this.z) - e.r;
      if (d < 4.5) n++;
      if (d < 2.5 && e.def.behavior === 'melee') close = true;
    }
    if (n >= 3) this.addBuff({ id: 'surrounded', name: 'Surrounded', icon: '⚠', color: '#ff4a4a', dur: 0.4, desc: `Taking ${20 * (n - 2)}% more damage`, mods: { dmgTaken: 0.2 * (n - 2) } });
    if (close && !this.isMelee) this.addBuff({ id: 'exposed', name: 'Exposed', icon: '◬', color: '#ff8a3a', dur: 0.4, desc: 'Ranged champion in melee: +30% damage taken', mods: { dmgTaken: 0.3 } });
  }

  // ---- auto attacks -------------------------------------------------------
  doAttackOrder() {
    const sim = this.sim, o = this.order;
    const t = sim.get(o.id);
    if (!t || t.dead || t.team === this.team || t.st === 'return') { this.setOrder(null, true); return; }
    const range = this.stats.range + t.r + this.r + (this.remote ? 0.4 : 0.05);
    if (dist(this.x, this.z, t.x, t.z) <= range) {
      if (!this.forced) this.f = faceAngle(t.x - this.x, t.z - this.z);
      if (!this.windup && this.attackT <= 0 && this.canAct && !this.charging) {
        const interval = 1 / this.stats.as;
        this.attackT = interval;
        this.windup = { t: interval * this.champ.windup, id: t.id };
        sim.fx('anim', this.x, this.z, { id: this.id, a: 'atk', d: interval * this.champ.windup });
      }
    }
  }
  fireAttack(t) {
    const sim = this.sim;
    const aa = this.champ.aa ? (this.form && this.champ.aa[this.form] !== undefined ? this.champ.aa[this.form] : this.champ.aa) : null;
    if (aa && aa.model && this.stats.range > 3) {
      sim.spawnProj({ owner: this, x: this.x, z: this.z, homing: t.id, speed: aa.speed, range: 40, r: 0.25, model: aa.model, c: aa.c, s: 0.25,
        onHit: (s, pr, u) => { this.applyAttack(u); return true; } });
      sim.fx('muzzle', this.x, this.z, { id: this.id, c: aa.c });
    } else this.applyAttack(t);
  }
  applyAttack(t) {
    const sim = this.sim;
    if (t.dead) return;
    const crit = Math.random() < this.stats.crit;
    const info = { dmg: this.stats.ad * (crit ? this.stats.critDmg : 1), crit, bonus: [] };
    this.champ.onAttack?.(sim, this, t, info);
    this.itemsOnAttack(t, info);
    sim.damage(this, t, info.dmg, 'phys', { onhit: true, crit });
    for (const [amt, type] of info.bonus) if (!t.dead) sim.damage(this, t, amt, type, { onhit: true, bonus: true });
    sim.fx('hit', t.x, t.z, { c: crit ? 0xffe14a : 0xffffff, big: crit ? 1 : 0, melee: this.stats.range < 3 ? 1 : 0 });
  }

  // ---- abilities ----------------------------------------------------------
  cdLeft(ab) {
    if (ab.charges) { const c = this.charges[ab.id]; return c && c.n <= 0 ? c.t : 0; }
    return Math.max(0, this.cds[ab.id] || 0);
  }
  hasteMult() { return 100 / (100 + (this.stats.haste || 0)); }
  canCast(ab, r, notify = true) {
    const fail = (m) => { if (notify) this.toast(m); return false; };
    if (!ab || ab.type === 'passive') return false;
    if (r <= 0) return fail('Ability not learned yet');
    if (this.dead || this.downed) return false;
    if (this.stunned || this.forced) return fail('Can\'t cast right now');
    if (this.silenced) return fail('Silenced');
    if (this.castLock > 0) return false;
    if (this.cdLeft(ab) > 0) return fail('Ability on cooldown');
    const cost = ab.cost ? ab.cost[r - 1] || 0 : 0;
    if (this.mp < cost) return fail('Not enough mana');
    return true;
  }
  spend(ab, r) {
    this.mp -= ab.cost ? ab.cost[r - 1] || 0 : 0;
    const cdv = (ab.cd[r - 1] || 0) * (ab.key === 'R' && this.champ.rAuto ? 1 : this.hasteMult());
    if (ab.charges) {
      const c = this.charges[ab.id] || (this.charges[ab.id] = { n: ab.charges, max: ab.charges, t: 0, full: cdv });
      c.full = cdv; if (c.n === c.max) c.t = cdv; c.n--;
    } else this.cds[ab.id] = cdv;
  }
  aimFrom(ab, r, x, z) {
    let dx = x - this.x, dz = z - this.z; const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    if (d < 0.01) { dx = Math.sin(this.f); dz = Math.cos(this.f); }
    const R = ab.range ? ab.range(r, this) : 0;
    const dd = Math.min(d, R);
    return { x: this.x + dx * dd, z: this.z + dz * dd, dx, dz, d: dd };
  }
  castCmd(c) {
    const ab = this.ability(c.k); if (!ab) return;
    const r = this.rank(c.k);
    if (ab.type === 'charge') return this.chargeCmd(ab, r, c);
    if (!this.canCast(ab, r)) return;
    if (ab.type === 'unit') {
      let t = c.id ? this.sim.get(c.id) : null;
      if (!t || t.dead || t.team === this.team || t.kind !== 'u') t = this.sim.nearestHostile(+c.x, +c.z, 2.5, this.team);
      if (!t) return this.toast('No target');
      const R = ab.range(r, this) + t.r * 0.5 + (this.remote ? 0.4 : 0);
      if (dist(this.x, this.z, t.x, t.z) > R) { this.setOrder({ t: 'cast', k: c.k, id: t.id }, true); return; }
      const d = dist(this.x, this.z, t.x, t.z) || 1;
      return this.doCast(ab, r, { unit: t, x: t.x, z: t.z, dx: (t.x - this.x) / d, dz: (t.z - this.z) / d, d });
    }
    this.doCast(ab, r, this.aimFrom(ab, r, +c.x, +c.z));
  }
  chargeCmd(ab, r, c) {
    if (c.ph === 'down') {
      if (this.charging || !this.canCast(ab, r)) return;
      this.charging = { ab, r, t: 0, k: c.k }; this.chargeFrac = 0;
      this.addBuff({ id: 'charging', name: 'Charging', icon: ab.glyph, color: '#5cffe8', dur: 4, mods: { slow: 0.15 } });
      this.sim.fx('charge', this.x, this.z, { c: 0x5cffe8, d: 1.25, id: this.id });
    } else if (c.ph === 'up' && this.charging) {
      const ch = this.charging; this.charging = null; this.removeBuff('charging');
      if (this.stunned || this.forced) return;
      const frac = clamp(ch.t / 1.25, 0, 1); this.chargeFrac = frac;
      const aim = this.aimFrom(ab, ch.r, +c.x, +c.z);
      ab.release(this.sim, this, aim, ch.r, frac);
      this.spend(ab, ch.r); this.f = faceAngle(aim.dx, aim.dz); this.chargeFrac = 0;
      this.afterCast(ab);
    }
  }
  doPendingCast() {
    const o = this.order; const sim = this.sim;
    const t = sim.get(o.id); const ab = this.ability(o.k); const r = this.rank(o.k);
    if (!t || t.dead || !ab) { this.setOrder(null, true); return; }
    if (dist(this.x, this.z, t.x, t.z) <= ab.range(r, this) + t.r * 0.5 + (this.remote ? 0.5 : 0.05)) {
      const d = dist(this.x, this.z, t.x, t.z) || 1;
      this.setOrder({ t: 'attack', id: t.id }, true);
      if (this.canCast(ab, r)) this.doCast(ab, r, { unit: t, x: t.x, z: t.z, dx: (t.x - this.x) / d, dz: (t.z - this.z) / d, d });
    }
  }
  doCast(ab, r, aim) {
    if (!this.canCast(ab, r)) return false;
    const ok = ab.cast(this.sim, this, aim, r);
    if (ok === false) return false;
    this.spend(ab, r);
    this.castLock = ab.castTime || 0;
    if (aim && aim.dx != null && ab.type !== 'self' && ab.type !== 'toggle') this.f = faceAngle(aim.dx, aim.dz);
    this.afterCast(ab);
    return true;
  }
  afterCast(ab) {
    this.sim.fx('anim', this.x, this.z, { id: this.id, a: 'cast', d: Math.max(0.3, ab.castTime || 0), k: ab.key });
    if (this.recall) this.cancelRecall();
    if (this.hasPassive('runeblade') && this.rbCd <= 0) this.addBuff({ id: 'spellblade', name: 'Spellblade', icon: '✧', color: '#9fd8ff', dur: 10 });
  }
  onAbilityHit(t) { this.champ.onAbilityHit?.(this.sim, this, t); }

  rankUp(key) {
    if (!['Q', 'W', 'E', 'R'].includes(key)) return;
    if (!canRankUp(this.champ, key, this.ranks, this.level, this.char.sp)) return;
    this.ranks[key] = (this.ranks[key] || 0) + 1; this.char.sp--; this.dirtyChar = true;
    this.sim.fx('rankup', this.x, this.z, { id: this.id });
  }

  // ---- summoners / consumables ------------------------------------------------
  flash(x, z) {
    if (this.flashCd > 0) return this.toast('Flash is on cooldown');
    if (this.stunned || this.forced || this.downed) return;
    let dx = x - this.x, dz = z - this.z; const d = Math.hypot(dx, dz) || 1;
    const L = Math.min(4.5, d); dx /= d; dz /= d;
    let tx = this.x + dx * L, tz = this.z + dz * L;
    if (!this.sim.world.free(tx, tz, 0.4)) { const p = this.sim.world.nearestWalkable(tx, tz, 4); tx = p.x; tz = p.z; }
    this.sim.fx('flash', this.x, this.z, { x2: tx, z2: tz });
    this.windup = null;
    this.setPos(tx, tz);
    this.flashCd = 90;
  }
  useFlask() {
    if (this.flaskCd > 0 || this.downed) return;
    if (this.flaskN <= 0) return this.toast('Flask is empty — rest at a shrine');
    this.flaskN--; this.flaskCd = 1.6;
    const total = this.stats.hp * (0.4 + 0.05 * this.char.flask.pot);
    this.addBuff({ id: 'flask', name: 'Ember Flask', icon: '⚱', color: '#ff9b4a', dur: 1.5, mods: { slow: 0.5 }, tickRate: 0.25,
      tick: (sim, u) => sim.heal(u, u, total / 6, { quiet: true }) });
    this.sim.fx('flask', this.x, this.z, { id: this.id });
    this.dirtyChar = true;
  }
  startRecall() {
    if (this.recall || this.combatT > 0) return this.toast(this.combatT > 0 ? 'Can\'t recall in combat' : '');
    this.setOrder(null); this.windup = null;
    this.recall = { t: 0 };
    this.addBuff({ id: 'recall', name: 'Recalling', icon: '⤒', color: '#8fd0ff', dur: 6.2 });
    this.sim.fx('recall', this.x, this.z, { id: this.id });
  }
  cancelRecall() { if (!this.recall) return; this.recall = null; this.removeBuff('recall'); }
  useItem(slot) {
    const it = this.char.equip[slot]; if (!it || it.tier !== 4) return;
    const key = FAMILIES[it.fam].leg; const asc = !!it.asc;
    if ((this.itemCds[slot] || 0) > 0) return this.toast('Item on cooldown');
    if (key === 'stasis') {
      if (this.stunned && !this.hasBuff('knockup')) {}
      this.addBuff({ id: 'stasis', name: 'Stasis', icon: '⧗', color: '#ffd76a', dur: 2.5, invuln: true, root: true });
      this.castLock = 2.5; this.windup = null; this.setOrder(null);
      this.itemCds[slot] = asc ? 100 : 120; this.sim.fx('stasis', this.x, this.z, { id: this.id });
    } else if (key === 'sanctum') {
      const amt = (asc ? 156 : 120) + (asc ? 16 : 12) * this.level;
      for (const a of this.sim.alliesOf(1)) if (dist(a.x, a.z, this.x, this.z) < 8) this.sim.shield(this, a, amt, 2.5, 'sanctum');
      this.itemCds[slot] = 90; this.sim.fx('sanctum', this.x, this.z, { r: 8 });
    }
  }

  // ---- item passives --------------------------------------------------------
  itemsTick(dt) {
    const p = this.hasPassive('emberheart');
    if (p) {
      this.emberT -= dt;
      if (this.emberT <= 0) {
        this.emberT = 1;
        const m = p.asc ? 1.3 : 1;
        for (const t of this.sim.inCircle(this.x, this.z, 2.8, this.team))
          this.sim.damage(this, t, (12 + 1.5 * this.level + 0.01 * this.stats.hp) * m, 'magic', { dot: true, item: true });
      }
    }
  }
  itemsOnAttack(t, info) {
    const sim = this.sim;
    const st = this.hasPassive('storm');
    if (st && ++this.stormN >= 3) {
      this.stormN = 0;
      const dmg = (st.asc ? 52 : 40) + 0.4 * this.stats.ad + 3 * this.level;
      let prev = t; const hit = new Set();
      for (let i = 0; i < 3; i++) {
        let best = null, bd = 5;
        for (const u of sim.hostiles(this.team)) { if (hit.has(u.id)) continue; const d = dist(u.x, u.z, prev.x, prev.z); if (d < bd) { bd = d; best = u; } }
        if (!best) break; hit.add(best.id);
        sim.fx('beam', prev.x, prev.z, { x2: best.x, z2: best.z, c: 0x9fe8ff, w: 0.2 });
        sim.damage(this, best, dmg, 'magic', { item: true }); prev = best;
      }
    }
    const fu = this.hasPassive('fury');
    if (fu) {
      const b = this.addBuff({ id: 'fury', name: 'Fury', icon: '➶', color: '#ff7a4a', dur: 4, maxStacks: 5, addStacks: 1, perStack: true, mods: { asPct: 0.08 } });
      if (b && b.stacks >= 5) info.bonus.push([(fu.asc ? 26 : 20) + 0.15 * this.stats.ap + 0.1 * this.stats.ad, 'magic']);
    }
    const rb = this.getBuff('spellblade');
    if (rb && this.rbCd <= 0) {
      this.removeBuff('spellblade'); this.rbCd = 1.5;
      const base = this.champ.base.ad + this.champ.growth.ad * (Math.min(this.level, 18) - 1);
      info.bonus.push([base * (this.hasPassive('runeblade')?.asc ? 1.3 : 1), 'phys']);
      sim.fx('impact', t.x, t.z, { c: 0x9fd8ff });
    }
    const rad = this.getBuff('radiant_ally');
    if (rad) info.bonus.push([20, 'magic']);
  }
  onDealt(t, d, type, o) {
    this.champ.onDealt?.(this.sim, this, t, d, type, o);
    const su = this.hasPassive('sunder');
    if (su && type === 'phys' && !o.dot) t.addBuff({ id: 'sunder', name: 'Sundered', icon: '🪓', color: '#ff6a4a', dur: 5, maxStacks: 6, addStacks: 1, perStack: true, mods: { armorPct: su.asc ? -0.05 : -0.04 } });
    const ec = this.hasPassive('echo');
    if (ec && o.ability && !o.echo && this.echoCd <= 0) {
      this.echoCd = ec.asc ? 6 : 8;
      const dmg = 60 + 0.1 * this.stats.ap;
      const near = this.sim.inCircle(t.x, t.z, 3.5, this.team).slice(0, 4);
      for (const u of near) { this.sim.damage(this, u, dmg, 'magic', { echo: true, item: true }); this.sim.fx('beam', t.x, t.z, { x2: u.x, z2: u.z, c: 0x8fd8ff, w: 0.15 }); }
    }
  }
  onTaken(src, d, type, o) {
    if (this.recall && d > 0) this.cancelRecall();
    const th = this.hasPassive('thorns');
    if (th && src && src.team !== this.team && !o.dot && !o.reflect) {
      this.sim.damage(this, src, (th.asc ? 14 : 10) + 0.25 * this.stats.armor, 'magic', { reflect: true, item: true });
      src.addBuff({ id: 'wounds', name: 'Grievous Wounds', icon: '✖', color: '#a33', dur: 3 });
    }
  }
  onHeavyHit() {
    const w = this.hasPassive('windwalk');
    if (w && this.windCd <= 0) { this.windCd = 6; this.addBuff({ id: 'windwalk', name: 'Windwalk', icon: '👢', color: '#9fffe0', dur: 2, mods: { msPct: w.asc ? 0.45 : 0.35 } }); }
  }
  itemsOnKill(e) {}

  // ---- lethal damage / downed / death -----------------------------------------
  onLethal(src) {
    const sim = this.sim;
    const ph = this.hasPassive('phoenix');
    if (ph && this.phoenixCd <= 0) {
      this.phoenixCd = ph.asc ? 240 : 300; this.hp = 1;
      this.addBuff({ id: 'stasis', name: 'Rebirth', icon: '❦', color: '#ff9b4a', dur: 2, invuln: true, root: true,
        onEnd: (s, u) => { u.hp = u.stats.hp * 0.4; s.fx('rebirth', u.x, u.z, {}); } });
      this.castLock = 2; sim.fx('stasis', this.x, this.z, { id: this.id, c: 0xff9b4a });
      sim.toastTo(this.pid, 'Rebirth!', 'good');
      return;
    }
    const others = sim.playerList.filter((p) => p !== this && !p.dead && !p.downed);
    if (others.length > 0) {
      this.hp = 0; this.downed = { t: 20 }; this.reviveP = 0;
      this.order = null; this.windup = null; this.charging = null; this.path = null; this.cancelRecall();
      this.buffs = this.buffs.filter((b) => b.id === 'overwhelm');
      sim.fx('downed', this.x, this.z, { id: this.id });
      sim.toastAll(`${this.name} is down! Revive them!`, 'warn');
      sim.ev.push({ e: 'downed', to: this.pid });
    } else this.die(src);
  }
  updateDowned(dt) {
    const sim = this.sim;
    this.downed.t -= dt;
    let helper = null;
    for (const p of sim.playerList) if (p !== this && !p.dead && !p.downed && dist(p.x, p.z, this.x, this.z) < 2.4) { helper = p; break; }
    if (helper) { this.reviveP += dt; if (this.reviveP >= 3) { this.downed = null; this.hp = this.stats.hp * 0.3; sim.fx('revive', this.x, this.z, { id: this.id }); sim.toastAll(`${helper.name} revived ${this.name}`, 'good'); sim.ev.push({ e: 'revived', to: this.pid }); if (this.remote) this.setPos(this.x, this.z); return; } }
    else this.reviveP = Math.max(0, this.reviveP - dt * 0.5);
    if (this.downed.t <= 0) this.die(null);
    else if (!sim.playerList.some((p) => p !== this && !p.dead && !p.downed)) this.die(null);
  }
  die(src) {
    const sim = this.sim;
    this.dead = true; this.downed = null; this.hp = 0; this.order = null; this.windup = null; this.charging = null; this.forced = null; this.path = null;
    this.buffs = [];
    this.cancelRecall();
    const pen = applyDeathPenalty(sim, this);
    sim.placeRemnant(this);
    this.respawnT = 5;
    sim.fx('pdeath', this.x, this.z, { id: this.id });
    sim.ev.push({ e: 'died', to: this.pid, ...pen, by: src ? src.name : '' });
    sim.toastAll(`${this.name} has fallen.`, 'bad', this.pid);
    sim.onPlayerDied(this);
  }

  // ---- inventory / shop ---------------------------------------------------
  freeBag() { return this.char.bag.indexOf(null); }
  nearMerchant() { return dist(this.x, this.z, MERCHANT_POS.x, MERCHANT_POS.z) < 6; }
  equip(i, slot) {
    const c = this.char; const it = c.bag[i]; if (!it) return;
    let s;
    if (FAMILIES[it.fam].slot === 'boots') s = BOOT_SLOT;
    else if (slot != null && slot >= 0 && slot < 6) s = slot | 0;
    else { s = c.equip.slice(0, 6).indexOf(null); if (s < 0) s = 0; }
    const prev = c.equip[s]; c.equip[s] = it; c.bag[i] = prev || null;
    this.afterEquip();
  }
  unequip(s) {
    const c = this.char; const it = c.equip[s]; if (!it) return;
    const f = this.freeBag(); if (f < 0) return this.toast('Bag is full');
    c.bag[f] = it; c.equip[s] = null; this.afterEquip();
  }
  afterEquip() { const r = this.hp / this.stats.hp; this.refreshEquip(); this.recalc(); this.hp = Math.max(1, r * this.stats.hp); this.dirtyChar = true; }
  destroyItem(i) { if (this.char.bag[i]) { this.char.bag[i] = null; this.dirtyChar = true; } }
  swapBag(a, b) { const g = this.char.bag; if (a < 0 || b < 0 || a >= g.length || b >= g.length) return; [g[a], g[b]] = [g[b], g[a]]; this.dirtyChar = true; }
  openShop() {
    this.shop = shopStock(this.level, this.champ.prefer, this.shopSeed);
    this.sim.ev.push({ e: 'menu', to: this.pid, m: 'shop', stock: this.shop });
  }
  buy(i) {
    if (!this.nearMerchant()) return this.toast('Too far from the merchant');
    const c = this.char;
    if (i === 'flaskc') {
      const k = c.flask.max - 3; const cost = FLASK_CHARGE_COST[k]; if (cost == null) return;
      if (c.gold < cost) return this.toast('Not enough gold');
      c.gold -= cost; c.flask.max++; this.flaskN++; this.dirtyChar = true; this.sim.toastTo(this.pid, 'Flask can now hold ' + c.flask.max + ' charges', 'good'); return;
    }
    if (i === 'flaskp') {
      const cost = FLASK_POTENCY_COST[c.flask.pot]; if (cost == null) return;
      if (c.gold < cost) return this.toast('Not enough gold');
      c.gold -= cost; c.flask.pot++; this.dirtyChar = true; this.sim.toastTo(this.pid, 'Flask potency increased', 'good'); return;
    }
    if (!this.shop) return;
    const it = this.shop[i | 0]; if (!it) return;
    const price = buyPrice(it);
    if (c.gold < price) return this.toast('Not enough gold');
    const f = this.freeBag(); if (f < 0) return this.toast('Bag is full');
    c.gold -= price; c.bag[f] = it; this.shop[i | 0] = null; this.dirtyChar = true;
    this.sim.ev.push({ e: 'menu', to: this.pid, m: 'shop', stock: this.shop, keep: true });
  }
  sell(i) {
    if (!this.nearMerchant()) return this.toast('Too far from the merchant');
    const it = this.char.bag[i]; if (!it) return;
    this.char.gold += sellPrice(it); this.char.bag[i] = null; this.dirtyChar = true;
  }
  reforge(i, fromEquip) {
    if (!this.nearMerchant()) return this.toast('Too far from the merchant');
    const c = this.char; const arr = fromEquip ? c.equip : c.bag; const it = arr[i]; if (!it) return;
    const cost = reforgeCost(it); if (cost == null) return this.toast('Already legendary');
    if (c.gold < cost) return this.toast('Not enough gold');
    c.gold -= cost; it.tier++; if (RARITIES[it.tier].minor && !it.minor) it.minor = { ms: 0.03 };
    if (fromEquip) this.afterEquip(); this.dirtyChar = true;
    this.sim.toastTo(this.pid, `Reforged into ${FAMILIES[it.fam].names[it.tier]}`, 'good');
  }

  // ---- network state for the owner ------------------------------------------
  pstate() {
    const c = this.char;
    const cd = {}, ch = {};
    for (const ab of allAbilities(this.champ)) {
      const l = this.cdLeft(ab); if (l > 0) cd[ab.id] = r2(l);
      if (ab.charges) { const cc = this.charges[ab.id]; ch[ab.id] = cc ? cc.n : ab.charges; }
    }
    const s = this.stats;
    const icd = {}; for (const k in this.itemCds) if (this.itemCds[k] > 0) icd[k] = r2(this.itemCds[k]);
    return {
      t: 'p', id: this.id, mp: Math.round(this.mp), MP: Math.round(s.mp), xp: c.xp, xr: xpReq(c.level), lv: c.level, sp: c.sp, g: c.gold,
      cd, ch, icd, form: this.form, ranks: c.ranks, fl: [this.flaskN, c.flask.max], fcd: r2(Math.max(0, this.flaskCd)), flash: r2(Math.max(0, this.flashCd)),
      st: { ad: r2(s.ad), ap: r2(s.ap), armor: r2(s.armor), mr: r2(s.mr), as: r2(s.as), ms: r2(s.ms), range: r2(s.range), crit: r2(s.crit), critDmg: r2(s.critDmg), haste: r2(s.haste), ls: r2(s.ls), omni: r2(s.omni), apen: r2(s.apen), mpen: r2(s.mpen), hpRegen: r2(s.hpRegen), mpRegen: r2(s.mpRegen), tenacity: r2(s.tenacity), hsp: r2(s.hsp), hp: Math.round(s.hp), dmgTaken: r2(s.dmgTaken) },
      buffs: this.buffs.filter((b) => !b.hidden && b.name).map((b) => [b.id, b.name, b.icon || '•', b.color || '#ccc', r2(b.t), r2(b.dur), b.stacks || 1, b.desc || '']),
      mom: c.momentum || 0, frag: c.frag || 0, rec: this.recall ? r2(this.recall.t / 6) : 0, chg: this.charging ? r2(this.chargeFrac) : -1,
      ep: this.epoch, dn: this.downed ? r2(this.downed.t) : 0, rv: r2(this.reviveP), rt: this.dead ? r2(Math.max(0, this.respawnT)) : 0,
      combat: this.combatT > 0 ? 1 : 0, lock: r2(Math.max(0, this.castLock)), ord: this.order ? this.order.t : '',
      kills: c.kills, deaths: c.deaths, respawn: c.respawn,
    };
  }
}
