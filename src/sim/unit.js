// Base unit: stats, buffs, regen, forced movement. Pure data (no rendering).
import { clamp, lerp, dist } from '../util.js';

export const FL = {
  DEAD: 1, STUN: 2, ROOT: 4, FORCED: 8, CASTING: 16, INVULN: 32, ELITE: 64, BOSS: 128,
  STEALTH: 256, DOWNED: 512, BRUSH: 1024, SLOW: 2048, CHANNEL: 4096, RETURN: 8192, MINIBOSS: 16384, ENRAGED: 32768,
};

export function emptyStats() {
  return {
    hp: 0, mp: 0, ad: 0, ap: 0, armor: 0, mr: 0, as: 0.6, ms: 4, range: 1.5, crit: 0, critDmg: 1.75,
    haste: 0, ls: 0, omni: 0, apen: 0, mpen: 0, hpRegen: 0, mpRegen: 0, tenacity: 0, hsp: 0, hrecv: 0,
    dmgTaken: 0, dmgDealt: 0,
  };
}

export class Unit {
  constructor(sim, o) {
    this.sim = sim;
    this.id = sim.nextId();
    this.kind = 'u';
    this.tpl = o.tpl;
    this.team = o.team;
    this.name = o.name || '';
    this.level = o.level || 1;
    this.x = o.x; this.z = o.z; this.y = 0; this.f = o.f || 0;
    this.r = o.r || 0.5;
    this.buffs = [];
    this.dead = false;
    this.stats = emptyStats();
    this.hp = 1; this.mp = 0;
    this.forced = null;     // dash / knockback
    this.castLock = 0;      // seconds the unit is locked in a cast
    this.combatT = 0;       // >0 = in combat
    this.frontalDR = 0;     // damage reduction vs attacks from the front
    this.isPlayer = false;
  }

  baseStats() { return emptyStats(); }

  recalc() {
    const s = this.baseStats();
    let msPct = 0, slow = 0, asPct = 0, armorPct = 0, mrPct = 0, adPct = 0, apPct = 0, hpPct = 0;
    for (const b of this.buffs) {
      const m = b.mods; if (!m) continue;
      const k = b.perStack ? b.stacks : 1;
      for (const key in m) {
        const v = m[key] * k;
        switch (key) {
          case 'msPct': msPct += v; break;
          case 'slow': slow = Math.max(slow, m[key]); break;
          case 'asPct': asPct += v; break;
          case 'armorPct': armorPct += v; break;
          case 'mrPct': mrPct += v; break;
          case 'adPct': adPct += v; break;
          case 'apPct': apPct += v; break;
          case 'hpPct': hpPct += v; break;
          default: s[key] = (s[key] || 0) + v;
        }
      }
    }
    s.ad *= 1 + adPct; s.ap *= 1 + (s.apPct || 0) + apPct; s.hp *= 1 + hpPct;
    s.armor = s.armor > 0 ? s.armor * (1 + armorPct) : s.armor;
    s.mr = s.mr > 0 ? s.mr * (1 + mrPct) : s.mr;
    s.as = Math.min(2.5, s.as * (1 + asPct));
    s.ms = Math.max(0.5, s.ms * (1 + msPct) * (1 - Math.min(0.85, slow)));
    if (s.hp < 1) s.hp = 1;
    this.stats = s;
    if (this.hp > s.hp) this.hp = s.hp;
    if (this.mp > s.mp) this.mp = s.mp;
  }

  // ---- buffs -------------------------------------------------------------
  addBuff(b) {
    if (this.dead) return null;
    const ex = this.buffs.find((x) => x.id === b.id && (!b.perSource || x.src === b.src));
    if (ex) {
      ex.t = Math.max(ex.t, b.dur); ex.dur = Math.max(ex.dur, b.dur);
      if (b.maxStacks) ex.stacks = Math.min(b.maxStacks, (ex.stacks || 1) + (b.addStacks || 1));
      if (b.shield != null) ex.shield = Math.max(ex.shield || 0, b.shield);
      if (b.mods) ex.mods = b.mods;
      return ex;
    }
    const nb = { stacks: 1, ...b, t: b.dur };
    if (b.addStacks && b.maxStacks) nb.stacks = Math.min(b.maxStacks, b.addStacks);
    this.buffs.push(nb);
    return nb;
  }
  getBuff(id) { return this.buffs.find((b) => b.id === id); }
  hasBuff(id) { return this.buffs.some((b) => b.id === id); }
  removeBuff(id) {
    for (let i = this.buffs.length - 1; i >= 0; i--) if (this.buffs[i].id === id) { const b = this.buffs[i]; this.buffs.splice(i, 1); b.onEnd?.(this.sim, this, b); }
  }
  cleanse() { for (let i = this.buffs.length - 1; i >= 0; i--) { const b = this.buffs[i]; if (b.stun || b.root || b.silence || (b.mods && b.mods.slow)) this.buffs.splice(i, 1); } }

