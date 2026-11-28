// Host simulation in a Web Worker: keeps ticking at 30 Hz even when the host's tab
// is in the background (render loops get throttled, workers don't).
import { World } from './world.js';
import { Sim } from './sim.js';
import { DT, WORLD_SEED } from '../config.js';

let sim = null, q = [], timer = null, last = 0, acc = 0;

let simAcc = 0, simN = 0, simMs = 0;
function step() {
  const t0 = performance.now();
  for (const [pid, c] of q) { const p = sim.players.get(pid); if (p) p.command(c); }
  q = [];
  sim.tick();
  const sendP = sim.tickN % 3 === 0, sendC = sim.tickN % 15 === 0;
  const out = [];
  for (const p of sim.playerList) {
    const { snap, events } = sim.frameFor(p);
    const f = { pid: p.pid, snap, events };
    if (sendP) f.ps = p.pstate();
    if (sendC && p.dirtyChar) { p.dirtyChar = false; f.char = p.char; }
    out.push(f);
  }
  sim.clearEvents();
  simAcc += performance.now() - t0; simN++;
  if (simN >= 15) { simMs = simAcc / simN; simAcc = 0; simN = 0; }
  const msg = { t: 'frames', list: out, simMs };
  if (sim.tickN % 30 === 0) msg.roster = roster();
  postMessage(msg);
}
function roster() {
  return { gate: !!sim.bossUnit, ws: sim.ws, players: sim.playerList.map((p) => ({ pid: p.pid, name: p.name, champ: p.char.champ, level: p.level, remote: p.remote, x: p.x, z: p.z })) };
}
function loop() {
  const now = performance.now();
  acc += (now - last) / 1000; last = now;
  let n = 0;
  while (acc >= DT && n < 10) { acc -= DT; step(); n++; }
  if (acc > DT * 10) acc = 0;
}

onmessage = (e) => {
  const m = e.data;
  switch (m.t) {
    case 'init': {
      const world = new World(WORLD_SEED);
      sim = new Sim(world, m.ws || {});
      sim.onWorldChange = (ws) => postMessage({ t: 'world', ws });
      sim.addPlayer(m.pid, m.char, false);
      postMessage({ t: 'world', ws: sim.ws });
      postMessage({ t: 'roster', roster: roster() });
      last = performance.now();
      timer = setInterval(loop, 1000 * DT / 2);
      break;
    }
    case 'cmd': q.push([m.pid, m.c]); break;
    case 'add': if (!sim.players.has(m.pid)) { sim.addPlayer(m.pid, m.char, true); postMessage({ t: 'roster', roster: roster() }); } break;
    case 'remove': sim.removePlayer(m.pid); postMessage({ t: 'roster', roster: roster() }); break;
    case 'save': { const p = sim.players.get(m.pid); if (p) postMessage({ t: 'save', char: p.char, ws: sim.ws }); break; }
    case 'stop': clearInterval(timer); close(); break;
    case 'debug': if (import.meta.env.DEV) { let r; try { r = JSON.stringify(new Function('sim', m.code)(sim)); } catch (err) { r = 'ERR ' + err.message + '\n' + err.stack; } postMessage({ t: 'debug', id: m.id, r }); } break;
  }
};
