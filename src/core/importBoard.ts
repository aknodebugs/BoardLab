// Erkennt das Dateiformat am Inhalt und ruft den passenden Importer auf.
import type { Board } from './model'
import { importKicadPcb } from './kicad/importPcb'
import { importAltiumPcbDoc, isAltiumPcbDoc } from './altium/importPcbDoc'
import { isProject, loadProject } from './edit/project'
import { importEasyedaPro, isEasyedaPro, isSqlite, isZip } from './easyeda/importPro'
import { importEasyedaArchive, importEasyedaStdText, isEasyedaStd } from './easyeda/importStd'

export const BOARD_EXTENSIONS = ['kicad_pcb', 'PcbDoc', 'epro2', 'epru', 'eprj', 'eprj2', 'eprj3', 'json', 'zip', 'boardlab']

export function importBoard(fileName: string, bytes: Uint8Array): Board {
  // UTF-8-BOM (EF BB BF) vorne abschneiden: BoardLab speichert Projekte mit BOM, andere Editoren tun es auch –
  // sonst erkennt die Formatprüfung am Dateianfang (latin1) die Datei nicht
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3)
  const name = fileName.replace(/\.(kicad_pcb|pcbdoc|boardlab|epro2|epru|eprj[23]?|json|zip)$/i, '')
  if (isAltiumPcbDoc(bytes)) return importAltiumPcbDoc(bytes, name)
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400))
  if (isZip(bytes)) return importEasyedaArchive(bytes, name)
  if (isEasyedaPro(head)) return importEasyedaPro(bytes, name)
  if (isSqlite(head)) throw new Error('Das ist die Arbeitsdatei von EasyEDA Pro (.eprj/.eprj2/.eprj3, eine Datenbank). Bitte in EasyEDA Pro über „Datei → Projekt speichern unter (lokal)" eine .epro2 erzeugen oder eine Sicherung aus dem Ordner „Dokumente\\EasyEDA-Pro\\projects\\<Projekt>_backup" öffnen.')
  if (!isProject(head) && isEasyedaStd(head)) return importEasyedaStdText(new TextDecoder('utf-8').decode(bytes), name)
  if (isProject(head)) return loadProject(new TextDecoder('utf-8').decode(bytes))
  if (/^\s*\(kicad_pcb/.test(head)) return importKicadPcb(new TextDecoder('utf-8').decode(bytes), name)
  if (/^\|RECORD=/.test(head)) throw new Error('Das ist eine Altium-PcbDoc im ASCII-Format. Bitte in Altium als normale (binäre) PcbDoc speichern – ASCII wird noch nicht gelesen.')
  if (/^\s*\(kicad_sch|^\s*\(footprint|^\s*\(module/.test(head)) throw new Error('Das ist kein Platinenlayout. Bitte die .kicad_pcb-Datei öffnen.')
  throw new Error('Dieses Format wird noch nicht unterstützt. Aktuell: KiCad (.kicad_pcb), Altium (.PcbDoc) EasyEDA Pro (.epro2, .epru) und EasyEDA Standard (.json).')
}
