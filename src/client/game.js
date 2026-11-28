// Client game: renders snapshots from the host, predicts the local champion (guests),
// turns input into commands, and drives HUD / FX / audio.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CHAMPS, abilityFor, rankFor } from '../sim/champions.js';
import { ENEMY_DEFS } from '../sim/enemies.js';
import { FL } from '../sim/unit.js';
import { driveMove, orderRange } from '../sim/walker.js';
import { itemColor, itemName } from '../sim/items.js';
import { DT, INTERP_DELAY_GUEST, INTERP_DELAY_HOST } from '../config.js';
import { clamp, lerp, dist, angDiff, escapeHtml } from '../util.js';
import { buildUnitModel, buildDropModel, buildShrine, setShrineLit, buildRemnant } from './models.js';
import { WorldView, AMBIENCE } from './worldview.js';
import { FX, makeProjectileView, makeAreaView, makeTeleView, updateTeleView, disposeView } from './fx.js';
import { Overlay } from './overlay.js';
import { HUD } from './hud.js';
import { sfx, setVolume } from './audio.js';
import { actionForCode, bindsFrom, keyLabel } from './keys.js';
import { saveSettings } from './settings.js';
import { PerfMon } from './perfmon.js';

const CAM_OFF = new THREE.Vector3(0, 19, 11.9);
const ray = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector2();
const DMG_COL = ['#ff9a4a', '#c88bff', '#ffffff', '#5aff6a', '#bbbbbb'];

export class ClientGame {
  constructor(o) {
    this.world = o.world; this.session = o.session; this.isHost = o.isHost; this.settings = o.settings; this.char = o.char;
    this.champ = CHAMPS[o.char.champ]; this.form = this.champ.forms ? this.champ.forms[0] : null;
    this.myPid = o.pid; this.myId = 0; this.ps = null; this.myLevel = o.char.level;
    this.worldState = o.worldState || { lit: [], bosses: [] };
    this.onLeave = o.onLeave; this.onCharUpdate = o.onCharUpdate;
    this.views = new Map(); this.seen = new Set();
    this.timeOff = null;
    this.delay = this.isHost ? INTERP_DELAY_HOST : INTERP_DELAY_GUEST;
    this.me = { x: 0, z: 0, f: 0, order: null, path: null, repathT: 0, ep: 0, init: false };
    this.mouse = { sx: innerWidth / 2, sy: innerHeight / 2, x: 0, z: 0 };
    this.aim = null; this.amove = false; this.rmb = false; this.rmbT = 0;
    this.hoverUnit = null; this.hoverDrop = null; this.hoverObj = null; this.selected = null;
    this.keys = new Set();
    this.binds = bindsFrom(this.settings);
    this.posT = 0; this.fpsAcc = 0; this.fpsN = 0; this.fpsText = '';
    this.amb = { ...AMBIENCE.haven };
    this.t = 0;
    this.initRender(o.container);
    this.worldView = new WorldView(this.world, this.scene, this.settings);
    this.initEnvironment();
    try { this.renderer.compile(this.scene, this.camera); } catch { /* compile lazily instead */ }
    this.fx = new FX(this.scene, this.camera); this.fx.setScale(innerHeight);
    this.overlay = new Overlay(document.getElementById('overlay'));
    this.hud = new HUD(this);
    this.initIndicators();
    this.bindInput();
    this.running = true;
    this.lastFrame = performance.now();
    this._raf = requestAnimationFrame(() => this.frame());
  }

