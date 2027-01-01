# Footfall map

A live parchment floor plan of your own tagged people, pets and things. Bluetooth tags are heard by
one listening post per room, a particle filter works out where each tag is, and the page draws footprints.

## Try it with no hardware

```bash
node server.js --demo
```

Open the `Map:` link it prints. Node 18 or newer, nothing to install.

## Make it real

1. **Tags.** Buy BLE beacons that send iBeacon with a fixed ID, and set them to advertise at least
   twice a second. Phones and AirTags won't work because they change their address.
2. **Posts.** One small Linux machine with Bluetooth per room, such as a Raspberry Pi Zero 2 W.
3. **Plan.** Copy `house.json` to `house.local.json` and edit that: rooms, doors, posts and tags, in
   metres from the top left corner. The server uses it whenever it exists, and git ignores it.
   The demo page's "Draw my house" button lets you drag walls, tap in doors and copy the result. An `ibeacon` value is `uuid/major/minor`.
4. **Run** `node server.js` on one machine, then the `Nodes:` command it prints on each post,
   after `pip install bleak`.
5. **Calibrate.** Turn on "Show the guesswork" to see live dBm.
   - `rssi1m` per tag: the reading one metre from a post with a clear view.
   - `offsetDb` per post: how much louder (+) or quieter (-) it hears than the others.
   - `wallLossDb`: how much one wall costs. Try 3-5 for plasterboard, 8-12 for brick.

## How accurate

Simulated only, from `node test/accuracy.js`. The simulator's walls, posts and signal decay differ
from what the engine assumes, but a real house will still be messier.

| Setup | Right room | Median error | Plain circles: right room |
|---|---|---|---|
| 7 posts, one per room | 92% | 0.7 m | 86% |
| 5 posts | 84% | 0.9 m | 76% |
| 4 posts, in corner rooms | 75% | 1.2 m | 67% |
| 3 posts | 64% | 1.4 m | 55% |
| 4 posts, all in one room | 53% | 1.8 m | 26% |
| 7 posts, `wallLossDb` set to twice the truth | 79% | 1.3 m | 86% |

The last row matters: with a badly wrong wall setting, the simple method wins. Calibrate it.

## Privacy

- Keep your real plan in `house.local.json`. `house.json` is the sample and is committed to git.
- Posts drop every device that isn't in your plan, in memory, before sending anything.
- The server keeps current positions only. No history is written to disk.
- Every request needs the key in `key.txt`. Delete the file and restart to change it.
- Traffic is plain HTTP, so keep it on your home network and don't forward the port.
- Tag people only if they've agreed to it.

## Files

- `public/engine.js` walls, routes, particle filter. The same file runs in the server and the page
- `public/sim.js` simulated household
- `public/edit.js` house editing: moving walls, splitting rooms, placing doors and posts
- `public/index.html` the map
- `server.js` takes readings, streams positions
- `nodes/ble_node.py` the listening post
- `test/` run `node --test test/system.test.js` and `node test/accuracy.js`
