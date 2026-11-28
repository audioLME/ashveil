// Top-right performance monitor.
// Browsers don't expose system-wide CPU %, GPU % or total RAM, so this shows what
// actually matters for the game and *can* be measured:
//   FPS / frame time, CPU time per frame (JS logic + render submission),
//   GPU time per frame (WebGL timer queries, where the driver supports them),
//   host simulation tick time (worker), JS heap memory, GPU resource counts, draw calls.

const HIST = 90;

export class PerfMon {
  constructor(renderer) {
    this.r = renderer;
    this.gl = renderer.getContext();
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.queries = []; this.active = null;
    this.acc = { n: 0, dt: 0, cpu: 0, gpu: 0, gpuN: 0, maxDt: 0 };
    this.vals = { fps: 0, ms: 0, cpu: 0, gpu: -1, worst: 0 };
    this.hist = new Float32Array(HIST); this.hi = 0;
    this.mode = 2;
    this.el = document.createElement('div');
    this.el.id = 'perfmon';
    this.el.innerHTML = `<div class="pm-rows"></div><canvas width="${HIST * 2}" height="34"></canvas>`;
    this.rows = this.el.querySelector('.pm-rows');
    this.cv = this.el.querySelector('canvas'); this.ctx = this.cv.getContext('2d');
    document.body.appendChild(this.el);
    this.t = 0;
  }
  setMode(m) { this.mode = +m; this.el.classList.toggle('hidden', this.mode === 0); this.el.classList.toggle('mini', this.mode === 1); document.body.classList.toggle('perf-full', this.mode === 2); }

  // wrap the GPU work of one frame
  beginGpu() {
    if (!this.ext || this.mode !== 2 || this.active) return;
    const gl = this.gl;
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) { this.queries.length = 0; }
    const q = gl.createQuery(); gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q); this.active = q;
  }
  endGpu() {
    if (!this.active) return;
    const gl = this.gl; gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.queries.push(this.active); this.active = null;
    // collect finished queries (results arrive a few frames later)
    while (this.queries.length) {
      const q = this.queries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      this.queries.shift(); gl.deleteQuery(q);
      this.acc.gpu += ns / 1e6; this.acc.gpuN++;
    }
    if (this.queries.length > 8) { for (const q of this.queries) gl.deleteQuery(q); this.queries.length = 0; }
  }

  frame(dt, cpuMs, extra) {
    const a = this.acc;
    a.n++; a.dt += dt; a.cpu += cpuMs; a.maxDt = Math.max(a.maxDt, dt);
    this.hist[this.hi] = dt * 1000; this.hi = (this.hi + 1) % HIST;
    this.t += dt;
    if (a.dt < 0.25 || this.mode === 0) return;
    const v = this.vals;
    v.fps = a.n / a.dt; v.ms = a.dt / a.n * 1000; v.cpu = a.cpu / a.n; v.worst = a.maxDt * 1000;
    v.gpu = a.gpuN ? a.gpu / a.gpuN : (this.ext ? v.gpu : -1);
    this.acc = { n: 0, dt: 0, cpu: 0, gpu: 0, gpuN: 0, maxDt: 0 };
    this.render(extra);
  }

  render(x = {}) {
    const v = this.vals;
    const col = (ms, budget) => (ms <= budget ? 'ok' : ms <= budget * 2 ? 'mid' : 'bad');
    const bar = (ms) => `<i style="width:${Math.min(100, ms / 16.7 * 100)}%"></i>`;
    if (this.mode === 1) { this.rows.innerHTML = `<div class="pm-fps ${col(v.ms, 8.4)}">${Math.round(v.fps)} <small>FPS</small></div>${x.ping != null ? `<div class="pm-r"><span>Ping</span><b>${Math.round(x.ping)} ms</b></div>` : ''}`; return; }
    const info = this.r.info;
    const mem = performance.memory;
    const heap = mem ? `${Math.round(mem.usedJSHeapSize / 1048576)} / ${Math.round(mem.jsHeapSizeLimit / 1048576)} MB` : 'n/a';
    const rows = [
      `<div class="pm-fps ${col(v.ms, 8.4)}">${Math.round(v.fps)} <small>FPS · ${v.ms.toFixed(1)} ms · worst ${v.worst.toFixed(0)}</small></div>`,
      `<div class="pm-r ${col(v.cpu, 6)}"><span>CPU</span><b>${v.cpu.toFixed(2)} ms</b><em>${bar(v.cpu)}</em></div>`,
      `<div class="pm-r ${v.gpu < 0 ? '' : col(v.gpu, 6)}"><span>GPU</span><b>${v.gpu < 0 ? 'n/a' : v.gpu.toFixed(2) + ' ms'}</b><em>${v.gpu < 0 ? '' : bar(v.gpu)}</em></div>`,
      x.sim != null ? `<div class="pm-r ${col(x.sim, 10)}"><span>SIM</span><b>${x.sim.toFixed(2)} ms</b><em>${bar(x.sim)}</em></div>` : '',
      `<div class="pm-r"><span>RAM</span><b>${heap}</b></div>`,
      `<div class="pm-r"><span>VRAM</span><b>${info.memory.geometries} geo · ${info.memory.textures} tex</b></div>`,
      `<div class="pm-r"><span>Draw</span><b>${x.calls ?? '-'} calls · ${x.tris != null ? (x.tris / 1e6).toFixed(2) + 'M' : '-'} tris</b></div>`,
      x.ping != null ? `<div class="pm-r ${col(x.ping, 60)}"><span>Ping</span><b>${Math.round(x.ping)} ms</b></div>` : '',
    ];
    this.rows.innerHTML = rows.join('');
    // frame-time graph (16.7 ms line = 60 fps, 8.3 ms = 120 fps)
    const c = this.ctx, W = this.cv.width, H = this.cv.height;
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(0, H - H * 8.3 / 33, W, 1); c.fillRect(0, H - H * 16.7 / 33, W, 1);
    for (let i = 0; i < HIST; i++) {
      const ms = this.hist[(this.hi + i) % HIST];
      const h = Math.min(H, ms / 33 * H);
      c.fillStyle = ms <= 8.4 ? '#4ee06b' : ms <= 16.7 ? '#ffd24a' : '#ff5a5a';
      c.fillRect(i * 2, H - h, 1.5, h);
    }
  }
  destroy() { this.el.remove(); document.body.classList.remove('perf-full'); }
}
