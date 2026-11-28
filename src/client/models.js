// Procedural low-poly models with simple rigs + animation. Swappable for glTF later:
// anything returning { root, anim(st, dt), height, mats, setForm? } works.
import * as THREE from 'three';

const geoCache = new Map();
function G(key, make) { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; }
// Smooth, rounded primitives (segment counts raised; sizes passed by callers stay the same).
const sph = (r, ws = 8, hs = 6) => G(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, Math.max(14, ws * 2), Math.max(10, hs * 2)));
const cyl = (rt, rb, h, s = 7) => G(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, Math.max(12, s * 2)));
const cone = (r, h, s = 6) => G(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, Math.max(10, s * 2)));
const cap = (r, l, s = 6) => G(`p${r},${l},${s}`, () => new THREE.CapsuleGeometry(r, l, 6, Math.max(12, s * 2)));
const tor = (r, t, s = 16) => G(`t${r},${t},${s}`, () => new THREE.TorusGeometry(r, t, 10, Math.max(24, s * 2)));
const ico = (r, d = 0) => G(`i${r},${d}`, () => new THREE.IcosahedronGeometry(r, Math.max(2, d)));
// boxes get a slight bevel so nothing reads as a hard block
const box = (w, h, d) => G(`b${w},${h},${d}`, () => roundedBox(w, h, d));
function roundedBox(w, h, d) {
  const r = Math.min(w, h, d) * 0.22;
  const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
  const p = g.attributes.position, v = new THREE.Vector3();
  const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i));
    const c = new THREE.Vector3(Math.max(-hx, Math.min(hx, v.x)), Math.max(-hy, Math.min(hy, v.y)), Math.max(-hz, Math.min(hz, v.z)));
    const dv = v.clone().sub(c); if (dv.lengthSq() > 1e-8) dv.setLength(r);
    p.setXYZ(i, c.x + dv.x, c.y + dv.y, c.z + dv.z);
  }
  g.computeVertexNormals();
  return g;
}

function mats() {
  const list = [];
  const cache = new Map();
  const m = (color, o = {}) => {
    const key = color + JSON.stringify(o);
    if (cache.has(key)) return cache.get(key);
    const mt = new THREE.MeshStandardMaterial({ color, roughness: o.rough ?? 0.78, metalness: o.metal ?? 0.08, flatShading: false, envMapIntensity: 1.0,
      emissive: o.emissive ?? 0x000000, emissiveIntensity: o.ei ?? 1, transparent: !!o.opacity, opacity: o.opacity ?? 1 });
    mt.userData.baseEmissive = mt.emissive.clone(); mt.userData.baseEI = mt.emissiveIntensity;
    cache.set(key, mt); list.push(mt);
    return mt;
  };
  m.list = list;
  return m;
}
function mesh(geo, mat, x = 0, y = 0, z = 0, parent) {
  const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.castShadow = true; me.receiveShadow = false;
  if (parent) parent.add(me);
  return me;
}
const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); if (parent) parent.add(g); return g; };

// ---------------------------------------------------------------------------
// Humanoid rig
// ---------------------------------------------------------------------------
function humanoid(o) {
  const M = mats();
  const H = o.height || 1, B = o.bulk || 1;
  const root = new THREE.Group();
  const body = grp(root);
  const hips = grp(body, 0, 0.92 * H, 0);
  mesh(box(0.4 * B, 0.2, 0.26 * B), M(o.bottom), 0, 0, 0, hips);
  const torso = grp(hips, 0, 0.08, 0);
  const chest = mesh(cyl(0.27 * B, 0.21 * B, 0.56 * H, 6), M(o.top), 0, 0.3 * H, 0, torso); chest.scale.z = 0.68;
  if (o.accent) { mesh(box(0.56 * B, 0.08, 0.3 * B), M(o.accent, { metal: 0.5, rough: 0.4 }), 0, 0.04 * H, 0, torso); }
  if (o.pauldrons) { for (const s of [-1, 1]) mesh(sph(0.14 * B, 7, 5), M(o.pauldrons, { metal: 0.6, rough: 0.35 }), s * 0.28 * B, 0.56 * H, 0, torso); }
  const head = grp(torso, 0, 0.72 * H, 0);
  mesh(sph(0.17, 9, 7), M(o.skin), 0, 0.02, 0, head);
  if (o.hair) {
    const hm = M(o.hair);
    if (o.hairStyle === 'short') mesh(sph(0.18, 8, 5), hm, 0, 0.07, -0.02, head).scale.set(1, 0.7, 1.05);
    else if (o.hairStyle === 'long') { mesh(sph(0.185, 8, 5), hm, 0, 0.06, -0.03, head).scale.set(1, 0.8, 1.05); mesh(box(0.3, 0.5, 0.1), hm, 0, -0.2, -0.13, head); }
    else if (o.hairStyle === 'bun') { mesh(sph(0.18, 8, 5), hm, 0, 0.06, -0.02, head).scale.set(1, 0.75, 1.05); mesh(sph(0.11, 7, 5), hm, 0, 0.2, -0.1, head); }
    else if (o.hairStyle === 'puffs') { mesh(sph(0.18, 8, 5), hm, 0, 0.05, -0.02, head).scale.set(1, 0.75, 1.05); for (const s of [-1, 1]) mesh(sph(0.15, 7, 5), hm, s * 0.2, 0.12, -0.05, head); }
  }
  if (o.eyes) { for (const s of [-1, 1]) mesh(sph(0.025, 5, 4), M(o.eyes, { emissive: o.eyes, ei: 2.5 }), s * 0.06, 0.04, 0.15, head); }
  const arm = (s) => {
    const sh = grp(torso, s * 0.31 * B, 0.54 * H, 0);
    mesh(cap(0.075 * B, 0.42 * H), M(o.sleeve || o.top), 0, -0.27 * H, 0, sh);
    const hand = grp(sh, 0, -0.6 * H, 0);
    mesh(sph(0.075 * B, 6, 5), M(o.glove || o.skin), 0, 0, 0, hand);
    return { sh, hand };
  };
  const aL = arm(1), aR = arm(-1);
  const leg = (s) => {
    const l = grp(hips, s * 0.12 * B, -0.02, 0);
    mesh(cap(0.09 * B, 0.6 * H), M(o.bottom), 0, -0.42 * H, 0, l);
    mesh(box(0.13 * B, 0.08, 0.24), M(o.boots || o.bottom), 0, -0.86 * H, 0.04, l);
    return l;
  };
  const legL = o.skirt ? null : leg(1), legR = o.skirt ? null : leg(-1);
  if (o.skirt) { const sk = mesh(cone(0.36 * B, 0.95 * H, 8), M(o.skirt), 0, -0.45 * H, 0, hips); sk.rotation.x = Math.PI; sk.scale.z = 0.85; }
  if (o.cape) { const c = mesh(box(0.46 * B, 0.9 * H, 0.03), M(o.cape), 0, 0.05 * H, -0.18 * B, torso); c.rotation.x = 0.12; }
  return { root, body, hips, torso, head, armL: aL.sh, armR: aR.sh, handL: aL.hand, handR: aR.hand, legL, legR, M, height: 1.95 * H, walk: 0 };
}

