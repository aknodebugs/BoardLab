// Erkennt das Dateiformat am Inhalt und ruft den passenden Importer auf.
import type { Board } from './model'
import { importKicadPcb } from './kicad/importPcb'
import { importAltiumPcbDoc, isAltiumPcbDoc } from './altium/importPcbDoc'
import { isProject, loadProject } from './edit/project'
import { importEasyedaPro, importEasyedaProText, isEasyedaPro, isSqlite, isZip } from './easyeda/importPro'
import { readEprj2 } from './easyeda/eprj2'
import { importEasyedaStdText, isEasyedaStd, listEasyedaBoards } from './easyeda/importStd'
import { EAGLE_OLD, importEagleBrd, isEagleBinary, isEagleXml } from './eagle/importBrd'
import { importPads, isPadsAscii } from './pads/importPads'
import { importPcad, isPcadAscii, isPcadBinary, PCAD_BINARY } from './pcad/importPcad'
import { dropEmptyPours, dropUnusable, trimSpecs } from './import/usable'
import { archiveBoards, openArchive, type BoardItem } from './import/archive'

/** Endungen aller Dateien, die importBoard liest – für Dateidialoge und zum Kürzen von Dateinamen */
export const BOARD_EXTENSIONS = ['kicad_pcb', 'PcbDoc', 'brd', 'fbrd', 'asc', 'pcb', 'epro2', 'epro', 'epru', 'eprj', 'eprj2', 'eprj3', 'epcb2', 'json', 'zip', 'boardlab']
const EXT = new RegExp(`\\.(${BOARD_EXTENSIONS.join('|')})$`, 'i')
/** Dateiname ohne die Endung einer Platinendatei */
export const boardName = (file: string) => file.replace(EXT, '')

type ProjectManifest = { name?: string, format?: string, profile?: { pcbs?: Record<string, { title?: string } | undefined> } }

/** Projektbeschreibung von EasyEDA Pro (.eprj3, JSON mit „profile" und „format": „folder") – enthält keine Platinendaten. */
function easyedaProjectManifest(bytes: Uint8Array, head: string): ProjectManifest | null {
  if (!/^\s*\{/.test(head) || !/"(owner_uuid|cbb_project|profile)"/.test(head)) return null
  try {
    const j = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as ProjectManifest & Record<string, unknown>
    return j && typeof j === 'object' && j.profile && typeof j.profile === 'object' && ('pcbs' in j.profile || 'schematics' in j.profile) ? j : null
  } catch { return null }
}

/** Dateien, die neben der Platine liegen und dazugehören */
export interface SideFiles {
  /** KiCad-Projektdatei (.kicad_pro) mit Entwurfsregeln, Netzklassen und Textvariablen */
  project?: string
  /** KiCad-Datei mit eigenen Regeln (.kicad_dru); sie wird genannt, aber nicht ausgewertet */
  rules?: string
  /** EAGLE-Schaltplan (.sch) gleichen Namens: Nur dort stehen die Pinnamen */
  schematic?: string
  /** Welche Platine, wenn die Datei mehrere enthält. Zip-Archiv: Pfad im Archiv, Dateiname oder Name ohne Endung (siehe
   *  BoardChoice); EasyEDA-Projekt: Name oder Kennung der Platine (siehe listEasyedaBoards) */
  board?: string
}
/** Pfad oder Name der KiCad-Projektdatei zu einer Platine; leer bei anderen Formaten */
export const kicadProjectOf = (pcb: string) => /\.kicad_pcb$/i.test(pcb) ? pcb.replace(/\.kicad_pcb$/i, '.kicad_pro') : ''
/** Pfad oder Name der Datei mit eigenen Regeln zu einer KiCad-Platine; leer bei anderen Formaten */
export const kicadRulesOf = (pcb: string) => /\.kicad_pcb$/i.test(pcb) ? pcb.replace(/\.kicad_pcb$/i, '.kicad_dru') : ''
/** Pfad oder Name des Schaltplans zu einer EAGLE-Platine; leer bei anderen Formaten */
export const eagleSchematicOf = (brd: string) => /\.brd$/i.test(brd) ? brd.replace(/\.brd$/i, '.sch') : ''

/** Platinen einer Datei zur Auswahl: aus einem Zip-Archiv oder einem EasyEDA-Projekt; id ist die Angabe für SideFiles.board.
 *  Weniger als zwei Einträge: Es gibt nichts zu wählen. */
export function listBoards(fileName: string, bytes: Uint8Array): BoardItem[] {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3)
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400))
  if (isZip(bytes)) return archiveBoards(fileName, bytes, importBoard)
  if (!isSqlite(head) && !isEasyedaPro(head) && (isProject(head) || !isEasyedaStd(head))) return []
  return listEasyedaBoards(bytes).map(b => ({ id: b.id, name: b.title || 'ohne Namen', kind: 'EasyEDA', parts: b.parts }))
}

/** Liest eine Platine in jedem Format; Teile mit unbrauchbaren Maßen fallen weg und stehen in den Hinweisen (import/usable.ts). */
export const importBoard = (fileName: string, bytes: Uint8Array, side: SideFiles = {}): Board => dropEmptyPours(trimSpecs(dropUnusable(readBoard(fileName, bytes, side))))

