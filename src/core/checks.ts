// Prüfungen auf Board-Ebene: Fertigbarkeit (JLCPCB-Richtwerte), Stromtragfähigkeit, Datenqualität.
import { isPin, withProps } from './model'
import type { Board, Footprint, Vec2 } from './model'
import { foil } from './current/barrel'
import { neededWidth, trackLoads, viaCurrent } from './current/ampacity'
import { viaPlatingOf } from './rules'
import { trackLen } from './edit/lengths'
import { mainsNets } from './safety/mains'
import { carriesPower } from './netNames'
import { runDrc, drcSummary, type DrcResult } from './drc'
import { stageFlow } from './design/spreadPaths'
import { layoutChecks } from './quality/layoutChecks'

export type Severity = 'error' | 'warn' | 'info' | 'ok'
export interface Finding {
  severity: Severity
  category: 'Fertigung' | 'Strom' | 'Thermik' | 'Daten' | 'Bauteile' | 'EMV' | 'Sicherheit' | 'Schaltung' | 'Layout'
  title: string
  detail: string
  at?: Vec2
  refs?: string[]
  /** Woher die Regel oder der Grenzwert stammt (Norm, Spezifikation, Datenblatt). */
  source?: string
  /** Sammelzeile einer Art der Regelprüfung (DrcKind): freigegeben wird über die einzelnen Verstöße */
  drc?: string
  /** gleichartige Befunde, die die Liste zu einer Zeile zusammenklappt (siehe checkList.ts) */
  group?: 'dfm' | 'width'
}
export interface NetStat {
  net: number; name: string
  /** schmalste Bahn in mm (Infinity ohne Bahn) */
  minWidth: number
  length: number; vias: number; pads: number
  /** was die schwächste Bahn dauerhaft trägt (A, IPC-2221, 10 K) – nicht immer die schmalste: Innenlagen und dünnes Kupfer tragen weniger */
  maxCurrent: number
  /** Breite, Lage und Stelle der schwächsten Bahn */
  weak?: { w: number; layer: string; at: Vec2 }
  /** Versorgungsnetz: am Namen erkannt oder mit dem Stromnetz verbunden */
  power: boolean
}

/**
 * IPC-2221 (Abschnitt 6.2, Bild 6-4): zulässiger Dauerstrom für gegebene Erwärmung. w, t in mm.
 * I = k·ΔT^0,44·A^0,725 mit A in mil², k = 0,048 außen und 0,024 innen – übliche Näherung an die Kurven der Norm
 * (nachgelesen: circuitcalculator.com, „PCB Trace Width Calculator"; docs.rs, pcb-toolkit). Bereich der Kurven: ipc2221Limits.
 */
export function ipc2221Current(w: number, t: number, dT = 10, outer = true): number {
  const areaMil2 = (w / 0.0254) * (t / 0.0254)
  return (outer ? 0.048 : 0.024) * Math.pow(dT, 0.44) * Math.pow(areaMil2, 0.725)
}
/**
 * Wo die Näherung der IPC-2221 nicht gilt (leer: alles im Bereich). Die Kurven reichen bis 35 A, 10,2 mm (400 mil) Breite,
 * 0,5 … 3 oz (17,5 … 105 µm) Kupfer und 10 … 100 K Erwärmung; daneben rechnet die Formel nur weiter.
 */
