// Builds the visual world from the shared World data: painted ground texture,
// biome-specific instanced forests and props, water, brush, town and boss arena.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAP_N, HALF } from '../config.js';
import { mulberry32, clamp, lerp, dist, makeNoise } from '../util.js';
import { BIOME_IDS, NODES, HAVEN_FOUNTAIN, MERCHANT_POS } from '../sim/world.js';

export const PAL = {
  haven: { g: 0x7fae5a, g2: 0x8cba62, b: 0x3e5a2a, dirt: 0xb39a6e, tree: 'round', leaf: [0x5a9a3a, 0x6aae4a, 0x4a8a32], trunk: 0x6b4a2e, tuft: 0x86c056, rock: 0x9a958a },
  meadow: { g: 0x6fa24a, g2: 0x86b85a, b: 0x2e4a22, dirt: 0xa08458, tree: 'mix', leaf: [0x3e7a32, 0x4a8a3a, 0x2e6a2a], trunk: 0x5a3e26, tuft: 0x8ac45a, rock: 0x8a8a7e },
  thorn: { g: 0x4e6a32, g2: 0x5e7a3a, b: 0x1e2a16, dirt: 0x6a5238, tree: 'pine', leaf: [0x2a4a26, 0x34562a, 0x22401e], trunk: 0x3a2a1e, tuft: 0x5a7a3a, rock: 0x6e6a60 },
  mire: { g: 0x4a6a52, g2: 0x3e5e4a, b: 0x1a2a26, dirt: 0x4e4a3a, tree: 'willow', leaf: [0x2e5a4a, 0x3a6a52, 0x264a3e], trunk: 0x3a3226, tuft: 0x4a7a5a, rock: 0x5e6460 },
  river: { g: 0x5a8a4a, g2: 0x6a9a52, b: 0x2a4a2a, dirt: 0x8a8068, tree: 'round', leaf: [0x3e7a3a, 0x4a8a42, 0x2e6a32], trunk: 0x5a3e26, tuft: 0x7aba5a, rock: 0x8a8a84 },
  grove: { g: 0x5a7a3a, g2: 0x6a8a42, b: 0x22301a, dirt: 0x7a6a4a, tree: 'ancient', leaf: [0x3a6a2a, 0x4a7a32, 0x5a8a3a], trunk: 0x4a3626, tuft: 0x6a9a4a, rock: 0x8a8a7a },
  rot: { g: 0x4a3e4a, g2: 0x3e3242, b: 0x1a141e, dirt: 0x3a3030, tree: 'dead', leaf: [0x5a2a6a, 0x4a2a5a, 0x6a3a7a], trunk: 0x2e2420, tuft: 0x5a3e6a, rock: 0x4a4450 },
};
export const AMBIENCE = {
  haven: { fog: 0xa8c8d8, sky: 0xcfe6ff, ground: 0x5a7a3a, sun: 0xfff0d6, sunI: 2.4, hemiI: 1.15 },
  meadow: { fog: 0x9ec0c8, sky: 0xc8e2ff, ground: 0x4a6a2a, sun: 0xfff0d0, sunI: 2.4, hemiI: 1.1 },
  thorn: { fog: 0x6a7a62, sky: 0x9fb8a8, ground: 0x2a3a1e, sun: 0xffe2b8, sunI: 1.9, hemiI: 0.95 },
  mire: { fog: 0x5a7a72, sky: 0x8ab0a8, ground: 0x1e3a32, sun: 0xd8f0e0, sunI: 1.7, hemiI: 0.95 },
  river: { fog: 0x9ec4d0, sky: 0xc8e2ff, ground: 0x3a5a3a, sun: 0xfff0d6, sunI: 2.3, hemiI: 1.1 },
  grove: { fog: 0x7a8a6a, sky: 0xb0c8a8, ground: 0x2e3a1e, sun: 0xffe6b0, sunI: 2.0, hemiI: 1.0 },
  rot: { fog: 0x3a2e44, sky: 0x6a5a8a, ground: 0x1e1628, sun: 0xd8b8ff, sunI: 1.4, hemiI: 0.85 },
};

const C = (h) => new THREE.Color(h);

