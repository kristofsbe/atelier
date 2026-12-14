import path from "node:path"
import { defineConfig } from "vite"

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  build: {
    outDir: "../dist/extension",
    emptyOutDir: true,
    target: "chrome120",
    // executeScript serializes isolated functions. Keep their helpers local.
    minify: false,
    rollupOptions: {
      input: Object.fromEntries(
        ["worker.ts", "popup.html", "recorder.html", "microphone.html"].map((name) => [
          name.split(".")[0],
          path.join(import.meta.dirname, name),
        ]),
      ),
      output: { entryFileNames: "[name].js" },
    },
  },
})
