// Champion kits. Original champions whose mechanics are inspired by classic MOBA kits.
// Each ability: { id, key, name, glyph, colors, type, range, cd[], cost[], castTime, desc(r, s), cast(sim, p, aim, r) }
// type: 'point' | 'skillshot' | 'unit' | 'self' | 'toggle' | 'charge' | 'passive'
import { clamp, dist } from '../util.js';

const R5 = (a) => a; // readability marker for 5-rank arrays
const rk = (arr, r) => arr[Math.max(1, r) - 1];

// ---- text helpers -----------------------------------------------------------
function scal(base, r, s, ratios = {}) {
  let v = rk(base, r);
  const parts = [];
  if (ratios.ad) { v += ratios.ad * s.ad; parts.push(`<span class="ad">${Math.round(ratios.ad * 100)}% AD</span>`); }
  if (ratios.ap) { v += ratios.ap * s.ap; parts.push(`<span class="ap">${Math.round(ratios.ap * 100)}% AP</span>`); }
  if (ratios.hp) { v += ratios.hp * s.hp; parts.push(`<span class="hpc">${Math.round(ratios.hp * 100)}% max HP</span>`); }
  return { v, t: `<b class="num">${Math.round(v)}</b>${parts.length ? ` <span class="sc">(${rk(base, r)} + ${parts.join(' + ')})</span>` : ''}` };
}
const val = (base, r, s, ratios) => scal(base, r, s, ratios).v;
const txt = (base, r, s, ratios) => scal(base, r, s, ratios).t;
const list = (arr) => `<span class="sc">[${arr.join(' / ')}]</span>`;

// ---- shared ability helpers -----------------------------------------------------
function abilityHit(sim, p, t, amt, type, extra = {}) {
  const d = sim.damage(p, t, amt, type, { ability: true, ...extra });
  if (d > 0) p.onAbilityHit?.(t);
  return d;
}
function segIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const r1x = bx - ax, r1z = bz - az, r2x = dx - cx, r2z = dz - cz;
  const den = r1x * r2z - r1z * r2x;
  if (Math.abs(den) < 1e-6) return false;
  const t = ((cx - ax) * r2z - (cz - az) * r2x) / den;
  const u = ((cx - ax) * r1z - (cz - az) * r1x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}
function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az; const L = vx * vx + vz * vz || 1;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / L, 0, 1);
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}
// % max HP damage is capped vs monsters so it doesn't trivialize bosses.
const pctCap = (t, pct, cap) => Math.min(t.stats.hp * pct, cap);

