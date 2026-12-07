# INMO Air 2: facts used by the Basirah INMO build

Source: INMO AIR2 SDK documentation (gitee.com/inmolens/docs), INMO user manual.

## Device
- UNISOC quad-core 1.8 GHz, 2 GB RAM, IMOS 2.0 (Android 9, API 28). INMO SDK targets ARMv7.
- Black pixels are transparent on the glasses display.
- Developer mode (ADB): Settings > About > My Glasses, long-press the right touchpad twice for 1.5 s, password 20210108.

## Right temple touchpad (key codes sent to the app)
| Gesture | Keycode |
|---|---|
| Click (1 or 2 fingers) | 66 (ENTER) |
| Double tap | 4 (BACK) |
| Swipe forward / back | 22 / 21 |
| Swipe up / down | 19 / 20 |
| Long press 1 finger | 289 |
| Long press 2 fingers | 290 |

## INMO Ring 2 (IMR02)
Three modes. Hold the ring's Back key to switch between them.
- **Remote control (default):** OK 66, Up 19, Down 20, Left 21, Right 22, Back 4, double Back 3 (HOME, back to the glasses home screen).
- **Mouse:** standard HID mouse; OK = left mouse button. No key codes are sent.
- **Ray:** orientation quaternion (Unity).
- Pairing: hold OK for 6 s until the blue light flashes.

## How Basirah maps them
- 66 → OK (listen / select), 4 → Back (settings), 19–22 → arrows, 289 → change mode, 290 → incident report.
- Ring in mouse mode: left click → OK, right click → Back, wheel → up/down. Six quick clicks → incident report.
- Volume keys are left to the system.
