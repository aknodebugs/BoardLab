// EasyEDA Pro, älteres Projektformat („V2"): als .epro ein Zip mit project.json und je Dokument einer Datei
// (SHEET/<Schaltplan>/<Blatt>.esch, SYMBOL/*.esym, FOOTPRINT/*.efoo, PCB/*.epcb, dazu POUR und FONT), als .eprj dieselben
// Dokumente in einer Datenbank (eprj2.ts). Jede Zeile ist ein JSON-Array ["TYP", Kennung, Feld, Feld, …] mit fester
// Reihenfolge der Felder. Hier werden die Zeilen in die Datensätze der neueren .epru übersetzt (gleiche Namen wie dort),
// damit Platinen-, Schaltplan- und Footprint-Import für beide Formate derselbe ist. Die Reihenfolge der Felder ist durch
// Vergleich desselben Projekts, einmal als .epro und einmal als .epro2 gespeichert (EasyEDA Pro 2.2/4.1), und an den
// mitgelieferten Beispielprojekten des Programms ermittelt.
// Unterschied zur .epru: Im Schaltplan und in Symbolen zeigt y nach oben (in der .epru nach unten).
import { strFromU8 } from 'fflate'
import type { Doc, Obj, Rec } from './importPro'
import { lostNote, type Lost } from './parts'

const num = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }
const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''

function rows(text: string, lost: Lost): unknown[][] {
  const out: unknown[][] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    try { const r = JSON.parse(line) as unknown; if (Array.isArray(r) && typeof r[0] === 'string') out.push(r) } catch { lost.n++ }
  }
  return out
}

/** Linienstil-Tabelle eines Dokuments: Kennung → Füllung */
function styles(rs: unknown[][]): Map<string, Rec> {
  const m = new Map<string, Rec>()
  for (const r of rs) if (r[0] === 'LINESTYLE') m.set(str(r[1]), { strokeColor: r[2] ?? null, strokeStyle: r[3] ?? null, fillColor: r[4] ?? null, strokeWidth: r[5] ?? null })
  return m
}

const ATTR_KEY: Record<string, string> = { NAME: 'Pin Name', NUMBER: 'Pin Number' }