function animHumanoid(r, st, dt, style = {}) {
  const sp = Math.min(1.4, st.speed / 4.5);
  r.walk += dt * (2.2 + st.speed * 1.5);
  const s = Math.sin(r.walk);
  const moving = st.speed > 0.4;
  const amp = moving ? 0.75 * sp : 0;
  if (r.legL) { r.legL.rotation.x = s * amp; r.legR.rotation.x = -s * amp; }
  r.body.position.y = moving ? Math.abs(Math.cos(r.walk)) * 0.06 * sp : Math.sin(st.t * 2) * 0.012;
  let aL = -s * amp * 0.6, aR = s * amp * 0.6, aLz = 0, aRz = 0;
  r.torso.rotation.y = moving ? s * 0.08 : 0;
  r.torso.rotation.x = moving ? 0.08 * sp : 0;
  // idle pose per style
  if (style.idleR !== undefined) aR = moving ? style.idleR + s * amp * 0.25 : style.idleR;
  if (style.idleL !== undefined) aL = moving ? style.idleL - s * amp * 0.25 : style.idleL;
  // attacks
  if (st.atk >= 0) {
    const p = st.atk;
    if (style.attack === 'shoot') { aR = -1.45 - (p > 0.85 ? (1 - p) * 2 : 0) * 0.2; aL = style.twoHand ? -1.3 : aL; r.torso.rotation.y = -0.15; }
    else if (style.attack === 'punch') { const side = (st.atkN % 2) ? r.armL : r.armR; const v = p < 0.6 ? -0.4 - p * 0.6 : -1.7 * Math.sin((p - 0.6) / 0.4 * Math.PI * 0.5 + 0.2); if (side === r.armR) aR = v; else aL = v; r.torso.rotation.y = (st.atkN % 2 ? -1 : 1) * 0.3 * Math.sin(p * Math.PI); }
    else { // overhead swing
      const v = p < 0.55 ? -2.6 * (p / 0.55) : -2.6 + 3.3 * Math.min(1, (p - 0.55) / 0.3);
      aR = v; if (style.twoHand) aL = v * 0.9; r.torso.rotation.x = p < 0.55 ? -0.15 : 0.3;
    }
  }
  if (st.cast >= 0) { const k = Math.sin(Math.min(1, st.cast) * Math.PI); aR = -1.6 * k + aR * (1 - k); aL = style.castOne ? aL : -1.2 * k + aL * (1 - k); }
  if (st.wind >= 0) { aR = -2.8 * Math.min(1, st.wind * 1.4); aL = -1.8 * Math.min(1, st.wind * 1.4); r.torso.rotation.x = -0.25 * st.wind; }
  if (st.channel) { aR = -2.6; aL = -2.6; aRz = -0.3; aLz = 0.3; }
  r.armL.rotation.x = aL; r.armR.rotation.x = aR; r.armL.rotation.z = aLz + 0.08; r.armR.rotation.z = aRz - 0.08;
  // states
  if (st.stun) { r.head.rotation.z = Math.sin(st.t * 6) * 0.2; } else r.head.rotation.z = 0;
  if (st.downed) { r.body.rotation.x = -1.2; r.body.position.y = 0.2; }
  else if (st.dead > 0) { r.body.rotation.x = -Math.min(1, st.dead * 2.5) * 1.45; r.body.position.y = -st.dead * 0.1; }
  else r.body.rotation.x = 0;
}

