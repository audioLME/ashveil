// Shared, deterministic world: layout, nav grid, brush, water, pathfinding.
// Built identically on host and every client from WORLD_SEED.
import { MAP_N, HALF, WORLD_SEED } from '../config.js';
import { mulberry32, makeNoise, dist, clamp } from '../util.js';

export const BIOMES = {
  haven: { name: 'Haven Sanctuary', safe: true },
  meadow: { name: 'Sunmeadow' },
  thorn: { name: 'Thornwood' },
  mire: { name: 'Mirefen' },
  river: { name: 'Silverrun' },
  grove: { name: 'The Old Grove' },
  rot: { name: 'Rotwood Hollow' },
};
export const BIOME_IDS = Object.keys(BIOMES);

// Clearings. lv = monster level of the camp there.
export const NODES = {
  haven: { x: 0, z: 88, r: 14, type: 'town', biome: 'haven' },
  m1: { x: 0, z: 66, r: 8, lv: 1, biome: 'meadow' },
  m2: { x: -22, z: 60, r: 9, lv: 2, biome: 'meadow' },
  m3: { x: 22, z: 58, r: 9, lv: 2, biome: 'meadow' },
  s1: { x: 0, z: 46, r: 8, type: 'shrine', biome: 'meadow', shrine: 'Meadow Shrine' },
  t1: { x: -42, z: 48, r: 9, lv: 3, biome: 'thorn' },
  t2: { x: -62, z: 30, r: 10, lv: 4, biome: 'thorn' },
  t3: { x: -36, z: 24, r: 9, lv: 4, biome: 'thorn' },
  t4: { x: -70, z: 4, r: 10, lv: 5, biome: 'thorn' },
  f1: { x: 42, z: 46, r: 9, lv: 3, biome: 'mire' },
  f2: { x: 62, z: 28, r: 10, lv: 4, biome: 'mire' },
  f3: { x: 36, z: 24, r: 9, lv: 5, biome: 'mire' },
  f4: { x: 70, z: 4, r: 10, lv: 5, biome: 'mire' },
  tusk: { x: 0, z: 25, r: 11, lv: 6, type: 'miniboss', biome: 'meadow' },
  s2: { x: 0, z: -3, r: 8, type: 'shrine', biome: 'river', shrine: 'Riverstone Shrine' },
  g1: { x: -32, z: -16, r: 10, lv: 6, biome: 'grove' },
  g2: { x: 30, z: -16, r: 10, lv: 6, biome: 'grove' },
  g3: { x: -56, z: -36, r: 10, lv: 7, biome: 'grove' },
  g4: { x: 0, z: -27, r: 10, lv: 7, biome: 'grove' },
  g5: { x: 54, z: -36, r: 10, lv: 7, biome: 'grove' },
  s3: { x: 0, z: -50, r: 8, type: 'shrine', biome: 'grove', shrine: 'Grove Shrine' },
  g6: { x: -30, z: -64, r: 10, lv: 8, biome: 'rot' },
  g7: { x: 30, z: -64, r: 10, lv: 8, biome: 'rot' },
  boss: { x: 0, z: -90, r: 15, lv: 9, type: 'boss', biome: 'rot' },
};

export const LINKS = [
  ['haven', 'm1', 7], ['m1', 'm2'], ['m1', 'm3'], ['m1', 's1'], ['m2', 't1'], ['m3', 'f1'],
  ['s1', 't1'], ['s1', 'f1'], ['s1', 'tusk'], ['t1', 't2'], ['t2', 't3'], ['t3', 'tusk'], ['t2', 't4'],
  ['f1', 'f2'], ['f2', 'f3'], ['f3', 'tusk'], ['f2', 'f4'], ['tusk', 's2'], ['t4', 'g3'], ['f4', 'g5'],
  ['t3', 'g1'], ['f3', 'g2'], ['s2', 'g1'], ['s2', 'g2'], ['s2', 'g4'], ['g1', 'g3'], ['g2', 'g5'],
  ['g4', 's3'], ['g3', 'g6'], ['g5', 'g7'], ['s3', 'g6'], ['s3', 'g7'], ['g6', 'boss', 6], ['g7', 'boss', 6],
];

