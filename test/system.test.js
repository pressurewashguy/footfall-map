// Run: node --test test/system.test.js
const { test, after } = require('node:test'), assert = require('assert'), { spawn, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), root = path.join(__dirname, '..');
const F = require('../public/engine.js'), house = require('../house.json');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'footfall-')), PORT = 18000 + process.pid % 2000, B = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT, KEYFILE: path.join(dir, 'key.txt'), HOUSE: path.join(root, 'house.json') };
const srv = spawn(process.execPath, ['server.js'], { cwd: root, env }); let key;
const up = new Promise((ok, no) => { srv.stdout.once('data', () => { key = fs.readFileSync(env.KEYFILE, 'utf8'); ok(); }); srv.stderr.once('data', d => no(new Error(d))); });
after(() => { srv.kill(); fs.rmSync(dir, { recursive: true }); });
const post = (b, k = key) => fetch(B + '/observe', { method: 'POST', headers: { 'x-key': k }, body: typeof b === 'string' ? b : JSON.stringify(b) });

test('doors are cut out of walls', () => {
  const W = F.walls(house);
  assert.equal(F.crossings(W, 3.5, 3.5, 3.5, 4.5), 0);      // through the kitchen door
  assert.equal(F.crossings(W, 1, 3.5, 1, 4.5), 1);          // through the wall beside it
});
test('a walking route never crosses a wall', () => {
  const n = F.navigator(house), p = [[1, 1], ...n.path(1, 1, 12, 8)];
  for (let i = 1; i < p.length; i++) assert.equal(F.crossings(n.W, ...p[i - 1], ...p[i]), 0);
});
const E = require('../public/edit.js');
const sound = h => { assert.equal(F.check(h), ''); const n = F.navigator(h), c = r => [r.x + r.w / 2, r.y + r.h / 2], [a, ...rest] = h.rooms;
  for (const r of rest) { const p = [c(a), ...n.path(...c(a), ...c(r))]; for (let i = 1; i < p.length; i++) assert.equal(F.crossings(n.W, ...p[i - 1], ...p[i]), 0, `no way from ${a.name} to ${r.name}`); }
  for (const r of h.rooms) assert.ok(h.nodes.some(p => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h), r.name + ' has no post'); };
test('every starting shape is walkable with a post in each room', () => { for (const s in E.SHAPES) sound(E.shape(s, house.tags)); });
test('random edits always leave a sound house', () => {
  for (let seed = 1; seed <= 25; seed++) { const R = F.rng(seed), h = E.shape(Object.keys(E.SHAPES)[seed % 3], house.tags);
    for (let k = 0; k < 15; k++) { const i = R() * h.rooms.length | 0, r = h.rooms[i], u = R();
      if (u < .4) { const area = h.rooms.reduce((a, r) => a + r.w * r.h, 0), W = F.walls({ ...h, doors: [] }), w = W[R() * W.length | 0]; E.moveWall(h, E.wallAt(h, (w[0] + w[2]) / 2, (w[1] + w[3]) / 2), (w[0] === w[2] ? w[0] : w[1]) + R() * 4 - 2); assert.ok(area > 0); }
      else if (u < .6) E.resize(h, i, R() < .5 ? 'w' : 'h', 1.2 + R() * 5); else if (h.rooms.length < 12 && Math.min(r.w, r.h) > 2.4) E.split(h, i, R() < .5 ? 'w' : 'h');
      E.tidy(h);
      for (const a of h.rooms) for (const b of h.rooms) if (a !== b) assert.ok(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) < .02 || Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) < .02, 'rooms overlap'); }
    if (h.rooms.every(r => Math.min(r.w, r.h) >= 1.1)) sound(h); } });
test('tapping a wall adds and removes a door, but not on an outside wall', () => { const h = E.shape('Two-bedroom unit', house.tags), n = h.doors.length;
  assert.equal(E.toggleDoor(h, 5.5, 2), h.doors.length !== n); const m = h.doors.length; assert.equal(E.toggleDoor(h, 5.5, 2), true); assert.notEqual(h.doors.length, m); assert.equal(E.toggleDoor(h, 2, 0), false); });
