// Painterly terrain: the world layout is baked into two small data textures
// (1 texel per world unit) and a custom shader paints them with procedural,
// hand-painted-looking materials: grass, dirt trails, pebbles, gravel, plaza
// tiles, sand banks, forest floor, plus drifting cloud shadows.
//
// Grass, ground and water all read the SAME textures and the same noise, so a
// grass blade's base matches the soil it grows from and nobody disagrees about
// where the dirt or the water is. (Technique inspired by cortiz2894/stylized-components, MIT.)
import * as THREE from 'three';
import { MAP_N, HALF } from '../config.js';
import { clamp, dist, makeNoise } from '../util.js';
import { BIOME_IDS, NODES, HAVEN_FOUNTAIN } from '../sim/world.js';

// Saturated, LoL-like base grass colors per biome (linear-ish RGB 0..1).
export const GRASS_TINT = {
  haven: [0.30, 0.56, 0.16], meadow: [0.24, 0.52, 0.12], thorn: [0.16, 0.36, 0.11], mire: [0.13, 0.36, 0.25],
  river: [0.22, 0.50, 0.18], grove: [0.21, 0.44, 0.12], rot: [0.26, 0.19, 0.30],
};
export const GRASS_HEIGHT = { haven: 0.32, meadow: 0.46, thorn: 0.5, mire: 0.44, river: 0.36, grove: 0.42, rot: 0.38 };

// ---------------------------------------------------------------------------
// Shared GLSL: noise + material maps. Used by ground, grass and water.
// ---------------------------------------------------------------------------
export const NOISE_GLSL = /* glsl */ `
  float tHash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 19.19); return fract(p.x * p.y); }
  float tNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float tFbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * tNoise(p); p = p * 2.03 + vec2(3.1, 7.7); a *= 0.5; } return v / 0.9375; }
  // cellular noise: x = distance to nearest cell point, y = 2nd nearest, z = cell id
  vec3 tVoronoi(vec2 p) {
    vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0, id = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y)); vec2 c = i + g;
      vec2 o = vec2(tHash(c), tHash(c + 17.3));
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; id = tHash(c + 3.7); } else if (d < d2) d2 = d;
    }
    return vec3(d1, d2, id);
  }
  uniform sampler2D tMat;   // r dirt, g stone/gravel, b sand, a water depth
  uniform sampler2D tCol;   // rgb grass tint, a walkable (soft)
  uniform sampler2D tMacro; // rgb painted grass colour (blotches pre-baked), a stroke angle
  vec2 tUv(vec2 xz) { return (xz + ${HALF.toFixed(1)}) / ${MAP_N.toFixed(1)}; }
  vec4 tMatAt(vec2 xz) {
    vec2 w = vec2(tNoise(xz * 0.21), tNoise(xz * 0.21 + 13.7)) - 0.5;
    return texture2D(tMat, tUv(xz + w * 1.6));
  }
`;

