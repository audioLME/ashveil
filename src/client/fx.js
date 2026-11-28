// Particles, transient effects, and views for projectiles / areas / telegraphs.
import * as THREE from 'three';
import { clamp, lerp } from '../util.js';

const MAXP = 5000;
export class Particles {
  constructor(scene) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAXP * 3); this.col = new Float32Array(MAXP * 3); this.size = new Float32Array(MAXP); this.alpha = new Float32Array(MAXP);
    this.vel = new Float32Array(MAXP * 3); this.life = new Float32Array(MAXP); this.max = new Float32Array(MAXP); this.grav = new Float32Array(MAXP); this.drag = new Float32Array(MAXP);
    this.s0 = new Float32Array(MAXP); this.s1 = new Float32Array(MAXP);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      uniforms: { uScale: { value: 600 } },
      vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aColor; varying vec3 vC; varying float vA; uniform float uScale;
        void main(){ vC=aColor; vA=aAlpha; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize = aSize*uScale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA; void main(){ vec2 c=gl_PointCoord-0.5; float d=length(c); if(d>0.5) discard; float a=smoothstep(0.5,0.0,d); gl_FragColor=vec4(vC*(1.0+a), a*vA); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false;
    scene.add(this.points);
    this.geo = g; this.n = 0; this.free = []; this.cursor = 0;
    for (let i = 0; i < MAXP; i++) this.alpha[i] = 0;
  }
  emit(x, y, z, vx, vy, vz, color, size, life, grav = 0, drag = 1.5, sizeEnd = 0) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % MAXP;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    const c = color; this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
    this.life[i] = life; this.max[i] = life; this.grav[i] = grav; this.drag[i] = drag; this.s0[i] = size; this.s1[i] = sizeEnd;
    this.size[i] = size; this.alpha[i] = 1;
  }
  update(dt) {
    for (let i = 0; i < MAXP; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) { this.alpha[i] = 0; this.size[i] = 0; } continue; }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.max[i]);
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt; this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.alpha[i] = Math.min(1, k * 2.2);
      this.size[i] = lerp(this.s1[i], this.s0[i], k);
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true; this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

const TELE_COL = [new THREE.Color(1.0, 0.55, 0.15), new THREE.Color(1.0, 0.18, 0.12), new THREE.Color(0.75, 0.25, 1.0)];
const tmpC = new THREE.Color();

export class FX {
  constructor(scene, camera) {
    this.scene = scene; this.camera = camera;
    this.p = new Particles(scene);
    this.items = []; // transient meshes {mesh, t, dur, update}
    this.lights = []; for (let i = 0; i < 6; i++) { const l = new THREE.PointLight(0xffffff, 0, 8, 2); l.position.y = 1.5; scene.add(l); this.lights.push({ l, t: 0, dur: 1, i0: 0 }); }
    this.shakeT = 0; this.shakeI = 0;
    this.ringGeo = new THREE.RingGeometry(0.92, 1, 48).rotateX(-Math.PI / 2);
    this.discGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
    this.cylGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
  }
  setScale(h) { this.p.mat.uniforms.uScale.value = h * 0.9; }
  col(c) { return tmpC.set(c ?? 0xffffff); }

