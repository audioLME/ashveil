// DOM HUD: LoL-style bottom panel, party frames, boss bar, minimap, panels.
import { CHAMPS, abilityFor, rankFor, canRankUp } from '../sim/champions.js';
import { itemStats, itemName, itemColor, RARITIES, FAMILIES, PASSIVES, STAT_LABEL, PCT_STATS, sellPrice, buyPrice, reforgeCost, FLASK_CHARGE_COST, FLASK_POTENCY_COST, ASCENDED_COLOR } from '../sim/items.js';
import { ENEMY_DEFS, AFFIXES } from '../sim/enemies.js';
import { FL } from '../sim/unit.js';
import { NODES, BIOMES } from '../sim/world.js';
import { HALF, MAP_N, MS_DISPLAY } from '../config.js';
import { escapeHtml, fmt } from '../util.js';
import { sfx } from './audio.js';

const $ = (s, r = document) => r.querySelector(s);
const KEYS = ['Q', 'W', 'E', 'R'];
const STAT_ROWS = [['ad', '⚔', 'Attack Damage'], ['ap', '✦', 'Ability Power'], ['armor', '⛨', 'Armor'], ['mr', '☂', 'Magic Resist'], ['as', '➶', 'Attack Speed'], ['haste', '⧗', 'Ability Haste'], ['crit', '✷', 'Critical Chance'], ['ms', '👢', 'Move Speed']];

function iconStyle(colors) { return `background: radial-gradient(circle at 35% 30%, ${colors[1]}55, transparent 60%), linear-gradient(145deg, ${colors[0]}, #050a12);`; }
function fmtStat(k, v) { if (k === 'ms') return Math.round(v * MS_DISPLAY); if (k === 'as') return v.toFixed(2); if (PCT_STATS.has(k)) return Math.round(v * 100) + '%'; return Math.round(v); }

export class HUD {
  constructor(game) {
    this.g = game;
    this.root = $('#hud');
    this.cache = new Map();
    this.open = null;
    this.reforgeMode = false;
    this.build();
  }
  set(el, key, val, fn) { if (this.cache.get(key) === val) return; this.cache.set(key, val); fn(el, val); }