// Per-pixel cost matters here (this runs on every ground pixel, every frame):
// the expensive large-scale painting is pre-baked into tMacro, and the costly
// pebble/gravel/tile patterns only run where those materials actually appear.
const GROUND_FRAG = /* glsl */ `
  float n0 = tNoise(P * 0.9) * 0.7 + tNoise(P * 2.1) * 0.3 - 0.5;
  vec4 m = tMatAt(P);
  vec4 c = texture2D(tCol, tUv(P));
  vec4 mac = texture2D(tMacro, tUv(P));

  float wd = smoothstep(0.43, 0.53, m.r + n0 * 0.28);
  float ws = smoothstep(0.42, 0.52, m.g + n0 * 0.2);
  float wsa = smoothstep(0.36, 0.5, m.b + n0 * 0.25);
  float rim = smoothstep(0.24, 0.43, m.r + n0 * 0.28) * (1.0 - wd);

  // ---- grass: pre-painted blotches + brush strokes ----
  float ang = mac.a * 6.2831;
  vec2 sd = vec2(cos(ang), sin(ang));
  vec2 q = vec2(dot(P, sd), dot(P, vec2(-sd.y, sd.x)));
  float strokes = tNoise(vec2(q.x * 0.8, q.y * 5.0));
  vec3 col = mac.rgb * (0.92 + strokes * 0.15);
  col *= 1.0 - rim * 0.22;   // darker painted edge where grass meets a trail

  // ---- sand with soft ripples ----
  if (wsa > 0.002) {
    float sn = tNoise(P * 0.5);
    vec3 sand = vec3(0.86, 0.76, 0.55) * (0.9 + 0.14 * sn);
    sand *= 1.0 + sin(dot(P, vec2(0.55, 0.83)) * 5.0 + sn * 6.0) * 0.035;
    col = mix(col, sand, wsa);
  }
  // ---- dirt with pebbles ----
  if (wd > 0.002) {
    vec3 dirt = mix(vec3(0.30, 0.19, 0.11), vec3(0.48, 0.33, 0.19), tNoise(P * 0.45));
    dirt *= 0.92 + strokes * 0.12;
    vec3 vr = tVoronoi(P * 1.9);
    float peb = smoothstep(0.2, 0.1, vr.x) * step(0.8, vr.z);
    dirt = mix(dirt, mix(vec3(0.5, 0.45, 0.38), vec3(0.64, 0.58, 0.5), vr.z), peb * 0.8);
    dirt *= 1.0 - smoothstep(0.27, 0.2, vr.x) * step(0.8, vr.z) * 0.2 * (1.0 - peb);
    col = mix(col, dirt, wd);
  }
  // ---- stone: plaza tiles near town, gravel elsewhere ----
  if (ws > 0.002) {
    float tileZone = 1.0 - smoothstep(10.0, 11.0, length(P - uTown));
    vec3 stone;
    if (tileZone > 0.5) {
      vec2 tp = P * 0.95; tp.x += step(1.0, mod(floor(tp.y), 2.0)) * 0.5;
      vec2 tf = fract(tp), tid = floor(tp);
      float mortar = smoothstep(0.03, 0.07, tf.x) * smoothstep(0.97, 0.93, tf.x) * smoothstep(0.03, 0.07, tf.y) * smoothstep(0.97, 0.93, tf.y);
      vec3 tile = mix(vec3(0.62, 0.58, 0.5), vec3(0.78, 0.73, 0.62), tHash(tid)) * (0.9 + tNoise(P * 3.0) * 0.15);
      tile *= 1.0 + (smoothstep(0.25, 0.05, tf.y) - smoothstep(0.75, 0.95, tf.y)) * 0.08;
      stone = mix(vec3(0.33, 0.3, 0.26), tile, mortar);
    } else {
      vec3 gv = tVoronoi(P * 4.2);
      stone = mix(vec3(0.45, 0.44, 0.42), vec3(0.68, 0.66, 0.6), gv.z) * (0.75 + 0.25 * smoothstep(0.0, 0.35, gv.y - gv.x));
    }
    col = mix(col, stone, ws);
  }

  // forest floor under the canopy + ambient occlusion along the walls
  float walk = c.a;
  if (walk < 0.95) {
    float fn = tNoise(P * 0.7);
    vec3 forest = c.rgb * vec3(0.42, 0.46, 0.4) * (0.75 + 0.5 * fn);
    forest = mix(forest, vec3(0.21, 0.15, 0.1), smoothstep(0.6, 0.8, tNoise(P * 1.3)) * 0.5);
    col = mix(forest, col, smoothstep(0.2, 0.55, walk + n0 * 0.15));
  }
  col *= mix(0.62, 1.0, smoothstep(0.15, 0.9, walk));

  // wet river bed
  col = mix(col, col * vec3(0.5, 0.72, 0.78), smoothstep(0.0, 0.35, m.a));

  // drifting cloud shadows (Genshin-style sky movement)
  vec2 cp = P * 0.03 + uTime * vec2(0.012, 0.006);
  float cl = tNoise(cp) * 0.65 + tNoise(cp * 2.3 + 7.0) * 0.35;
  col *= 1.0 - smoothstep(0.52, 0.78, cl) * uCloud;

  diffuseColor.rgb = col;
`;