// ---------------------------------------------------------------------------
// Champions
// ---------------------------------------------------------------------------
function kaelen() {
  const r = humanoid({ height: 1.05, bulk: 1.1, skin: 0xe0b48c, top: 0x24324f, sleeve: 0x2c3c5e, bottom: 0x1b2438, boots: 0x5a4a35, accent: 0xd9b25a, pauldrons: 0xc9a14a, hair: 0x3a2a20, hairStyle: 'short', glove: 0x5a4a35, cape: 0x1a4a8a });
  const M = r.M;
  const hammer = grp(r.handR, 0, 0, 0);
  mesh(cyl(0.045, 0.045, 1.3, 6), M(0x6b4a2e), 0, -0.25, 0.1, hammer).rotation.x = Math.PI / 2;
  const head = grp(hammer, 0, -0.25, 0.75);
  mesh(box(0.5, 0.32, 0.34), M(0xb8c2d0, { metal: 0.75, rough: 0.3 }), 0, 0, 0, head);
  mesh(box(0.14, 0.22, 0.36), M(0x6fc8ff, { emissive: 0x4fb4ff, ei: 2.2 }), 0, 0, 0, head);
  hammer.rotation.x = -0.3;
  const cannon = grp(r.handR, 0, 0, 0);
  mesh(cyl(0.18, 0.22, 1.05, 8), M(0x9aa6b8, { metal: 0.8, rough: 0.3 }), 0, 0, 0.45, cannon).rotation.x = Math.PI / 2;
  for (let i = 0; i < 3; i++) mesh(tor(0.2, 0.035, 10), M(0x6fe2ff, { emissive: 0x4fd8ff, ei: 2.5 }), 0, 0, 0.2 + i * 0.28, cannon);
  mesh(sph(0.1, 6, 5), M(0xbaf3ff, { emissive: 0x8fe8ff, ei: 3 }), 0, 0, 1.0, cannon);
  cannon.visible = false;
  r.setForm = (f) => { hammer.visible = f !== 'cannon'; cannon.visible = f === 'cannon'; r.form = f; };
  r.anim = (st, dt) => animHumanoid(r, st, dt, r.form === 'cannon' ? { attack: 'shoot', twoHand: true, idleR: -0.9, idleL: -0.7 } : { attack: 'swing', twoHand: true, idleR: -0.35 });
  return r;
}
function ozric() {
  const r = humanoid({ height: 1.0, skin: 0xbfa08a, top: 0x5a2e1e, sleeve: 0x3d2a24, bottom: 0x2e2420, boots: 0x22201e, accent: 0xb06a2a, eyes: null, cape: 0x3a1e14 });
  const M = r.M;
  // hood + visor
  const hood = mesh(cone(0.24, 0.42, 7), M(0x2e1a14), 0, 0.12, -0.02, r.head); hood.rotation.x = -0.15;
  mesh(box(0.26, 0.05, 0.05), M(0xff9a4a, { emissive: 0xff7a2a, ei: 3 }), 0, 0.03, 0.16, r.head);
  // mechanical third arm
  const m3 = grp(r.torso, 0, 0.55, -0.22);
  const seg1 = grp(m3); mesh(cyl(0.05, 0.05, 0.55, 6), M(0x8a8a90, { metal: 0.9, rough: 0.3 }), 0, 0.27, 0, seg1); seg1.rotation.x = -0.6;
  const seg2 = grp(seg1, 0, 0.55, 0); mesh(cyl(0.045, 0.04, 0.5, 6), M(0x8a8a90, { metal: 0.9, rough: 0.3 }), 0, 0.25, 0, seg2); seg2.rotation.x = 1.6;
  mesh(sph(0.07, 6, 5), M(0xff9a4a, { emissive: 0xff7a2a, ei: 2.5 }), 0, 0, 0, seg2);
  const claw = grp(seg2, 0, 0.52, 0); for (const s of [-1, 1]) { const c = mesh(cone(0.04, 0.2, 4), M(0xb0b0b8, { metal: 0.9 }), s * 0.05, 0.08, 0, claw); c.rotation.z = -s * 0.4; }
  mesh(sph(0.06, 6, 5), M(0xff9a4a, { emissive: 0xff7a2a, ei: 2.5 }), 0, 0, 0, claw);
  // staff
  const staff = grp(r.handL);
  mesh(cyl(0.035, 0.04, 1.6, 6), M(0x4a3a30), 0, 0.2, 0, staff);
  mesh(sph(0.12, 8, 6), M(0xffb06a, { emissive: 0xff8a3a, ei: 3 }), 0, 1.05, 0, staff);
  mesh(tor(0.16, 0.025, 10), M(0xb08a4a, { metal: 0.8 }), 0, 1.05, 0, staff);
  r.anim = (st, dt) => { animHumanoid(r, st, dt, { attack: 'shoot', idleL: -0.2, castOne: false }); seg1.rotation.x = -0.6 + Math.sin(st.t * 1.7) * 0.15 - (st.cast >= 0 ? 0.6 : 0); seg2.rotation.x = 1.6 + Math.sin(st.t * 2.3) * 0.2; };
  return r;
}
function brakka() {
  const r = humanoid({ height: 1.0, bulk: 1.25, skin: 0xc98b66, top: 0x1e5f5a, sleeve: 0x1e5f5a, bottom: 0x2a2a35, boots: 0x3a2a20, accent: 0x9a6a3a, hair: 0x2fd6c4, hairStyle: 'bun' });
  const M = r.M;
  for (const hnd of [r.handL, r.handR]) {
    const gl = grp(hnd, 0, -0.05, 0.05);
    mesh(box(0.42, 0.44, 0.48), M(0xb77a3c, { metal: 0.7, rough: 0.35 }), 0, 0, 0, gl);
    mesh(box(0.44, 0.08, 0.2), M(0x2fd6c4, { emissive: 0x2fd6c4, ei: 2.2 }), 0, 0.12, -0.12, gl);
    for (let i = -1; i <= 1; i++) mesh(box(0.1, 0.12, 0.1), M(0x8a5a2a, { metal: 0.7 }), i * 0.13, -0.2, 0.2, gl);
    mesh(cyl(0.05, 0.05, 0.18, 6), M(0x6a6a70, { metal: 0.9 }), 0.15, 0.22, -0.18, gl);
  }
  r.anim = (st, dt) => animHumanoid(r, st, dt, { attack: 'punch', idleR: -0.5, idleL: -0.5 });
  return r;
}
function pip() {
  const r = humanoid({ height: 0.82, bulk: 0.9, skin: 0xf0c8b0, top: 0x7a2e78, sleeve: 0xff4fa3, bottom: 0x2a2a4a, boots: 0x5a3a6a, hair: 0x5ce1ff, hairStyle: 'puffs', accent: 0xff4fa3 });
  const M = r.M;
  mesh(tor(0.12, 0.03, 10), M(0xffd75a, { metal: 0.6 }), 0, 0.12, 0.08, r.head).rotation.y = Math.PI / 2;
  for (const s of [-1, 1]) mesh(cyl(0.055, 0.055, 0.04, 8), M(0x6fe0ff, { emissive: 0x5ce1ff, ei: 2 }), s * 0.07, 0.12, 0.16, r.head).rotation.x = Math.PI / 2;
  const pack = mesh(box(0.32, 0.36, 0.2), M(0x4a3a2a), 0, 0.3, -0.24, r.torso);
  mesh(sph(0.05, 5, 4), M(0xff6a2a, { emissive: 0xff5a1a, ei: 3 }), 0.1, 0.22, -0.1, pack);
  const mg = grp(r.handR, 0, 0, 0.05);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; mesh(cyl(0.025, 0.025, 0.75, 5), M(0x8a8aa0, { metal: 0.9, rough: 0.3 }), Math.cos(a) * 0.07, Math.sin(a) * 0.07, 0.4, mg).rotation.x = Math.PI / 2; }
  mesh(cyl(0.12, 0.12, 0.3, 8), M(0xff4fa3), 0, 0, 0.05, mg).rotation.x = Math.PI / 2;
  const rl = grp(r.handR, 0, 0.15, 0.1);
  mesh(cyl(0.16, 0.16, 1.15, 8), M(0x3a3f55, { metal: 0.6 }), 0, 0, 0.3, rl).rotation.x = Math.PI / 2;
  mesh(cyl(0.17, 0.17, 0.1, 8), M(0xff4fa3), 0, 0, 0.8, rl).rotation.x = Math.PI / 2;
  for (const s of [-1, 1]) mesh(box(0.02, 0.25, 0.25), M(0x5ce1ff), s * 0.17, 0, -0.15, rl);
  rl.visible = false;
  r.setForm = (f) => { mg.visible = f !== 'rocket'; rl.visible = f === 'rocket'; r.form = f; };
  r.anim = (st, dt) => { animHumanoid(r, st, dt, { attack: 'shoot', twoHand: r.form === 'rocket', idleR: -1.1, idleL: -0.4 }); mg.rotation.z += dt * (st.atk >= 0 ? 25 : 2); };
  return r;
}
function aurelle() {
  const r = humanoid({ height: 1.02, skin: 0xe8c4a0, top: 0xf3ead2, sleeve: 0xf3ead2, bottom: 0xd9a843, skirt: 0xf0e2c0, accent: 0xd9a843, hair: 0xa0723a, hairStyle: 'long', pauldrons: 0xd9a843 });
  const M = r.M;
  const halo = mesh(tor(0.32, 0.03, 20), M(0xffe07a, { emissive: 0xffcf4a, ei: 2.5 }), 0, 0.2, -0.22, r.head);
  const orbs = grp(r.root, 0, 1.3, 0);
  const o1 = mesh(sph(0.1, 8, 6), M(0xffe9a0, { emissive: 0xffd76a, ei: 3 }), 0.6, 0, 0, orbs);
  const o2 = mesh(sph(0.08, 8, 6), M(0xffe9a0, { emissive: 0xffd76a, ei: 3 }), -0.6, 0.2, 0, orbs);
  r.anim = (st, dt) => {
    animHumanoid(r, st, dt, { attack: 'shoot', idleR: -0.3, idleL: -0.3 });
    orbs.rotation.y += dt * 1.6; orbs.position.y = 1.3 + Math.sin(st.t * 2) * 0.1;
    halo.rotation.z += dt * 0.5; o1.visible = o2.visible = !(st.dead > 0);
  };
  return r;
}

