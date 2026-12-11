// Erkennt das Dateiformat am Inhalt und ruft den passenden Importer auf.
import type { Board } from './model'
import { importKicadPcb } from './kicad/importPcb'
import { importAltiumPcbDoc, isAltiumPcbDoc } from './altium/importPcbDoc'
import { isProject, loadProject } from './edit/project'
import { importEasyedaPro, importEasyedaProText, isEasyedaPro, isSqlite, isZip } from './easyeda/importPro'
import { readEprj2 } from './easyeda/eprj2'
import { importEasyedaArchive, importEasyedaStdText, isEasyedaStd } from './easyeda/importStd'

export const BOARD_EXTENSIONS = ['kicad_pcb', 'PcbDoc', 'epro2', 'epro', 'epru', 'eprj', 'eprj2', 'eprj3', 'epcb2', 'json', 'zip', 'boardlab']

type ProjectManifest = { name?: string, format?: string, profile?: { pcbs?: Record<string, { title?: string } | undefined> } }

/** Projektbeschreibung von EasyEDA Pro (.eprj3, JSON mit „profile" und „format": „folder") – enthält keine Platinendaten. */
function easyedaProjectManifest(bytes: Uint8Array, head: string): ProjectManifest | null {
  if (!/^\s*\{/.test(head) || !/"(owner_uuid|cbb_project|profile)"/.test(head)) return null
  try {
    const j = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as ProjectManifest & Record<string, unknown>
    return j && typeof j === 'object' && j.profile && typeof j.profile === 'object' && ('pcbs' in j.profile || 'schematics' in j.profile) ? j : null
  } catch { return null }
}

export function importBoard(fileName: string, bytes: Uint8Array): Board {
  // UTF-8-BOM (EF BB BF) vorne abschneiden: BoardLab speichert Projekte mit BOM, andere Editoren tun es auch –
  // sonst erkennt die Formatprüfung am Dateianfang (latin1) die Datei nicht
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3)
  const name = fileName.replace(/\.(kicad_pcb|pcbdoc|boardlab|epro2?|epru|eprj[23]?|epcb2|json|zip)$/i, '')
  if (isAltiumPcbDoc(bytes)) return importAltiumPcbDoc(bytes, name)
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400))
  if (isZip(bytes)) return importEasyedaArchive(bytes, name)
  if (isEasyedaPro(head)) return importEasyedaPro(bytes, name)
  if (isSqlite(head)) {
    // Arbeitsdatei von EasyEDA Pro (.eprj/.eprj2): Datenbank mit verschlüsseltem Änderungsprotokoll (easyeda/eprj2.ts)
    let p: ReturnType<typeof readEprj2> | null = null, why = ''
    try { p = readEprj2(bytes) } catch (e) { why = (e as Error).message }
    if (p) return importEasyedaProText(p.text, name, { warnings: p.warnings })
    throw new Error(`Das ist die Arbeitsdatei von EasyEDA Pro (.eprj/.eprj2, eine Datenbank), sie ließ sich nicht lesen (${why}). Bitte in EasyEDA Pro über „Datei → Projekt speichern unter (lokal)" eine .epro2 erzeugen oder eine Sicherung aus dem Ordner „Dokumente\\EasyEDA-Pro\\projects\\<Projekt>_backup" öffnen.`)
  }
  const manifest = easyedaProjectManifest(bytes, head)
  if (manifest) {
    const pcbs = Object.values(manifest.profile?.pcbs ?? {}).map(p => p?.title).filter(Boolean)
    throw new Error(`Das ist nur die Projektbeschreibung eines EasyEDA-Pro-Projekts („${manifest.name ?? name}"${pcbs.length ? `, Platine: ${pcbs.join(', ')}` : ''}). Schaltplan und Platine liegen nicht in dieser Datei, sondern im Projektordner. Bitte die .eprj3 in der Desktop-App direkt aus dem Projektordner öffnen, die .epcb2 aus dessen Unterordner „pcb" wählen oder den ganzen Projektordner als Zip öffnen.`)
  }
  if (!isProject(head) && isEasyedaStd(head)) return importEasyedaStdText(new TextDecoder('utf-8').decode(bytes), name)
  if (isProject(head)) return loadProject(new TextDecoder('utf-8').decode(bytes))
  if (/^\s*\(kicad_pcb/.test(head)) return importKicadPcb(new TextDecoder('utf-8').decode(bytes), name)
  if (/^\|RECORD=/.test(head)) throw new Error('Das ist eine Altium-PcbDoc im ASCII-Format. Bitte in Altium als normale (binäre) PcbDoc speichern – ASCII wird noch nicht gelesen.')
  if (/^\s*\(kicad_sch|^\s*\(footprint|^\s*\(module/.test(head)) throw new Error('Das ist kein Platinenlayout. Bitte die .kicad_pcb-Datei öffnen.')
  throw new Error('Dieses Format wird noch nicht unterstützt. Aktuell: KiCad (.kicad_pcb), Altium (.PcbDoc) EasyEDA Pro (.epro2, .epro, .epru, .eprj3/.epcb2) und EasyEDA Standard (.json).')
}
