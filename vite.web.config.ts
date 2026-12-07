// Renderer allein im Browser (für Entwicklung/Tests ohne Electron-Fenster).
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { libraryPlugin } from './libPlugin'

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  resolve: { alias: { '@core': resolve(__dirname, 'src/core') } },
  plugins: [react(), libraryPlugin()],
  // Projekt liegt auf einem Netzlaufwerk: native Datei-Watcher funktionieren dort nicht → Polling
  server: { port: 5183, strictPort: true, watch: { usePolling: true, interval: 700 } }
})
