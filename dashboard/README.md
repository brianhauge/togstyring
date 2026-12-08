# Train Dashboard

A web dashboard that shows when the start button is pressed, which is when the train runs.

## Charts

- **Trips over time:** trip starts as bars per minute, hour, day, week or month, chosen automatically from the zoom level.
  - Drag across the chart to zoom into that period, or click a bar to zoom into it.
  - **Zoom out** doubles the period. The presets show the last 24 h, 7 days, 30 days, or all data.
- **Time of day:** every press in the selected period, grouped by time of day in 1 h, 30 min or 15 min slots. The busiest slot is labelled, and **Show as table** lists the numbers.
- **Weekday × hour:** a heatmap of the selected period showing which hours on which weekdays the train runs.
- **Summary tiles:** presses and trips in the period, busiest hour, average per day, and the last press.
- **Trips:** running total of round trips. A press only counts as a new trip if the previous trip has had time to finish (the round-trip time from **Settings**, with 4 s tolerance); presses while the train is still out are shown but not counted.

All charts follow the period selected in the timeline. The page refreshes itself every 5 seconds while it is open (paused while the browser tab is hidden), so new presses show up without reloading; the charts only redraw when there is a new press, or once a minute to keep the time window current.

## Tabs

The page has three tabs; the address bar remembers the open one (`#overview`, `#live`, `#settings`).

- **Overview:** the charts above.
- **Live:** the track drawn to scale (a 510 cm × 240 cm rectangle with 50 cm corner radius, about 14.1 m of track) with the LGB starter-set train on it (steam tank loco, red coach, blue coach; 85 cm, drawn to the same scale) running anticlockwise and puffing smoke (`TRAIN_DIRECTION` in `app.js`). When a press starts a trip, the train leaves the Remise (the engine shed, drawn as a roof over the bottom straight) and goes once round in the round-trip time, with a countdown and progress bar. The position is worked out from the press time, not measured, and the page polls every 2 seconds on this tab, so the train can appear a second or two after the press, already part-way round. The track size and corner radius are `TRACK` at the top of `app.js`; the average speed shown is the track length divided by the round-trip time.
- **Settings:** the round-trip time in seconds (default 44). It is stored by the API (`GET`/`PUT /api/settings`), so a change applies to everyone viewing the dashboard. The tab is only shown, and `PUT /api/settings` only allowed, for clients on the local network (192.168.1.0/24 except the router, plus the Pi itself); nginx decides this in `nginx.conf` and tells the page through `GET /api/access`. Visitors coming in through the router's port forward get a read-only dashboard and a 403 if they try to save. In production the dashboard is served over HTTPS at https://birkehaven.dyndns.dk:8082 by the shared `edge-proxy` (Let's Encrypt cert); it forwards the client address in `X-Real-IP`, which `nginx.conf` trusts only from the Docker bridge. Pi-hole resolves that name to 192.168.1.36 on the LAN, so devices at home connect directly and count as local. Without that DNS record they would be hairpin-NATed through the router and treated as remote.

## How it works

The page is plain HTML, CSS and JavaScript with no build step and no external dependencies. It's served by nginx, which proxies `/api/` to the REST API (`http://api:8080`). The page reads `GET /api/train/detection`, which returns every recorded press, and does all grouping in the browser.

Timestamps from the API are local Danish time without an offset (that's how the ESP32 sends them), so the browser reads them as local time.

```
ESP32 --MQTT--> mqtt-bridge --POST--> api --> PostgreSQL
                                       ^
                       dashboard --GET /api/train/detection, GET/PUT /api/settings
```

## Run

With the rest of the stack, from the repository root:

```bash
docker compose up -d --build dashboard
```

Open http://localhost:8082.

## Develop without the backend

`dev/mock_api.py` serves `public/` and answers the API call with generated presses. They cluster in the morning and late afternoon, with more at weekends.

```bash
python3 dashboard/dev/mock_api.py --port 8090 --days 60
```

Open http://localhost:8090. Edit the files in `public/` and reload the page.
