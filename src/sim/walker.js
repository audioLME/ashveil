// Shared click-to-move driver. The host runs it for its own champion; guests run the
// exact same code locally for prediction (their reported position is then trusted by
// the host within speed limits — "favor the dodger").
import { dist, faceAngle } from '../util.js';

// m: { x, z, f, order, path, repathT, vx, vz }
// ctx: { world, ms, canMove, targetPos(id) -> {x,z,r}|null, rangeFor(order, tp) -> number }
export function driveMove(m, ctx, dt) {
  m.vx = 0; m.vz = 0;
  const o = m.order;
  if (!o || !ctx.canMove) return;
  let gx, gz, chase = false;
  if (o.t === 'move' || o.t === 'amove') { gx = o.x; gz = o.z; }
  else {
    const tp = o.id ? ctx.targetPos(o.id) : { x: o.x, z: o.z, r: 0 };
    if (!tp) return;
    gx = tp.x; gz = tp.z; chase = true;
    if (dist(m.x, m.z, gx, gz) <= ctx.rangeFor(o, tp)) { m.path = null; return; }
  }
  m.repathT = (m.repathT || 0) - dt;
  if (!m.path || (chase && m.repathT <= 0)) {
    m.path = ctx.world.findPath(m.x, m.z, gx, gz);
    m.repathT = 0.25;
    if (!m.path) { if (!chase) m.order = null; return; }
  }
  let step = ctx.ms * dt;
  const sx = m.x, sz = m.z;
  while (step > 0 && m.path.length) {
    const [px, pz] = m.path[0];
    const d = dist(m.x, m.z, px, pz);
    if (d <= step) { m.x = px; m.z = pz; step -= d; m.path.shift(); }
    else { m.x += (px - m.x) / d * step; m.z += (pz - m.z) / d * step; step = 0; }
  }
  const mdx = m.x - sx, mdz = m.z - sz;
  if (mdx * mdx + mdz * mdz > 1e-6) { m.f = faceAngle(mdx, mdz); m.vx = mdx / dt; m.vz = mdz / dt; }
  if (!m.path.length) {
    m.path = null;
    if (!chase) m.order = null;
  }
}

export function orderRange(o, tp, attackRange, myR, castRange) {
  switch (o.t) {
    case 'attack': return attackRange + (tp.r || 0) + myR;
    case 'cast': return castRange + (tp.r || 0) * 0.5;
    case 'pickup': return 1.1;
    case 'interact': return 3.0;
    default: return 0.2;
  }
}
