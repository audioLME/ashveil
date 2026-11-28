// World visuals: painterly terrain + water, Ghibli grass, fluffy instanced forests,
// smooth props, town, boss arena and drifting light shafts.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAP_N, HALF } from '../config.js';
import { mulberry32, clamp, dist, makeNoise } from '../util.js';
import { BIOME_IDS, NODES } from '../sim/world.js';
import { bakeTerrain, makeGroundMaterial, makeWaterMaterial, minimapCanvas, GRASS_TINT } from './terrain.js';
import { Grass } from './grass.js';

export const PAL = {
  haven: { tree: 'round', leaf: [0x3f8a26, 0x4f9a2e, 0x357a22], trunk: 0x5e3e24, rock: 0x8e887c },
  meadow: { tree: 'mix', leaf: [0x2f7a26, 0x3e8a2a, 0x286a20], trunk: 0x4e3420, rock: 0x847f74 },
  thorn: { tree: 'pine', leaf: [0x1e4a22, 0x285a26, 0x1a3e1c], trunk: 0x34241a, rock: 0x6a665c },
  mire: { tree: 'willow', leaf: [0x1e5a48, 0x286a50, 0x1a4a3c], trunk: 0x342c22, rock: 0x5a6058 },
  river: { tree: 'round', leaf: [0x2f7a2c, 0x3e8a34, 0x286a26], trunk: 0x4e3420, rock: 0x88867e },
  grove: { tree: 'ancient', leaf: [0x2c6420, 0x387428, 0x44842e], trunk: 0x42301e, rock: 0x7e7e70 },
  rot: { tree: 'dead', leaf: [0x6a3a7a, 0x5a3a6a, 0x7a4a8a], trunk: 0x302622, rock: 0x544c5a },
};
export const AMBIENCE = {
  haven: { fog: 0xbcd6e0, sky: 0xd8ecff, ground: 0x6a8a48, sun: 0xffeccc, sunI: 2.5, hemiI: 1.25, shaft: 0xfff0c0 },
  meadow: { fog: 0xb2d0d8, sky: 0xd0e8ff, ground: 0x5a7a38, sun: 0xffeac8, sunI: 2.5, hemiI: 1.2, shaft: 0xfff0c0 },
  thorn: { fog: 0x8aa08a, sky: 0xb0c8b8, ground: 0x34482a, sun: 0xffe2b0, sunI: 2.1, hemiI: 1.05, shaft: 0xffe6a8 },
  mire: { fog: 0x7a9e98, sky: 0xa8ccc8, ground: 0x2a4a40, sun: 0xd8f4e8, sunI: 1.9, hemiI: 1.05, shaft: 0xb8fff0 },
  river: { fog: 0xb2d4de, sky: 0xd0e8ff, ground: 0x4a6a48, sun: 0xffeccc, sunI: 2.4, hemiI: 1.2, shaft: 0xfff6d0 },
  grove: { fog: 0x98aa88, sky: 0xc0d6b8, ground: 0x384a28, sun: 0xffe6b0, sunI: 2.2, hemiI: 1.1, shaft: 0xffeab0 },
  rot: { fog: 0x4a3c58, sky: 0x7a6a9a, ground: 0x241a30, sun: 0xd8b8ff, sunI: 1.6, hemiI: 0.95, shaft: 0xd0a8ff },
};

