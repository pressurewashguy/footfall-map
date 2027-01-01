#!/usr/bin/env python3
"""Listening post: reports how strongly this machine hears YOUR registered tags.

    pip install bleak
    python3 ble_node.py --server http://192.168.1.10:8080 --key KEY --node kitchen

Only tags listed in the server's floor plan are matched. Every other Bluetooth device is dropped here,
in memory, and never logged or sent.
"""
import argparse, asyncio, json, statistics, sys, urllib.error, urllib.request, uuid


def ibeacon_id(manufacturer_data):
    """'uuid/major/minor' from an Apple iBeacon frame, else None."""
    d = manufacturer_data.get(0x004C, b"")
    if len(d) < 23 or d[0] != 0x02 or d[1] != 0x15:
        return None
    return f"{uuid.UUID(bytes=bytes(d[2:18]))}/{int.from_bytes(d[18:20], 'big')}/{int.from_bytes(d[20:22], 'big')}"


class Matcher:
    def __init__(self, tags):
        self.by = {}
        for t in tags:
            for k in ("ibeacon", "address"):
                if t.get(k):
                    self.by[t[k].lower()] = t["id"]

    def __call__(self, address, manufacturer_data):
        return self.by.get((ibeacon_id(manufacturer_data) or "").lower()) or self.by.get(address.lower())


def call(server, key, path, body=None):
    req = urllib.request.Request(server.rstrip("/") + path, headers={"x-key": key, "content-type": "application/json"},
                                 data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req, timeout=4) as r:
        return json.load(r)


async def main():
    p = argparse.ArgumentParser()
    for a in ("server", "key", "node"):
        p.add_argument("--" + a, required=True)
    p.add_argument("--every", type=float, default=0.5, help="seconds between reports")
    a = p.parse_args()
    from bleak import BleakScanner

    try:
        match = Matcher(await asyncio.to_thread(call, a.server, a.key, "/tags"))
    except urllib.error.HTTPError as e:
        sys.exit(f"Server refused: {e.code} {e.read().decode(errors='replace')}")
    heard = {}

    def on_advert(device, adv):
        tag = match(device.address, adv.manufacturer_data)
        if tag and -128 < adv.rssi < 0:
            heard.setdefault(tag, []).append(adv.rssi)

    async with BleakScanner(on_advert):
        print(f"{a.node}: listening for {len(match.by)} tags", flush=True)
        while True:
            await asyncio.sleep(a.every)
            batch = [{"tag": t, "rssi": statistics.median(v)} for t, v in heard.items()]
            heard.clear()
            try:
                await asyncio.to_thread(call, a.server, a.key, "/observe", {"node": a.node, "seen": batch})
            except urllib.error.HTTPError as e:
                sys.exit(f"Server refused: {e.code} {e.read().decode(errors='replace')}")
            except OSError as e:
                print(f"server unreachable, will retry: {e}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
