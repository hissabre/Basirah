# INMO Air 2: facts used by the Basirah INMO build

Source: INMO AIR2 SDK documentation (gitee.com/inmolens/docs), INMO user manual.

## Device
- UNISOC quad-core 1.8 GHz, 2 GB RAM, 32 GB, IMOS 2.0 (Android 9, API 28), system WebView 66. INMO SDK targets ARMv7,
  so the glasses APK ships ONNX Runtime for both armeabi-v7a and arm64-v8a.
- Display: dual Micro-OLED, **640 × 400 per eye**, FOV 26°, 60 Hz (640 × 480 is the INMO Go 2, not the Air 2).
  The INMO_Air2 emulator profile uses 640 × 400 at 160 dpi.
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

## Which APK
| File | For | Contains |
|---|---|---|
| `basirah-inmo.apk` | real INMO Air 2 glasses | ARM only (armeabi-v7a + arm64-v8a) |
| `basirah-inmo-emu.apk` | INMO_Air2 emulator on a PC | adds x86 / x86_64; same app and package |

## WebView 66 constraints (checked on the emulator)
- ONNX Runtime Web does not load (modern JS syntax): the native Quran engine (ONNX Runtime Android) is the only
  engine on this device and is never disabled there.
- An AudioWorklet node with no output is never processed: capture wires it to a silent gain, and falls back to
  ScriptProcessorNode if no audio block arrives within 1.5 s.
