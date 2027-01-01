// House editing: pure functions that change a plan in place. Rooms stay gap-free because walls move, not rooms.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('./engine.js'));
  else root.FootfallEdit = make(root.Footfall);
})(typeof self !== 'undefined' ? self : this, function (F) {
  const MIN = .75, DOOR = .9, near = (a, b) => Math.abs(a - b) < .01, q = v => Math.round(v * 20) / 20;

  // Starting shapes: rows of rooms, each [depth, [name, width], ...]
  const SHAPES = {
    'Three-bedroom house': [[3.75, ['Garage', 4], ['Lounge', 4.5], ['Main bedroom', 4], ['Ensuite', 1.5]], [1.25, ['Hall', 14]],
      [4, ['Kitchen', 6], ['Bathroom', 2.25], ['Bedroom 2', 3], ['Bedroom 3', 2.75]]],
    'Two-bedroom unit': [[4.5, ['Living', 5.5], ['Kitchen', 3.5]], [1.25, ['Hall', 9]], [3.25, ['Bedroom', 3.5], ['Bathroom', 2.25], ['Bedroom 2', 3.25]]],
    'One big room to split up': [[9, ['Room 1', 12]]],
  };
  function shape(name, tags) {
    const h = { name: 'My house', rooms: [], doors: [], wallLossDb: 5, nodes: [], tags: JSON.parse(JSON.stringify(tags)) }; let y = 0;
    for (const [d, ...row] of SHAPES[name]) { let x = 0; for (const [n, w] of row) { h.rooms.push({ name: n, x, y, w, h: d }); x += w; } y += d; }
    return tidy(h);
  }

  // Whole wall under a point, ignoring doors: { hor, at, a, b } or null
  function wallAt(h, x, y, tol = .3) {
    let best = null, bd = tol;
    for (const [x1, y1, x2, y2] of F.walls({ ...h, doors: [] })) { const hor = y1 === y2, d = hor ? Math.hypot(y - y1, x - Math.max(x1, Math.min(x2, x))) : Math.hypot(x - x1, y - Math.max(y1, Math.min(y2, y)));
      if (d < bd) { bd = d; best = hor ? { hor, at: y1, a: x1, b: x2 } : { hor, at: x1, a: y1, b: y2 }; } }
    return best;
  }
  // Moves a wall, resizing every room that touches it. Posts keep their relative spot. Returns where it ended up.
  function moveWall(h, w, to) {
    const [p, s, o, l] = w.hor ? ['y', 'h', 'x', 'w'] : ['x', 'w', 'y', 'h'];
    const on = r => r[o] < w.b - .01 && r[o] + r[l] > w.a + .01;
    const before = h.rooms.filter(r => near(r[p] + r[s], w.at) && on(r)), after = h.rooms.filter(r => near(r[p], w.at) && on(r));
    to = q(Math.min(...after.map(r => r[p] + r[s] - MIN), Math.max(...before.map(r => r[p] + MIN), to)));
    const held = h.nodes.map(n => { const r = h.rooms[F.roomAt(h, n.x, n.y)]; return r && [r, (n.x - r.x) / r.w, (n.y - r.y) / r.h]; });
    for (const d of h.doors) if (Math.abs(d[p] - w.at) < .05 && d[o] >= w.a && d[o] <= w.b) d[p] = to;
    for (const r of before) r[s] = q(to - r[p]);
    for (const r of after) { r[s] = q(r[p] + r[s] - to); r[p] = to; }
    h.nodes.forEach((n, i) => { const k = held[i]; if (k) { n.x = +(k[0].x + k[1] * k[0].w).toFixed(2); n.y = +(k[0].y + k[2] * k[0].h).toFixed(2); } });
    return to;
  }
  // Sets a room's width or depth by moving its right or bottom wall
  function resize(h, i, side, v) { const r = h.rooms[i], hor = side === 'h', at = hor ? r.y + r.h : r.x + r.w;
    const w = wallAt(h, hor ? r.x + r.w / 2 : at, hor ? at : r.y + r.h / 2, .05); moveWall(h, w, (hor ? r.y : r.x) + Math.max(MIN, v)); }
  function split(h, i, side) {
    const r = h.rooms[i]; if (r[side] < 2 * MIN) return false; const a = q(r[side] / 2), p = side === 'w' ? 'x' : 'y';
    let n = h.rooms.length + 1; while (h.rooms.some(o => o.name === 'Room ' + n)) n++;
    h.rooms.splice(i + 1, 0, { ...r, name: 'Room ' + n, [p]: q(r[p] + a), [side]: q(r[side] - a) }); r[side] = a; return true;
  }
  // Stretches of wall shared by two rooms
  function shared(h) {
    const out = [];
    h.rooms.forEach((r, i) => h.rooms.forEach((s, j) => { if (i === j) return;
      for (const [hor, p, l, o, m] of [[true, 'y', 'h', 'x', 'w'], [false, 'x', 'w', 'y', 'h']]) if (near(r[p] + r[l], s[p])) {
        const a = Math.max(r[o], s[o]), b = Math.min(r[o] + r[m], s[o] + s[m]); if (b - a > .5) out.push({ hor, at: s[p], a, b, i, j }); } }));
    return out;
  }
  const on = (d, s, slack = 0) => near(s.hor ? d.y : d.x, s.at) && (s.hor ? d.x : d.y) > s.a - slack && (s.hor ? d.x : d.y) < s.b + slack;
  function put(h, s, c) { const w = Math.min(DOOR, q(s.b - s.a - .1)); c = Math.round(Math.max(s.a + w / 2, Math.min(s.b - w / 2, c)) * 100) / 100; h.doors.push(s.hor ? { x: c, y: s.at, w } : { x: s.at, y: c, w }); }
  // Adds or removes a door. Returns false on an outside wall.
  function toggleDoor(h, x, y, tol = .3) {
    const w = wallAt(h, x, y, tol); if (!w) return false; const p = w.hor ? { x, y: w.at } : { x: w.at, y };
    const k = h.doors.findIndex(d => near(w.hor ? d.y : d.x, w.at) && Math.hypot(d.x - p.x, d.y - p.y) < d.w / 2 + .2);
    if (k >= 0) { h.doors.splice(k, 1); return true; }
    const s = shared(h).find(s => s.hor === w.hor && on(p, s)); if (!s) return false; put(h, s, w.hor ? x : y); return true;
  }
  // After a structural change: repair doors, make every room reachable, give every room a post, start at 0,0.
  function tidy(h) {
    const S = shared(h), old = h.doors; h.doors = [];
    for (const d of old) { const s = S.find(s => on(d, s)) || S.find(s => on(d, s, .6)); if (!s) continue; const c = s.hor ? d.x : d.y, w = Math.min(d.w, s.b - s.a);
      const e = { ...d, w: +w.toFixed(2) }; e[s.hor ? 'x' : 'y'] = +Math.max(s.a + w / 2, Math.min(s.b - w / 2, c)).toFixed(2); h.doors.push(e); }
    if (h.rooms.length) for (;;) {
      const seen = new Set([0]); let grew = true; while (grew) { grew = false; for (const s of S) if (seen.has(s.i) !== seen.has(s.j) && h.doors.some(d => on(d, s))) { seen.add(s.i).add(s.j); grew = true; } }
      const hall = s => /hall|corridor|entry/i.test(h.rooms[s.i].name + h.rooms[s.j].name) ? 100 : 0;
      const s = S.filter(s => seen.has(s.i) !== seen.has(s.j)).sort((a, b) => b.b - b.a + hall(b) - (a.b - a.a + hall(a)))[0]; if (!s) break; put(h, s, (s.a + s.b) / 2);
    }
    h.nodes = h.nodes.filter(n => F.roomAt(h, n.x, n.y) >= 0);
    for (const r of h.rooms) { if (h.nodes.some(n => n.x >= r.x && n.x <= r.x + r.w && n.y >= r.y && n.y <= r.y + r.h)) continue;
      const g = Math.min(.4, r.w / 4, r.h / 4), far = ([x, y]) => Math.min(99, ...h.nodes.map(n => Math.hypot(n.x - x, n.y - y)));
      const [x, y] = [[r.x + g, r.y + g], [r.x + r.w - g, r.y + g], [r.x + g, r.y + r.h - g], [r.x + r.w - g, r.y + r.h - g]].sort((a, b) => far(b) - far(a))[0];
      const base = r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'post'; let id = base, k = 2; while (h.nodes.some(n => n.id === id)) id = base + '-' + k++;
      h.nodes.push({ id, x: +x.toFixed(2), y: +y.toFixed(2) }); }
    const b = F.bounds(h); if (b.x || b.y) for (const o of [...h.rooms, ...h.doors, ...h.nodes]) { o.x = +(o.x - b.x).toFixed(2); o.y = +(o.y - b.y).toFixed(2); }
    return h;
  }
  function remove(h, i) { if (h.rooms.length < 2) return false; const r = h.rooms[i]; h.nodes = h.nodes.filter(n => F.roomAt(h, n.x, n.y) !== i); h.rooms.splice(i, 1); return true; }
  return { SHAPES, shape, wallAt, moveWall, resize, split, toggleDoor, tidy, remove };
});
