// Monsters: souls-like telegraphed attacks, pack linking, threat, leashing, bosses.
import { Unit, emptyStats, FL } from './unit.js';
import { dist, clamp, faceAngle, angDiff, turnToward } from '../util.js';
import { MOVE_SPEED_MULT } from '../config.js';

// tier: light (orange, fast), heavy (red, slow & hurts), lethal (purple, boss mechanics)
// kinds: melee | cone | nova | ring | circle | multi | line | charge | leap | proj | heal | summon | howl | vanish
export const ENEMY_DEFS = {
  gloomling: {
    name: 'Gloomling', r: 0.42, hp: 165, dmg: 21, armor: 10, mr: 10, ms: 4.7, xp: 1.0, gold: 1, aggro: 7.5, behavior: 'melee', pack: true,
    attacks: [
      { id: 'claw', kind: 'melee', tier: 'light', range: 1.5, reach: 1.8, arc: 100, windup: 0.38, recover: 0.45, cd: 1.3, mult: 1.0 },
      { id: 'pounce', kind: 'leap', tier: 'heavy', range: 5.5, minRange: 2.6, radius: 1.3, windup: 0.6, recover: 0.6, cd: 6, mult: 1.6 },
    ],
  },
  gloom_alpha: {
    name: 'Gloomling Alpha', r: 0.62, scale: 1.45, hp: 420, dmg: 32, armor: 18, mr: 14, ms: 4.5, xp: 2.4, gold: 2, aggro: 8, behavior: 'melee', pack: true, big: true,
    attacks: [
      { id: 'howl', kind: 'howl', tier: 'light', range: 9, windup: 0.9, recover: 0.3, cd: 14, mult: 0 },
      { id: 'rend', kind: 'cone', tier: 'heavy', range: 2.2, reach: 3.0, arc: 90, windup: 0.85, recover: 0.7, cd: 4.5, mult: 1.9, slow: [0.3, 1.5] },
      { id: 'claw', kind: 'melee', tier: 'light', range: 1.8, reach: 2.2, arc: 100, windup: 0.4, recover: 0.4, cd: 1.4, mult: 1.0 },
    ],
  },
  boar: {
    name: 'Thornback Boar', r: 0.8, hp: 340, dmg: 34, armor: 22, mr: 12, ms: 4.3, xp: 1.7, gold: 2, aggro: 7, behavior: 'melee', big: true,
    attacks: [
      { id: 'charge', kind: 'charge', tier: 'heavy', range: 11, minRange: 4, length: 12, width: 1.7, speed: 20, windup: 1.0, recover: 0.9, cd: 7, mult: 2.2, knock: 3, wallStun: 1.5 },
      { id: 'gore', kind: 'cone', tier: 'light', range: 2.2, reach: 2.7, arc: 80, windup: 0.55, recover: 0.6, cd: 2.4, mult: 1.25 },
    ],
  },
  shaman: {
    name: 'Briar Shaman', r: 0.5, hp: 230, dmg: 30, armor: 10, mr: 24, ms: 4.2, xp: 1.5, gold: 2, aggro: 9, behavior: 'kite', pref: 7,
    attacks: [
      { id: 'mend', kind: 'heal', tier: 'light', range: 9, windup: 1.1, recover: 0.4, cd: 10, amount: 0.25 },
      { id: 'bramble', kind: 'circle', tier: 'heavy', range: 9.5, radius: 2.2, windup: 1.25, recover: 0.6, cd: 8, mult: 1.6, root: 1.0 },
      { id: 'thorn', kind: 'proj', tier: 'light', range: 9.5, windup: 0.65, recover: 0.4, cd: 2.2, speed: 10, projR: 0.4, mult: 1.0, slow: [0.25, 1.5], model: 'thorn', c: 0x9cff5a },
    ],
  },
  bloatcap: {
    name: 'Bloatcap', r: 0.6, hp: 300, dmg: 30, armor: 14, mr: 18, ms: 3.3, xp: 1.6, gold: 2, aggro: 8, behavior: 'kite', pref: 5.5, deathBurst: { r: 2.6, delay: 1.1, mult: 1.8 },
    attacks: [
      { id: 'spore', kind: 'nova', tier: 'heavy', range: 2.6, radius: 3.0, windup: 1.0, recover: 0.8, cd: 6, mult: 1.3, slow: [0.4, 2] },
      { id: 'spit', kind: 'circle', tier: 'light', range: 9, radius: 1.6, windup: 0.95, recover: 0.5, cd: 2.8, mult: 1.0, puddle: { r: 1.6, dur: 3, dps: 0.22 } },
    ],
  },
  brute: {
    name: 'Mossback Brute', r: 1.0, scale: 1.25, hp: 880, dmg: 62, armor: 55, mr: 22, ms: 3.3, xp: 3.4, gold: 4, aggro: 6.5, behavior: 'melee', frontalDR: 0.4, big: true,
    attacks: [
      { id: 'sweep', kind: 'nova', tier: 'heavy', range: 2.4, radius: 3.4, windup: 1.05, recover: 0.9, cd: 7, mult: 1.4, knock: 3.5 },
      { id: 'slam', kind: 'cone', tier: 'heavy', range: 3.2, reach: 4.3, arc: 70, windup: 1.3, recover: 1.0, cd: 3.6, mult: 2.0, stun: 0.7, turn: 1.4 },
      { id: 'boulder', kind: 'proj', tier: 'heavy', range: 13, minRange: 5.5, windup: 1.2, recover: 0.8, cd: 6, speed: 9, projR: 0.8, mult: 1.6, stun: 0.8, model: 'boulder', c: 0x8a8070, tele: true },
    ],
  },
  stalker: {
    name: 'Duskfang Stalker', r: 0.55, hp: 300, dmg: 33, armor: 16, mr: 14, ms: 5.4, xp: 1.8, gold: 2, aggro: 6, behavior: 'melee', stealthIdle: true,
    attacks: [
      { id: 'ambush', kind: 'leap', tier: 'heavy', range: 7, minRange: 2.8, radius: 1.4, windup: 0.5, recover: 0.6, cd: 9, mult: 2.1, bleed: true, fromStealth: true },
      { id: 'vanish', kind: 'vanish', tier: 'light', range: 6, windup: 0.4, recover: 0.2, cd: 12, minHp: 0.85 },
      { id: 'bite', kind: 'melee', tier: 'light', range: 1.6, reach: 1.9, arc: 90, windup: 0.33, recover: 0.4, cd: 1.15, mult: 1.0 },
    ],
  },
  sapling: {
    name: 'Rot Sapling', r: 0.45, hp: 260, dmg: 26, armor: 14, mr: 14, ms: 4.4, xp: 0.6, gold: 1, aggro: 30, behavior: 'melee',
    attacks: [{ id: 'lash', kind: 'melee', tier: 'light', range: 1.6, reach: 1.9, arc: 100, windup: 0.4, recover: 0.4, cd: 1.3, mult: 1.0 }],
  },
  tusk: {
    name: 'Old Tusk', r: 1.5, scale: 2.1, hp: 2700, dmg: 56, armor: 45, mr: 30, ms: 4.4, xp: 30, gold: 30, aggro: 9, behavior: 'melee', miniboss: true, big: true, poise: 180,
    phases: [{ hp: 0.5, name: 'Enraged', enrage: true }],
    attacks: [
      { id: 'stomp', kind: 'nova', tier: 'heavy', range: 3.2, radius: 4.6, windup: 1.15, recover: 1.0, cd: 7, mult: 1.7, knock: 4 },
      { id: 'charge', kind: 'charge', tier: 'heavy', range: 16, minRange: 5, length: 16, width: 2.6, speed: 22, windup: 1.0, recover: 0.6, cd: 8, mult: 2.4, knock: 4, chain: 2, wallStun: 2.2 },
      { id: 'quake', kind: 'multi', tier: 'heavy', range: 14, count: 5, spread: 5, radius: 2.0, windup: 1.4, recover: 0.6, cd: 10, mult: 1.6, minPhase: 1 },
      { id: 'gore', kind: 'cone', tier: 'heavy', range: 3.2, reach: 4.2, arc: 80, windup: 0.8, recover: 0.7, cd: 2.6, mult: 1.6 },
    ],
  },
  hollowbark: {
    name: 'Hollowbark, the Rotting Colossus', r: 2.1, scale: 2.6, hp: 5200, dmg: 64, armor: 60, mr: 45, ms: 3.0, xp: 80, gold: 90, aggro: 14, behavior: 'melee', boss: true, big: true, poise: 300,
    phases: [{ hp: 0.66, summon: 3 }, { hp: 0.5, name: 'Withering', enrage: true }, { hp: 0.33, summon: 4 }],
    attacks: [
      { id: 'thornnova', kind: 'nova', tier: 'lethal', range: 7, radius: 6.5, windup: 1.8, recover: 0.2, cd: 16, mult: 3.0, minPhase: 2, combo: 'spores' },
      { id: 'spores', kind: 'ring', tier: 'lethal', range: 30, inner: 4.2, radius: 15, windup: 2.2, recover: 1.0, cd: 18, mult: 3.0, puddle: null },
      { id: 'roots', kind: 'line', tier: 'heavy', range: 14, length: 15, width: 2.0, fan: 3, fanArc: 50, windup: 1.15, recover: 0.8, cd: 9, mult: 1.8, root: 1.4 },
      { id: 'sporefall', kind: 'multi', tier: 'heavy', range: 20, count: 6, spread: 6, radius: 2.2, windup: 1.4, recover: 0.6, cd: 11, mult: 1.6, puddle: { r: 2.2, dur: 4, dps: 0.2 } },
      { id: 'smash', kind: 'cone', tier: 'heavy', range: 4.6, reach: 5.6, arc: 80, windup: 1.3, recover: 1.0, cd: 3.2, mult: 2.2, stun: 0.8, turn: 1.2 },
    ],
  },
};

