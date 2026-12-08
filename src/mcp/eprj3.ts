// EasyEDA Pro 3: Ordnerprojekt. Die .eprj3 ist nur die Projektbeschreibung; die Platine liegt als
// pcb/<Name>.epcb2 daneben (Aufbau laut eprj3-intro.md, das EasyEDA Pro in jeden Projektordner legt).
// Nur für Hauptprozess und MCP (Dateisystem) – im Browser gibt es keinen Zugriff auf den Ordner.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Liefert für eine .eprj3 die Bytes der Platinendatei aus dem Projektordner (die größte .epcb2), sonst null. */
export function eprj3Board(path: string): { file: string, bytes: Uint8Array } | null {
  if (!/\.eprj3$/i.test(path)) return null
  const dir = join(dirname(path), 'pcb')
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter(f => /\.epcb2$/i.test(f)).map(f => join(dir, f))
  if (!files.length) return null
  const file = files.sort((a, b) => statSync(b).size - statSync(a).size)[0]
  return { file, bytes: new Uint8Array(readFileSync(file)) }
}
