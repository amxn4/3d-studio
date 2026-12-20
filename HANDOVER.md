# 3D Sound Studio × CozyClay – Übergabe für den nächsten Agenten

Stand: 20.12.2026, live deployed auf https://3d-sound-studio.pages.dev/

## 1. Was das Produkt jetzt ist

- **Sound Studio** (Tab): die bestehende 3D-Sound-Studio-App (dunkles UI, SpatialAudioEngine mit KU100/HRTF, Emitter, Timeline, Mix, Export). Unverändert bis auf neue Mode-Tabs und Branding.
- **World Studio** (Tab): die **echte CozyClay-Studio-UI 1:1**, dunkel eingefärbt, eingebunden als eigener Build unter `/clay/app/` (iframe im selben Fenster). Kein Nachbau, kein vollständiger Reload: die Bühne bleibt, die Panels drumherum wechseln.
- **Eine aktive 3D-Engine pro Modus**: im World Studio ist es CozyClay (R3F), im Sound Studio die bestehende 3D-Sound-Studio-Bühne. Die ursprünglich gewünschte komplette Zusammenlegung auf *nur* CozyClay ist **noch nicht** passiert (offener Punkt 6).

## 2. Live-URLs

| Was | URL |
|---|---|
| App | https://3d-sound-studio.pages.dev/ |
| CozyClay-Build | https://3d-sound-studio.pages.dev/clay/app/ |
| Handy-APK | https://3d-sound-studio.pages.dev/download/phone-camera.apk |
| Quellpaket | https://3d-sound-studio.pages.dev/download/3d-sound-studio-fusion-src-v2.zip |
| App-Links | https://3d-sound-studio.pages.dev/.well-known/assetlinks.json |
| APK-QR | /workspace/phone-camera-qr.jpg |

Alte, jetzt irrelevante Preview: `https://3d-sound-world.pages.dev` (nicht mehr Ziel).

## 3. Quellcode / Pfade

Alle Projekte liegen im Workspace dieses Containers:

- `/workspace/3d-sound-studio-app` – Host-App (Vite/React/TS, Cloudflare Pages Functions unter `functions/`, öffentliche Assets unter `public/`). Enthält `public/clay` (fertiger CozyClay-Build) und `public/download`, `public/.well-known`.
  - Tab-Umschaltung: `src/App.tsx` (State `appTab`, Buttons „Sound Studio" / „World Studio")
  - Iframe: `src/world/ClayStudioFrame.tsx` (URL `/clay/app/`, allow-Sensor-Berechtigungen)
  - Unbenutzte ältere Prototypen im selben Ordner (nicht kaputt, aber verwirrend): `src/world/WorldStudio.tsx`, `WorldAudio.ts`, `pirateScene.js`, `CameraPhone.tsx`, `CameraPairPanel.tsx`.
