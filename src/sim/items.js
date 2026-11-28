// Items: LoL-style stats and passives, balanced on gold value.
// Rarity = tier in a build path (Common ~ Long Sword, Rare ~ 1100-1300g component,
// Legendary ~ finished item). Empowered: +15% stats. Ascended: legendary x1.2 stats + upgraded passive.
import { mulberry32, weighted, pick } from '../util.js';

export const RARITIES = [
  { id: 'common', name: 'Common', color: '#c9c9c9', budget: 350, frac: 1.0, nStats: 1 },
  { id: 'uncommon', name: 'Uncommon', color: '#4fe06b', budget: 875, frac: 1.0, nStats: 2 },
  { id: 'rare', name: 'Rare', color: '#4aa3ff', budget: 1300, frac: 0.9, nStats: 3, minor: true },
  { id: 'epic', name: 'Epic', color: '#b866ff', budget: 2000, frac: 0.85, nStats: 3, minor: true },
  { id: 'legendary', name: 'Legendary', color: '#ff9b2e', budget: 3200, frac: 0.85, nStats: 3, unique: true },
];
export const ASCENDED_COLOR = '#ff4d5e';
export const EMPOWER_MULT = 1.15;
export const ASCEND_MULT = 1.2;

// Gold per 1 unit of stat (fractions for % stats: as 0.01 = 1%).
export const GOLD = {
  ad: 35, ap: 21.75, hp: 2.67, armor: 20, mr: 18, as: 2500, crit: 4000, haste: 26.67, ms: 4000,
  ls: 4500, omni: 5000, mp: 1.4, hpRegen: 36, apen: 4200, mpen: 4200, hsp: 5000, tenacity: 3000,
};
export const STAT_LABEL = {
  ad: 'Attack Damage', ap: 'Ability Power', hp: 'Health', armor: 'Armor', mr: 'Magic Resist', as: 'Attack Speed',
  crit: 'Critical Chance', haste: 'Ability Haste', ms: 'Move Speed', ls: 'Life Steal', omni: 'Omnivamp', mp: 'Mana',
  hpRegen: 'Health Regen /s', apen: 'Armor Penetration', mpen: 'Magic Penetration', hsp: 'Heal & Shield Power',
  tenacity: 'Tenacity', critDmg: 'Critical Damage', apPct: 'Ability Power (amplified)',
};
export const PCT_STATS = new Set(['as', 'crit', 'ms', 'ls', 'omni', 'apen', 'mpen', 'hsp', 'tenacity', 'critDmg', 'apPct', 'hrecv']);

