#!/usr/bin/env python3
"""Serve the dashboard locally with generated button presses.

    python3 dashboard/dev/mock_api.py [--port 8090] [--days 60]

Serves dashboard/public/ and answers GET /api/train/detection with fake
presses in the same JSON shape as the real API (local timestamps, newest
first), plus GET/PUT /api/settings (kept in memory) and
GET /api/access (always local, so the Settings tab shows). The newest press is
20 seconds before start-up, so the Live tab shows the train running. The train mostly runs in the morning and late afternoon, more at
weekends, so the time-of-day charts have something to show.
"""
import argparse
import json
import random
from datetime import datetime, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PUBLIC = Path(__file__).resolve().parent.parent / "public"


def generate(days, seed=7):
    rnd = random.Random(seed)
    now = datetime.now().replace(microsecond=0)
    presses = []
    for d in range(days, -1, -1):
        day = (now - timedelta(days=d)).replace(hour=0, minute=0, second=0)
        weekend = day.weekday() >= 5
        # (centre hour, spread in hours, expected presses)
        sessions = [(7.5, 0.6, 2), (16.5, 1.0, 4), (19.5, 0.8, 2)]
        if weekend:
            sessions = [(10.0, 1.5, 6), (14.5, 1.5, 5), (19.0, 1.0, 3)]
        for centre, spread, n in sessions:
            for _ in range(max(0, round(rnd.gauss(n, n / 2)))):
                t = day + timedelta(hours=min(23.99, max(0, rnd.gauss(centre, spread))))
                if t <= now:
                    presses.append(t)
    presses.append(now - timedelta(seconds=20))
    presses.sort()
    rows = [{"state": "button_pressed", "rounds": i + 1, "relay": "activated",
             "timestamp": t.isoformat()} for i, t in enumerate(presses)]
    return list(reversed(rows))


SETTINGS = {"roundTripSeconds": 44}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, data, **kwargs):
        self.data = data
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def send_json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/train/detection":
            self.send_json(self.data)
        elif path == "/api/access":
            self.send_json({"local": True})   # nginx answers this in production
        elif path == "/api/settings":
            self.send_json(SETTINGS)
        else:
            super().do_GET()

    def do_PUT(self):
        if self.path.split("?")[0] != "/api/settings":
            return self.send_json({"error": "not found"}, 404)
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        value = body.get("roundTripSeconds")
        if not isinstance(value, int) or not 5 <= value <= 3600:
            return self.send_json({"error": "roundTripSeconds must be a whole number of seconds between 5 and 3600"}, 400)
        SETTINGS["roundTripSeconds"] = value
        self.send_json(SETTINGS)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8090)
    ap.add_argument("--days", type=int, default=60)
    args = ap.parse_args()
    data = generate(args.days)
    print(f"{len(data)} mock presses over {args.days} days -> http://localhost:{args.port}/")
    ThreadingHTTPServer(("", args.port), partial(Handler, data=data)).serve_forever()
