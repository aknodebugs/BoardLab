// EasyEDA Pro von der Platte: Ordnerprojekt (.eprj3) und Arbeitsdatei mit ihrem Schreibprotokoll (.eprj2, .eprj2-wal).
// Ordnerprojekt: Die .eprj3 ist nur die Projektbeschreibung; die Platine liegt als
// pcb/<Name>.epcb2 daneben, die Schaltplanblätter als sch/<Schaltplan>/<Blatt>.esch2 (Aufbau laut eprj3-intro.md,
// das EasyEDA Pro in jeden Projektordner legt).
// Welcher Schaltplan zu welcher Platine gehört, steht in der .eprj3 und in sch/<Schaltplan>/*.ecfg.
// Nur für Hauptprozess und MCP (Dateisystem) – im Browser gibt es keinen Zugriff auf den Ordner.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { zipSync } from 'fflate'
import { settleDb } from '../core/easyeda/eprj2'

/** Alle Dateien mit passender Endung unterhalb von dir (rekursiv). Der Ordner kann von jemand anderem stammen: Verknüpfungen führen womöglich hinaus oder im Kreis und werden übergangen. */
function walk(dir: string, re: RegExp, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || !existsSync(dir) || lstatSync(dir).isSymbolicLink()) return out
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name)
    if (f.isDirectory()) walk(p, re, out, depth + 1)
    else if (f.isFile() && re.test(f.name)) out.push(p)
  }
  return out
}

/**
 * Liefert für eine .eprj3 den Projektordner als Zip (Projektbeschreibung, alle pcb/*.epcb2 und sch/**\/*.esch2 mit .ecfg) –
 * so liest importBoard Platine und Schaltplan samt Blattnamen wie bei einem gezippten Projektordner; bei mehreren Platinen
 * wählt SideFiles.board. file ist die Platinendatei (die größte .epcb2) bzw. die .eprj3, wenn das Projekt nur einen
 * Schaltplan hat. Eine Arbeitsdatei .eprj2/.eprj kommt mit den Änderungen zurück, die bei laufender EasyEDA erst in der
 * Datei „…-wal" daneben stehen. Bei allen anderen Dateien null.
 * level: 0 = nur zusammenfassen, das Lesen soll das Fenster nicht aufhalten; Sicherungen werden gepackt (1).
 */
export function eprj3Board(path: string, level: 0 | 1 = 0): { file: string, bytes: Uint8Array } | null {
  if (/\.eprj2?$/i.test(path)) {
    const db = new Uint8Array(readFileSync(path)), wal = path + '-wal'
    // Lässt sich das Protokoll nicht lesen, bleibt der Vermerk in der Datei stehen und der Import weist darauf hin
    try { return { file: path, bytes: settleDb(db, existsSync(wal) ? new Uint8Array(readFileSync(wal)) : null) } } catch { return { file: path, bytes: db } }
  }
  if (!/\.eprj3$/i.test(path)) return null
  const root = dirname(path)
  const pcbs = walk(join(root, 'pcb'), /\.epcb2$/i).sort((a, b) => statSync(b).size - statSync(a).size)
  const schs = walk(join(root, 'sch'), /\.(esch2|ecfg)$/i)
  if (!pcbs.length && !schs.some(f => /\.esch2$/i.test(f))) return null
  if ([...pcbs, ...schs].reduce((s, f) => s + statSync(f).size, 0) > 800e6) throw new Error('Der Projektordner ist zu groß (über 800 MB).')
  const files: Record<string, Uint8Array> = { [basename(path)]: new Uint8Array(readFileSync(path)) }
  for (const f of [...pcbs, ...schs]) files[relative(root, f).split(/[\\/]/).join('/')] = new Uint8Array(readFileSync(f))
  return { file: pcbs[0] ?? path, bytes: zipSync(files, { level }) }
}