// ---- geometry helpers ---------------------------------------------------------------
const C = (h) => new THREE.Color(h);
function prep(geo, color, opts = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = g.attributes.position, n = pos.count;
  const cols = new Float32Array(n * 3); const c = C(color);
  const y0 = opts.y0 ?? 0, y1 = opts.y1 ?? 1;
  for (let i = 0; i < n; i++) {
    const k = opts.grad ? 0.72 + 0.5 * clamp((pos.getY(i) - y0) / (y1 - y0 || 1), 0, 1) : 1;
    cols[i * 3] = c.r * k; cols[i * 3 + 1] = c.g * k; cols[i * 3 + 2] = c.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
const place = (g, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => { g.scale(sx, sy, sz); g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };

// A puffy blob: displaced icosphere with normals bent toward the canopy centre,
// which is what makes foliage read as soft cotton-ball volumes instead of facets.
function blob(r, cx, cy, cz, canopy, color, noise, soft = 0.6) {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const pos = g.attributes.position; const nrm = g.attributes.normal;
  const cols = new Float32Array(pos.count * 3); const c = C(color);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const d = 1 + (noise(x * 1.7 + cx * 3, z * 1.7 + y * 2.1 + cz * 3) - 0.0) * 0.28;
    x = x / len * r * d; y = y / len * r * d * 0.88; z = z / len * r * d;
    pos.setXYZ(i, x + cx, y + cy, z + cz);
    const ox = x + cx - canopy[0], oy = y + cy - canopy[1], oz = z + cz - canopy[2];
    let nx = x * (1 - soft) + ox * soft, ny = y * (1 - soft) + oy * soft + 0.25, nz = z * (1 - soft) + oz * soft;
    const nl = Math.hypot(nx, ny, nz) || 1; nrm.setXYZ(i, nx / nl, ny / nl, nz / nl);
    // painted shading: darker underneath, lighter crowns
    const k = 0.62 + 0.55 * clamp((y / r + 1) / 2, 0, 1);
    cols[i * 3] = c.r * k; cols[i * 3 + 1] = c.g * k; cols[i * 3 + 2] = c.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.deleteAttribute('uv');
  return g;
}

function treeGeo(kind, leaf, trunk, seed) {
  const rnd = mulberry32(seed); const nz = makeNoise(seed);
  const parts = [];
  const trunkG = (h, r0, r1) => prep(place(new THREE.CylinderGeometry(r1, r0, h, 8), 0, h / 2, 0), trunk, { grad: true, y0: 0, y1: h });
  if (kind === 'round') {
    parts.push(trunkG(1.6, 0.26, 0.16));
    const cc = [0, 2.35, 0];
    parts.push(blob(1.05, 0, 2.3, 0, cc, leaf, nz));
    for (let i = 0; i < 4; i++) { const a = i * 1.57 + rnd(); parts.push(blob(0.7 + rnd() * 0.25, Math.cos(a) * 0.75, 2.1 + rnd() * 0.6, Math.sin(a) * 0.75, cc, leaf, nz)); }
    parts.push(blob(0.7, 0.1, 3.0, 0.1, cc, leaf, nz));
  } else if (kind === 'pine') {
    parts.push(trunkG(1.4, 0.22, 0.14));
    const layers = [[1.15, 1.6, 1.35], [0.9, 1.35, 2.1], [0.62, 1.1, 2.8]];
    for (const [r, h, y] of layers) {
      const g = new THREE.ConeGeometry(r, h, 12, 2);
      g.translate(0, y, 0);
      const pos = g.attributes.position, nrm = g.attributes.normal;
      for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i); const w = nz(x * 2 + y, z * 2) * 0.12; pos.setX(i, x * (1 + w)); pos.setZ(i, z * (1 + w)); const nx = nrm.getX(i), ny = nrm.getY(i) + 0.6, nzz = nrm.getZ(i); const l = Math.hypot(nx, ny, nzz); nrm.setXYZ(i, nx / l, ny / l, nzz / l); }
      parts.push(prep(g, leaf, { grad: true, y0: y - h / 2, y1: y + h / 2 }));
    }
  } else if (kind === 'willow') {
    parts.push(trunkG(2.0, 0.32, 0.2));
    const cc = [0, 2.4, 0];
    for (let i = 0; i < 5; i++) { const a = i * 1.26 + rnd(); parts.push(blob(0.85 + rnd() * 0.3, Math.cos(a) * 0.9, 2.3 + rnd() * 0.4, Math.sin(a) * 0.9, cc, leaf, nz, 0.7)); }
    for (let i = 0; i < 8; i++) { const a = i * 0.8 + rnd(); const g = new THREE.ConeGeometry(0.16, 1.5, 6); g.rotateX(Math.PI); parts.push(prep(place(g, Math.cos(a) * 1.3, 1.6, Math.sin(a) * 1.3), new THREE.Color(leaf).multiplyScalar(0.85).getHex(), { grad: true, y0: 0.85, y1: 2.35 })); }
  } else if (kind === 'ancient') {
    parts.push(trunkG(2.8, 0.7, 0.42));
    for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.4; const g = new THREE.ConeGeometry(0.28, 1.3, 7); parts.push(prep(place(g, Math.cos(a) * 0.62, 0.35, Math.sin(a) * 0.62, 1, 1, 1, Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5), trunk)); }
    const cc = [0, 3.6, 0];
    parts.push(blob(1.6, 0, 3.5, 0, cc, leaf, nz));
    for (let i = 0; i < 6; i++) { const a = i * 1.05 + rnd(); parts.push(blob(0.95 + rnd() * 0.35, Math.cos(a) * 1.35, 3.2 + rnd() * 0.9, Math.sin(a) * 1.35, cc, leaf, nz)); }
  } else if (kind === 'dead') {
    parts.push(trunkG(2.6, 0.28, 0.1));
    for (let i = 0; i < 3; i++) { const a = i * 2.1 + rnd(); const g = new THREE.CylinderGeometry(0.03, 0.08, 1.2, 6); g.translate(0, 0.6, 0); parts.push(prep(place(g, 0, 1.5 + i * 0.35, 0, 1, 1, 1, Math.sin(a) * 0.9, 0, Math.cos(a) * 0.9), trunk)); }
    parts.push(blob(0.45, 0.6, 2.5, 0.1, [0.3, 2.6, 0], leaf, nz));
    parts.push(blob(0.38, -0.5, 2.8, -0.2, [0.3, 2.6, 0], leaf, nz));
  }
  for (const p of parts) { for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color'].includes(k)) p.deleteAttribute(k); }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}
function rockGeo(color, seed, moss) {
  const nz = makeNoise(seed);
  let g = new THREE.IcosahedronGeometry(1, 2);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i); const d = 1 + nz(x * 1.3 + 4, z * 1.3 + y) * 0.35; pos.setXYZ(i, x * d, Math.max(-0.3, y * d * 0.62), z * d); }
  g.computeVertexNormals();
  const nrm = g.attributes.normal, cols = new Float32Array(pos.count * 3), c = C(color), m = C(moss);
  for (let i = 0; i < pos.count; i++) { const up = clamp((nrm.getY(i) - 0.55) * 2.0, 0, 1) * 0.85; const k = 0.55 + 0.3 * clamp(pos.getY(i) + 0.3, 0, 1); cols[i * 3] = (c.r + (m.r * 0.8 - c.r) * up) * k; cols[i * 3 + 1] = (c.g + (m.g * 0.8 - c.g) * up) * k; cols[i * 3 + 2] = (c.b + (m.b * 0.8 - c.b) * up) * k; }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.translate(0, 0.25, 0);
  return g.toNonIndexed();
}
function flowerGeo() { return mergeGeometries([prep(place(new THREE.CylinderGeometry(0.015, 0.015, 0.32, 4), 0, 0.16, 0), 0x4a8a3a), prep(place(new THREE.SphereGeometry(0.075, 8, 6), 0, 0.34, 0, 1, 0.7, 1), 0xffffff)]); }
function mushGeo() { return mergeGeometries([prep(place(new THREE.CylinderGeometry(0.04, 0.06, 0.3, 6), 0, 0.15, 0), 0xffffff), prep(place(new THREE.SphereGeometry(0.16, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.28, 0), 0xffffff)]); }
function pillarGeo(broken) { return mergeGeometries([prep(place(new THREE.CylinderGeometry(0.45, 0.5, broken ? 1.4 : 3, 12), 0, broken ? 0.7 : 1.5, 0), 0x8a8478, { grad: true, y0: 0, y1: 3 }), prep(place(new THREE.BoxGeometry(1.2, 0.3, 1.2), 0, 0.15, 0), 0x7a7468)].concat(broken ? [] : [prep(place(new THREE.BoxGeometry(1.2, 0.3, 1.2), 0, 3.1, 0), 0x7a7468)])); }

// Canopy wind sway for instanced foliage (applied above trunk height).
function addSway(mat, uniforms) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 rootXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
          float sw = max(0.0, position.y - 1.3);
          float ph = rootXZ.x * 0.37 + rootXZ.y * 0.23;
          transformed.x += sin(uTime * 1.1 + ph) * 0.045 * sw;
          transformed.z += cos(uTime * 0.9 + ph * 1.3) * 0.035 * sw;
        #endif`);
  };
}