  // -------- primitives ----------
  burst(x, y, z, c, n = 12, speed = 4, size = 0.35, life = 0.5, o = {}) {
    const col = new THREE.Color(c ?? 0xffffff);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, u = o.flat ? (Math.random() * 0.3) : (Math.random() * 2 - 1) * (o.up ?? 1);
      const s = speed * (0.4 + Math.random() * 0.6);
      const h = Math.sqrt(Math.max(0, 1 - u * u));
      this.p.emit(x, y, z, Math.cos(a) * h * s, Math.abs(u) * s * (o.upward ? 1.6 : 1) + (o.lift || 0), Math.sin(a) * h * s, col, size * (0.6 + Math.random() * 0.8), life * (0.6 + Math.random() * 0.6), o.grav ?? 0, o.drag ?? 2.5, o.sizeEnd ?? 0);
    }
  }
  ring(x, z, c, r0, r1, dur = 0.5, y = 0.08, opacity = 0.9) {
    const m = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.8), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.position.set(x, y, z); this.scene.add(m);
    this.items.push({ mesh: m, t: 0, dur, upd: (it, k) => { const r = lerp(r0, r1, 1 - Math.pow(1 - k, 2)); m.scale.set(r, 1, r); m.material.opacity = opacity * (1 - k); } });
  }
  disc(x, z, c, r, dur = 0.35, y = 0.07, opacity = 0.6) {
    const m = new THREE.Mesh(this.discGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.5), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.position.set(x, y, z); m.scale.set(r, 1, r); this.scene.add(m);
    this.items.push({ mesh: m, t: 0, dur, upd: (it, k) => { m.material.opacity = opacity * (1 - k); } });
  }
  beam(x1, z1, x2, z2, c, w = 0.4, dur = 0.3, y = 1.0) {
    const L = Math.hypot(x2 - x1, z2 - z1) || 0.01;
    const m = new THREE.Mesh(this.cylGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.2), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.rotation.x = Math.PI / 2; m.scale.set(w / 2, L, w / 2);
    const g = new THREE.Group(); g.add(m);
    g.position.set((x1 + x2) / 2, y, (z1 + z2) / 2); g.rotation.y = Math.atan2(x2 - x1, z2 - z1);
    this.scene.add(g);
    this.items.push({ mesh: g, t: 0, dur, upd: (it, k) => { m.material.opacity = 0.95 * (1 - k); m.scale.x = m.scale.z = (w / 2) * (1 - k * 0.6); } });
    for (let i = 0; i < Math.min(30, L * 2); i++) { const t = Math.random(); this.p.emit(lerp(x1, x2, t), y, lerp(z1, z2, t), (Math.random() - 0.5) * 2, Math.random() * 2, (Math.random() - 0.5) * 2, this.col(c), 0.25, 0.4); }
  }
  column(x, z, c, h = 6, r = 0.6, dur = 0.8) {
    const m = new THREE.Mesh(this.cylGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.8), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    m.position.set(x, h / 2, z); m.scale.set(r, h, r); this.scene.add(m);
    this.items.push({ mesh: m, t: 0, dur, upd: (it, k) => { m.material.opacity = 0.6 * (1 - k); m.scale.x = m.scale.z = r * (1 - k * 0.5); } });
  }
  flash(x, z, c, intensity = 12, dur = 0.25, y = 1.5) {
    const L = this.lights.find((q) => q.t >= q.dur) || this.lights[0];
    L.l.color.set(c); L.l.position.set(x, y, z); L.i0 = intensity; L.t = 0; L.dur = dur; L.l.intensity = intensity;
  }
  shake(i = 0.3, d = 0.25) { this.shakeI = Math.max(this.shakeI, i); this.shakeT = Math.max(this.shakeT, d); }

  update(dt) {
    this.p.update(dt);
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]; it.t += dt; const k = clamp(it.t / it.dur, 0, 1);
      it.upd(it, k);
      if (k >= 1) { this.scene.remove(it.mesh); it.mesh.traverse?.((o) => { if (o.material && o.material.dispose) o.material.dispose(); }); this.items.splice(i, 1); }
    }
    for (const L of this.lights) { if (L.t < L.dur) { L.t += dt; L.l.intensity = L.i0 * Math.max(0, 1 - L.t / L.dur); } else L.l.intensity = 0; }
    if (this.shakeT > 0) this.shakeT -= dt; else this.shakeI = 0;
  }
  shakeOffset() { if (this.shakeT <= 0) return [0, 0]; const i = this.shakeI * Math.min(1, this.shakeT * 4); return [(Math.random() - 0.5) * i, (Math.random() - 0.5) * i]; }

  // -------- named event effects (from the simulation) ----------
  play(ev, game) {
    const { x, z } = ev; const c = ev.c ?? 0xffffff;
    switch (ev.n) {
      case 'hit': this.burst(x, 1.0, z, c, ev.big ? 14 : 6, ev.big ? 6 : 3.5, ev.big ? 0.4 : 0.28, 0.3); if (ev.big) this.flash(x, z, 0xffe14a, 6, 0.15); break;
      case 'impact': this.burst(x, 1.0, z, c, 14, 5, 0.4, 0.4); this.ring(x, z, c, 0.3, 1.4, 0.3); break;
      case 'slam': this.ring(x, z, c, 0.3, ev.r || 2, 0.45); this.disc(x, z, c, ev.r || 2, 0.3); this.burst(x, 0.3, z, c, 26, 7, 0.4, 0.5, { flat: true }); this.flash(x, z, c, 10, 0.3); this.shake(0.25, 0.2); break;
      case 'explode': this.disc(x, z, c, ev.r || 2, 0.3); this.ring(x, z, c, 0.5, ev.r || 2, 0.4); this.burst(x, 1, z, c, 30, 7, 0.5, 0.5); this.flash(x, z, c, 14, 0.3); this.shake(0.15, 0.15); break;
      case 'bigexplode': this.disc(x, z, c, ev.r || 3, 0.5); this.ring(x, z, c, 0.5, (ev.r || 3) * 1.3, 0.6); this.burst(x, 1, z, c, 70, 12, 0.7, 0.8); this.burst(x, 1, z, 0xffd76a, 30, 6, 0.5, 1, { upward: true, grav: 4 }); this.flash(x, z, c, 30, 0.5); this.shake(0.6, 0.4); break;
      case 'burst': this.disc(x, z, c, ev.r || 1.6, 0.35); this.burst(x, 0.5, z, c, 22, 5, 0.45, 0.5, { upward: true }); break;
      case 'ringblast': this.ring(x, z, c, ev.inner || 2, ev.r || 10, 0.6, 0.1); this.burst(x, 0.5, z, c, 60, 14, 0.5, 0.7, { flat: true }); this.shake(0.5, 0.3); break;
      case 'lineblast': { const fx = Math.sin(ev.f), fz = Math.cos(ev.f); for (let i = 0; i < ev.l; i += 0.7) this.burst(x + fx * i, 0.3, z + fz * i, c, 3, 3, 0.4, 0.5, { upward: true }); this.shake(0.2, 0.2); break; }
      case 'swipe': { const f = ev.f || 0; for (let i = 0; i < 14; i++) { const a = f + (i / 13 - 0.5) * (ev.arc || 90) * Math.PI / 180; const r = (ev.r || 2) * (0.6 + Math.random() * 0.4); this.p.emit(x + Math.sin(a) * r, 1, z + Math.cos(a) * r, Math.sin(a) * 2, 0.5, Math.cos(a) * 2, this.col(c), 0.35, 0.3); } break; }
      case 'cone': { const f = Math.atan2(ev.dx, ev.dz); for (let i = 0; i < 18; i++) { const a = f + (Math.random() - 0.5) * (ev.arc || 60) * Math.PI / 180; const s = 4 + Math.random() * 5; this.p.emit(x, 1, z, Math.sin(a) * s, 0.3, Math.cos(a) * s, this.col(c), 0.4, 0.45); } break; }
      case 'beam': this.beam(x, z, ev.x2, ev.z2, c, ev.w || 0.4, 0.35); this.flash((x + ev.x2) / 2, (z + ev.z2) / 2, c, 8, 0.2); break;
      case 'buff': this.ring(x, z, c, 0.3, 1.2, 0.4); this.burst(x, 0.5, z, c, 14, 2, 0.3, 0.8, { upward: true, lift: 2 }); break;
      case 'transform': this.ring(x, z, c, 0.4, 2.0, 0.5); this.column(x, z, c, 4, 0.8, 0.4); this.burst(x, 1, z, c, 30, 5, 0.35, 0.5); this.flash(x, z, c, 12, 0.3); break;
      case 'gatepass': this.burst(x, 1.1, z, 0xd8fbff, 20, 6, 0.4, 0.4); this.flash(x, z, 0x8fe8ff, 10, 0.2); break;
      case 'stunburst': this.ring(x, z, c, 0.2, 1.4, 0.4); this.burst(x, 1.6, z, 0xffe14a, 10, 3, 0.3, 0.5); break;
      case 'dashtrail': this.burst(x, 0.6, z, c, 16, 3, 0.45, 0.5); break;
      case 'charge': this.ring(x, z, c, 1.8, 0.3, ev.d || 0.5, 0.1); break;
      case 'chomp': this.burst(x, 0.4, z, c, 18, 4, 0.35, 0.4); this.flash(x, z, c, 8, 0.2); break;
      case 'boltfall': this.column(x, z, c, 7, 0.18, 0.25); this.disc(x, z, c, 1.1, 0.25); this.burst(x, 0.3, z, c, 10, 4, 0.3, 0.35); this.flash(x, z, c, 5, 0.12); break;
      case 'reflect': this.burst(x, 1.1, z, c, 14, 5, 0.35, 0.35); break;
      case 'barrier': this.ring(x, z, c, 2.2, 0.5, 0.4); this.burst(x, 1.2, z, c, 30, 3, 0.4, 0.8); break;
      case 'eclipse': this.ring(x, z, c, 1, ev.r || 14, 0.8, 0.12); this.disc(x, z, c, ev.r || 14, 0.5, 0.06, 0.25); this.flash(x, z, c, 25, 0.5, 4); this.shake(0.3, 0.3); break;
      case 'shieldup': this.ring(x, z, c, 0.2, 1.3, 0.35); break;
      case 'heal': this.burst(x, 0.5, z, c, 16, 1.5, 0.35, 1, { upward: true, lift: 2.5 }); break;
      case 'howl': this.ring(x, z, c, 0.5, 9, 0.7, 0.15); break;
      case 'vanish': this.burst(x, 1, z, 0x2a3a6a, 26, 3, 0.6, 0.7); break;
      case 'summon': this.column(x, z, c, 3, 0.7, 0.6); this.burst(x, 0.5, z, c, 20, 4, 0.4, 0.6); break;
      case 'enrage': this.ring(x, z, 0xff3a2a, 1, 6, 0.8); this.flash(x, z, 0xff3a2a, 25, 0.6); this.shake(0.4, 0.5); break;
      case 'death': this.burst(x, 0.8, z, 0x6a5a7a, 14, 2.5, 0.5, 0.8, { upward: true }); break;
      case 'pdeath': this.burst(x, 1, z, 0x7affd8, 40, 3, 0.5, 1.5, { upward: true, lift: 2 }); this.column(x, z, 0x7affd8, 8, 0.6, 1.2); break;
      case 'levelup': this.column(x, z, 0xffd76a, 9, 0.9, 1.2); this.ring(x, z, 0xffd76a, 0.5, 3, 0.8); this.burst(x, 0.5, z, 0xffe9a0, 50, 4, 0.4, 1.4, { upward: true, lift: 3 }); this.flash(x, z, 0xffd76a, 20, 0.8); break;
      case 'rankup': this.ring(x, z, 0x8fd0ff, 0.3, 1.4, 0.35); break;
      case 'flash': this.burst(x, 1, z, 0xfff6c0, 18, 3, 0.4, 0.4); this.burst(ev.x2, 1, ev.z2, 0xfff6c0, 22, 4, 0.45, 0.5); this.flash(ev.x2, ev.z2, 0xfff6c0, 12, 0.25); break;
      case 'flask': this.burst(x, 1.2, z, 0xff9b4a, 20, 1.5, 0.35, 1.2, { upward: true, lift: 2 }); break;
      case 'recall': this.ring(x, z, 0x8fd0ff, 1.5, 1.6, 6, 0.08, 0.6); break;
      case 'recallend': this.column(x, z, 0x8fd0ff, 6, 0.8, 0.7); this.burst(x, 0.5, z, 0x8fd0ff, 30, 4, 0.4, 0.8, { upward: true }); break;
      case 'stasis': this.column(x, z, c ?? 0xffd76a, 3, 0.9, 2.5); break;
      case 'rebirth': this.ring(x, z, 0xff9b4a, 0.5, 4, 0.7); this.burst(x, 1, z, 0xff9b4a, 50, 6, 0.5, 1); this.flash(x, z, 0xff9b4a, 25, 0.5); break;
      case 'sanctum': this.ring(x, z, 0xdfe7ff, 0.5, ev.r || 8, 0.6); break;
      case 'remnant': this.column(x, z, 0x7affd8, 6, 0.6, 1); this.burst(x, 1, z, 0x7affd8, 40, 4, 0.45, 1, { upward: true }); break;
      case 'kindle': this.column(x, z, 0xffb84a, 10, 1, 1.5); this.burst(x, 2, z, 0xffd76a, 60, 5, 0.5, 1.5, { upward: true }); this.flash(x, z, 0xffb84a, 30, 1); break;
      case 'rest': this.ring(x, z, 0xffb84a, 0.5, 8, 1.2); this.burst(x, 2, z, 0xffd76a, 40, 3, 0.4, 2, { upward: true }); break;
      case 'execute': this.column(x, z, 0xffd76a, 5, 0.5, 0.6); this.burst(x, 1, z, 0xffd76a, 30, 6, 0.5, 0.6); this.flash(x, z, 0xffd76a, 15, 0.3); break;
      case 'poise': this.burst(x, 2, z, 0xffffff, 4, 2, 0.3, 0.3); break;
      case 'stagger': this.ring(x, z, 0xffd94a, 1, 5, 0.6); this.burst(x, 2.5, z, 0xffd94a, 30, 5, 0.5, 0.8); this.shake(0.4, 0.3); break;
      case 'interrupt': this.burst(x, 1.8, z, 0xffffff, 14, 4, 0.35, 0.35); this.ring(x, z, 0xffffff, 0.3, 1.5, 0.3); break;
      case 'downed': this.ring(x, z, 0xff4a4a, 0.5, 2.4, 0.8); break;
      case 'revive': this.column(x, z, 0x9cff7a, 5, 0.7, 0.8); this.burst(x, 0.5, z, 0x9cff7a, 30, 3, 0.4, 1, { upward: true }); break;
      case 'muzzle': break;
      default: break;
    }
  }
}