/** Zeilen eines Schaltplanblatts oder Symbols → Datensätze wie in der .epru (y bleibt nach oben, Marke yAxisDirection). */
function schObjs(rs: unknown[][]): Obj[] {
  const st = styles(rs)
  const S = (id: unknown) => st.get(str(id)) ?? {}
  // Schriftstile: Größe und Bezugspunkt (senkrecht 0 oben, 1 Mitte, 2 unten; waagerecht 0 links, 1 Mitte, 2 rechts)
  const fs = new Map(rs.filter(r => r[0] === 'FONTSTYLE').map(r => [str(r[1]), { ...(num(r[5]) > 0 ? { fontSize: num(r[5]) } : {}), ...(r[10] !== null && r[10] !== undefined ? { align: `${['LEFT', 'CENTER', 'RIGHT'][num(r[11])] ?? 'LEFT'}_${['TOP', 'MIDDLE', 'BOTTOM'][num(r[10], 2)] ?? 'BOTTOM'}` } : {}) }]))
  const canvas = rs.find(r => r[0] === 'CANVAS')
  const out: Obj[] = [{ type: 'CANVAS', id: 'CANVAS', d: { yAxisDirection: 'up', originX: num(canvas?.[1]), originY: num(canvas?.[2]) } }]
  let part = ''
  for (const r of rs) {
    const t = str(r[0]), id = str(r[1])
    const push = (d: Rec, type = t) => out.push({ type, id, d: { partId: part, ...d } })
    switch (t) {
      case 'PART': part = id; out.push({ type: 'PART', id, d: { ...(r[2] as Rec ?? {}), title: id } }); break
      case 'COMPONENT': out.push({ type: t, id, d: { partId: str(r[2]), x: num(r[3]), y: num(r[4]), rotation: num(r[5]), isMirror: !!r[6], attrs: (r[7] ?? {}) as Rec } }); break
      case 'ATTR': {
        // ausgeblendeter Netzname am Draht ist in der .epro nur der abgeleitete Name (z. B. vom Massesymbol) – die .epru lässt ihn leer
        const key = ATTR_KEY[str(r[3])] ?? str(r[3]), hiddenNet = key === 'NET' && !r[6]
        out.push({ type: t, id, d: { parentId: str(r[2]), key, value: r[4] === null || hiddenNet ? '' : str(r[4]), keyVisible: !!r[5], valueVisible: !!r[6], x: r[7] ?? null, y: r[8] ?? null, rotation: num(r[9]) } })
        break
      }
      case 'PIN': push({ display: r[2] !== 0, x: num(r[4]), y: num(r[5]), length: num(r[6]), rotation: num(r[7]) }); break
      case 'RECT': push({ dotX1: num(r[2]), dotY1: num(r[3]), dotX2: num(r[4]), dotY2: num(r[5]), radiusX: num(r[6]), radiusY: num(r[7]), rotation: num(r[8]), ...S(r[9]) }); break
      case 'CIRCLE': push({ centerX: num(r[2]), centerY: num(r[3]), radius: num(r[4]), ...S(r[5]) }); break
      case 'ELLIPSE': push({ centerX: num(r[2]), centerY: num(r[3]), radiusX: num(r[4]), radiusY: num(r[5]), rotation: num(r[6]), ...S(r[7]) }); break
      case 'ARC': push({ startX: num(r[2]), startY: num(r[3]), referX: num(r[4]), referY: num(r[5]), endX: num(r[6]), endY: num(r[7]), ...S(r[8]) }); break
      case 'POLY': push({ points: Array.isArray(r[2]) ? r[2] : [], closed: !!r[3], ...S(r[4]) }); break
      case 'BEZIER': { const p = Array.isArray(r[2]) ? r[2] as number[] : []; const pts: Rec[] = []; for (let i = 0; i + 1 < p.length; i += 2) pts.push({ x: p[i], y: p[i + 1] }); push({ points: pts, ...S(r[3]) }); break }
      case 'TEXT': push({ x: num(r[2]), y: num(r[3]), rotation: num(r[4]), value: str(r[5]), ...(fs.get(str(r[6])) ?? {}) }); break
      case 'WIRE': {
        // ein Draht kann aus mehreren Linienzügen bestehen; in der .epru je Strecke ein LINE mit lineGroup = Draht
        out.push({ type: 'WIRE', id, d: {} })
        let k = 0
        for (const pl of Array.isArray(r[2]) ? r[2] as unknown[] : []) {
          const p = Array.isArray(pl) ? pl.map(v => num(v)) : []
          for (let i = 0; i + 3 < p.length; i += 2) out.push({ type: 'LINE', id: `${id}~${k++}`, d: { lineGroup: id, startX: p[i], startY: p[i + 1], endX: p[i + 2], endY: p[i + 3] } })
        }
        break
      }
      case 'BUS': case 'BUSENTRY': case 'TABLE': case 'OBJ': out.push({ type: t, id, d: {} }); break
      default: break // Kopf, Stile, Leinwand
    }
  }
  // Angaben an einem Pin des platzierten Bauteils (z. B. „nicht angeschlossen"): Eltern-Kennung ist Bauteil + Pin ohne
  // Trenner („e2e0"), in der .epru „<Bauteil>-<Pin>"
  const ids = new Set(out.map(o => o.id)), comps = out.filter(o => o.type === 'COMPONENT').map(o => o.id)
  for (const o of out) {
    const p = str(o.d.parentId)
    if (o.type !== 'ATTR' || !p || ids.has(p)) continue
    const c = comps.find(c => p.startsWith(c) && /^e\d+$/.test(p.slice(c.length)))
    if (c) o.d.parentId = c + '-' + p.slice(c.length)
  }
  return out
}

// ---------- Platine und Footprint ----------

const key = (...v: unknown[]) => JSON.stringify(v)
const PAD_KIND: Record<string, string> = { '0': 'NORMAL', '1': 'TEST', '2': 'MARKER' }, VIA_KIND: Record<string, string> = { '0': 'NORMAL', '1': 'BLIND', '2': 'SUTURE' }
/** Anschluss an Kupferflächen: 0 = Wärmestege, 1 = voll (Vergleich mit den von EasyEDA selbst umgewandelten Dateien) */
const CONNECT: Record<string, string> = { '0': 'DIVERGENCE', '1': 'DIRECT', '2': 'NON_CONNECT' }
const kindOf = (m: Record<string, string>, v: unknown) => m[str(v)] ?? str(v)