  build() {
    const champ = this.g.champ;
    this.root.innerHTML = `
      <div id="topbar"><span id="zone"></span><span id="roominfo"></span><span id="fps"></span></div>
      <div id="bossbar" class="hidden"><div class="bname"></div><div class="bbar"><div class="bfill"></div><div class="btext"></div></div><div class="bpoise"><div class="pfill"></div></div></div>
      <div id="target" class="hidden"><div class="tname"></div><div class="tbar"><div class="tfill"></div><div class="ttext"></div></div><div class="taff"></div></div>
      <div id="party"></div>
      <div id="toasts"></div>
      <div id="banner" class="hidden"><div class="b1"></div><div class="b2"></div></div>
      <div id="castbar" class="hidden"><div class="cfill"></div><div class="ctext"></div></div>
      <div id="buffbar"></div>
      <div id="bottom">
        <div id="stats">${STAT_ROWS.map(([k, ic, t]) => `<div class="st" data-tip-stat="${k}" title="${t}"><span class="si">${ic}</span><span class="sv" id="st-${k}">0</span></div>`).join('')}</div>
        <div id="center">
          <div id="portrait" style="--c:${champ.color};--a:${champ.accent}">
            <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" class="xpbg"/><circle cx="50" cy="50" r="46" class="xpfg" id="xpring"/></svg>
            <div class="pface">${champ.name[0]}</div><div class="plv" id="plv">1</div>
          </div>
          <div id="center-main">
            <div id="abilities">
              <div class="ab passive" id="ab-P"><div class="ic" style="${iconStyle([champ.color + '', champ.accent])}">${champ.passive.glyph}</div></div>
              ${KEYS.map((k) => `<div class="ab" id="ab-${k}" data-key="${k}"><div class="up" data-up="${k}">+</div><div class="ic"></div><div class="cd"></div><div class="cdt"></div><div class="key">${k}</div><div class="pips"></div><div class="chg"></div></div>`).join('')}
              <div class="sep"></div>
              <div class="ab sum" id="ab-D"><div class="ic" style="${iconStyle(['#5a4a1a', '#fff6c0'])}">✧</div><div class="cd"></div><div class="cdt"></div><div class="key">D</div></div>
              <div class="ab sum" id="ab-F"><div class="ic" style="${iconStyle(['#5a2a0a', '#ff9b4a'])}">⚱</div><div class="cd"></div><div class="cdt"></div><div class="key">F</div><div class="chg" id="flaskn"></div></div>
            </div>
            <div id="bars">
              <div class="bar hp"><div class="fill" id="hpfill"></div><div class="shf" id="shfill"></div><div class="txt" id="hptxt"></div><div class="reg" id="hpreg"></div></div>
              <div class="bar mp"><div class="fill" id="mpfill"></div><div class="txt" id="mptxt"></div><div class="reg" id="mpreg"></div></div>
            </div>
          </div>
        </div>
        <div id="items">
          <div class="islots">${[0, 1, 2, 3, 4, 5].map((i) => `<div class="islot" data-eq="${i}"><span class="ik">${i + 1}</span></div>`).join('')}<div class="islot boots" data-eq="6"><span class="ik">👢</span></div></div>
          <div class="gold"><span>⛀</span><b id="gold">0</b></div>
          <div class="ibtns"><button data-open="inv" title="Inventory (I)">🎒</button><button data-open="char" title="Character (C)">☰</button><button data-open="party" title="Party (P)">👥</button><button data-open="help" title="Help (H)">?</button></div>
        </div>
        <div id="xpbar"><div id="xpfill"></div><div id="xptxt"></div></div>
      </div>
      <div id="minimap"><canvas width="220" height="220"></canvas></div>
      <div id="chat"><div id="chatlog"></div><input id="chatin" maxlength="140" placeholder="Press Enter to chat" /></div>
      <div id="panel" class="hidden"></div>
      <div id="death" class="hidden"><div class="d1">YOU HAVE FALLEN</div><div class="d2"></div><div class="d3"></div></div>
      <div id="tip" class="hidden"></div>
    `;
    // ability icons
    this.refreshAbilityIcons();
    // events
    this.root.addEventListener('mousedown', (e) => e.stopPropagation());
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const k of KEYS) {
      const el = $(`#ab-${k}`);
      el.addEventListener('mouseenter', () => this.showAbilityTip(k, el));
      el.addEventListener('mouseleave', () => this.hideTip());
      $(`[data-up="${k}"]`).addEventListener('click', (e) => { e.stopPropagation(); this.g.cmd({ c: 'lvl', k }); sfx('ui'); });
    }
    $('#ab-P').addEventListener('mouseenter', (e) => this.tip(`<div class="tt"><b>${champ.passive.name}</b> <span class="sub">Passive</span></div><div class="td">${champ.passive.desc(this.g.ps)}</div>`, e.currentTarget));
    $('#ab-P').addEventListener('mouseleave', () => this.hideTip());
    $('#ab-D').addEventListener('mouseenter', (e) => this.tip(`<div class="tt"><b>Flash</b> <span class="sub">D · 90s</span></div><div class="td">Teleport a short distance toward your cursor.</div>`, e.currentTarget));
    $('#ab-F').addEventListener('mouseenter', (e) => this.tip(`<div class="tt"><b>Ember Flask</b> <span class="sub">F</span></div><div class="td">Drink to restore <b>${40 + 5 * (this.g.char?.flask.pot || 0)}%</b> max HP over 1.5s. You are slowed while drinking. Charges refill only when you <b>rest at a shrine</b> or respawn.</div>`, e.currentTarget));
    for (const id of ['#ab-D', '#ab-F']) $(id).addEventListener('mouseleave', () => this.hideTip());
    this.root.querySelectorAll('.islot').forEach((el) => {
      el.addEventListener('mouseenter', () => { const it = this.g.char?.equip[+el.dataset.eq]; if (it) this.tip(this.itemTip(it, true), el); });
      el.addEventListener('mouseleave', () => this.hideTip());
      el.addEventListener('click', () => { const s = +el.dataset.eq; const it = this.g.char?.equip[s]; if (!it) return; if (this.reforgeMode) this.g.cmd({ c: 'reforge', i: s, eq: true }); else if (it.tier === 4 && PASSIVES[FAMILIES[it.fam].leg].active) this.g.cmd({ c: 'item', s }); });
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.g.cmd({ c: 'unequip', s: +el.dataset.eq }); this.hideTip(); });
    });
    this.root.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => this.toggle(b.dataset.open)));
    this.root.querySelectorAll('.st').forEach((el) => {
      el.addEventListener('mouseenter', () => { const k = el.dataset.tipStat; const row = STAT_ROWS.find((r) => r[0] === k); this.tip(`<b>${row[2]}</b><div class="td">${this.statHelp(k)}</div>`, el); });
      el.addEventListener('mouseleave', () => this.hideTip());
    });
    // chat
    const ci = $('#chatin');
    ci.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { const v = ci.value.trim(); if (v) this.g.sendChat(v); ci.value = ''; ci.blur(); }
      if (e.key === 'Escape') { ci.value = ''; ci.blur(); }
    });
    // minimap
    this.mm = $('#minimap canvas'); this.mmc = this.mm.getContext('2d');
    this.mm.addEventListener('contextmenu', (e) => { e.preventDefault(); const r = this.mm.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width * MAP_N - HALF, z = (e.clientY - r.top) / r.height * MAP_N - HALF; this.g.orderMove(x, z); });
    this.mmBase = null;
  }

  statHelp(k) {
    return {
      ad: 'Damage of basic attacks and physical ability scaling.', ap: 'Scales magic abilities.', armor: 'Reduces physical damage taken. 100 armor = 50% reduction.',
      mr: 'Reduces magic damage taken.', as: 'Attacks per second (cap 2.5).', haste: 'Reduces ability cooldowns. 100 haste = 50% shorter.',
      crit: 'Chance for attacks to deal bonus damage.', ms: 'How fast you move.',
    }[k];
  }

  refreshAbilityIcons() {
    const g = this.g;
    for (const k of KEYS) {
      const ab = abilityFor(g.champ, k, g.form);
      const el = $(`#ab-${k} .ic`);
      if (!ab) continue;
      el.style.cssText = iconStyle(ab.colors);
      el.textContent = ab.glyph;
      $(`#ab-${k}`).classList.toggle('passive-ab', ab.type === 'passive');
    }
  }

  // ---- per frame -----------------------------------------------------------------
  update(dt) {
    const g = this.g, ps = g.ps, me = g.myView();
    if (!ps || !me) return;
    const n = me.n;
    if (g.form !== this._form) { this._form = g.form; this.refreshAbilityIcons(); }
    // bars
    const hpF = Math.max(0, n.h / n.H), shF = (n.s || 0) / n.H, tot = Math.max(1, hpF + shF);
    this.set($('#hpfill'), 'hpw', Math.round(hpF / tot * 1000), (el, v) => el.style.width = v / 10 + '%');
    this.set($('#shfill'), 'shw', Math.round(shF / tot * 1000) + ':' + Math.round(hpF / tot * 1000), (el) => { el.style.left = (hpF / tot * 100) + '%'; el.style.width = (shF / tot * 100) + '%'; });
    this.set($('#hptxt'), 'hpt', `${Math.ceil(n.h)} / ${n.H}`, (el, v) => el.textContent = v);
    this.set($('#hpreg'), 'hpr', '+' + (ps.st.hpRegen * (ps.combat ? 1 : 3)).toFixed(1), (el, v) => el.textContent = v);
    this.set($('#mpfill'), 'mpw', Math.round(ps.mp / Math.max(1, ps.MP) * 1000), (el, v) => el.style.width = v / 10 + '%');
    this.set($('#mptxt'), 'mpt', `${ps.mp} / ${ps.MP}`, (el, v) => el.textContent = v);
    this.set($('#mpreg'), 'mpr', '+' + (ps.st.mpRegen * (ps.combat ? 1 : 2)).toFixed(1), (el, v) => el.textContent = v);
    this.set($('#plv'), 'lv', ps.lv, (el, v) => el.textContent = v);
    const xpk = ps.xr === null || !isFinite(ps.xr) ? 1 : ps.xp / ps.xr;
    this.set($('#xpring'), 'xpr', Math.round(xpk * 300), (el) => { el.style.strokeDasharray = `${289 * xpk} 289`; });
    this.set($('#xpfill'), 'xpb', Math.round(xpk * 1000), (el) => el.style.width = (xpk * 100) + '%');
    this.set($('#xptxt'), 'xpt', `Level ${ps.lv} · ${fmt(ps.xp)} / ${isFinite(ps.xr) ? fmt(ps.xr) : 'MAX'} XP${ps.mom ? ` · Momentum +${ps.mom * 5}%` : ''}`, (el, v) => el.textContent = v);
    this.set($('#gold'), 'gold', ps.g, (el, v) => el.textContent = fmt(v));
    for (const [k] of STAT_ROWS) this.set($(`#st-${k}`), 'st' + k, fmtStat(k, ps.st[k] || 0), (el, v) => el.textContent = v);
    // abilities
    for (const k of KEYS) {
      const ab = abilityFor(g.champ, k, g.form); if (!ab) continue;
      const el = $(`#ab-${k}`);
      const r = rankFor(g.champ, k, ps.ranks, ps.lv);
      const left = ps.cd[ab.id] || 0;
      const total = ((ab.cd[Math.max(1, r) - 1] || 1) * (k === 'R' && g.champ.rAuto ? 1 : 100 / (100 + (ps.st.haste || 0))));
      const cost = ab.cost ? ab.cost[Math.max(1, r) - 1] || 0 : 0;
      const charges = ab.charges ? (ps.ch[ab.id] ?? ab.charges) : null;
      const noMana = ps.mp < cost;
      const state = `${r}|${left > 0 ? Math.ceil(left * 10) : 0}|${noMana}|${charges}|${ps.sp}|${ps.lv}`;
      if (this.cache.get('ab' + k) !== state) {
        this.cache.set('ab' + k, state);
        el.classList.toggle('locked', r <= 0);
        el.classList.toggle('nomana', noMana && r > 0);
        const cdEl = el.querySelector('.cd'), cdt = el.querySelector('.cdt');
        if (left > 0 && (!ab.charges || charges === 0)) { const f = Math.min(1, left / total); cdEl.style.background = `conic-gradient(rgba(0,0,0,0) ${360 * (1 - f)}deg, rgba(0,0,0,0.72) 0deg)`; cdt.textContent = left >= 1 ? Math.ceil(left) : left.toFixed(1); }
        else { cdEl.style.background = 'none'; cdt.textContent = ''; }
        const max = ab.maxRank || 5;
        el.querySelector('.pips').innerHTML = (k === 'R' && g.champ.rAuto) ? '' : Array.from({ length: max }, (_, i) => `<i class="${i < r ? 'on' : ''}"></i>`).join('');
        el.querySelector('.chg').textContent = charges != null ? charges : '';
        el.querySelector('.up').classList.toggle('show', canRankUp(g.champ, k, ps.ranks, ps.lv, ps.sp));
      }
    }
    // summoners
    const setCd = (id, left, total) => {
      const el = $(id); const key = id + Math.ceil(left * 10);
      if (this.cache.get(id) === key) return; this.cache.set(id, key);
      const cdEl = el.querySelector('.cd'), cdt = el.querySelector('.cdt');
      if (left > 0) { const f = Math.min(1, left / total); cdEl.style.background = `conic-gradient(rgba(0,0,0,0) ${360 * (1 - f)}deg, rgba(0,0,0,0.72) 0deg)`; cdt.textContent = Math.ceil(left); }
      else { cdEl.style.background = 'none'; cdt.textContent = ''; }
    };
    setCd('#ab-D', ps.flash, 90); setCd('#ab-F', ps.fcd, 1.6);
    this.set($('#flaskn'), 'flask', ps.fl.join('/'), (el) => { el.textContent = ps.fl[0]; $('#ab-F').classList.toggle('locked', ps.fl[0] <= 0); });
    // items
    const c = g.char;
    if (c) this.set(null, 'equipsig', JSON.stringify(c.equip.map((i) => i && i.id + i.tier + (i.asc ? 'a' : ''))) + JSON.stringify(ps.icd), () => this.renderEquip());
    // buffs
    this.set($('#buffbar'), 'buffs', JSON.stringify(ps.buffs.map((b) => [b[0], Math.ceil(b[4]), b[6]])), (el) => {
      el.innerHTML = ps.buffs.map((b) => `<div class="buff" style="--bc:${b[3]}" data-tip="${escapeHtml(b[1] + (b[7] ? ': ' + b[7] : ''))}"><span>${b[2]}</span>${b[6] > 1 ? `<b>${b[6]}</b>` : ''}<i>${b[4] > 99 ? '' : Math.ceil(b[4])}</i></div>`).join('');
      el.querySelectorAll('.buff').forEach((bEl) => { bEl.addEventListener('mouseenter', () => this.tip(escapeHtml(bEl.dataset.tip), bEl)); bEl.addEventListener('mouseleave', () => this.hideTip()); });
    });
    // cast bar (recall / charge / revive)
    let cb = null;
    if (ps.rec > 0) cb = ['Recalling', ps.rec];
    else if (ps.chg >= 0) cb = ['Charging', ps.chg];
    else if (ps.dn > 0) cb = [`Downed — ${Math.ceil(ps.dn)}s (allies can revive you)`, Math.min(1, ps.rv / 3)];
    this.set($('#castbar'), 'cast', cb ? cb[0] + Math.round(cb[1] * 50) : '', (el) => {
      el.classList.toggle('hidden', !cb); if (!cb) return;
      el.querySelector('.cfill').style.width = (cb[1] * 100) + '%'; el.querySelector('.ctext').textContent = cb[0];
    });
    // zone
    const zone = g.world.zoneName(me.rx, me.rz);
    this.set($('#zone'), 'zone', zone, (el, v) => el.textContent = v);
    this.set($('#roominfo'), 'room', g.roomLabel(), (el, v) => el.textContent = v);
    // target frame
    this.updateTarget();
    this.updateBoss();
    this.updateParty();
    // death screen
    this.set($('#death'), 'dead', ps.rt > 0 ? Math.ceil(ps.rt) : 0, (el, v) => {
      el.classList.toggle('hidden', !v);
      if (v) { el.querySelector('.d3').textContent = `Respawning at ${g.respawnName()} in ${v}...`; }
    });
    // minimap 10 Hz
    this._mmT = (this._mmT || 0) - dt;
    if (this._mmT <= 0) { this._mmT = 0.1; this.drawMinimap(); }
    this.set($('#fps'), 'fps', g.fpsText, (el, v) => el.textContent = v);
  }

  renderEquip() {
    const c = this.g.char, ps = this.g.ps;
    this.root.querySelectorAll('.islot').forEach((el) => {
      const s = +el.dataset.eq; const it = c.equip[s];
      const k = el.querySelector('.ik').outerHTML;
      if (!it) { el.innerHTML = k; el.style.removeProperty('--rc'); el.className = 'islot' + (s === 6 ? ' boots' : ''); return; }
      const cd = ps?.icd?.[s];
      el.className = 'islot filled' + (s === 6 ? ' boots' : '') + (it.emp ? ' emp' : '') + (it.asc ? ' asc' : '');
      el.style.setProperty('--rc', itemColor(it));
      el.innerHTML = `${k}<span class="ig">${FAMILIES[it.fam].glyph}</span>${cd ? `<span class="icd">${Math.ceil(cd)}</span>` : ''}`;
    });
    if (this.open === 'inv' || this.open === 'shop' || this.open === 'char') this.renderPanel();
  }

  updateTarget() {
    const g = this.g, el = $('#target');
    const v = g.hoverUnit || g.selected;
    if (!v || !g.views.has(v.id) || v.n.tm !== 2 || (v.n.fl & FL.BOSS) || (v.n.fl & FL.DEAD)) { if (!el.classList.contains('hidden')) el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const n = v.n;
    const def = ENEMY_DEFS[n.ty];
    const lvd = n.l - (g.ps?.lv || 1);
    const danger = lvd >= 3 ? '<span class="danger">☠ Deadly</span>' : lvd >= 1 ? '<span class="warn">Dangerous</span>' : lvd <= -4 ? '<span class="gray">Trivial</span>' : '';
    this.set(el.querySelector('.tname'), 'tn', n.i + ':' + n.af + lvd, (e2) => e2.innerHTML = `<b>${n.af ? AFFIXES[n.af].name + ' ' : ''}${def ? def.name : n.ty}</b> <span class="lv">Lv ${n.l}</span> ${danger}`);
    el.querySelector('.tfill').style.width = (Math.max(0, n.h / n.H) * 100) + '%';
    this.set(el.querySelector('.ttext'), 'tt', `${n.h}/${n.H}`, (e2, val) => e2.textContent = val);
    this.set(el.querySelector('.taff'), 'ta', n.af + (def?.frontalDR ? 'f' : '') + (def?.deathBurst ? 'b' : ''), (e2) => {
      const tags = [];
      if (n.af) tags.push(AFFIXES[n.af].desc);
      if (def?.frontalDR) tags.push('Armored front — strike from behind');
      if (def?.deathBurst) tags.push('Bursts on death');
      if (def?.pack) tags.push('Pack hunter');
      if (def?.behavior === 'kite') tags.push('Keeps its distance');
      e2.textContent = tags.join(' · ');
    });
  }
  updateBoss() {
    const g = this.g, el = $('#bossbar');
    let boss = null;
    for (const v of g.views.values()) if (v.kind === 'u' && (v.n.fl & FL.BOSS) && !(v.n.fl & FL.DEAD) && !(v.n.fl & FL.RETURN) && v.engaged) { boss = v; break; }
    if (!boss) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const n = boss.n;
    el.querySelector('.bname').textContent = ENEMY_DEFS[n.ty].name + (n.fl & FL.ENRAGED ? ' — Withering' : '');
    el.querySelector('.bfill').style.width = (n.h / n.H * 100) + '%';
    el.querySelector('.btext').textContent = `${n.h} / ${n.H}`;
    el.querySelector('.pfill').style.width = ((n.po ?? 1) * 100) + '%';
  }
  updateParty() {
    const g = this.g;
    const others = [...g.views.values()].filter((v) => v.kind === 'u' && v.n.pid && v.n.pid !== g.myPid);
    const sig = others.map((v) => `${v.id}:${v.n.h}:${v.n.s || 0}:${v.n.mp}:${v.n.l}:${v.n.fl}`).join('|');
    this.set($('#party'), 'party', sig, (el) => {
      el.innerHTML = others.map((v) => { const n = v.n; const ch = CHAMPS[n.ty];
        const dead = n.fl & FL.DEAD, dn = n.fl & FL.DOWNED;
        return `<div class="pm ${dead ? 'dead' : ''} ${dn ? 'downed' : ''}"><div class="pmp" style="--c:${ch.color};--a:${ch.accent}">${ch.name[0]}<i>${n.l}</i></div><div class="pmi"><div class="pmn">${escapeHtml(n.n)}${dn ? ' <b>DOWNED</b>' : dead ? ' <b>DEAD</b>' : ''}</div><div class="pmb hp"><div style="width:${Math.max(0, n.h / n.H * 100)}%"></div></div><div class="pmb mp"><div style="width:${n.MP ? n.mp / n.MP * 100 : 0}%"></div></div></div></div>`; }).join('');
    });
  }

  drawMinimap() {
    const g = this.g, c = this.mmc, S = 220, k = S / MAP_N;
    if (!this.mmBase && g.worldView) { this.mmBase = document.createElement('canvas'); this.mmBase.width = this.mmBase.height = S; this.mmBase.getContext('2d').drawImage(g.worldView.groundCanvas, 0, 0, S, S); }
    if (this.mmBase) c.drawImage(this.mmBase, 0, 0); else { c.fillStyle = '#111'; c.fillRect(0, 0, S, S); }
    const P = (x, z) => [(x + HALF) * k, (z + HALF) * k];
    // boss & minibosses markers
    c.font = '12px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const id of ['tusk', 'boss']) { const nd = NODES[id]; const [x, y] = P(nd.x, nd.z); c.fillStyle = g.worldState?.bosses?.includes(id) ? '#666' : '#ff5a5a'; c.fillText('☠', x, y); }
    for (const v of g.views.values()) {
      if (v.kind === 'o') { const [x, y] = P(v.rx, v.rz); c.fillStyle = v.n.sub === 'merchant' ? '#ffd76a' : v.n.lit ? '#ffb84a' : '#888'; c.fillText(v.n.sub === 'merchant' ? '⛀' : '◆', x, y); }
      else if (v.kind === 'r') { const [x, y] = P(v.rx, v.rz); c.fillStyle = '#7affd8'; c.beginPath(); c.arc(x, y, 3.5, 0, 7); c.fill(); }
      else if (v.kind === 'd') { const [x, y] = P(v.rx, v.rz); c.fillStyle = itemColor(v.n.it); c.fillRect(x - 1.5, y - 1.5, 3, 3); }
      else if (v.kind === 'u') {
        const n = v.n; if (n.fl & FL.DEAD) continue; const [x, y] = P(v.rx, v.rz);
        if (n.tm === 2) { c.fillStyle = (n.fl & (FL.BOSS | FL.MINIBOSS)) ? '#ff2a2a' : n.fl & FL.ELITE ? '#e8b04a' : '#d84a3a'; c.beginPath(); c.arc(x, y, n.fl & (FL.BOSS | FL.MINIBOSS) ? 4 : 2.2, 0, 7); c.fill(); }
        else if (n.pid !== g.myPid) { c.fillStyle = '#4aa8ff'; c.beginPath(); c.arc(x, y, 3.5, 0, 7); c.fill(); }
      }
    }
    const me = g.myView();
    if (me) {
      const [x, y] = P(me.rx, me.rz);
      c.save(); c.translate(x, y); c.rotate(-me.rf + Math.PI);
      c.fillStyle = '#fff'; c.beginPath(); c.moveTo(0, -5); c.lineTo(3.5, 4); c.lineTo(-3.5, 4); c.closePath(); c.fill(); c.restore();
      c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1; c.strokeRect(x - 18 * k * 3.3, y - 14 * k * 3.3, 36 * k * 3.3, 24 * k * 3.3);
    }
  }

  // ---- toasts / banners --------------------------------------------------------
  toast(msg, kind = 'info') {
    const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg;
    const box = $('#toasts'); box.appendChild(t);
    while (box.children.length > 6) box.firstChild.remove();
    setTimeout(() => t.classList.add('out'), 3200); setTimeout(() => t.remove(), 3800);
    if (kind === 'bad') sfx('error', 0.6);
  }
  banner(a, b = '', cls = '') {
    const el = $('#banner'); el.className = cls; el.querySelector('.b1').textContent = a; el.querySelector('.b2').textContent = b;
    clearTimeout(this._bt); void el.offsetWidth; el.classList.add('show');
    this._bt = setTimeout(() => el.classList.add('hidden'), 3200);
  }
  showDeath(ev) {
    const el = $('#death');
    el.querySelector('.d2').innerHTML = `${ev.lost ? `Lost <b>${ev.lost} XP</b> — it waits in your <span class="rem">Soul Remnant</span>. Reach it without dying again to reclaim it.` : 'No XP was lost.'}<br>${ev.goldLost ? `Lost ${ev.goldLost} gold.` : ''} ${ev.momentumLost ? `Momentum reset.` : ''} ${ev.fragLost ? `Lost ${ev.fragLost} Hex Fragments.` : ''} ${ev.prevRemnantLost ? `<br><span class="bad">Your previous remnant (${ev.prevRemnantLost} XP) is gone forever.</span>` : ''}`;
  }
  chat(from, msg, sys = false) {
    const log = $('#chatlog'); const d = document.createElement('div');
    d.className = sys ? 'sys' : ''; d.innerHTML = sys ? escapeHtml(msg) : `<b>${escapeHtml(from)}:</b> ${escapeHtml(msg)}`;
    log.appendChild(d); while (log.children.length > 30) log.firstChild.remove();
    log.scrollTop = 1e9; log.classList.add('active'); clearTimeout(this._ct); this._ct = setTimeout(() => log.classList.remove('active'), 8000);
  }
  focusChat() { $('#chatin').focus(); $('#chatlog').classList.add('active'); }

  // ---- tooltips -----------------------------------------------------------------
  tip(html, anchor) {
    const t = $('#tip'); t.innerHTML = html; t.classList.remove('hidden');
    const r = anchor.getBoundingClientRect(); const tw = t.offsetWidth, th = t.offsetHeight;
    let x = r.left + r.width / 2 - tw / 2, y = r.top - th - 10;
    if (y < 8) y = r.bottom + 10;
    x = Math.max(8, Math.min(innerWidth - tw - 8, x));
    t.style.left = x + 'px'; t.style.top = y + 'px';
  }
  hideTip() { $('#tip').classList.add('hidden'); }
  showAbilityTip(k, el) {
    const g = this.g, ps = g.ps; const ab = abilityFor(g.champ, k, g.form); if (!ab || !ps) return;
    const r = rankFor(g.champ, k, ps.ranks, ps.lv);
    const s = { ...ps.st, hp: ps.st.hp, level: ps.lv };
    const cdv = ab.cd[Math.max(1, r) - 1];
    const cost = ab.cost ? ab.cost[Math.max(1, r) - 1] : 0;
    this.tip(`<div class="tt"><b>${ab.name}</b> <span class="sub">${k} · Rank ${r}/${ab.maxRank || 5}</span></div>
      <div class="tmeta">${ab.type === 'passive' ? 'Passive' : `${cost ? cost + ' mana · ' : ''}${cdv ? (cdv * (k === 'R' && g.champ.rAuto ? 1 : 100 / (100 + (ps.st.haste || 0)))).toFixed(1) + 's cooldown' : ''}`}${ab.type === 'charge' ? ' · Hold to charge' : ''}</div>
      <div class="td">${ab.desc(r, s)}</div>${r === 0 ? '<div class="tnote">Not learned. Spend a skill point (Ctrl+' + k + ' or the + button).</div>' : ''}`, el);
  }
  itemTip(it, equipped = false, extra = '') {
    const st = itemStats(it);
    const rar = RARITIES[it.tier];
    const fam = FAMILIES[it.fam];
    const lines = Object.entries(st).map(([k, v]) => `<div class="is">+${PCT_STATS.has(k) ? Math.round(v * 100) + '%' : k === 'hpRegen' ? v : Math.round(v)} ${STAT_LABEL[k] || k}${it.minor && it.minor[k] != null ? ' <span class="minor">(affix)</span>' : ''}</div>`).join('');
    const pas = it.tier === 4 ? PASSIVES[fam.leg] : null;
    const tierLbl = it.asc ? `<span style="color:${ASCENDED_COLOR}">Ascended Legendary</span>` : `<span style="color:${rar.color}">${it.emp ? 'Empowered ' : ''}${rar.name}</span>`;
    return `<div class="itt" style="--rc:${itemColor(it)}"><div class="tt"><b style="color:${itemColor(it)}">${itemName(it)}</b></div>
      <div class="tmeta">${tierLbl} · Item level ${it.ilvl}${fam.slot === 'boots' ? ' · Boots' : ''}</div>
      ${lines}
      ${pas ? `<div class="pas"><b>${pas.name}${it.asc ? ' (Ascended)' : ''}</b><div>${pas.desc(it.asc)}</div></div>` : ''}
      ${it.emp ? '<div class="empnote">Empowered: stats rolled 15% beyond the normal maximum.</div>' : ''}
      <div class="tval">Sell value: ${sellPrice(it)}g${equipped ? ' · <i>Equipped</i>' : ''}</div>${extra}</div>`;
  }

  // ---- panels ---------------------------------------------------------------------
  toggle(name) {
    if (this.open === name) return this.close();
    this.open = name; this.reforgeMode = false; this.renderPanel(); sfx('ui');
  }
  close() { this.open = null; this.reforgeMode = false; $('#panel').classList.add('hidden'); this.hideTip(); this.g.onPanelClosed?.(); }
  openShop(stock) { this.shopStock = stock; if (this.open !== 'shop') this.open = 'shop'; this.renderPanel(); }
  openShrine(ev) { this.shrine = ev; this.open = 'shrine'; this.renderPanel(); }

  renderPanel() {
    const p = $('#panel'), g = this.g, c = g.char, ps = g.ps;
    if (!this.open || !c) { p.classList.add('hidden'); return; }
    p.classList.remove('hidden');
    let html = '';
    const bagHtml = () => `<div class="bag">${c.bag.map((it, i) => `<div class="cell ${it ? 'filled' : ''} ${it?.emp ? 'emp' : ''} ${it?.asc ? 'asc' : ''}" data-bag="${i}" style="${it ? `--rc:${itemColor(it)}` : ''}">${it ? `<span class="ig">${FAMILIES[it.fam].glyph}</span>` : ''}</div>`).join('')}</div>`;
    if (this.open === 'inv' || this.open === 'shop') {
      html = `<div class="ph"><b>${this.open === 'shop' ? 'Odessa\'s Wares' : 'Inventory'}</b><span class="x" data-close>✕</span></div>`;
      if (this.open === 'shop') {
        const st = this.shopStock || [];
        const fc = FLASK_CHARGE_COST[c.flask.max - 3], fp = FLASK_POTENCY_COST[c.flask.pot];
        html += `<div class="shop"><div class="sub">Common & Uncommon gear for your level. Rare and better items only drop from monsters — or can be <b>reforged</b> here.</div>
          <div class="stock">${st.map((it, i) => it ? `<div class="sitem" data-buy="${i}" style="--rc:${itemColor(it)}"><span class="ig">${FAMILIES[it.fam].glyph}</span><span class="sn">${itemName(it)}</span><span class="sp">${buyPrice(it)}g</span></div>` : `<div class="sitem sold">Sold</div>`).join('')}</div>
          <div class="flaskup">
            <button data-buy="flaskc" ${fc == null ? 'disabled' : ''}>Flask charge +1 (${c.flask.max}/6) — ${fc ?? '—'}g</button>
            <button data-buy="flaskp" ${fp == null ? 'disabled' : ''}>Flask potency +5% (${40 + 5 * c.flask.pot}%) — ${fp ?? '—'}g</button>
            <button data-reforge class="${this.reforgeMode ? 'on' : ''}">${this.reforgeMode ? 'Reforge mode ON — click an item' : 'Reforge an item to the next rarity'}</button>
          </div>
          <div class="sub">Right-click a bag item to sell it.</div></div>`;
      }
      html += `<div class="sub">Left-click to equip · Right-click to ${this.open === 'shop' ? 'sell' : 'destroy (hold Shift)'} · Gold: <b>${fmt(c.gold)}</b></div>${bagHtml()}`;
    } else if (this.open === 'char') {
      const s = ps.st;
      const rows = [['Health', s.hp], ['Attack Damage', s.ad], ['Ability Power', s.ap], ['Armor', s.armor + ` (${Math.round(100 - 10000 / (100 + s.armor))}% DR)`], ['Magic Resist', s.mr + ` (${Math.round(100 - 10000 / (100 + s.mr))}% DR)`], ['Attack Speed', s.as.toFixed(2)], ['Critical Chance', Math.round(s.crit * 100) + '%'], ['Critical Damage', Math.round(s.critDmg * 100) + '%'], ['Ability Haste', s.haste], ['Life Steal', Math.round(s.ls * 100) + '%'], ['Omnivamp', Math.round(s.omni * 100) + '%'], ['Armor Pen', Math.round(s.apen * 100) + '%'], ['Magic Pen', Math.round(s.mpen * 100) + '%'], ['Tenacity', Math.round(s.tenacity * 100) + '%'], ['Heal & Shield Power', Math.round(s.hsp * 100) + '%'], ['Move Speed', Math.round(s.ms * MS_DISPLAY)], ['Attack Range', Math.round(s.range * 100)]];
      html = `<div class="ph"><b>${escapeHtml(c.name)} — ${g.champ.name}, ${g.champ.title}</b><span class="x" data-close>✕</span></div>
        <div class="cgrid">${rows.map(([a, b]) => `<div><span>${a}</span><b>${typeof b === 'number' ? Math.round(b) : b}</b></div>`).join('')}</div>
        <div class="sub">Level ${ps.lv} · Kills ${ps.kills} · Deaths ${ps.deaths} · Momentum ${ps.mom}/6 ${g.champ.id === 'ozric' ? `· Hex Fragments ${ps.frag}/80` : ''}</div>
        <div class="sub">Damage taken modifier now: ${s.dmgTaken > 0 ? '<span class="bad">+' + Math.round(s.dmgTaken * 100) + '%</span>' : 'none'}</div>`;
    } else if (this.open === 'shrine') {
      const sh = this.shrine;
      const lit = g.world.shrines.filter((s) => sh.lit.includes(s.id) && s.id !== sh.sid);
      html = `<div class="ph"><b>${escapeHtml(sh.name)}</b><span class="x" data-close>✕</span></div>
        <div class="sub">Resting restores you fully, refills your flask, sets this as your respawn point and saves. <b>All monsters return.</b> You cannot rest while anyone in your party is in combat.</div>
        <button class="big" data-rest="${sh.id}">Rest</button>
        <div class="sub">Travel to a kindled shrine:</div>
        <div class="travel">${lit.length ? lit.map((s) => `<button data-travel="${s.id}">${escapeHtml(s.name)}</button>`).join('') : '<i>No other shrines kindled yet.</i>'}</div>`;
    } else if (this.open === 'party') {
      html = `<div class="ph"><b>Party</b><span class="x" data-close>✕</span></div>${g.partyPanelHtml()}`;
    } else if (this.open === 'help') {
      html = `<div class="ph"><b>How to play</b><span class="x" data-close>✕</span></div>${HELP_HTML}`;
    } else if (this.open === 'menu') {
      html = `<div class="ph"><b>Menu</b><span class="x" data-close>✕</span></div>
        <div class="menu-btns"><button data-close>Resume</button><button data-open2="party">Party / Invite</button><button data-open2="help">Controls & Mechanics</button><button data-open2="settings">Settings</button><button data-leave class="danger">Save & Leave</button></div>`;
    } else if (this.open === 'settings') {
      const st = g.settings;
      html = `<div class="ph"><b>Settings</b><span class="x" data-close>✕</span></div>
        <div class="settings">
          <label>Volume <input type="range" min="0" max="1" step="0.05" value="${st.volume}" data-set="volume"></label>
          <label><input type="checkbox" ${st.shadows ? 'checked' : ''} data-set="shadows"> Shadows</label>
          <label><input type="checkbox" ${st.bloom ? 'checked' : ''} data-set="bloom"> Bloom (glow)</label>
          <label>Resolution scale <input type="range" min="0.5" max="2" step="0.25" value="${st.pixelRatio}" data-set="pixelRatio"> <span>${st.pixelRatio}x</span></label>
          <label>Frame cap <select data-set="fpsCap">${[0, 60, 120, 144, 240].map((v) => `<option value="${v}" ${+st.fpsCap === v ? 'selected' : ''}>${v ? v + ' fps' : 'Unlimited (vsync)'}</option>`).join('')}</select></label>
          <label><input type="checkbox" ${st.showFps ? 'checked' : ''} data-set="showFps"> Show FPS / ping</label>
          <label><input type="checkbox" ${st.edgeTele ? 'checked' : ''} data-set="edgeTele"> High-contrast telegraph edges</label>
        </div>`;
    }
    p.innerHTML = html;
    p.className = 'panel-' + this.open;
    // wire up
    p.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => this.close()));
    p.querySelectorAll('[data-open2]').forEach((b) => b.addEventListener('click', () => { this.open = b.dataset.open2; this.renderPanel(); }));
    p.querySelectorAll('[data-leave]').forEach((b) => b.addEventListener('click', () => g.leave()));
    p.querySelectorAll('[data-bag]').forEach((el) => {
      const i = +el.dataset.bag;
      el.addEventListener('mouseenter', () => { const it = c.bag[i]; if (it) this.tip(this.itemTip(it, false, this.open === 'shop' ? `<div class="tval">${this.reforgeMode ? `Reforge cost: ${reforgeCost(it) ?? '—'}g` : 'Right-click to sell'}</div>` : ''), el); });
      el.addEventListener('mouseleave', () => this.hideTip());
      el.addEventListener('click', () => { if (!c.bag[i]) return; if (this.reforgeMode) g.cmd({ c: 'reforge', i }); else g.cmd({ c: 'equip', i }); this.hideTip(); sfx('ui'); });
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!c.bag[i]) return; if (this.open === 'shop') { g.cmd({ c: 'sell', i }); sfx('coin'); } else if (e.shiftKey) g.cmd({ c: 'destroy', i }); this.hideTip(); });
    });
    p.querySelectorAll('[data-buy]').forEach((el) => {
      const v = el.dataset.buy;
      el.addEventListener('click', () => { g.cmd({ c: 'buy', i: v === 'flaskc' || v === 'flaskp' ? v : +v }); sfx('coin'); });
      if (v !== 'flaskc' && v !== 'flaskp') { el.addEventListener('mouseenter', () => { const it = this.shopStock?.[+v]; if (it) this.tip(this.itemTip(it, false, `<div class="tval">Price: ${buyPrice(it)}g</div>`), el); }); el.addEventListener('mouseleave', () => this.hideTip()); }
    });
    p.querySelectorAll('[data-reforge]').forEach((b) => b.addEventListener('click', () => { this.reforgeMode = !this.reforgeMode; this.renderPanel(); }));
    p.querySelectorAll('[data-rest]').forEach((b) => b.addEventListener('click', () => { g.cmd({ c: 'rest', id: +b.dataset.rest }); this.close(); }));
    p.querySelectorAll('[data-travel]').forEach((b) => b.addEventListener('click', () => { g.cmd({ c: 'travel', id: this.shrine.id, to: b.dataset.travel }); this.close(); }));
    p.querySelectorAll('[data-set]').forEach((el) => el.addEventListener('input', () => { const k = el.dataset.set; const v = el.type === 'checkbox' ? el.checked : el.value; g.applySetting(k, v); if (el.type === 'range' && k === 'pixelRatio') el.nextElementSibling.textContent = v + 'x'; }));
    g.wirePartyPanel?.(p);
  }
}

