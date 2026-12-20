# 3D Sound Studio — host app

Vite + React + TypeScript host for the 3D Sound Studio workspace.

- `npm install`
- `npm run dev` (port 3000)
- `npm run build` → `dist/`

The World Studio tab embeds the CozyClay build. Before building the host app:

```bash
cd ../cozyclay-fork
npx vite build --config vite.clay.config.js
rm -rf dist-clay/media dist-clay/tutorial dist-clay/thumbs
cd ../3d-sound-studio-app
rm -rf public/clay
cp -r ../cozyclay-fork/dist-clay public/clay
rm -f public/clay/CNAME
npm run build
```

Cloudflare Pages Functions live in `functions/api/` (`sfx`, `search`, `agent`, `ear`).
Secrets (e.g. `ELEVENLABS_KEY*`) are Cloudflare environment secrets, not in this repo.

Live: https://3d-sound-studio.pages.dev/