// Hand-designed camp compositions: [type, count, opts]
export const CAMP_DEFS = {
  m1: [['gloomling', 3]],
  m2: [['boar', 2]],
  m3: [['gloom_alpha', 1], ['gloomling', 3]],
  t1: [['shaman', 1], ['gloomling', 2]],
  t2: [['stalker', 3]],
  t3: [['brute', 1]],
  t4: [['brute', 1], ['shaman', 1]],
  f1: [['bloatcap', 2], ['gloomling', 1]],
  f2: [['shaman', 1], ['bloatcap', 2]],
  f3: [['gloom_alpha', 1], ['gloomling', 4]],
  f4: [['bloatcap', 3]],
  tusk: [['tusk', 1]],
  g1: [['stalker', 2], ['shaman', 1]],
  g2: [['brute', 1], ['gloomling', 2]],
  g3: [['brute', 2]],
  g4: [['gloom_alpha', 1], ['gloomling', 4], ['shaman', 1]],
  g5: [['bloatcap', 2], ['stalker', 2]],
  g6: [['brute', 1], ['shaman', 1], ['stalker', 2]],
  g7: [['shaman', 2], ['boar', 2]],
  boss: [['hollowbark', 1]],
};
const STRAGGLERS = {
  meadow: ['gloomling', 'boar'], thorn: ['gloomling', 'stalker', 'shaman'], mire: ['bloatcap', 'gloomling'],
  river: ['gloomling', 'boar'], grove: ['stalker', 'brute', 'shaman'], rot: ['stalker', 'bloatcap'],
};

export const HAVEN_FOUNTAIN = { x: 0, z: 91 };
export const MERCHANT_POS = { x: -8, z: 84 };

export class World {
  constructor(seed = WORLD_SEED) {
    this.seed = seed;
    this.N = MAP_N;
    const NN = MAP_N * MAP_N;
    this.walk = new Uint8Array(NN);
    this.dyn = new Uint8Array(NN);
    this.brush = new Uint16Array(NN);
    this.water = new Uint8Array(NN);
    this.biome = new Uint8Array(NN);
    this.paths = []; // corridor polylines for the ground painter
    this.props = []; // blocking props inside clearings {type,x,z,r}
    this.brushPatches = [];
    this.shrines = [];
    this.camps = [];
    this.gateCells = [];
    this.noise = makeNoise(seed);
    this.build();
  }

  idx(x, z) {
    const cx = Math.floor(x + HALF), cz = Math.floor(z + HALF);
    if (cx < 0 || cz < 0 || cx >= this.N || cz >= this.N) return -1;
    return cz * this.N + cx;
  }
  cellCenter(i) { return { x: (i % this.N) - HALF + 0.5, z: Math.floor(i / this.N) - HALF + 0.5 }; }
  walkable(x, z) { const i = this.idx(x, z); return i >= 0 && this.walk[i] === 1 && this.dyn[i] === 0; }
  free(x, z, r = 0.4) {
    const k = r * 0.72;
    return this.walkable(x, z) && this.walkable(x + k, z + k) && this.walkable(x - k, z + k) && this.walkable(x + k, z - k) && this.walkable(x - k, z - k);
  }
  brushAt(x, z) { const i = this.idx(x, z); return i >= 0 ? this.brush[i] : 0; }
  waterAt(x, z) { const i = this.idx(x, z); return i >= 0 && this.water[i] === 1; }
  biomeAt(x, z) { const i = this.idx(clamp(x, -HALF, HALF - 1), clamp(z, -HALF, HALF - 1)); return BIOME_IDS[this.biome[i]] || 'meadow'; }
  zoneName(x, z) { return BIOMES[this.biomeAt(x, z)].name; }
  isSafe(x, z) { return dist(x, z, NODES.haven.x, NODES.haven.z) < NODES.haven.r - 1; }
  riverZ(x) { return 9 + Math.sin(x * 0.05) * 2.5; }