/** Entwurfsregeln: Die Nummer steht für die Art, die Werte folgen in fester Reihenfolge (alle in mil) */
const RULE_KIND: Record<string, string> = { '1': 'SAFE', '2': 'OTHER', '3': 'TRACK', '4': 'BLIND', '5': 'RADIUS', '6': 'PLANE', '7': 'COPPER', '8': 'PASTE', '9': 'SOLDER', '10': 'DIFFER_ENTAIL', '11': 'NET_LENGTH_TOLERANCE', '12': 'AUTO_ROUTER' }
function ruleContext(kind: string, v: unknown[]): Rec {
  const n = (i: number) => num(v[i]), pad = (i: number): Rec => ({ content: [{ connType: kindOf(CONNECT, v[i]), spoSpac: n(i + 1), spoWidth: n(i + 2), spoAng: n(i + 3) }] })
  switch (kind) {
    case 'SAFE': {
      // Abstandstabelle: Zeile 0 ist Leiterbahn, die Platinenkante stand anfangs in der letzten, später in der neunten Zeile
      const m = Array.isArray(v[1]) && Array.isArray(v[1][0]) ? v[1] as unknown[] : v.slice(1), rows = m.filter(Array.isArray) as unknown[][], edge = rows[rows.length >= 10 ? 8 : rows.length - 1] ?? []
      const content: number[][] = Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, () => 0))
      content[0][0] = num(rows[0]?.[0]); content[11] = content[11].map((_, i) => num(edge[Math.min(i, edge.length - 1)]))
      return { safeSpacing: [{ layerId: 1, content }] }
    }
    case 'TRACK': return { track: { content: [{ layerId: 1, stroMin: n(1), stroDef: n(2), stroMax: n(3) }] } }
    case 'RADIUS': return { minRadius: n(1), defRadius: n(2), maxRadius: n(3), minInner: n(4), defInner: n(5), maxInner: n(6) }
    // Kupferfläche: Abstand zu anderem Kupfer, zur Platinenkante, dann Anschluss einlagiger und mehrlagiger Pads
    case 'COPPER': return { copperClearance: n(1), edgeClearance: n(2), sglPad: pad(3), mulPad: pad(8) }
    case 'PLANE': return { copperClearance: n(1), edgeClearance: n(2), mulPad: pad(3) }
    case 'PASTE': return { padTopExpan: n(1), padBotExpan: n(2) }
    case 'SOLDER': return { padTopExpan: n(1), padBotExpan: n(2), viaTopExpan: n(3), viaBotExpan: n(4) }
    case 'DIFFER_ENTAIL': return { stroWidth: { content: [{ layerId: 1, stroMin: n(1), stroDef: n(2), stroMax: n(3) }] }, spacing: { content: [{ layerId: 1, spacMin: n(4), spacDef: n(5) }] }, differPairLenTolerMax: n(7) }
    default: return { values: v }
  }
}

