/* Standalone build of the CozyClay studio, served under a sub-path so the
   3D Sound Studio app can host it as its World Studio face. Same UI, same
   engine — only the base changes, so every asset resolves under /clay/. */
import { defineConfig } from "vite";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { poserModelFlag } from "./src/poser/build-plugin.js";
import { errorAreasTable } from "./src/error-where-plugin.js";
import { launchValue } from "./src/lowvis/studio/figure.js";

const livePort = process.env.COZYCLAY_LIVE_PORT ?? "5184";

export default defineConfig({
	define: {
		"import.meta.env.VITE_COZYCLAY_LIVE_PORT": JSON.stringify(livePort),
		"import.meta.env.VITE_COZYCLAY_FIGURE": JSON.stringify(launchValue(process.env)),
	},
	base: "/clay/",
	plugins: [react(), poserModelFlag(), errorAreasTable()],
	build: {
		outDir: "dist-clay",
		emptyOutDir: true,
		rollupOptions: { input: { app: resolve(import.meta.dirname, "app/index.html") } },
	},
});