// ---------------------------------------------------------------------------
// Projectile / area / telegraph views
// ---------------------------------------------------------------------------
const pgeo = {
  sph: new THREE.SphereGeometry(1, 10, 8), cone: new THREE.ConeGeometry(0.5, 1.5, 5).rotateX(Math.PI / 2), cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8).rotateX(Math.PI / 2),
  dodec: new THREE.DodecahedronGeometry(1, 0),
};
export function makeProjectileView(n) {
  const g = new THREE.Group();
  const col = new THREE.Color(n.c ?? 0xffffff);
  const glow = new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2.2), toneMapped: false });
  let core;
  switch (n.m) {
    case 'rocket': core = new THREE.Mesh(pgeo.cyl, new THREE.MeshStandardMaterial({ color: 0x3a3f55, metalness: 0.6, flatShading: true })); core.scale.set(0.25, 0.25, 0.8); g.add(core); { const t = new THREE.Mesh(pgeo.sph, glow); t.scale.setScalar(0.15); t.position.z = -0.45; g.add(t); } break;
    case 'mega': core = new THREE.Mesh(pgeo.cyl, new THREE.MeshStandardMaterial({ color: 0x8a2a3a, metalness: 0.5, flatShading: true })); core.scale.set(0.7, 0.7, 2.2); g.add(core); { const t = new THREE.Mesh(pgeo.cone, new THREE.MeshStandardMaterial({ color: 0xff4fa3, flatShading: true })); t.scale.setScalar(1.0); t.position.z = 1.5; g.add(t); const f = new THREE.Mesh(pgeo.sph, glow); f.scale.setScalar(0.45); f.position.z = -1.2; g.add(f); } break;
    case 'boulder': core = new THREE.Mesh(pgeo.dodec, new THREE.MeshStandardMaterial({ color: 0x8a8070, flatShading: true })); core.scale.setScalar(n.s || 0.8); core.castShadow = true; g.add(core); break;
    case 'thorn': core = new THREE.Mesh(pgeo.cone, glow); core.scale.setScalar(0.5); g.add(core); break;
    case 'bullet': core = new THREE.Mesh(pgeo.sph, glow); core.scale.set(0.12, 0.12, 0.35); g.add(core); break;
    case 'zap': core = new THREE.Mesh(pgeo.sph, glow); core.scale.set(0.3, 0.3, 1.4); g.add(core); break;
    default: core = new THREE.Mesh(pgeo.sph, glow); core.scale.setScalar(Math.max(0.12, n.s || 0.3)); g.add(core);
  }
  g.position.y = 1.1;
  g.userData = { color: col, model: n.m, size: n.s || 0.3, core };
  return g;
}