export function makeGroundMaterial(tex) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const uniforms = { tMat: { value: tex.mat }, tCol: { value: tex.col }, tMacro: { value: tex.macro }, uTime: { value: 0 }, uTown: { value: new THREE.Vector2(HAVEN_FOUNTAIN.x, HAVEN_FOUNTAIN.z - 1) }, uCloud: { value: 0.16 } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vP;\nuniform float uTime; uniform vec2 uTown; uniform float uCloud;\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nvec2 P = vP;\n${GROUND_FRAG}`);
  };
  return mat;
}

// ---------------------------------------------------------------------------
// Stylized water: depth-tinted, painted ripples, shore foam bands, sparkles.
// ---------------------------------------------------------------------------
export function makeWaterMaterial(tex) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tMat: { value: null }, tCol: { value: null }, tMacro: { value: null }, uTime: { value: 0 } }]),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vP;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      varying vec2 vP;
      uniform float uTime;
      ${NOISE_GLSL}
      void main() {
        vec2 P = vP;
        // cheap early-out: most of this full-map plane is dry land
        if (texture2D(tMat, tUv(P)).a < 0.008) discard;
        float depth = texture2D(tMat, tUv(P + (vec2(tNoise(P * 0.3), tNoise(P * 0.3 + 5.0)) - 0.5) * 0.8)).a;
        if (depth < 0.04) discard;
        vec2 flow = vec2(uTime * 0.35, 0.0);
        float rip = tNoise(vec2(P.x * 0.5, P.y * 1.6) - flow) * 0.6 + tNoise(vec2(P.x * 1.1, P.y * 2.8) - flow * 1.7) * 0.4;
        vec3 shallow = vec3(0.16, 0.58, 0.56), deep = vec3(0.03, 0.2, 0.38);
        vec3 col = mix(shallow, deep, smoothstep(0.05, 0.9, depth));
        col *= 0.88 + rip * 0.25;
        // painted light streaks along the current
        float streak = smoothstep(0.62, 0.72, tNoise(vec2(P.x * 0.7 - uTime * 0.5, P.y * 6.0)));
        col += vec3(0.45, 0.7, 0.75) * streak * 0.12;
        // shore foam bands that breathe in and out
        float edge = 1.0 - smoothstep(0.04, 0.22, depth);
        float band = smoothstep(0.55, 0.75, sin(depth * 38.0 - uTime * 1.6 + tNoise(P * 0.8) * 5.0) * 0.5 + 0.5) * (1.0 - smoothstep(0.1, 0.32, depth));
        float foam = max(edge * smoothstep(0.35, 0.6, tNoise(P * 1.8 + uTime * 0.2)), band * 0.75);
        col = mix(col, vec3(0.85, 0.93, 0.95), foam * 0.85);
        // twinkling sun glints
        vec3 v = tVoronoi(P * 3.0 + vec2(uTime * 0.25, 0.0));
        float tw = pow(max(0.0, sin(uTime * 3.0 + v.z * 40.0)), 8.0);
        col += vec3(1.0) * smoothstep(0.09, 0.0, v.x) * tw * 1.4;
        float alpha = clamp(0.55 + depth * 0.4 + foam * 0.3, 0.0, 0.95) * smoothstep(0.04, 0.1, depth);
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
      }`,
  });
}

// ---------------------------------------------------------------------------
// CPU side: bake the layout into the data textures.
// ---------------------------------------------------------------------------
function blur(src, N, rad) {
  if (rad <= 0) return src.slice();
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let z = 0; z < N; z++) { let acc = 0, cnt = 0; for (let x = -rad; x < N + rad; x++) { if (x + rad < N) { acc += src[z * N + x + rad]; cnt++; } if (x - rad - 1 >= 0) { acc -= src[z * N + x - rad - 1]; cnt--; } if (x >= 0 && x < N) tmp[z * N + x] = acc / cnt; } }
  for (let x = 0; x < N; x++) { let acc = 0, cnt = 0; for (let z = -rad; z < N + rad; z++) { if (z + rad < N) { acc += tmp[(z + rad) * N + x]; cnt++; } if (z - rad - 1 >= 0) { acc -= tmp[(z - rad - 1) * N + x]; cnt--; } if (z >= 0 && z < N) out[z * N + x] = acc / cnt; } }
  return out;
}