// ---- geometry helpers with vertex colors -------------------------------------------
function colored(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const n = g.attributes.position.count; const c = new THREE.Color(hex);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
const T = (g, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => { g.scale(sx, sy, sz); g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };

function treeGeo(kind, leaf, trunk) {
  const parts = [];
  if (kind === 'pine') {
    parts.push(T(colored(new THREE.CylinderGeometry(0.14, 0.22, 1.2, 5), trunk), 0, 0.6, 0));
    parts.push(T(colored(new THREE.ConeGeometry(1.15, 1.7, 7), leaf), 0, 1.6, 0));
    parts.push(T(colored(new THREE.ConeGeometry(0.9, 1.4, 7), new THREE.Color(leaf).multiplyScalar(1.1).getHex()), 0, 2.35, 0));
    parts.push(T(colored(new THREE.ConeGeometry(0.6, 1.1, 7), new THREE.Color(leaf).multiplyScalar(1.2).getHex()), 0, 3.0, 0));
  } else if (kind === 'round') {
    parts.push(T(colored(new THREE.CylinderGeometry(0.16, 0.25, 1.5, 6), trunk), 0, 0.75, 0));
    parts.push(T(colored(new THREE.IcosahedronGeometry(1.15, 0), leaf), 0, 2.2, 0, 1, 0.85, 1));
    parts.push(T(colored(new THREE.IcosahedronGeometry(0.75, 0), new THREE.Color(leaf).multiplyScalar(1.15).getHex()), 0.5, 2.7, 0.2));
  } else if (kind === 'willow') {
    parts.push(T(colored(new THREE.CylinderGeometry(0.18, 0.3, 1.8, 6), trunk), 0, 0.9, 0, 1, 1, 1, 0, 0, 0.12));
    parts.push(T(colored(new THREE.IcosahedronGeometry(1.4, 0), leaf), 0.2, 2.3, 0, 1.2, 0.55, 1.2));
    for (let i = 0; i < 6; i++) { const a = i * 1.05; parts.push(T(colored(new THREE.ConeGeometry(0.25, 1.4, 4), new THREE.Color(leaf).multiplyScalar(0.9).getHex()), Math.cos(a) * 1.1 + 0.2, 1.6, Math.sin(a) * 1.1, 1, 1, 1, Math.PI)); }
  } else if (kind === 'ancient') {
    parts.push(T(colored(new THREE.CylinderGeometry(0.4, 0.65, 2.6, 7), trunk), 0, 1.3, 0));
    for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.4; parts.push(T(colored(new THREE.ConeGeometry(0.25, 1.2, 4), trunk), Math.cos(a) * 0.6, 0.3, Math.sin(a) * 0.6, 1, 1, 1, 0, 0, 0)); }
    parts.push(T(colored(new THREE.IcosahedronGeometry(1.7, 0), leaf), 0, 3.4, 0, 1, 0.75, 1));
    parts.push(T(colored(new THREE.IcosahedronGeometry(1.1, 0), new THREE.Color(leaf).multiplyScalar(1.15).getHex()), 0.8, 3.9, -0.4));
  } else if (kind === 'dead') {
    parts.push(T(colored(new THREE.CylinderGeometry(0.1, 0.26, 2.6, 5), trunk), 0, 1.3, 0));
    parts.push(T(colored(new THREE.CylinderGeometry(0.04, 0.08, 1.2, 4), trunk), 0.35, 2.0, 0, 1, 1, 1, 0, 0, -0.9));
    parts.push(T(colored(new THREE.CylinderGeometry(0.03, 0.07, 1.0, 4), trunk), -0.3, 2.3, 0.1, 1, 1, 1, 0.3, 0, 0.8));
    parts.push(T(colored(new THREE.IcosahedronGeometry(0.5, 0), leaf), 0.75, 2.5, 0, 1, 0.6, 1));
  }
  return mergeGeometries(parts);
}
function rockGeo(hex) { return T(colored(new THREE.DodecahedronGeometry(1, 0), hex), 0, 0.35, 0, 1, 0.65, 1); }
function tuftGeo(n = 3, h = 0.45) {
  const parts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; parts.push(T(colored(new THREE.ConeGeometry(0.06, h, 3), 0xffffff), Math.cos(a) * 0.08, h / 2, Math.sin(a) * 0.08, 1, 1, 1, Math.sin(a) * 0.25, 0, Math.cos(a) * 0.25)); }
  return mergeGeometries(parts);
}
function flowerGeo() { return mergeGeometries([T(colored(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 3), 0x4a8a3a), 0, 0.15, 0), T(colored(new THREE.IcosahedronGeometry(0.07, 0), 0xffffff), 0, 0.32, 0)]); }
function mushGeo() { return mergeGeometries([T(colored(new THREE.CylinderGeometry(0.04, 0.06, 0.3, 5), 0xffffff), 0, 0.15, 0), T(colored(new THREE.SphereGeometry(0.16, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2), 0xffffff), 0, 0.28, 0)]); }
function pillarGeo() { return mergeGeometries([T(colored(new THREE.CylinderGeometry(0.45, 0.5, 3, 8), 0x8a8478), 0, 1.5, 0), T(colored(new THREE.BoxGeometry(1.2, 0.3, 1.2), 0x7a7468), 0, 3.1, 0), T(colored(new THREE.BoxGeometry(1.2, 0.3, 1.2), 0x7a7468), 0, 0.15, 0)]); }
function brokenPillarGeo() { return mergeGeometries([T(colored(new THREE.CylinderGeometry(0.45, 0.5, 1.4, 8), 0x8a8478), 0, 0.7, 0), T(colored(new THREE.BoxGeometry(1.2, 0.3, 1.2), 0x7a7468), 0, 0.15, 0)]); }

