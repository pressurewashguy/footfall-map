// Footfall server. No dependencies. Run: node server.js   (add --demo to feed it simulated readings)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const F = require('./public/engine.js');
const PORT = +process.env.PORT || 8080, DEMO = process.argv.includes('--demo');
// Your real plan goes in house.local.json, which git ignores. house.json is the public sample.
const local = path.join(__dirname, 'house.local.json');
const plan = process.env.HOUSE || (fs.existsSync(local) ? local : path.join(__dirname, 'house.json')), planName = path.basename(plan);
let house, bad; try { house = JSON.parse(fs.readFileSync(plan, 'utf8')); bad = F.check(house); } catch (e) { bad = e.message; }
if (bad) { console.error(`${planName}: ${bad}`); process.exit(1); }

// Where people are in your home is sensitive, so every request needs the key. Created on first run.
const keyFile = process.env.KEYFILE || path.join(__dirname, 'key.txt');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(18).toString('base64url'), { mode: 0o600 });
const KEY = fs.readFileSync(keyFile, 'utf8').trim();
if (KEY.length < 16) { console.error(`${keyFile} is too short. Delete it and a new key will be created.`); process.exit(1); }
const same = k => { const h = v => crypto.createHash('sha256').update(String(v)).digest(); return crypto.timingSafeEqual(h(k), h(KEY)); };
const cookie = q => (q.headers.cookie || '').split(/;\s*/).find(c => c.startsWith('footfall='))?.slice(9);
const allowed = q => same(q.headers['x-key'] || cookie(q) || '');

const T = F.tracker(house), now = () => performance.now() / 1000, clients = new Set(), posts = {};
function observe(node, tag, rssi, t) { return T.observe({ node, tag, rssi, t }); }
setInterval(() => {
  const t = now(); T.step(t);
  if (!clients.size) return;
  const msg = `data: ${JSON.stringify({ tags: T.state(t), posts: Object.fromEntries(house.nodes.map(n => [n.id, t - (posts[n.id] ?? -1e9) < 10])) })}\n\n`;
  for (const c of clients) c.write(msg);
}, F.STEP * 1000);

const files = { '/engine.js': 'engine.js', '/sim.js': 'sim.js', '/edit.js': 'edit.js' };
const json = (r, code, v) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  r.setHeader('cache-control', 'no-store'); r.setHeader('referrer-policy', 'no-referrer'); r.setHeader('x-content-type-options', 'nosniff');
  if (q.method === 'GET' && u.pathname === '/' && u.searchParams.has('key')) {      // trade the link's key for a cookie
    if (!same(u.searchParams.get('key'))) return json(r, 401, { error: 'wrong key' });
    r.writeHead(303, { location: '/', 'set-cookie': `footfall=${KEY}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` }); return r.end();
  }
  if (!allowed(q)) return json(r, 401, { error: 'Open the link with ?key= that the server printed when it started.' });
  if (q.method === 'GET' && u.pathname === '/') {
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const boot = `<script>window.LIVE_HOUSE=${JSON.stringify(house).replace(/</g, '\\u003c')}</script>`;
    return r.end(fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8').replace('<!--live-->', () => boot));
  }
  if (q.method === 'GET' && files[u.pathname]) { r.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); return r.end(fs.readFileSync(path.join(__dirname, 'public', files[u.pathname]))); }
  if (q.method === 'GET' && u.pathname === '/tags') return json(r, 200, house.tags.map(({ id, ibeacon, address }) => ({ id, ibeacon, address })));
  if (q.method === 'GET' && u.pathname === '/live') {
    r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write(': hi\n\n'); clients.add(r); q.on('close', () => clients.delete(r)); return;
  }
  if (q.method === 'POST' && u.pathname === '/observe') {
    let body = ''; q.setEncoding('utf8');
    q.on('data', d => { body += d; if (body.length > 65536) { json(r, 413, { error: 'too large' }); q.destroy(); } });
    q.on('end', () => {
      if (r.writableEnded) return;
      let m; try { m = JSON.parse(body); } catch { return json(r, 400, { error: 'not JSON' }); }
      if (!m || !house.nodes.some(n => n.id === m.node)) return json(r, 400, { error: 'unknown node: add it to ' + planName });
      if (!Array.isArray(m.seen)) return json(r, 400, { error: '"seen" must be a list' });
      const t = now(); posts[m.node] = t;                    // server clock, so nodes need no time sync
      return json(r, 200, { accepted: m.seen.filter(s => s && observe(m.node, s.tag, s.rssi, t)).length });
    });
    return;
  }
  json(r, 404, { error: 'not found' });
}).listen(PORT, () => {
  const ip = Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address || 'localhost';
  console.log(`Plan:  ${planName}${planName === 'house.json' ? ' (the sample; put your own in house.local.json)' : ''}\nMap:   http://${ip}:${PORT}/?key=${KEY}\nNodes: python3 nodes/ble_node.py --server http://${ip}:${PORT} --key ${KEY} --node <id>`);
});

if (DEMO) { const S = require('./public/sim.js')(house);
  setInterval(() => { for (let k = 0; k < 5; k++) S.move(F.STEP / 5); const t = now();
    house.nodes.forEach(n => posts[n.id] = t); S.hear(t).forEach(o => observe(o.node, o.tag, o.rssi, t)); }, F.STEP * 1000); }