export function makeAreaView(n) {
  const g = new THREE.Group();
  const col = new THREE.Color(n.c ?? 0xffffff);
  const add = (geo, opacity, y = 0.06, extra = {}) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(extra.mult ?? 1.4), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })); m.position.y = y; g.add(m); return m; };
  const r = n.r || 1;
  const parts = {};
  switch (n.m) {
    case 'gate': {
      const pylonM = new THREE.MeshStandardMaterial({ color: 0x9aa6b8, metalness: 0.8, flatShading: true });
      for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 2.4, 6), pylonM); p.position.set(s * r, 1.2, 0); g.add(p); }
      parts.plane = add(new THREE.PlaneGeometry(r * 2, 2.2), 0.45, 1.1);
      g.rotation.y = n.rot; // local x spans the gate, perpendicular to the cast direction
      break;
    }
    case 'trap': {
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.1, 5, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6a6a70, metalness: 0.8, flatShading: true }));
      m.position.y = 0.12; g.add(m);
      for (let i = 0; i < 8; i++) { const t = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.25, 4), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.7 })); const a = i * Math.PI / 4; t.position.set(Math.cos(a) * 0.45, 0.25, Math.sin(a) * 0.45); g.add(t); }
      parts.glow = add(new THREE.CircleGeometry(0.9, 20).rotateX(-Math.PI / 2), 0.2, 0.05);
      break;
    }
    case 'barrier': parts.shell = (() => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.3), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); m.position.y = 1; g.add(m); return m; })(); break;
    case 'storm': parts.disc = add(new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2), 0.25); parts.rim = add(new THREE.RingGeometry(r * 0.94, r, 48).rotateX(-Math.PI / 2), 0.8, 0.07); parts.cloud = add(new THREE.CircleGeometry(r * 1.1, 24).rotateX(-Math.PI / 2), 0.25, 4.5); break;
    case 'puddle': parts.disc = add(new THREE.CircleGeometry(r, 28).rotateX(-Math.PI / 2), 0.35, 0.05, { mult: 1.0 }); break;
    default:
      parts.disc = add(new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2), n.m === 'volley' ? 0.12 : 0.22);
      parts.rim = add(new THREE.RingGeometry(r * 0.94, r, 48).rotateX(-Math.PI / 2), 0.75, 0.07);
  }
  g.userData = { parts, color: col, model: n.m, r };
  return g;
}

