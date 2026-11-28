// 2D canvas overlay: LoL-style health bars, floating combat text, labels, prompts.
import * as THREE from 'three';
import { FL } from '../sim/unit.js';
import { itemName, itemColor } from '../sim/items.js';
import { AFFIXES } from '../sim/enemies.js';

const v3 = new THREE.Vector3();
export class Overlay {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.texts = []; this.dpr = 1;
    this.resize();
  }
  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cv.width = innerWidth * this.dpr; this.cv.height = innerHeight * this.dpr;
    this.cv.style.width = innerWidth + 'px'; this.cv.style.height = innerHeight + 'px';
  }
  project(camera, x, y, z) {
    v3.set(x, y, z).project(camera);
    return { x: (v3.x * 0.5 + 0.5) * innerWidth, y: (-v3.y * 0.5 + 0.5) * innerHeight, vis: v3.z < 1 && v3.z > -1 };
  }
  addText(x, y, z, text, color, size = 16, o = {}) {
    if (this.texts.length > 120) this.texts.shift();
    this.texts.push({ x, y, z, text: String(text), color, size, t: 0, life: o.life || 1.0, vx: (Math.random() - 0.5) * 30, vy: o.vy ?? -70, crit: !!o.crit, stroke: o.stroke ?? true });
  }

  draw(game, dt) {
    const c = this.ctx, cam = game.camera;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, innerWidth, innerHeight);
    const me = game.myView();
    // drops labels
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const v of game.views.values()) {
      if (v.kind === 'd') {
        const p = this.project(cam, v.rx, 0.9, v.rz); if (!p.vis) continue;
        const it = v.n.it; const name = itemName(it);
        c.font = `600 ${it.tier >= 4 ? 13 : 12}px Inter, system-ui, sans-serif`;
        const w = c.measureText(name).width + 12;
        const hov = game.hoverDrop === v;
        c.fillStyle = hov ? 'rgba(30,30,40,0.95)' : 'rgba(5,8,14,0.78)';
        c.fillRect(p.x - w / 2, p.y - 20, w, 18);
        c.strokeStyle = itemColor(it); c.lineWidth = hov ? 2 : 1; c.strokeRect(p.x - w / 2 + 0.5, p.y - 19.5, w - 1, 17);
        c.fillStyle = itemColor(it); c.fillText(name, p.x, p.y - 11);
      } else if (v.kind === 'r') {
        const p = this.project(cam, v.rx, 2.0, v.rz); if (!p.vis) continue;
        c.font = '600 12px Inter, system-ui, sans-serif'; c.fillStyle = '#7affd8';
        c.fillText(`Soul Remnant (${v.n.xp} XP)`, p.x, p.y);
      } else if (v.kind === 'o') {
        const p = this.project(cam, v.rx, v.n.sub === 'merchant' ? 2.6 : 3.4, v.rz); if (!p.vis) continue;
        const near = me && Math.hypot(me.rx - v.rx, me.rz - v.rz) < 6;
        if (near || game.hoverObj === v) {
          c.font = '600 12px Inter, system-ui, sans-serif'; c.fillStyle = v.n.sub === 'merchant' ? '#ffd76a' : v.n.lit ? '#ffcf7a' : '#bbb';
          c.fillText(v.n.n + (v.n.sub === 'shrine' ? (v.n.lit ? '' : ' (unlit)') : ''), p.x, p.y);
          c.font = '11px Inter, system-ui, sans-serif'; c.fillStyle = '#ddd';
          c.fillText(v.n.sub === 'merchant' ? 'Right-click to trade' : v.n.lit ? 'Right-click to rest' : 'Right-click to kindle', p.x, p.y + 14);
        }
      }
    }
    // unit bars
    for (const v of game.views.values()) {
      if (v.kind !== 'u') continue;
      const n = v.n; if (n.fl & FL.DEAD) continue;
      if (n.fl & FL.STEALTH && n.tm === 2) continue;
      const isBoss = n.fl & FL.BOSS;
      const p = this.project(cam, v.rx, (v.ry || 0) + v.height + 0.35, v.rz); if (!p.vis) continue;
      if (isBoss) continue; // boss uses the big top bar
      const isMe = v === me, ally = n.tm === 1;
      const big = (n.fl & FL.MINIBOSS) || (n.fl & FL.ELITE);
      const W = ally ? 106 : big ? 96 : 64, H = ally ? 11 : big ? 9 : 7;
      const x = p.x - W / 2, y = p.y - H;
      // frame
      c.fillStyle = 'rgba(0,0,0,0.82)'; c.fillRect(x - 2, y - 2, W + 4, H + 4 + (ally ? 4 : 0));
      if (n.fl & FL.ELITE) { c.strokeStyle = '#e8b04a'; c.lineWidth = 1.5; c.strokeRect(x - 2.5, y - 2.5, W + 5, H + 5); }
      const frac = Math.max(0, n.h / n.H), sh = (n.s || 0) / n.H;
      const tot = Math.max(1, frac + sh);
      c.fillStyle = isMe ? '#3fbf3f' : ally ? '#3f8fdf' : (n.fl & FL.RETURN) ? '#8a8a8a' : '#d23a3a';
      c.fillRect(x, y, W * frac / (tot > 1 ? tot : 1), H);
      if (sh > 0) { c.fillStyle = '#e8e8f0'; c.fillRect(x + W * frac / tot, y, W * sh / tot, H); }
      // ticks every 100 HP (LoL style)
      if (W > 70) { c.fillStyle = 'rgba(0,0,0,0.55)'; const step = n.H > 3000 ? 1000 : 100; for (let hp = step; hp < n.H; hp += step) { const tx = x + W * hp / n.H / (tot > 1 ? tot : 1); c.fillRect(tx, y, hp % (step * 10) === 0 ? 1.5 : 1, H * (hp % (step * 10) === 0 ? 1 : 0.55)); } }
      if (ally && n.MP) { c.fillStyle = '#3a6fe0'; c.fillRect(x, y + H + 1, W * (n.mp / n.MP), 3); }
      // level box
      c.fillStyle = 'rgba(0,0,0,0.9)'; c.fillRect(x - 20, y - 3, 17, H + 6 + (ally ? 4 : 0));
      c.fillStyle = ally ? '#c8aa6e' : '#ddd'; c.font = '700 10px Inter, system-ui, sans-serif'; c.textAlign = 'center';
      c.fillText(String(n.l), x - 11.5, y + H / 2 + (ally ? 2 : 0));
      if (game.myLevel && !ally) { const d = n.l - game.myLevel; if (d >= 3) { c.fillStyle = '#ff4040'; c.fillText('☠', x - 11.5, y - 9); } }
      // windup bar for monsters (souls-like tell)
      if (n.w != null && !ally) { c.fillStyle = 'rgba(255,190,60,0.9)'; c.fillRect(x, y + H + 1, W * n.w, 2); }
      // name
      if (ally || big) {
        c.font = `600 11px Inter, system-ui, sans-serif`; c.fillStyle = ally ? (isMe ? '#f0e6d2' : '#9fd0ff') : (n.fl & FL.ELITE ? '#e8b04a' : '#ffb0a0');
        let label = ally ? n.n : (n.af ? AFFIXES[n.af].name + ' ' : '') + game.enemyName(n.ty);
        c.fillText(label, p.x, y - 9);
      }
      // overwhelm stacks
      if (n.ow) { c.fillStyle = '#ffcf5a'; c.font = '700 10px Inter, sans-serif'; c.fillText('☀' + n.ow, x + W + 12, y + H / 2); }
      // downed / revive
      if (n.fl & FL.DOWNED) {
        c.fillStyle = '#ff6a6a'; c.font = '700 11px Inter, sans-serif'; c.fillText(`DOWNED ${Math.ceil(n.dn || 0)}s`, p.x, y - 22);
        if (n.rv) { c.fillStyle = '#7aff7a'; c.fillRect(x, y - 16, W * Math.min(1, n.rv / 3), 3); }
      }
    }
    // floating texts
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i]; t.t += dt;
      if (t.t >= t.life) { this.texts.splice(i, 1); continue; }
      const p = this.project(cam, t.x, t.y, t.z); if (!p.vis) continue;
      const k = t.t / t.life;
      const ox = t.vx * t.t, oy = t.vy * t.t + 60 * t.t * t.t;
      const sc = t.crit ? 1 + Math.max(0, 0.6 - t.t * 3) : 1;
      c.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      c.font = `800 ${Math.round(t.size * sc)}px Inter, system-ui, sans-serif`;
      if (t.stroke) { c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,0.85)'; c.strokeText(t.text, p.x + ox, p.y + oy); }
      c.fillStyle = t.color; c.fillText(t.text, p.x + ox, p.y + oy);
      c.globalAlpha = 1;
    }
  }
}