/** Zeilen einer Platine oder eines Footprints → Datensätze wie in der .epru (Maße in mil, gleiche Achsen). */
function boardObjs(rs: unknown[][]): Obj[] {
  const out: Obj[] = []
  let stack = 0
  for (const r of rs) {
    const t = str(r[0]), id = str(r[1]), push = (d: Rec, k = id) => out.push({ type: t, id: k, d })
    const text = (i: number): Rec => ({ fontFamily: str(r[i]), fontSize: num(r[i + 1], 45), strokeWidth: num(r[i + 2], 6), bold: !!r[i + 3], italic: !!r[i + 4], origin: r[i + 5] ?? 3, angle: num(r[i + 6]), reverse: !!r[i + 7], expansion: num(r[i + 8]), mirror: !!r[i + 9] })
    switch (t) {
      case 'CANVAS': push({ originX: num(r[1]), originY: num(r[2]) }, 'CANVAS'); break
      // Zustand der Lage: 1 = benutzt, 2 = sichtbar
      case 'LAYER': push({ layerId: num(r[1]), layerType: str(r[2]), layerName: str(r[3]), use: (num(r[4], 1) & 1) === 1 }, key('LAYER', num(r[1]))); break
      case 'LAYER_PHYS': push({ material: str(r[2]), thickness: num(r[3]), permittivity: num(r[4]), zIndex: stack++ }, key('LAYER_PHYS', num(r[1]))); break
      case 'NET': push({ differentialName: str(r[5]), isPositiveNet: !!r[6], equalLengthGroupName: str(r[7]) }, key('NET', id)); break
      case 'RULE': { const kind = RULE_KIND[id]; if (kind) push({ ruleState: r[3] ? 'DEFAULT' : 'NORMAL', ruleContext: ruleContext(kind, Array.isArray(r[4]) ? r[4] as unknown[] : []) }, key('RULE', kind, str(r[2]))); break }
      case 'RULE_SELECTOR': push({ ruleOrder: num(r[2]), ruleKeyValue: Object.fromEntries(Object.entries((r[3] ?? {}) as Rec).map(([k, v]) => [RULE_KIND[k] ?? k, v])) }, key('RULE_SELECTOR', r[1])); break
      case 'COMPONENT': push({ layerId: num(r[3]), x: num(r[4]), y: num(r[5]), angle: num(r[6]), attrs: (r[7] ?? {}) as Rec }); break
      case 'PAD_NET': push({ padNet: str(r[3]) }, key('PAD_NET', id, str(r[2]), str(r[4]))); break
      case 'PAD': {
        const hole = Array.isArray(r[9]) ? r[9] as unknown[] : null, dp = Array.isArray(r[10]) ? r[10] as unknown[] : [], kind = str(dp[0])
        const defaultPad: Rec = kind === 'POLYGON' || kind === 'POLY' ? { padType: 'POLYGON', path: dp[1] } : { padType: kind, width: num(dp[1]), height: num(dp[2]), radius: num(dp[3]) }
        push({
          netName: str(r[3]), layerId: num(r[4]), num: str(r[5]), centerX: num(r[6]), centerY: num(r[7]), padAngle: num(r[8]), hole: hole ? { holeType: str(hole[0]), width: num(hole[1]), height: num(hole[2]) } : null, defaultPad,
          specialPad: Array.isArray(r[11]) ? r[11] : [], padOffsetX: num(r[12]), padOffsetY: num(r[13]), relativeAngle: num(r[14]), plated: r[15] !== 0 && r[15] !== false, padType: kindOf(PAD_KIND, r[16]),
          topSolderExpansion: r[17] ?? null, bottomSolderExpansion: r[18] ?? null, topPasteExpansion: r[19] ?? null, bottomPasteExpansion: r[20] ?? null,
          connectMode: r[22] === null || r[22] === undefined ? null : kindOf(CONNECT, r[22]), spokeSpace: r[23] ?? null, spokeWidth: r[24] ?? null, unusedInnerLayers: Array.isArray(r[26]) ? r[26] : []
        })
        break
      }
      case 'VIA': push({ netName: str(r[3]), ruleName: str(r[4]), centerX: num(r[5]), centerY: num(r[6]), holeDiameter: num(r[7]), viaDiameter: num(r[8]), viaType: kindOf(VIA_KIND, r[9]), topSolderExpansion: r[10] ?? null, bottomSolderExpansion: r[11] ?? null, unusedInnerLayers: Array.isArray(r[13]) ? r[13] : [] }); break
      case 'LINE': push({ netName: str(r[3]), layerId: num(r[4]), startX: num(r[5]), startY: num(r[6]), endX: num(r[7]), endY: num(r[8]), width: num(r[9]) }); break
      case 'ARC': push({ netName: str(r[3]), layerId: num(r[4]), startX: num(r[5]), startY: num(r[6]), endX: num(r[7]), endY: num(r[8]), arcAngle: num(r[9]), width: num(r[10]) }); break
      case 'POLY': push({ netName: str(r[3]), layerId: num(r[4]), width: num(r[5]), path: r[6] }); break
      case 'FILL': push({ netName: str(r[3]), layerId: num(r[4]), width: num(r[5]), path: r[7] }); break
      case 'POUR': { const k = Array.isArray(r[9]) ? r[9] as unknown[] : []; push({ netName: str(r[3]), layerId: num(r[4]), width: num(r[5]), name: str(r[6]), order: num(r[7]), path: r[8], pourType: { pourType: str(k[0]) || 'SOLID', fineness: num(k[1]) }, keepIsland: !!r[10] }); break }
      case 'REGION': push({ layerId: num(r[3]), width: num(r[4]), prohibitType: Array.isArray(r[5]) ? r[5] : [], path: r[6] }); break
      case 'TEARDROP': push({ netName: str(r[2]), layerId: num(r[3]), path: r[4] }); break
      case 'IMAGE': push({ layerId: num(r[3]), startX: num(r[4]), startY: num(r[5]), width: num(r[6]), height: num(r[7]), angle: num(r[8]), mirror: !!r[9], path: r[10] }); break
      case 'STRING': push({ layerId: num(r[3]), x: num(r[4]), y: num(r[5]), text: str(r[6]), ...text(7) }); break
      case 'ATTR': push({ parentId: str(r[3]), layerId: num(r[4]), x: r[5] ?? null, y: r[6] ?? null, key: str(r[7]), value: r[8] === null ? '' : str(r[8]), keyVisible: !!r[9], valueVisible: !!r[10], ...text(11) }); break
      case 'DIMENSION': push({ type: str(r[2]), layerId: num(r[3]), unit: str(r[4]), strokeWidth: num(r[5]), precision: num(r[6]), coords: r[8] }); break
      case 'OBJ': push({}); break
      default: break // Kopf, Rasterfelder, Nutzen, Gehäuse
    }
  }
  // Der Text einer Bemaßung ist hier ein Attribut mit deren Kennung, in der .epru steckt er im Datensatz
  for (const o of out) if (o.type === 'DIMENSION') {
    const i = out.findIndex(a => a.type === 'ATTR' && str(a.d.parentId) === o.id); if (i < 0) continue
    o.d.text = out[i].d; out.splice(i, 1)
  }
  return out
}
/** Gegossene Füllungen und Schrift-Umrisse, die neben der Platine liegen */
function pouredObjs(rs: unknown[][]): Obj[] {
  const m = new Map<string, Rec[]>()
  for (const r of rs) if (r[0] === 'POURED') { const k = str(r[2]), l = m.get(k) ?? []; l.push({ strokeWidth: num(r[3]), fill: !!r[4], path: r[5] }); m.set(k, l) }
  return [...m].map(([k, pourFill]) => ({ type: 'POURED', id: key('POURED', k), d: { pourFill } }))
}
const fontObjs = (rs: unknown[][]): Obj[] => rs.filter(r => r[0] === 'FONT').map(r => ({ type: 'FONT', id: key(str(r[1]), str(r[2]), num(r[3]), num(r[4]), r[5] ? 1 : 0, r[6] ? 1 : 0, r[7] ? 1 : 0, num(r[8])), d: { width: num(r[9]), height: num(r[10]), path: r[11] } }))