class Scatter {
  constructor() { this.types = new Map(); this.chunks = 10; }
  type(key, geo, mat, shadow = true) { if (!this.types.has(key)) this.types.set(key, { geo, mat, shadow, buckets: new Map() }); return key; }
  add(key, x, y, z, s, ry, color, sy) {
    const t = this.types.get(key);
    const cs = MAP_N / this.chunks;
    const ci = clamp(Math.floor((x + HALF) / cs), 0, this.chunks - 1) + clamp(Math.floor((z + HALF) / cs), 0, this.chunks - 1) * this.chunks;
    let b = t.buckets.get(ci); if (!b) { b = []; t.buckets.set(ci, b); }
    b.push([x, y, z, s, ry, color, sy ?? s]);
  }
  build(scene) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const t of this.types.values()) for (const b of t.buckets.values()) {
      const im = new THREE.InstancedMesh(t.geo, t.mat, b.length);
      b.forEach((e, i) => {
        p.set(e[0], e[1], e[2]); q.setFromAxisAngle(up, e[4]); sc.set(e[3], e[6], e[3]);
        m4.compose(p, q, sc); im.setMatrixAt(i, m4);
        if (e[5] != null) { if (e[5] instanceof THREE.Color) col.copy(e[5]); else col.set(e[5]); im.setColorAt(i, col); }
      });
      im.castShadow = t.shadow; im.receiveShadow = true;
      im.computeBoundingSphere();
      scene.add(im);
    }
  }
}