const AFFIXES = {
  vengeful: { name: 'Vengeful', desc: '+30% damage below half HP' },
  volatile: { name: 'Volatile', desc: 'Explodes on death' },
  warded: { name: 'Warded', desc: 'Regenerating shield' },
  hasted: { name: 'Hasted', desc: 'Faster and attacks more often' },
  vampiric: { name: 'Vampiric', desc: 'Heals from damage dealt' },
};
export const AFFIX_IDS = Object.keys(AFFIXES);
export { AFFIXES };

const TELE_COLORS = { light: 0, heavy: 1, lethal: 2 };

export class EnemyUnit extends Unit {
  constructor(sim, type, lv, x, z, camp, affix = null) {
    const def = ENEMY_DEFS[type];
    super(sim, { tpl: type, team: 2, name: def.name, level: lv, x, z, r: def.r * (affix ? 1.15 : 1) });
    this.def = def; this.type = type; this.camp = camp; this.affix = affix; this.elite = !!affix;
    this.home = { x, z }; this.st = 'idle';
    this.threat = new Map(); this.target = null;
    this.act = null; this.cds = {}; this.thinkT = Math.random() * 0.3; this.wanderT = 2 + Math.random() * 5;
    this.isBig = !!def.big || !!def.boss || !!def.miniboss; this.isBoss = !!def.boss; this.isMini = !!def.miniboss;
    this.frontalDR = def.frontalDR || 0;
    this.poise = def.poise || 0; this.poiseMax = def.poise || 0;
    this.phase = 0; this.enraged = false;
    this.path = null; this.pathT = 0;
    this.leashR = this.isBoss ? 999 : this.isMini ? 34 : 26;
    if (def.stealthIdle) this.addBuff({ id: 'stealth', stealth: true, dur: 1e9, hidden: true });
    this.recalc(); this.hp = this.stats.hp;
    if (affix === 'warded') this.wardT = 0;
  }

