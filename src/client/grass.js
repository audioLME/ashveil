// Ghibli-style grass: instanced clumps of curved blades, colored from the same
// baked terrain data as the ground (so blade roots melt into the soil), swaying in
// world-space wind gusts, back-lit by the sun, and pushed aside by units.
// Lighting normal is forced to +Y and shadows are sampled once per clump so the
// field reads soft instead of shimmering (ideas from cortiz2894/stylized-components, MIT).
import * as THREE from 'three';
import { MAP_N, HALF } from '../config.js';
import { mulberry32 } from '../util.js';
import { BIOME_IDS } from '../sim/world.js';
import { NOISE_GLSL, GRASS_HEIGHT } from './terrain.js';

export const MAX_PUSH = 10;
const CLUMPS_PER_CELL = [0, 1.2, 2.5, 4, 6];

function bladeClumpGeometry(blades = 5, seed = 1) {
  const rnd = mulberry32(seed);
  const SEG = 4;
  const pos = [], aH = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const ox = (rnd() - 0.5) * 0.5, oz = (rnd() - 0.5) * 0.5;
    const rot = rnd() * Math.PI * 2, lean = 0.15 + rnd() * 0.3, h = 0.65 + rnd() * 0.45, w = 0.055 + rnd() * 0.03;
    const cx = Math.cos(rot), sx = Math.sin(rot);
    const lx = Math.cos(rot + 1.3) * lean, lz = Math.sin(rot + 1.3) * lean; // curve direction
    const base = pos.length / 3;
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG; const half = w * Math.pow(1 - t, 0.9) * (i === SEG ? 0 : 1);
      const bend = t * t;
      const px = ox + lx * bend, pz = oz + lz * bend, py = t * h;
      if (i < SEG) {
        pos.push(px - cx * half, py, pz - sx * half, px + cx * half, py, pz + sx * half);
        aH.push(t, t);
      } else { pos.push(px, py, pz); aH.push(1); }
    }
    for (let i = 0; i < SEG - 1; i++) { const l = base + i * 2; idx.push(l, l + 2, l + 1, l + 1, l + 2, l + 3); }
    const last = base + (SEG - 1) * 2; idx.push(last, base + SEG * 2, last + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(aH, 1));
  const normals = new Float32Array(pos.length); for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setIndex(idx);
  return g;
}

