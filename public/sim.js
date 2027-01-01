// Simulated household. It deliberately does NOT share the engine's assumptions: its walls, posts and
// signal decay all differ from what the engine expects, so the demo's score is not a self-graded test.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('./engine.js'));
  else root.FootfallSim = make(root.Footfall);
})(typeof self !== 'undefined' ? self : this, function (F) {
  return function sim(house, seed = 7) {
    const R = F.rng(seed), nav = F.navigator(house), W = nav.W, loss = (house.wallLossDb ?? 5);
    const wl = W.map(() => loss * (.5 + R() * 1.1));
    const post = {}; for (const n of house.nodes) post[n.id] = { off: R.gauss() * 2, a: R() * 6, b: R() * 6, c: .6 + R() * .8, d: .6 + R() * .8 };
    const inside = r => [r.x + .5 + R() * Math.max(0, r.w - 1), r.y + .5 + R() * Math.max(0, r.h - 1)];
    const pick = () => inside(house.rooms[R() * house.rooms.length | 0]);
    const who = house.tags.map(t => { const [x, y] = pick(); const k = t.kind || 'person';
      return { id: t.id, k, x, y, path: [], wait: k === 'thing' ? 25 + R() * 30 : R() * 6, v: k === 'pet' ? 1.3 : .95, body: {} }; });
    function move(dt) {
      for (const m of who) {
        if (m.wait > 0) { m.wait -= dt; continue; }
        if (!m.path.length) m.path = nav.path(m.x, m.y, ...pick());
        let go = m.v * dt;
        while (go > 0 && m.path.length) { const [x, y] = m.path[0], d = Math.hypot(x - m.x, y - m.y);
          if (d <= go) { m.x = x; m.y = y; m.path.shift(); go -= d; } else { m.x += (x - m.x) * go / d; m.y += (y - m.y) * go / d; go = 0; } }
        if (!m.path.length) m.wait = m.k === 'thing' ? 40 + R() * 40 : m.k === 'pet' ? 2 + R() * 10 : 4 + R() * 14;
      }
    }
    function hear(t, silent = new Set()) {
      const out = [];
      for (const m of who) { const ref = house.tags.find(g => g.id === m.id).rssi1m ?? -59;
        for (const n of house.nodes) {
          const s = post[n.id]; if (silent.has(n.id)) continue;
          if (!(m.body[n.id]?.until > t)) m.body[n.id] = { until: t + 2 + R() * 6, db: R() < .25 ? -3 - R() * 6 : 0 };   // a body in the way
          let base = ref - 23.5 * Math.log10(Math.max(.4, Math.hypot(m.x - n.x, m.y - n.y))) + s.off + m.body[n.id].db
            + 2.5 * Math.sin(m.x * s.c * 2 + s.a) * Math.cos(m.y * s.d * 2 + s.b);                                         // multipath ripple
          W.forEach((w, i) => { if (F.crossings([w], n.x, n.y, m.x, m.y)) base -= wl[i]; });
          for (let k = 0; k < 2; k++) { if (R() < .15) continue;
            const v = base + R.gauss() * 3.5 - (R() < .06 ? 8 + R() * 8 : 0);
            if (v > -97) out.push({ node: n.id, tag: m.id, rssi: Math.round(v), t }); }
        } }
      return out;
    }
    return { move, hear, who };
  };
});
