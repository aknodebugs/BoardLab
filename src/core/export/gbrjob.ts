// Gerber-Jobdatei (.gbrjob, Ucamco „Gerber Job Format", JSON): beschreibt das Fertigungspaket als Ganzes –
// Plattengröße, Lagenzahl, Dicke, Entwurfsregeln, Zuordnung jeder Datei zu ihrer Funktion und den Lagenaufbau.
// Die Dateifunktion wird aus den X2-Attributen der Dateien selbst gelesen (%TF.FileFunction…% bzw. ; #@! TF.…).
import type { Board } from '../model'
import type { FabFile } from './gerber'
import { rulesOf } from '../rules'
import { stackupOf } from '../stackup'
import { INNER_CU, isInner, OUTER_CU } from '../edit/layers'
import { version } from '../../../package.json'

/** Programmversion in allen Fertigungsdateien, immer die aus package.json */
export const BOARDLAB_VERSION: string = version

export interface GbrJobOptions {
  date?: Date
  /** Oberfläche, z. B. „HAL SnPb", „HAL lead-free", „ENIG" – nur wenn bekannt */
  finish?: string
  revision?: string
}

/** ISO 8601 mit Zeitzone in Ortszeit, wie es X2 (TF.CreationDate) und die Jobdatei verlangen. */
export function isoDate(d: Date = new Date()): string {
  const p = (n: number) => String(Math.abs(n)).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(Math.trunc(off / 60))}:${p(off % 60)}`
}

/** Stabile GUID aus dem Platinennamen (gleiches Projekt → gleiche Kennung), Form 8-4-4-4-12. */
function guidOf(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193, h3 = 0x2545f491, h4 = 0x9e3779b9
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); h3 = Math.imul(h3 ^ c, 3266489909); h4 = Math.imul(h4 ^ c, 668265263)
  }
  const hex = [h1, h2, h3, h4].map(h => (h >>> 0).toString(16).padStart(8, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** Dateifunktion und Polarität aus den X2-Attributen einer Gerber- oder Excellon-Datei. */
export function fileAttributes(content: string): { fileFunction: string; polarity: string } | null {
  const head = content.slice(0, 2000)
  const ff = head.match(/%TF\.FileFunction,([^*]+)\*%/) ?? head.match(/#@! TF\.FileFunction,([^\r\n*]+)/)
  if (!ff) return null
  const pol = head.match(/%TF\.FilePolarity,([^*]+)\*%/)
  return { fileFunction: ff[1].trim(), polarity: pol ? pol[1].trim() : 'Positive' }
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4

export function exportGbrJob(board: Board, files: FabFile[], opts: GbrJobOptions = {}): string {
  const rules = rulesOf(board)
  const L = board.copperLayers
  const cu = (l: string) => board.copperThickness[l] ?? (isInner(l) ? INNER_CU : OUTER_CU)
  const has = (re: RegExp) => files.some(f => { const a = fileAttributes(f.content); return !!a && re.test(a.fileFunction) })

  const designRule = (layers: string) => ({
    Layers: layers,
    PadToPad: r4(rules.clearance), PadToTrack: r4(rules.clearance), TrackToTrack: r4(rules.clearance),
    MinLineWidth: r4(rules.trackWidth), TrackToRegion: r4(rules.clearance), RegionToRegion: r4(rules.clearance)
  })

  // Lagenaufbau von oben nach unten
  const st = stackupOf(board)
  const stack: Record<string, unknown>[] = []
  if (has(/^Legend,Top/)) stack.push({ Type: 'Legend', Name: 'Top Silk Screen' })
  if (has(/^Soldermask,Top/)) stack.push({ Type: 'SolderMask', Thickness: 0.01, Name: 'Top Solder Mask' })
  L.forEach((l, i) => {
    stack.push({ Type: 'Copper', Thickness: r4(cu(l)), Name: l })
    const d = st.diel[i]
    if (i < L.length - 1 && d) stack.push({ Type: 'Dielectric', Thickness: r4(d.h), Material: d.material && d.material !== 'Kern' ? d.material : 'FR4', DielectricConstant: d.er, Name: `${l}/${L[i + 1]}`, Notes: `Type: ${d.kind}${st.assumed ? ' (assumed)' : ''}` })
  })
  if (has(/^Soldermask,Bot/)) stack.push({ Type: 'SolderMask', Thickness: 0.01, Name: 'Bottom Solder Mask' })
  if (has(/^Legend,Bot/)) stack.push({ Type: 'Legend', Name: 'Bottom Silk Screen' })

  const general: Record<string, unknown> = {
    ProjectId: { Name: board.name, GUID: guidOf(board.name), Revision: opts.revision ?? 'rev?' },
    Size: { X: r4(board.bbox.maxX - board.bbox.minX), Y: r4(board.bbox.maxY - board.bbox.minY) },
    LayerNumber: L.length,
    BoardThickness: r4(board.thickness)
  }
  if (opts.finish) general.Finish = opts.finish

  const job = {
    Header: {
      GenerationSoftware: { Vendor: 'BoardLab', Application: 'BoardLab', Version: BOARDLAB_VERSION },
      CreationDate: isoDate(opts.date)
    },
    GeneralSpecs: general,
    DesignRules: L.length > 2 ? [designRule('Outer'), designRule('Inner')] : [designRule('Outer')],
    FilesAttributes: files.flatMap(f => {
      const a = fileAttributes(f.content)
      return a ? [{ Path: f.name, FileFunction: a.fileFunction, FilePolarity: a.polarity }] : []
    }),
    MaterialStackup: stack
  }
  return JSON.stringify(job, null, 2) + '\n'
}
