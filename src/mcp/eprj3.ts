// EasyEDA Pro 3: Ordnerprojekt. Die .eprj3 ist nur die Projektbeschreibung; die Platine liegt als
// pcb/<Name>.epcb2 daneben, die Schaltplanblätter als sch/<Schaltplan>/<Blatt>.esch2 (Aufbau laut eprj3-intro.md,
// das EasyEDA Pro in jeden Projektordner legt).
// Nur für Hauptprozess und MCP (Dateisystem) – im Browser gibt es keinen Zugriff auf den Ordner.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { zipSync } from 'fflate'

/** Alle Dateien mit passender Endung unterhalb von dir (rekursiv) */
function walk(dir: string, re: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, re, out)
    else if (re.test(f)) out.push(p)
  }
  return out
}

/**
 * Liefert für eine .eprj3 den Projektordner als Zip (Projektbeschreibung, pcb/*.epcb2 und sch/**\/*.esch2) – so liest
 * importBoard Platine und Schaltplan samt Blattnamen wie bei einem gezippten Projektordner. file ist die Platinendatei
 * (die größte .epcb2) bzw. die .eprj3, wenn das Projekt nur einen Schaltplan hat. Sonst null.
 */
export function eprj3Board(path: string): { file: string, bytes: Uint8Array } | null {
  if (!/\.eprj3$/i.test(path)) return null
  const root = dirname(path)
  const pcbs = walk(join(root, 'pcb'), /\.epcb2$/i).sort((a, b) => statSync(b).size - statSync(a).size)
  const schs = walk(join(root, 'sch'), /\.esch2$/i)
  if (!pcbs.length && !schs.length) return null
  const files: Record<string, Uint8Array> = { [basename(path)]: new Uint8Array(readFileSync(path)) }
  for (const f of [...pcbs, ...schs]) files[relative(root, f).split(/[\\/]/).join('/')] = new Uint8Array(readFileSync(f))
  return { file: pcbs[0] ?? path, bytes: zipSync(files, { level: 1 }) }
}
