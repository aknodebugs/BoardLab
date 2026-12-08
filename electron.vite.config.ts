import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { libraryPlugin } from './libPlugin'
import pkg from './package.json'

const alias = { '@core': resolve(__dirname, 'src/core') }

export default defineConfig({
  // Der Installer liefert kein node_modules mit: alles, was der Hauptprozess braucht (MCP-Server des Assistenten
  // samt Platinen-Kern mit cfb, fflate, clipper-lib …), wird eingebunden – nur Electron selbst bleibt außen.
  // Zwei Einstiegspunkte: index (Hauptprozess) und liveWorker (Arbeits-Thread des Assistenten, src/main/liveHost.ts
  // startet ihn als out/main/liveWorker.js) – die schwere Rechnung der Werkzeuge blockiert so das Fenster nicht.
  main: {
    plugins: [externalizeDepsPlugin({ exclude: Object.keys(pkg.dependencies ?? {}) })], resolve: { alias },
    build: { lib: { entry: { index: resolve(__dirname, 'src/main/index.ts'), liveWorker: resolve(__dirname, 'src/main/liveWorker.ts') } } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias },
    plugins: [react(), libraryPlugin()],
    // Netzlaufwerk: native Datei-Watcher funktionieren dort nicht → Polling
    server: { watch: { usePolling: true, interval: 700 } },
    build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } }
  }
})