  baseStats() {
    const d = this.def, L = this.level, s = emptyStats();
    const hpM = (1 + 0.3 * (L - 1)) * this.sim.partyHpMult() * (this.elite ? 2.4 : 1);
    s.hp = d.hp * hpM;
    s.ad = d.dmg * (1 + 0.28 * (L - 1)) * (this.elite ? 1.35 : 1);
    s.armor = d.armor + 3 * (L - 1); s.mr = d.mr + 2 * (L - 1);
    s.ms = d.ms * MOVE_SPEED_MULT * (this.affix === 'hasted' ? 1.25 : 1) * (this.enraged ? 1.25 : 1);
    s.apen = 0.35; // monsters partially ignore armor so tanks still respect hits
    s.hpRegen = s.hp * 0.01;
    if (this.affix === 'vengeful' && this.hp < s.hp * 0.5) s.dmgDealt += 0.3;
    if (this.enraged) s.dmgDealt += 0.2;
    return s;
  }

  addThreat(p, v) {
    if (this.st === 'return' || this.dead) return;
    this.threat.set(p.id, (this.threat.get(p.id) || 0) + v);
    if (this.st === 'idle') this.aggro(p);
  }
  onHurt(src) { if (this.st === 'idle' && src && src.isPlayer) this.aggro(src); if (this.stealthed) this.removeBuff('stealth'); }

  aggro(p, linked = false) {
    if (this.dead || this.st === 'return') return;
    if (!this.threat.has(p.id)) this.threat.set(p.id, 1);
    if (this.st === 'idle') {
      this.st = 'combat'; this.target = p; this.combatT = 5;
      this.sim.fx('alert', this.x, this.z, { id: this.id });
      if (this.def.stealthIdle) this.removeBuff('stealth');
      if (this.isBoss) this.sim.bossEngage(this);
      if (!linked) {
        // pack linking: whole camp + anything idle nearby joins in
        if (this.camp) for (const m of this.camp.units) if (m !== this && !m.dead) m.aggro(p, true);
        for (const e of this.sim.enemies) if (e !== this && !e.dead && e.st === 'idle' && dist(e.x, e.z, this.x, this.z) < 8.5) e.aggro(p, true);
      }
    }
  }

  validTarget(u) { return u && !u.dead && !u.downed && !u.untargetable && dist(u.x, u.z, this.home.x, this.home.z) < this.leashR + 14 && !this.sim.world.isSafe(u.x, u.z); }

  pickTarget() {
    let best = null, bv = -1;
    for (const [pid, v] of this.threat) {
      const u = this.sim.get(pid);
      if (!this.validTarget(u)) { this.threat.delete(pid); continue; }
      const near = dist(u.x, u.z, this.x, this.z);
      const val = v * (near < 3 ? 1.1 : 1);
      if (val > bv) { bv = val; best = u; }
    }
    // WoW-style threat stickiness: only swap when someone clearly out-threatens the current target
    if (this.target && this.validTarget(this.target) && best && best !== this.target) {
      const cur = this.threat.get(this.target.id) || 0;
      const inMelee = dist(best.x, best.z, this.x, this.z) < 3;
      if (bv < cur * (inMelee ? 1.1 : 1.3)) best = this.target;
    }
    return best;
  }

