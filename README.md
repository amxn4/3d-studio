# 3D Sound Studio × CozyClay

Complete source import of the merged 3D Sound Studio / CozyClay workspace (20.12.2026).

## Live

- App: https://3d-sound-studio.pages.dev/
- World Studio (CozyClay): https://3d-sound-studio.pages.dev/clay/app/
- Phone camera HUD: https://3d-sound-studio.pages.dev/clay/app/?camera=1
- APK: https://3d-sound-studio.pages.dev/download/phone-camera.apk

## Structure

- `3d-sound-studio-app/` – host application (Vite/React/TS, Cloudflare Pages Functions under `functions/`). Sound Studio tab + World Studio tab; World Studio embeds the CozyClay build at `/clay/app/`. The generated `public/clay/` build output is intentionally not in git; rebuild it from `cozyclay-fork/`.
- `cozyclay-fork/` – CozyClay fork (AGPL-3.0-or-later), dark theme, embedded shell, look/audio integration, phone HUD, gamepad pill, etc. Full source except `node_modules`, `dist`, `dist-clay`.
- `phone-cam-apk/` – Android WebView shell: QR-only deep link + manual pair fallback, camera permission for in-app QR scanning, rotation sensor + linear acceleration bridge, fullscreen landscape. The built APK is included as `phone-cam-apk/phone-camera.apk`.
- `HANDOVER.md` – detailed handover, file map, build/deploy commands, open issues.
- `phone-ui-design.html` – supplied HUD design reference.

## Phone HUD / pairing (current state)

- The APK launches `?camera=1` when opened without a QR/deep link. This shows the camera HUD, never the studio UI.
- The HUD always renders; a pair card overlays it when disconnected. It supports **manual 8-character pair code** and **in-app QR scanning** (`jsQR` + `getUserMedia`). The APK grants WebView camera access.
- Transport/pause, zoom wheel, MOVE/LOOK joysticks, photo/record and mode switcher are present.
- **Stab** (Gimbal) and **Walk** (step detector + step length + test step) are implemented in the HUD and APK; `window.__nativeArPose(x,y,z,qx,qy,qz,qw)` is implemented in the HUD as an ARCore receiver.
- Native ARCore session (`com.google.ar:core` → `__nativeArPose`) is **not yet** in the APK. Rotation + linear acceleration are sent; there is no `Session.update()` pose loop yet.
- Tested: QR scan with a fake camera decoded `...?pair=ABCD1234`; manual code path; synthetic step gave `stepQueue=0.65`; HUD loads at `?camera=1`.
- The direct ADB install on the Pixel 11 still failed (wireless-debug endpoint unreachable from the laptop); the APK is downloadable over HTTPS.

## Build & deploy

```bash
# CozyClay sub-build
cd cozyclay-fork
npx vite build --config vite.clay.config.js
rm -rf dist-clay/media dist-clay/tutorial dist-clay/thumbs   # keep deployment under the 25 MiB limit
# host app
cd ../3d-sound-studio-app
rm -rf public/clay && cp -r ../cozyclay-fork/dist-clay public/clay
npm run build
python3 /root/Agency/ghl/tools/cfdeploy.py "$PWD/dist" 3d-sound-studio "$PWD"
```

APK:

```bash
cd phone-cam-apk
/opt/gradle/bin/gradle assembleDebug --no-daemon
cp app/build/outputs/apk/debug/app-debug.apk ../3d-sound-studio-app/public/download/phone-camera.apk
# rebuild/deploy host app as above
```

## Open issues

See `HANDOVER.md`, especially:

1. Native ARCore pose session in the APK (receiver hook is ready in the HUD).
2. APK device testing (Pixel 11) and App Links verification.
3. Phone viewfinder JPEG frames over PeerJS DataChannel are unreliable in headless tests; diagnose or move to a robust transport.
4. Gamepad movement: detection works, `character.move` call did not move the character in the last test.
5. Object sounds are synthetic timbres only; no real audio-file upload; no visible bust in CozyClay.
6. Sound Studio tab still uses the original stage; a true single CozyClay engine and port of Sound Studio panels are open.
7. Debug hooks (`__clayAudio`, `__phone`, `__worldLook`, `__cozyclay`, `__gp*`, etc.) remain.

## Security / licensing

- No API keys, `.env` files or `indexnow.key` are included; ELEVENLABS keys stay in Cloudflare Secrets.
- CozyClay is AGPL-3.0-or-later. This repo is a modified fork; keep attribution and source-offer obligations intact.


## Latest integration (20.12.2026)

The external review fixes were merged and tested:

- Quaternion tracking (`__nativeRotationVector` + screen angle), shortest-arc SLERP, wrap bugs fixed.
- Stab / Walk controls; Walk now integrates steps in world space (`walkX`/`walkZ`), so turning after walking no longer teleports sideways.
- Roll is passed through to the shot camera (`rotZ` → `look.current.roll`).
- Pair dialog is now outside `.hud` (visible in portrait too), PAUSE/WEITER chip, PAIR chip and disconnect button.
- Phone mode root overrides + safe-area CSS; frame brackets fixed.
- Phone uses a separate unreliable `"pose"` PeerJS channel; frames are 854×480 @ q0.58 / 90 ms with backpressure.
- `MainActivity`: display-cutout fullscreen, deferred WebView camera permission, sensors survive onResume, rotation vector throttled to ~60 Hz.
- Verified live: HUD at `?camera=1` loads with no page errors, top bar fits at 900 px, fake-camera QR scan decodes `ABCD1234`, portrait pair card visible, PAUSE/WEITER toggles.

Native ARCore (`com.google.ar:core` → `Session.update()` → `__nativeArPose`) is still the remaining APK item.


## Camera fix pulled from laptop (09:00)

The 09:00 AI Studio export `orbe-—-3d-spatial-sound-studio (1).zip` on the laptop contained newer camera files. Only the changed camera files were extracted and merged (mini zip SHA-256 `da93b25955af623d1e65958e7dfc492f20aad8693dca6c603bc196982aba820a`):

- `PhoneCardSlot.jsx`: viewfinder frames now 1280×720, JPEG q0.8, 55 ms interval, 350 kB backpressure, dynamic aspect height.
- `PhonePage.jsx`: Walk off by default; step detector uses vertical acceleration (`|ay| > 2.4`, hysteresis `< 0.9`, 450 ms min gap).
- `phoneHud.css`: phone root overrides at top; frame brackets true edges with safe area.
- `MainActivity.java`: consolidated camera-permission/sensor lifecycle, 60 Hz rotation-vector gate, linear-acceleration step source, display-cutout fullscreen.

Rebuilt HUD + APK and deployed. Verified live: HUD loads without page errors, top bar fits at 900 px, `walkOn:false`, fake-camera QR decodes `ABCD1234`.