- `/workspace/cozyclay-fork` – CozyClay-Fork (branch `orbe-look`, AGPL-3.0-or-later). Basis der World-Studio-UI.
  - Eigenständiger Sub-Build: `vite.clay.config.js` (base `/clay/`, outDir `dist-clay`; Input `app/index.html`)
  - Dunkles Theme: `src/theme.js` (`DEFAULT_THEME = "dark"`), `src/styles/themes.css`, `src/styles/tokens.css` u. a.
  - Shell: `src/shell/StudioShell.jsx` (Tabs Sound Studio/World Studio, `data-embedded` im iframe, mountet `WorldAudioHost`, `PhoneCameraDriver`, `PhoneDirector`; hide inner tabs when embedded)
  - Agent-Chatbox entfernt: `src/shell/DetailsSlot.jsx`
  - Zusätzliche Panels: `src/panels/MicPanel.jsx`, `src/panels/ObjectSoundPanel.jsx`, `src/shell/RoomWallsPanel.jsx`, `src/panels/feature-panels.css`
  - Prompt-Toggle: `src/shell/BottomDock.jsx` + `src/shell/PromptDockFace.jsx` (Dock-Tabs Animation / Assets / Prompt)
  - Phone-Pairing / Karte: `src/shell/PhoneCardSlot.jsx`, `src/shell/PhoneCard.jsx`; im Shot-Camera-Bereich (Phone-Chip, QR, 8-Zeichen-Pair-Code, APK-Link); Frame-Stream + Command/State-Kanäle über PeerJS.
  - Handy-HUD (exakt nach Vorlage): `src/shell/PhonePage.jsx`, `src/shell/phoneHud.css` (Designquelle: `/workspace/phone-ui-design.html`). Route: `/clay/app/?pair=<code>`.
  - Kamera-Tracking: `src/shell/PhoneCameraDriver.jsx` (Pose → Shot-Kamera, Look-Through, erster Frame seamless, Achsen), `src/shell/PhoneDirector.jsx` (Transport, Lens, Capture, Telemetrie).
  - PS5-Controller: `src/shell/GamepadPill.jsx` + `ViewportToolbar.jsx`.
  - Audio/3D-Sound: `src/sound/` (Kopie der 3D-Sound-Studio-Engine inkl. KU100/acoustics), `WorldAudioHost.jsx`, `useWorldAudio.js`, `worldAudio.js`, `sound-record.js`; `src/scene-objects.js` hat ein neues `sound`-Feld; `src/panels/ObjectSoundPanel.jsx` bearbeitet es.
  - Umgebungs-Look (Skill): `src/world/lookEnvironment.js`, `src/world/WorldLookLayer.jsx`, `src/shell/StageLookCard.jsx` (Presets Pirateninsel / Nacht / Aus, KU100-Pill).
  - Sound-Mode des Forks (falls direkt auf `/clay/app/` genutzt): `src/shell/SoundModePanels.jsx` – im iframe sind die inneren Tabs ausgeblendet.
- `/workspace/phone-cam-apk` – Android-APK (Java, WebView, keine AndroidX):
  - `app/src/main/java/com/dsh/phonecam/MainActivity.java` (aktuelle Fassung von 20.12.: **QR-only**, kein Code-Eingabefeld, Fullscreen, WebView, Sensor-Brücke `AndroidSensors`; `__nativeRotationVector`-Zweig mit Fallback auf `__nativeOrientation`; Display-Rotation für Querformat korrigiert). Backup der vorherigen Fassung: `/workspace/phone-cam-apk/MainActivity.previous.java`.
  - `app/src/main/AndroidManifest.xml` (Querformat `sensorLandscape`, Internet, App-Link auf `https://3d-sound-studio.pages.dev/clay/app`, `android:exported=true`)
  - `app/build/outputs/apk/debug/app-debug.apk` (gebaut, 15 KB, Debug-Signatur)
- `/workspace/phone-ui-design.html` – gelieferte HUD-Vorlage.
- `/workspace/backup-3d-sound-studio-20261219` – Backup des Originals vor der Fusion (App + Dist + alter Skill).
- `/root/skills/3d-sound-studio-world` – umbenannter Skill (vorher `orbe-3d-scene`).

## 4. Build & Deploy

### Web (Host-App + CozyClay-Sub-Build)

```bash
# 1. CozyClay-Sub-Build
cd /workspace/cozyclay-fork
npx vite build --config vite.clay.config.js
# Große Medien raus, sonst scheitert Cloudflare am 25-MB-Limit / Deployment
rm -rf dist-clay/media dist-clay/tutorial dist-clay/thumbs
# (CNAME entfernen nicht vergessen, falls vorhanden)

# 2. In die Host-App legen und bauen
cd /workspace/3d-sound-studio-app
rm -rf public/clay
cp -r /workspace/cozyclay-fork/dist-clay public/clay
rm -f public/clay/CNAME
npm run build

# 3. Deploy – WICHTIG: cwd = Projektwurzel, damit functions/ mitgeht
python3 /root/Agency/ghl/tools/cfdeploy.py \
  /workspace/3d-sound-studio-app/dist 3d-sound-studio /workspace/3d-sound-studio-app
```

Hinweis: `public/clay` ist absichtlich Teil von `public/`, weil Vite sonst alles wieder leert. Die App-Functions (`/api/sfx`, `/api/search`, `/api/agent`) bleiben nur erhalten, wenn `cfdeploy.py` mit Projektwurzel als drittem Argument läuft.

### APK