  startReturn() {
    this.st = 'return'; this.act && this.cancelAct(); this.threat.clear(); this.target = null; this.path = null;
    this.addBuff({ id: 'returning', dur: 1e9, invuln: true, hidden: true });
    if (this.isBoss) this.sim.bossReset(this);
  }

  cancelAct(partialCd = true) {
    if (!this.act) return;
    for (const tid of this.act.teles) this.sim.removeEnt(tid);
    if (partialCd) this.cds[this.act.a.id] = this.sim.time + this.act.a.cd * 0.5;
    this.act = null;
  }
  interrupt() {
    if (this.act && this.act.phase === 'wind' && !this.isBoss && !this.isMini) { this.cancelAct(); this.sim.fx('interrupt', this.x, this.z, {}); return true; }
    return false;
  }

  update(dt) {
    this.updateBase(dt);
    if (this.dead) return;
    // pack hunters hit harder next to their packmates (+10% each, max +30%)
    if (this.def.pack && this.st === 'combat') {
      this._packT = (this._packT || 0) - dt;
      if (this._packT <= 0) {
        this._packT = 0.5;
        let n = 0; for (const e of this.sim.enemies) if (e !== this && !e.dead && e.def.pack && dist(e.x, e.z, this.x, this.z) < 5) n++;
        if (n > 0) this.addBuff({ id: 'packfrenzy', name: 'Pack Frenzy', dur: 0.6, hidden: true, mods: { dmgDealt: Math.min(0.3, 0.1 * n) } });
      }
    }
    // affix upkeep
    if (this.affix === 'warded') { this.wardT -= dt; if (this.wardT <= 0) { this.wardT = 12; this.addBuff({ id: 'ward', name: 'Ward', dur: 12, shield: this.stats.hp * 0.25, shieldOnly: true }); } }
    // phases
    if (this.def.phases && this.phase < this.def.phases.length && this.hp / this.stats.hp <= this.def.phases[this.phase].hp) {
      const ph = this.def.phases[this.phase++];
      if (ph.enrage) { this.enraged = true; this.sim.fx('enrage', this.x, this.z, { id: this.id }); this.sim.toastNear(this.x, this.z, `${this.def.name.split(',')[0]} becomes ${ph.name}!`, 'warn'); }
      if (ph.summon) this.summon(ph.summon);
    }
    this.thinkT -= dt;
    if (this.st === 'idle') return this.updateIdle(dt);
    if (this.st === 'return') return this.updateReturn(dt);
    this.updateCombat(dt);
  }

  updateIdle(dt) {
    if (this.thinkT <= 0) {
      this.thinkT = 0.25;
      for (const p of this.sim.playerList) {
        if (p.dead || p.downed) continue;
        let R = this.def.aggro;
        const pb = this.sim.world.brushAt(p.x, p.z);
        if (pb && pb !== this.sim.world.brushAt(this.x, this.z)) R *= 0.4;
        const d = dist(p.x, p.z, this.x, this.z);
        if (d < R && this.sim.world.los(this.x, this.z, p.x, p.z)) { this.aggro(p); return; }
      }
    }
    // wander a little around home
    this.wanderT -= dt;
    if (this.wanderT <= 0) {
      this.wanderT = 4 + Math.random() * 6;
      const a = Math.random() * Math.PI * 2, d = Math.random() * 2.2;
      this.wanderTo = { x: this.home.x + Math.cos(a) * d, z: this.home.z + Math.sin(a) * d };
    }
    if (this.wanderTo && this.canMove) {
      if (this.moveToward(this.wanderTo.x, this.wanderTo.z, this.stats.ms * 0.35, dt) < 0.3) this.wanderTo = null;
    }
  }

  updateReturn(dt) {
    this.hp = Math.min(this.stats.hp, this.hp + this.stats.hp * 0.25 * dt);
    const d = dist(this.x, this.z, this.home.x, this.home.z);
    if (d < 0.8) {
      this.st = 'idle'; this.removeBuff('returning'); this.hp = this.stats.hp; this.cds = {}; this.phase = 0; this.enraged = false; this.poise = this.poiseMax;
      if (this.def.stealthIdle) this.addBuff({ id: 'stealth', stealth: true, dur: 1e9, hidden: true });
      return;
    }
    this.pathTo(this.home.x, this.home.z, this.stats.ms * 1.6, dt);
  }