export function bakeTerrain(world) {
  const N = MAP_N, NN = N * N;
  const n = makeNoise(world.seed + 23);
  const dirt = new Float32Array(NN), stone = new Float32Array(NN), sand = new Float32Array(NN), water = new Float32Array(NN);
  const tr = new Float32Array(NN), tg = new Float32Array(NN), tb = new Float32Array(NN), walk = new Float32Array(NN);
  // trails along corridors
  const pathD = new Float32Array(NN).fill(99);
  for (const p of world.paths) for (const [x, z] of p.pts) {
    for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) {
      const i = world.idx(x + dx, z + dz); if (i < 0) continue;
      const d = Math.hypot(dx, dz); if (d < pathD[i]) pathD[i] = d;
    }
  }
  // distance to river (for sand banks) and inside river (for depth)
  const inW = new Int16Array(NN).fill(99), outW = new Int16Array(NN).fill(99);
  const bfs = (seed, out) => { const q = []; for (let i = 0; i < NN; i++) if (seed(i)) { out[i] = 0; q.push(i); } for (let h = 0; h < q.length; h++) { const i = q[h], x = i % N, z = (i / N) | 0, d = out[i] + 1; if (d > 8) continue; for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, z > 0 ? i - N : -1, z < N - 1 ? i + N : -1]) if (j >= 0 && out[j] > d) { out[j] = d; q.push(j); } } };
  bfs((i) => !world.water[i], inW);
  bfs((i) => !!world.water[i], outW);
  const town = NODES.haven, boss = NODES.boss;
  for (let i = 0; i < NN; i++) {
    const c = world.cellCenter(i);
    const w = world.walk[i] === 1;
    walk[i] = w ? 1 : 0;
    const b = BIOME_IDS[world.biome[i]] || 'meadow';
    const t = GRASS_TINT[b] || GRASS_TINT.meadow;
    const v = 0.92 + n(c.x * 0.08, c.z * 0.08) * 0.16;
    tr[i] = t[0] * v; tg[i] = t[1] * v; tb[i] = t[2] * v;
    // trails: narrower than the corridor, wobbling
    const trailW = 1.1 + n(c.x * 0.2, c.z * 0.2) * 0.8;
    let d = clamp(1 - (pathD[i] - trailW) / 1.4, 0, 1);
    // worn ground in camp centers
    for (const nd of Object.values(NODES)) { if (!nd.lv) continue; const dd = dist(c.x, c.z, nd.x, nd.z); if (dd < nd.r) d = Math.max(d, clamp(1 - dd / (nd.r * 0.55), 0, 1) * 0.9); }
    if (b === 'rot') d = Math.max(d, 0.25);
    dirt[i] = w ? d : 0;
    // stone: town plaza, boss arena, shrine bases
    let s = 0;
    if (dist(c.x, c.z, town.x, town.z + 2) < 11) s = 1;
    if (dist(c.x, c.z, boss.x, boss.z) < boss.r - 0.5) s = Math.max(s, 0.75);
    for (const sh of world.shrines) if (!sh.town && dist(c.x, c.z, sh.x, sh.z) < 3) s = 1;
    stone[i] = s;
    // sand banks + river bed
    if (world.water[i]) { sand[i] = 1; water[i] = Math.min(1, inW[i] / 3); }
    else if (outW[i] <= 3 && w) sand[i] = clamp(1 - (outW[i] - 1) / 2.5, 0, 1);
    // mire puddles (visual only)
    if (b === 'mire' && w && pathD[i] > 2.5) {
      const pn = n.fbm(c.x * 0.11, c.z * 0.11, 3);
      if (pn > 0.2) { water[i] = Math.max(water[i], clamp((pn - 0.2) * 3.5, 0, 0.7)); dirt[i] = Math.max(dirt[i], 0.2); }
    }
  }
  const bd = blur(dirt, N, 1), bs = blur(stone, N, 1), bsa = blur(sand, N, 1), bw = blur(water, N, 1);
  const btr = blur(tr, N, 3), btg = blur(tg, N, 3), btb = blur(tb, N, 3), bwk = blur(walk, N, 1);
  const matData = new Uint8Array(NN * 4), colData = new Uint8Array(NN * 4);
  for (let i = 0; i < NN; i++) {
    matData[i * 4] = bd[i] * 255; matData[i * 4 + 1] = bs[i] * 255; matData[i * 4 + 2] = bsa[i] * 255; matData[i * 4 + 3] = bw[i] * 255;
    colData[i * 4] = clamp(btr[i], 0, 1) * 255; colData[i * 4 + 1] = clamp(btg[i], 0, 1) * 255; colData[i * 4 + 2] = clamp(btb[i], 0, 1) * 255; colData[i * 4 + 3] = bwk[i] * 255;
  }
  // Macro colour map (2 texels per unit): the large painted blotches, sunlit and
  // cool patches and the brush-stroke direction, baked once instead of computed
  // per pixel per frame. Ground AND grass read it, so they always agree.
  const MR = N * 2, macData = new Uint8Array(MR * MR * 4);
  const bil = (arr, x, z) => {
    const fx = clamp(x + HALF - 0.5, 0, N - 1.001), fz = clamp(z + HALF - 0.5, 0, N - 1.001);
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz;
    return (arr[iz * N + ix] * (1 - tx) + arr[iz * N + ix + 1] * tx) * (1 - tz) + (arr[(iz + 1) * N + ix] * (1 - tx) + arr[(iz + 1) * N + ix + 1] * tx) * tz;
  };
  const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  for (let pz = 0; pz < MR; pz++) for (let px = 0; px < MR; px++) {
    const x = px / 2 - HALF + 0.25, z = pz / 2 - HALF + 0.25;
    const big = n.fbm(x * 0.055, z * 0.055, 3) * 0.55 + 0.5, mid = n.fbm(x * 0.21 + 3, z * 0.21, 3) * 0.55 + 0.5;
    let r = bil(btr, x, z), g = bil(btg, x, z), b = bil(btb, x, z);
    const k = 0.8 + clamp(big, 0, 1) * 0.38; r *= k; g *= k; b *= k;
    const sun = sstep(0.58, 0.82, mid) * 0.55, cool = sstep(0.42, 0.12, mid) * 0.4;
    r *= 1 + 0.28 * sun - 0.28 * cool; g *= 1 + 0.2 * sun - 0.12 * cool; b *= 1 - 0.28 * sun - 0.02 * cool;
    const ang = n(x * 0.045 + 50, z * 0.045) * 0.5 + 0.5;
    const o = (pz * MR + px) * 4;
    macData[o] = clamp(r, 0, 1) * 255; macData[o + 1] = clamp(g, 0, 1) * 255; macData[o + 2] = clamp(b, 0, 1) * 255; macData[o + 3] = clamp(ang, 0, 1) * 255;
  }
  const mk = (data, size = N) => { const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  return { mat: mk(matData), col: mk(colData), macro: mk(macData, MR), cpu: { dirt: bd, stone: bs, sand: bsa, water: bw, walk: bwk, tr: btr, tg: btg, tb: btb } };
}

