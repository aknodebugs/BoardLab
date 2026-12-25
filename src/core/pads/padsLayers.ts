// PADS: Lagentabelle, Lagenaufbau und Fertigungsausgaben. Kupfer sind die Lagen 1 bis MAXIMUMLAYER, alles andere sind
// Zeichenlagen mit frei wählbarer Nummer; ihre Art steht in der Tabelle, ihre Seite ergibt sich aus der Zuordnung zu den
// Außenlagen, aus dem Namen oder der üblichen Nummer. Was auf Lack, Druck und Schablone wirklich erscheint, sagen die
// gespeicherten Fertigungsausgaben (CAM-Dokumente).
import type { Dielectric, StackupRef } from '../stackup'
import { matchStackup } from '../stackup'
import { INNER_CU, OUTER_CU, stackNames } from '../edit/layers'
import { kid, miscUnit, num, val, type Node, type PadsFile } from './padsFile'

export type SideCh = 'F' | 'B'
export type LayerKind = 'cu' | 'silk' | 'mask' | 'paste' | 'fab' | 'draw'
/** Fertigungsausgabe: Nummern der Lagen, von denen die jeweiligen Dinge gezeichnet werden */
export interface Plot {
  lines: Set<number>; text: Set<number>; copper: Set<number>; pads: Set<number>; vias: Set<number>
  ref: Set<number>; type: Set<number>; attr: Set<number>
  /** Umrisse der Bauteile auf der Ober- bzw. Unterseite, je Lage */
  outline: { F: Set<number>; B: Set<number> }
  /** Vergrößerung der Pads je Seite in mm */
  grow: number
  /** Bezeichner mit diesen Anfängen fehlen in der Ausgabe */
  skip: string[]
}
export interface PadsLayers {
  copper: string[]; copperThickness: Record<string, number>; thickness: number; stackup?: StackupRef
  /** Kupferlage zu einer Lagennummer */
  cu(level: number): string | undefined
  /** Nummer der untersten Kupferlage */
  bottom: number
  kind(level: number): { kind: LayerKind; side?: SideCh }
  /** Lage, auf der etwas in BoardLab liegt; level 0 (alle Lagen) → '' */
  name(level: number): string
  /** Gegenlage für Bauteile auf der Unterseite */
  flip(level: number): number
  /** Versorgungslagen, die nur als Negativ in der Datei stehen, mit ihren Netzen */
  planes: { layer: string; nets: string[] }[]
  /** Fertigungsausgaben für Druck, Lötstopp und Schablone je Seite, soweit die Datei welche nennt */
  plot: Record<'silk' | 'mask' | 'paste', Partial<Record<SideCh, Plot>>>
  /** Kupferlagen, deren Ausgabe freie Linien bzw. Texte ausdrücklich weglässt */
  noLines: Set<number>; noText: Set<number>
  warnings: string[]
}

const TYPE: Record<string, LayerKind> = { ROUTING: 'cu', ROUTE: 'cu', COMPONENT: 'cu', PLANE: 'cu', SILK_SCREEN: 'silk', SOLDER_MASK: 'mask', PASTE_MASK: 'paste', ASSEMBLY: 'fab', DRILL: 'draw', UNASSIGNED: 'draw' }
/** Übliche Nummern der Zeichenlagen (im 250-Lagen-Modus um 100 höher) */
const STD: Record<number, { kind: LayerKind; side?: SideCh }> = { 21: { kind: 'mask', side: 'F' }, 22: { kind: 'paste', side: 'B' }, 23: { kind: 'paste', side: 'F' }, 24: { kind: 'draw' }, 26: { kind: 'silk', side: 'F' }, 27: { kind: 'fab', side: 'F' }, 28: { kind: 'mask', side: 'B' }, 29: { kind: 'silk', side: 'B' }, 30: { kind: 'fab', side: 'B' } }
const STD_FLIP: Record<number, number> = { 21: 28, 28: 21, 22: 23, 23: 22, 26: 29, 29: 26, 27: 30, 30: 27 }
const TOP = /\b(top|primary|component side|oben|oberseite|front)\b/i, BOT = /\b(bot|bottom|secondary|solder side|unten|unterseite|back)\b/i
const sideOf = (n: string): SideCh | undefined => { const w = n.replace(/_/g, ' '); return TOP.test(w) !== BOT.test(w) ? (TOP.test(w) ? 'F' : 'B') : undefined }
const LAYER_OF: Record<LayerKind, string> = { cu: 'Cu', silk: 'SilkS', mask: 'Mask', paste: 'Paste', fab: 'Fab', draw: '' }
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const de = (v: number, n = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: n })