export function makeTeleView(n) {
  const g = new THREE.Group();
  const col = TELE_COL[n.lv || 0];
  const mk = (geo, op) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })); m.position.y = 0.05; g.add(m); return m; };
  let base, fill, edge;
  switch (n.sh) {
    case 'circle':
      base = mk(new THREE.CircleGeometry(n.r, 40).rotateX(-Math.PI / 2), 0.16);
      edge = mk(new THREE.RingGeometry(n.r * 0.95, n.r, 48).rotateX(-Math.PI / 2), 0.9);
      fill = mk(new THREE.CircleGeometry(n.r, 40).rotateX(-Math.PI / 2), 0.32);
      break;
    case 'ring':
      base = mk(new THREE.RingGeometry(n.r2, n.r, 64).rotateX(-Math.PI / 2), 0.16);
      edge = mk(new THREE.RingGeometry(n.r2, n.r2 + 0.15, 64).rotateX(-Math.PI / 2), 0.95);
      fill = mk(new THREE.RingGeometry(n.r2, n.r, 64).rotateX(-Math.PI / 2), 0.3);
      fill.userData.ring = true;
      break;
    case 'cone': {
      const half = (n.arc * Math.PI / 180) / 2;
      base = mk(new THREE.CircleGeometry(n.r, 32, -Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2), 0.16);
      fill = mk(new THREE.CircleGeometry(n.r, 32, -Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2), 0.34);
      edge = mk(new THREE.RingGeometry(n.r * 0.95, n.r, 32, 1, -Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2), 0.9);
      break;
    }
    case 'line':
      base = mk(new THREE.PlaneGeometry(n.w, n.l).rotateX(-Math.PI / 2).translate(0, 0, n.l / 2), 0.16);
      fill = mk(new THREE.PlaneGeometry(n.w, n.l).rotateX(-Math.PI / 2).translate(0, 0, n.l / 2), 0.34);
      edge = mk(new THREE.EdgesGeometry(new THREE.PlaneGeometry(n.w, n.l).rotateX(-Math.PI / 2).translate(0, 0, n.l / 2)), 0.9);
      g.remove(edge); edge = new THREE.LineSegments(edge.geometry, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.9, toneMapped: false })); edge.position.y = 0.06; g.add(edge);
      break;
  }
  g.userData = { fill, base, edge, sh: n.sh, lv: n.lv };
  return g;
}
export function updateTeleView(g, n, progress, t) {
  const u = g.userData;
  g.position.set(n.x, 0, n.z);
  g.rotation.y = n.f || 0;
  const p = clamp(progress, 0, 1);
  if (u.sh === 'line') u.fill.scale.set(1, 1, Math.max(0.001, p));
  else if (u.fill.userData.ring) { u.fill.material.opacity = 0.12 + 0.35 * p; }
  else u.fill.scale.set(Math.max(0.001, p), 1, Math.max(0.001, p));
  const pulse = p > 0.8 ? 0.5 + 0.5 * Math.sin(t * 40) : 1;
  u.edge.material.opacity = 0.9 * pulse;
}
const SHARED = new Set(Object.values(pgeo));
export function disposeView(g) { g.traverse((o) => { if (o.geometry && !SHARED.has(o.geometry)) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