// ---------- Projekt ----------

/** Ein Projekt im alten Format, unabhängig davon, ob es als Zip oder als Datenbank vorliegt */
export interface V2Project {
  title: string
  devices: { uuid: string; title: string; attributes: Rec }[]
  symbols: { uuid: string; title: string; kind?: number; text: string }[]
  footprints: { uuid: string; title: string; text: string }[]
  schematics: { uuid: string; title: string }[]
  sheets: { uuid: string; schematic: string; title: string; order: number; text: string }[]
  /** poured, fonts: Zeilen der gegossenen Flächen und der Schriftumrisse */
  pcbs: { uuid: string; title: string; text: string; poured: string; fonts: string }[]
  /** welcher Schaltplan zu welcher Platine gehört */
  boards: { name: string; schematic: string; pcb: string }[]
}

export function docsOfV2(p: V2Project, lost: Lost = { n: 0 }): Doc[] {
  const docs: Doc[] = [], meta = (d: Rec): Obj => ({ type: 'META', id: 'META', d }), headOf = (rs: unknown[][]) => (rs.find(r => r[0] === 'HEAD')?.[1] ?? {}) as Rec
  for (const d of p.devices) docs.push({ docType: 'DEVICE', uuid: d.uuid, objs: [meta({ title: d.title, attributes: d.attributes })] })
  for (const s of p.symbols) { const rs = rows(s.text, lost); docs.push({ docType: 'SYMBOL', uuid: s.uuid, objs: [meta({ title: s.title || s.uuid, docType: num(s.kind ?? headOf(rs).symbolType, 2) }), ...schObjs(rs)] }) }
  for (const f of p.footprints) { const rs = rows(f.text, lost); docs.push({ docType: 'FOOTPRINT', uuid: f.uuid, objs: [meta({ title: f.title || str(headOf(rs).title) || f.uuid }), ...boardObjs(rs)] }) }
  for (const s of p.schematics) docs.push({ docType: 'SCH', uuid: s.uuid, objs: [meta({ title: s.title, board: p.boards.find(b => b.schematic === s.uuid)?.name ?? '' })] })
  for (const s of p.sheets) docs.push({ docType: 'SCH_PAGE', uuid: s.uuid, objs: [meta({ title: s.title, schematic: s.schematic, zIndex: s.order }), ...schObjs(rows(s.text, lost))] })
  const fonts: Obj[] = []
  for (const b of p.pcbs) {
    docs.push({ docType: 'PCB', uuid: b.uuid, objs: [meta({ title: b.title, board: p.boards.find(x => x.pcb === b.uuid)?.name ?? '' }), ...boardObjs(rows(b.text, lost)), ...pouredObjs(rows(b.poured, lost))] })
    fonts.push(...fontObjs(rows(b.fonts, lost)))
  }
  if (fonts.length) docs.push({ docType: 'FONT', uuid: 'FONT', objs: fonts })
  return docs
}
/** Dokumente als Text im Format der .epru – so lesen alle Wege dasselbe */
export const docsToEpru = (docs: Doc[]): string => docs.flatMap(d => [`${JSON.stringify({ type: 'DOCHEAD' })}||${JSON.stringify({ docType: d.docType, uuid: d.uuid })}|`, ...d.objs.map(o => `${JSON.stringify({ type: o.type, id: o.id })}||${JSON.stringify(o.d)}|`)]).join('\n')

