# ESP32-CAM - Live Train Camera

Firmware for an AI-Thinker ESP32-CAM that streams live video over WiFi, meant to ride in the train so you can see when it is running.

It is Espressif's `CameraWebServer` example from arduino-esp32, configured for the AI-Thinker board, with the WiFi credentials taken from the train controller's `secrets.h`.

## Hardware

- AI-Thinker ESP32-CAM (ESP32-D0WD-V3, OV2640 camera, 4 MB flash, PSRAM)
- ESP32-CAM-MB USB base board (CH340) for flashing; it resets the board automatically, no button presses needed

## Setup

The firmware reads `WIFI_SSID` and `WIFI_PASSWORD` from `../esp32/src/secrets.h`, so create that file first (see the [ESP32 README](../esp32/README.md)). The credentials are compiled in; nothing is copied into this folder.

Build and upload (pass your own port; the CH340 shows up as e.g. COM8):

```bash
pio run --target upload --upload-port COM8
```

If `pio` is not on your PATH, use `python -m platformio` instead.

Upload runs at 460800 baud. The CH340 adapter corrupts data at 921600.

## Using the stream

After boot the serial monitor (115200 baud) prints the camera's address:

```
WiFi connected
Camera Ready! Use 'http://192.168.1.186' to connect
```

| URL | What |
|---|---|
| `http://<ip>/` | Web page with *Start Stream* and camera settings (resolution, brightness, flip, ...) |
| `http://<ip>:81/stream` | MJPEG stream on its own, e.g. for Home Assistant |
| `http://<ip>/capture` | A single JPEG photo |

The stream serves one viewer at a time. Give the camera a fixed IP in your router so the address does not change.

### Home Assistant

Add the stream with the **MJPEG IP Camera** integration:

- MJPEG URL: `http://<ip>:81/stream`
- Still image URL: `http://<ip>/capture`

Home Assistant then fetches the stream once and can show it to several viewers.

## Measured performance

Desk test over WiFi:

| Resolution | Frames per second |
|---|---|
| 320x240 | 46 |
| 640x480 | 21 |
| 800x600 | 24 |

800x600 is slightly faster than 640x480 because it is the sensor's native mode. In a moving train expect less, depending on WiFi reception.

At high frame rates the exposure gets very short, and 50 Hz mains lighting shows up as horizontal bands. 640x480 and above are not affected.

## Mounting in the train

- **Power:** the board draws about 200-300 mA while streaming and resets if the voltage dips. A LiPo/18650 cell with a 5 V boost converter is the simplest. Do not feed a bare Li-ion cell (3.7 V) into the 5V pin: the board's regulator needs about 4.5 V or more.
- **WiFi:** the on-board antenna is weak and metal bodies shield it. For better range, fit an external antenna on the IPEX connector (this needs a tiny resistor moved on the board).
- **Heat:** the board gets warm while streaming. Leave some air around it.

## Restoring the original firmware

The board originally ran Espressif's AT firmware (v1.1.2). A full 4 MB backup may exist locally in `esp32cam-backup/` (not in git). Restore it with:

```bash
esptool --port COM8 --baud 460800 write-flash 0 esp32cam-backup/at-firmware-4MB.bin
```

## License

The source files in `src/` come from Espressif's arduino-esp32 examples. `app_httpd.cpp` keeps its Apache License 2.0 header.
