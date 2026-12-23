/**
 * Scene build: the real app with the fake signed-in user (scripts/livetest/src/firebase.js)
 * and the scripted person (scripts/livetest/src/visionClient.js + scene.js) in place of the
 * MediaPipe models. Output: dist-scene. Driven by scripts/livetest/drive.mjs.
 *   npx vite build --config scripts/livetest/vite.config.scene.js
 */
import { defineConfig, mergeConfig } from "vite";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import live from "./vite.config.livetest.js";

const here = dirname(fileURLToPath(import.meta.url));
const realVision = join(here, "../../src/features/analysis/visionClient.js");
const mockVision = join(here, "src/visionClient.js");

export default mergeConfig(live, defineConfig({
  plugins: [{
    name: "scene-vision-mock", enforce: "pre",
    async resolveId(source, importer) {
      if (!importer || importer === mockVision || !/visionClient(\.js)?$/.test(source)) return null;
      const r = await this.resolve(source, importer, { skipSelf: true });
      return r && r.id === realVision ? mockVision : null;
    },
  }],
  build: { outDir: "dist-scene", emptyOutDir: true, sourcemap: false },
}));
