// XP, leveling, kills, loot, death penalty. Deliberately slow, skill-rewarding curve.
import { LEVEL_CAP, PARTY_XP_PER_MEMBER } from '../config.js';
import { dist } from '../util.js';
import { rollDrops } from './items.js';

export const xpReq = (L) => (L >= LEVEL_CAP ? Infinity : Math.round(300 * Math.pow(1.2, L - 1)));
export const killXp = (lv, mult) => Math.round((10 + 5 * lv) * mult);
export function xpScale(playerLv, enemyLv) {
  const d = enemyLv - playerLv;
  if (d <= -4) return 0.1;
  if (d < 0) return 1 + d * 0.15;
  return 1 + Math.min(0.5, 0.1 * d);
}
export const DEATH_XP_LOSS = 0.35; // of current level requirement
export const DEATH_GOLD_LOSS = 0.1;

export function newCharacter(name, champ) {
  return {
    id: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e5).toString(36),
    name, champ, level: 1, xp: 0, sp: 1, gold: 120,
    ranks: { Q: 0, W: 0, E: 0, R: 0 },
    bag: new Array(20).fill(null), equip: new Array(7).fill(null), // 0-5 items, 6 boots
    flask: { max: 3, pot: 0 }, respawn: 'haven', remnant: null,
    momentum: 0, frag: 0, deaths: 0, kills: 0, played: 0, created: Date.now(),
  };
}

export function grantXp(sim, p, amt, reason) {
  const c = p.char;
  if (c.level >= LEVEL_CAP || amt <= 0) return;
  amt = Math.round(amt);
  c.xp += amt;
  sim.ev.push({ e: 'xp', to: p.pid, a: amt, r: reason || '', x: p.x, z: p.z, id: p.id });
  while (c.level < LEVEL_CAP && c.xp >= xpReq(c.level)) {
    c.xp -= xpReq(c.level);
    const before = p.stats.hp;
    c.level++; p.level = c.level;
    if (c.level <= 18) c.sp++;
    p.recalc();
    p.hp = Math.min(p.stats.hp, p.hp + (p.stats.hp - before));
    sim.fx('levelup', p.x, p.z, { id: p.id });
    sim.ev.push({ e: 'levelup', to: p.pid, lv: c.level });
    sim.toastAll(`${c.name} reached level ${c.level}`, 'info', p.pid);
  }
  if (c.level >= LEVEL_CAP) c.xp = 0;
  p.dirtyChar = true;
}

export function onEnemyKilled(sim, e, killer) {
  const camp = e.camp;
  const participants = sim.playerList.filter((p) => !p.dead && (e.threat.has(p.id) || dist(p.x, p.z, e.x, e.z) < 30));
  const n = sim.players.size;
  const mult = e.def.xp * (e.elite ? 3 : 1) * (e.summoned ? 0.3 : 1);
  for (const p of participants) {
    const scale = xpScale(p.level, e.level);
    const xp = killXp(e.level, mult) * scale * (1 + PARTY_XP_PER_MEMBER * (n - 1)) * (1 + 0.05 * (p.char.momentum || 0));
    grantXp(sim, p, xp);
    if (camp) camp.xpPool += killXp(e.level, mult) * scale;
    // gold (per player)
    const g = Math.round((3 + 1.2 * e.level) * (e.def.gold || 1) * (e.elite ? 3 : 1) * (0.8 + Math.random() * 0.4));
    p.char.gold += g; p.dirtyChar = true;
    sim.ev.push({ e: 'gold', to: p.pid, a: g, x: e.x, z: e.z });
    // loot (instanced per player)
    if (!e.summoned) {
      const src = e.isBoss ? 'boss' : e.isMini ? 'miniboss' : e.elite ? 'elite' : 'normal';
      const items = rollDrops(src, e.level, p.champ.prefer);
      items.forEach((it, i) => {
        const a = (i / Math.max(1, items.length)) * Math.PI * 2 + Math.random();
        const pt = sim.world.nearestWalkable(e.x + Math.cos(a) * (0.8 + i * 0.4), e.z + Math.sin(a) * (0.8 + i * 0.4));
        sim.spawnDrop(p.pid, it, pt.x, pt.z);
      });
    }
    p.char.kills++;
  }
  if (killer && killer.isPlayer) killer.champ.onKill?.(sim, killer, e, e._lastHitOpts);
  if (killer && killer.isPlayer) killer.itemsOnKill?.(e);
  // camp cleared?
  if (camp && camp.units.every((u) => u.dead)) {
    camp.cleared = true; camp.clearedAt = sim.time;
    for (const p of participants) {
      if (!camp.hitBy.has(p.id) && camp.xpPool > 0 && !camp.straggler) {
        grantXp(sim, p, camp.xpPool * 0.25 / Math.max(1, participants.length), 'Flawless');
        sim.toastTo(p.pid, 'Flawless clear! +25% XP', 'good');
      }
      if (!camp.straggler) p.char.momentum = Math.min(6, (p.char.momentum || 0) + 1);
    }
  }
}

export function applyDeathPenalty(sim, p) {
  const c = p.char;
  const req = xpReq(c.level);
  const lost = Math.min(c.xp, Math.round(req * DEATH_XP_LOSS));
  c.xp -= lost;
  const goldLost = Math.round(c.gold * DEATH_GOLD_LOSS);
  c.gold -= goldLost;
  const momentumLost = c.momentum || 0;
  c.momentum = 0;
  let fragLost = 0;
  if (c.frag) { fragLost = Math.ceil(c.frag / 2); c.frag -= fragLost; }
  c.deaths++;
  const prevRemnantLost = c.remnant ? c.remnant.xp : 0;
  c.remnant = lost > 0 ? { x: p.x, z: p.z, xp: lost, world: sim.worldId } : null;
  p.dirtyChar = true;
  return { lost, goldLost, momentumLost, fragLost, prevRemnantLost };
}
