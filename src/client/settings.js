// Settings: persisted in localStorage, editable from the title screen and in-game.
import { ACTIONS, DEFAULT_BINDS, bindsFrom, keyLabel, layoutName } from './keys.js';

export const DEFAULT_SETTINGS = {
  volume: 0.5,
  quality: 'high',          // low | medium | high | ultra (preset)
  shadows: true,
  bloom: true,
  grass: 3,                 // 0 off, 1 low, 2 medium, 3 high, 4 ultra (density)
  lightShafts: true,
  particles: 2,             // 0 off, 1 low, 2 high
  pixelRatio: 1,
  fpsCap: 0,
  perf: 2,                  // performance monitor: 0 off, 1 FPS only, 2 full

  edgeTele: false,          // high-contrast telegraph edges
  dmgNumbers: true,
  shake: true,
  name: '',
  binds: {},
};
export const QUALITY = {
  low: { shadows: false, bloom: false, grass: 1, lightShafts: false, particles: 1, pixelRatio: 0.75 },
  medium: { shadows: true, bloom: true, grass: 2, lightShafts: true, particles: 1, pixelRatio: 1 },
  high: { shadows: true, bloom: true, grass: 3, lightShafts: true, particles: 2, pixelRatio: 1 },
  ultra: { shadows: true, bloom: true, grass: 4, lightShafts: true, particles: 2, pixelRatio: 1.25 },
};

export function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('ashveil_settings') || '{}'); } catch { s = {}; }
  return { ...DEFAULT_SETTINGS, ...s };
}
export function saveSettings(s) { localStorage.setItem('ashveil_settings', JSON.stringify(s)); }

const TABS = [['graphics', 'Graphics'], ['audio', 'Audio'], ['controls', 'Controls'], ['gameplay', 'Gameplay']];

// Renders the settings UI into `root`. onChange(key, value) applies live changes.
export function renderSettings(root, settings, onChange, tab = 'graphics') {
  const s = settings;
  const binds = bindsFrom(s);
  const sel = (k, opts) => `<select data-k="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(s[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const chk = (k) => `<input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}>`;
  let body = '';
  if (tab === 'graphics') {
    body = `
      <div class="srow"><span>Quality preset</span>${sel('quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra'], ['custom', 'Custom']])}</div>
      <div class="srow"><span>Shadows</span>${chk('shadows')}</div>
      <div class="srow"><span>Bloom (glow)</span>${chk('bloom')}</div>
      <div class="srow"><span>Grass density</span>${sel('grass', [[0, 'Off'], [1, 'Low'], [2, 'Medium'], [3, 'High'], [4, 'Ultra']])}</div>
      <div class="srow"><span>Light shafts</span>${chk('lightShafts')}</div>
      <div class="srow"><span>Ambient particles</span>${sel('particles', [[0, 'Off'], [1, 'Low'], [2, 'High']])}</div>
      <div class="srow"><span>Resolution scale</span><input type="range" min="0.5" max="2" step="0.25" value="${s.pixelRatio}" data-k="pixelRatio"><b class="sv">${s.pixelRatio}x</b></div>
      <div class="srow"><span>Frame cap</span>${sel('fpsCap', [[0, 'Unlimited (vsync)'], [60, '60 fps'], [120, '120 fps'], [144, '144 fps'], [240, '240 fps']])}</div>
      <div class="srow"><span>Performance monitor (top right)</span>${sel('perf', [[0, 'Off'], [1, 'FPS only'], [2, 'Full: FPS, CPU, GPU, RAM']])}</div>`;
  } else if (tab === 'audio') {
    body = `<div class="srow"><span>Master volume</span><input type="range" min="0" max="1" step="0.05" value="${s.volume}" data-k="volume"><b class="sv">${Math.round(s.volume * 100)}%</b></div>`;
  } else if (tab === 'controls') {
    const groups = {};
    for (const [k, label, g] of ACTIONS) (groups[g] = groups[g] || []).push([k, label]);
    body = `<div class="sub">Keyboard detected: <b>${layoutName}</b>. Keys follow their physical position like in League, so on AZERTY your abilities are A Z E R. Click a key to rebind it, then press the new key (Esc cancels). Right-click to move and the mouse buttons can't be rebound.</div>
      ${Object.entries(groups).map(([g, list]) => `<div class="bgroup"><h5>${g}</h5>${list.map(([k, label]) => `<div class="srow"><span>${label}</span><button class="kb" data-bind="${k}">${keyLabel(binds[k])}</button></div>`).join('')}</div>`).join('')}
      <div class="srow"><span>Level up an ability</span><i>Ctrl + ability key</i></div>
      <div class="srow"><span>Menu / close panels</span><i>Esc</i></div>
      <button data-resetbinds>Reset to defaults</button>`;
  } else if (tab === 'gameplay') {
    body = `
      <div class="srow"><span>Damage numbers</span>${chk('dmgNumbers')}</div>
      <div class="srow"><span>Camera shake</span>${chk('shake')}</div>
      <div class="srow"><span>High-contrast telegraph edges</span>${chk('edgeTele')}</div>`;
  }
  root.innerHTML = `<div class="stabs">${TABS.map(([id, l]) => `<button data-tab="${id}" class="${id === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div class="sbody">${body}</div>`;

  root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => renderSettings(root, s, onChange, b.dataset.tab)));
  root.querySelectorAll('[data-k]').forEach((el) => el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
    const k = el.dataset.k;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (['grass', 'particles', 'fpsCap', 'perf'].includes(k)) v = +v;
    if (['pixelRatio', 'volume'].includes(k)) v = +v;
    if (k === 'quality') {
      s.quality = v;
      if (QUALITY[v]) { Object.assign(s, QUALITY[v]); for (const kk in QUALITY[v]) onChange(kk, s[kk]); }
      saveSettings(s); renderSettings(root, s, onChange, tab); return;
    }
    s[k] = v;
    if (['shadows', 'bloom', 'grass', 'lightShafts', 'particles', 'pixelRatio'].includes(k)) s.quality = 'custom';
    saveSettings(s); onChange(k, v);
    const sv = el.parentElement.querySelector('.sv');
    if (sv) sv.textContent = k === 'volume' ? Math.round(v * 100) + '%' : v + 'x';
    if (k !== 'volume' && k !== 'pixelRatio') { const q = root.querySelector('[data-k="quality"]'); if (q) q.value = s.quality; }
  }));
  root.querySelectorAll('[data-bind]').forEach((b) => b.addEventListener('click', () => {
    b.textContent = 'Press a key…'; b.classList.add('wait');
    const on = (e) => {
      e.preventDefault(); e.stopPropagation();
      removeEventListener('keydown', on, true);
      if (e.code !== 'Escape') {
        const k = b.dataset.bind;
        const nb = { ...bindsFrom(s) };
        for (const other in nb) if (other !== k && nb[other] === e.code) nb[other] = ''; // steal from any other action
        nb[k] = e.code;
        s.binds = nb; saveSettings(s); onChange('binds', nb);
      }
      renderSettings(root, s, onChange, tab);
    };
    addEventListener('keydown', on, true);
  }));
  root.querySelectorAll('[data-resetbinds]').forEach((b) => b.addEventListener('click', () => { s.binds = { ...DEFAULT_BINDS }; saveSettings(s); onChange('binds', s.binds); renderSettings(root, s, onChange, tab); }));
}