  carveCircle(cx, cz, r, wobble = 0) {
    const n = this.noise;
    const R = Math.ceil(r + wobble + 1);
    for (let z = Math.floor(cz - R); z <= cz + R; z++) {
      for (let x = Math.floor(cx - R); x <= cx + R; x++) {
        const i = this.idx(x + 0.5, z + 0.5); if (i < 0) continue;
        const dx = x + 0.5 - cx, dz = z + 0.5 - cz;
        const d = Math.hypot(dx, dz);
        const w = wobble ? n(Math.atan2(dz, dx) * 1.6 + cx * 0.13, cz * 0.13) * wobble : 0;
        if (d < r + w) this.walk[i] = 1;
      }
    }
  }
  setBlockedCircle(cx, cz, r) {
    for (let z = Math.floor(cz - r - 1); z <= cz + r + 1; z++)
      for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
        const i = this.idx(x + 0.5, z + 0.5); if (i < 0) continue;
        if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) < r) this.walk[i] = 0;
      }
  }

  build() {
    const rnd = mulberry32(this.seed);
    const n = this.noise;
    // 1. Clearings
    for (const [id, nd] of Object.entries(NODES)) {
      nd.id = id;
      this.carveCircle(nd.x, nd.z, nd.r, nd.type === 'boss' ? 0 : 1.8);
    }
    // 2. Corridors (curved)
    for (const [a, b, w0] of LINKS) {
      const A = NODES[a], B = NODES[b];
      const w = w0 || 5.4;
      const mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2;
      const len = dist(A.x, A.z, B.x, B.z);
      const px = -(B.z - A.z) / len, pz = (B.x - A.x) / len;
      const off = (rnd() * 2 - 1) * len * 0.18;
      const cx = mx + px * off, cz = mz + pz * off;
      const pts = [];
      const steps = Math.ceil(len * 2);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        const x = u * u * A.x + 2 * u * t * cx + t * t * B.x;
        const z = u * u * A.z + 2 * u * t * cz + t * t * B.z;
        pts.push([x, z]);
        const ww = w / 2 + n(x * 0.15, z * 0.15) * 0.9;
        this.carveCircle(x, z, ww);
      }
      this.paths.push({ a, b, w, pts });
    }
    // 3. River walkway (LoL-style river band)
    for (let x = -52; x <= 52; x += 0.5) this.carveCircle(x, this.riverZ(x), 2.6);
    // 4. Water mask + biome map
    const nodeList = Object.values(NODES);
    for (let i = 0; i < this.N * this.N; i++) {
      const c = this.cellCenter(i);
      if (Math.abs(c.z - this.riverZ(c.x)) < 3.1 && Math.abs(c.x) < 70) this.water[i] = 1;
      let best = 0, bd = 1e9;
      for (let k = 0; k < nodeList.length; k++) {
        const nd = nodeList[k];
        const d = dist(c.x, c.z, nd.x, nd.z) - nd.r * 0.6 + n(c.x * 0.05, c.z * 0.05) * 6;
        if (d < bd) { bd = d; best = k; }
      }
      let b = nodeList[best].biome;
      if (this.water[i]) b = 'river';
      this.biome[i] = BIOME_IDS.indexOf(b);
    }
    // 5. Cover props inside clearings (break line of sight vs ranged monsters)
    for (const nd of nodeList) {
      if (!nd.lv || nd.type === 'boss' || nd.type === 'miniboss') continue;
      const count = nd.r >= 10 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const ang = rnd() * Math.PI * 2, d = nd.r * (0.5 + rnd() * 0.2);
        const x = nd.x + Math.cos(ang) * d, z = nd.z + Math.sin(ang) * d, r = 0.9 + rnd() * 0.6;
        this.setBlockedCircle(x, z, r);
        this.props.push({ type: 'boulder', x, z, r, biome: nd.biome });
      }
    }
    // Boss arena pillars
    const B = NODES.boss;
    for (let k = 0; k < 4; k++) {
      const ang = Math.PI / 4 + k * Math.PI / 2, x = B.x + Math.cos(ang) * 8.5, z = B.z + Math.sin(ang) * 8.5;
      this.setBlockedCircle(x, z, 1.1); this.props.push({ type: 'pillar', x, z, r: 1.1, biome: 'rot' });
    }
    // Town: fountain, merchant stall, houses around the plaza edge
    this.setBlockedCircle(HAVEN_FOUNTAIN.x, HAVEN_FOUNTAIN.z, 1.8);
    this.props.push({ type: 'fountain', x: HAVEN_FOUNTAIN.x, z: HAVEN_FOUNTAIN.z, r: 1.8 });
    this.setBlockedCircle(MERCHANT_POS.x - 1.2, MERCHANT_POS.z - 0.2, 1.0);
    this.props.push({ type: 'stall', x: MERCHANT_POS.x - 1.2, z: MERCHANT_POS.z - 0.2, r: 1 });
    const H = NODES.haven;
    for (let k = 0; k < 7; k++) {
      const ang = -Math.PI * 0.05 + k * (Math.PI * 1.1 / 6); // south half arc
      const x = H.x + Math.cos(ang) * (H.r - 1.5), z = H.z + Math.sin(ang) * (H.r - 1.5) + 2;
      this.setBlockedCircle(x, z, 2.0); this.props.push({ type: 'house', x, z, r: 2, rot: -ang + Math.PI / 2, v: k });
    }
    // 6. Brush patches
    let brushId = 1;
    const addBrush = (x, z, r) => {
      const id = brushId++; let cells = 0;
      for (let zz = Math.floor(z - r - 1); zz <= z + r + 1; zz++)
        for (let xx = Math.floor(x - r - 1); xx <= x + r + 1; xx++) {
          const i = this.idx(xx + 0.5, zz + 0.5); if (i < 0 || !this.walk[i] || this.water[i]) continue;
          const d = Math.hypot(xx + 0.5 - x, zz + 0.5 - z);
          if (d < r + n(xx * 0.4, zz * 0.4) * 0.6) { this.brush[i] = id; cells++; }
        }
      if (cells > 3) this.brushPatches.push({ id, x, z, r });
    };
    for (const p of this.paths) {
      if (p.a === 'haven' || p.b === 'haven') continue;
      if (rnd() < 0.55) {
        const q = p.pts[Math.floor(p.pts.length * (0.35 + rnd() * 0.3))];
        addBrush(q[0] + (rnd() - 0.5) * 2, q[1] + (rnd() - 0.5) * 2, 1.6 + rnd() * 0.8);
      }
    }
    for (const nd of nodeList) {
      if (!nd.lv || nd.type) continue;
      const k = nd.id === 't2' || nd.id === 'g1' || nd.id === 'g5' ? 3 : 1;
      for (let j = 0; j < k; j++) {
        const ang = rnd() * Math.PI * 2;
        addBrush(nd.x + Math.cos(ang) * nd.r * 0.78, nd.z + Math.sin(ang) * nd.r * 0.78, 1.7 + rnd() * 0.7);
      }
    }
    // 7. Shrines
    this.shrines.push({ id: 'haven', name: 'Haven Fountain', x: HAVEN_FOUNTAIN.x, z: HAVEN_FOUNTAIN.z, town: true });
    for (const nd of nodeList) if (nd.type === 'shrine') {
      this.setBlockedCircle(nd.x, nd.z, 0.9);
      this.shrines.push({ id: nd.id, name: nd.shrine, x: nd.x, z: nd.z });
    }
    // 8. Camps (+ stragglers on corridors)
    for (const [id, comp] of Object.entries(CAMP_DEFS)) {
      const nd = NODES[id];
      const members = [];
      let first = true;
      for (const [type, count] of comp) for (let c = 0; c < count; c++) {
        let x = nd.x, z = nd.z;
        if (!first || comp.length > 1 || count > 1) {
          const ang = rnd() * Math.PI * 2, d = first ? 0.5 : 2 + rnd() * 2.2;
          x += Math.cos(ang) * d; z += Math.sin(ang) * d;
        }
        first = false;
        const p = this.nearestWalkable(x, z);
        members.push({ type, x: p.x, z: p.z });
      }
      const elite = nd.lv >= 3 && !nd.type && rnd() < 0.35;
      this.camps.push({ id, x: nd.x, z: nd.z, lv: nd.lv, members, elite, biome: nd.biome, boss: nd.type === 'boss', miniboss: nd.type === 'miniboss' });
    }
    let sid = 0;
    for (const p of this.paths) {
      const A = NODES[p.a], B = NODES[p.b];
      if (!A.lv && !B.lv) continue;
      if (p.a === 'haven' || p.b === 'haven' || A.type === 'boss' || B.type === 'boss') continue;
      if (rnd() > 0.5) continue;
      const lv = Math.max(1, Math.round(((A.lv || B.lv) + (B.lv || A.lv)) / 2));
      const q = p.pts[Math.floor(p.pts.length * (0.4 + rnd() * 0.2))];
      const biome = this.biomeAt(q[0], q[1]);
      const pool = STRAGGLERS[biome] || STRAGGLERS.meadow;
      const cnt = 1 + (rnd() < 0.4 ? 1 : 0);
      const members = [];
      for (let c = 0; c < cnt; c++) {
        const pos = this.nearestWalkable(q[0] + (rnd() - 0.5) * 2, q[1] + (rnd() - 0.5) * 2);
        members.push({ type: pool[Math.floor(rnd() * pool.length)], x: pos.x, z: pos.z });
      }
      this.camps.push({ id: 'st' + (sid++), x: q[0], z: q[1], lv, members, elite: false, biome, straggler: true });
    }
    // 9. Boss fog-gate cells
    for (let i = 0; i < this.N * this.N; i++) {
      if (!this.walk[i]) continue;
      const c = this.cellCenter(i);
      const d = dist(c.x, c.z, B.x, B.z);
      if (d > B.r + 0.4 && d < B.r + 2.4) this.gateCells.push(i);
    }
  }

  setGate(closed) { for (const i of this.gateCells) this.dyn[i] = closed ? 1 : 0; }
  inBossArena(x, z) { return dist(x, z, NODES.boss.x, NODES.boss.z) < NODES.boss.r + 0.3; }

  nearestWalkable(x, z, maxR = 12) {
    if (this.free(x, z, 0.45)) return { x, z };
    for (let r = 1; r <= maxR; r++) {
      let best = null, bd = 1e9;
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const px = x + Math.cos(ang) * r, pz = z + Math.sin(ang) * r;
        if (this.free(px, pz, 0.45)) { const d = dist(px, pz, x, z); if (d < bd) { bd = d; best = { x: px, z: pz }; } }
      }
      if (best) return best;
    }
    return { x, z };
  }

  // Line of sight across walkable cells.
  los(ax, az, bx, bz) {
    const d = dist(ax, az, bx, bz);
    const steps = Math.ceil(d / 0.4);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      if (!this.walkable(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    }
    return true;
  }
  // Wider clearance check used for path smoothing.
  clear(ax, az, bx, bz, r = 0.4) {
    const d = dist(ax, az, bx, bz);
    const steps = Math.ceil(d / 0.35);
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      if (!this.free(ax + (bx - ax) * t, az + (bz - az) * t, r)) return false;
    }
    return true;
  }

  // Grid A* (8-dir, no corner cutting) + string pulling. Returns [[x,z],...] or null.
  findPath(sx, sz, tx, tz, maxNodes = 24000) {
    const N = this.N;
    if (!this.walkable(tx, tz)) { const p = this.nearestWalkable(tx, tz); tx = p.x; tz = p.z; }
    if (this.clear(sx, sz, tx, tz)) return [[tx, tz]];
    const start = this.idx(sx, sz), goal = this.idx(tx, tz);
    if (start < 0 || goal < 0) return null;
    if (!this._g) { this._g = new Float32Array(N * N); this._from = new Int32Array(N * N); this._stamp = new Uint32Array(N * N); this._closed = new Uint32Array(N * N); this._gen = 0; }
    const g = this._g, from = this._from, stamp = this._stamp, closed = this._closed;
    const gen = ++this._gen;
    const gx = goal % N, gz = Math.floor(goal / N);
    const h = (i) => { const dx = Math.abs((i % N) - gx), dz = Math.abs(Math.floor(i / N) - gz); return (dx + dz) + (1.4142 - 2) * Math.min(dx, dz); };
    // binary heap of [f, i]
    const heapF = [], heapI = [];
    const push = (f, i) => { heapF.push(f); heapI.push(i); let k = heapF.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heapF[p] <= heapF[k]) break; [heapF[p], heapF[k]] = [heapF[k], heapF[p]]; [heapI[p], heapI[k]] = [heapI[k], heapI[p]]; k = p; } };
    const pop = () => { const top = heapI[0]; const lf = heapF.pop(), li = heapI.pop(); if (heapF.length) { heapF[0] = lf; heapI[0] = li; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heapF.length && heapF[l] < heapF[m]) m = l; if (r < heapF.length && heapF[r] < heapF[m]) m = r; if (m === k) break; [heapF[m], heapF[k]] = [heapF[k], heapF[m]]; [heapI[m], heapI[k]] = [heapI[k], heapI[m]]; k = m; } } return top; };
    const ok = (i) => this.walk[i] === 1 && this.dyn[i] === 0;
    stamp[start] = gen; g[start] = 0; from[start] = -1; push(h(start), start);
    let expanded = 0, found = false, bestI = start, bestH = h(start);
    while (heapF.length) {
      const cur = pop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      if (cur === goal) { found = true; break; }
      if (++expanded > maxNodes) break;
      const cx = cur % N, cz = Math.floor(cur / N);
      const hc = h(cur); if (hc < bestH) { bestH = hc; bestI = cur; }
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const ni = nz * N + nx;
        if (!ok(ni) || closed[ni] === gen) continue;
        if (dx && dz && (!ok(cz * N + nx) || !ok(nz * N + cx))) continue;
        const ng = g[cur] + (dx && dz ? 1.4142 : 1);
        if (stamp[ni] !== gen || ng < g[ni]) { stamp[ni] = gen; g[ni] = ng; from[ni] = cur; push(ng + h(ni), ni); }
      }
    }
    let end = found ? goal : bestI;
    if (end === start) return null;
    const cells = [];
    for (let c = end; c !== -1; c = from[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => { const p = this.cellCenter(c); return [p.x, p.z]; });
    if (found) pts[pts.length - 1] = [tx, tz];
    // string pulling
    const out = [];
    let ax = sx, az = sz, k = 0;
    while (k < pts.length) {
      let far = k;
      for (let j = pts.length - 1; j > k; j--) { if (this.clear(ax, az, pts[j][0], pts[j][1])) { far = j; break; } }
      out.push(pts[far]); ax = pts[far][0]; az = pts[far][1]; k = far + 1;
    }
    return out;
  }
}