// Collects instance transforms per (type, chunk) so the GPU can frustum-cull chunks.
class Scatter {
  constructor() { this.types = new Map(); this.chunks = 5; }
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

// ---- ground texture ------------------------------------------------------------
function blur(src, N, rad) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let z = 0; z < N; z++) { let acc = 0, cnt = 0; for (let x = -rad; x < N + rad; x++) { if (x + rad < N) { acc += src[z * N + x + rad]; cnt++; } if (x - rad - 1 >= 0) { acc -= src[z * N + x - rad - 1]; cnt--; } if (x >= 0 && x < N) tmp[z * N + x] = acc / cnt; } }
  for (let x = 0; x < N; x++) { let acc = 0, cnt = 0; for (let z = -rad; z < N + rad; z++) { if (z + rad < N) { acc += tmp[(z + rad) * N + x]; cnt++; } if (z - rad - 1 >= 0) { acc -= tmp[(z - rad - 1) * N + x]; cnt--; } if (z >= 0 && z < N) out[z * N + x] = acc / cnt; } }
  return out;
}
function sampler(arr, N) {
  return (x, z) => { // world coords -> bilinear
    const fx = clamp(x + HALF - 0.5, 0, N - 1.001), fz = clamp(z + HALF - 0.5, 0, N - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const a = arr[iz * N + ix], b = arr[iz * N + ix + 1], c = arr[(iz + 1) * N + ix], d = arr[(iz + 1) * N + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
}

export function paintGround(world, size = 1536) {
  const N = MAP_N, NN = N * N;
  const walkF = new Float32Array(NN), waterF = new Float32Array(NN), pathF = new Float32Array(NN);
  const gr = new Float32Array(NN), gg = new Float32Array(NN), gb = new Float32Array(NN);
  const br = new Float32Array(NN), bg = new Float32Array(NN), bb = new Float32Array(NN);
  const dr = new Float32Array(NN), dg = new Float32Array(NN), db = new Float32Array(NN);
  for (let i = 0; i < NN; i++) {
    walkF[i] = world.walk[i]; waterF[i] = world.water[i];
    const pal = PAL[BIOME_IDS[world.biome[i]]] || PAL.meadow;
    const g = C(pal.g), b = C(pal.b), d = C(pal.dirt);
    gr[i] = g.r; gg[i] = g.g; gb[i] = g.b; br[i] = b.r; bg[i] = b.g; bb[i] = b.b; dr[i] = d.r; dg[i] = d.g; db[i] = d.b;
  }
  for (const p of world.paths) for (const [x, z] of p.pts) {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const i = world.idx(x + dx, z + dz); if (i < 0) continue;
      const d = Math.hypot(dx, dz); pathF[i] = Math.max(pathF[i], clamp(1 - d / 2.4, 0, 1));
    }
  }
  const S = (a, r) => sampler(blur(a, N, r), N);
  const sWalk = S(walkF, 1), sWater = S(waterF, 1), sPath = S(pathF, 1);
  const sgr = S(gr, 4), sgg = S(gg, 4), sgb = S(gb, 4), sbr = S(br, 4), sbg = S(bg, 4), sbb = S(bb, 4), sdr = S(dr, 4), sdg = S(dg, 4), sdb = S(db, 4);
  const n = makeNoise(world.seed + 11);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d'); const img = ctx.createImageData(size, size); const D = img.data;
  const k = MAP_N / size;
  const H = NODES.haven, BOSS = NODES.boss;
  for (let py = 0; py < size; py++) {
    const z = py * k - HALF;
    for (let px = 0; px < size; px++) {
      const x = px * k - HALF;
      const w = sWalk(x, z);
      const t = clamp((w - 0.25) / 0.5, 0, 1);
      const n1 = n.fbm(x * 0.18, z * 0.18, 3), n2 = n(x * 1.3, z * 1.3);
      let r = lerp(sbr(x, z), sgr(x, z), t), g = lerp(sbg(x, z), sgg(x, z), t), b = lerp(sbb(x, z), sgb(x, z), t);
      // grass variation (lighter patches)
      const v = 0.92 + n1 * 0.22 + n2 * 0.05;
      r *= v; g *= v * (1 + n1 * 0.05); b *= v;
      // dirt paths
      const pth = sPath(x, z) * t;
      const pm = clamp((pth + n(x * 0.5, z * 0.5) * 0.25 - 0.45) * 2.5, 0, 1);
      if (pm > 0) { r = lerp(r, sdr(x, z) * (0.95 + n2 * 0.08), pm); g = lerp(g, sdg(x, z) * (0.95 + n2 * 0.08), pm); b = lerp(b, sdb(x, z) * (0.95 + n2 * 0.08), pm); }
      // river bed
      const wt = sWater(x, z);
      if (wt > 0.05) { const m = clamp(wt * 1.4, 0, 1); r = lerp(r, 0.18, m); g = lerp(g, 0.32, m); b = lerp(b, 0.36, m); }
      // town plaza tiles
      const dh = dist(x, z, H.x, H.z + 2);
      if (dh < 11) {
        const m = clamp((11 - dh) / 1.5, 0, 1) * t;
        const tile = ((Math.floor(x * 0.9 + 100) + Math.floor(z * 0.9 + 100)) % 2) ? 0.95 : 1.0;
        const line = (Math.abs(((x * 0.9) % 1 + 1) % 1 - 0.5) > 0.46 || Math.abs(((z * 0.9) % 1 + 1) % 1 - 0.5) > 0.46) ? 0.8 : 1;
        r = lerp(r, 0.72 * tile * line, m); g = lerp(g, 0.66 * tile * line, m); b = lerp(b, 0.56 * tile * line, m);
      }
      // boss arena runes
      const db2 = dist(x, z, BOSS.x, BOSS.z);
      if (db2 < BOSS.r + 1) {
        const ring = Math.abs(db2 - 11) < 0.25 || Math.abs(db2 - 6) < 0.18;
        if (ring) { r = 0.55; g = 0.25; b = 0.7; }
        else { r *= 0.8; g *= 0.75; b *= 0.85; }
      }
      // edge darkening toward walls (ambient occlusion feel)
      const ao = 0.75 + 0.25 * clamp(w * 1.6, 0, 1);
      const o = (py * size + px) * 4;
      D[o] = clamp(r * ao * 255, 0, 255); D[o + 1] = clamp(g * ao * 255, 0, 255); D[o + 2] = clamp(b * ao * 255, 0, 255); D[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// Signed distance from walkable (in cells) for scatter density.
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

function waterMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x3a8ab8) }, uDeep: { value: new THREE.Color(0x1a4a6a) } },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform vec3 uDeep; varying vec3 vW;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){ vec2 p = vW.xz*0.35 + vec2(uTime*0.25, uTime*0.05);
        float a = n(p) * 0.6 + n(p*2.3 - vec2(uTime*0.3,0.0))*0.4;
        float caustic = smoothstep(0.62, 0.72, a);
        vec3 col = mix(uDeep, uColor, a) + vec3(0.6,0.8,0.9)*caustic*0.35;
        gl_FragColor = vec4(col, 0.72); }`,
  });
}

export class WorldView {
  constructor(world, scene) {
    this.world = world; this.scene = scene;
    this.waterMat = null;
    this.gateFx = null;
    this.build();
  }
  build() {
    const world = this.world, scene = this.scene;
    const rnd = mulberry32(world.seed + 99);
    // ground
    this.groundCanvas = paintGround(world);
    const tex = new THREE.CanvasTexture(this.groundCanvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(MAP_N, MAP_N).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 }));
    ground.receiveShadow = true; scene.add(ground);
    // water band
    this.waterMat = waterMaterial();
    const wg = new THREE.PlaneGeometry(150, 9, 60, 1).rotateX(-Math.PI / 2);
    const pos = wg.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + world.riverZ(pos.getX(i)));
    const water = new THREE.Mesh(wg, this.waterMat); water.position.y = 0.06; scene.add(water);

    // scatter
    const sc = new Scatter();
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 });
    const plainMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const treeKeys = {};
    for (const b of Object.keys(PAL)) {
      const p = PAL[b];
      const kinds = p.tree === 'mix' ? ['pine', 'round'] : [p.tree];
      treeKeys[b] = [];
      for (const kind of kinds) for (let v = 0; v < 2; v++) {
        const key = `tree_${b}_${kind}_${v}`;
        sc.type(key, treeGeo(kind, p.leaf[v], p.trunk), leafMat);
        treeKeys[b].push(key);
      }
      sc.type(`rock_${b}`, rockGeo(p.rock), plainMat);
    }
    sc.type('tuft', tuftGeo(3, 0.45), plainMat, false);
    sc.type('brush', tuftGeo(7, 1.15), plainMat, true);
    sc.type('flower', flowerGeo(), plainMat, false);
    sc.type('mush', mushGeo(), glowMat, false);
    sc.type('pillar', pillarGeo(), plainMat);
    sc.type('bpillar', brokenPillarGeo(), plainMat);
    const df = distanceField(world);
    const N = MAP_N;
    // cells covered by props/shrines get no trees
    const propMask = new Uint8Array(N * N);
    const maskCircle = (x, z, r) => { for (let zz = Math.floor(z - r - 1); zz <= z + r + 1; zz++) for (let xx = Math.floor(x - r - 1); xx <= x + r + 1; xx++) { const i = world.idx(xx + 0.5, zz + 0.5); if (i >= 0 && Math.hypot(xx + 0.5 - x, zz + 0.5 - z) < r + 0.8) propMask[i] = 1; } };
    for (const pr of world.props) maskCircle(pr.x, pr.z, pr.r);
    for (const s of world.shrines) maskCircle(s.x, s.z, 1.5);
    const flowerCols = [0xffe14a, 0xff7ab0, 0xffffff, 0xb08aff];
    for (let i = 0; i < N * N; i++) {
      const c = world.cellCenter(i);
      const b = BIOME_IDS[world.biome[i]];
      const p = PAL[b] || PAL.meadow;
      const x = c.x + (rnd() - 0.5) * 0.9, z = c.z + (rnd() - 0.5) * 0.9;
      if (propMask[i]) continue;
      if (!world.walk[i]) {
        const d = df[i];
        if (Math.abs(c.x) > HALF - 1 || Math.abs(c.z) > HALF - 1) continue;
        const nearWater = world.water[i];
        let prob = d <= 2 ? 0.42 : d <= 6 ? 0.2 : 0.07;
        if (nearWater) { if (rnd() < 0.08) sc.add(`rock_${b}`, x, -0.1, z, 0.6 + rnd() * 0.8, rnd() * 6, null); continue; }
        if (rnd() < prob) {
          const keys = treeKeys[b] || treeKeys.meadow;
          const s = (0.85 + rnd() * 0.5) * (d > 6 ? 1.35 : 1) * (b === 'grove' ? 1.15 : 1);
          sc.add(keys[Math.floor(rnd() * keys.length)], x, 0, z, s, rnd() * 6.28, new THREE.Color().setScalar(0.85 + rnd() * 0.3), s * (0.9 + rnd() * 0.3));
        } else if (d <= 2 && rnd() < 0.08) sc.add(`rock_${b}`, x, -0.1, z, 0.5 + rnd() * 0.7, rnd() * 6, new THREE.Color().setScalar(0.85 + rnd() * 0.3));
        else if (b === 'grove' && d <= 3 && rnd() < 0.015) sc.add(rnd() < 0.5 ? 'pillar' : 'bpillar', x, 0, z, 0.9, rnd() * 6, null);
      } else {
        if (world.water[i]) continue;
        if (world.brush[i]) { for (let k = 0; k < 2; k++) sc.add('brush', c.x + (rnd() - 0.5), 0, c.z + (rnd() - 0.5), 0.9 + rnd() * 0.4, rnd() * 6, C(p.tuft).multiplyScalar(0.7)); continue; }
        const dh = dist(c.x, c.z, NODES.haven.x, NODES.haven.z + 2);
        if (dh < 11) continue;
        if (rnd() < 0.22) sc.add('tuft', x, 0, z, 0.8 + rnd() * 0.6, rnd() * 6, C(p.tuft).multiplyScalar(0.85 + rnd() * 0.3));
        if ((b === 'meadow' || b === 'haven') && rnd() < 0.05) sc.add('flower', x, 0, z, 1 + rnd() * 0.5, 0, C(flowerCols[Math.floor(rnd() * 4)]));
        if (b === 'mire' && rnd() < 0.03) sc.add('mush', x, 0, z, 0.8 + rnd() * 1.2, rnd() * 6, new THREE.Color(0.3, 1.6, 1.3));
        if (b === 'rot' && rnd() < 0.03) sc.add('mush', x, 0, z, 0.8 + rnd() * 1.2, rnd() * 6, new THREE.Color(1.3, 0.4, 1.8));
        if (rnd() < 0.006 && df[i] === 0) sc.add(`rock_${b}`, x, -0.15, z, 0.25 + rnd() * 0.3, rnd() * 6, null);
      }
    }
    // props inside clearings
    for (const pr of world.props) {
      if (pr.type === 'boulder') { const b = pr.biome || 'meadow'; for (let k = 0; k < 3; k++) sc.add(`rock_${b}`, pr.x + (rnd() - 0.5) * pr.r, -0.1, pr.z + (rnd() - 0.5) * pr.r, pr.r * (0.7 + rnd() * 0.5), rnd() * 6, null); }
      if (pr.type === 'pillar') sc.add('pillar', pr.x, 0, pr.z, 1.2, rnd() * 6, C(0x6a5a7a));
    }
    sc.build(scene);
    this.buildTown();
    this.buildArena();
  }

  buildTown() {
    const scene = this.scene;
    const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, flatShading: true, roughness: 0.8, ...o });
    const wall = [M(0xe8dcc0), M(0xd8c8a8), M(0xc8b898)], roof = [M(0x8a3a2a), M(0x3a5a8a), M(0x6a4a2a)], wood = M(0x6b4a2e);
    for (const pr of this.world.props) {
      if (pr.type === 'house') {
        const g = new THREE.Group(); g.position.set(pr.x, 0, pr.z); g.rotation.y = pr.rot || 0;
        const w = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 2.8), wall[pr.v % 3]); w.position.y = 1.2; w.castShadow = w.receiveShadow = true; g.add(w);
        const r = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.8, 4), roof[pr.v % 3]); r.position.y = 3.3; r.rotation.y = Math.PI / 4; r.scale.z = 0.9; r.castShadow = true; g.add(r);
        const d = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.3, 0.1), wood); d.position.set(0, 0.65, 1.42); g.add(d);
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.2, 0.6), toneMapped: false })); win.position.set(0.95, 1.5, 1.42); g.add(win);
        scene.add(g);
      }
      if (pr.type === 'stall') {
        const g = new THREE.Group(); g.position.set(pr.x, 0, pr.z);
        for (const [x, z] of [[-1, -0.7], [1, -0.7], [-1, 0.7], [1, 0.7]]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 5), wood); p.position.set(x, 1.1, z); p.castShadow = true; g.add(p); }
        const cloth = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 1.8), M(0x9a2a4a)); cloth.position.y = 2.25; cloth.rotation.x = 0.1; cloth.castShadow = true; g.add(cloth);
        const tbl = new THREE.Mesh(new THREE.BoxGeometry(2, 0.8, 1), wood); tbl.position.y = 0.4; tbl.castShadow = true; g.add(tbl);
        for (let i = 0; i < 4; i++) { const it = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 0), M([0xffd76a, 0x6fd8ff, 0xff6a9a, 0x9aff6a][i], { emissive: [0xffd76a, 0x6fd8ff, 0xff6a9a, 0x9aff6a][i], emissiveIntensity: 0.8 })); it.position.set(-0.7 + i * 0.45, 0.95, 0); g.add(it); }
        scene.add(g);
      }
      if (pr.type === 'fountain') {
        const g = new THREE.Group(); g.position.set(pr.x, 0, pr.z);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.2, 0.6, 12), M(0xbab2a2)); base.position.y = 0.3; base.receiveShadow = base.castShadow = true; g.add(base);
        const water = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.1, 16), new THREE.MeshStandardMaterial({ color: 0x5ab8e8, emissive: 0x2a88c8, emissiveIntensity: 0.6, roughness: 0.1 })); water.position.y = 0.58; g.add(water);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 2.6, 8), M(0xcac2b2)); col.position.y = 1.6; col.castShadow = true; g.add(col);
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.5, 0.35, 10), M(0xbab2a2)); bowl.position.y = 2.8; g.add(bowl);
        scene.add(g);
      }
    }
    // lamp posts around the plaza
    const H = NODES.haven;
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 + 0.3; const x = H.x + Math.cos(a) * 9.5, z = H.z + 2 + Math.sin(a) * 9.5;
      if (!this.world.walkable(x, z)) continue;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 5), wood); post.position.set(x, 1.3, z); post.castShadow = true; scene.add(post);
      const lan = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, 0.3), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.5, 0.6), toneMapped: false })); lan.position.set(x, 2.7, z); scene.add(lan);
    }
    const tl = new THREE.PointLight(0xffc88a, 7, 24, 1.5); tl.position.set(H.x, 5, H.z + 2); scene.add(tl);
  }

  buildArena() {
    const B = NODES.boss;
    const ring = new THREE.Mesh(new THREE.RingGeometry(10.8, 11.2, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.4, 1.8), toneMapped: false, transparent: true, opacity: 0.7 }));
    ring.position.set(B.x, 0.04, B.z); this.scene.add(ring);
    this.arenaRing = ring;
    // fog gate: flame wall on the corridor mouths
    const cells = this.world.gateCells.map((i) => this.world.cellCenter(i));
    const g = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.1, 3.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.6, 2.0), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), Math.max(1, cells.length));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    cells.forEach((c, i) => { const a = Math.atan2(c.x - B.x, c.z - B.z) + Math.PI / 2; q.setFromAxisAngle(up, a); m4.compose(new THREE.Vector3(c.x, 1.6, c.z), q, new THREE.Vector3(1, 1, 1)); g.setMatrixAt(i, m4); });
    g.visible = false; g.computeBoundingSphere(); this.scene.add(g); this.gateFx = g;
  }
  setGate(closed) { if (this.gateFx) this.gateFx.visible = closed; }
  update(dt, t) {
    if (this.waterMat) this.waterMat.uniforms.uTime.value = t;
    if (this.arenaRing) this.arenaRing.material.opacity = 0.5 + Math.sin(t * 1.5) * 0.2;
    if (this.gateFx && this.gateFx.visible) this.gateFx.material.opacity = 0.45 + Math.sin(t * 8) * 0.1;
  }
}