export function ipc2221Limits(I: number, w: number, t: number, dT: number): string[] {
  const out: string[] = [], n = (v: number, d: number) => String(+v.toFixed(d)).replace('.', ',')
  if (I > 35) out.push(`IPC-2221 reicht nur bis 35 A (hier ${n(I, 1)} A).`)
  if (w > 10.16 * 1.001) out.push(`IPC-2221 reicht nur bis 10,2 mm Breite (hier ${n(w, 1)} mm).`)
  if (t < 0.017 || t > 0.106) out.push(`IPC-2221 gilt für 17,5 bis 105 µm Kupfer (hier ${n(t * 1000, 1)} µm).`)
  if (dT > 100) out.push(`IPC-2221 reicht nur bis 100 K Erwärmung (hier ${n(dT, 0)} K).`)
  else if (dT > 0 && dT < 10 * 0.999) out.push(`Unter 10 K Erwärmung ist IPC-2221 nur hochgerechnet (hier ${n(dT, 1)} K).`)
  return out
}
/**
 * Erwärmung in K einer einzelnen Bahn auf einer Außenlage OHNE Kupferfläche darunter, nach den Messungen der IPC-2152 (2009).
 * Die Norm selbst hat nur Diagramme; ΔT = 215,3·I²·B^−1,15·D^−1,0 (B, D in mil) ist die Ausgleichsformel von D. Brooks und J. Adam,
 * „Trace Currents and Temperatures Revisited" (PCD&F, Juni 2015, Gl. 5), 1 oz = 1,35 mil. Messplatten: Polyimid, rund 1,6 mm.
 * Innenlagen hat die IPC-2152 ebenfalls gemessen: Die Ausgleichsformeln derselben Arbeit (Fassung April 2015, Tab. 3-1 und Anhang 6)
 * liegen dort bei 0,5 bis 2 oz um 10 bis 20 % niedriger – für Innenlagen ist der Wert also eine Obergrenze.
 */
export const ipc2152Rise = (I: number, w: number, t: number) => I > 0 && w > 0 && t > 0 ? 215.3 * I * I * Math.pow(w / 0.0254, -1.15) / (t / 0.0254) : 0
/** Benötigte Leiterbahnbreite (mm) für Strom I. */
export function ipc2221Width(I: number, t: number, dT = 10, outer = true): number {
  const areaMil2 = Math.pow(I / ((outer ? 0.048 : 0.024) * Math.pow(dT, 0.44)), 1 / 0.725)
  return areaMil2 / (t / 0.0254) * 0.0254
}


export function netStats(board: Board): NetStat[] {
  const mains = mainsNets(board)
  const stats: NetStat[] = board.nets.map((name, net) => ({ net, name, minWidth: Infinity, length: 0, vias: 0, pads: 0, maxCurrent: 0, power: carriesPower(name) || mains.has(net) }))
  const L = board.copperLayers
  for (const t of board.tracks) {
    const s = stats[t.net]; if (!s || !t.net) continue
    s.length += trackLen(t)
    if (t.w < s.minWidth) s.minWidth = t.w
    // schwächstes Stück über alle Lagen: 0,3 mm innen (17,5 µm) trägt weniger als 0,25 mm außen
    const cap = ipc2221Current(t.w, foil(board, t.layer), 10, t.layer === L[0] || t.layer === L[L.length - 1])
    if (!s.weak || cap < s.maxCurrent) { s.maxCurrent = cap; s.weak = { w: t.w, layer: t.layer, at: t.m ?? { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 } } }
  }
  for (const v of board.vias) if (stats[v.net]) stats[v.net].vias++
  for (const f of board.footprints) for (const p of f.pads) if (stats[p.net]) stats[p.net].pads++
  return stats.filter(s => s.net > 0)
}

/** Richtwert: Darunter lohnt bei einem Versorgungsnetz ohne Stromangabe der Blick (entspricht 0,3 mm auf 35 µm Kupfer außen) */
const ASK_BELOW = 1
const IPC_SRC = 'IPC-2221, Bild 6-4: I = k·ΔT^0,44·A^0,725, 10 K Erwärmung'
const de = (v: number, d = 2) => String(+v.toFixed(d)).replace('.', ',')
const list = (a: string[], n = 12) => a.slice(0, n).join(', ') + (a.length > n ? ` … (${a.length})` : '')
/** Teil ohne elektrische Aufgabe: Logo, Passermarke, Befestigungsloch, einzelner Stift ohne Netz */
const mechanical = (f: Footprint) => !!f.noBody || !!f.role || /MountingHole|Fiducial|Logo/i.test(f.lib) || (f.pads.filter(isPin).length < 2 && f.pads.every(p => !p.net))