  updateCombat(dt) {
    this.combatT = 5;
    if (this.thinkT <= 0) {
      this.thinkT = 0.4;
      const t = this.pickTarget();
      if (!t) return this.startReturn();
      this.target = t;
      if (dist(this.x, this.z, this.home.x, this.home.z) > this.leashR) return this.startReturn();
    }
    const t = this.target;
    if (!this.validTarget(t)) { this.thinkT = 0; if (!this.act) return; }
    if (this.act) return this.updateAct(dt);
    if (!this.canAct || !t) return;
    const d = dist(this.x, this.z, t.x, t.z) - t.r;
    // choose attack
    const now = this.sim.time;
    for (const a of this.def.attacks) {
      if ((this.cds[a.id] || 0) > now) continue;
      if (a.minPhase && this.phase < a.minPhase) continue;
      if (d > a.range || d < (a.minRange || 0)) continue;
      if (a.kind === 'heal') { if (!this.healTarget(a)) continue; }
      if (a.kind === 'vanish' && this.hp / this.stats.hp > (a.minHp || 1)) continue;
      if (a.fromStealth && !this.stealthed && a.kind === 'leap' && this.def.stealthIdle && Math.random() < 0.5) continue;
      if ((a.kind === 'proj' || a.kind === 'circle' || a.kind === 'leap' || a.kind === 'charge') && !this.sim.world.los(this.x, this.z, t.x, t.z)) continue;
      return this.beginAct(a, t);
    }
    // movement
    const beh = this.def.behavior;
    if (beh === 'kite') {
      const pref = this.def.pref;
      if (d < pref - 2) this.kiteAway(t, dt);
      else if (d > pref + 1 || !this.sim.world.los(this.x, this.z, t.x, t.z)) this.pathTo(t.x, t.z, this.stats.ms, dt);
      else this.f = turnToward(this.f, faceAngle(t.x - this.x, t.z - this.z), 6 * dt);
    } else {
      const melee = this.def.attacks.find((a) => a.kind === 'melee' || a.kind === 'cone');
      const stop = melee ? melee.range * 0.8 : 1.2;
      if (d > stop) this.pathTo(t.x, t.z, this.stats.ms, dt);
      else this.f = turnToward(this.f, faceAngle(t.x - this.x, t.z - this.z), 8 * dt);
    }
  }

  healTarget(a) {
    let best = null, bh = 0.7;
    for (const e of this.sim.enemies) if (!e.dead && e.st === 'combat' && dist(e.x, e.z, this.x, this.z) < a.range) { const h = e.hp / e.stats.hp; if (h < bh) { bh = h; best = e; } }
    return best;
  }

  windMult() { return (this.enraged ? 0.85 : 1); }

  beginAct(a, t) {
    const sim = this.sim;
    const act = { a, t: 0, wind: a.windup * this.windMult(), phase: 'wind', teles: [], tx: t.x, tz: t.z, target: t };
    this.act = act;
    this.f = faceAngle(t.x - this.x, t.z - this.z);
    const dx = Math.sin(this.f), dz = Math.cos(this.f);
    const lvl = a.tier;
    const T = (o) => { const id = sim.spawnTele({ ...o, dur: act.wind, lv: TELE_COLORS[lvl], owner: this.id }); act.teles.push(id); return id; };
    switch (a.kind) {
      case 'melee': case 'cone': T({ sh: 'cone', x: this.x, z: this.z, f: this.f, r: a.reach + this.r * 0.5, arc: a.arc }); break;
      case 'nova': T({ sh: 'circle', x: this.x, z: this.z, r: a.radius }); break;
      case 'ring': T({ sh: 'ring', x: this.x, z: this.z, r: a.radius, r2: a.inner }); break;
      case 'circle': T({ sh: 'circle', x: t.x, z: t.z, r: a.radius }); break;
      case 'leap': { const p = this.leapPoint(t, a); act.tx = p.x; act.tz = p.z; T({ sh: 'circle', x: p.x, z: p.z, r: a.radius }); break; }
      case 'multi': {
        act.pts = [];
        const n = a.count; const tgts = sim.playerList.filter((p) => this.validTarget(p) && dist(p.x, p.z, this.x, this.z) < a.range + 6);
        for (let i = 0; i < n; i++) {
          const base = tgts.length ? tgts[i % tgts.length] : t;
          const ang = Math.random() * Math.PI * 2, d = i < tgts.length ? 0 : Math.random() * a.spread;
          const p = { x: base.x + Math.cos(ang) * d, z: base.z + Math.sin(ang) * d };
          act.pts.push(p); T({ sh: 'circle', x: p.x, z: p.z, r: a.radius });
        }
        break;
      }
      case 'line': {
        act.dirs = [];
        const fan = a.fan || 1;
        for (let i = 0; i < fan; i++) {
          const off = fan > 1 ? ((i / (fan - 1)) - 0.5) * (a.fanArc * Math.PI / 180) : 0;
          const f = this.f + off; act.dirs.push(f);
          T({ sh: 'line', x: this.x, z: this.z, f, l: a.length, w: a.width });
        }
        break;
      }
      case 'charge': T({ sh: 'line', x: this.x, z: this.z, f: this.f, l: a.length, w: a.width }); break;
      case 'proj': if (a.tele) T({ sh: 'line', x: this.x, z: this.z, f: this.f, l: Math.min(a.range, dist(this.x, this.z, t.x, t.z) + 2), w: a.projR * 2 }); break;
      default: break;
    }
    sim.fx('tell', this.x, this.z, { id: this.id, lv: TELE_COLORS[lvl], d: act.wind, k: a.kind });
    sim.fx('anim', this.x, this.z, { id: this.id, a: 'wind', d: act.wind, k: a.kind });
    if (a.kind === 'heal') act.healT = this.healTarget(a);
    if (this.stealthed && a.kind !== 'vanish') this.removeBuff('stealth');
  }