// =================================================================================
// KAELEN, the Arc Warden — stance swapper (hammer melee / cannon ranged)
// =================================================================================
const kaelen = {
  id: 'kaelen', name: 'Kaelen', title: 'the Arc Warden', role: 'Fighter', rangeType: 'Melee / Ranged', difficulty: 3,
  color: '#4aa8ff', accent: '#ffd36b',
  lore: 'A storm-forged warden whose arc hammer folds into a lightning cannon. Crush packs up close, then shift to range before the counterattack lands.',
  base: { hp: 620, mp: 360, ad: 62, ap: 0, armor: 30, mr: 32, as: 0.66, ms: 5.0, range: 1.9, hpRegen: 2.4, mpRegen: 1.6 },
  growth: { hp: 105, mp: 48, ad: 3.6, armor: 4.4, mr: 2.0, as: 0.025, hpRegen: 0.25, mpRegen: 0.12 },
  forms: ['hammer', 'cannon'], rAuto: true, windup: 0.28, threat: 1.4,
  aa: { hammer: null, cannon: { model: 'orb', c: 0x7fd4ff, speed: 22 } },
  prefer: ['cleaver', 'edge', 'runeblade', 'plate', 'fang', 'phoenix'],
  passive: { name: 'Capacitor', glyph: 'ϟ', desc: () => 'Transforming grants <b>30%</b> Move Speed for 1.5s. <b>Hammer Stance</b> grants +12 Armor and Magic Resist (+1 per level) and blocks 15% of frontal damage. <b>Cannon Stance</b> fights at range but is <b>Exposed</b> when enemies close in.' },
  isMelee: (p) => p.form === 'hammer',
  statMod(p, s) { if (p.form === 'hammer') { s.armor += 12 + p.level; s.mr += 12 + p.level; s.range = 1.9; } else s.range = 6.2; },
  onAttack(sim, p, t, info) {
    if (p.form === 'hammer' && p.ranks.W > 0) p.mp = Math.min(p.stats.mp, p.mp + rk([6, 8, 10, 12, 14], p.ranks.W));
    const oc = p.getBuff('overcharge');
    if (oc) { info.dmg *= rk([0.7, 0.78, 0.86, 0.94, 1.02], p.ranks.W); oc.stacks--; if (oc.stacks <= 0) p.removeBuff('overcharge'); }
  },
  abilities: {
    Q: {
      hammer: {
        id: 'k_q_h', key: 'Q', name: 'Skybreaker', glyph: '⤓', colors: ['#1d3f7a', '#8fd0ff'], type: 'point', range: () => 6.5, radius: 2.2,
        cd: R5([10, 9, 8, 7, 6]), cost: [40, 45, 50, 55, 60], castTime: 0,
        desc: (r, s) => `Leap to a location, slamming down to deal ${txt([60, 100, 140, 180, 220], r, s, { ad: 0.9 })} physical damage to nearby enemies and slow them by 35% for 2s.`,
        cast(sim, p, aim, r) {
          const tp = sim.world.nearestWalkable(aim.x, aim.z);
          sim.dash(p, tp.x, tp.z, { dur: 0.45, h: 2.2, ghost: false, onEnd: (sim, u) => {
            sim.fx('slam', u.x, u.z, { c: 0x6fc8ff, r: 2.2 });
            for (const t of sim.inCircle(u.x, u.z, 2.2, p.team)) {
              abilityHit(sim, p, t, val([60, 100, 140, 180, 220], r, p.stats, { ad: 0.9 }), 'phys');
              sim.cc(t, { type: 'slow', amount: 0.35, dur: 2, src: p });
            }
          } });
          return true;
        },
      },
      cannon: {
        id: 'k_q_c', key: 'Q', name: 'Arc Orb', glyph: '◉', colors: ['#14325e', '#6fe2ff'], type: 'skillshot', range: () => 10, width: 1.0,
        cd: R5([8, 7.2, 6.4, 5.6, 4.8]), cost: [55, 60, 65, 70, 75], castTime: 0.15,
        desc: (r, s) => `Fire an orb of lightning that explodes on the first enemy hit, dealing ${txt([55, 100, 145, 190, 235], r, s, { ad: 1.1 })} physical damage in an area. Orbs passing through an <b>Acceleration Gate</b> accelerate, travel farther and deal <b>40%</b> more damage in a larger area.`,
        cast(sim, p, aim, r) {
          let boosted = false;
          const explode = (sim, pr) => {
            const R = boosted ? 3.0 : 2.0;
            sim.fx('explode', pr.x, pr.z, { c: boosted ? 0xbaf3ff : 0x6fd8ff, r: R });
            for (const t of sim.inCircle(pr.x, pr.z, R, p.team))
              abilityHit(sim, p, t, val([55, 100, 145, 190, 235], r, p.stats, { ad: 1.1 }) * (boosted ? 1.4 : 1), 'phys');
          };
          sim.spawnProj({
            owner: p, x: p.x + aim.dx * 0.6, z: p.z + aim.dz * 0.6, dx: aim.dx, dz: aim.dz, speed: 20, range: 10, r: 0.5,
            model: 'orb', c: 0x6fd8ff, s: 0.45, wallStop: true,
            onTick: (sim, pr, px, pz) => {
              if (boosted) return;
              for (const a of sim.areas) if (a.model === 'gate' && a.owner === p.id && segIntersect(px, pz, pr.x, pr.z, a.x1, a.z1, a.x2, a.z2)) {
                boosted = true; pr.speed *= 1.5; pr.range += 4; pr.s = 0.8; pr.c = 0xd8fbff; sim.fx('gatepass', pr.x, pr.z, {});
              }
            },
            onHit: (sim, pr) => { explode(sim, pr); return true; },
            onEnd: (sim, pr) => explode(sim, pr),
          });
          return true;
        },
      },
    },
    W: {
      hammer: {
        id: 'k_w_h', key: 'W', name: 'Static Field', glyph: '❖', colors: ['#21306b', '#9fb8ff'], type: 'self', radius: 3.2,
        cd: R5([10, 9.5, 9, 8.5, 8]), cost: [40, 40, 40, 40, 40], castTime: 0,
        desc: (r, s) => `<i>Passive:</i> Hammer attacks restore ${list([6, 8, 10, 12, 14])} mana.<br><i>Active:</i> Charge a lightning field around you for 4s, dealing ${txt([100, 150, 200, 250, 300], r, s, { ad: 0.6 })} magic damage over the duration to nearby enemies.`,
        cast(sim, p, aim, r) {
          const total = val([100, 150, 200, 250, 300], r, p.stats, { ad: 0.6 });
          sim.spawnArea({ owner: p, model: 'field', c: 0x8fb4ff, r: 3.2, dur: 4, follow: p.id, tickRate: 0.5,
            tick: (sim, a) => { for (const t of sim.inCircle(a.x, a.z, 3.2, p.team)) abilityHit(sim, p, t, total / 8, 'magic', { dot: true }); } });
          return true;
        },
      },
      cannon: {
        id: 'k_w_c', key: 'W', name: 'Overcharge', glyph: '⇶', colors: ['#3d2b0d', '#ffe07a'], type: 'self',
        cd: R5([13, 12, 11, 10, 9]), cost: [40, 40, 40, 40, 40], castTime: 0,
        desc: (r) => `Your next 3 attacks within 4s gain <b>150%</b> attack speed but deal ${list([70, 78, 86, 94, 102].map((v) => v + '%'))} damage.`,
        cast(sim, p) { p.addBuff({ id: 'overcharge', name: 'Overcharge', icon: '⇶', color: '#ffe07a', dur: 4, stacks: 3, mods: { asPct: 1.5 } }); p.attackT = 0; sim.fx('buff', p.x, p.z, { c: 0xffe07a }); return true; },
      },
    },
    E: {
      hammer: {
        id: 'k_e_h', key: 'E', name: 'Discharge Blow', glyph: '✊', colors: ['#2a1d5c', '#b9a6ff'], type: 'unit', range: () => 2.6,
        cd: R5([14, 13, 12, 11, 10]), cost: [50, 50, 50, 50, 50], castTime: 0.1,
        desc: (r, s) => `Strike an enemy for ${list([8, 10, 12, 14, 16].map((v) => v + '%'))} of its max HP + ${txt([0, 0, 0, 0, 0], r, s, { ad: 1.0 })} magic damage and knock it back. <b>Interrupts</b> monster attacks. (Max 350 % damage vs monsters.)`,
        cast(sim, p, aim, r) {
          const t = aim.unit; if (!t) return false;
          const dmg = pctCap(t, rk([0.08, 0.1, 0.12, 0.14, 0.16], r), 350) + p.stats.ad;
          abilityHit(sim, p, t, dmg, 'magic');
          sim.knockback(t, p.x, p.z, 4, 0.3, p);
          sim.fx('impact', t.x, t.z, { c: 0xb9a6ff });
          return true;
        },
      },
      cannon: {
        id: 'k_e_c', key: 'E', name: 'Acceleration Gate', glyph: '⟛', colors: ['#0f3d3a', '#6fffe0'], type: 'point', range: () => 6.5, radius: 2,
        cd: R5([16, 15, 14, 13, 12]), cost: [50, 50, 50, 50, 50], castTime: 0,
        desc: (r) => `Deploy a gate for 4s. Allies passing through gain ${list([30, 35, 40, 45, 50].map((v) => v + '%'))} decaying Move Speed for 3s. <b>Arc Orbs</b> fired through the gate are empowered.`,
        cast(sim, p, aim, r) {
          const px = -aim.dz, pz = aim.dx; const L = 2.2;
          const used = new Set();
          sim.spawnArea({ owner: p, model: 'gate', c: 0x6fffe0, x: aim.x, z: aim.z, r: L, rot: Math.atan2(aim.dx, aim.dz), dur: 4,
            x1: aim.x - px * L, z1: aim.z - pz * L, x2: aim.x + px * L, z2: aim.z + pz * L, tickRate: 0.1,
            tick: (sim, a) => {
              for (const u of sim.alliesOf(p.team)) {
                if (used.has(u.id)) continue;
                if (segDist(u.x, u.z, a.x1, a.z1, a.x2, a.z2) < 0.9) {
                  used.add(u.id);
                  const amt = rk([0.3, 0.35, 0.4, 0.45, 0.5], r);
                  u.addBuff({ id: 'gate_ms', name: 'Accelerated', icon: '⟛', color: '#6fffe0', dur: 3, mods: { msPct: amt }, tickRate: 0.25,
                    tick: (sim, uu, b) => { b.mods = { msPct: amt * Math.max(0, b.t / 3) }; } });
                  sim.fx('buff', u.x, u.z, { c: 0x6fffe0 });
                }
              }
            } });
          return true;
        },
      },
    },
    R: {
      any: {
        id: 'k_r', key: 'R', name: 'Transform', glyph: '⟲', colors: ['#3b2a08', '#ffd36b'], type: 'self',
        cd: [6, 5.5, 5, 4.5], cost: [0, 0, 0, 0], castTime: 0, maxRank: 4,
        desc: () => 'Switch between <b>Hammer Stance</b> (melee) and <b>Cannon Stance</b> (ranged). Each stance has its own Q, W and E with separate cooldowns. Rank increases with level.',
        cast(sim, p) {
          p.setForm(p.form === 'hammer' ? 'cannon' : 'hammer');
          p.addBuff({ id: 'capacitor', name: 'Capacitor', icon: 'ϟ', color: '#ffd36b', dur: 1.5, mods: { msPct: 0.3 } });
          sim.fx('transform', p.x, p.z, { c: p.form === 'hammer' ? 0x6fa8ff : 0x6fe2ff });
          return true;
        },
      },
    },
  },
};