export function runChecks(board: Board, drcResult?: DrcResult): Finding[] {
  withProps(board)
  const out: Finding[] = []
  for (const w of board.warnings) out.push({ severity: 'warn', category: 'Daten', title: 'Import-Hinweis', detail: w })

  // --- Regelprüfung (DRC): je Art eine Zeile, die Einzelstellen stehen im Schritt Layout ---
  const drc = drcResult ?? runDrc(board)
  for (const s of drcSummary(drc)) {
    const all = drc.violations.filter(v => v.kind === s.kind), first = all[0], n = all.length
    out.push({ severity: s.errors ? 'error' : 'warn', category: 'Fertigung', title: n === 1 ? s.label : s.label + ': ' + n + ' Stellen', detail: first.text + (n > 1 ? ' – und ' + (n - 1) + ' weitere. Alle Stellen zeigt der Schritt Layout unter „Regelprüfung".' : ''), at: first.at, drc: s.kind })
  }
  if (!drc.violations.length && drc.waived.length) out.push({ severity: 'info', category: 'Fertigung', title: `Regelprüfung: ${drc.waived.length} freigegeben`, detail: 'Ohne offene Befunde; alle übrigen Abweichungen sind einzeln freigegeben.' })
  else if (!drc.violations.length) out.push({ severity: 'ok', category: 'Fertigung', title: 'Regelprüfung ohne Befund', detail: 'Abstände, Breiten, Bohrungen, Restringe, Kanten, Lötstopp und Bestückungsdruck liegen innerhalb von ' + drc.fab.name + ' (Werte von ' + drc.fab.source + ', abgelesen ' + drc.fab.checked + ').' })

  // --- Platinengröße ---
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  const small = board.copperLayers.length > 2 ? 50 : 100
  if (w > small + 1e-3 || h > small + 1e-3) out.push({ severity: 'info', category: 'Fertigung', title: `Platine ${de(w, 1)} × ${de(h, 1)} mm`, detail: `Größer als ${small} × ${small} mm – der Kleinformat-Preis von JLCPCB für ${board.copperLayers.length > 2 ? 'mehr als 2 Lagen' : '1 bis 2 Lagen'} entfällt.`, source: 'Preisaktion von JLCPCB, 5 Stück: 1–2 Lagen bis 100 × 100 mm, ab 4 Lagen bis 50 × 50 mm (kann sich jederzeit ändern)' })

  // --- Stromtragfähigkeit der Versorgungsnetze ---
  // Mit Stromangabe wird gerechnet; ohne sie ist das Netz nicht geprüft, und das steht auch so da
  const needed = (l: { weak: number[]; current: number; flow?: Map<number, number> }) => { const by = new Map<string, number>(); for (const i of l.weak) { const y = board.tracks[i].layer; if (!by.has(y)) by.set(y, neededWidth(board, y, Math.max(...l.weak.filter(k => board.tracks[k].layer === y).map(k => l.flow?.get(k) ?? l.current)))) } return [...by].map(([y, w]) => `${de(w)} mm auf ${y}`).join(', ') }
  const loads = trackLoads(board, 10, undefined, stageFlow(board)?.flows), rated = new Set(loads.map(l => l.net)), stats = netStats(board)
  for (const l of loads) {
    const src = IPC_SRC + (l.from === 'net' ? '; Strom für das Netz eingegeben' : '; Strom aus der Netzklasse')
    if (l.level === 'weak') out.push({ severity: 'warn', category: 'Strom', title: `${l.name}: Leiterbahn zu schmal für ${de(l.current)} A`, detail: `${l.weak.length} Bahnstücke tragen den Netzstrom nicht, das schwächste (${de(l.minWidth)} mm) nur ${de(l.minCap)} A. Für ${de(l.current)} A braucht es mindestens ${needed(l)}. Angenommen ist, dass der ganze Strom durch jedes Stück fließt – die Verteilung zeigt „Strom & Wärme".`, at: l.at, source: src })
    if (l.weakVias.length) out.push({ severity: 'warn', category: 'Strom', title: `${l.name}: zu wenige Vias für ${de(l.current)} A`, detail: l.viaNet ? `${l.weakVias.length === 1 ? 'Ein Via führt' : `${l.weakVias.length} Vias führen`} im ungünstigsten Fall bis ${de(l.viaMax!.amps)} A und ${l.weakVias.length === 1 ? 'trägt' : 'tragen'} ab ${de(Math.min(...l.weakVias.map(i => viaCurrent(board.vias[i].drill, 10, viaPlatingOf(board).mm))))} A (Aufteilung im Kupfer gerechnet, Flächen geschätzt).` : `An ${l.weakVias.length} Vias tragen auch alle im Umkreis zusammen den Netzstrom nicht (ein Via: ${de(l.viaCap)} A).`, at: board.vias[l.weakVias[0]].at, source: src })
    if (l.viaLean?.length) { const w = l.viaLean.reduce((a, b) => b.amps / b.cap > a.amps / a.cap ? b : a); out.push({ severity: 'info', category: 'Strom', title: `${l.name}: ${l.viaLean.length === 1 ? 'Via' : `${l.viaLean.length} Vias`} ohne Reserve`, detail: `Im ungünstigsten Fall fließen bis ${de(w.amps)} A durch ein Via, das nach Tabelle ${de(w.cap)} A trägt. Gerechnet bleibt es bei rund ${de(w.rise, 0)} K, weil die Flächen es kühlen. Das gilt nur mit voller Hülsendicke: Bei dünnerer Beschichtung wird es deutlich wärmer. Weitere Vias daneben setzen.`, at: board.vias[w.i].at, source: src }) }
    if (l.area && !l.flow && (l.open!.tracks.length || l.open!.vias.length)) out.push({ severity: 'info', category: 'Strom', title: `${l.name}: nicht vollständig geprüft`, detail: `Die Leistungsfläche trägt den Strom; ${l.open!.tracks.length} Bahnen und ${l.open!.vias.length} Vias daneben trügen den vollen Strom nicht. Wie viel sie führen, zeigt „Strom & Wärme".` })
  }
  const blind: string[] = []
  for (const s of stats) {
    if (!s.power || s.pads < 2 || rated.has(s.net)) continue
    if (!s.weak || s.maxCurrent >= ASK_BELOW) { blind.push(s.name); continue }
    const area = board.zones.some(z => z.net === s.net && z.filled && !z.tear), inner = s.weak.layer !== board.copperLayers[0] && s.weak.layer !== board.copperLayers[board.copperLayers.length - 1]
    out.push({ severity: 'warn', group: 'width', category: 'Strom', title: `Versorgungsnetz ${s.name}: Engstelle ${de(s.weak.w)} mm`, detail: `Für das Netz ist kein Strom angegeben. Die schwächste Leiterbahn (${de(s.weak.w)} mm${inner ? ', Innenlage' : ''}) trägt dauerhaft nur rund ${de(s.maxCurrent)} A bei 10 K Erwärmung.${area ? ' Das Netz hat auch Kupferflächen; ist die Bahn nur ein Abzweig, fließt dort weniger.' : ''} Prüfen, ob das zum Laststrom passt.`, at: s.weak.at, source: IPC_SRC })
  }
  if (blind.length) out.push({ severity: 'info', category: 'Strom', title: `Strom nicht geprüft: ${blind.length} Versorgungsnetz${blind.length === 1 ? '' : 'e'} ohne Stromangabe`, detail: `${list(blind)}. Mit dem Dauerstrom des Netzes (Layout, „Strom je Leiterbahn") wird jede Bahn bewertet.` })

  // --- Leitungsführung und Lage: zulässig, aber schlecht ---
  out.push(...layoutChecks(board))

  // --- Bauteildaten ---
  const dup = new Map<string, number>()
  for (const f of board.footprints) if (f.ref && !f.ref.includes('*') && !mechanical(f)) dup.set(f.ref, (dup.get(f.ref) ?? 0) + 1)
  const dups = [...dup].filter(([, c]) => c > 1).map(([r]) => r)
  if (dups.length) out.push({ severity: 'error', category: 'Daten', title: 'Doppelte Bauteilbezeichner', detail: list(dups), refs: dups })
  const noNet = board.footprints.filter(f => !mechanical(f) && f.pads.filter(isPin).length >= 2 && f.pads.every(p => !p.net))
  if (noNet.length) out.push({ severity: 'warn', category: 'Daten', title: `${noNet.length} ${noNet.length === 1 ? 'Bauteil' : 'Bauteile'} ohne Netzanschluss`, detail: list(noNet.map(f => f.ref || '?')), refs: noNet.map(f => f.ref) })
  const dnp = board.footprints.filter(f => f.dnp)
  if (dnp.length) out.push({ severity: 'info', category: 'Daten', title: `${dnp.length} ${dnp.length === 1 ? 'Bauteil' : 'Bauteile'} als „nicht bestücken“ markiert`, detail: dnp.map(f => f.ref).join(', '), refs: dnp.map(f => f.ref) })

  return out
}
