// EasyEDA Pro, älteres Projektformat .epro („V2"): Zip mit project.json und je Dokument einer Datei
// (SHEET/<Schaltplan>/<Blatt>.esch, SYMBOL/*.esym, FOOTPRINT/*.efoo, PCB/*.epcb). Jede Zeile ist ein JSON-Array
// ["TYP", Kennung, Feld, Feld, …] mit fester Reihenfolge der Felder.
// Hier werden die Zeilen in die Datensätze der neueren .epru übersetzt (gleiche Namen wie dort), damit Schaltplan- und
// Footprint-Import für beide Formate derselbe ist. Die Reihenfolge der Felder ist durch Vergleich desselben Projekts,
// einmal als .epro und einmal als .epro2 gespeichert (EasyEDA Pro 2.2/4.1), ermittelt.
// Unterschied zur .epru: Im Schaltplan und in Symbolen zeigt y nach oben (in der .epru nach unten).
import { strFromU8 } from 'fflate'
import type { Doc, Obj, Rec } from './importPro'

const num = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }
const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''

function rows(text: string): unknown[][] {
  const out: unknown[][] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('[')) continue
    try { const r = JSON.parse(line) as unknown; if (Array.isArray(r) && typeof r[0] === 'string') out.push(r) } catch { /* kaputte Zeile */ }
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
  const out: Obj[] = [{ type: 'CANVAS', id: 'CANVAS', d: { yAxisDirection: 'up' } }]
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
      case 'TEXT': push({ x: num(r[2]), y: num(r[3]), rotation: num(r[4]), value: str(r[5]) }); break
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

/** Zeilen eines Footprints → Datensätze wie in der .epru (Maße in mil, gleiche Achsen). */
function fpObjs(rs: unknown[][]): Obj[] {
  const out: Obj[] = []
  for (const r of rs) {
    const t = str(r[0]), id = str(r[1])
    switch (t) {
      case 'LAYER': out.push({ type: t, id: JSON.stringify(['LAYER', num(r[1])]), d: { layerId: num(r[1]), layerType: str(r[2]), use: true } }); break
      case 'PAD': {
        const hole = Array.isArray(r[9]) ? r[9] as unknown[] : null, dp = Array.isArray(r[10]) ? r[10] as unknown[] : []
        const kind = str(dp[0])
        const defaultPad: Rec = kind === 'POLYGON' || kind === 'POLY' ? { padType: 'POLYGON', path: dp[1] } : { padType: kind, width: num(dp[1]), height: num(dp[2]), radius: num(dp[3]) }
        out.push({ type: t, id, d: { layerId: num(r[4]), num: str(r[5]), centerX: num(r[6]), centerY: num(r[7]), padAngle: num(r[8]), hole: hole ? { holeType: str(hole[0]), width: num(hole[1]), height: num(hole[2]) } : null, defaultPad, plated: r[15] !== 0 } })
        break
      }
      case 'POLY': out.push({ type: t, id, d: { layerId: num(r[4]), width: num(r[5]), path: r[6] } }); break
      case 'FILL': out.push({ type: t, id, d: { layerId: num(r[4]), width: num(r[5]), path: r[7] } }); break
      case 'ATTR': out.push({ type: t, id, d: { parentId: str(r[3]), layerId: num(r[4]), x: r[5] ?? null, y: r[6] ?? null, key: str(r[7]), value: r[8] === null ? '' : str(r[8]), keyVisible: !!r[9], valueVisible: !!r[10] } }); break
      default: break
    }
  }
  return out
}

export interface EproV2 { docs: Doc[]; title: string; sheetTitles: Record<string, { title?: string; zIndex?: number }>; hasPcb: boolean }

/** Erkennt das Zip einer .epro an project.json und den Ordnern der Dokumente. */
export const isEproV2 = (names: string[]) => names.includes('project.json') && names.some(n => /^(SHEET|SYMBOL|FOOTPRINT|PCB)\//.test(n))

export function readEproV2(files: Record<string, Uint8Array>): EproV2 {
  type Proj = {
    config?: { title?: string }
    devices?: Record<string, { title?: string; attributes?: Rec }>
    symbols?: Record<string, { title?: string; docType?: number; type?: number }>
    footprints?: Record<string, { title?: string }>
    schematics?: Record<string, { name?: string; sheets?: { uuid?: string; id?: number; name?: string }[] }>
  }
  const proj = JSON.parse(strFromU8(files['project.json'])) as Proj
  const docs: Doc[] = []
  for (const [uuid, d] of Object.entries(proj.devices ?? {})) docs.push({ docType: 'DEVICE', uuid, objs: [{ type: 'META', id: 'META', d: { title: str(d.title), attributes: d.attributes ?? {} } }] })
  const sheetTitles: EproV2['sheetTitles'] = {}
  for (const [k, bytes] of Object.entries(files)) {
    let m: RegExpExecArray | null
    if ((m = /^SYMBOL\/([^/]+)\.esym$/i.exec(k))) {
      const uuid = m[1], info = proj.symbols?.[uuid] ?? {}, rs = rows(strFromU8(bytes))
      const head = (rs.find(r => r[0] === 'HEAD')?.[1] ?? {}) as Rec
      docs.push({ docType: 'SYMBOL', uuid, objs: [{ type: 'META', id: 'META', d: { title: str(info.title) || uuid, docType: num(info.docType ?? info.type ?? head.symbolType, 2) } }, ...schObjs(rs)] })
    } else if ((m = /^FOOTPRINT\/([^/]+)\.efoo$/i.exec(k))) {
      const uuid = m[1], rs = rows(strFromU8(bytes))
      const head = (rs.find(r => r[0] === 'HEAD')?.[1] ?? {}) as Rec
      docs.push({ docType: 'FOOTPRINT', uuid, objs: [{ type: 'META', id: 'META', d: { title: str(proj.footprints?.[uuid]?.title) || str(head.title) || uuid } }, ...fpObjs(rs)] })
    } else if ((m = /^SHEET\/([^/]+)\/([^/]+)\.esch$/i.exec(k))) {
      const sch = m[1], sid = m[2], uuid = `${sch}/${sid}`
      const sh = proj.schematics?.[sch]?.sheets?.find(s => String(s.id) === sid)
      sheetTitles[uuid] = { title: sh?.name, zIndex: num(sid) }
      docs.push({ docType: 'SCH_PAGE', uuid, objs: [{ type: 'META', id: 'META', d: { title: str(sh?.name), schematic: sch } }, ...schObjs(rows(strFromU8(bytes)))] })
    }
  }
  const hasPcb = Object.entries(files).some(([k, b]) => /^PCB\/.+\.epcb$/i.test(k) && b.length > 200)
  return { docs, title: str(proj.config?.title), sheetTitles, hasPcb }
}