export const FAMILIES = {
  edge: { glyph: '⚔', names: ['Shortsword', 'Duelist Blade', 'Keen Sabre', 'Warbrand', 'Eternity Edge'], stats: { ad: 0.6, crit: 0.4 }, leg: 'eternity' },
  cleaver: { glyph: '🪓', names: ['Hatchet', 'Iron Cleaver', 'Notched Axe', 'Ravager Axe', 'Sundering Cleaver'], stats: { ad: 0.45, hp: 0.35, haste: 0.2 }, leg: 'sunder' },
  fang: { glyph: '🗡', names: ['Hunting Knife', 'Bloodletter', 'Serrated Fang', 'Vampiric Kris', 'Crimson Thirst'], stats: { ad: 0.6, ls: 0.4 }, leg: 'thirst' },
  tempest: { glyph: 'ϟ', names: ['Light Dagger', 'Quickblade', 'Stormneedle', 'Thunder Coil', 'Stormcaller'], stats: { as: 0.55, crit: 0.3, ms: 0.15 }, leg: 'storm' },
  fury: { glyph: '➶', names: ['Recurve Bow', 'Wardrum Bow', 'Fury Bow', 'Ragebow', 'Fury Engine'], stats: { as: 0.5, ad: 0.3, ap: 0.2 }, leg: 'fury' },
  tome: { glyph: '📖', names: ['Apprentice Tome', 'Arcane Codex', 'Grimoire', 'Elder Grimoire', 'Crown of Ruin'], stats: { ap: 1.0 }, leg: 'ruin' },
  focus: { glyph: '◈', names: ['Glass Focus', 'Seer Lens', 'Echo Prism', 'Resonant Prism', 'Echoing Lens'], stats: { ap: 0.55, haste: 0.25, mp: 0.2 }, leg: 'echo' },
  void: { glyph: '✦', names: ['Hollow Wand', 'Void Rod', 'Rift Staff', 'Abyssal Staff', 'Voidglass Staff'], stats: { ap: 0.7, mpen: 0.3 }, leg: 'voidglass' },
  hourglass: { glyph: '⧗', names: ['Sand Charm', 'Timeworn Charm', 'Chrono Ward', 'Chrono Bastion', 'Stasis Hourglass'], stats: { ap: 0.6, armor: 0.4 }, leg: 'stasis' },
  plate: { glyph: '⛨', names: ['Padded Vest', 'Chain Vest', 'Scale Hauberk', 'Bulwark Plate', 'Thornplate'], stats: { armor: 0.6, hp: 0.4 }, leg: 'thorns' },
  ward: { glyph: '☂', names: ['Faerie Cloak', 'Spellguard Cloak', 'Warded Mantle', 'Spirit Mantle', 'Spirit Aegis'], stats: { mr: 0.55, hp: 0.3, hpRegen: 0.15 }, leg: 'spirit' },
  ember: { glyph: '♦', names: ['Ruby Shard', 'Ember Crystal', 'Cinder Heart', 'Blazing Heart', 'Emberheart'], stats: { hp: 0.75, armor: 0.25 }, leg: 'emberheart' },
  locket: { glyph: '❂', names: ['Prayer Bead', 'Pilgrim Locket', 'Guardian Locket', 'Sanctum Talisman', 'Sanctum Locket'], stats: { hp: 0.4, armor: 0.2, mr: 0.2, haste: 0.2 }, leg: 'sanctum' },
  censer: { glyph: '☼', names: ['Incense Stick', 'Thurible', 'Blessed Censer', 'Choir Censer', 'Radiant Censer'], stats: { ap: 0.45, hsp: 0.3, haste: 0.25 }, leg: 'radiant' },
  phoenix: { glyph: '❦', names: ['Feather Charm', 'Ash Feather', 'Phoenix Plume', 'Rebirth Plume', 'Phoenix Sigil'], stats: { armor: 0.4, ad: 0.3, ap: 0.3 }, leg: 'phoenix' },
  runeblade: { glyph: '✧', names: ['Rune Shard', 'Runic Charm', 'Spell Edge', 'Runic Edge', 'Runeblade'], stats: { haste: 0.4, ad: 0.35, mp: 0.25 }, leg: 'runeblade' },
  boots: { glyph: '👢', names: ['Sandals', 'Leather Boots', 'Swift Boots', 'Windstriders', 'Windwalkers'], stats: { ms: 0.6, as: 0.4 }, leg: 'windwalk', slot: 'boots' },
};
export const FAMILY_IDS = Object.keys(FAMILIES);

const MINORS = { apen: [0.05, 0.1], mpen: [0.05, 0.1], ms: [0.02, 0.04], omni: [0.03, 0.05], tenacity: [0.1, 0.15], hpRegen: [2, 5] };