// ---------------------------------------------------------------------------
// Monsters
// ---------------------------------------------------------------------------
function quadAnim(r, st, dt) {
  const sp = Math.min(1.5, st.speed / 4);
  r.walk += dt * (3 + st.speed * 2.2);
  const moving = st.speed > 0.4;
  r.legs.forEach((l, i) => { l.rotation.x = moving ? Math.sin(r.walk + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI : 0)) * 0.7 * sp : 0; });
  r.body.position.y = moving ? Math.abs(Math.sin(r.walk)) * 0.05 : Math.sin(st.t * 2.2) * 0.01;
  let lean = 0;
  if (st.wind >= 0) lean = st.windKind === 'charge' ? 0.25 * Math.sin(st.t * 30) * 0.3 + 0.2 : -0.3 * st.wind;
  if (st.atk >= 0) lean = Math.sin(st.atk * Math.PI) * 0.4;
  if (st.charging) lean = 0.35;
  r.body.rotation.x = lean;
  if (r.head) r.head.rotation.x = st.wind >= 0 ? -0.3 : 0;
  if (st.dead > 0) { r.body.rotation.z = Math.min(1, st.dead * 2.5) * 1.5; r.body.position.y = -st.dead * 0.15; }
  else r.body.rotation.z = st.stun ? Math.sin(st.t * 8) * 0.08 : 0;
}
function boar(o = {}) {
  const M = mats(); const root = new THREE.Group(); const body = grp(root, 0, 0, 0);
  const fur = o.fur || 0x6b4a2e;
  const torso = mesh(box(0.85, 0.7, 1.45), M(fur), 0, 0.85, 0, body);
  mesh(box(0.7, 0.4, 0.6), M(o.belly || 0x5a3e26), 0, 0.6, 0.2, body);
  for (let i = 0; i < 7; i++) { const s = mesh(cone(0.08, 0.45, 4), M(o.thorn || 0x6b7a2e), (Math.random() - 0.5) * 0.4, 1.3, -0.55 + i * 0.17, body); s.rotation.x = -0.3; }
  const head = grp(body, 0, 0.82, 0.82);
  mesh(box(0.55, 0.5, 0.55), M(fur), 0, 0, 0.1, head);
  mesh(box(0.32, 0.26, 0.25), M(0x8a5a4a), 0, -0.08, 0.45, head);
  for (const s of [-1, 1]) { const t = mesh(cone(0.05, 0.38, 5), M(0xf0e8d0), s * 0.2, -0.05, 0.45, head); t.rotation.x = -1.2; t.rotation.z = s * -0.3; }
  for (const s of [-1, 1]) mesh(sph(0.04, 5, 4), M(0xff4a2a, { emissive: 0xff3a1a, ei: 2 }), s * 0.18, 0.1, 0.36, head);
  const legs = [];
  for (const [x, z] of [[0.3, 0.5], [-0.3, 0.5], [0.3, -0.5], [-0.3, -0.5]]) { const l = grp(body, x, 0.55, z); mesh(box(0.2, 0.55, 0.22), M(0x4a3420), 0, -0.27, 0, l); legs.push(l); }
  const r = { root, body, head, legs, M, height: 1.6, walk: 0 };
  r.anim = (st, dt) => quadAnim(r, st, dt);
  return r;
}
function stalker() {
  const M = mats(); const root = new THREE.Group(); const body = grp(root);
  mesh(box(0.5, 0.45, 1.25), M(0x232a45), 0, 0.75, 0, body);
  const head = grp(body, 0, 0.9, 0.75);
  mesh(box(0.36, 0.32, 0.5), M(0x2a3255), 0, 0, 0.1, head);
  for (const s of [-1, 1]) { mesh(cone(0.07, 0.25, 4), M(0x1a2035), s * 0.12, 0.24, -0.02, head); mesh(sph(0.04, 5, 4), M(0x9fe8ff, { emissive: 0x6fe0ff, ei: 3 }), s * 0.1, 0.05, 0.33, head); }
  const tail = mesh(cone(0.08, 0.7, 5), M(0x1a2035), 0, 0.85, -0.85, body); tail.rotation.x = -1.9;
  const legs = [];
  for (const [x, z] of [[0.18, 0.45], [-0.18, 0.45], [0.18, -0.45], [-0.18, -0.45]]) { const l = grp(body, x, 0.55, z); mesh(box(0.12, 0.55, 0.14), M(0x1a2035), 0, -0.27, 0, l); legs.push(l); }
  const r = { root, body, head, legs, M, height: 1.3, walk: 0 };
  r.anim = (st, dt) => { quadAnim(r, st, dt); tail.rotation.y = Math.sin(st.t * 3) * 0.3; };
  return r;
}
function gloomling(alpha = false) {
  const M = mats(); const root = new THREE.Group(); const body = grp(root);
  const skin = alpha ? 0x4a2a3a : 0x3b2a4a;
  const torso = mesh(sph(0.32, 8, 6), M(skin), 0, 0.62, 0, body); torso.scale.set(1, 0.85, 1.1);
  const head = grp(body, 0, 0.92, 0.18);
  mesh(sph(0.26, 8, 6), M(skin), 0, 0, 0, head);
  for (const s of [-1, 1]) { mesh(sph(0.055, 6, 4), M(0xffe14a, { emissive: 0xffd21a, ei: 3 }), s * 0.1, 0.03, 0.22, head); const e = mesh(cone(0.07, 0.28, 4), M(skin), s * 0.2, 0.2, -0.02, head); e.rotation.z = -s * 0.6; }
  mesh(box(0.2, 0.06, 0.08), M(0xf0e0d0), 0, -0.12, 0.22, head);
  if (alpha) for (let i = 0; i < 6; i++) { const s = mesh(cone(0.07, 0.35, 4), M(0xb02a2a), (i - 2.5) * 0.08, 0.95, -0.15, body); s.rotation.x = -0.7; }
  const arm = (s) => { const a = grp(body, s * 0.3, 0.72, 0.05); mesh(cap(0.05, 0.4, 5), M(skin), 0, -0.25, 0, a); for (let k = -1; k <= 1; k++) { const c = mesh(cone(0.025, 0.14, 4), M(0xe0d8c8), k * 0.04, -0.52, 0.04, a); c.rotation.x = Math.PI; } return a; };
  const armL = arm(1), armR = arm(-1);
  const legs = []; for (const s of [-1, 1]) { const l = grp(body, s * 0.15, 0.38, 0); mesh(cap(0.06, 0.25, 5), M(skin), 0, -0.2, 0, l); legs.push(l); }
  const r = { root, body, head, legs, M, height: 1.2, walk: 0 };
  r.anim = (st, dt) => {
    const moving = st.speed > 0.4; r.walk += dt * (4 + st.speed * 2.5);
    legs[0].rotation.x = moving ? Math.sin(r.walk) * 0.8 : 0; legs[1].rotation.x = -legs[0].rotation.x;
    body.position.y = moving ? Math.abs(Math.sin(r.walk)) * 0.08 : Math.sin(st.t * 3) * 0.02;
    let aL = -0.4, aR = -0.4;
    if (st.wind >= 0) { aL = aR = -2.4 * st.wind; body.rotation.x = -0.2 * st.wind; }
    else if (st.atk >= 0) { aL = aR = -2.4 + st.atk * 3; body.rotation.x = 0.3; }
    else body.rotation.x = 0.25;
    armL.rotation.x = aL; armR.rotation.x = aR;
    if (st.dead > 0) { body.rotation.z = Math.min(1, st.dead * 3) * 1.5; body.position.y = -st.dead * 0.2; }
    else body.rotation.z = st.stun ? Math.sin(st.t * 9) * 0.15 : 0;
  };
  return r;
}
function shaman() {
  const r = humanoid({ height: 0.95, skin: 0x7a8a5a, top: 0x3a5a2a, sleeve: 0x2e4a22, bottom: 0x2a3a1e, skirt: 0x34502a, eyes: 0x9cff5a });
  const M = r.M;
  mesh(box(0.26, 0.24, 0.06), M(0xd8cfb0), 0, 0.02, 0.15, r.head);
  for (const s of [-1, 1]) { const a = grp(r.head, s * 0.12, 0.15, 0); const b = mesh(cyl(0.02, 0.03, 0.45, 4), M(0x6b4a2e), 0, 0.22, 0, a); a.rotation.z = -s * 0.5; const b2 = mesh(cyl(0.015, 0.02, 0.22, 4), M(0x6b4a2e), s * 0.06, 0.3, 0, a); b2.rotation.z = -s * 0.8; }
  const staff = grp(r.handR);
  mesh(cyl(0.03, 0.035, 1.5, 5), M(0x5a3e22), 0, 0.2, 0, staff);
  mesh(ico(0.13), M(0x9cff5a, { emissive: 0x7aff3a, ei: 2.5 }), 0, 1.0, 0, staff);
  r.torso.rotation.x = 0.3;
  r.anim = (st, dt) => { animHumanoid(r, st, dt, { attack: 'shoot', idleR: -0.5 }); r.torso.rotation.x += 0.35; };
  return r;
}
function bloatcap() {
  const M = mats(); const root = new THREE.Group(); const body = grp(root);
  mesh(cyl(0.28, 0.34, 0.8, 8), M(0xe8dcc0), 0, 0.5, 0, body);
  const capg = grp(body, 0, 0.95, 0);
  const c = mesh(G('dome', () => new THREE.SphereGeometry(0.62, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)), M(0x8a2a5a), 0, 0, 0, capg); c.scale.y = 0.75;
  for (let i = 0; i < 8; i++) { const a = i * 0.8, rr = 0.25 + (i % 3) * 0.1; mesh(sph(0.06, 5, 4), M(0xfff0f8, { emissive: 0x9fff7a, ei: 0.8 }), Math.cos(a) * rr, 0.3 + (0.4 - rr) * 0.6, Math.sin(a) * rr, capg); }
  for (const s of [-1, 1]) mesh(sph(0.05, 5, 4), M(0x1a1a1a, { emissive: 0x9fff5a, ei: 1.5 }), s * 0.1, 0.62, 0.27, body);
  const legs = []; for (const s of [-1, 1]) { const l = grp(body, s * 0.15, 0.2, 0); mesh(cap(0.08, 0.12, 5), M(0xd8ccb0), 0, -0.08, 0, l); legs.push(l); }
  const r = { root, body, legs, M, height: 1.5, walk: 0 };
  r.anim = (st, dt) => {
    const moving = st.speed > 0.3; r.walk += dt * (3 + st.speed * 2);
    legs[0].rotation.x = moving ? Math.sin(r.walk) * 0.6 : 0; legs[1].rotation.x = -legs[0].rotation.x;
    const puff = st.wind >= 0 ? 1 + st.wind * 0.35 : 1 + Math.sin(st.t * 2) * 0.03;
    capg.scale.set(puff, 1 + (puff - 1) * 0.5, puff);
    body.rotation.z = moving ? Math.sin(r.walk) * 0.08 : 0;
    if (st.dead > 0) { capg.scale.setScalar(1 + st.dead * 0.6); body.position.y = -st.dead * 0.3; }
  };
  return r;
}
function brute(o = {}) {
  const M = mats(); const root = new THREE.Group(); const body = grp(root);
  const stone = o.stone || 0x6a6e5e, moss = o.moss || 0x4a6a2a, rune = o.rune || 0x5affd8;
  const torso = grp(body, 0, 1.25, 0);
  mesh(box(1.25, 0.95, 0.85), M(stone), 0, 0, 0, torso);
  mesh(box(1.3, 0.25, 0.9), M(moss), 0, 0.5, 0, torso);
  mesh(box(0.7, 0.12, 0.05), M(rune, { emissive: rune, ei: 2.2 }), 0, 0.05, 0.44, torso);
  const head = grp(torso, 0, 0.62, 0.25); mesh(box(0.42, 0.35, 0.38), M(stone), 0, 0, 0, head);
  for (const s of [-1, 1]) mesh(box(0.08, 0.05, 0.04), M(rune, { emissive: rune, ei: 3 }), s * 0.1, 0.02, 0.2, head);
  const arm = (s) => { const a = grp(torso, s * 0.78, 0.25, 0); mesh(box(0.45, 0.9, 0.45), M(stone), 0, -0.4, 0, a); mesh(box(0.55, 0.5, 0.55), M(stone), 0, -1.0, 0.05, a); mesh(box(0.5, 0.15, 0.5), M(moss), 0, 0.05, 0, a); return a; };
  const armL = arm(1), armR = arm(-1);
  const legs = []; for (const s of [-1, 1]) { const l = grp(body, s * 0.35, 0.75, 0); mesh(box(0.42, 0.75, 0.42), M(stone), 0, -0.38, 0, l); legs.push(l); }
  const r = { root, body, head, legs, M, height: 2.6, walk: 0 };
  r.anim = (st, dt) => {
    const moving = st.speed > 0.3; r.walk += dt * (2 + st.speed * 1.5);
    legs[0].rotation.x = moving ? Math.sin(r.walk) * 0.5 : 0; legs[1].rotation.x = -legs[0].rotation.x;
    body.position.y = moving ? Math.abs(Math.sin(r.walk)) * 0.06 : 0;
    let aL = Math.sin(r.walk) * 0.3 * (moving ? 1 : 0), aR = -aL;
    if (st.wind >= 0) { const w = Math.min(1, st.wind * 1.3); if (st.windKind === 'nova') { armL.rotation.z = 1.2 * w; armR.rotation.z = -1.2 * w; aL = aR = -0.5 * w; } else { aL = aR = -2.9 * w; } torso.rotation.x = -0.3 * w; }
    else { armL.rotation.z = 0; armR.rotation.z = 0; torso.rotation.x = st.atk >= 0 ? 0.4 : 0.1; if (st.atk >= 0) aL = aR = -2.9 + st.atk * 3.6; }
    armL.rotation.x = aL; armR.rotation.x = aR;
    if (st.dead > 0) { body.rotation.x = -Math.min(1, st.dead * 2) * 1.4; body.position.y = -st.dead * 0.2; } else body.rotation.x = 0;
  };
  return r;
}
function treant(scale = 1, boss = false) {
  const M = mats(); const root = new THREE.Group(); const body = grp(root);
  const bark = boss ? 0x3e3028 : 0x5a4030, leaf = boss ? 0x6a3a8a : 0x7a4a9a, glow = boss ? 0xc06aff : 0xd08aff;
  const torso = grp(body, 0, boss ? 2.0 : 0.7, 0);
  mesh(cyl(boss ? 0.6 : 0.22, boss ? 0.85 : 0.3, boss ? 2.2 : 0.8, 7), M(bark), 0, 0, 0, torso);
  mesh(sph(boss ? 0.28 : 0.1, 6, 5), M(glow, { emissive: glow, ei: 2.5 }), 0, boss ? 0.2 : 0.05, boss ? 0.62 : 0.22, torso);
  const head = grp(torso, 0, boss ? 1.4 : 0.55, 0);
  mesh(ico(boss ? 0.95 : 0.42, 0), M(leaf), 0, 0.3, 0, head);
  for (const s of [-1, 1]) mesh(sph(boss ? 0.09 : 0.04, 5, 4), M(glow, { emissive: glow, ei: 3.5 }), s * (boss ? 0.22 : 0.1), boss ? -0.1 : 0, boss ? 0.62 : 0.26, head);
  if (boss) for (let i = 0; i < 6; i++) { const a = i * 1.05; const mu = mesh(G('dome', () => new THREE.SphereGeometry(0.62, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)), M(0x9a3a6a), Math.cos(a) * 0.7, 0.7, Math.sin(a) * 0.6, torso); mu.scale.setScalar(0.35); }
  const arm = (s) => {
    const a = grp(torso, s * (boss ? 0.8 : 0.28), boss ? 0.7 : 0.25, 0);
    mesh(cyl(boss ? 0.16 : 0.06, boss ? 0.24 : 0.08, boss ? 2.0 : 0.6, 5), M(bark), 0, boss ? -0.9 : -0.28, 0, a);
    for (let k = -1; k <= 1; k++) { const c = mesh(cone(boss ? 0.08 : 0.03, boss ? 0.6 : 0.2, 4), M(bark), k * (boss ? 0.14 : 0.05), boss ? -2.1 : -0.65, 0.05, a); c.rotation.x = Math.PI; }
    return a;
  };
  const armL = arm(1), armR = arm(-1);
  const legs = []; for (const s of [-1, 1]) { const l = grp(body, s * (boss ? 0.45 : 0.14), boss ? 1.0 : 0.35, 0); mesh(cyl(boss ? 0.25 : 0.08, boss ? 0.35 : 0.1, boss ? 1.1 : 0.4, 5), M(bark), 0, boss ? -0.5 : -0.18, 0, l); legs.push(l); }
  const r = { root, body, head, legs, M, height: boss ? 5.2 : 1.6, walk: 0 };
  r.anim = (st, dt) => {
    const moving = st.speed > 0.3; r.walk += dt * (1.6 + st.speed * 1.2);
    legs[0].rotation.x = moving ? Math.sin(r.walk) * 0.4 : 0; legs[1].rotation.x = -legs[0].rotation.x;
    let aL = Math.sin(st.t * 0.9) * 0.1, aR = -aL;
    if (st.wind >= 0) { const w = Math.min(1, st.wind * 1.2); if (st.windKind === 'ring' || st.windKind === 'nova') { armL.rotation.z = 1.4 * w; armR.rotation.z = -1.4 * w; } else { aL = aR = -2.6 * w; } torso.rotation.x = -0.2 * w; }
    else { armL.rotation.z *= 0.9; armR.rotation.z *= 0.9; torso.rotation.x = 0.05; if (st.atk >= 0) aL = aR = -2.6 + st.atk * 3.2; }
    armL.rotation.x = aL; armR.rotation.x = aR;
    head.rotation.y = Math.sin(st.t * 0.6) * 0.15;
    if (st.dead > 0) { body.rotation.x = -Math.min(1, st.dead * 1.5) * 1.4; }
  };
  return r;
}