// =================================================================================
// OZRIC, the Machinist — evolving control mage
// =================================================================================
const ozric = {
  id: 'ozric', name: 'Ozric', title: 'the Machinist', role: 'Mage', rangeType: 'Ranged', difficulty: 2,
  color: '#ff8a3d', accent: '#b05cff',
  lore: 'A visionary who replaced his frailties with clockwork. His machines evolve with every battle, and so does he.',
  base: { hp: 540, mp: 420, ad: 52, ap: 25, armor: 22, mr: 30, as: 0.66, ms: 4.85, range: 6.2, hpRegen: 1.6, mpRegen: 2.4 },
  growth: { hp: 94, mp: 58, ad: 3.0, ap: 6, armor: 4.0, mr: 1.5, as: 0.02, hpRegen: 0.18, mpRegen: 0.16 },
  windup: 0.3, threat: 1.0,
  aa: { model: 'bolt', c: 0xff9a4a, speed: 19 },
  prefer: ['tome', 'focus', 'void', 'hourglass', 'ward', 'phoenix'],
  passive: { name: 'Glorious Evolution', glyph: '⚙', desc: (p) => `Killing enemies with abilities grants <b>Hex Fragments</b> (+1 AP each, max 80). You lose half of them on death. Q, W and E gain an <b>Augment</b> at rank 3.${p ? ` <br>Fragments: <b>${p.frag || 0}</b>` : ''}` },
  statMod(p, s) { s.ap += p.char.frag || 0; },
  onKill(sim, p, t, o) { if (o && o.ability && (p.char.frag || 0) < 80) { p.char.frag = (p.char.frag || 0) + 1; p.dirtyChar = true; } },
  onAttack(sim, p, t, info) {
    const b = p.getBuff('discharge');
    if (b) { p.removeBuff('discharge'); sim.damage(p, t, val([20, 45, 70, 95, 120], p.ranks.Q, p.stats, { ad: 1.0, ap: 0.5 }), 'magic', { ability: true }); sim.fx('impact', t.x, t.z, { c: 0xffa040 }); }
  },
  abilities: {
    Q: {
      id: 'o_q', key: 'Q', name: 'Siphon Bolt', glyph: '⌁', colors: ['#4a1d06', '#ffad5c'], type: 'unit', range: () => 6.5,
      cd: R5([9, 8, 7, 6, 5]), cost: [45, 50, 55, 60, 65], castTime: 0.15,
      desc: (r, s) => `Fire a bolt that deals ${txt([60, 85, 110, 135, 160], r, s, { ap: 0.45 })} magic damage and grants you a ${txt([30, 50, 70, 90, 110], r, s, { ap: 0.15 })} shield for 2.5s. Your next attack within 3.5s deals ${txt([20, 45, 70, 95, 120], r, s, { ad: 1.0, ap: 0.5 })} bonus magic damage.<br><span class="aug">Augment (rank 3):</span> also gain 30% Move Speed for 2.5s.`,
      cast(sim, p, aim, r) {
        const t = aim.unit; if (!t) return false;
        sim.spawnProj({ owner: p, x: p.x, z: p.z, homing: t.id, speed: 16, range: 30, r: 0.3, model: 'bolt', c: 0xffad5c, s: 0.35,
          onHit: (sim, pr, u) => {
            abilityHit(sim, p, u, val([60, 85, 110, 135, 160], r, p.stats, { ap: 0.45 }), 'magic');
            sim.shield(p, p, val([30, 50, 70, 90, 110], r, p.stats, { ap: 0.15 }), 2.5, 'siphon');
            p.addBuff({ id: 'discharge', name: 'Discharge', icon: '⌁', color: '#ffad5c', dur: 3.5 });
            if (r >= 3) p.addBuff({ id: 'aug_q', name: 'Augmented', icon: '⚙', color: '#ffad5c', dur: 2.5, mods: { msPct: 0.3 } });
            return true;
          } });
        return true;
      },
    },
    W: {
      id: 'o_w', key: 'W', name: 'Gravity Snare', glyph: '◎', colors: ['#2a0f4d', '#c58bff'], type: 'point', range: () => 7, radius: 3,
      cd: R5([17, 16, 15, 14, 13]), cost: [65, 65, 65, 65, 65], castTime: 0.1,
      desc: (r) => `Create a gravity field for 4s that slows enemies by 30%. Enemies that stay inside for 1.5s are <b>stunned</b> for 1.5s.<br><span class="aug">Augment (rank 3):</span> stuns after 1s instead.`,
      cast(sim, p, aim, r) {
        const need = r >= 3 ? 1.0 : 1.5; const acc = new Map(); const done = new Set();
        sim.spawnArea({ owner: p, model: 'gravity', c: 0xb07bff, x: aim.x, z: aim.z, r: 3, dur: 4.25, tickRate: 0.1,
          tick: (sim, a) => {
            if (a.t < 0.25) return;
            for (const t of sim.inCircle(a.x, a.z, 3, p.team)) {
              sim.cc(t, { type: 'slow', amount: 0.3, dur: 0.3, src: p, id: 'grav_slow' });
              if (done.has(t.id)) continue;
              const v = (acc.get(t.id) || 0) + 0.1; acc.set(t.id, v);
              if (v >= need) { done.add(t.id); sim.cc(t, { type: 'stun', dur: 1.5, src: p }); sim.fx('stunburst', t.x, t.z, { c: 0xc58bff }); p.onAbilityHit?.(t); }
            }
          } });
        return true;
      },
    },
    E: {
      id: 'o_e', key: 'E', name: 'Death Ray', glyph: '═', colors: ['#4d1606', '#ffcf6b'], type: 'skillshot', range: () => 9, width: 0.9,
      cd: R5([12, 11, 10, 9, 8]), cost: [70, 75, 80, 85, 90], castTime: 0.2,
      desc: (r, s) => `Fire a searing beam in a line, dealing ${txt([70, 110, 150, 190, 230], r, s, { ap: 0.5 })} magic damage to all enemies hit.<br><span class="aug">Augment (rank 3):</span> an aftershock follows 1s later for ${txt([20, 50, 80, 110, 140], r, s, { ap: 0.8 })} magic damage.`,
      cast(sim, p, aim, r) {
        const sx = p.x + aim.dx * 0.3, sz = p.z + aim.dz * 0.3;
        const fire = (mult, ratio, base, c) => {
          sim.fx('beam', sx, sz, { x2: sx + aim.dx * 8.5, z2: sz + aim.dz * 8.5, c, w: 0.9 });
          for (const t of sim.inLine(sx, sz, aim.dx, aim.dz, 8.5, 0.9, p.team)) abilityHit(sim, p, t, val(base, r, p.stats, ratio) * mult, 'magic');
        };
        fire(1, { ap: 0.5 }, [70, 110, 150, 190, 230], 0xffb347);
        if (r >= 3) sim.after(1.0, () => fire(1, { ap: 0.8 }, [20, 50, 80, 110, 140], 0xff6a2a));
        return true;
      },
    },
    R: {
      id: 'o_r', key: 'R', name: 'Chaos Storm', glyph: '✺', colors: ['#3d0a29', '#ff6ad5'], type: 'point', range: () => 7, radius: 3.2,
      cd: [70, 60, 50], cost: [100, 100, 100], castTime: 0.25, maxRank: 3,
      desc: (r, s) => `Summon a storm that deals ${txt([100, 175, 250], r, s, { ap: 0.5 })} magic damage on impact and <b>interrupts</b> monsters, then ${txt([65, 105, 145], r, s, { ap: 0.45 })} magic damage per second for 6.5s. The storm hunts the nearest enemy.`,
      cast(sim, p, aim, r) {
        sim.fx('explode', aim.x, aim.z, { c: 0xff6ad5, r: 3.2 });
        for (const t of sim.inCircle(aim.x, aim.z, 3.2, p.team)) { abilityHit(sim, p, t, val([100, 175, 250], r, p.stats, { ap: 0.5 }), 'magic'); sim.interrupt(t, p); }
        const dps = val([65, 105, 145], r, p.stats, { ap: 0.45 });
        sim.spawnArea({ owner: p, model: 'storm', c: 0xff6ad5, x: aim.x, z: aim.z, r: 3.2, dur: 6.5, tickRate: 0.5,
          move: (sim, a, dt) => {
            const t = sim.nearestHostile(a.x, a.z, 8, p.team);
            if (t) { const d = dist(a.x, a.z, t.x, t.z); if (d > 0.3) { a.x += (t.x - a.x) / d * 3 * dt; a.z += (t.z - a.z) / d * 3 * dt; } }
          },
          tick: (sim, a) => { for (const t of sim.inCircle(a.x, a.z, 3.2, p.team)) abilityHit(sim, p, t, dps * 0.5, 'magic', { dot: true }); } });
        return true;
      },
    },
  },
};