function distanceField(world) {
  const N = MAP_N, NN = N * N; const d = new Int16Array(NN).fill(999);
  const q = new Int32Array(NN); let h = 0, t = 0;
  for (let i = 0; i < NN; i++) if (world.walk[i]) { d[i] = 0; q[t++] = i; }
  while (h < t) {
    const i = q[h++]; const x = i % N, z = (i / N) | 0; const nd = d[i] + 1;
    if (nd > 30) continue;
    if (x > 0 && d[i - 1] > nd) { d[i - 1] = nd; q[t++] = i - 1; }
    if (x < N - 1 && d[i + 1] > nd) { d[i + 1] = nd; q[t++] = i + 1; }
    if (z > 0 && d[i - N] > nd) { d[i - N] = nd; q[t++] = i - N; }
    if (z < N - 1 && d[i + N] > nd) { d[i + N] = nd; q[t++] = i + N; }
  }
  return d;
}

// ---- light shafts (soft god rays drifting through clearings) ---------------------------
const SHAFT_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SHAFT_FS = `varying vec2 vUv; uniform vec3 uColor; uniform float uAlpha; uniform float uTime; uniform float uSeed;
  float h(float n){ return fract(sin(n) * 43758.5453); }
  float n1(float x){ float i = floor(x), f = fract(x); return mix(h(i), h(i + 1.0), f * f * (3.0 - 2.0 * f)); }
  void main(){
    float edge = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
    float vert = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
    float streak = 0.55 + 0.45 * n1(vUv.x * 7.0 + uSeed + uTime * 0.15);
    gl_FragColor = vec4(uColor, edge * vert * streak * uAlpha);
  }`;