export function buildUnitModel(ty) {
  let r;
  switch (ty) {
    case 'kaelen': r = kaelen(); break;
    case 'ozric': r = ozric(); break;
    case 'brakka': r = brakka(); break;
    case 'pip': r = pip(); break;
    case 'aurelle': r = aurelle(); break;
    case 'gloomling': r = gloomling(false); break;
    case 'gloom_alpha': r = gloomling(true); r.root.scale.setScalar(1.45); r.height *= 1.45; break;
    case 'boar': r = boar(); break;
    case 'tusk': r = boar({ fur: 0x4a3422, thorn: 0x8a6a2e, belly: 0x3a2818 }); r.root.scale.setScalar(2.1); r.height *= 2.1; break;
    case 'shaman': r = shaman(); break;
    case 'bloatcap': r = bloatcap(); break;
    case 'brute': r = brute(); r.root.scale.setScalar(1.0); break;
    case 'stalker': r = stalker(); break;
    case 'sapling': r = treant(1, false); break;
    case 'hollowbark': r = treant(1, true); break;
    case 'merchant': {
      r = humanoid({ skin: 0xd8b090, top: 0x7a4a2a, bottom: 0x3a2a20, hair: 0xcccccc, hairStyle: 'short', accent: 0xd9b25a, cape: 0x5a2a4a });
      const M = r.M; mesh(cyl(0.3, 0.32, 0.08, 10), M(0x4a2a1a), 0, 0.2, 0, r.head); mesh(cyl(0.18, 0.2, 0.22, 8), M(0x4a2a1a), 0, 0.32, 0, r.head);
      mesh(box(0.45, 0.55, 0.3), M(0x6b4a2e), 0, 0.3, -0.28, r.torso);
      r.anim = (st, dt) => animHumanoid(r, st, dt, { idleR: -0.2, idleL: -0.2 });
      break;
    }
    default: r = gloomling(false);
  }
  r.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return r;
}