  leapPoint(t, a) {
    const d = Math.min(a.range, dist(this.x, this.z, t.x, t.z));
    const ang = Math.atan2(t.x - this.x, t.z - this.z);
    return this.sim.world.nearestWalkable(this.x + Math.sin(ang) * d, this.z + Math.cos(ang) * d);
  }

  updateAct(dt) {
    const act = this.act, a = act.a, sim = this.sim;
    act.t += dt;
    if (act.phase === 'wind') {
      const t = act.target;
      const p = act.t / act.wind;
      const turn = a.turn || (a.tier === 'light' ? 5 : 2.2);
      if (t && !t.dead) {
        const want = faceAngle(t.x - this.x, t.z - this.z);
        if (a.kind === 'melee' || a.kind === 'cone' || (a.kind === 'line' && (a.fan || 1) === 1 && p < 0.6) || (a.kind === 'charge' && p < 0.7) || (a.kind === 'proj' && p < 0.8)) {
          this.f = turnToward(this.f, want, turn * dt);
          for (const id of act.teles) { const te = sim.get(id); if (te) { te.f = this.f; te.x = this.x; te.z = this.z; } }
        }
        if (a.kind === 'circle' && p < 0.55) { act.tx = t.x; act.tz = t.z; const te = sim.get(act.teles[0]); if (te) { te.x = t.x; te.z = t.z; } }
        if (a.kind === 'leap' && p < 0.45) { const lp = this.leapPoint(t, a); act.tx = lp.x; act.tz = lp.z; const te = sim.get(act.teles[0]); if (te) { te.x = lp.x; te.z = lp.z; } this.f = want; }
      }
      if (act.t >= act.wind) { act.phase = 'strike'; this.strike(act); }
      return;
    }
    if (act.phase === 'active') return; // waiting on a dash
    if (act.phase === 'recover') {
      if (act.t >= act.recoverEnd) {
        this.cds[a.id] = sim.time + a.cd * (this.affix === 'hasted' ? 0.8 : 1) * (this.enraged ? 0.8 : 1);
        this.act = null;
        if (a.combo) { const nx = this.def.attacks.find((q) => q.id === a.combo); if (nx && this.target) { this.cds[nx.id] = 0; this.beginAct(nx, this.target); } }
      }
    }
  }

  recover(act) { act.phase = 'recover'; act.recoverEnd = act.t + act.a.recover; }

  hitPlayer(p, a, mult = 1) {
    const sim = this.sim;
    const d = sim.damage(this, p, this.stats.ad * a.mult * mult, a.dtype || 'phys', { tele: a.tier });
    if (d <= 0) return;
    if (this.affix === 'vampiric') sim.heal(this, this, d * 0.3, { quiet: true });
    if (a.tier !== 'light' && this.camp) this.camp.hitBy.add(p.id);
    if (a.tier !== 'light') p.onHeavyHit?.();
    if (a.stun) sim.cc(p, { type: 'stun', dur: a.stun, src: this });
    if (a.root) sim.cc(p, { type: 'root', dur: a.root, src: this });
    if (a.slow) sim.cc(p, { type: 'slow', amount: a.slow[0], dur: a.slow[1], src: this });
    if (a.knock) sim.knockback(p, this.x, this.z, a.knock, 0.3, this);
    if (a.bleed) p.addBuff({ id: 'bleed', name: 'Bleeding', icon: '🩸', color: '#ff4040', dur: 3, tickRate: 0.5, src: this, perSource: true, tick: (s, u) => s.damage(this, u, this.stats.ad * 0.12, 'true', { dot: true }) });
  }