// =================================================================================
// BRAKKA, Ironfist — gauntlet brawler
// =================================================================================
const brakka = {
  id: 'brakka', name: 'Brakka', title: 'Ironfist', role: 'Fighter', rangeType: 'Melee', difficulty: 2,
  color: '#2fd6c4', accent: '#d9934a',
  lore: 'A pit fighter with steam-driven gauntlets the size of anvils. She breaks the strongest monster in the pack and lets the rest scatter.',
  base: { hp: 660, mp: 320, ad: 64, ap: 0, armor: 32, mr: 32, as: 0.64, ms: 5.0, range: 1.9, hpRegen: 3.0, mpRegen: 1.6 },
  growth: { hp: 110, mp: 50, ad: 3.6, armor: 4.6, mr: 2.0, as: 0.022, hpRegen: 0.3, mpRegen: 0.12 },
  melee: true, windup: 0.27, threat: 1.6,
  prefer: ['cleaver', 'plate', 'ember', 'runeblade', 'fang', 'ward'],
  passive: { name: 'Blast Shield', glyph: '⛉', desc: () => 'Hitting an enemy with an ability grants a shield equal to <b>12%</b> of your max HP for 3s (14s cooldown). Blocks 15% of frontal damage.' },
  init(p) { p.blastCd = 0; },
  tick(sim, p, dt) { if (p.blastCd > 0) p.blastCd -= dt; },
  onAbilityHit(sim, p) { if (p.blastCd <= 0) { p.blastCd = 14; sim.shield(p, p, p.stats.hp * 0.12, 3, 'blast'); sim.fx('shieldup', p.x, p.z, { c: 0x2fd6c4 }); } },
  onAttack(sim, p, t, info) {
    // W: every 3rd hit on the same target
    if (p.ranks.W > 0) {
      if (p.dentTarget !== t.id) { p.dentTarget = t.id; p.dentCount = 0; }
      p.dentCount++;
      if (p.dentCount >= 3) {
        p.dentCount = 0;
        info.bonus.push([pctCap(t, rk([0.04, 0.055, 0.07, 0.085, 0.1], p.ranks.W), 300), 'phys']);
        t.addBuff({ id: 'dented', name: 'Dented', icon: '✊', color: '#d9934a', dur: 4, mods: { armorPct: -0.2 } });
        p.addBuff({ id: 'dent_as', name: 'Denting Blows', icon: '✊', color: '#d9934a', dur: 2, mods: { asPct: 0.3 } });
        sim.fx('impact', t.x, t.z, { c: 0xffb366 });
      }
    }
    // E: empowered punch with cone behind target
    const rel = p.getBuff('relentless');
    if (rel) {
      p.removeBuff('relentless');
      const dmg = val([10, 30, 50, 70, 90], p.ranks.E, p.stats, { ad: 1.1, ap: 0.9 });
      info.bonus.push([dmg, 'phys']);
      const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz) || 1;
      sim.fx('cone', t.x, t.z, { dx: dx / d, dz: dz / d, r: 3.5, arc: 60, c: 0x2fd6c4 });
      for (const u of sim.inCone(t.x, t.z, dx / d, dz / d, 3.5, 60, p.team)) if (u !== t) abilityHit(sim, p, u, dmg, 'phys');
      p.onAbilityHit?.(t);
    }
  },
  abilities: {
    Q: {
      id: 'b_q', key: 'Q', name: 'Vault Breaker', glyph: '➠', colors: ['#0d3b37', '#5cffe8'], type: 'charge', range: (r, p) => 2.5 + 4 * (p?.chargeFrac || 0), width: 1.4, maxRange: 6.5,
      cd: R5([12, 10.5, 9, 7.5, 6]), cost: [50, 50, 50, 50, 50],
      desc: (r, s) => `<i>Hold</i> to charge (up to 1.25s), then <i>release</i> to dash forward 2.5 to 6.5 units, dealing ${txt([55, 80, 105, 130, 155], r, s, { ad: 0.8 })} physical damage (up to <b>double</b> when fully charged) to enemies in the path and knocking them back. Stops on the first elite or boss.`,
      release(sim, p, aim, r, frac) {
        const L = 2.5 + 4 * frac; const hit = new Set();
        const tp = { x: p.x + aim.dx * L, z: p.z + aim.dz * L };
        const dmg = val([55, 80, 105, 130, 155], r, p.stats, { ad: 0.8 }) * (1 + frac);
        sim.fx('dashtrail', p.x, p.z, { c: 0x5cffe8 });
        sim.dash(p, tp.x, tp.z, { speed: 22, dur: L / 22, onTick: (sim, u, fm) => {
          for (const t of sim.inCircle(u.x, u.z, 1.2, p.team)) {
            if (hit.has(t.id)) continue; hit.add(t.id);
            abilityHit(sim, p, t, dmg, 'phys');
            sim.knockback(t, u.x - aim.dx, u.z - aim.dz, 2.2, 0.25, p);
            sim.fx('impact', t.x, t.z, { c: 0x5cffe8 });
            if (t.isBig) { u.forced = null; u.y = 0; break; }
          }
        } });
        return true;
      },
    },
    W: {
      id: 'b_w', key: 'W', name: 'Denting Blows', glyph: '✊', colors: ['#3d240b', '#ffb366'], type: 'passive',
      cd: [0, 0, 0, 0, 0], cost: [0, 0, 0, 0, 0],
      desc: (r) => `<i>Passive:</i> Every 3rd attack on the same target deals bonus physical damage equal to ${list([4, 5.5, 7, 8.5, 10].map((v) => v + '%'))} of its max HP (max 300), reduces its armor by 20% for 4s, and grants you 30% attack speed for 2s.`,
    },
    E: {
      id: 'b_e', key: 'E', name: 'Relentless Force', glyph: '⟱', colors: ['#0b3135', '#7ae8ff'], type: 'self', charges: 2,
      cd: R5([14, 12.5, 11, 9.5, 8]), cost: [26, 26, 26, 26, 26], castTime: 0,
      desc: (r, s) => `<b>2 charges.</b> Your next attack deals ${txt([10, 30, 50, 70, 90], r, s, { ad: 1.1, ap: 0.9 })} bonus physical damage to the target and all enemies in a cone behind it. Resets your attack timer.`,
      cast(sim, p) { p.addBuff({ id: 'relentless', name: 'Relentless', icon: '⟱', color: '#7ae8ff', dur: 4 }); p.attackT = 0; sim.fx('buff', p.x, p.z, { c: 0x7ae8ff }); return true; },
    },
    R: {
      id: 'b_r', key: 'R', name: 'Cease and Desist', glyph: '☄', colors: ['#3b1006', '#ff7b4a'], type: 'unit', range: () => 8,
      cd: [70, 60, 50], cost: [100, 100, 100], castTime: 0, maxRank: 3,
      desc: (r, s) => `Become unstoppable and charge a target, <b>knocking it up</b> for 1.25s and dealing ${txt([150, 275, 400], r, s, { ad: 1.1 })} physical damage. Enemies in the way take 75% damage and are knocked aside.`,
      cast(sim, p, aim, r) {
        const t = aim.unit; if (!t) return false;
        const dmg = val([150, 275, 400], r, p.stats, { ad: 1.1 }); const hit = new Set([t.id]);
        p.addBuff({ id: 'unstoppable', name: 'Unstoppable', icon: '☄', color: '#ff7b4a', dur: 2, unstoppable: true });
        sim.dash(p, t.x, t.z, { speed: 18, dur: 3, follow: t.id, stopAt: t.r + p.r + 0.3,
          onTick: (sim, u) => { for (const o of sim.inCircle(u.x, u.z, 1.3, p.team)) { if (hit.has(o.id)) continue; hit.add(o.id); abilityHit(sim, p, o, dmg * 0.75, 'phys'); sim.knockback(o, u.x, u.z, 2, 0.25, p); } },
          onEnd: (sim, u) => {
            p.removeBuff('unstoppable');
            if (t.dead) return;
            abilityHit(sim, p, t, dmg, 'phys'); sim.cc(t, { type: 'knockup', dur: 1.25, src: p });
            sim.fx('slam', t.x, t.z, { c: 0xff7b4a, r: 1.8 });
          } });
        return true;
      },
    },
  },
};