const HELP_HTML = `<div class="help">
  <div><h4>Controls (League-style)</h4>
  <p><b>Right-click</b> ground to move · <b>Right-click</b> enemy to attack · hold to keep moving<br>
  <b>Q W E R</b> abilities — hold to aim, release to cast (charge abilities: hold to charge)<br>
  <b>Ctrl + Q/W/E/R</b> rank up an ability · <b>A</b> + click: attack-move · <b>S</b> stop<br>
  <b>D</b> Flash · <b>F</b> Ember Flask · <b>B</b> recall to your shrine · <b>1–6</b> item actives<br>
  <b>I</b> inventory · <b>C</b> character · <b>P</b> party · <b>H</b> help · <b>Enter</b> chat · <b>Esc</b> menu</p></div>
  <div><h4>Surviving</h4>
  <p>Every monster attack is <b>telegraphed</b> on the ground: <span style="color:#ff9a3a">orange</span> = quick light hit, <span style="color:#ff4a3a">red</span> = heavy hit, <span style="color:#c06aff">purple</span> = boss mechanic. Get out before the fill completes.<br>
  Hitting one monster pulls its whole pack. With 3+ monsters around you, you are <b>Surrounded</b> (+20% damage taken per extra enemy). Ranged champions in melee range are <b>Exposed</b> (+30%).<br>
  Stuns and knockbacks <b>interrupt</b> monster attacks. Bosses have <b>poise</b> instead: crowd control wears it down until they are staggered.<br>
  Brush hides you and shrinks monster aggro range. Walls and boulders block enemy projectiles.</p></div>
  <div><h4>Death & progress</h4>
  <p>Dying costs 35% of your level's XP and 10% gold. The XP is left in a <b>Soul Remnant</b> — reach it to reclaim it. Die again first and it is gone.<br>
  Clear a camp without taking a heavy hit for a <b>Flawless</b> +25% XP bonus. Each camp cleared without dying adds <b>Momentum</b> (+5% XP, up to +30%).<br>
  Shrines are checkpoints: resting refills your flask and saves — and every monster returns.</p></div>
  <div><h4>Co-op</h4>
  <p>Up to 5 players. Monsters gain HP with party size. In a party you are <b>downed</b> instead of killed — an ally standing next to you for 3s revives you with no penalty. Melee champions draw more threat, so a frontliner keeps monsters off ranged allies.</p></div>
  <div><h4>Items</h4>
  <p>Common → Uncommon → Rare → Epic → Legendary, priced like League items. <b>Empowered</b> drops roll 15% higher stats. Legendaries can later be <b>Ascended</b> (endgame). Reforge items at the merchant to push them up a rarity.</p></div>
</div>`;