test('unregistered devices are refused by the tracker', () => assert.equal(F.tracker(house).observe({ node: 'kitchen', tag: 'stranger', rssi: -50, t: 1 }), false));
test('a silent tag keeps its last place and its age grows', () => {
  const T = F.tracker(house); for (let t = 0; t < 10; t += .5) { T.observe({ node: 'kitchen', tag: 'keys', rssi: -50, t }); T.observe({ node: 'spare', tag: 'keys', rssi: -93, t }); T.step(t); }
  const at = T.state(10).find(g => g.id === 'keys'); for (let t = 30; t < 90; t += .5) T.step(t);
  const later = T.state(90).find(g => g.id === 'keys'); assert.equal(later.room, 'Kitchen'); assert.equal(later.x, at.x); assert.ok(later.age > 79);
});
test('every route needs the key', async () => { await up;
  for (const p of ['/', '/live', '/tags', '/engine.js', '/?key=nope']) assert.equal((await fetch(B + p)).status, 401, p);
  assert.equal((await post({ node: 'kitchen', seen: [] }, 'nope')).status, 401);
});
test('bad input is rejected without crashing', async () => { await up;
  assert.equal((await post('{')).status, 400); assert.equal((await post('null')).status, 400);
  assert.equal((await post({ node: 'attic', seen: [] })).status, 400); assert.equal((await post({ node: 'kitchen', seen: 5 })).status, 400);
  assert.deepEqual(await (await post({ node: 'kitchen', seen: [null, { tag: 'stranger', rssi: -40 }, { tag: 'ada', rssi: 'x' }, { tag: 'ada', rssi: 5 }] })).json(), { accepted: 0 });
});
test('the link sets a cookie that opens the map', async () => { await up;
  const r = await fetch(`${B}/?key=${key}`, { redirect: 'manual' }), c = r.headers.get('set-cookie');
  assert.equal(r.status, 303); assert.match(c, /HttpOnly; SameSite=Strict/);
  assert.match(await (await fetch(B + '/', { headers: { cookie: c.split(';')[0] } })).text(), /LIVE_HOUSE=/);
});
test('readings posted over HTTP come out of the live stream as the right room', async () => { await up;
  const send = () => Promise.all([['kitchen', -96], ['bedroom', -63], ['spare', -91], ['hall', -88], ['study', -83]].map(([node, rssi]) => post({ node, seen: [{ tag: 'ada', rssi }] })));
  const ac = new AbortController(), r = await fetch(B + '/live', { headers: { 'x-key': key }, signal: ac.signal }); let last, buf = '';
  const iv = setInterval(send, 400); setTimeout(() => ac.abort(), 5000);
  try { for await (const d of r.body) { buf += Buffer.from(d); const m = buf.split('\n\n'); buf = m.pop(); for (const x of m) if (x.startsWith('data:')) last = JSON.parse(x.slice(5)); } } catch (e) { if (e.name !== 'AbortError') throw e; }
  clearInterval(iv); assert.equal(last.tags.find(t => t.id === 'ada').room, 'Bedroom'); assert.equal(last.posts.bedroom, true); assert.equal(last.posts.lounge, false);
});
test('a private plan is used when present and git never sees it', async () => {
  const d = path.join(dir, 'copy'), e = { ...process.env, PORT: PORT + 1, KEYFILE: env.KEYFILE }; delete e.HOUSE;
  fs.mkdirSync(d); for (const f of ['server.js', 'house.json', 'public', '.gitignore']) fs.cpSync(path.join(root, f), path.join(d, f), { recursive: true });
  const first = () => new Promise(ok => { const s = spawn(process.execPath, ['server.js'], { cwd: d, env: e }); const f = x => { s.once('exit', () => ok(String(x))); s.kill(); }; s.stdout.once('data', f); s.stderr.once('data', f); });
  assert.match(await first(), /Plan:  house\.json/);
  fs.writeFileSync(path.join(d, 'house.local.json'), JSON.stringify(house)); assert.match(await first(), /Plan:  house\.local\.json/);
  execFileSync('git', ['init', '-q'], { cwd: d }); assert.doesNotMatch(execFileSync('git', ['status', '--short', '-uall'], { cwd: d }).toString(), /local/);
  fs.writeFileSync(path.join(d, 'house.local.json'), '{'); assert.match(await first(), /^house\.local\.json: /);    // a broken plan never falls back silently
});
test('the node script matches only registered tags', () => {
  const py = `
import sys; sys.path.insert(0, ${JSON.stringify(path.join(root, 'nodes'))})
from ble_node import Matcher
import uuid
u='f7826da6-4fa2-4e98-8024-bc5b71e0893e'
f=lambda mi: {0x4C: bytes([2,0x15])+uuid.UUID(u).bytes+(1).to_bytes(2,'big')+mi.to_bytes(2,'big')+b'\\xc5'}
m=Matcher([{'id':'ada','ibeacon':u.upper()+'/1/1'},{'id':'keys','address':'C0:FF:EE:00:00:01'}])
print([m('x',f(1)), m('x',f(9)), m('c0:ff:ee:00:00:01',{}), m('aa:bb',{0x4C:b'\\x10\\x05'}), m('aa:bb',{})])`;
  assert.equal(execFileSync('python3', ['-c', py]).toString().trim(), "['ada', None, 'keys', None, None]");
});