// Legendary unique passives. `v` = base value, ascended uses `va`.
export const PASSIVES = {
  eternity: { name: 'Infinite Edge', desc: (a) => `Critical strikes deal <b>${a ? 45 : 35}%</b> bonus critical damage.` },
  sunder: { name: 'Sunder', desc: (a) => `Physical damage shreds <b>${a ? 5 : 4}%</b> armor per stack (max 6 stacks, 5s).` },
  thirst: { name: 'Crimson Overflow', desc: (a) => `Life steal overheal becomes a shield (up to <b>${a ? '75 + 12' : '60 + 10'}</b> per level).` },
  storm: { name: 'Stormcall', desc: (a) => `Every 3rd attack chains lightning to 3 enemies for <b>${a ? 52 : 40}</b> + 40% AD + 3 per level magic damage.` },
  fury: { name: 'Fury Engine', desc: (a) => `Attacks grant 8% attack speed (max 5 stacks). At max stacks attacks deal <b>${a ? 26 : 20}</b> + 15% AP + 10% AD bonus magic damage.` },
  ruin: { name: 'Overwhelming Power', desc: (a) => `Increases Ability Power by <b>${a ? 32 : 25}%</b>.` },
  echo: { name: 'Echo', desc: (a) => `Ability damage releases an echo dealing <b>60</b> + 10% AP magic damage to the target and 3 nearby enemies. Cooldown <b>${a ? 6 : 8}s</b>.` },
  voidglass: { name: 'Voidglass', desc: (a) => `Gain <b>${a ? 36 : 28}%</b> magic penetration.` },
  stasis: { name: 'Stasis (Active)', desc: (a) => `<i>Active:</i> become invulnerable and untargetable for 2.5s, unable to act. Cooldown <b>${a ? 100 : 120}s</b>.`, active: true },
  thorns: { name: 'Thorns', desc: (a) => `When struck, reflect <b>${a ? 14 : 10}</b> + 25% armor magic damage and inflict 40% Grievous Wounds.` },
  spirit: { name: 'Spirit Bond', desc: (a) => `Healing and shields received increased by <b>${a ? 32 : 25}%</b>.` },
  emberheart: { name: 'Immolate', desc: (a) => `Burn nearby enemies for <b>${a ? '16 + 2' : '12 + 1.5'}</b> per level + 1% max HP magic damage per second.` },
  sanctum: { name: 'Sanctuary (Active)', desc: (a) => `<i>Active:</i> shield yourself and allies within 8 for <b>${a ? '156 + 16' : '120 + 12'}</b> per level for 2.5s. Cooldown 90s.`, active: true },
  radiant: { name: 'Radiance', desc: (a) => `Your heals and shields on allies grant them <b>${a ? 26 : 20}%</b> attack speed and 20 on-hit magic damage for 4s.` },
  phoenix: { name: 'Rebirth', desc: (a) => `Lethal damage puts you in stasis for 2s, then revives you at 40% HP. Cooldown <b>${a ? 240 : 300}s</b>.` },
  runeblade: { name: 'Spellblade', desc: (a) => `After casting an ability, your next attack deals <b>${a ? 130 : 100}%</b> base AD bonus physical damage. (1.5s cooldown)` },
  windwalk: { name: 'Windwalk', desc: (a) => `After taking a heavy hit, gain <b>${a ? 45 : 35}%</b> move speed for 2s (6s cooldown).` },
};

let _uid = Date.now() % 1e9;
export const newItemId = () => 'i' + (_uid++).toString(36) + Math.floor(Math.random() * 1e4).toString(36);

export function itemName(it) {
  const fam = FAMILIES[it.fam];
  let n = fam.names[it.tier];
  if (it.asc) n = 'Ascended ' + n; else if (it.emp) n = 'Empowered ' + n;
  return n;
}
export function itemColor(it) { return it.asc ? ASCENDED_COLOR : RARITIES[it.tier].color; }
export const ilvlMult = (ilvl) => 1 + 0.15 * Math.min(ilvl, 30) / 30;

// Computed stats for one item.
export function itemStats(it) {
  const fam = FAMILIES[it.fam], rar = RARITIES[it.tier];
  const keys = Object.keys(fam.stats).sort((a, b) => fam.stats[b] - fam.stats[a]).slice(0, rar.nStats);
  let wsum = 0; for (const k of keys) wsum += fam.stats[k];
  const budget = rar.budget * rar.frac * ilvlMult(it.ilvl) * (it.emp ? EMPOWER_MULT : 1) * (it.asc ? ASCEND_MULT : 1);
  const out = {};
  for (const k of keys) {
    const roll = it.rolls?.[k] ?? 1;
    const v = budget * (fam.stats[k] / wsum) * roll / GOLD[k];
    out[k] = PCT_STATS.has(k) ? Math.round(v * 1000) / 1000 : Math.round(v);
  }
  if (it.minor) for (const k in it.minor) out[k] = (out[k] || 0) + it.minor[k];
  return out;
}

