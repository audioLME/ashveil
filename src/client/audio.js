// Tiny synthesized SFX (no audio files needed).
let ctx = null, master = null, noise = null;
const last = new Map();
export const audio = { volume: 0.5, muted: false };

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
  master = ctx.createGain(); master.gain.value = audio.volume; master.connect(ctx.destination);
  const len = ctx.sampleRate; noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
}
export function setVolume(v) { audio.volume = v; if (master) master.gain.value = audio.muted ? 0 : v; }

function env(g, t, a, peak, dec) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec); }
function osc(type, f0, f1, dur, vol, delay = 0) {
  const t = ctx.currentTime + delay; const o = ctx.createOscillator(); const g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  env(g, t, 0.005, vol, dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
function nz(dur, vol, filt = 'lowpass', f0 = 1200, f1 = 300, q = 1, delay = 0) {
  const t = ctx.currentTime + delay; const s = ctx.createBufferSource(); s.buffer = noise;
  const f = ctx.createBiquadFilter(); f.type = filt; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  const g = ctx.createGain(); env(g, t, 0.004, vol, dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
}

export function sfx(name, vol = 1) {
  if (!ctx || audio.muted) return;
  const now = performance.now();
  if ((last.get(name) || 0) > now - 45) return;
  last.set(name, now);
  const v = vol;
  switch (name) {
    case 'hit': nz(0.08, 0.35 * v, 'bandpass', 2200, 600, 2); break;
    case 'crit': nz(0.12, 0.45 * v, 'bandpass', 3200, 800, 2); osc('square', 900, 300, 0.08, 0.08 * v); break;
    case 'hurt': nz(0.16, 0.5 * v, 'lowpass', 900, 120); osc('sine', 160, 60, 0.18, 0.25 * v); break;
    case 'swing': nz(0.14, 0.2 * v, 'bandpass', 600, 2600, 3); break;
    case 'shoot': osc('square', 700, 220, 0.07, 0.07 * v); break;
    case 'zap': osc('sawtooth', 1400, 200, 0.18, 0.1 * v); nz(0.1, 0.15 * v, 'highpass', 3000, 6000); break;
    case 'cast': osc('sine', 300, 900, 0.22, 0.12 * v); osc('triangle', 600, 1500, 0.18, 0.05 * v, 0.03); break;
    case 'boom': nz(0.5, 0.6 * v, 'lowpass', 1600, 80); osc('sine', 120, 35, 0.5, 0.4 * v); break;
    case 'slam': nz(0.35, 0.55 * v, 'lowpass', 900, 60); osc('sine', 90, 30, 0.35, 0.45 * v); break;
    case 'tell': nz(0.35, 0.18 * v, 'bandpass', 300, 1200, 4); break;
    case 'lethal': osc('sawtooth', 110, 70, 0.8, 0.12 * v); nz(0.8, 0.2 * v, 'bandpass', 200, 900, 6); break;
    case 'heal': [523, 659, 784].forEach((f, i) => osc('sine', f, f, 0.3, 0.06 * v, i * 0.05)); break;
    case 'levelup': [392, 523, 659, 784, 1046].forEach((f, i) => osc('triangle', f, f, 0.35, 0.09 * v, i * 0.08)); break;
    case 'death': osc('sawtooth', 220, 40, 1.6, 0.15 * v); nz(1.2, 0.25 * v, 'lowpass', 600, 60); break;
    case 'ui': osc('sine', 900, 700, 0.05, 0.05 * v); break;
    case 'coin': osc('square', 1300, 1300, 0.05, 0.03 * v); osc('square', 1800, 1800, 0.08, 0.03 * v, 0.05); break;
    case 'loot': [880, 1320, 1760].forEach((f, i) => osc('sine', f, f, 0.4, 0.05 * v, i * 0.07)); break;
    case 'legendary': [523, 784, 1046, 1568].forEach((f, i) => osc('triangle', f, f, 0.6, 0.08 * v, i * 0.1)); break;
    case 'error': osc('square', 220, 180, 0.12, 0.05 * v); break;
    case 'kindle': [261, 392, 523, 784].forEach((f, i) => osc('sine', f, f, 1.0, 0.08 * v, i * 0.12)); break;
    case 'flask': nz(0.4, 0.12 * v, 'bandpass', 500, 1500, 3); osc('sine', 400, 700, 0.3, 0.06 * v); break;
    case 'flash': osc('sine', 1600, 400, 0.15, 0.1 * v); nz(0.15, 0.15 * v, 'highpass', 2000, 5000); break;
    case 'stagger': osc('square', 300, 100, 0.4, 0.1 * v); nz(0.4, 0.3 * v, 'lowpass', 1500, 100); break;
    default: break;
  }
}