// Small top-down image for the minimap, from the same baked data.
export function minimapCanvas(tex, size = 220) {
  const N = MAP_N, c = tex.cpu;
  const cv = document.createElement('canvas'); cv.width = cv.height = N;
  const ctx = cv.getContext('2d'); const img = ctx.createImageData(N, N); const D = img.data;
  for (let i = 0; i < N * N; i++) {
    let r = c.tr[i], g = c.tg[i], b = c.tb[i];
    const w = c.walk[i];
    r *= 0.35 + 0.65 * w; g *= 0.35 + 0.65 * w; b *= 0.35 + 0.65 * w;
    const mix = (a, t, k) => a + (t - a) * k;
    r = mix(r, 0.58, c.dirt[i]); g = mix(g, 0.45, c.dirt[i]); b = mix(b, 0.3, c.dirt[i]);
    r = mix(r, 0.7, c.stone[i]); g = mix(g, 0.66, c.stone[i]); b = mix(b, 0.58, c.stone[i]);
    r = mix(r, 0.86, c.sand[i] * 0.7); g = mix(g, 0.76, c.sand[i] * 0.7); b = mix(b, 0.55, c.sand[i] * 0.7);
    const wa = Math.min(1, c.water[i] * 2);
    r = mix(r, 0.15, wa); g = mix(g, 0.5, wa); b = mix(b, 0.65, wa);
    D[i * 4] = r * 255; D[i * 4 + 1] = g * 255; D[i * 4 + 2] = b * 255; D[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  if (size === N) return cv;
  const out = document.createElement('canvas'); out.width = out.height = size;
  out.getContext('2d').drawImage(cv, 0, 0, size, size);
  return out;
}