export class WorldView {
  constructor(world, scene, settings = {}) {
    this.world = world; this.scene = scene; this.settings = settings;
    this.uniforms = { uTime: { value: 0 } };
    this.gateFx = null;
    this.build();
  }
  build() {
    const world = this.world, scene = this.scene;
    const rnd = mulberry32(world.seed + 99);
    // terrain + water
    this.tex = bakeTerrain(world);
    this.groundCanvas = minimapCanvas(this.tex, 220);
    this.groundMat = makeGroundMaterial(this.tex);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(MAP_N, MAP_N).rotateX(-Math.PI / 2), this.groundMat);
    ground.receiveShadow = true; scene.add(ground);
    this.waterMat = makeWaterMaterial(this.tex);
    this.waterMat.uniforms.tMat.value = this.tex.mat; this.waterMat.uniforms.tCol.value = this.tex.col; this.waterMat.uniforms.tMacro.value = this.tex.macro;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(MAP_N, MAP_N).rotateX(-Math.PI / 2), this.waterMat);
    water.position.y = 0.07; water.renderOrder = 2; scene.add(water);
    // grass
    this.grass = new Grass(world, this.tex, scene);
    this.grass.build(this.settings.grass ?? 3);

    // forests & props
    const sc = new Scatter();
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.9 });
    addSway(leafMat, this.uniforms);
    const plainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const treeKeys = {};
    let seed = 1;
    for (const b of Object.keys(PAL)) {
      const p = PAL[b];
      const kinds = p.tree === 'mix' ? ['pine', 'round'] : [p.tree];
      treeKeys[b] = [];
      for (const kind of kinds) for (let v = 0; v < 2; v++) {
        const key = `tree_${b}_${kind}_${v}`;
        sc.type(key, treeGeo(kind, p.leaf[v], p.trunk, seed++), leafMat);
        treeKeys[b].push(key);
      }
      const g = GRASS_TINT[b] || GRASS_TINT.meadow;
      sc.type(`rock_${b}`, rockGeo(p.rock, seed++, new THREE.Color(g[0], g[1], g[2]).getHex()), plainMat);
    }
    sc.type('flower', flowerGeo(), plainMat, false);
    sc.type('mush', mushGeo(), glowMat, false);
    sc.type('pillar', pillarGeo(false), plainMat);
    sc.type('bpillar', pillarGeo(true), plainMat);
    const df = distanceField(world);
    const N = MAP_N;
    const propMask = new Uint8Array(N * N);
    const maskCircle = (x, z, r) => { for (let zz = Math.floor(z - r - 1); zz <= z + r + 1; zz++) for (let xx = Math.floor(x - r - 1); xx <= x + r + 1; xx++) { const i = world.idx(xx + 0.5, zz + 0.5); if (i >= 0 && Math.hypot(xx + 0.5 - x, zz + 0.5 - z) < r + 0.8) propMask[i] = 1; } };
    for (const pr of world.props) maskCircle(pr.x, pr.z, pr.r);
    for (const s of world.shrines) maskCircle(s.x, s.z, 1.5);
    const flowerCols = [new THREE.Color(1.2, 1.0, 0.35), new THREE.Color(1.2, 0.55, 0.8), new THREE.Color(1.15, 1.15, 1.15), new THREE.Color(0.75, 0.6, 1.2)];
    const cpu = this.tex.cpu;
    for (let i = 0; i < N * N; i++) {
      if (propMask[i]) continue;
      const c = world.cellCenter(i);
      const b = BIOME_IDS[world.biome[i]];
      const x = c.x + (rnd() - 0.5) * 0.9, z = c.z + (rnd() - 0.5) * 0.9;
      if (!world.walk[i]) {
        const d = df[i];
        if (Math.abs(c.x) > HALF - 1 || Math.abs(c.z) > HALF - 1) continue;
        if (world.water[i]) { if (rnd() < 0.06) sc.add(`rock_${b}`, x, -0.15, z, 0.6 + rnd() * 0.7, rnd() * 6, null); continue; }
        const prob = d <= 2 ? 0.4 : d <= 6 ? 0.2 : 0.055;
        if (rnd() < prob) {
          const keys = treeKeys[b] || treeKeys.meadow;
          const s = (0.85 + rnd() * 0.45) * (d > 6 ? 1.35 : 1) * (b === 'grove' ? 1.15 : 1);
          sc.add(keys[Math.floor(rnd() * keys.length)], x, 0, z, s, rnd() * 6.28, new THREE.Color().setScalar(0.88 + rnd() * 0.24), s * (0.9 + rnd() * 0.25));
        } else if (d <= 2 && rnd() < 0.07) sc.add(`rock_${b}`, x, -0.1, z, 0.45 + rnd() * 0.6, rnd() * 6, new THREE.Color().setScalar(0.9 + rnd() * 0.2));
        else if (b === 'grove' && d <= 3 && rnd() < 0.015) sc.add(rnd() < 0.5 ? 'pillar' : 'bpillar', x, 0, z, 0.9, rnd() * 6, null);
      } else {
        if (world.water[i] || cpu.stone[i] > 0.4 || cpu.water[i] > 0.1) continue;
        if ((b === 'meadow' || b === 'haven' || b === 'river') && cpu.dirt[i] < 0.3 && rnd() < 0.045) sc.add('flower', x, 0, z, 1 + rnd() * 0.6, rnd() * 6, flowerCols[Math.floor(rnd() * 4)]);
        if (b === 'mire' && rnd() < 0.03) sc.add('mush', x, 0, z, 0.8 + rnd() * 1.2, rnd() * 6, new THREE.Color(0.3, 1.6, 1.3));
        if (b === 'rot' && rnd() < 0.03) sc.add('mush', x, 0, z, 0.8 + rnd() * 1.2, rnd() * 6, new THREE.Color(1.3, 0.4, 1.8));
        if (rnd() < 0.005 && df[i] === 0) sc.add(`rock_${b}`, x, -0.15, z, 0.22 + rnd() * 0.3, rnd() * 6, null);
      }
    }
    for (const pr of world.props) {
      if (pr.type === 'boulder') { const b = pr.biome || 'meadow'; for (let k = 0; k < 3; k++) sc.add(`rock_${b}`, pr.x + (rnd() - 0.5) * pr.r, -0.1, pr.z + (rnd() - 0.5) * pr.r, pr.r * (0.7 + rnd() * 0.5), rnd() * 6, null); }
      if (pr.type === 'pillar') sc.add('pillar', pr.x, 0, pr.z, 1.2, rnd() * 6, C(0x8a7a9a));
    }
    sc.build(scene);
    this.buildTown();
    this.buildArena();
    this.buildShafts();
  }

  buildTown() {
    const scene = this.scene;
    const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });
    const wall = [M(0xf0e4c8), M(0xe4d4b4), M(0xd8c8a6)], roof = [M(0xb04a36), M(0x4a6aa8), M(0x8a5a32)], wood = M(0x6b4a2e);
    for (const pr of this.world.props) {
      if (pr.type === 'house') {
        const g = new THREE.Group(); g.position.set(pr.x, 0, pr.z); g.rotation.y = pr.rot || 0;
        const w = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 2.8), wall[pr.v % 3]); w.position.y = 1.2; w.castShadow = w.receiveShadow = true; g.add(w);
        for (const s of [-1, 1]) { const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.4, 0.16), wood); beam.position.set(s * 1.55, 1.2, 1.36); g.add(beam); }
        const r = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.9, 4, 1), roof[pr.v % 3]); r.position.y = 3.35; r.rotation.y = Math.PI / 4; r.scale.z = 0.9; r.castShadow = true; g.add(r);
        const d = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.3, 0.1), wood); d.position.set(0, 0.65, 1.42); g.add(d);
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.2, 0.6), toneMapped: false })); win.position.set(0.95, 1.5, 1.42); g.add(win);
        scene.add(g);
      }
      if (pr.type === 'stall') {
        const g = new THREE.Group(); g.position.set(pr.x, 0, pr.z);
        for (const [x, z] of [[-1, -0.7], [1, -0.7], [-1, 0.7], [1, 0.7]]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 8), wood); p.position.set(x, 1.1, z); p.castShadow = true; g.add(p); }
        const cloth = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 1.8), M(0xb0304e)); cloth.position.y = 2.25; cloth.rotation.x = 0.1; cloth.castShadow = true; g.add(cloth);
        const tbl = new THREE.Mesh(new THREE.BoxGeometry(2, 0.8, 1), wood); tbl.position.y = 0.4; tbl.castShadow = true; g.add(tbl);
        for (let i = 0; i < 4; i++) { const c = [0xffd76a, 0x6fd8ff, 0xff6a9a, 0x9aff6a][i]; const it = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), M(c, { emissive: c, emissiveIntensity: 0.8 })); it.position.set(-0.7 + i * 0.45, 0.95, 0); g.add(it); }
        scene.add(g);
      }
      if (pr.type === 'fountain') {
        const g = new THREE.Group(); g.position.set(pr.x, 0, pr.z);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.2, 0.6, 32), M(0xc8c0b0)); base.position.y = 0.3; base.receiveShadow = base.castShadow = true; g.add(base);
        const water = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.1, 32), new THREE.MeshStandardMaterial({ color: 0x5ac8e8, emissive: 0x2a98c8, emissiveIntensity: 0.6, roughness: 0.1 })); water.position.y = 0.58; g.add(water);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 2.6, 16), M(0xd6cec0)); col.position.y = 1.6; col.castShadow = true; g.add(col);
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.5, 0.35, 24), M(0xc8c0b0)); bowl.position.y = 2.8; g.add(bowl);
        scene.add(g);
      }
    }
    const H = NODES.haven;
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 + 0.3; const x = H.x + Math.cos(a) * 9.5, z = H.z + 2 + Math.sin(a) * 9.5;
      if (!this.world.walkable(x, z)) continue;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 8), wood); post.position.set(x, 1.3, z); post.castShadow = true; scene.add(post);
      const lan = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.5, 0.6), toneMapped: false })); lan.position.set(x, 2.7, z); scene.add(lan);
    }
    const tl = new THREE.PointLight(0xffc88a, 7, 24, 1.5); tl.position.set(H.x, 5, H.z + 2); scene.add(tl);
  }

  buildArena() {
    const B = NODES.boss;
    const ring = new THREE.Mesh(new THREE.RingGeometry(10.8, 11.2, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.4, 1.8), toneMapped: false, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.position.set(B.x, 0.05, B.z); this.scene.add(ring);
    this.arenaRing = ring;
    const cells = this.world.gateCells.map((i) => this.world.cellCenter(i));
    const g = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.1, 3.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.6, 2.0), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), Math.max(1, cells.length));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    cells.forEach((c, i) => { const a = Math.atan2(c.x - B.x, c.z - B.z) + Math.PI / 2; q.setFromAxisAngle(up, a); m4.compose(new THREE.Vector3(c.x, 1.6, c.z), q, new THREE.Vector3(1, 1, 1)); g.setMatrixAt(i, m4); });
    g.visible = false; g.computeBoundingSphere(); this.scene.add(g); this.gateFx = g;
  }

  buildShafts() {
    this.shafts = [];
    const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
        uniforms: { uColor: { value: new THREE.Color(1, 0.95, 0.75) }, uAlpha: { value: 0 }, uTime: this.uniforms.uTime, uSeed: { value: Math.random() * 100 } } });
      const g = new THREE.Group();
      const a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat); b.rotation.y = Math.PI / 2;
      g.add(a, b); g.visible = false; this.scene.add(g);
      this.shafts.push({ g, mat, life: 0, max: 1, x: 0, z: 0 });
    }
    this.shaftsOn = this.settings.lightShafts !== false;
  }
  setLightShafts(on) { this.shaftsOn = on; if (!on) for (const s of this.shafts) s.g.visible = false; }
  setGrassDensity(d) { this.grass.build(d); }
  setGate(closed) { if (this.gateFx) this.gateFx.visible = closed; }

  update(dt, t, focus, pushers, sun) {
    this.uniforms.uTime.value = t;
    this.groundMat.userData.uniforms.uTime.value = t;
    this.waterMat.uniforms.uTime.value = t;
    this.grass.update(t, pushers || [], sun?.dir, sun?.color);
    if (this.arenaRing) this.arenaRing.material.opacity = 0.5 + Math.sin(t * 1.5) * 0.2;
    if (this.gateFx && this.gateFx.visible) this.gateFx.material.opacity = 0.45 + Math.sin(t * 8) * 0.1;
    if (this.shaftsOn && focus) this.updateShafts(dt, focus, sun);
  }
  updateShafts(dt, focus, sun) {
    const w = this.world;
    for (const s of this.shafts) {
      s.life += dt;
      if (s.life >= s.max || !s.g.visible) {
        // respawn in a walkable spot near the player, preferring forest edges
        let ok = false;
        for (let k = 0; k < 8 && !ok; k++) {
          const x = focus.x + (Math.random() - 0.5) * 34, z = focus.z - 3 + (Math.random() - 0.5) * 26;
          if (w.walkable(x, z) && !w.isSafe(x, z)) { s.x = x; s.z = z; ok = true; }
        }
        s.g.visible = ok; s.life = 0; s.max = 7 + Math.random() * 7;
        const biome = w.biomeAt(s.x, s.z);
        s.mat.uniforms.uColor.value.set(AMBIENCE[biome]?.shaft ?? 0xfff0c0);
        const wdt = 1.2 + Math.random() * 2.2, h = 11 + Math.random() * 5;
        s.g.scale.set(wdt, h, wdt);
        s.g.position.set(s.x, 0, s.z);
        if (sun) { const d = sun.dir; s.g.rotation.set(0, Math.atan2(d.x, d.z), 0); s.g.rotateX(-Math.acos(clamp(d.y, -1, 1)) * 0.55); }
      }
      const k = s.life / s.max;
      s.mat.uniforms.uAlpha.value = Math.sin(Math.min(1, k) * Math.PI) * 0.16;
    }
  }
}
