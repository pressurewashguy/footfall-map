// Footfall engine: turns RSSI readings into positions. Runs unchanged in Node (server.js) and the browser.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.Footfall = make();
})(typeof self !== 'undefined' ? self : this, function () {
  const CELL = 0.25;          // metres per radio-map / navigation cell
  const PATH_N = 2.5;         // path-loss exponent with walls counted separately
  const STEP = 0.5;           // seconds between filter updates
  const STALE = 15;           // seconds of silence before a tag is frozen at its last place

  function rng(seed) {        // mulberry32: repeatable runs for tests and the demo
    let a = seed >>> 0;
    const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    u.gauss = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
    return u;
  }

  // ---- House -------------------------------------------------------------
  function check(h) {
    const num = v => typeof v === 'number' && isFinite(v);
    if (!h || typeof h !== 'object') return 'The floor plan must be a JSON object.';
    for (const k of ['rooms', 'doors', 'nodes', 'tags']) if (!Array.isArray(h[k])) return `"${k}" must be a list.`;
    if (!h.rooms.length) return 'Add at least one room.';
    for (const r of h.rooms) if (!r.name || ![r.x, r.y, r.w, r.h].every(num) || r.w <= 0 || r.h <= 0)
      return `Room "${r.name || '?'}" needs a name and numeric x, y, w, h.`;
    for (const d of h.doors) if (![d.x, d.y, d.w].every(num)) return 'Every door needs numeric x, y, w.';
    for (const n of h.nodes) if (!n.id || !num(n.x) || !num(n.y)) return 'Every listening post needs an id, x and y.';
    for (const t of h.tags) if (!t.id || !t.name) return 'Every tag needs an id and a name.';
    for (const k of ['nodes', 'tags']) if (new Set(h[k].map(v => v.id)).size < h[k].length) return `Two entries in "${k}" share an id.`;
    const b = bounds(h);
    if (b.w > 60 || b.h > 60) return 'The plan is over 60 m across. Check that units are metres.';
    return '';
  }
  function bounds(h) {
    const x = Math.min(...h.rooms.map(r => r.x)), y = Math.min(...h.rooms.map(r => r.y));
    return { x, y, w: Math.max(...h.rooms.map(r => r.x + r.w)) - x, h: Math.max(...h.rooms.map(r => r.y + r.h)) - y };
  }
  // Room edges become walls; shared edges are merged, then doors are cut out.
  function walls(h) {
    const lines = new Map();
    const add = (k, a, b) => { if (!lines.has(k)) lines.set(k, []); lines.get(k).push([a, b]); };
    const q = v => Math.round(v * 1000) / 1000;
    for (const r of h.rooms) {
      add('h' + q(r.y), r.x, r.x + r.w); add('h' + q(r.y + r.h), r.x, r.x + r.w);
      add('v' + q(r.x), r.y, r.y + r.h); add('v' + q(r.x + r.w), r.y, r.y + r.h);
    }
    const out = [];
    for (const [k, segs] of lines) {
      const hor = k[0] === 'h', at = +k.slice(1);
      segs.sort((a, b) => a[0] - b[0]);
      let merged = [];
      for (const s of segs) { const l = merged[merged.length - 1];
        if (l && s[0] <= l[1] + 1e-6) l[1] = Math.max(l[1], s[1]); else merged.push([...s]); }
      for (const d of h.doors) {
        if (Math.abs((hor ? d.y : d.x) - at) > 0.05) continue;
        const c = hor ? d.x : d.y, a = c - d.w / 2, b = c + d.w / 2;
        merged = merged.flatMap(([s, e]) => b <= s || a >= e ? [[s, e]] : [[s, a], [b, e]].filter(v => v[1] - v[0] > 1e-6));
      }
      for (const [s, e] of merged) out.push(hor ? [s, at, e, at] : [at, s, at, e]);
    }
    return out;
  }
  const side = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  function crossings(W, x1, y1, x2, y2) {
    let n = 0;
    for (const w of W) if (side(x1, y1, x2, y2, w[0], w[1]) * side(x1, y1, x2, y2, w[2], w[3]) < 0
      && side(w[0], w[1], w[2], w[3], x1, y1) * side(w[0], w[1], w[2], w[3], x2, y2) < 0) n++;
    return n;
  }
  const roomAt = (h, x, y) => h.rooms.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);

  // ---- Walking routes (used to draw footprints through doors, and by the simulator) ---
  function navigator_(h) {
    const b = bounds(h), W = walls(h), nx = Math.ceil(b.w / CELL), ny = Math.ceil(b.h / CELL), N = nx * ny;
    const cx = i => b.x + (i % nx + .5) * CELL, cy = i => b.y + ((i / nx | 0) + .5) * CELL;
    const free = new Uint8Array(N);
    const near = (w, x, y) => { const dx = w[2] - w[0], dy = w[3] - w[1];
      const t = Math.max(0, Math.min(1, ((x - w[0]) * dx + (y - w[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - w[0] - t * dx, y - w[1] - t * dy); };
    for (let i = 0; i < N; i++) free[i] = roomAt(h, cx(i), cy(i)) >= 0 && W.every(w => near(w, cx(i), cy(i)) > .2) ? 1 : 0;
    const cell = (x, y) => Math.max(0, Math.min(ny - 1, Math.floor((y - b.y) / CELL))) * nx + Math.max(0, Math.min(nx - 1, Math.floor((x - b.x) / CELL)));
    const snap = (x, y) => { const c = cell(x, y); if (free[c]) return c; let best = -1, bd = 1e9;
      for (let i = 0; i < N; i++) if (free[i]) { const d = Math.hypot(cx(i) - x, cy(i) - y) + 9 * crossings(W, x, y, cx(i), cy(i)); if (d < bd) { bd = d; best = i; } } return best; };
    const clear = (x1, y1, x2, y2) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / .1);
      for (let k = 1; k < n; k++) if (!free[cell(x1 + (x2 - x1) * k / n, y1 + (y2 - y1) * k / n)]) return false; return true; };
    const prev = new Int32Array(N);
    function path(x1, y1, x2, y2) {
      if (!crossings(W, x1, y1, x2, y2) && Math.hypot(x2 - x1, y2 - y1) < 1) return [[x2, y2]];
      const s = snap(x1, y1), g = snap(x2, y2); if (s < 0 || g < 0) return [[x2, y2]];
      prev.fill(-1); prev[s] = s; let q = [s];
      for (let k = 0; k < q.length && prev[g] < 0; k++) { const c = q[k], x = c % nx;
        for (const d of [1, -1, nx, -nx]) { const m = c + d;
          if (m < 0 || m >= N || prev[m] >= 0 || !free[m] || (d === 1 && x === nx - 1) || (d === -1 && !x)) continue; prev[m] = c; q.push(m); } }
      if (prev[g] < 0) return [[x2, y2]];       // no door connects them
      const raw = []; for (let c = g; c !== s; c = prev[c]) raw.push([cx(c), cy(c)]); raw.push([cx(s), cy(s)]); raw.reverse();
      const out = []; let i = 0;
      while (i < raw.length - 1) { let j = raw.length - 1; while (j > i + 1 && !clear(...raw[i], ...raw[j])) j--; out.push(raw[j]); i = j; }
      out.push([x2, y2]); return out;
    }
    return { path, W };
  }

  // ---- Tracker -----------------------------------------------------------
  // One particle filter per tag. Particles cannot walk through walls, and the signal each
  // post should hear is predicted with the walls in the way counted.
  function tracker(house, opt = {}) {
    const R = rng(opt.seed || 1), P = opt.particles || 500, SIGMA = 6, STILL = .15, STRIDE = 1.1;   // dB, share of particles standing still, metres per step
    const b = bounds(house), W = walls(house), nx = Math.ceil(b.w / CELL) + 1, ny = Math.ceil(b.h / CELL) + 1;
    const loss = house.wallLossDb ?? 5, field = new Map(), tags = new Map();
    const nodes = new Map(house.nodes.map(n => [n.id, n]));

    for (const n of house.nodes) {              // predicted loss from each post to every cell
      const f = new Float32Array(nx * ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = b.x + (i + .5) * CELL, y = b.y + (j + .5) * CELL;
        f[j * nx + i] = -10 * PATH_N * Math.log10(Math.max(.5, Math.hypot(x - n.x, y - n.y))) - loss * crossings(W, n.x, n.y, x, y) + (n.offsetDb || 0);
      }
      field.set(n.id, f);
    }
    const area = house.rooms.map(r => r.w * r.h), total = area.reduce((a, c) => a + c, 0);
    const spot = () => { let u = R() * total, i = 0; while (u > area[i] && i < area.length - 1) u -= area[i++];
      const r = house.rooms[i]; return [r.x + R() * r.w, r.y + R() * r.h]; };

    for (const t of house.tags) {
      const X = new Float64Array(P), Y = new Float64Array(P);
      for (let i = 0; i < P; i++) [X[i], Y[i]] = spot();
      tags.set(t.id, { t, X, Y, w: new Float64Array(P).fill(1 / P), inbox: new Map(), reads: {}, heard: null, room: -1, est: null, ema: {} });
    }

    function observe({ node, tag, rssi, t }) {
      const g = tags.get(tag);
      if (!g || !nodes.has(node) || !(rssi < 0 && rssi > -128) || !isFinite(t)) return false;   // unregistered: never stored
      if (!g.inbox.has(node)) g.inbox.set(node, []);
      g.inbox.get(node).push(rssi); g.heard = Math.max(g.heard ?? -Infinity, t); g.reads[node] = { rssi, t };
      const e = g.ema[node]; g.ema[node] = { v: e && t - e.t < 5 ? e.v * .7 + rssi * .3 : rssi, t };
      return true;
    }

    function step(t) { for (const g of tags.values()) if (g.heard !== null && t - g.heard < STALE) update(g); }
    function update(g) {
      const { X, Y, w } = g, ref = g.t.rssi1m ?? -59, obs = [];
      for (const [n, v] of g.inbox) obs.push([field.get(n), v.reduce((a, c) => a + c, 0) / v.length - ref]);
      g.inbox.clear();
      let sum = 0;
      for (let i = 0; i < P; i++) {
        const s = R() < STILL ? .08 : STRIDE, x = X[i] + R.gauss() * s, y = Y[i] + R.gauss() * s;
        if (roomAt(house, x, y) >= 0 && !crossings(W, X[i], Y[i], x, y)) { X[i] = x; Y[i] = y; }
        if (obs.length && R() < .01) [X[i], Y[i]] = spot();     // lets a lost filter recover
        const c = Math.floor((Y[i] - b.y) / CELL) * nx + Math.floor((X[i] - b.x) / CELL);
        let L = 0; for (const [f, z] of obs) { const d = (z - f[c]) / SIGMA; L -= 2.5 * Math.log(1 + d * d / 4); }   // heavy tails shrug off deep fades
        w[i] *= Math.exp(L); sum += w[i];
      }
      if (!(sum > 0)) { w.fill(1 / P); sum = 1; }
      let sq = 0; for (let i = 0; i < P; i++) { w[i] /= sum; sq += w[i] * w[i]; }
      estimate(g);
      if (1 / sq < P * .6) {                    // systematic resampling
        const nX = new Float64Array(P), nY = new Float64Array(P); let u = R() / P, c = w[0], k = 0;
        for (let i = 0; i < P; i++) { while (u > c && k < P - 1) c += w[++k]; nX[i] = X[k]; nY[i] = Y[k]; u += 1 / P; }
        X.set(nX); Y.set(nY); w.fill(1 / P);
      }
    }
    function estimate(g) {
      const { X, Y, w } = g, mass = new Float64Array(house.rooms.length), at = new Int16Array(P);
      for (let i = 0; i < P; i++) { at[i] = roomAt(house, X[i], Y[i]); if (at[i] >= 0) mass[at[i]] += w[i]; }
      let best = 0; mass.forEach((m, i) => { if (m > mass[best]) best = i; });
      if (g.room < 0 || mass[best] > mass[g.room] + .15) g.room = best;      // don't flicker between rooms on a coin toss
      let m = 0, x = 0, y = 0;
      for (let i = 0; i < P; i++) if (at[i] === g.room) { m += w[i]; x += w[i] * X[i]; y += w[i] * Y[i]; }
      if (!m) return; x /= m; y /= m;
      const d = Array.from(X, (v, i) => [Math.hypot(v - x, Y[i] - y), w[i]]).sort((a, c) => a[0] - c[0]);
      let c = 0, r = 0; for (const [q, v] of d) { c += v; r = q; if (c >= .68) break; }
      g.est = { x, y, r, p: mass[g.room] };
    }

    // The textbook method, for comparison: signal -> distance -> circles, ignoring walls.
    function trilaterate(id, t, n = 3.5) {
      const g = tags.get(id), ref = g.t.rssi1m ?? -59, c = [];
      for (const k in g.ema) if (t - g.ema[k].t < 5) c.push([nodes.get(k), 10 ** ((ref - g.ema[k].v) / (10 * n))]);
      if (c.length < 3) return null;
      let x = 0, y = 0, s = 0; for (const [p, d] of c) { const w = 1 / (d * d); x += p.x * w; y += p.y * w; s += w; } x /= s; y /= s;
      for (let k = 0; k < 60; k++) { let gx = 0, gy = 0, sw = 0;
        for (const [p, d] of c) { const q = Math.hypot(x - p.x, y - p.y) || .01, w = 1 / (d * d), e = (q - d) * w; gx += e * (x - p.x) / q; gy += e * (y - p.y) / q; sw += w; }
        x -= gx / sw; y -= gy / sw; }
      return { x: Math.max(b.x, Math.min(b.x + b.w, x)), y: Math.max(b.y, Math.min(b.y + b.h, y)) };
    }

    function state(t, cloud = 90) {
      return [...tags.values()].map(g => {
        const reads = {}; for (const k in g.reads) if (t - g.reads[k].t < 4) reads[k] = Math.round(g.reads[k].rssi);
        const o = { id: g.t.id, name: g.t.name, kind: g.t.kind || 'person', age: g.heard === null ? null : Math.max(0, t - g.heard), reads };
        if (!g.est) return { ...o, x: null };
        const pts = []; for (let i = 0; i < P; i += Math.ceil(P / cloud)) pts.push([+g.X[i].toFixed(2), +g.Y[i].toFixed(2)]);
        return { ...o, x: +g.est.x.toFixed(2), y: +g.est.y.toFixed(2), r: +g.est.r.toFixed(2), p: +g.est.p.toFixed(2), room: house.rooms[g.room].name, cloud: pts };
      });
    }
    return { observe, step, state, trilaterate };
  }

  return { rng, check, bounds, walls, crossings, roomAt, navigator: navigator_, tracker, STEP, STALE };
});