const LOST = 'Bitte eine Sicherung öffnen.'
function readBoard(fileName: string, bytes: Uint8Array, side: SideFiles = {}): Board {
  // Bricht das Schreiben ab (Absturz, Server weg), bleibt eine leere Datei oder eine aus lauter Nullen zurück
  if (!bytes.length) throw new Error(`Die Datei ist leer (0 Byte). Vermutlich ist beim Schreiben etwas abgebrochen. ${LOST}`)
  if (!bytes[0] && !bytes[bytes.length - 1] && bytes.every(b => !b)) throw new Error(`Die Datei enthält nur Nullen, der Inhalt ist verloren. Vermutlich ist beim Schreiben etwas abgebrochen. ${LOST}`)
  // UTF-8-BOM (EF BB BF) vorne abschneiden: BoardLab speichert Projekte mit BOM, andere Editoren tun es auch –
  // sonst erkennt die Formatprüfung am Dateianfang (latin1) die Datei nicht
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3)
  const name = boardName(fileName)
  if (isAltiumPcbDoc(bytes)) return importAltiumPcbDoc(bytes, name)
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400))
  if (isZip(bytes) || head.startsWith('PK\x05\x06')) return openArchive(fileName, bytes, side, importBoard)
  if (/^(Rar!|7z\xbc\xaf)/.test(head)) throw new Error('RAR- und 7z-Archive liest BoardLab nicht. Bitte entpacken und die Platine direkt öffnen oder als Zip packen.')
  if (isEagleXml(new TextDecoder('latin1').decode(bytes.subarray(0, 4000)))) return importEagleBrd(new TextDecoder('utf-8').decode(bytes), name, side.schematic)
  if (/\.brd$/i.test(fileName) && isEagleBinary(bytes)) throw new Error(EAGLE_OLD)
  // PADS und P-CAD nennen ihre Zeichenkodierung erst in der Datei (wenn überhaupt): Der Import klärt sie selbst
  if (isPadsAscii(head)) return importPads(new TextDecoder('latin1').decode(bytes), name)
  if (isPcadBinary(head)) throw new Error(PCAD_BINARY)
  if (isPcadAscii(head)) return importPcad(new TextDecoder('latin1').decode(bytes), name)
  if (isEasyedaPro(head)) return importEasyedaPro(bytes, name, { pcb: side.board })
  if (isSqlite(head)) {
    // Arbeitsdatei von EasyEDA Pro (.eprj/.eprj2): Datenbank mit verschlüsseltem Änderungsprotokoll (easyeda/eprj2.ts)
    let p: ReturnType<typeof readEprj2> | null = null, why = ''
    try { p = readEprj2(bytes) } catch (e) { why = (e as Error).message }
    if (p) return importEasyedaProText(p.text, name, { warnings: p.warnings, pcb: side.board })
    throw new Error(`Das ist die Arbeitsdatei von EasyEDA Pro (.eprj/.eprj2, eine Datenbank), sie ließ sich nicht lesen (${why}). Bitte in EasyEDA Pro über „Datei → Projekt speichern unter (lokal)" eine .epro2 erzeugen oder eine Sicherung aus dem Ordner „Dokumente\\EasyEDA-Pro\\projects\\<Projekt>_backup" öffnen.`)
  }
  const manifest = easyedaProjectManifest(bytes, head)
  if (manifest) {
    const pcbs = Object.values(manifest.profile?.pcbs ?? {}).map(p => p?.title).filter(Boolean)
    throw new Error(`Das ist nur die Projektbeschreibung eines EasyEDA-Pro-Projekts („${manifest.name ?? name}"${pcbs.length ? `, Platine: ${pcbs.join(', ')}` : ''}). Schaltplan und Platine liegen nicht in dieser Datei, sondern im Projektordner. Bitte die .eprj3 in der Desktop-App direkt aus dem Projektordner öffnen, die .epcb2 aus dessen Unterordner „pcb" wählen oder den ganzen Projektordner als Zip öffnen.`)
  }
  if (!isProject(head) && isEasyedaStd(head)) return importEasyedaStdText(new TextDecoder('utf-8').decode(bytes), name, { pcb: side.board })
  if (isProject(head)) return loadProject(new TextDecoder('utf-8').decode(bytes))
  if (/^\s*\(kicad_pcb/.test(head)) return importKicadPcb(new TextDecoder('utf-8').decode(bytes), name, side)
  if (/^\|RECORD=/.test(head)) throw new Error('Das ist eine Altium-Textdatei, aber keine Platine. Bitte die .PcbDoc öffnen.')
  if (/^\s*\(kicad_sch|^\s*\(footprint|^\s*\(module/.test(head)) throw new Error('Das ist kein Platinenlayout. Bitte die .kicad_pcb-Datei öffnen.')
  if (/^PCBNEW-BOARD/.test(head)) throw new Error('Das ist eine Platine aus KiCad vor 2013 (altes .brd-Format). Bitte in einer neueren KiCad-Version öffnen und als .kicad_pcb speichern.')
  if (/\.f?brd$/i.test(fileName)) throw new Error('Diese .brd-Datei ist weder eine EAGLE- noch eine Fusion-Platine. Die Endung nutzen auch andere Programme (z. B. Allegro), deren Dateien BoardLab nicht liest.')
  throw new Error('Dieses Format wird noch nicht unterstützt. Aktuell: KiCad (.kicad_pcb), Altium (.PcbDoc), EAGLE (.brd ab Version 6), Fusion Electronics (.fbrd), EasyEDA Pro (.epro2, .epro, .epru, .eprj3/.epcb2), EasyEDA Standard (.json), PADS als Textdatei (.asc), P-CAD als Textdatei (.pcb) und Zip-Archive mit einer dieser Dateien.')
}