interface Row { no: number; name: string; type: string; plane: string; nets: string[]; diel: number; cu: number; er: number; prepreg: boolean; asc: Partial<Record<LayerKind, string>> }

export function readLayers(f: PadsFile): PadsLayers {
  const warnings: string[] = [], rows = new Map<number, Row>()
  const table = f.misc.find(n => /^LAYER\s+(DATA|PARENT|BASIC|MILS?|METRIC|INCH(ES)?)$/i.test(n.key)), u = miscUnit(table?.key.split(/\s+/)[1])
  for (const n of table?.kids ?? []) {
    const no = num(/^LAYER\s+(\d+)/.exec(n.key)?.[1], -1); if (no < 0) continue
    rows.set(no, {
      no, name: val(n, 'LAYER_NAME') ?? '', type: val(n, 'LAYER_TYPE') ?? '', plane: val(n, 'PLANE') ?? 'NONE', nets: n.kids.filter(k => k.key.startsWith('NET ')).map(k => k.key.slice(4).trim()),
      diel: num(val(n, 'LAYER_THICKNESS')) * u, cu: num(val(n, 'COPPER_THICKNESS')) * u, er: num(val(n, 'DIELECTRIC')), prepreg: val(n, 'PREPREG') === 'Y',
      asc: { silk: val(n, 'ASSOCIATED_SILK_SCREEN'), paste: val(n, 'ASSOCIATED_PASTE_MASK'), mask: val(n, 'ASSOCIATED_SOLDER_MASK'), fab: val(n, 'ASSOCIATED_ASSEMBLY') }
    })
  }

  // ---------- Kupferlagen ----------
  const max = num(f.params.get('MAXIMUMLAYER')?.[0])
  let nos = [...rows.values()].filter(r => r.no > 0 && (!max || r.no <= max) && (TYPE[r.type] === 'cu' || (r.plane !== 'NONE' && r.plane !== ''))).map(r => r.no).sort((a, b) => a - b)
  if (!nos.length) {
    let n = max
    if (!n) for (const r of f.routes) for (const p of r.pts) if (p.layer < 31 && p.layer > n) n = p.layer
    nos = Array.from({ length: Math.max(2, Math.min(64, n)) }, (_, i) => i + 1)
  }
  const copper = stackNames(nos.length), byNo = new Map(nos.map((n, i) => [n, copper[i]])), bottom = nos[nos.length - 1]
  const cu = (level: number) => byNo.get(level)

  // ---------- Art und Seite der Zeichenlagen ----------
  const byName = new Map([...rows.values()].filter(r => r.name).map(r => [r.name.toLowerCase(), r.no])), base = f.wide ? 100 : 0
  const at = (n: string | undefined) => n ? byName.get(n.toLowerCase()) : undefined
  const pairs = new Map<number, number>(), side = new Map<number, SideCh>()
  const pair = (a: number | undefined, b: number | undefined) => { if (a === undefined || b === undefined || a === b) return; pairs.set(a, b); pairs.set(b, a) }
  if (nos.length > 1) pair(nos[0], bottom)
  for (const k of ['silk', 'mask', 'paste', 'fab'] as const) {
    const t = at(rows.get(nos[0])?.asc[k]), b = nos.length > 1 ? at(rows.get(bottom)?.asc[k]) : undefined
    // Beiden Außenlagen dieselbe Lage zugeordnet (oder nur einer): dann sagt die Zuordnung nichts über die Seite
    if (t !== undefined && t !== b) side.set(t, 'F')
    if (b !== undefined && t !== b) side.set(b, 'B')
    if (t !== undefined && b !== undefined) pair(t, b)
  }
  // Ohne Lagentabelle: Bestückungsdruck ist dort, wo die Bezeichner der Bauteile stehen
  const print = new Map<number, SideCh>()
  if (!rows.size) {
    const most = (back: boolean) => { const n = new Map<number, number>(); for (const p of f.parts) if (p.mirror === back) for (const l of p.labels) if (l.vis === 'VALUE' && /^Ref/i.test(l.text) && l.level > 0 && !byNo.has(l.level) && !STD[l.level - base]) n.set(l.level, (n.get(l.level) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] }
    const t = most(false), b = most(true)
    if (t !== undefined && t !== b) { print.set(t, 'F'); side.set(t, 'F') }
    if (b !== undefined && t !== b) { print.set(b, 'B'); side.set(b, 'B') }
    if (print.size) { pair(t, b); warnings.push(`Die Datei nennt keine Lagentabelle. ${print.size > 1 ? `Die Lagen ${t} und ${b} gelten als Bestückungsdruck oben und unten` : `Lage ${t ?? b} gilt als Bestückungsdruck ${t !== undefined ? 'oben' : 'unten'}`}, weil dort die Bezeichner der Bauteile stehen.`) }
  }
  const kindOf = (level: number): LayerKind => {
    if (byNo.has(level)) return 'cu'
    const k = TYPE[rows.get(level)?.type ?? '']; if (k && k !== 'cu') return k
    return !rows.size ? (print.has(level) ? 'silk' : STD[level - base]?.kind ?? 'draw') : 'draw'
  }
  const kind = (level: number): { kind: LayerKind; side?: SideCh } => {
    const k = kindOf(level); if (k === 'cu') return { kind: k, side: level === nos[0] ? 'F' : level === bottom ? 'B' : undefined }
    const s = side.get(level) ?? sideOf(rows.get(level)?.name ?? '') ?? (STD[level - base]?.kind === k ? STD[level - base].side : undefined)
    return { kind: k, ...(s ? { side: s } : {}) }
  }
  const flip = (level: number): number => {
    const p = pairs.get(level); if (p !== undefined || byNo.has(level)) return p ?? level
    const n = rows.get(level)?.name ?? ''
    // Gegenstück mit gleichem Namen auf der anderen Seite („Solder Mask Top" ↔ „Solder Mask Bottom")
    for (const [a, b] of [['Top', 'Bottom'], ['Top', 'Bot'], ['Primary', 'Secondary']]) for (const [x, y] of [[a, b], [b, a]]) {
      const o = n && new RegExp(`\\b${x}\\b`, 'i').test(n) ? at(n.replace(new RegExp(`\\b${x}\\b`, 'i'), y)) : undefined
      if (o !== undefined && kindOf(o) === kindOf(level)) return o
    }
    const o = STD_FLIP[level - base]
    return o !== undefined && kindOf(o + base) === kindOf(level) && kindOf(level) !== 'draw' ? o + base : level
  }

  // ---------- Fertigungsausgaben ----------
  const plot: PadsLayers['plot'] = { silk: {}, mask: {}, paste: {} }, rank = new Map<Plot, number>(), noLines = new Set<number>(), noText = new Set<number>(), yesLines = new Set<number>(), yesText = new Set<number>()
  for (const d of kid(f.misc.find(n => /^CAM_SECTION/.test(n.key)), 'CAM_DOC_LIST')?.kids ?? []) {
    if (!d.key.startsWith('CAM_DOC_NAME')) continue
    const list = (k: string) => (val(d, k) ?? '').split(/\s+/), levels = list('DOC_LAYER_NUMBERS').map(v => num(v)), art = val(d, 'DOC_PLOT_TYPE') ?? '', fab = num(val(d, 'DOC_FABRICATION_LAYER_NUMBER'))
    const on = (k: string, yes = (v: string) => v !== 'None' && v !== 'N') => { const v = list(k); return new Set(levels.filter((l, i) => l > 0 && v[i] && yes(v[i]))) }
    if (art === 'Routing' && fab > 0) for (const l of levels) if (byNo.has(l)) { (on('DOC_LINES').has(l) ? yesLines : noLines).add(l); (on('DOC_TEXT').has(l) ? yesText : noText).add(l) }
    const target = art === 'Silkscreen' ? 'silk' : art === 'Solder_Mask' ? 'mask' : art === 'Paste_Mask' ? 'paste' : fab > 0 ? kind(fab).kind : undefined
    if (target !== 'silk' && target !== 'mask' && target !== 'paste') continue
    const outer = [levels.includes(nos[0]) && 'F', nos.length > 1 && levels.includes(bottom) && 'B'].filter(Boolean) as SideCh[], drawn = levels.map(l => kind(l)).filter(k => k.kind === target && k.side)
    const s = outer.length === 1 ? outer[0] : kind(fab).kind === target ? kind(fab).side : new Set(drawn.map(k => k.side)).size === 1 ? drawn[0].side : undefined
    if (!s) continue
    const lay = on('DOC_OUTLINE_LAYERS'), [ot, ob] = list('DOC_OUTLINES')
    const p: Plot = {
      lines: on('DOC_LINES'), text: on('DOC_TEXT'), copper: on('DOC_COPPER'), pads: on('DOC_PADS'), vias: on('DOC_VIAS'), ref: on('DOC_REFDES'), type: on('DOC_PARTTYPES'), attr: on('DOC_ATTRIBUTES'),
      outline: { F: ot && ot !== 'None' ? lay : new Set(), B: ob && ob !== 'None' ? lay : new Set() },
      // „Pads vergrößern um": das Maß gilt für die ganze Breite, je Seite also die Hälfte; immer in Datenbankeinheiten
      grow: num(val(d, 'DOC_PAD_OVERSIZE')) / 1.5e6 / 2, skip: (val(d, 'DOC_SUPRESS_PREFIXES') ?? '').replace(/"/g, '').split(',').map(x => x.trim()).filter(Boolean)
    }
    // mehrere Ausgaben für dieselbe Lage (Kontrollausdruck, Bestückungsplan): Die mit passender Fertigungslage gilt
    const r = (fab > 0 && kind(fab).kind === target ? 2 : 0) + (art === 'Custom' ? 0 : 1), old = plot[target][s]
    if (!old || r > rank.get(old)!) { plot[target][s] = p; rank.set(p, r) }
  }
  for (const l of yesLines) noLines.delete(l)
  for (const l of yesText) noText.delete(l)

  // ---------- Lagenaufbau ----------
  const cuT = nos.map(n => rows.get(n)?.cu ?? 0), diel = nos.slice(0, -1).map((n): Dielectric => { const r = rows.get(n); return { kind: r?.prepreg ? 'prepreg' : 'core', h: r4(r?.diel ?? 0), er: r && r.er >= 1.5 ? r.er : 4.5 } })
  const known = diel.length > 0 && diel.every(d => d.h > 0.01), near = (v: number, mil: number) => Math.abs(v - mil * 0.0254) < 2e-3
  // Vorgabewerte des Programms: 8 mil bei 1 mil Kupfer oder 10 mil bei 1,35 mil Kupfer. Stehen sie überall, hat niemand den Aufbau eingetragen.
  const untouched = known && diel.every(d => near(d.h, 8) || near(d.h, 10)) && cuT.every(t => t === 0 || near(t, 1) || near(t, 1.35))
  const sum = cuT.reduce((s, t) => s + t, 0) + diel.reduce((s, d) => s + d.h, 0), copperThickness: Record<string, number> = {}
  let thickness = 1.6, stackup: StackupRef | undefined
  copper.forEach((l, i) => { copperThickness[l] = known && !untouched && cuT[i] > 0.001 ? r4(cuT[i]) : i === 0 || i === copper.length - 1 ? OUTER_CU : INNER_CU })
  if (known && !untouched && sum >= 0.1 && sum < 10) {
    const nom = [0.4, 0.6, 0.8, 1, 1.2, 1.6, 2, 2.4, 3.2].find(n => Math.abs(n - sum) <= 0.05 * n)
    thickness = nom ?? Math.round(sum * 1000) / 1000
    stackup = matchStackup(copper.length, diel) ?? { id: 'pads', diel }
    if (cuT.every(t => near(t, 1) || near(t, 1.35))) warnings.push(`Die Kupferdicke steht in der Datei auf dem Vorgabewert von PADS (${de(cuT[0] * 1000, 0)} µm). Bitte prüfen: Strom- und Wärmewerte rechnen damit.`)
  } else warnings.push(untouched ? `Der Lagenaufbau steht in PADS auf den Vorgabewerten (zusammen ${de(sum)} mm). BoardLab nimmt 1,6 mm, 35 µm Kupfer und den üblichen Aufbau an. Die echten Werte bitte im Lagen-Dialog eintragen.` : 'Die Datei nennt keine Dicke für den Lagenaufbau. BoardLab nimmt 1,6 mm, 35 µm Kupfer und den üblichen Aufbau an.')

  return {
    copper, copperThickness, thickness, stackup, cu, bottom, kind, flip, plot, noLines, noText, warnings,
    name: level => { const c = cu(level); if (c) return c; if (!level) return ''; const k = kind(level); return k.kind === 'draw' ? (rows.get(level)?.type === 'DRILL' || (!rows.size && level === 24 + base) ? 'Dwgs.User' : 'Cmts.User') : `${k.side ?? 'F'}.${LAYER_OF[k.kind]}` },
    planes: nos.flatMap(n => { const r = rows.get(n); return r && !/^(NONE|MIXED)?$/.test(r.plane) ? [{ layer: byNo.get(n)!, nets: r.nets }] : [] })
  }
}
/** Angaben aus „ATTRIBUTE VALUES": je „PART R1", „PARTTYPE x", „DECAL y", „NET z" die Werte nach Namen */
export function readAttributes(misc: Node[]): Map<string, [string, string][]> {
  const out = new Map<string, [string, string][]>()
  for (const v of misc) if (/^ATTRIBUTE VALUES/.test(v.key)) for (const o of v.kids) {
    const l = out.get(o.key) ?? []; out.set(o.key, l)
    // Namen mit Leerzeichen stehen in Anführungszeichen, auch nur teilweise: DFT."Nail Number"
    for (const k of o.kids) { const m = /^((?:"[^"]*"|[^\s"])+)\s*(.*)$/.exec(k.key); if (m) l.push([m[1].replace(/"/g, ''), m[2].trim()]) }
  }
  return out
}