// =================================================================================
// PIP SPARKFUSE — chaotic marksman
// =================================================================================
const pip = {
  id: 'pip', name: 'Pip Sparkfuse', title: 'the Fuse', role: 'Marksman', rangeType: 'Ranged', difficulty: 2,
  color: '#ff4fa3', accent: '#5ce1ff',
  lore: 'A gleeful tinkerer with a minigun, a rocket launcher and absolutely no sense of danger. Unfortunately, the monsters have plenty.',
  base: { hp: 560, mp: 280, ad: 59, ap: 0, armor: 26, mr: 30, as: 0.63, ms: 5.0, range: 5.8, hpRegen: 2.2, mpRegen: 1.4 },
  growth: { hp: 100, mp: 48, ad: 3.4, armor: 4.5, mr: 1.5, as: 0.016, hpRegen: 0.2, mpRegen: 0.1 },
  forms: ['minigun', 'rocket'], windup: 0.22, threat: 1.0,
  aa: { minigun: { model: 'bullet', c: 0xff6fc0, speed: 26 }, rocket: { model: 'rocket', c: 0x5ce1ff, speed: 18 } },
  prefer: ['edge', 'tempest', 'fury', 'fang', 'phoenix', 'boots'],
  passive: { name: 'Get Hyped!', glyph: '★', desc: () => 'Killing an enemy grants <b>25%</b> decaying Move Speed and <b>40%</b> Attack Speed for 3s. Elites and bosses grant much more.' },
  statMod(p, s) {
    if (p.form === 'rocket') { s.range += rk([1.0, 1.25, 1.5, 1.75, 2.0], p.ranks.Q); s.as *= 0.9; }
  },
  onAttack(sim, p, t, info) {
    if (p.form === 'minigun' && p.ranks.Q > 0) {
      const per = rk([0.1, 0.18, 0.26, 0.34, 0.42], p.ranks.Q);
      p.addBuff({ id: 'revved', name: 'Revved Up', icon: '⟳', color: '#ff6fc0', dur: 2.5, maxStacks: 3, addStacks: 1, perStack: true, mods: { asPct: per } });
    }
    if (p.form === 'rocket') {
      info.dmg *= 1.1;
      p.mp = Math.max(0, p.mp - 20);
      for (const u of sim.inCircle(t.x, t.z, 1.6, p.team)) if (u !== t) sim.damage(p, u, info.dmg, 'phys', { aoe: true });
      sim.fx('explode', t.x, t.z, { c: 0x5ce1ff, r: 1.6 });
    }
  },
  onKill(sim, p, t) {
    const big = t.elite || t.isBig;
    p.addBuff({ id: 'hyped', name: 'Hyped!', icon: '★', color: '#ffd700', dur: big ? 5 : 3, mods: { msPct: big ? 0.6 : 0.25, asPct: big ? 0.8 : 0.4 }, tickRate: 0.2,
      tick: (sim, u, b) => { b.mods = { msPct: (big ? 0.6 : 0.25) * (b.t / b.dur), asPct: big ? 0.8 : 0.4 }; } });
  },
  abilities: {
    Q: {
      id: 'p_q', key: 'Q', name: 'Switcheroo!', glyph: '⇄', colors: ['#4a0b2c', '#ff8fd0'], type: 'toggle',
      cd: [0.9, 0.9, 0.9, 0.9, 0.9], cost: [0, 0, 0, 0, 0], castTime: 0,
      desc: (r) => `Swap weapons.<br><b>Minigun:</b> attacks grant stacking attack speed (up to ${list([30, 54, 78, 102, 126].map((v) => v + '%'))} at 3 stacks).<br><b>Rocket Launcher:</b> +${list([1, 1.25, 1.5, 1.75, 2])} range, attacks deal 110% damage to the target and nearby enemies but cost 20 mana and are 10% slower.`,
      cast(sim, p) { p.setForm(p.form === 'minigun' ? 'rocket' : 'minigun'); sim.fx('transform', p.x, p.z, { c: p.form === 'rocket' ? 0x5ce1ff : 0xff6fc0 }); return true; },
    },
    W: {
      id: 'p_w', key: 'W', name: 'Zapper!', glyph: 'ϟ', colors: ['#0b2a4a', '#6fe0ff'], type: 'skillshot', range: () => 14, width: 0.7,
      cd: R5([8, 7, 6, 5, 4]), cost: [50, 60, 70, 80, 90], castTime: 0.5,
      desc: (r, s) => `After a short charge, fire a shock blast that deals ${txt([10, 60, 110, 160, 210], r, s, { ad: 1.4 })} physical damage to the first enemy hit and slows it by 40% for 2s.`,
      cast(sim, p, aim, r) {
        sim.fx('charge', p.x, p.z, { c: 0x6fe0ff, d: 0.5 });
        sim.after(0.45, () => {
          if (p.dead) return;
          sim.spawnProj({ owner: p, x: p.x + aim.dx, z: p.z + aim.dz, dx: aim.dx, dz: aim.dz, speed: 45, range: 14, r: 0.35, model: 'zap', c: 0x6fe0ff, s: 0.35, wallStop: true,
            onHit: (sim, pr, u) => { abilityHit(sim, p, u, val([10, 60, 110, 160, 210], r, p.stats, { ad: 1.4 }), 'phys'); sim.cc(u, { type: 'slow', amount: 0.4, dur: 2, src: p }); sim.fx('impact', u.x, u.z, { c: 0x6fe0ff }); return true; } });
        });
        return true;
      },
    },
    E: {
      id: 'p_e', key: 'E', name: 'Chompers!', glyph: '⚙', colors: ['#3d2a06', '#ffb84a'], type: 'point', range: () => 9, radius: 2.4,
      cd: R5([24, 20.5, 17, 13.5, 10]), cost: [70, 70, 70, 70, 70], castTime: 0,
      desc: (r, s) => `Throw 3 chompers in a line. After 0.5s they arm for 5s; enemies that step on one are <b>rooted</b> for 1.5s and take ${txt([70, 120, 170, 220, 270], r, s, { ad: 0.8 })} magic damage.`,
      cast(sim, p, aim, r) {
        const px = -aim.dz, pz = aim.dx;
        for (let k = -1; k <= 1; k++) {
          const tp = sim.world.nearestWalkable(aim.x + px * k * 1.6, aim.z + pz * k * 1.6);
          sim.spawnArea({ owner: p, model: 'trap', c: 0xffb84a, x: tp.x, z: tp.z, r: 0.9, dur: 5.5, tickRate: 0.05,
            tick: (sim, a) => {
              if (a.t < 0.5) return;
              const hit = sim.inCircle(a.x, a.z, 0.9, p.team)[0];
              if (hit) {
                abilityHit(sim, p, hit, val([70, 120, 170, 220, 270], r, p.stats, { ad: 0.8 }), 'magic');
                sim.cc(hit, { type: 'root', dur: 1.5, src: p });
                sim.fx('chomp', a.x, a.z, { c: 0xffb84a });
                a.dur = 0;
              }
            } });
        }
        return true;
      },
    },
    R: {
      id: 'p_r', key: 'R', name: 'Mega Death Rocket!', glyph: '🚀', colors: ['#4a0a0a', '#ff5a4a'], type: 'skillshot', range: () => 40, width: 1.6,
      cd: [65, 55, 45], cost: [100, 100, 100], castTime: 0.4, maxRank: 3,
      desc: (r, s) => `Fire a huge rocket across the map. It explodes on the first enemy hit, dealing ${txt([250, 400, 550], r, s, { ad: 1.3 })} physical damage (from 10% up to 100% after flying 15 units) plus ${list([25, 30, 35].map((v) => v + '%'))} of missing HP (max 800 vs monsters). Nearby enemies take 80%.`,
      cast(sim, p, aim, r) {
        const base = val([250, 400, 550], r, p.stats, { ad: 1.3 }); const miss = rk([0.25, 0.3, 0.35], r);
        const boom = (sim, pr, first) => {
          const scale = 0.1 + 0.9 * Math.min(1, pr.traveled / 15);
          sim.fx('bigexplode', pr.x, pr.z, { c: 0xff5a4a, r: 3 });
          for (const t of sim.inCircle(pr.x, pr.z, 3, p.team)) {
            const d = base * scale + Math.min(800, (t.stats.hp - t.hp) * miss);
            abilityHit(sim, p, t, t === first ? d : d * 0.8, 'phys');
          }
        };
        sim.spawnProj({ owner: p, x: p.x + aim.dx, z: p.z + aim.dz, dx: aim.dx, dz: aim.dz, speed: 17, accel: 8, maxSpeed: 25, range: 40, r: 0.8, model: 'mega', c: 0xff5a4a, s: 1, wallStop: false,
          onHit: (sim, pr, u) => { boom(sim, pr, u); return true; } });
        return true;
      },
    },
  },
};