  strike(act) {
    const a = act.a, sim = this.sim;
    const shapeTele = (id) => { const te = sim.get(id); return te ? { ...te } : null; };
    const resolveShape = (sh) => sim.resolveTele(sh, (p, m) => this.hitPlayer(p, a, m || 1));
    switch (a.kind) {
      case 'melee': case 'cone': case 'nova': case 'ring': case 'circle': {
        for (const id of act.teles) { const sh = shapeTele(id); if (sh) resolveShape(sh); sim.removeEnt(id); }
        const fxn = a.kind === 'ring' ? 'ringblast' : a.kind === 'nova' ? 'slam' : a.kind === 'circle' ? 'burst' : 'swipe';
        sim.fx(fxn, a.kind === 'circle' ? act.tx : this.x, a.kind === 'circle' ? act.tz : this.z, { c: a.tier === 'lethal' ? 0xb24bff : 0xff5a3a, r: a.radius || a.reach, f: this.f, arc: a.arc, inner: a.inner });
        if (a.puddle) this.spawnPuddle(a.kind === 'circle' ? act.tx : this.x, a.kind === 'circle' ? act.tz : this.z, a.puddle);
        if (a.knock && a.kind === 'nova') { /* handled per player */ }
        this.recover(act); break;
      }
      case 'multi': {
        act.teles.forEach((id, i) => { const sh = shapeTele(id); if (sh) resolveShape(sh); sim.removeEnt(id); const p = act.pts[i]; sim.fx('burst', p.x, p.z, { c: 0xff7a3a, r: a.radius }); if (a.puddle) this.spawnPuddle(p.x, p.z, a.puddle); });
        this.recover(act); break;
      }
      case 'line': {
        for (const id of act.teles) { const sh = shapeTele(id); if (sh) { resolveShape(sh); sim.fx('lineblast', sh.x, sh.z, { f: sh.f, l: sh.l, w: sh.w, c: 0x9a6a2a }); } sim.removeEnt(id); }
        this.recover(act); break;
      }
      case 'charge': {
        for (const id of act.teles) sim.removeEnt(id);
        act.phase = 'active';
        const tx = this.x + Math.sin(this.f) * a.length, tz = this.z + Math.cos(this.f) * a.length;
        const hit = new Set();
        sim.fx('anim', this.x, this.z, { id: this.id, a: 'charge', d: a.length / a.speed });
        sim.dash(this, tx, tz, { speed: a.speed, dur: a.length / a.speed,
          onTick: (s, u) => { for (const p of s.playerList) { if (hit.has(p.id) || p.dead || p.downed) continue; if (dist(p.x, p.z, u.x, u.z) < u.r + p.r + 0.25) { hit.add(p.id); this.hitPlayer(p, a); } } },
          onEnd: (s, u, fm) => {
            if (fm.wall && a.wallStun) { sim.cc(this, { type: 'stun', dur: a.wallStun, src: this, self: true }); sim.fx('impact', u.x, u.z, { c: 0xffffff }); sim.toastNear(u.x, u.z, `${this.def.name.split(',')[0]} is dazed!`, 'info'); }
            act.chainLeft = (act.chainLeft ?? (a.chain || 0));
            if (act.chainLeft > 0 && !fm.wall && this.target && !this.target.dead) {
              act.chainLeft--; const left = act.chainLeft; this.act = null; this.beginAct(a, this.target); this.act.chainLeft = left; return;
            }
            this.recover(act);
          } });
        break;
      }
      case 'leap': {
        act.phase = 'active';
        const tid = act.teles[0];
        sim.dash(this, act.tx, act.tz, { dur: 0.32, h: 1.6, onEnd: (s) => { const sh = shapeTele(tid); if (sh) resolveShape(sh); s.removeEnt(tid); s.fx('slam', this.x, this.z, { c: 0xff5a3a, r: a.radius }); this.recover(act); } });
        break;
      }
      case 'proj': {
        for (const id of act.teles) sim.removeEnt(id);
        const t = act.target;
        if (t) {
          const lead = 0.35;
          const vx = t.vx || 0, vz = t.vz || 0;
          const ax = t.x + vx * lead * dist(this.x, this.z, t.x, t.z) / a.speed, az = t.z + vz * lead * dist(this.x, this.z, t.x, t.z) / a.speed;
          const ang = Math.atan2(ax - this.x, az - this.z);
          const n = a.count || 1;
          for (let i = 0; i < n; i++) {
            const off = n > 1 ? ((i / (n - 1)) - 0.5) * ((a.spread || 30) * Math.PI / 180) : 0;
            const dx = Math.sin(ang + off), dz = Math.cos(ang + off);
            sim.spawnProj({ owner: this, team: 2, x: this.x + dx * this.r, z: this.z + dz * this.r, dx, dz, speed: a.speed, range: a.range + 3, r: a.projR, model: a.model || 'orb', c: a.c || 0xff6a3a, s: a.projR, wallStop: true,
              onHit: (s, pr, u) => { this.hitPlayer(u, a); s.fx('impact', u.x, u.z, { c: a.c || 0xff6a3a }); return true; } });
          }
        }
        this.recover(act); break;
      }
      case 'heal': {
        const tg = act.healT;
        if (tg && !tg.dead) { const amt = tg.stats.hp * a.amount * (tg.getBuff('wounds') ? 0.6 : 1); sim.heal(this, tg, amt); sim.fx('heal', tg.x, tg.z, { c: 0x7dff7a }); }
        this.recover(act); break;
      }
      case 'howl': {
        sim.fx('howl', this.x, this.z, { c: 0xffd35a });
        for (const e of sim.enemies) if (!e.dead && dist(e.x, e.z, this.x, this.z) < 9) e.addBuff({ id: 'howl', name: 'Frenzied', dur: 6, mods: { msPct: 0.2, dmgDealt: 0.2 } });
        this.recover(act); break;
      }
      case 'vanish': {
        this.addBuff({ id: 'stealth', stealth: true, dur: 3.5, hidden: true });
        const t = act.target;
        if (t) { const back = t.f + Math.PI; const p = sim.world.nearestWalkable(t.x + Math.sin(back) * 4.5, t.z + Math.cos(back) * 4.5); this.flank = p; }
        this.cds.ambush = 0;
        sim.fx('vanish', this.x, this.z, {});
        this.recover(act); break;
      }
      case 'summon': this.summon(a.count || 2); this.recover(act); break;
      default: this.recover(act);
    }
  }