  // ---- rendering setup ------------------------------------------------------
  initRender(container) {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 2) * (+this.settings.pixelRatio || 1));
    r.setSize(innerWidth, innerHeight);
    r.shadowMap.enabled = this.settings.shadows; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.95;
    r.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = ''; container.appendChild(r.domElement);
    this.canvas = r.domElement;
    const sc = this.scene = new THREE.Scene();
    sc.background = new THREE.Color(0x9ec0c8);
    sc.fog = new THREE.Fog(0x9ec0c8, 38, 95);
    this.camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 220);
    this.hemi = new THREE.HemisphereLight(0xc8e2ff, 0x4a6a2a, 1.1); sc.add(this.hemi);
    const sun = this.sun = new THREE.DirectionalLight(0xfff0d6, 2.4);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const sc2 = sun.shadow.camera; sc2.left = -27; sc2.right = 27; sc2.top = 27; sc2.bottom = -27; sc2.near = 1; sc2.far = 90;
    sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
    sc.add(sun); sc.add(sun.target);
    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(sc, this.camera));
    // Bloom runs at half resolution: the glow is a blur anyway, so it looks the same at ~1/4 the cost.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.5, 0.5, 0.93);
    const bloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSetSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.bloom.enabled = this.settings.bloom;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    r.info.autoReset = false; // we reset once per frame so the monitor sees every pass
    this.perf = new PerfMon(r);
    this.perf.setMode(this.settings.perf ?? 2);
    this._onResize = () => {
      r.setSize(innerWidth, innerHeight); this.composer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
      this.overlay.resize(); this.fx.setScale(innerHeight);
    };
    addEventListener('resize', this._onResize);
  }
  // Settings were already written into this.settings by the settings UI; apply them live.
  applySetting(k, v) {
    const s = this.settings;
    s[k] = v;
    if (k === 'volume') setVolume(+v);
    if (k === 'shadows') { this.renderer.shadowMap.enabled = !!v; this.scene.traverse((o) => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => { m.needsUpdate = true; }); } }); }
    if (k === 'bloom') this.bloom.enabled = !!v;
    if (k === 'pixelRatio') { this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * +v); this._onResize(); }
    if (k === 'grass') this.worldView.setGrassDensity?.(+v);
    if (k === 'lightShafts') this.worldView.setLightShafts?.(!!v);
    if (k === 'binds') { this.binds = bindsFrom(s); this.hud.refreshKeyLabels(); }
    if (k === 'perf') this.perf.setMode(+v);
    saveSettings(s);
  }

  // Soft sky dome baked into an environment map: gives every lit surface a gentle,
  // colored fill light from all directions (no more flat grey shadow sides).
  initEnvironment() {
    const sky = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vD; void main(){
        float y = vD.y;
        vec3 top = vec3(0.45, 0.66, 0.95), hor = vec3(1.0, 0.93, 0.82), bot = vec3(0.32, 0.42, 0.24);
        vec3 c = y > 0.0 ? mix(hor, top, pow(y, 0.6)) : mix(hor, bot, pow(-y, 0.5));
        // warm sun glow
        float s = max(0.0, dot(vD, normalize(vec3(-0.45, 0.7, 0.4))));
        c += vec3(1.0, 0.85, 0.6) * pow(s, 12.0) * 1.5;
        gl_FragColor = vec4(c, 1.0); }`,
    });
    sky.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat));
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(sky, 0.02).texture;
    this.scene.environmentIntensity = 0.45;
    pm.dispose();
    this.blobGeo = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
    this.blobMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vP; void main(){ float r = length(vP); gl_FragColor = vec4(0.05, 0.07, 0.04, pow(max(0.0, 1.0 - r), 1.6) * 0.42); }' });
  }
  updateWorld(dt, mv) {
    const focus = mv ? { x: mv.rx, z: mv.rz } : { x: 0, z: 88 };
    const push = [];
    for (const v of this.views.values()) {
      if (v.kind !== 'u' || (v.n.fl & FL.DEAD)) continue;
      const d = Math.abs(v.rx - focus.x) + Math.abs(v.rz - focus.z);
      if (d > 30) continue;
      const r = v.isPlayer ? 0.55 : (ENEMY_DEFS[v.n.ty]?.r || 0.5);
      push.push([v.rx, v.rz, r + 0.55, d]);
    }
    push.sort((a, b) => a[3] - b[3]);
    const dir = this._sunDir || (this._sunDir = new THREE.Vector3());
    dir.copy(this.sun.position).sub(this.sun.target.position).normalize();
    this.worldView.update(dt, this.t, focus, push.slice(0, 10), { dir, color: this.sun.color });
  }
  initIndicators() {
    const mk = (geo, c, op) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); m.visible = false; m.position.y = 0.07; this.scene.add(m); return m; };
    this.ind = {
      range: mk(new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2), 0x9fd8ff, 0.5),
      circle: mk(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), 0x9fd8ff, 0.22),
      circleEdge: mk(new THREE.RingGeometry(0.93, 1, 48).rotateX(-Math.PI / 2), 0xc8ecff, 0.8),
      line: mk(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5), 0x9fd8ff, 0.25),
      hover: mk(new THREE.RingGeometry(0.85, 1, 32).rotateX(-Math.PI / 2), 0xff4a3a, 0.9),
      select: mk(new THREE.RingGeometry(0.85, 1, 32).rotateX(-Math.PI / 2), 0xffd76a, 0.7),
      self: mk(new THREE.RingGeometry(0.8, 1, 32).rotateX(-Math.PI / 2), 0x7aff7a, 0.55),
    };
  }

  // ---- views ------------------------------------------------------------------
  myView() { return this.views.get(this.myId); }
  enemyName(ty) { return ENEMY_DEFS[ty]?.name || ty; }
  serverNow() { return performance.now() / 1000 + (this.timeOff || 0); }

  onSnapshot(s) {
    if (s.st <= (this._lastSt || -1)) return;
    this._lastSt = s.st;
    const now = performance.now() / 1000;
    const off = s.st - now;
    if (this.timeOff == null || Math.abs(off - this.timeOff) > 0.4) this.timeOff = off;
    else this.timeOff += (off - this.timeOff) * 0.04;
    this.seen.clear();
    for (const n of s.e) {
      this.seen.add(n.i);
      let v = this.views.get(n.i);
      if (!v) { v = this.createView(n); if (!v) continue; this.views.set(n.i, v); }
      this.updateView(v, n, s.st);
    }
    for (const [id, v] of this.views) if (!this.seen.has(id)) this.removeView(v);
  }

  createView(n) {
    const v = { id: n.i, kind: n.k, n, buf: [], rx: n.x, rz: n.z, ry: 0, rf: n.f || 0, obj: null, rig: null, height: 1.5, anim: { atk: -1, cast: -1, wind: -1, t: Math.random() * 10, atkN: 0 }, speed: 0, flashT: 0 };
    switch (n.k) {
      case 'u': {
        const rig = buildUnitModel(n.ty);
        v.rig = rig; v.obj = rig.root; v.height = rig.height;
        if (n.af) { rig.root.scale.multiplyScalar(1.15); v.height *= 1.15; }
        if (rig.setForm && n.ch) rig.setForm(n.ch);
        if ((n.fl & FL.ELITE) || (n.fl & (FL.BOSS | FL.MINIBOSS))) {
          const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: n.fl & FL.ELITE ? new THREE.Color(1.8, 1.2, 0.3) : new THREE.Color(1.8, 0.3, 0.3), transparent: true, opacity: 0.6, toneMapped: false, depthWrite: false }));
          const R = (ENEMY_DEFS[n.ty]?.r || 0.6) * 1.3 / rig.root.scale.x; ring.scale.set(R, 1, R); ring.position.y = 0.06; rig.root.add(ring);
        }
        if (n.pid) v.isPlayer = true;
        {
          const blobS = new THREE.Mesh(this.blobGeo, this.blobMat);
          const R = (n.pid ? 0.65 : (ENEMY_DEFS[n.ty]?.r || 0.5) * 1.35) / rig.root.scale.x;
          blobS.scale.set(R, 1, R); blobS.position.y = 0.04; blobS.renderOrder = 1; rig.root.add(blobS);
        }
        break;
      }
      case 'p': v.obj = makeProjectileView(n); break;
      case 'a': v.obj = makeAreaView(n); break;
      case 't': v.obj = makeTeleView(n); sfxForTele(n); break;
      case 'd': v.obj = buildDropModel(n.it, itemColor(n.it)); break;
      case 'r': v.obj = buildRemnant(); break;
      case 'o':
        if (n.sub === 'shrine') { v.obj = buildShrine(n.sid === 'haven'); setShrineLit(v.obj, !!n.lit); v.lit = !!n.lit; }
        else { const rig = buildUnitModel('merchant'); v.rig = rig; v.obj = rig.root; v.obj.rotation.y = 0.6; }
        break;
      default: return null;
    }
    v.obj.position.set(n.x, v.obj.position.y || 0, n.z);
    this.scene.add(v.obj);
    if (n.k === 't') updateTeleView(v.obj, n, 0, this.t);
    return v;
  }
  updateView(v, n, st) {
    const prev = v.n; v.n = n;
    v.buf.push({ t: st, x: n.x, z: n.z, f: n.f || 0, y: n.y || 0 });
    if (v.buf.length > 8) v.buf.shift();
    if (n.k === 'u') {
      if (v.rig.setForm && n.ch && n.ch !== v.form) { v.form = n.ch; v.rig.setForm(n.ch); }
      if ((n.fl & FL.DEAD) && !(prev.fl & FL.DEAD)) { v.deadT = 0; if (n.tm === 2) sfx('hit', 0.5); }
      if (!(n.fl & FL.DEAD) && (prev.fl & FL.DEAD)) v.deadT = undefined;
      if (n.fl & FL.BOSS && !(n.fl & FL.RETURN) && n.h < n.H) v.engaged = true;
      if (n.fl & FL.RETURN) v.engaged = false;
    }
    if (n.k === 'o' && n.sub === 'shrine' && !!n.lit !== v.lit) { v.lit = !!n.lit; setShrineLit(v.obj, v.lit); }
    if (n.k === 'a' && v.obj) v.obj.userData.t = n.t;
  }
  removeView(v) {
    this.scene.remove(v.obj);
    if (v.kind === 'p' || v.kind === 'a' || v.kind === 't' || v.kind === 'd' || v.kind === 'r') disposeView(v.obj);
    if (v.kind === 'p') { const u = v.obj.userData; this.fx.burst(v.rx, 1.1, v.rz, u.color.getHex(), 6, 2, 0.3, 0.25); }
    this.views.delete(v.id);
    if (this.hoverUnit === v) this.hoverUnit = null;
    if (this.selected === v) this.selected = null;
  }

  interp(v, rt) {
    const b = v.buf; if (!b.length) return;
    let s0 = b[0], s1 = b[b.length - 1];
    if (rt >= s1.t) {
      // small extrapolation for fast movers (projectiles)
      if (v.kind === 'p' && b.length >= 2) { const a = b[b.length - 2], dtt = s1.t - a.t || DT; const e = Math.min(0.12, rt - s1.t); v.rx = s1.x + (s1.x - a.x) / dtt * e; v.rz = s1.z + (s1.z - a.z) / dtt * e; }
      else { v.rx = s1.x; v.rz = s1.z; }
      v.rf = s1.f; v.ry = s1.y; return;
    }
    for (let i = b.length - 1; i > 0; i--) if (b[i - 1].t <= rt) { s0 = b[i - 1]; s1 = b[i]; break; }
    if (rt <= s0.t) { v.rx = s0.x; v.rz = s0.z; v.rf = s0.f; v.ry = s0.y; return; }
    const k = clamp((rt - s0.t) / Math.max(1e-4, s1.t - s0.t), 0, 1);
    v.rx = lerp(s0.x, s1.x, k); v.rz = lerp(s0.z, s1.z, k); v.ry = lerp(s0.y, s1.y, k);
    v.rf = s0.f + angDiff(s0.f, s1.f) * k;
  }

  // ---- network inputs --------------------------------------------------------------
  onPstate(ps) {
    this.ps = ps; this.myId = ps.id; this.myLevel = ps.lv;
    if (ps.form !== this.form) this.form = ps.form;
    if (!this.isHost && ps.ep !== this.me.ep && !this._awaitEp) { /* epoch handled by setpos */ }
  }
  onChar(char) { this.char = char; this.hud.renderEquip(); if (this.hud.open) this.hud.renderPanel(); this.onCharUpdate?.(char); }
  onEvents(list) {
    for (const ev of list) {
      switch (ev.e) {
        case 'fx': this.onFx(ev); break;
        case 'dmg': this.onDmg(ev); break;
        case 'xp': if (ev.a > 0) this.overlay.addText(ev.x, 2.6, ev.z, `+${ev.a} XP${ev.r ? ' ' + ev.r : ''}`, '#c8a0ff', ev.r ? 15 : 12, { vy: -40, life: 1.4 }); break;
        case 'gold': this.overlay.addText(ev.x, 1.8, ev.z, `+${ev.a}g`, '#ffd76a', 12, { vy: -50, life: 1.1 }); sfx('coin', 0.5); break;
        case 'drop': sfx(ev.tier >= 4 ? 'legendary' : ev.tier >= 2 || ev.emp ? 'loot' : 'coin', ev.tier >= 2 ? 1 : 0.4); if (ev.tier >= 4) this.hud.banner('LEGENDARY DROP', '', 'legend'); break;
        case 'toast': this.hud.toast(ev.msg, ev.kind); if (ev.kind === 'boss') this.hud.banner(ev.msg, '', 'boss'); break;
        case 'levelup': this.hud.banner(`LEVEL ${ev.lv}`, ev.lv <= 18 ? 'Skill point available — Ctrl+Q/W/E/R' : 'Mastery gained', 'level'); sfx('levelup'); break;
        case 'died': this.hud.showDeath(ev); sfx('death'); break;
        case 'respawned': this.me.order = null; break;
        case 'downed': this.hud.banner('DOWNED', 'Hold on — an ally can revive you', 'bad'); sfx('hurt'); break;
        case 'revived': this.hud.banner('REVIVED', '', 'good'); sfx('heal'); break;
        case 'victory': this.hud.banner(ev.boss ? 'ENEMY FELLED' : 'GREAT FOE VANQUISHED', ev.name, 'victory'); sfx('kindle'); break;
        case 'menu': if (ev.m === 'shop') { if (!ev.keep || this.hud.open === 'shop') this.hud.openShop(ev.stock); } else if (ev.m === 'shrine') { this.worldState.lit = ev.lit; this.hud.openShrine(ev); } break;
        case 'setpos': this.me.x = ev.x; this.me.z = ev.z; this.me.ep = ev.ep; this.me.path = null; this.me.init = true; if (!ev.keep) this.me.order = null; break;
        case 'order': this.me.order = ev.o; this.me.path = null; break;
        case 'rested': this.hud.banner('RESTED', ev.name, 'rest'); sfx('kindle'); break;
        case 'gate': this.world.setGate(ev.closed); this.worldView.setGate(ev.closed); break;
        case 'chat': this.hud.chat(ev.from, ev.msg, ev.sys); break;
        default: break;
      }
    }
  }
  onFx(ev) {
    const v = ev.id ? this.views.get(ev.id) : null;
    switch (ev.n) {
      case 'anim':
        if (!v) return;
        if (ev.a === 'atk') { v.anim.atk = 0; v.anim.atkD = Math.max(0.18, ev.d / 0.55); v.anim.atkN++; if (v.isPlayer) sfx(v.n.ty === 'pip' || v.n.ty === 'ozric' || v.n.ty === 'aurelle' || (v.n.ty === 'kaelen' && v.form === 'cannon') ? 'shoot' : 'swing', v.id === this.myId ? 0.7 : 0.3); }
        else if (ev.a === 'cast') { v.anim.cast = 0; v.anim.castD = ev.d; if (v.id === this.myId) sfx('cast', 0.6); }
        else if (ev.a === 'wind') { v.anim.wind = 0; v.anim.windD = ev.d; v.anim.windKind = ev.k; }
        else if (ev.a === 'charge') { v.anim.charging = ev.d; }
        return;
      case 'tell':
        if (v) v.tellT = 0.25;
        if (ev.lv >= 1) sfx(ev.lv === 2 ? 'lethal' : 'tell', 0.6);
        return;
      case 'alert': if (v) this.overlay.addText(ev.x, (v.height || 1.5) + 1.0, ev.z, '!', '#ff4a3a', 26, { vy: -20, life: 0.8 }); return;
      case 'levelup': case 'flash': case 'flask': case 'kindle': case 'stagger': sfx(ev.n === 'levelup' ? 'levelup' : ev.n); break;
      case 'slam': sfx('slam', 0.8); break;
      case 'explode': case 'bigexplode': case 'burst': sfx('boom', ev.n === 'bigexplode' ? 1 : 0.5); break;
      case 'beam': sfx('zap', 0.5); break;
      case 'transform': sfx('cast'); break;
      case 'heal': case 'revive': sfx('heal', 0.5); break;
      case 'death': if (v) v.deadT = 0; break;
    }
    this.fx.play(ev, this);
  }
  onDmg(ev) {
    const v = this.views.get(ev.id);
    if (v) v.flashT = 0.1;
    const mine = ev.src === this.myId, onMe = ev.id === this.myId;
    const y = (v ? v.height : 1.8) + 0.4;
    if (!this.settings.dmgNumbers && !onMe) { if (mine && !ev.dot && ev.ty < 3) sfx(ev.cr ? 'crit' : 'hit', 0.6); return; }
    if (ev.ty === 3) { if (onMe || mine) this.overlay.addText(ev.x, y, ev.z, '+' + ev.a, DMG_COL[3], 14, { vy: -45 }); return; }
    if (ev.ty === 4) { if (onMe || mine) this.overlay.addText(ev.x, y, ev.z, 'Immune', '#ddd', 13); return; }
    if (onMe) {
      this.overlay.addText(ev.x, y, ev.z, '-' + ev.a, '#ff3a3a', ev.a > 100 ? 18 : 14, { vy: -60 });
      if (!ev.dot) sfx('hurt', 0.8);
      const me = this.myView();
      if (me && ev.a > me.n.H * 0.18) { this.fx.shake(0.5, 0.25); this.flashScreen(); }
    } else if (mine) {
      this.overlay.addText(ev.x, y, ev.z, String(ev.a) + (ev.cr ? '!' : ''), ev.cr ? '#ffd23a' : DMG_COL[ev.ty], ev.cr ? 22 : ev.dot ? 12 : 15, { crit: !!ev.cr });
      if (!ev.dot) sfx(ev.cr ? 'crit' : 'hit', 0.6);
    } else if (v && v.n.tm === 2 && !ev.dot) sfx('hit', 0.15);
  }
  flashScreen() { const el = document.getElementById('hitflash'); el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); }

  // ---- commands --------------------------------------------------------------
  cmd(c) { this.session.cmd(c); }
  orderMove(x, z, marker = true) {
    this.cmd({ c: 'move', x, z });
    this.me.order = { t: 'move', x, z }; this.me.path = null;
    if (marker) this.fx.ring(x, z, 0x7aff7a, 0.9, 0.2, 0.35, 0.09, 1);
  }
  sendChat(msg) { this.session.chat(msg); }
  roomLabel() { return this.session.label ? this.session.label() : ''; }
  respawnName() { const s = this.world.shrines.find((q) => q.id === this.ps?.respawn); return s ? s.name : 'Haven Fountain'; }
  partyPanelHtml() { return this.session.partyHtml ? this.session.partyHtml() : ''; }
  wirePartyPanel(p) { this.session.wireParty?.(p, this); }
  leave() { this.session.saveNow?.(); this.destroy(); this.onLeave?.(); }

  // ---- input ---------------------------------------------------------------------
  bindInput() {
    const cv = this.canvas;
    this._h = {
      move: (e) => { this.mouse.sx = e.clientX; this.mouse.sy = e.clientY; },
      down: (e) => this.onMouseDown(e),
      up: (e) => { if (e.button === 2) this.rmb = false; },
      ctx: (e) => e.preventDefault(),
      kd: (e) => this.onKeyDown(e),
      ku: (e) => this.onKeyUp(e),
      blur: () => { this.rmb = false; this.keys.clear(); },
    };
    addEventListener('mousemove', this._h.move);
    cv.addEventListener('mousedown', this._h.down);
    addEventListener('mouseup', this._h.up);
    cv.addEventListener('contextmenu', this._h.ctx);
    addEventListener('keydown', this._h.kd);
    addEventListener('keyup', this._h.ku);
    addEventListener('blur', this._h.blur);
  }
  unbindInput() {
    removeEventListener('mousemove', this._h.move); this.canvas.removeEventListener('mousedown', this._h.down);
    removeEventListener('mouseup', this._h.up); this.canvas.removeEventListener('contextmenu', this._h.ctx);
    removeEventListener('keydown', this._h.kd); removeEventListener('keyup', this._h.ku); removeEventListener('blur', this._h.blur);
  }
  pickGround() {
    tmpV2.set((this.mouse.sx / innerWidth) * 2 - 1, -(this.mouse.sy / innerHeight) * 2 + 1);
    ray.setFromCamera(tmpV2, this.camera);
    if (ray.ray.intersectPlane(groundPlane, tmpV)) { this.mouse.x = tmpV.x; this.mouse.z = tmpV.z; }
  }
  pickHover() {
    const mx = this.mouse.sx, my = this.mouse.sy;
    let best = null, bd = 1e9, bestD = null, bdd = 1e9, bestO = null;
    for (const v of this.views.values()) {
      if (v.kind === 'u') {
        const n = v.n; if (n.tm !== 2 || (n.fl & FL.DEAD) || (n.fl & FL.RETURN)) continue;
        if ((n.fl & FL.STEALTH)) continue;
        const R = (ENEMY_DEFS[n.ty]?.r || 0.5) + 0.35;
        const top = this.overlay.project(this.camera, v.rx, v.height * 0.55, v.rz);
        const foot = this.overlay.project(this.camera, v.rx, 0, v.rz);
        const edge = this.overlay.project(this.camera, v.rx + R, 0, v.rz);
        const rp = Math.max(18, Math.abs(edge.x - foot.x));
        const dx = mx - top.x, dyTop = my - top.y, dyFoot = my - foot.y;
        const inside = Math.abs(dx) < rp && my > top.y - rp && my < foot.y + rp * 0.6;
        const d = Math.hypot(dx, Math.min(Math.abs(dyTop), Math.abs(dyFoot)));
        if (inside && d < bd) { bd = d; best = v; }
      } else if (v.kind === 'd') {
        const p = this.overlay.project(this.camera, v.rx, 0.9, v.rz);
        const d = Math.hypot(mx - p.x, my - (p.y - 11));
        if (d < 40 && d < bdd) { bdd = d; bestD = v; }
      } else if (v.kind === 'o') {
        const p = this.overlay.project(this.camera, v.rx, 1.4, v.rz);
        if (Math.hypot(mx - p.x, my - p.y) < 50) bestO = v;
      }
    }
    this.hoverUnit = best; this.hoverDrop = best ? null : bestD; this.hoverObj = best || bestD ? null : bestO;
    document.body.classList.toggle('cur-attack', !!best || this.amove);
    document.body.classList.toggle('cur-loot', !best && !!(bestD || bestO));
  }
  onMouseDown(e) {
    if (!this.ps) return;
    if (e.button === 2) {
      if (this.aim) { this.cancelAim(); return; }
      this.amove = false;
      this.rightClick(true);
      this.rmb = true; this.rmbT = 0.15;
    } else if (e.button === 0) {
      if (this.amove) { this.amove = false; this.cmd({ c: 'amove', x: this.mouse.x, z: this.mouse.z }); this.me.order = { t: 'amove', x: this.mouse.x, z: this.mouse.z }; this.me.path = null; this.fx.ring(this.mouse.x, this.mouse.z, 0xff4a3a, 0.9, 0.2, 0.35, 0.09, 1); return; }
      if (this.aim) { this.releaseAim(); return; }
      this.selected = this.hoverUnit;
    }
  }
  rightClick(fresh) {
    if (this.hoverUnit) {
      if (!fresh) return;
      this.cmd({ c: 'attack', id: this.hoverUnit.id }); this.me.order = { t: 'attack', id: this.hoverUnit.id }; this.me.path = null;
      this.selected = this.hoverUnit; this.fx.ring(this.hoverUnit.rx, this.hoverUnit.rz, 0xff4a3a, 1.2, 0.4, 0.3, 0.09, 1);
      return;
    }
    if (fresh && this.hoverDrop) { this.cmd({ c: 'pickup', id: this.hoverDrop.id }); this.me.order = { t: 'pickup', id: this.hoverDrop.id }; this.me.path = null; return; }
    if (fresh && this.hoverObj) { this.cmd({ c: 'interact', id: this.hoverObj.id }); this.me.order = { t: 'interact', id: this.hoverObj.id }; this.me.path = null; return; }
    this.orderMove(this.mouse.x, this.mouse.z, fresh);
  }
  onKeyDown(e) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (!this.ps) return;
    if (e.code === 'Escape') { if (this.aim) this.cancelAim(); else if (this.amove) this.amove = false; else if (this.hud.open) this.hud.close(); else this.hud.toggle('menu'); return; }
    if (e.code === 'Tab') { e.preventDefault(); return; }
    const act = actionForCode(this.binds, e.code);
    if (!act) return;
    if (['Q', 'W', 'E', 'R'].includes(act)) {
      if (e.repeat) return;
      if (e.ctrlKey || e.altKey) { e.preventDefault(); this.cmd({ c: 'lvl', k: act }); sfx('ui'); return; }
      this.beginAim(act); return;
    }
    if (e.ctrlKey || e.metaKey) return; // leave browser shortcuts alone
    switch (act) {
      case 'D': this.cmd({ c: 'flash', x: this.mouse.x, z: this.mouse.z }); break;
      case 'F': this.cmd({ c: 'flask' }); break;
      case 'recall': this.cmd({ c: 'recall' }); this.me.order = null; this.me.path = null; break;
      case 'amove': this.amove = true; break;
      case 'stop': this.cmd({ c: 'stop' }); this.me.order = null; this.me.path = null; break;
      case 'item1': case 'item2': case 'item3': case 'item4': case 'item5': case 'item6': this.cmd({ c: 'item', s: +act.slice(4) - 1 }); break;
      case 'inv': this.hud.toggle('inv'); break;
      case 'char': this.hud.toggle('char'); break;
      case 'party': this.hud.toggle('party'); break;
      case 'help': this.hud.toggle('help'); break;
      case 'chat': e.preventDefault(); this.hud.focusChat(); break;
      default: break;
    }
  }
  onKeyUp(e) {
    if (this.aim && this.binds[this.aim.k] === e.code) this.releaseAim();
  }
  keyLabel(action) { return keyLabel(this.binds[action]); }
  beginAim(K) {
    const ab = abilityFor(this.champ, K, this.form); if (!ab) return;
    if (ab.type === 'passive') { this.hud.toast(`${ab.name} is passive`, 'info'); return; }
    if (ab.type === 'self' || ab.type === 'toggle') { this.cmd({ c: 'cast', k: K, x: this.mouse.x, z: this.mouse.z }); return; }
    if (ab.type === 'charge') this.cmd({ c: 'cast', k: K, ph: 'down', x: this.mouse.x, z: this.mouse.z });
    this.aim = { k: K, ab, t: 0 };
  }
  releaseAim() {
    const a = this.aim; if (!a) return;
    this.aim = null;
    const c = { c: 'cast', k: a.k, x: this.mouse.x, z: this.mouse.z };
    if (a.ab.type === 'unit' && this.hoverUnit) c.id = this.hoverUnit.id;
    if (a.ab.type === 'charge') c.ph = 'up';
    this.cmd(c);
  }
  cancelAim() { if (this.aim?.ab.type === 'charge') this.cmd({ c: 'cast', k: this.aim.k, ph: 'up', x: this.mouse.x, z: this.mouse.z }); this.aim = null; }

  // ---- prediction (guests) ----------------------------------------------------------
  predict(dt, mv) {
    const me = this.me, n = mv.n, ps = this.ps;
    if (!me.init) { me.x = n.x; me.z = n.z; me.f = n.f; me.init = true; me.ep = ps.ep; }
    const locked = n.fl & (FL.FORCED | FL.STUN | FL.DEAD | FL.DOWNED);
    if (locked) { me.x = n.x; me.z = n.z; me.path = null; return; }
    const canMove = !(n.fl & (FL.ROOT | FL.CASTING)) && !(ps.lock > 0);
    driveMove(me, {
      world: this.world, ms: ps.st.ms, canMove,
      targetPos: (id) => { const v = this.views.get(id); return v ? { x: v.rx, z: v.rz, r: v.kind === 'u' ? (ENEMY_DEFS[v.n.ty]?.r || 0.5) : 0 } : null; },
      rangeFor: (o, tp) => {
        if (o.t === 'cast') { const ab = abilityFor(this.champ, o.k, this.form); return orderRange(o, tp, 0, 0.5, ab && ab.range ? ab.range(rankFor(this.champ, o.k, ps.ranks, ps.lv), { chargeFrac: 0 }) : 2); }
        return orderRange(o, tp, ps.st.range, 0.5, 0);
      },
    }, dt);
    // safety: drift correction toward authority when idle
    const d = dist(me.x, me.z, n.x, n.z);
    if (d > 6) { me.x = n.x; me.z = n.z; }
    this.posT -= dt;
    if (this.posT <= 0) {
      this.posT = DT;
      this.session.sendPos({ c: 'pos', x: Math.round(me.x * 100) / 100, z: Math.round(me.z * 100) / 100, f: Math.round(me.f * 100) / 100, ep: me.ep, cst: Math.round(this.serverNow() * 1000) / 1000 });
    }
  }

  // ---- frame loop ----------------------------------------------------------------
  frame() {
    if (!this.running) return;
    this._raf = requestAnimationFrame(() => this.frame());
    const now = performance.now();
    const cap = +this.settings.fpsCap;
    if (cap > 0 && now - this.lastFrame < 1000 / cap - 0.5) return;
    const rawDt = (now - this.lastFrame) / 1000; this.lastFrame = now;
    const dt = Math.min(rawDt, 0.1);
    const cpu0 = performance.now();
    this.t += dt;
    this.session.update?.(dt);
    this.fpsText = '';
    const rt = this.serverNow() - this.delay;
    const mv = this.myView();
    for (const v of this.views.values()) {
      if (v.kind === 'u' || v.kind === 'p' || v.kind === 'a' || v.kind === 'd') {
        const px = v.rx, pz = v.rz;
        if (v === mv && !this.isHost && this.ps) { this.predict(dt, v); v.rx = this.me.x; v.rz = this.me.z; v.rf = this.me.f; v.ry = v.n.y || 0; if (v.n.fl & (FL.FORCED | FL.STUN | FL.CASTING)) v.rf = v.n.f; }
        else this.interp(v, rt);
        if (v.kind === 'u') { const sp = Math.hypot(v.rx - px, v.rz - pz) / Math.max(dt, 1e-3); v.speed = lerp(v.speed, Math.min(sp, 12), Math.min(1, dt * 12)); }
      } else { v.rx = v.n.x; v.rz = v.n.z; }
      this.updateVisual(v, dt);
    }
    this.pickGround();
    this.pickHover();
    // held right mouse = continuous move
    if (this.rmb && !this.aim) { this.rmbT -= dt; if (this.rmbT <= 0) { this.rmbT = 0.15; if (!this.hoverUnit) this.rightClick(false); } }
    this.updateIndicators(dt, mv);
    this.updateCamera(dt, mv);
    this.fx.update(dt);
    this.updateWorld(dt, mv);
    this.ambient(dt, mv);
    this.hud.update(dt);
    this.renderer.info.reset();
    this.perf.beginGpu();
    this.composer.render();
    this.perf.endGpu();
    this.overlay.draw(this, dt);
    const ri = this.renderer.info.render;
    this.perf.frame(rawDt, performance.now() - cpu0, { sim: this.session.simMs, ping: this.session.ping, calls: ri.calls, tris: ri.triangles });
  }

  updateVisual(v, dt) {
    const o = v.obj; const n = v.n;
    o.position.x = v.rx; o.position.z = v.rz;
    if (v.kind === 'u') {
      o.position.y = v.ry || 0;
      o.rotation.y = v.rf;
      const a = v.anim; a.t += dt;
      if (a.atk >= 0) { a.atk += dt / a.atkD; if (a.atk >= 1) a.atk = -1; }
      if (a.cast >= 0) { a.cast += dt / Math.max(0.2, a.castD); if (a.cast >= 1) a.cast = -1; }
      if (a.wind >= 0) { a.wind += dt / Math.max(0.1, a.windD); if (a.wind >= 1) { a.wind = -1; a.atk = 0; a.atkD = 0.3; } }
      if (a.charging > 0) a.charging -= dt;
      if (v.deadT !== undefined) v.deadT += dt;
      const st = { speed: v.speed, t: a.t, atk: a.atk, atkN: a.atkN, cast: a.cast, wind: a.wind, windKind: a.windKind, charging: a.charging > 0, dead: n.fl & FL.DEAD ? (v.deadT || 0) + 0.01 : 0, stun: !!(n.fl & FL.STUN), downed: !!(n.fl & FL.DOWNED), channel: !!(n.fl & FL.CHANNEL) };
      v.rig.anim?.(st, dt);
      // fade out corpses
      if (n.fl & FL.DEAD && v.deadT > 1.5) o.position.y = -(v.deadT - 1.5) * 0.8;
      // hit flash / tell flash / stealth / brush transparency
      let ei = 0, ecol = null;
      if (v.flashT > 0) { v.flashT -= dt; ei = 0.6; ecol = 0xffffff; }
      if (v.tellT > 0) { v.tellT -= dt; ei = Math.max(ei, 0.8); ecol = 0xff3a2a; }
      const want = ei > 0 ? ecol + ':' + ei : '';
      if (want !== v._emi) {
        v._emi = want;
        for (const m of v.rig.M?.list || []) { if (ei > 0) { m.emissive.set(ecol); m.emissiveIntensity = ei; } else { m.emissive.copy(m.userData.baseEmissive); m.emissiveIntensity = m.userData.baseEI; } }
      }
      const ghost = (n.fl & FL.STEALTH) ? 0.25 : (v.id === this.myId && (n.fl & FL.BRUSH)) ? 0.55 : (n.fl & FL.INVULN) ? 0.7 : 1;
      if (ghost !== v._ghost) {
        v._ghost = ghost;
        for (const m of v.rig.M?.list || []) { m.transparent = ghost < 1 || m.userData.wasTransparent; m.opacity = ghost; m.needsUpdate = true; }
      }
    } else if (v.kind === 'p') {
      const prev = v._pp; o.position.y = 1.1;
      if (prev) { const dx = v.rx - prev[0], dz = v.rz - prev[1]; if (dx * dx + dz * dz > 1e-5) o.rotation.y = Math.atan2(dx, dz); }
      v._pp = [v.rx, v.rz];
      const u = o.userData;
      const big = u.model === 'mega' ? 4 : u.model === 'boulder' ? 0 : 1;
      for (let i = 0; i < big + 1; i++) this.fx.p.emit(v.rx + (Math.random() - 0.5) * 0.15, 1.1 + (Math.random() - 0.5) * 0.15, v.rz + (Math.random() - 0.5) * 0.15, 0, 0.2, 0, u.color, (u.size || 0.3) * (u.model === 'mega' ? 3 : 1.6), 0.25 + Math.random() * 0.15);
    } else if (v.kind === 'a') {
      const u = o.userData; const t = this.t;
      const k = clamp((n.t || 0) / Math.max(0.01, n.d), 0, 1);
      if (u.parts.rim) u.parts.rim.material.opacity = 0.5 + Math.sin(t * 6) * 0.2;
      if (u.parts.disc) u.parts.disc.rotation.y += dt * (u.model === 'gravity' || u.model === 'storm' ? 1.5 : 0.3);
      if (u.parts.cloud) { u.parts.cloud.rotation.y -= dt; if (Math.random() < dt * 5) { const a = Math.random() * 6.28, r = Math.random() * u.r; this.fx.beam(v.rx + Math.cos(a) * r, v.rz + Math.sin(a) * r, v.rx + Math.cos(a) * r + 0.01, v.rz + Math.sin(a) * r + 0.01, 0xff8ae8, 0.18, 0.12, 2.2); this.fx.p.emit(v.rx + Math.cos(a) * r, 0.2, v.rz + Math.sin(a) * r, 0, 2, 0, u.color, 0.6, 0.3); } }
      if (u.parts.shell) u.parts.shell.material.opacity = 0.18 + Math.sin(t * 20) * 0.06;
      if (u.parts.plane) u.parts.plane.material.opacity = 0.3 + Math.sin(t * 10) * 0.12;
      if (u.parts.glow) u.parts.glow.material.opacity = (n.t > 0.5 ? 0.35 : 0.1) + Math.sin(t * 8) * 0.05;
      if (u.model === 'field' && Math.random() < dt * 30) { const a = Math.random() * 6.28, r = Math.random() * u.r; this.fx.p.emit(v.rx + Math.cos(a) * r, 0.3, v.rz + Math.sin(a) * r, 0, 2.5, 0, u.color, 0.3, 0.4); }
      if ((u.model === 'puddle' || u.model === 'sunfield') && Math.random() < dt * 12) { const a = Math.random() * 6.28, r = Math.random() * u.r; this.fx.p.emit(v.rx + Math.cos(a) * r, 0.1, v.rz + Math.sin(a) * r, 0, 1.2, 0, u.color, 0.35, 0.8); }
      if (k > 0.85 && u.parts.disc) u.parts.disc.material.opacity *= 0.95;
    } else if (v.kind === 't') {
      updateTeleView(o, n, (this.serverNow() - n.t0) / n.d, this.t);
    } else if (v.kind === 'd') {
      const sp = o.userData.spin; if (sp) { sp.rotation.y += dt * 1.5; sp.position.y = 0.35 + Math.sin(this.t * 2 + v.id) * 0.08; }
    } else if (v.kind === 'r') {
      const u = o.userData; u.core.position.y = 1 + Math.sin(this.t * 2) * 0.15; u.ring.rotation.y += dt;
      if (Math.random() < dt * 20) this.fx.p.emit(v.rx + (Math.random() - 0.5), 0.4, v.rz + (Math.random() - 0.5), 0, 1.5, 0, new THREE.Color(0x7affd8), 0.3, 1.2);
    } else if (v.kind === 'o') {
      if (v.n.sub === 'shrine') { const u = o.userData; u.crystal.rotation.y += dt; u.crystal.position.y = (v.n.sid === 'haven' ? 3.3 : 2.1) + Math.sin(this.t * 1.5) * 0.12; if (v.lit && Math.random() < dt * 10) this.fx.p.emit(v.rx + (Math.random() - 0.5) * 0.6, u.crystal.position.y, v.rz + (Math.random() - 0.5) * 0.6, 0, 1.2, 0, new THREE.Color(0xffb84a), 0.3, 1.2); }
      else { v.rig.anim({ speed: 0, t: this.t, atk: -1, cast: -1, wind: -1 }, dt); }
    }
  }

  updateIndicators(dt, mv) {
    const I = this.ind;
    for (const k in I) I[k].visible = false;
    if (!mv) return;
    // hover / selection rings
    if (this.hoverUnit) { const v = this.hoverUnit, R = (ENEMY_DEFS[v.n.ty]?.r || 0.5) + 0.25; I.hover.visible = true; I.hover.position.set(v.rx, 0.07, v.rz); I.hover.scale.set(R, 1, R); }
    if (this.selected && this.views.has(this.selected.id) && this.selected !== this.hoverUnit && !(this.selected.n.fl & FL.DEAD)) { const v = this.selected, R = (ENEMY_DEFS[v.n.ty]?.r || 0.5) + 0.3; I.select.visible = true; I.select.position.set(v.rx, 0.07, v.rz); I.select.scale.set(R, 1, R); }
    I.self.visible = true; I.self.position.set(mv.rx, 0.07, mv.rz); I.self.scale.set(0.75, 1, 0.75);
    if (this.amove && this.ps) { I.range.visible = true; I.range.position.set(mv.rx, 0.07, mv.rz); const R = this.ps.st.range + 0.5; I.range.scale.set(R, 1, R); I.range.material.color.set(0xff6a5a); }
    const a = this.aim; if (!a || !this.ps) { I.range.material.color.set(this.amove ? 0xff6a5a : 0x9fd8ff); return; }
    a.t += dt;
    const ab = a.ab, ps = this.ps;
    const r = rankFor(this.champ, a.k, ps.ranks, ps.lv);
    const frac = ab.type === 'charge' ? clamp(a.t / 1.25, 0, 1) : 0;
    const R = ab.range ? ab.range(r, { chargeFrac: frac }) : 0;
    I.range.material.color.set(0x9fd8ff);
    I.range.visible = true; I.range.position.set(mv.rx, 0.07, mv.rz); I.range.scale.set(R, 1, R);
    let dx = this.mouse.x - mv.rx, dz = this.mouse.z - mv.rz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    if (ab.type === 'skillshot' || ab.type === 'charge') {
      I.line.visible = true; I.line.position.set(mv.rx, 0.07, mv.rz); I.line.rotation.y = Math.atan2(dx, dz); I.line.scale.set(ab.width || 1, 1, R);
    } else if (ab.type === 'point') {
      const dd = Math.min(d, R); const px = mv.rx + dx * dd, pz = mv.rz + dz * dd; const rr = ab.radius || 1.5;
      I.circle.visible = I.circleEdge.visible = true; I.circle.position.set(px, 0.07, pz); I.circleEdge.position.set(px, 0.075, pz); I.circle.scale.set(rr, 1, rr); I.circleEdge.scale.set(rr, 1, rr);
    } else if (ab.type === 'unit') {
      if (this.hoverUnit) { const v = this.hoverUnit; I.circleEdge.visible = true; I.circleEdge.position.set(v.rx, 0.075, v.rz); I.circleEdge.scale.set(1.2, 1, 1.2); }
    }
  }

  updateCamera(dt, mv) {
    const tx = mv ? mv.rx : 0, tz = mv ? mv.rz : 88;
    if (!this._cam) this._cam = new THREE.Vector3(tx, 0, tz);
    const k = 1 - Math.exp(-dt * 14);
    this._cam.x += (tx - this._cam.x) * k; this._cam.z += (tz - this._cam.z) * k;
    const [sx, sz] = this.settings.shake ? this.fx.shakeOffset() : [0, 0];
    const cx = this._cam.x + sx, cz = this._cam.z - 1.6 + sz;
    this.camera.position.set(cx + CAM_OFF.x, CAM_OFF.y, cz + CAM_OFF.z);
    this.camera.lookAt(cx, 0, cz);
    this.sun.position.set(cx - 14, 32, cz + 12); this.sun.target.position.set(cx, 0, cz);
  }

  ambient(dt, mv) {
    if (!mv) return;
    const b = this.world.biomeAt(mv.rx, mv.rz);
    const A = AMBIENCE[b] || AMBIENCE.meadow;
    const k = 1 - Math.exp(-dt * 1.2);
    const lc = (cur, hex) => { const c = new THREE.Color(hex); cur.lerp(c, k); };
    lc(this.scene.fog.color, A.fog); this.scene.background.copy(this.scene.fog.color);
    lc(this.hemi.color, A.sky); lc(this.hemi.groundColor, A.ground); lc(this.sun.color, A.sun);
    this.sun.intensity = lerp(this.sun.intensity, A.sunI, k); this.hemi.intensity = lerp(this.hemi.intensity, A.hemiI * 0.62, k);
    // ambient motes
    const rate = (b === 'mire' || b === 'rot' || b === 'grove' ? 14 : b === 'thorn' ? 7 : 6) * [0, 0.5, 1][this.settings.particles ?? 2];
    const col = b === 'rot' ? 0xc06aff : b === 'mire' ? 0x6affd8 : b === 'grove' ? 0xffe87a : b === 'thorn' ? 0xb0a060 : 0xfff4c0;
    this._mote = (this._mote || 0) + dt * rate;
    const c = new THREE.Color(col);
    while (this._mote > 1) { this._mote--; this.fx.p.emit(mv.rx + (Math.random() - 0.5) * 34, 0.3 + Math.random() * 2.5, mv.rz - 2 + (Math.random() - 0.5) * 26, (Math.random() - 0.5) * 0.4, 0.15 + Math.random() * 0.2, (Math.random() - 0.5) * 0.4, c, 0.12 + Math.random() * 0.12, 3 + Math.random() * 3, 0, 0.1); }
  }

  destroy() {
    this.running = false; cancelAnimationFrame(this._raf);
    this.unbindInput(); removeEventListener('resize', this._onResize);
    this.perf.destroy();
    this.renderer.dispose();
    document.getElementById('hud').innerHTML = '';
    const ov = document.getElementById('overlay'); ov.getContext('2d').clearRect(0, 0, ov.width, ov.height);
  }
}

function sfxForTele(n) { /* sound handled by 'tell' events */ }