// =================================================================================
// AURELLE, the Gilded Envoy — support / control mage with executes
// =================================================================================
function overwhelmThreshold(p, stacks) { return stacks * (8 + 3 * p.level + 0.05 * p.stats.ap); }
const aurelle = {
  id: 'aurelle', name: 'Aurelle', title: 'the Gilded Envoy', role: 'Support', rangeType: 'Ranged', difficulty: 3,
  color: '#ffcf5a', accent: '#fff3c4',
  lore: 'A radiant envoy whose every word is a verdict. She shields her allies, reflects what is thrown at them, and passes judgment on the weakened.',
  base: { hp: 560, mp: 480, ad: 50, ap: 25, armor: 24, mr: 30, as: 0.62, ms: 4.9, range: 5.8, hpRegen: 2.0, mpRegen: 2.6 },
  growth: { hp: 95, mp: 60, ad: 2.8, ap: 6, armor: 4.2, mr: 1.5, as: 0.015, hpRegen: 0.2, mpRegen: 0.18 },
  windup: 0.3, threat: 0.8,
  aa: { model: 'mote', c: 0xffd76a, speed: 18 },
  prefer: ['focus', 'censer', 'locket', 'tome', 'ward', 'hourglass'],
  passive: { name: 'Overwhelm & Grace', glyph: '☀', desc: () => 'Your damage applies <b>Overwhelm</b> stacks (4s). Damage from <i>anyone</i> executes a non-boss enemy whose HP falls below its Overwhelm threshold. Executions heal you and nearby allies for 4% of max HP.' },
  onDealt(sim, p, t, d, type, o) {
    if (t.team === p.team || t.dead) return;
    t.addBuff({ id: 'overwhelm', name: 'Overwhelm', icon: '☀', color: '#ffcf5a', dur: 4, maxStacks: 40, addStacks: o && o.dot ? 1 : 2, overwhelmBy: p.id });
  },
  abilities: {
    Q: {
      id: 'a_q', key: 'Q', name: 'Radiant Volley', glyph: '✹', colors: ['#4a3606', '#ffe27a'], type: 'point', range: () => 9, radius: 2.5,
      cd: R5([10, 9.5, 9, 8.5, 8]), cost: [60, 65, 70, 75, 80], castTime: 0.15,
      desc: (r, s) => `Call down ${list([6, 7, 8, 9, 10])} radiant bolts over 0.8s in an area. Each deals ${txt([16, 20, 24, 28, 32], r, s, { ap: 0.12 })} magic damage around its impact.`,
      cast(sim, p, aim, r) {
        const n = rk([6, 7, 8, 9, 10], r); const per = val([16, 20, 24, 28, 32], r, p.stats, { ap: 0.12 });
        sim.spawnArea({ owner: p, model: 'volley', c: 0xffe27a, x: aim.x, z: aim.z, r: 2.5, dur: 0.95 });
        for (let i = 0; i < n; i++) {
          sim.after(0.1 + i * (0.8 / n), () => {
            const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 2.3;
            const x = aim.x + Math.cos(a) * d, z = aim.z + Math.sin(a) * d;
            sim.fx('boltfall', x, z, { c: 0xffe27a });
            for (const t of sim.inCircle(x, z, 1.1, p.team)) abilityHit(sim, p, t, per, 'magic');
          });
        }
        return true;
      },
    },
    W: {
      id: 'a_w', key: 'W', name: 'Rebuttal', glyph: '⛉', colors: ['#4a3a10', '#fff3c4'], type: 'self',
      cd: R5([22, 20, 18, 16, 14]), cost: [80, 80, 80, 80, 80], castTime: 0,
      desc: (r, s) => `Raise a golden barrier for 0.85s: you are <b>invulnerable</b> and enemy projectiles near you are <b>reflected</b>. Afterwards, you and the nearest ally gain a ${txt([60, 90, 120, 150, 180], r, s, { ap: 0.35 })} shield for 3s, you heal 8% missing HP and gain 30% decaying Move Speed.`,
      cast(sim, p, aim, r) {
        p.addBuff({ id: 'rebuttal', name: 'Rebuttal', icon: '⛉', color: '#fff3c4', dur: 0.85, invuln: true,
          onEnd: (sim, u) => {
            const sh = val([60, 90, 120, 150, 180], r, p.stats, { ap: 0.35 });
            sim.shield(p, p, sh, 3, 'rebuttal_sh');
            let best = null, bd = 8;
            for (const a of sim.alliesOf(p.team)) if (a !== p) { const d = dist(a.x, a.z, p.x, p.z); if (d < bd) { bd = d; best = a; } }
            if (best) { sim.shield(p, best, sh, 3, 'rebuttal_sh'); sim.fx('beam', p.x, p.z, { x2: best.x, z2: best.z, c: 0xfff3c4, w: 0.3 }); }
            sim.heal(p, p, (p.stats.hp - p.hp) * 0.08);
            p.addBuff({ id: 'rebuttal_ms', name: 'Momentum', icon: '➶', color: '#fff3c4', dur: 2, mods: { msPct: 0.3 }, tickRate: 0.2, tick: (s2, uu, b) => { b.mods = { msPct: 0.3 * b.t / 2 }; } });
          } });
        sim.spawnArea({ owner: p, model: 'barrier', c: 0xfff3c4, r: 2.2, dur: 0.85, follow: p.id, tickRate: 0.05,
          tick: (sim, a) => {
            for (const pr of sim.projs) {
              if (pr.team === p.team || pr.homing) continue;
              if (dist(pr.x, pr.z, a.x, a.z) < 2.2) {
                const dmg = val([40, 60, 80, 100, 120], r, p.stats, { ap: 0.4 });
                pr.team = p.team; pr.owner = p.id; pr.dx = -pr.dx; pr.dz = -pr.dz; pr.traveled = 0; pr.range = 12; pr.c = 0xfff3c4; pr.hit = new Set();
                pr.onHit = (sim, q, u) => { abilityHit(sim, p, u, dmg, 'magic'); return true; }; pr.onEnd = null;
                sim.fx('reflect', pr.x, pr.z, { c: 0xfff3c4 });
              }
            }
          } });
        sim.fx('barrier', p.x, p.z, { c: 0xfff3c4 });
        return true;
      },
    },
    E: {
      id: 'a_e', key: 'E', name: 'Solar Snare', glyph: '❂', colors: ['#4a2a06', '#ffc35a'], type: 'skillshot', range: () => 9.5, width: 1.2,
      cd: R5([12, 11.5, 11, 10.5, 10]), cost: [70, 70, 70, 70, 70], castTime: 0.15,
      desc: (r, s) => `Launch a slow orb of sunlight. The first enemy hit is <b>rooted</b> for ${list([1, 1.25, 1.5, 1.75, 2].map((v) => v + 's'))} and takes ${txt([60, 105, 150, 195, 240], r, s, { ap: 0.6 })} magic damage. The orb leaves a searing field for 3s that slows by 30% and deals damage over time.`,
      cast(sim, p, aim, r) {
        const field = (sim, x, z) => sim.spawnArea({ owner: p, model: 'sunfield', c: 0xffc35a, x, z, r: 2.2, dur: 3, tickRate: 0.5,
          tick: (sim, a) => { for (const t of sim.inCircle(a.x, a.z, 2.2, p.team)) { sim.damage(p, t, 8 + 0.06 * p.stats.ap + 2 * p.level, 'magic', { ability: true, dot: true }); sim.cc(t, { type: 'slow', amount: 0.3, dur: 0.6, src: p, id: 'sun_slow' }); } } });
        sim.spawnProj({ owner: p, x: p.x + aim.dx * 0.6, z: p.z + aim.dz * 0.6, dx: aim.dx, dz: aim.dz, speed: 9, range: 9.5, r: 0.6, model: 'snare', c: 0xffc35a, s: 0.6, wallStop: true,
          onHit: (sim, pr, u) => { abilityHit(sim, p, u, val([60, 105, 150, 195, 240], r, p.stats, { ap: 0.6 }), 'magic'); sim.cc(u, { type: 'root', dur: rk([1, 1.25, 1.5, 1.75, 2], r), src: p }); field(sim, pr.x, pr.z); return true; },
          onEnd: (sim, pr) => field(sim, pr.x, pr.z) });
        return true;
      },
    },
    R: {
      id: 'a_r', key: 'R', name: 'Golden Eclipse', glyph: '☀', colors: ['#3d2a00', '#ffefa0'], type: 'self', radius: 14,
      cd: [70, 60, 50], cost: [100, 100, 100], castTime: 0.3, maxRank: 3,
      desc: (r, s) => `Detonate Overwhelm on all enemies within 14 units, dealing ${txt([100, 150, 200], r, s, { ap: 0.3 })} + ${txt([7, 9, 11], r, s, { ap: 0.025 })} per stack magic damage, then check executions. Heal yourself and allies within 14 for <b>15%</b> max HP and cleanse your crowd control.`,
      cast(sim, p, aim, r) {
        sim.fx('eclipse', p.x, p.z, { c: 0xffefa0, r: 14 });
        for (const t of sim.inCircle(p.x, p.z, 14, p.team)) {
          const b = t.getBuff('overwhelm'); if (!b) continue;
          sim.fx('boltfall', t.x, t.z, { c: 0xffefa0 });
          abilityHit(sim, p, t, val([100, 150, 200], r, p.stats, { ap: 0.3 }) + b.stacks * val([7, 9, 11], r, p.stats, { ap: 0.025 }), 'magic');
        }
        p.cleanse();
        for (const a of sim.alliesOf(p.team)) if (dist(a.x, a.z, p.x, p.z) < 14) sim.heal(p, a, a.stats.hp * 0.15);
        return true;
      },
    },
  },
};