export function itemValue(it) { return Math.round(RARITIES[it.tier].budget * ilvlMult(it.ilvl) * (it.emp ? 1.5 : 1) * (it.asc ? 1.6 : 1)); }
export const sellPrice = (it) => Math.round(itemValue(it) * 0.3);
export const buyPrice = (it) => Math.round(itemValue(it) * 1.15);
export function reforgeCost(it) {
  if (it.tier >= 4) return null;
  const diff = RARITIES[it.tier + 1].budget - RARITIES[it.tier].budget;
  return Math.round(diff * (it.tier === 3 ? 2.5 : 1.6) * ilvlMult(it.ilvl));
}

export function genItem({ fam, tier, ilvl, emp = false, rnd = Math.random }) {
  const f = FAMILIES[fam];
  const rolls = {};
  for (const k of Object.keys(f.stats)) rolls[k] = emp ? 1.08 + rnd() * 0.04 : 0.9 + rnd() * 0.2;
  const it = { id: newItemId(), fam, tier, ilvl, emp, asc: false, rolls };
  if (RARITIES[tier].minor) {
    const k = pick(Object.keys(MINORS), rnd); const [a, b] = MINORS[k];
    const v = a + (b - a) * rnd() * (tier === 3 ? 1 : 0.7);
    it.minor = { [k]: k === 'hpRegen' ? Math.round(v) : Math.round(v * 100) / 100 };
  }
  return it;
}

// Rarity weights per source; legendary weight grows with monster level.
export function rollDrops(source, lv, prefer, rnd = Math.random) {
  const out = [];
  const tbl = {
    normal: { chance: 0.08, n: 1, w: [60, 28, 9, 2.5, 0.12 + 0.05 * lv], emp: 0.02 },
    elite: { chance: 0.45, n: 1, w: [30, 40, 20, 8, 0.6 + 0.2 * lv], emp: 0.06 },
    miniboss: { chance: 1, n: 2, w: [0, 30, 45, 20, 5], emp: 0.06 },
    boss: { chance: 1, n: 3, w: [0, 0, 55, 33, 12], emp: 0.08 },
  }[source];
  if (rnd() > tbl.chance) return out;
  for (let i = 0; i < tbl.n; i++) {
    const tier = weighted(tbl.w.map((w, k) => [k, w]), rnd);
    const fam = prefer && rnd() < 0.7 ? pick(prefer, rnd) : pick(FAMILY_IDS, rnd);
    out.push(genItem({ fam, tier, ilvl: lv, emp: rnd() < tbl.emp, rnd }));
  }
  return out;
}

export function shopStock(level, prefer, seed) {
  const rnd = mulberry32(seed);
  const out = [];
  for (let i = 0; i < 6; i++) {
    const fam = i < 4 ? pick(prefer, rnd) : pick(FAMILY_IDS, rnd);
    out.push(genItem({ fam, tier: i < 3 ? 0 : 1, ilvl: level, rnd }));
  }
  out.push(genItem({ fam: 'boots', tier: level >= 5 ? 1 : 0, ilvl: level, rnd }));
  return out;
}

// Total stats from equipment + list of active legendary passives (unique).
export function equipStats(equip) {
  const s = {}; const passives = {};
  for (const it of equip) {
    if (!it) continue;
    const st = itemStats(it);
    for (const k in st) s[k] = (s[k] || 0) + st[k];
    if (it.tier === 4) {
      const key = FAMILIES[it.fam].leg;
      if (!passives[key] || it.asc) passives[key] = { asc: !!it.asc, slot: equip.indexOf(it) };
    }
  }
  if (passives.eternity) s.critDmg = (s.critDmg || 0) + (passives.eternity.asc ? 0.45 : 0.35);
  if (passives.ruin) s.apPct = (s.apPct || 0) + (passives.ruin.asc ? 0.32 : 0.25);
  if (passives.voidglass) s.mpen = (s.mpen || 0) + (passives.voidglass.asc ? 0.36 : 0.28);
  if (passives.spirit) s.hrecv = (s.hrecv || 0) + (passives.spirit.asc ? 0.32 : 0.25);
  return { stats: s, passives };
}

export const FLASK_CHARGE_COST = [400, 900, 1600];      // 3 -> 6 charges
export const FLASK_POTENCY_COST = [300, 700, 1200, 2000]; // +5% each
