import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execFile } from "node:child_process";

/* The Light Design System's stylesheet (src/light-ds.css) is generated from
   src/index.css by scripts/light-ds/generate.mjs. Re-run it when the dev
   server or a build starts and whenever index.css or the generator's own
   inputs change, so the light look never lags the Play Area. A failed run
   only logs: the last generated file is committed and keeps serving. */
function lightDs() {
  const run = () =>
    new Promise<void>((resolve) => {
      execFile("node", ["scripts/light-ds/generate.mjs"], (err, _out, stderr) => {
        if (err) console.error("[light-ds]", stderr || err.message);
        resolve();
      });
    });
  return {
    name: "light-ds",
    buildStart: run,
    configureServer(server: { watcher: { add(p: string): void; on(e: string, cb: (f: string) => void): void } }) {
      server.watcher.add("scripts/light-ds");
      server.watcher.on("change", (f) => {
        if (/src[\\/]index\.css$|scripts[\\/]light-ds[\\/](tokens\.json|extra\.css|generate\.mjs)$/.test(f)) run();
      });
    },
  };
}

export default defineConfig({
  // GitHub Pages serves this app from a /moodle-escape-plan/ subpath, but
  // Vercel serves it from the domain root. Vercel sets VERCEL=1 during its
  // build automatically, so branch on that instead of an extra env var.
  base: process.env.VERCEL ? "/" : "/moodle-escape-plan/",
  plugins: [react(), lightDs()],
  server: {
    host: "127.0.0.1",
  },
});
