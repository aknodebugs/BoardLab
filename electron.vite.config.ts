import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { libraryPlugin } from './libPlugin'
import pkg from './package.json'

const alias = { '@core': resolve(__dirname, 'src/core') }

export default defineConfig({
  // Der Installer liefert kein node_modules mit: alles, was der Hauptprozess braucht (MCP-Server des Assistenten
  // samt Platinen-Kern mit cfb, fflate, clipper-lib …), wird eingebunden – nur Electron selbst bleibt außen.
  main: { plugins: [externalizeDepsPlugin({ exclude: Object.keys(pkg.dependencies ?? {}) })], resolve: { alias } },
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