export function makeGrassMaterial(tex, shared, look = {}) {
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  const u = shared;
  const own = { uRootMul: { value: look.root ?? 0.6 }, uTipMul: { value: look.tip ?? 1.12 }, uGlow: { value: look.glow ?? 0.45 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, own, { tMat: { value: tex.mat }, tCol: { value: tex.col } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aH;
        uniform float uTime; uniform vec2 uWindDir; uniform float uWind; uniform float uRootMul; uniform float uTipMul;
        uniform vec3 uPush[${MAX_PUSH}];
        varying float vH; varying vec3 vGCol; varying vec3 vWP;
        ${NOISE_GLSL}`)
      .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
        transformedNormal = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));`)
      .replace('#include <worldpos_vertex>', `
        // one shadow sample per clump: the whole clump is lit or shaded together
        vec4 worldPosition = modelMatrix * instanceMatrix * vec4(0.0, 0.25, 0.0, 1.0);`)
      .replace('#include <project_vertex>', `
        vec4 mvPosition = instanceMatrix * vec4(transformed, 1.0);
        vec3 root = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float h = aH; float hm = h * h;
        // world-space wind: rolling gusts + flutter
        float gust = tFbm(root.xz * 0.06 - uWindDir * uTime * 0.35);
        float sway = sin(dot(root.xz, uWindDir) * 0.45 + uTime * 1.9) * 0.35 + sin(dot(root.xz, uWindDir) * 1.3 + uTime * 3.1 + root.x) * 0.15;
        vec2 wind = uWindDir * (gust * 1.2 + sway) * uWind;
        mvPosition.xz += wind * hm * 0.55;
        mvPosition.y -= length(wind) * hm * 0.12;
        // pushed aside by champions & monsters
        for (int i = 0; i < ${MAX_PUSH}; i++) {
          vec3 pu = uPush[i];
          if (pu.z <= 0.0) continue;
          vec2 d = root.xz - pu.xy; float dl = length(d);
          float f = 1.0 - smoothstep(pu.z * 0.4, pu.z, dl);
          if (f > 0.0) { mvPosition.xz += (d / max(dl, 0.001)) * f * hm * 0.6; mvPosition.y -= f * h * 0.35; }
        }
        // colour: same tint as the ground, dark at the roots, sun-kissed tips
        vec4 tc = texture2D(tCol, tUv(root.xz));
        vec4 tm = tMatAt(root.xz);
        float big = tFbm(root.xz * 0.055), mid = tFbm(root.xz * 0.21 + 3.0);
        vec3 base = tc.rgb * (0.8 + big * 0.38);
        base = mix(base, base * vec3(1.28, 1.2, 0.72), smoothstep(0.58, 0.82, mid) * 0.55);
        vec3 rootCol = base * uRootMul;
        vec3 tipCol = base * uTipMul + vec3(0.03, 0.035, -0.01);
        vGCol = mix(rootCol, tipCol, pow(h, 1.3));
        vGCol = mix(vGCol, vec3(0.36, 0.3, 0.16), tm.r * 0.22); // a little dusty near trails
        vH = h;
        vWP = mvPosition.xyz;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vH; varying vec3 vGCol; varying vec3 vWP;
        uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uGlow;`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vGCol, opacity );')
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        // back-lit translucency: tips glow when looking toward the sun
        vec3 V = normalize(cameraPosition - vWP);
        float back = pow(max(dot(V, -normalize(uSunDir)), 0.0), 2.0);
        gl_FragColor.rgb += uSunCol * vGCol * back * vH * uGlow + vGCol * vH * 0.05;`);
  };
  return mat;
}

export class Grass {
  constructor(world, tex, scene) {
    this.world = world; this.tex = tex; this.scene = scene;
    this.uniforms = {
      uTime: { value: 0 }, uWindDir: { value: new THREE.Vector2(0.8, 0.6).normalize() }, uWind: { value: 0.55 },
      uPush: { value: Array.from({ length: MAX_PUSH }, () => new THREE.Vector3()) },
      uSunDir: { value: new THREE.Vector3(-0.4, 0.8, 0.35).normalize() }, uSunCol: { value: new THREE.Color(1, 0.92, 0.75) },
    };
    this.material = makeGrassMaterial(tex, this.uniforms);
    this.brushMaterial = makeGrassMaterial(tex, this.uniforms, { root: 0.32, tip: 0.72, glow: 0.2 });
    this.geo = bladeClumpGeometry(5, 7);
    this.brushGeo = bladeClumpGeometry(9, 11);
    this.meshes = [];
  }
  build(density) {
    for (const m of this.meshes) { this.scene.remove(m); m.dispose(); }
    this.meshes = [];
    if (density <= 0) return;
    const w = this.world, c = this.tex.cpu, N = MAP_N;
    const per = CLUMPS_PER_CELL[density] || 4;
    const rnd = mulberry32(w.seed + 501);
    const CH = 11, NC = Math.ceil(N / CH);
    const buckets = new Map();
    const push = (key, arr) => { let b = buckets.get(key); if (!b) { b = []; buckets.set(key, b); } b.push(arr); };
    for (let i = 0; i < N * N; i++) {
      if (!w.walk[i] || w.water[i]) continue;
      const dirt = c.dirt[i], stone = c.stone[i], sand = c.sand[i], water = c.water[i];
      if (stone > 0.35 || water > 0.08) continue;
      const cc = w.cellCenter(i);
      const biome = BIOME_IDS[w.biome[i]] || 'meadow';
      const brush = !!w.brush[i];
      let n = brush ? per * 1.6 + 2 : per * (1 - Math.min(1, dirt * 1.4)) * (1 - sand * 0.85);
      if (biome === 'haven') n *= 0.6;
      let count = Math.floor(n) + (rnd() < n - Math.floor(n) ? 1 : 0);
      const chunk = Math.floor((cc.x + HALF) / CH) + Math.floor((cc.z + HALF) / CH) * NC;
      for (let k = 0; k < count; k++) {
        const x = cc.x + (rnd() - 0.5), z = cc.z + (rnd() - 0.5);
        const hBase = brush ? 1.25 : (GRASS_HEIGHT[biome] || 0.4) * (1 - dirt * 0.6);
        const h = hBase * (0.7 + rnd() * 0.6);
        const s = brush ? 1.3 + rnd() * 0.4 : 0.9 + rnd() * 0.4;
        push((brush ? 'b' : 'g') + chunk, [x, z, rnd() * Math.PI * 2, s, h]);
      }
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const [key, list] of buckets) {
      const brush = key[0] === 'b';
      const im = new THREE.InstancedMesh(brush ? this.brushGeo : this.geo, brush ? this.brushMaterial : this.material, list.length);
      list.forEach((e, j) => { p.set(e[0], 0, e[1]); q.setFromAxisAngle(up, e[2]); sc.set(e[3], e[4], e[3]); m4.compose(p, q, sc); im.setMatrixAt(j, m4); });
      im.castShadow = false; im.receiveShadow = true;
      im.computeBoundingSphere();
      if (im.boundingSphere) im.boundingSphere.radius += 1.5; // wind sway margin
      this.scene.add(im); this.meshes.push(im);
    }
  }
  update(t, pushers, sunDir, sunCol) {
    this.uniforms.uTime.value = t;
    const arr = this.uniforms.uPush.value;
    for (let i = 0; i < MAX_PUSH; i++) { const pp = pushers[i]; if (pp) arr[i].set(pp[0], pp[1], pp[2]); else arr[i].set(0, 0, 0); }
    if (sunDir) this.uniforms.uSunDir.value.copy(sunDir);
    if (sunCol) this.uniforms.uSunCol.value.copy(sunCol);
  }
}