```bash
cd /workspace/phone-cam-apk
/opt/gradle/bin/gradle assembleDebug --no-daemon
# Output: app/build/outputs/apk/debug/app-debug.apk
cp app/build/outputs/apk/debug/app-debug.apk /workspace/3d-sound-studio-app/public/download/phone-camera.apk
# dann Host-App neu bauen + deployen (Befehl oben)
```

Erster Gradle-Build hat ~18 min gedauert (Downloads), danach deutlich schneller.
Debug-Signatur (SHA-256): `ED:C2:68:7C:B5:2B:39:15:96:87:F0:AA:0D:DB:02:8C:1B:04:22:F1:F6:23:12:BE:EA:BA:BB:81:B5:24:76:C4`.
`public/.well-known/assetlinks.json` ist darauf abgestimmt (Package `com.dsh.phonecam`). Bei Neusignierung anpassen.

## 5. Getestet / funktioniert

- Host-Tabs vorhanden; World Studio lädt echten CozyClay-Build (`/clay/app/`, Titel „CozyClay Studio …", Theme dark, innerer Agent weg).
- CozyClay-Shell: Outliner/Details, Prompt-Tab im Dock, MicPanel, ObjectSoundPanel, KU100-Pill, Look-Presets, Phone-Chip, Gamepad-Pill.
- KU100-Engine startet in World Studio: `window.__clayAudio` zeigt `enabled:true, ready:true, ku100:true`; echte `public/hrir/ku100.bin` (1,4 MB) im Build.
- Handy-Kopplung über PeerJS: Desktop „VERBUNDEN"; im Test bewegte eine simulierte `phone-pose`-Nachricht die Shot-Kamera (`throughShot:true`, Position/Rotation änderten sich); MOVE-Stick bewegte die Kamera.
- Handy-HUD: im Querformat sichtbar (Top-Bar, Frames, Tools, Move/Look, Zoom-Rad, Transport, Foto/Record, Modes); im Hochformat erscheint „Handy quer halten".
- Sensoren: Auto-Aktivierung beim ersten Tippen; `DeviceOrientation`-Test erzeugte Yaw/Pitch; MOVE-Stick liefert x/y und resettet.
- APK gebaut und live herunterladbar (200, `application/vnd.android.package-archive`); `assetlinks.json` live (200, `application/json`).
- 3D-Sound-Studio-API-Functions nach den Deploys weiter erreichbar (`/api/sfx` 200).

## 6. Offene Punkte / wo es noch nicht gut genug ist

**Priorität 1 – kamera-tracking-genauigkeit**
- Im Browser: DeviceOrientation + DeviceMotion; Position stammt aus doppelt integrierter Beschleunigung → driftet, ruckelig, nie exakt. Nutzer sagt: „Motion geht, aber nicht akkurat/ sehr schlecht".
- In der APK: native Sensor-Brücke (`TYPE_ROTATION_VECTOR` + `TYPE_LINEAR_ACCELERATION`) speist `window.__nativeOrientation/__nativeMotion`; auf dem Gerät **nicht getestet**. Vorzeichen/Mapping der Sensorachsen können je nach Gerät kippen. Echte 6DoF-Position braucht ARCore; bisher keine ARCore-Integration. Nächste sinnvolle Schritte: ARCore/Sceneform einbinden (Kamera-Pose), oder Sensorfusion verbessern (Complementary Filter, Drift-Clamp, Totzone; Position alternativ nur über Joystick).
- Smoothing ist global in `PhonePage` (Faktor 0.28 pro 33 ms ≈ 150 ms) eingebaut; kein Regler in der HUD. Erster Pose-Frame setzt die Shot-Kamera auf die aktuelle Ansicht (kein Sprung), über `window.__cozyclay.activeCam`.

**Priorität 2 – Handy-Viewfinder (Bild vom Desktop)**
- Frames gehen als JPEG (640×360, q0.5, ~120 ms) über den PeerJS-DataChannel; Backpressure via `conn.dataChannel.bufferedAmount`. In Headless-Tests kamen Frames **oft nicht** an, obwohl Pairing/Verbindung stand (auf dem echten Handy sah der Nutzer das Bild mindestens zeitweise). Ursache nicht abschließend geklärt (SecurityError beim Canvas-Readback? Datenmengen/Chunking? Timing? Testumgebung mit Software-GL?). Alternativen: WebRTC-Video (auf Mobilfunk-NAT ohne TURN gescheitert), lokaler MJPEG-Server wie Blender/Unreal (im Browser/Cloud nicht direkt möglich; APK könnte lokalen Server oder nativen Transport nutzen), kleinere Frames/FPS, Diagnose-Logs in `startStream`.
- Der WebRTC-Video-Pfad ist inzwischen durch den DataChannel-Frame-Pfad ersetzt; Reste (`callRef`) sind unbenutzt.

**Priorität 3 – APK auf dem Gerät**
- APK ist mit der neuen QR-only-`MainActivity` neu gebaut und gehostet, aber **nicht auf dem Pixel 11 installiert/getestet**. Direktes ADB-Push vom Laptop scheiterte (WLAN-Debugging mDNS findet `adb-65231FDKY002W4… 192.168.1.25:32823` und `adb-57071HFAG111NE 192.168.1.143:38841`, aber TCP-Verbindung Timeout/refused; Pairing-Code erforderlich). Pixel 11 zeigt in den Einstellungen „Debugging über WLAN" und Bluetooth-Kopplung; USB-Debugging ist nicht bestätigt.
- Deep-Link-QR auf Webseite: `new Peer(8-Zeichen-Code)`; im APK `?pair=`-Intent. App-Link-Verifikation muss auf dem Gerät getestet werden; sonst öffnet der QR Chrome statt der App → Code manuell eintippen.
- APK hat kein Icon (Default); Play Protect kann bei Debug-Signatur meckern.

**Priorität 4 – Gamepad-Bewegung**
- PS5/DualSense wird erkannt, Gamepad-Pill zeigt „PS5 Controller".
- `character.move` wird aufgerufen (Debug: `window.__gp` mit `id`, `activeId`, `moveX=0.036`, `moveZ=-0.027`, `result`-Objekt), aber die Character-Position blieb im Test `0/0`. Direkt `window.__cozyclay.runStudioAction('character.move', {characterId, x, z})` funktioniert (Charakter sprang auf 1/1). Verdacht: mehrfacher Aufruf pro Frame/Queue/Refusal oder aktiver Charakter nicht der erwartete. Debug-Reste: `window.__gp`, `window.__gpError`, `window.__padMove` in `GamepadPill.jsx`/`ViewportToolbar.jsx`. Der ursprüngliche invalid Hook Call (`useStudioPlaybackFrame()` in Callback) wurde behoben.

**Priorität 5 – Audio/Mikro**
- Engine startet und KU100 ist aktiv; mik-/objektbezogene Verdrahtung (`MicPanel` → `worldAudioCommand("setMic")`, `WorldAudioHost`) ist eingebaut, aber nicht mit echten Quellen/Listener-Bewegung getestet. `ObjectSoundPanel` legt nur einen synthetischen Sound-Record an (Timbre, Gain, Loop, Distanz); **kein echter Datei-Upload/Alleinstellung**; die Sound-Datei-Felder sind noch synthetisch. `Büste`-Option zeigt auf feste Position (0,1.45,0), es gibt im CozyClay-Build **keine sichtbare Büste**; Büsten-Feature entweder mit Objekt/Büstenmodell nachrüsten oder klar als „nur Sound Studio" kennzeichnen.
- Audio-Host benutzt `activeChar ?? characters[0]`; Charakterdaten haben `x/y/z/rot` (nicht `position`), Code hat Fallback.
- `StageLookCard`-KU100-Button und `WorldAudioHost` sind im Shell gemountet.

**Priorität 6 – „wirklich eine Engine" / UI-Feinschliff**
- Der Sound-Studio-Tab nutzt noch die originale 3D-Sound-Studio-Bühne (eigener Three.js-Renderer), der World-Studio-Tab CozyClay. Es gibt weiterhin zwei getrennte 3D-Engines über die Tabs (nicht gleichzeitig). Die ursprüngliche Vorgabe „nur CozyClay als visuelle Engine, Sound-Studio-Bühne rübernehmen" ist offen. Die bestehenden Sound-Studio-Panels (Emitter-Liste, Raum-Akustik, Timeline-Mixer) sind nicht in den World-Studio-Modus portiert; `SoundModePanels.jsx` im Fork ist nur ein grober Ersatz und im iframe ausgeblendet.
- Das CozyClay-Raum/Wall-Feature ist im Original-Fork bzw. Sound-Studio-Tab vorhanden; `src/shell/RoomWallsPanel.jsx` wurde angelegt, aber nicht in `DetailsSlot` eingebaut.
- Innerhalb des iframes sind die CozyClay-eigenen Mode-Tabs per `html[data-embedded="true"] .shell-studio-tabs { display:none }` versteckt; die Host-Tabs steuern den Modus.
- Debug-Hooks stehen noch drin: `window.__gp`, `__padMove`, `__gpError`, `__clayAudio`, `__phone`, `__worldLook`, `__cozyclay` (CozyClay-Debug). Vor Produktivübergabe aufräumen bzw. gezielt behalten.

## 7. Bedienung / Test auf dem Gerät

1. Desktop: `https://3d-sound-studio.pages.dev/` → Tab **World Studio** → CozyClay lädt.
2. Shot-Camera-Karte unten rechts → **Phone** → 8-stelligen Paar-Code ablesen (z. B. `ACZYXZNY`), QR anzeigen.
3. Handy: APK installieren (oder URL im Browser öffnen) → Code eintippen bzw. QR scannen; bei Browser: `https://3d-sound-studio.pages.dev/clay/app/?pair=<CODE>`.
4. Handy quer halten; HUD erscheint. Erste Berührung aktiviert Sensoren (Browser: Berechtigung erlauben; APK: native Brücke).
5. Bewegen/Drehen des Handys → Desktop wechselt in Shot-Look und Kamera folgt; MOVE/LOOK-Sticks, Zoom-Rad, Transport, Foto/Record.
6. Falls das Handy-Bild nicht erscheint: zuerst prüfen, ob die Desktop-`startStream`-Frames überhaupt gesendet werden (Debug-Logs/Status im Card; `window.__phoneStream` existiert noch nicht → einbauen). Danach ggf. WebRTC/local-MJPEG-Pfad.

## 8. Referenzen / Design

- HUD-Vorlage: `/workspace/phone-ui-design.html` (CSS wurde in `src/shell/phoneHud.css` übernommen; React-Struktur in `PhonePage.jsx` nachgebaut).
- Original-CozyClay: AGPL-3.0-or-later, Fork ist als solcher zu kennzeichnen; `LICENSING.md` und Source-Link (`VITE_SOURCE_CODE_URL` / Footer) beachten. CozyClay-Attribution nicht entfernen.
- Altes Original-Backup: `/workspace/backup-3d-sound-studio-20261219`; `3d-sound-studio-app`-Original inkl. Skill-Kopie.
- Der Name ORBE wurde aus sichtbaren App-/Skill-Namen entfernt; Skill `3d-sound-studio-world`.

## 9. Sofortige nächste Schritte (Empfehlung)

1. **APK aufs Pixel** bekommen (Pairing-Code/QR oder USB) und testen: Sensorsignale, App-Link, WebView-PeerJS.
2. **Tracking**: native Sensorfusion hardenen und/oder ARCore einbauen; Test mit Stativ/Drehung; Vorzeichen der Rotationsachse auf dem Gerät prüfen.
3. **Frame-Streaming** debuggen (Sende-Logs im Desktop, Empfangslogs auf dem Handy, Buffer/Chunking); ggf. lokalen Transport via APK/kleines LAN-Relay.
4. **Gamepad-Move** reparieren (warum `character.move` trotz Aufruf nicht ankommt; z. B. Aufruf nur bei Stick-Änderung statt 60×/s, Promise/Refusal auswerten).
5. Audio-Objekte mit echten Sounds und Büstenmodell/Mikro je Auswahl verifizieren; `RoomWallsPanel` einhängen.
6. Debug-Reste entfernen, Tests im Fork/der App laufen lassen (`npm run lint`, `npm run build`), finale Deploy-Prüfung inkl. `/api/sfx`.


## 10. Sicherheitshinweis

Der erste Upload des Quellpakets enthielt `cozyclay-fork/tools/indexnow.key` und `.env.example` (Platzhalter). Beide sind in **v2** entfernt; bitte den alten Zip-Link verwerfen. Keine API-Keys, Tokens oder `.env`-Dateien im Paket; ELEVENLABS-Keys liegen ausschließlich als Cloudflare-Pages-Secrets vor.


## 11. Nachtrag 20.12. – andere Umgebung (ais-pre) und offener Merge

Ein anderer Agent hat in einer **separaten AI-Studio-Umgebung (ais-pre-…run.app)** folgendes in die HUD eingebaut:
- **Stab an/aus** (Top-Bar + Kalibrierungsmenü): AN = starke SLERP-Dämpfung, größere Mikro-Jitter-Totzone, sanfter Horizont-Ausgleich (Roll 25 %); AUS = direkte 1:1-Übertragung inkl. Roll.
- **Walk an/aus**: Schritterkennung (Tiefpass-Schwerkrafttrennung + Hysterese-Peak), einstellbare Schrittlänge 0.30–1.20 m, „+1 Schritt testen"; jeder Schritt bewegt die Kamera in Blickrichtung.
- **`window.__nativeArPose(x,y,z,qx,qy,qz,qw)`** als Empfänger-Hook für ARCore-6DoF; der Hook schaltet das Tracking automatisch auf echtes 6DoF (arcore) um.

**Status nach Nachtrag 2 (Abschnitt 12):** Stab, Walk und der `__nativeArPose`-Empfänger sind inzwischen in unserem HUD (`PhonePage.jsx`) nachgebaut und getestet. Die APK sendet Rotation + Linearbeschleunigung, aber **keine ARCore-Pose**; die native ARCore-Session (`com.google.ar:core`, CAMERA, GL/Pose-Schleife → `__nativeArPose`) fehlt weiterhin. Die ais-pre-HUD-Quelle lag nicht im Workspace vor; der Merge erfolgte durch Nachbau, nicht durch Übernahme des Originals.
Zum APK-Stand: Die aktuelle `MainActivity` ist eingebaut und gebaut; im APK fehlt aber noch die ARCore-Bibliothek (`com.google.ar:core`), Manifest-Kamera-Berechtigung und die Pose-Schleife, die `__nativeArPose` aufruft.


## 12. Nachtrag 2 (20.12.) – Kamera-HUD-Fix, QR-Scanner, Stab/Walk

**APK-/Startmodus**
- `MainActivity.loadFromIntent`: mit `?pair=` direkt in die HUD; **ohne Pair** wird jetzt `https://3d-sound-studio.pages.dev/clay/app/?camera=1` geladen. Vorher zeigte die App beim manuellen Start die komplette CozyClay-Studio-Oberfläche (Outliner, Shot Camera, …).
- `src/main.jsx`: rendert `PhonePage` bei `?pair=` **oder** `?camera=1` (PhonePage erhält dann `pairId=""`). Der Studio-Modus bleibt nur ohne diese Parameter.
- Pairing-Karte liegt **über** der HUD (`cam-pair`), nicht statt der HUD: Code eingeben oder QR scannen; Transport/Pause, Tools, Zoom sind weiter sichtbar.
- **Beides getestet:** 8-Zeichen-Code manuell (UI/QR-,Pair"-Logik) und In-App-QR-Scan mit Fake-Kamera: QR `https://3d-sound-studio.pages.dev/clay/app/?pair=ABCD1234` wurde erkannt, Scanner schloss, Code wurde gesetzt (danach „Code nicht gefunden", weil kein Desktop-Peer mit dem Testcode lief).
- QR-Technik: `jsQR` (jsqr ^1.4.0), `getUserMedia` (environment), Scan alle 100 ms auf 480 px breiten Frames; URL enthält `pair` → Code; rohe Codes werden ebenfalls akzeptiert.
- APK: `<uses-permission android:name="android.permission.CAMERA" />`, Runtime-Request, `WebChromeClient.onPermissionRequest` granted die WebView-Kamera. `setMediaPlaybackRequiresUserGesture(false)` war schon da.
- HUD: `phoneHud.css` hat `.cam-pair`, `.cam-pair-qr`, `.cam-scan*`; Scanner-Overlay liegt außerhalb der HUD, damit es auch im Hochformat über dem „Handy quer halten"-Hinweis sichtbar ist.

**Stab / Walk**
- Top-Bar-Chips `STAB`, `WALK`, `⚙` plus Kalibrierungsmenü (Stab AN/AUS, Walk AN/AUS, Schrittlänge 0.30–1.20 m, +1 Schritt testen, Kamera neu zentrieren, Tracking-Status).
- Stab AN: Totzone (Yaw 0.12°, Pitch 0.10°), Low-Pass (0.18 pro 33-ms-Paket), Roll nur 25 %; Stab AUS: direkte Werte inkl. vollem Roll. ARCore umgeht beides.
- Walk: Schritterkennung (Beschleunigungsmagnitude > 1.05 m/s², Hysterese < 0.35 m/s², Mindestabstand 260 ms); Schrittlänge wird mit 1.46 m/s (0.0462 m pro 33-ms-Paket) in Blickrichtung (`pose.z`) eingearbeitet, kein Wegdriften im Stand. Test-Step-Button + `window.__phone.stepQueue`/`walkOffset`; getestet: ein synthetischer DeviceMotion-Puls ergab `stepQueue=0.65`.
- Web: `DeviceMotionEvent.acceleration` oder `accelerationIncludingGravity` mit Tiefpass-Gravitationstrennung. APK: `TYPE_LINEAR_ACCELERATION` (Fallback `TYPE_ACCELEROMETER` mit Gravitationstiefpass) → `window.__nativeMotion`.
- `window.__nativeArPose(x,y,z,qx,qy,qz,qw)` ist im HUD definiert; rechnet relative Quaternion → Yaw/Pitch (forward-Vektor) und verschiebt die Position in die Basis-/Kamera-Achsen, dann geht sie über den bestehenden `pose`-Kanal an `PhoneCameraDriver` (dort `source:"arcore"`, ohne Stab/Walk).
- Debug/QA: `window.__phone` liefert jetzt zusätzlich `stepQueue`, `walkOffset`, `stabOn`, `walkOn`, `arcore`. Test-Screenshot unter `/workspace/hud-stabwalk.jpg` (HUD mit Pair-Karte + Kalibrierungsmenü).
- **Weiter offen:** native ARCore-Session in der APK. `MainActivity` registriert Rotation + Linearbeschleunigung, aber kein `Session`/`Frame`; `__nativeArPose` wird daher noch nicht aufgerufen. Dafür fehlen `com.google.ar:core`-Dependency, Manifest `uses-feature camera.ar`/`meta-data`, Permission-Flow, ARCore-Session + Pose-Schleife und ein Gerätetest auf dem Pixel 11.


## 13. Nachtrag 3 (20.12.) – externe Review-Fixes eingebaut

Die vom zweiten Agenten gelieferten Fixes wurden übernommen und live gebaut:

- `PhonePage.jsx` (komplett ersetzt): Quaternion-Tracking via `__nativeRotationVector` + `screen.orientation.angle`, shortest-arc SLERP, Stab/Walk mit **world-space** Schritten (`walkX`/`walkZ`), Roll, Pause/Weiter, Pair-Button + Pair-Dialog **außerhalb** `.hud` (auch Hochformat), Inv Yaw/Pitch/Roll, unreliable Pose-Kanal, jsQR `attemptBoth`; `window.__phone` QA-Getter erweitert.
- `PhoneCameraDriver.jsx` (komplett ersetzt): Roll-Support, world-space Walk-Translation, ARCore-/Joystick-Translation, 20-ms-Gate.
- `App.jsx`: `setShotCameraTransform` übernimmt `rotZ` in `look.current.roll` und setzt `cam.rotation.set(pitch, yaw, roll)`.
- `main.jsx`: Phone-Erkennung zusätzlich per `window.AndroidSensors` / Coarse-Pointer ≤ 960 px (Desktop erzwingbar mit `?desktop=1`); `data-phone-hud` wird gesetzt.
- `PhoneCardSlot.jsx`: zwei Kanäle (control reliable + pose unreliable label `"pose"`), Frames 854×480 mit dynamischem Seitenverhältnis, 90 ms, q0.58, 160 kB Backpressure; pose/command werden auf beiden Kanälen verarbeitet.
- `phoneHud.css`: Phone-Root-Overrides (100dvw/dvh, overflow hidden), `.frame-brackets` an echte Ränder, Safe-Area für Top-/Bottom-Bar, `.cam-pair` fixed/z-index 50, Pause-/Disconnect-/Invert-Styles, Recording-/Paused-Indikatoren.
- `MainActivity.java`: Display-Cutout-Fullscreen (ShortEdges), `pendingWebPermission` + `onRequestPermissionsResult`, `shouldTrack` + register/unregister + `onResume`, Rotation-Vektor auf ~60 Hz gedrosselt; Linearbeschleunigung bleibt für Walk.
- **Getestet:** HUD `?camera=1` lädt fehlerfrei, keine Page-Errors; Top-Bar passt bei 900 px; QR-Scan mit Fake-Kamera erkennt `ABCD1234`; Pair-Dialog im Hochformat sichtbar (`.hud` hidden, `.cam-pair` fixed); PAUSE/WEITER setzt `window.__phone.paused` korrekt.
- **Weiterhin offen:** native ARCore-Session in der APK (`com.google.ar:core` → `__nativeArPose`), Gerätetest Pixel 11, PeerJS-Frames auf echtem Gerät, Gamepad-Move, echte Objekt-Audios, einheitliche Engine.


## 14. Nachtrag 4 (20.12., ~09:00) – Kamera-Fix vom Laptop übernommen

- Auf dem Laptop lagen in `Downloads` das AI-Studio-Export-Zip `orbe-—-3d-spatial-sound-studio (1).zip` (≈186 MB, 08:48) sowie alte Pakete.
- Dieses Zip enthält die komplette AI-Studio-App (2703 Einträge) inkl. `cozyclay-fork/` und `phone-cam-apk/`. Statt 186 MB zu übertragen, wurden die vier geänderten Kamera-Dateien in ein Mini-Zip gepackt und chunkweise über die MCP-Verbindung geholt (23.796 Bytes, SHA-256 `da93b25955af623d1e65958e7dfc492f20aad8693dca6c603bc196982aba820a`, `/workspace/camfix-selected.zip`).
- Übernommene Änderungen:
  - `PhoneCardSlot.jsx`: Frames **1280×720**, JPEG-Qualität **0.8**, Intervall **55 ms**, Buffer-Grenze 350 kB, dynamische Höhe (Seitenverhältnis, max. 720), Timer-Cleanup/Close-Guard.
  - `PhonePage.jsx`: Walk standardmäßig **AUS**; Schritterkennung über vertikale Beschleunigung (`|ay| > 2.4 m/s²`, Hysterese `< 0.9`, ≥ 450 ms Abstand); kleinere Step-Back-Ikone; Kommentar-Header.
  - `phoneHud.css`: Phone-Root-Overrides an den Dateianfang, Frame-Brackets auf echte Ränder (`10px` + Safe-Area), restliche HUD-/Pair-Styles konsolidiert.
  - `MainActivity.java`: Permission-/Sensor-Lifecycle konsolidiert (`REQ_CAMERA`, `pendingWebPermission`, `shouldTrack`, `registerSensors()`/`unregisterSensors()`, 60-Hz-Rotationsvektor, Linearbeschleunigung, Cutout-Fullscreen).
- Nach dem Einbau neu gebaut und deployed; Live-Test: HUD lädt fehlerfrei, Top-Bar passt bei 900 px, `walkOn:false`, QR-Scan erkennt `ABCD1234` per Fake-Kamera, keine Page-Errors. `phone-camera.apk` neu gebaut (natives Java aktualisiert) und gehostet.
- Das Original-Zip auf dem Laptop wurde nicht als Ganzes transferiert; im Workspace liegen die geänderten Originaldateien, der Extrakt `/workspace/camfix-selected.zip` und die daraus gebaute App.
