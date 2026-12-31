import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { libraryPlugin } from './libPlugin'
import pkg from './package.json'

const alias = { '@core': resolve(__dirname, 'src/core') }

/**
 * pdf.js (Datenblätter und Wissensbasis im Hauptprozess und im Arbeits-Thread) lädt seinen Arbeitsteil erst zur Laufzeit als
 * „./pdf.worker.mjs" neben der eigenen Datei. Der Bündler sieht diesen Aufruf nicht – ohne die Datei scheitert im
 * installierten Programm jedes PDF.
 */
const pdfWorker = () => ({
  name: 'boardlab-pdf-worker',
  generateBundle(this: { emitFile(f: { type: 'asset'; fileName: string; source: Uint8Array }): string }) {
    this.emitFile({ type: 'asset', fileName: 'pdf.worker.mjs', source: readFileSync(resolve(__dirname, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')) })
    // Geometrie-Bibliothek des Gehäuse-Werkzeugs (src/mcp/caseTool.ts), ebenfalls erst zur Laufzeit gelesen
    this.emitFile({ type: 'asset', fileName: 'manifold.wasm', source: readFileSync(resolve(__dirname, 'node_modules/manifold-3d/manifold.wasm')) })
  }
})

export default defineConfig({
  // Der Installer liefert kein node_modules mit: alles, was der Hauptprozess braucht (MCP-Server des Assistenten
  // samt Platinen-Kern mit cfb, fflate, clipper-lib …), wird eingebunden – nur Electron selbst bleibt außen.
  // Zwei Einstiegspunkte: index (Hauptprozess) und liveWorker (Arbeits-Thread des Assistenten, src/main/liveHost.ts
  // startet ihn als out/main/liveWorker.js) – die schwere Rechnung der Werkzeuge blockiert so das Fenster nicht.
  main: {
    plugins: [externalizeDepsPlugin({ exclude: Object.keys(pkg.dependencies ?? {}) }), pdfWorker()], resolve: { alias },
    build: { lib: { entry: { index: resolve(__dirname, 'src/main/index.ts'), liveWorker: resolve(__dirname, 'src/main/liveWorker.ts'), easyWorker: resolve(__dirname, 'src/main/easyWorker.ts'), sheetWorker: resolve(__dirname, 'src/net/sheetWorker.ts') } } }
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