export const CHAMPS = { kaelen, ozric, brakka, pip, aurelle };
export const CHAMP_IDS = Object.keys(CHAMPS);
export { overwhelmThreshold };

// Ability currently bound to a key for this player (handles stances).
export function abilityFor(champ, key, form) {
  const a = champ.abilities[key];
  if (!a) return null;
  if (a.id) return a;
  return a[form] || a.any || null;
}
export function allAbilities(champ) {
  const out = [];
  for (const k of ['Q', 'W', 'E', 'R']) { const a = champ.abilities[k]; if (a.id) out.push(a); else for (const f in a) out.push(a[f]); }
  return out;
}
export function rankFor(champ, key, ranks, level) {
  if (key === 'R' && champ.rAuto) return 1 + (level >= 6) + (level >= 11) + (level >= 16);
  return ranks[key] || 0;
}
export function canRankUp(champ, key, ranks, level, sp) {
  if (sp <= 0) return false;
  const a = abilityFor(champ, key, champ.forms ? champ.forms[0] : null);
  if (key === 'R') {
    if (champ.rAuto) return false;
    const r = ranks.R || 0; return r < 3 && level >= [6, 11, 16][r];
  }
  const r = ranks[key] || 0;
  return r < 5 && r + 1 <= Math.floor((level + 1) / 2) && !!a;
}