// Ground items, shrines, remnants, etc.
export function buildDropModel(item, color) {
  const g = new THREE.Group();
  const M = mats();
  const c = new THREE.Color(color);
  const it = mesh(item.fam === 'boots' ? box(0.25, 0.25, 0.35) : ['tome', 'focus', 'censer', 'locket', 'hourglass'].includes(item.fam) ? ico(0.2) : box(0.1, 0.1, 0.7),
    M(0xdddddd, { emissive: c.getHex(), ei: 0.6, metal: 0.6, rough: 0.3 }), 0, 0.35, 0, g);
  it.rotation.z = 0.6;
  const beamMat = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
  const beam = new THREE.Mesh(cyl(0.12, 0.25, item.tier >= 3 ? 7 : item.tier >= 1 ? 4 : 2, 8, ), beamMat);
  beam.position.y = (item.tier >= 3 ? 7 : item.tier >= 1 ? 4 : 2) / 2;
  if (item.tier >= 1 || item.emp) g.add(beam);
  g.userData.spin = it;
  return g;
}

export function buildShrine(town = false) {
  const g = new THREE.Group(); const M = mats();
  if (!town) {
    mesh(cyl(0.9, 1.1, 0.4, 8), M(0x7a7468), 0, 0.2, 0, g);
    mesh(cyl(0.5, 0.65, 1.1, 6), M(0x8a8478), 0, 0.95, 0, g);
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; const s = mesh(box(0.25, 1.6, 0.25), M(0x6a6458), Math.cos(a) * 1.1, 0.8, Math.sin(a) * 1.1, g); s.rotation.y = a; }
  }
  const crystalMat = new THREE.MeshStandardMaterial({ color: 0x8a8a9a, emissive: 0x000000, flatShading: true, roughness: 0.3, metalness: 0.2 });
  const crystal = new THREE.Mesh(G('oct', () => new THREE.OctahedronGeometry(0.4, 0)), crystalMat);
  crystal.position.y = town ? 3.3 : 2.1; crystal.scale.y = 1.6; crystal.castShadow = true;
  g.add(crystal);
  const light = new THREE.PointLight(0xffc46a, 0, 10, 1.6); light.position.y = crystal.position.y; g.add(light);
  g.userData = { crystal, crystalMat, light };
  return g;
}
export function setShrineLit(g, lit) {
  const u = g.userData;
  u.crystalMat.color.set(lit ? 0xffe2a0 : 0x8a8a9a);
  u.crystalMat.emissive.set(lit ? 0xffa83a : 0x000000);
  u.crystalMat.emissiveIntensity = lit ? 1.3 : 0;
  u.light.intensity = lit ? 2.2 : 0;
}

export function buildRemnant() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x7affd8, emissive: 0x3affc0, emissiveIntensity: 2.5, transparent: true, opacity: 0.85 });
  const core = new THREE.Mesh(sph(0.28, 10, 8), m); core.position.y = 1.0; g.add(core);
  const ringM = new THREE.MeshBasicMaterial({ color: 0x7affd8, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(G('rring', () => new THREE.RingGeometry(0.6, 0.8, 32).rotateX(-Math.PI / 2)), ringM); ring.position.y = 0.05; g.add(ring);
  g.userData = { core, ring };
  return g;
}