export interface EproV2 { docs: Doc[]; title: string; sheetTitles: Record<string, { title?: string; zIndex?: number }>; hasPcb: boolean; warnings: string[] }

/** Erkennt das Zip einer .epro an project.json und den Ordnern der Dokumente. */
export const isEproV2 = (names: string[]) => names.includes('project.json') && names.some(n => /^(SHEET|SYMBOL|FOOTPRINT|PCB)\//.test(n))

export function readEproV2(files: Record<string, Uint8Array>): EproV2 {
  type Proj = {
    config?: { title?: string }
    devices?: Record<string, { title?: string; attributes?: Rec }>
    symbols?: Record<string, { title?: string; docType?: number; type?: number }>
    footprints?: Record<string, { title?: string }>
    schematics?: Record<string, { name?: string; sheets?: { uuid?: string; id?: number; name?: string }[] }>
    pcbs?: Record<string, string | { title?: string; name?: string }>
    boards?: Record<string, { schematic?: string; pcb?: string }>
  }
  const proj = JSON.parse(strFromU8(files['project.json'])) as Proj, names = Object.keys(files), textOf = (k: string) => strFromU8(files[k])
  const list = (re: RegExp) => names.flatMap(k => { const m = re.exec(k); return m ? [{ k, id: m[1], sub: m[2] ?? '' }] : [] })
  /** Beiwerk einer Platine: Dateien in POUR oder FONT, deren Pfad ihre Kennung nennt */
  const beside = (dir: string, uuid: string) => names.filter(k => k.startsWith(dir + '/') && k.includes(uuid)).map(textOf).join('\n')
  const p: V2Project = {
    title: str(proj.config?.title),
    devices: Object.entries(proj.devices ?? {}).map(([uuid, d]) => ({ uuid, title: str(d.title), attributes: d.attributes ?? {} })),
    symbols: list(/^SYMBOL\/([^/]+)\.esym$/i).map(({ k, id }) => { const i = proj.symbols?.[id] ?? {}; return { uuid: id, title: str(i.title), kind: i.docType ?? i.type, text: textOf(k) } }),
    footprints: list(/^FOOTPRINT\/([^/]+)\.efoo$/i).map(({ k, id }) => ({ uuid: id, title: str(proj.footprints?.[id]?.title), text: textOf(k) })),
    schematics: Object.entries(proj.schematics ?? {}).map(([uuid, s]) => ({ uuid, title: str(s.name) })),
    sheets: list(/^SHEET\/([^/]+)\/([^/]+)\.esch$/i).map(({ k, id, sub }) => ({ uuid: `${id}/${sub}`, schematic: id, title: str(proj.schematics?.[id]?.sheets?.find(s => String(s.id) === sub)?.name), order: num(sub), text: textOf(k) })),
    pcbs: list(/^PCB\/([^/]+)\.epcb$/i).map(({ k, id }) => { const i = proj.pcbs?.[id]; return { uuid: id, title: typeof i === 'string' ? i : str(i?.title) || str(i?.name), text: textOf(k), poured: beside('POUR', id), fonts: beside('FONT', id) } }),
    boards: Object.entries(proj.boards ?? {}).map(([name, b]) => ({ name, schematic: str(b.schematic), pcb: str(b.pcb) }))
  }
  const lost: Lost = { n: 0 }, docs = docsOfV2(p, lost)
  return { docs, warnings: lostNote(lost), title: p.title, sheetTitles: Object.fromEntries(p.sheets.map(s => [s.uuid, { title: s.title, zIndex: s.order }])), hasPcb: p.pcbs.some(b => b.text.length > 200) }
}