  summon(n) {
    const sim = this.sim;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2, p = sim.world.nearestWalkable(this.x + Math.cos(ang) * 4, this.z + Math.sin(ang) * 4);
      const e = sim.spawnEnemy('sapling', Math.max(1, this.level - 1), p.x, p.z, null);
      e.summoned = true; e.leashR = 60;
      if (this.target) e.aggro(this.target, true);
      sim.fx('summon', p.x, p.z, { c: 0x9a5aff });
    }
  }

  spawnPuddle(x, z, pd) {
    const sim = this.sim, me = this;
    const dps = this.stats.ad * pd.dps;
    sim.spawnArea({ owner: this, team: 2, model: 'puddle', c: 0x8bff4a, x, z, r: pd.r, dur: pd.dur, tickRate: 0.5,
      tick: (s, a) => { for (const p of s.playerList) if (!p.dead && !p.downed && dist(p.x, p.z, a.x, a.z) < a.r + p.r * 0.5) s.damage(me, p, dps * 0.5, 'magic', { dot: true }); } });
  }

  kiteAway(t, dt) {
    const ang = Math.atan2(this.x - t.x, this.z - t.z);
    for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
      const a = ang + off;
      const nx = this.x + Math.sin(a) * 1.2, nz = this.z + Math.cos(a) * 1.2;
      if (this.sim.world.free(nx, nz, this.r) && dist(nx, nz, this.home.x, this.home.z) < this.leashR - 2) {
        this.moveToward(nx, nz, this.stats.ms * 0.9, dt); this.f = faceAngle(t.x - this.x, t.z - this.z); return;
      }
    }
    this.f = faceAngle(t.x - this.x, t.z - this.z);
  }

  moveToward(tx, tz, speed, dt) {
    if (!this.canMove) return dist(this.x, this.z, tx, tz);
    const d = dist(this.x, this.z, tx, tz);
    if (d < 0.05) return 0;
    const step = Math.min(d, speed * dt);
    const nx = this.x + (tx - this.x) / d * step, nz = this.z + (tz - this.z) / d * step;
    const w = this.sim.world, r = Math.min(this.r, 0.7);
    if (w.free(nx, nz, r)) { this.x = nx; this.z = nz; }
    else if (w.free(nx, this.z, r)) this.x = nx;
    else if (w.free(this.x, nz, r)) this.z = nz;
    this.f = turnToward(this.f, faceAngle(tx - this.x, tz - this.z), 10 * dt);
    return d - step;
  }

  pathTo(tx, tz, speed, dt) {
    if (this.flank) { if (this.moveToward(this.flank.x, this.flank.z, speed * 1.2, dt) < 0.5 || !this.stealthed) this.flank = null; return; }
    const w = this.sim.world;
    if (w.clear(this.x, this.z, tx, tz, Math.min(this.r, 0.6))) { this.path = null; this.moveToward(tx, tz, speed, dt); return; }
    this.pathT -= dt;
    if (!this.path || this.pathT <= 0) { this.path = w.findPath(this.x, this.z, tx, tz, 5000); this.pathT = 0.6; }
    if (!this.path || !this.path.length) return;
    const [px, pz] = this.path[0];
    if (this.moveToward(px, pz, speed, dt) < 0.3) this.path.shift();
  }

  onDeath(killer) {
    const sim = this.sim, me = this;
    if (this.act) this.cancelAct(false);
    const burst = this.def.deathBurst || (this.affix === 'volatile' ? { r: 2.8, delay: 1.0, mult: 2.2 } : null);
    if (burst) {
      const x = this.x, z = this.z, ad = this.stats.ad;
      const tid = sim.spawnTele({ sh: 'circle', x, z, r: burst.r, dur: burst.delay, lv: 1, owner: 0 });
      sim.after(burst.delay, () => {
        sim.removeEnt(tid); sim.fx('burst', x, z, { c: 0x9bff5a, r: burst.r });
        sim.resolveTele({ sh: 'circle', x, z, r: burst.r }, (p) => sim.damage(me, p, ad * burst.mult, 'magic', { tele: 'heavy' }));
      });
    }
  }

  netFlags() {
    let f = this.flags();
    if (this.elite) f |= FL.ELITE;
    if (this.isBoss) f |= FL.BOSS;
    if (this.isMini) f |= FL.MINIBOSS;
    if (this.st === 'return') f |= FL.RETURN;
    if (this.enraged) f |= FL.ENRAGED;
    return f;
  }
}