  get stunned() { for (const b of this.buffs) if (b.stun || b.knockup) return true; return false; }
  get rooted() { for (const b of this.buffs) if (b.root) return true; return false; }
  get silenced() { for (const b of this.buffs) if (b.silence) return true; return false; }
  get invuln() { for (const b of this.buffs) if (b.invuln) return true; return false; }
  get unstoppable() { for (const b of this.buffs) if (b.unstoppable) return true; return false; }
  get stealthed() { for (const b of this.buffs) if (b.stealth) return true; return false; }
  get shield() { let s = 0; for (const b of this.buffs) if (b.shield > 0) s += b.shield; return s; }
  get canMove() { return !this.dead && !this.forced && !this.stunned && !this.rooted && this.castLock <= 0; }
  get canAct() { return !this.dead && !this.forced && !this.stunned && this.castLock <= 0; }

  // ---- per tick -----------------------------------------------------------
  updateBase(dt) {
    for (let i = this.buffs.length - 1; i >= 0; i--) {
      const b = this.buffs[i];
      b.t -= dt;
      if (b.tick) {
        b._acc = (b._acc || 0) + dt;
        const rate = b.tickRate || 0.5;
        while (b._acc >= rate) { b._acc -= rate; b.tick(this.sim, this, b); if (this.dead) return; }
      }
      if (b.t <= 0 || (b.shieldOnly && b.shield <= 0)) {
        this.buffs.splice(i, 1);
        b.onEnd?.(this.sim, this, b);
      }
    }
    if (this.combatT > 0) this.combatT -= dt;
    if (this.castLock > 0) this.castLock -= dt;
    // regen (out of combat regen is 3x for players, souls-like slow in combat)
    const s = this.stats;
    const regMul = this.isPlayer ? (this.combatT > 0 ? 1 : 3) : (this.combatT > 0 ? 0 : 2);
    if (this.hp < s.hp) this.hp = Math.min(s.hp, this.hp + s.hpRegen * regMul * dt);
    if (this.mp < s.mp) this.mp = Math.min(s.mp, this.mp + s.mpRegen * (this.combatT > 0 ? 1 : 2) * dt);
    this.updateForced(dt);
  }

  updateForced(dt) {
    const fm = this.forced;
    if (!fm) { this.y = 0; return; }
    fm.t += dt;
    if (fm.follow) {
      const tg = this.sim.get(fm.follow);
      if (tg && !tg.dead) { fm.tx = tg.x; fm.tz = tg.z; }
    }
    let p = clamp(fm.t / fm.dur, 0, 1);
    let nx, nz;
    if (fm.follow) {
      const d = dist(this.x, this.z, fm.tx, fm.tz);
      const step = fm.speed * dt;
      if (d <= Math.max(step, fm.stopAt || 1)) { nx = this.x; nz = this.z; p = 1; }
      else { nx = this.x + (fm.tx - this.x) / d * step; nz = this.z + (fm.tz - this.z) / d * step; }
    } else {
      nx = lerp(fm.sx, fm.tx, p); nz = lerp(fm.sz, fm.tz, p);
    }
    const w = this.sim.world;
    if (!fm.ghost && !w.free(nx, nz, Math.min(this.r, 0.6))) {
      // hit a wall: stop here
      fm.wall = true; p = 1; nx = this.x; nz = this.z;
    }
    const px = this.x, pz = this.z;
    this.x = nx; this.z = nz;
    this.y = fm.h ? Math.sin(p * Math.PI) * fm.h : 0;
    fm.onTick?.(this.sim, this, fm, px, pz);
    if (p >= 1) {
      this.forced = null; this.y = 0;
      fm.onEnd?.(this.sim, this, fm);
    }
  }

  flags() {
    let f = 0;
    if (this.dead) f |= FL.DEAD;
    if (this.stunned) f |= FL.STUN;
    if (this.rooted) f |= FL.ROOT;
    if (this.forced) f |= FL.FORCED;
    if (this.castLock > 0) f |= FL.CASTING;
    if (this.invuln) f |= FL.INVULN;
    if (this.stealthed) f |= FL.STEALTH;
    for (const b of this.buffs) if (b.mods && b.mods.slow) { f |= FL.SLOW; break; }
    return f;
  }
}
