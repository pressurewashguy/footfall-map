// Scores both methods against simulated ground truth. Seeds here are not the ones used for tuning.
// Run: node test/accuracy.js   (about 20 s, uses all cores)
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const F = require('../public/engine.js'), sim = require('../public/sim.js'), base = require('../house.json');
const med = a => a.sort((x, y) => x - y)[a.length / 2 | 0];
function run(house, { seeds = 6, secs = 240, n = 3.5, truth = house } = {}) {
  const A = { e: [], ok: 0 }, B = { e: [], ok: 0 }; let N = 0, M = 0;
  for (let s = 1; s <= seeds; s++) {
    const S = sim(truth, s * 31), T = F.tracker(house, { seed: s });
    for (let t = 0; t < secs; t += F.STEP) {
      for (let k = 0; k < 5; k++) S.move(F.STEP / 5);
      S.hear(t).forEach(T.observe); T.step(t);
      if (t < 10) continue;
      const st = T.state(t, 1);
      S.who.forEach((m, i) => { const r = F.roomAt(house, m.x, m.y), g = st[i], q = T.trilaterate(m.id, t, n);
        if (g.x === null) return; N++; A.e.push(Math.hypot(g.x - m.x, g.y - m.y)); A.ok += F.roomAt(house, g.x, g.y) === r;
        if (q) { M++; B.e.push(Math.hypot(q.x - m.x, q.y - m.y)); B.ok += F.roomAt(house, q.x, q.y) === r; } });
    }
  }
  return { room: A.ok / N, err: med(A.e), p90: A.e[A.e.length * .9 | 0], triRoom: B.ok / M, triErr: med(B.e), triP90: B.e[B.e.length * .9 | 0] };
}
const pick = (...ids) => ({ ...base, nodes: base.nodes.filter(n => ids.includes(n.id)) });
const cases = [
  ['7 posts, one per room', base],
  ['5 posts', pick('kitchen', 'bedroom', 'lounge', 'bathroom', 'spare')],
  ['4 posts, in the corner rooms', pick('kitchen', 'bedroom', 'lounge', 'spare')],
  ['3 posts', pick('kitchen', 'bedroom', 'bathroom')],
  ['4 posts, all in the kitchen', { ...base, nodes: [[.3, .3], [4.7, .3], [.3, 3.7], [4.7, 3.7]].map(([x, y], i) => ({ id: 'k' + i, x, y })) }],
  ['7 posts, engine told 10 dB walls', { ...base, wallLossDb: 10 }, { truth: base }],   // real walls are about 5 dB
];
if (!isMainThread) {
  parentPort.postMessage(run(cases[workerData][1], cases[workerData][2]));
} else {
  const show = r => `${(r.room * 100).toFixed(0)}% right room, ${r.err.toFixed(2)} m median, ${r.p90.toFixed(2)} m p90`.padEnd(46)
    + `| circles ${(r.triRoom * 100).toFixed(0)}%, ${r.triErr.toFixed(2)} m, ${r.triP90.toFixed(2)} m`;
  Promise.all(cases.map((c, i) => new Promise((ok, no) => new Worker(__filename, { workerData: i }).on('message', ok).on('error', no))))
    .then(rs => { rs.forEach((r, i) => console.log(cases[i][0].padEnd(37), show(r)));
      if (rs[0].room < .85 || rs[0].err > 1.1) { console.error('FAIL: accuracy regressed'); process.exit(1); } });
}
