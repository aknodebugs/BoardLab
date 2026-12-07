// Import des binären Altium-Designer-Formats (.PcbDoc, OLE-Compound-Datei).
// Koordinaten: Altium rechnet in 1/10000 mil mit y nach oben → hier mm mit y nach unten.
import * as CFB from 'cfb'
import { defaultRules, type NetClass } from '../rules'
import type { Board, Footprint, Graphic, Model3D, Pad, Pour, Shape, TextItem, Track, Vec2, Zone } from '../model'
import { add, rotate, chainLoops, emptyBBox, shapeBBox, polyArea, pointInPoly, padPolygon, DEG } from '../geom'

const U = 2.54e-6 // 1/10000 mil → mm
const REC = { ARC: 1, PAD: 2, VIA: 3, TRACK: 4, TEXT: 5, FILL: 6, REGION: 11, BODY: 12 }

function layerName(l: number): string {
  if (l === 1) return 'F.Cu'
  if (l === 32) return 'B.Cu'
  if (l >= 2 && l <= 31) return `In${l - 1}.Cu`
  if (l === 33) return 'F.SilkS'
  if (l === 34) return 'B.SilkS'
  if (l === 35) return 'F.Paste'
  if (l === 36) return 'B.Paste'
  if (l === 37) return 'F.Mask'
  if (l === 38) return 'B.Mask'
  if (l >= 39 && l <= 54) return `Plane${l - 38}`
  if (l === 56) return 'Keepout'
  if (l >= 57 && l <= 72) return `Mech${l - 56}`
  if (l === 74) return 'Multi'
  return `Altium${l}`
}

type Props = Record<string, string>
function parseProps(s: string): Props {
  const p: Props = {}
  for (const kv of s.split('|')) {
    const i = kv.indexOf('=')
    if (i > 0) p[kv.slice(0, i).trim().toUpperCase()] = kv.slice(i + 1).replace(/\0+$/, '')
  }
  return p
}
const latin1 = (b: Uint8Array, o: number, len: number) => { let s = ''; for (let i = o; i < o + len && i < b.length; i++) { if (b[i] === 0) break; s += String.fromCharCode(b[i]) } return s }
/** "123.4mil" / "1.5mm" → mm */
function unit(v: string | undefined, d = 0): number {
  if (!v) return d
  const n = parseFloat(v)
  if (!Number.isFinite(n)) return d
  return /mm\s*$/i.test(v) ? n : n * 0.0254
}
const num = (v: string | undefined, d = 0) => { const n = parseFloat(v ?? ''); return Number.isFinite(n) ? n : d }
const truthy = (v: string | undefined, d = false) => v === undefined ? d : /^(TRUE|T|1)$/i.test(v.trim())

export function isAltiumPcbDoc(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
}

export function importAltiumPcbDoc(bytes: Uint8Array, name = 'Board'): Board {
  let cfb: CFB.CFB$Container
  try { cfb = CFB.read(bytes, { type: 'array' }) } catch { throw new Error('Die Datei ist keine lesbare Altium-PcbDoc (OLE-Container beschädigt).') }
  const stream = (dir: string): Uint8Array | undefined => {
    const want = `/${dir}/data`.toLowerCase()
    const i = cfb.FullPaths.findIndex(p => p.toLowerCase().endsWith(want))
    const c = i >= 0 ? cfb.FileIndex[i].content as unknown as Uint8Array | number[] : undefined
    return c ? (c instanceof Uint8Array ? c : Uint8Array.from(c)) : undefined
  }
  const propRecords = (dir: string): Props[] => {
    const b = stream(dir); if (!b) return []
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const out: Props[] = []
    let o = 0
    while (o + 4 <= b.length) {
      const len = dv.getUint32(o, true) & 0xffffff; o += 4
      if (len <= 0 || o + len > b.length) break
      out.push(parseProps(latin1(b, o, len))); o += len
    }
    return out
  }
  /** Binär-Stream: je Record ein Typ-Byte und n Subrecords (uint32-Länge + Daten). */
  const binRecords = (dir: string, cb: (type: number, subs: { o: number; len: number }[], b: Uint8Array, dv: DataView) => void) => {
    const b = stream(dir); if (!b) return
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    let o = 0
    while (o < b.length) {
      const type = b[o++]
      const count = type === REC.PAD ? 6 : type === REC.TEXT ? 2 : 1
      const subs: { o: number; len: number }[] = []
      for (let k = 0; k < count; k++) {
        if (o + 4 > b.length) return
        const len = dv.getUint32(o, true); o += 4
        if (o + len > b.length) return
        subs.push({ o, len }); o += len
      }
      cb(type, subs, b, dv)
    }
  }

  const boardRecs = propRecords('Board6')
  if (!boardRecs.length) throw new Error('In der Datei wurde kein Board gefunden (Stream „Board6" fehlt). Ist es wirklich eine PcbDoc?')
  const bp: Props = Object.assign({}, ...boardRecs)
  const warnings: string[] = []
  const planeIds: number[] = []
  const P = (x: number, y: number): Vec2 => ({ x: x * U, y: -y * U })
  const pos = (dv: DataView, o: number) => P(dv.getInt32(o, true), dv.getInt32(o + 4, true))

  // ---------- Lagenaufbau ----------
  const copperLayers: string[] = []
  const copperThickness: Record<string, number> = {}
  let thickness = 0
  {
    let id = 1; const seen = new Set<number>()
    while (id > 0 && id <= 54 && !seen.has(id) && bp[`LAYER${id}NAME`] !== undefined) {
      seen.add(id)
      if (id > 32 && id < 39) break
      const n = id >= 39 ? `InPlane${id - 38}.Cu` : layerName(id)
      if (id >= 39) planeIds.push(id - 38)
      const ct = unit(bp[`LAYER${id}COPTHICK`], 0.035) || 0.035
      copperLayers.push(n); copperThickness[n] = ct
      thickness += ct
      const next = Math.round(num(bp[`LAYER${id}NEXT`], 0))
      if (next > 0) thickness += unit(bp[`LAYER${id}DIELHEIGHT`], 0)
      id = next
    }
    if (copperLayers.length < 2) { copperLayers.length = 0; copperLayers.push('F.Cu', 'B.Cu'); copperThickness['F.Cu'] = 0.035; copperThickness['B.Cu'] = 0.035; thickness = 0 }
    if (!(thickness > 0.2 && thickness < 10)) thickness = 1.6
    else if (thickness < 0.6 && copperLayers.length <= 2) {
      warnings.push(`Der Lagenaufbau in Altium steht auf dem Standardwert (${thickness.toFixed(2)} mm Gesamtdicke). Es werden 1,6 mm angenommen – im Layer Stack Manager die echte Dicke eintragen.`)
      thickness = 1.6
    }
    thickness = Math.round(thickness * 1000) / 1000
  }
  const allCu = copperLayers

  // ---------- Netze, Bauteile ----------
  const nets: string[] = ['']
  for (const n of propRecords('Nets6')) nets.push(n.NAME ?? '')
  const net = (v: number) => v === 0xffff || v + 1 >= nets.length ? 0 : v + 1
  const polyNet = propRecords('Polygons6').map(p => { const n = Math.round(num(p.NET, -1)); return n >= 0 && n + 1 < nets.length ? n + 1 : 0 })

  const comps = propRecords('Components6')
  const footprints: Footprint[] = comps.map(c => ({
    ref: c.SOURCEDESIGNATOR ?? '', value: '', lib: c.PATTERN ?? '',
    at: { x: unit(c.X), y: -unit(c.Y) }, rot: ((num(c.ROTATION) % 360) + 360) % 360,
    side: /BOTTOM/i.test(c.LAYER ?? '') ? 'bottom' : 'top',
    pads: [], graphics: [], localGraphics: [], texts: [], models: [],
    props: { ...(c.SOURCEDESCRIPTION ? { Description: c.SOURCEDESCRIPTION } : {}), ...(c.SOURCELIBREFERENCE ? { LibRef: c.SOURCELIBREFERENCE } : {}) },
    dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
  }))
  const compH = comps.map(c => unit(c.HEIGHT, 0))
  const fpOf = (ci: number): Footprint | undefined => ci !== 0xffff ? footprints[ci] : undefined
  const toLocal = (f: Footprint, p: Vec2): Vec2 => rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot)
  const localShape = (f: Footprint, s: Shape): Shape => {
    const T = (p: Vec2) => toLocal(f, p)
    if (s.t === 'line') return { ...s, a: T(s.a), b: T(s.b) }
    if (s.t === 'arc') return { ...s, a: T(s.a), m: T(s.m), b: T(s.b) }
    if (s.t === 'circle') return { ...s, c: T(s.c) }
    return { ...s, pts: s.pts.map(T) }
  }

  // Lötstopp-Regeln: Aufweitung für alle Objekte, eigene Regel für Vias (stark negativ = abgedeckt)
  let maskExpansion: number | undefined, viaRuleTented = false
  {
    const rb = stream('Rules6')
    if (rb) {
      const rdv = new DataView(rb.buffer, rb.byteOffset, rb.byteLength)
      let o = 0
      while (o + 6 <= rb.length) {
        o += 2; const len = rdv.getUint32(o, true); o += 4
        if (len <= 0 || o + len > rb.length) break
        const p = parseProps(latin1(rb, o, len)); o += len
        if (p.RULEKIND !== 'SolderMaskExpansion' || !truthy(p.ENABLED, true)) continue
        const scope = (p.SCOPE1EXPRESSION ?? '').trim()
        if (/^All$/i.test(scope)) maskExpansion = unit(p.EXPANSION, 0)
        else if (/IsVia/i.test(scope) && unit(p.EXPANSION, 0) < -1) viaRuleTented = true
      }
    }
  }

  const graphics: Graphic[] = []
  const texts: TextItem[] = []
  const tracks: Track[] = []
  const vias: Board['vias'] = []
  const zones: Zone[] = []
  // ---------- Kupferflächen: Umriss und Regeln (zum Neufüllen im Layout-Editor) ----------
  const pours: Pour[] = []
  let fileRules: { clearance?: number; trackWidth?: number; viaDrill?: number; viaDia?: number; edge?: number; classes: NetClass[]; partClearance?: Record<string, number> } | undefined
  const pourCutouts: { layer: string; poly: Vec2[] }[] = []
  const polyToPour: (number | undefined)[] = []
  {
    const rules: Props[] = []
    const rb = stream('Rules6')
    if (rb) {
      const rdv = new DataView(rb.buffer, rb.byteOffset, rb.byteLength)
      let o = 0
      while (o + 6 <= rb.length) {
        o += 2; const len = rdv.getUint32(o, true); o += 4
        if (len <= 0 || o + len > rb.length) break
        const p = parseProps(latin1(rb, o, len)); o += len
        if (truthy(p.ENABLED, true)) rules.push(p)
      }
    }
    rules.sort((a, b) => num(a.PRIORITY, 99) - num(b.PRIORITY, 99))
    const classes = new Map<string, Set<string>>()
    for (const c of propRecords('Classes6')) if (Math.round(num(c.KIND, -1)) === 0 && c.NAME) {
      const s = new Set<string>(); for (let i = 0; c[`M${i}`] !== undefined; i++) s.add(c[`M${i}`].toUpperCase()); classes.set(c.NAME.toUpperCase(), s)
    }
    // Geltungsbereich einer Regel für ein Netz: true / false / null = lässt sich aus dem Netz allein nicht entscheiden
    const scope = (expr: string | undefined, netName: string): boolean | null => {
      const toks = (expr ?? 'All').match(/\(|\)|[A-Za-z_]\w*\s*\('[^']*'\)|[A-Za-z_]\w*/g) ?? []
      let i = 0
      const atom = (): boolean | null => {
        const t = toks[i++]
        if (t === undefined) return null
        if (t === '(') { const v = or(); i++; return v }
        if (/^not$/i.test(t)) { const v = atom(); return v === null ? null : !v }
        if (/^all$/i.test(t)) return true
        const m = /^(\w+)\s*\('([^']*)'\)$/.exec(t)
        if (m && /^innet$/i.test(m[1])) return netName.toUpperCase() === m[2].toUpperCase()
        if (m && /^innetclass$/i.test(m[1])) return /^all nets$/i.test(m[2]) ? true : classes.get(m[2].toUpperCase())?.has(netName.toUpperCase()) ?? false
        return null
      }
      const and = (): boolean | null => { let v = atom(); while (/^and$/i.test(toks[i] ?? '')) { i++; const r = atom(); v = v === false || r === false ? false : v === null || r === null ? null : true } return v }
      const or = (): boolean | null => { let v = and(); while (/^or$/i.test(toks[i] ?? '')) { i++; const r = and(); v = v === true || r === true ? true : v === null || r === null ? null : false } return v }
      return or()
    }
    // Abstand zwischen zwei Netzen: die erste sicher passende Regel gilt; nicht entscheidbare Regeln davor zählen vorsichtshalber mit
    const clearanceOf = (a: string, b: string): number => {
      let best = 0
      for (const r of rules) {
        if (r.RULEKIND !== 'Clearance') continue
        const pair = (x: string, y: string) => { const s1 = scope(r.SCOPE1EXPRESSION, x), s2 = scope(r.SCOPE2EXPRESSION, y); return s1 === false || s2 === false ? false : s1 === null || s2 === null ? null : true }
        const m1 = pair(a, b), m2 = pair(b, a), gap = unit(r.GAP ?? r.GENERICCLEARANCE, 0)
        if (m1 === true || m2 === true) return Math.max(best, gap)
        if (m1 === null || m2 === null) best = Math.max(best, gap)
      }
      return best || 0.254
    }
    const edgeRule = rules.find(r => r.RULEKIND === 'BoardOutlineClearance')
    // Entwurfsregeln der Datei für die DRC: Grundregeln (Geltungsbereich All) und Regeln je Netzklasse
    {
      const isAll = (e: string | undefined) => /^\s*(all)?\s*$/i.test(e ?? '')
      const classOf = (e: string | undefined) => /^\s*\(?\s*InNetClass\s*\(\s*'([^']*)'\s*\)\s*\)?\s*$/i.exec(e ?? '')?.[1]?.toUpperCase()
      // „Alles außer der Klasse selbst" (… Not InNetClass('X') …) zählt wie All
      const others = (e: string | undefined, cls: string) => isAll(e) || (e ?? '').toUpperCase().replace(/\s+/g, '').includes(`NOTINNETCLASS('${cls}')`)
      const netList = (e: string | undefined): string[] | undefined => {
        const parts = (e ?? '').split(/\s+or\s+/i).map(p => /^\s*\(?\s*InNet\s*\(\s*'([^']*)'\s*\)\s*\)?\s*$/i.exec(p)?.[1])
        return parts.length && parts.every(Boolean) ? parts as string[] : undefined
      }
      const partOf = (e: string | undefined) => /^\s*\(?\s*InComponent\s*\(\s*'([^']*)'\s*\)\s*\)?\s*$/i.exec(e ?? '')?.[1]
      const pos = (v: number) => v > 0 ? +v.toFixed(4) : undefined
      const gap = (r: Props | undefined) => r ? pos(unit(r.GAP ?? r.GENERICCLEARANCE, 0)) : undefined
      const kind = (k: string) => rules.filter(r => r.RULEKIND === k)
      const both = (r: Props, f: (a: string | undefined, b: string | undefined) => boolean) => f(r.SCOPE1EXPRESSION, r.SCOPE2EXPRESSION) || f(r.SCOPE2EXPRESSION, r.SCOPE1EXPRESSION)
      const via = (r: Props | undefined) => ({ viaDrill: r ? pos(unit(r.MINHOLEWIDTH, 0)) : undefined, viaDia: r ? pos(unit(r.MINWIDTH, 0)) : undefined })
      const width = (r: Props | undefined) => r ? pos(unit(r.MINLIMIT, 0)) : undefined
      const cl: NetClass[] = []
      for (const c of propRecords('Classes6')) if (Math.round(num(c.KIND, -1)) === 0 && c.NAME && !/^all nets$/i.test(c.NAME)) {
        const members: string[] = []; for (let i = 0; c[`M${i}`] !== undefined; i++) members.push(c[`M${i}`])
        if (!members.length) continue
        const X = c.NAME.toUpperCase()
        cl.push({
          name: c.NAME, nets: members,
          clearance: gap(kind('Clearance').find(r => both(r, (a, b) => classOf(a) === X && others(b, X)))),
          inner: gap(kind('Clearance').find(r => classOf(r.SCOPE1EXPRESSION) === X && classOf(r.SCOPE2EXPRESSION) === X)),
          trackWidth: width(kind('Width').find(r => classOf(r.SCOPE1EXPRESSION) === X)),
          ...via(kind('RoutingVias').find(r => classOf(r.SCOPE1EXPRESSION) === X))
        })
      }
      // Regeln, die Netze einzeln aufzählen (InNet('A') or InNet('B')), werden zu einer Klasse mit dem Namen der Regel
      for (const r of rules) {
        const nl = netList(r.SCOPE1EXPRESSION)
        if (!nl || !isAll(r.SCOPE2EXPRESSION) || !/^(Clearance|Width|RoutingVias)$/.test(r.RULEKIND ?? '')) continue
        const name = r.NAME || nl.join('+')
        let c = cl.find(k => k.name === name); if (!c) cl.push(c = { name, nets: nl })
        if (r.RULEKIND === 'Clearance') c.clearance = gap(r); else if (r.RULEKIND === 'Width') c.trackWidth = width(r); else Object.assign(c, via(r))
      }
      const parts: Record<string, number> = {}
      for (const r of kind('Clearance')) { const ref = partOf(r.SCOPE1EXPRESSION), g = gap(r); if (ref && g && isAll(r.SCOPE2EXPRESSION) && parts[ref] === undefined) parts[ref] = g }
      const all = (k: string) => kind(k).find(r => isAll(r.SCOPE1EXPRESSION) && isAll(r.SCOPE2EXPRESSION))
      if (rules.length) fileRules = { clearance: gap(all('Clearance')), trackWidth: width(all('Width')), ...via(all('RoutingVias')), edge: gap(edgeRule), classes: cl, partClearance: Object.keys(parts).length ? parts : undefined }
    }
    const cuLayer = (l: string | undefined) => /^TOP$/i.test(l ?? '') ? 'F.Cu' : /^BOTTOM$/i.test(l ?? '') ? 'B.Cu' : /^MID(\d+)$/i.test(l ?? '') ? `In${/(\d+)/.exec(l!)![1]}.Cu` : ''
    propRecords('Polygons6').forEach((p, k) => {
      const layer = cuLayer(p.LAYER), pn = polyNet[k]
      if (!layer || !allCu.includes(layer) || truthy(p.KEEPOUT) || truthy(p.SHELVED) || !/^Polygon$/i.test(p.POLYGONTYPE ?? 'Polygon') || !/^Solid$/i.test(p.HATCHSTYLE ?? 'Solid')) return
      const outline: Vec2[] = []
      for (let i = 0; p[`VX${i}`] !== undefined; i++) outline.push({ x: unit(p[`VX${i}`]), y: -unit(p[`VY${i}`]) })
      // Der letzte Eintrag schließt den Umriss (Wiederholung des ersten Punkts oder leer)
      const last = outline[outline.length - 1]
      if (outline.length > 3 && (Math.hypot(outline[0].x - last.x, outline[0].y - last.y) < 1e-6 || (last.x === 0 && last.y === 0))) outline.pop()
      if (outline.length < 3) return
      const name = nets[pn] ?? ''
      const clearance = clearanceOf(name, '\u0000')
      const netClearance: Record<number, number> = {}
      nets.forEach((n, i) => { if (i && i !== pn) { const c = clearanceOf(name, n); if (Math.abs(c - clearance) > 1e-6) netClearance[i] = c } })
      const con = rules.find(r => r.RULEKIND === 'PolygonConnect' && scope(r.SCOPE1EXPRESSION, name) !== false && scope(r.SCOPE2EXPRESSION, name) !== false)
      polyToPour[k] = pours.length
      pours.push({
        layer, net: pn, outline, clearance, netClearance: Object.keys(netClearance).length ? netClearance : undefined,
        edgeClearance: edgeRule ? unit(edgeRule.GAP ?? edgeRule.GENERICCLEARANCE, 0.254) : 0.254,
        minWidth: truthy(p.REMOVENECKS, true) ? unit(p.NECKWIDTHTHRESHOLD, 0.127) : 0.1,
        connect: !con || /relief/i.test(con.CONNECTSTYLE ?? 'Relief') ? 'relief' : /direct/i.test(con.CONNECTSTYLE ?? '') ? 'solid' : 'none',
        thermalGap: unit(con?.AIRGAPWIDTH, 0.254), spokeWidth: unit(con?.RELIEFCONDUCTORWIDTH, 0.254),
        removeIslands: truthy(p.REMOVEDEAD, true), priority: -num(p.POURINDEX, k)
      })
    })
  }
  const cutouts: Vec2[][] = []
  const freePads: Footprint[] = []
  const isCu = (l: string) => l.endsWith('.Cu')
  let planeUsed = false
  const addGraphic = (ci: number, layer: string, shape: Shape) => {
    const f = fpOf(ci)
    if (f) {
      f.graphics.push({ layer, shape })
      // Mechanik-Lagen der Bibliothek beschreiben meist den Körper → für die Gehäuseerkennung nutzen
      f.localGraphics.push({ layer: layer.startsWith('Mech') ? `${f.side === 'top' ? 'F' : 'B'}.Mech` : layer, shape: localShape(f, shape) })
    } else graphics.push({ layer, shape })
  }

  // ---------- Leiterbahnen ----------
  binRecords('Tracks6', (type, [s], _b, dv) => {
    if (type !== REC.TRACK || s.len < 33) return
    const o = s.o
    const layer = layerName(dv.getUint8(o))
    if (dv.getUint8(o + 2) === 2) return // Keepout
    const a = pos(dv, o + 13), b = pos(dv, o + 21), w = dv.getInt32(o + 29, true) * U
    if (layer.startsWith('Plane')) { planeUsed = true; return }
    if (isCu(layer)) tracks.push({ layer, a, b, w, net: net(dv.getUint16(o + 3, true)) })
    else addGraphic(dv.getUint16(o + 7, true), layer, { t: 'line', a, b, w })
  })

  // ---------- Bögen ----------
  binRecords('Arcs6', (type, [s], _b, dv) => {
    if (type !== REC.ARC || s.len < 45) return
    const o = s.o
    const layer = layerName(dv.getUint8(o))
    if (dv.getUint8(o + 2) === 2 || layer.startsWith('Plane')) return
    const cx = dv.getInt32(o + 13, true), cy = dv.getInt32(o + 17, true), r = dv.getInt32(o + 21, true)
    let sa = dv.getFloat64(o + 25, true), ea = dv.getFloat64(o + 33, true)
    const w = dv.getInt32(o + 41, true) * U
    const pt = (deg: number) => P(cx + r * Math.cos(deg * DEG), cy + r * Math.sin(deg * DEG))
    const ci = dv.getUint16(o + 7, true), n = net(dv.getUint16(o + 3, true))
    if (ea <= sa) ea += 360
    const full = ea - sa >= 359.99
    const pieces: [number, number][] = full ? [[sa, sa + 180], [sa + 180, sa + 360]] : [[sa, ea]]
    if (isCu(layer)) for (const [a0, a1] of pieces) tracks.push({ layer, a: pt(a0), m: pt((a0 + a1) / 2), b: pt(a1), w, net: n })
    else if (full) addGraphic(ci, layer, { t: 'circle', c: P(cx, cy), r: r * U, w, fill: false })
    else addGraphic(ci, layer, { t: 'arc', a: pt(sa), m: pt((sa + ea) / 2), b: pt(ea), w })
  })

  // ---------- Vias ----------
  binRecords('Vias6', (type, [s], _b, dv) => {
    if (type !== REC.VIA || s.len < 31) return
    const o = s.o
    const fl = dv.getUint8(o + 1)
    vias.push({ at: pos(dv, o + 13), d: dv.getInt32(o + 21, true) * U, drill: dv.getInt32(o + 25, true) * U, net: net(dv.getUint16(o + 3, true)), tentTop: viaRuleTented || (fl & 0x20) !== 0, tentBottom: viaRuleTented || (fl & 0x40) !== 0 })
  })

  // ---------- Pads ----------
  binRecords('Pads6', (type, subs, b, dv) => {
    if (type !== REC.PAD || subs.length < 6 || subs[4].len < 110) return
    const nm = subs[0].len > 0 ? latin1(b, subs[0].o + 1, b[subs[0].o]) : ''
    const o = subs[4].o
    const l = dv.getUint8(o)
    const at = pos(dv, o + 13)
    const size = { x: dv.getInt32(o + 21, true) * U, y: dv.getInt32(o + 25, true) * U }
    const hole = dv.getInt32(o + 45, true) * U
    let shapeCode = dv.getUint8(o + 49)
    const rot = ((dv.getFloat64(o + 52, true) % 360) + 360) % 360
    const plated = dv.getUint8(o + 60) !== 0
    // eigene Lötstopp-Aufweitung des Pads (Modus 2 = von Hand gesetzt)
    const maskGrow = subs[4].len >= 106 && dv.getUint8(o + 102) === 2 ? dv.getInt32(o + 90, true) * U : undefined
    let rratio = 0.25, slot = 0, slotRot = 0, holeShape = 0
    const s6 = subs[5]
    if (s6.len >= 596) {
      holeShape = dv.getUint8(s6.o + 262)
      slot = dv.getInt32(s6.o + 263, true) * U
      slotRot = dv.getFloat64(s6.o + 267, true)
      const alt = dv.getUint8(s6.o + 532), cr = dv.getUint8(s6.o + 564)
      if (alt === 9) { shapeCode = 9; rratio = Math.min(0.5, cr / 200) }
    }
    const thru = hole > 0 && (l === 74 || l !== 1 && l !== 32)
    const front = l === 1, back = l === 32
    let shape: Pad['shape'] = shapeCode === 2 ? 'rect' : shapeCode === 9 || shapeCode === 3 ? 'roundrect' : Math.abs(size.x - size.y) < 1e-4 ? 'circle' : 'oval'
    if (shapeCode === 3) rratio = 0.25
    let drill: Pad['drill']
    if (hole > 0) {
      if (holeShape === 2 && slot > hole) drill = Math.abs(((slotRot % 180) + 180) % 180 - 90) < 45 ? { d: hole, w: slot } : { d: slot, w: hole }
      else drill = { d: hole }
    }
    const f = fpOf(dv.getUint16(o + 7, true))
    const pad: Pad = {
      num: nm, type: hole > 0 && (thru || true) ? (plated ? 'thru' : 'np_thru') : 'smd', shape,
      at, local: f ? toLocal(f, at) : { x: 0, y: 0 }, rot, size, rratio, drill,
      layers: hole > 0 ? [...allCu, 'F.Mask', 'B.Mask'] : back ? ['B.Cu', 'B.Mask', 'B.Paste'] : front ? ['F.Cu', 'F.Mask', 'F.Paste'] : [layerName(l)],
      net: net(dv.getUint16(o + 3, true)), maskGrow
    }
    if (f) { f.pads.push(pad); if (pad.type === 'thru') f.tht = true }
    else freePads.push({
      ref: '', value: '', lib: 'MountingHole:Freies Pad', at, rot: 0, side: back ? 'bottom' : 'top', pads: [pad], graphics: [], localGraphics: [], texts: [], models: [],
      props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: pad.type === 'thru'
    })
  })

  // ---------- Texte ----------
  const wide = new Map<number, string>()
  for (const w of propRecords('WideStrings6')) for (const [k, v] of Object.entries(w)) {
    const m = k.match(/^ENCODEDTEXT(\d+)$/)
    if (m) wide.set(+m[1], v.split(',').filter(Boolean).map(c => String.fromCharCode(+c)).join(''))
  }
  binRecords('Texts6', (type, subs, b, dv) => {
    if (type !== REC.TEXT || subs.length < 2 || subs[0].len < 40) return
    const o = subs[0].o, len = subs[0].len
    const layer = layerName(dv.getUint8(o))
    const ci = dv.getUint16(o + 7, true)
    const at = pos(dv, o + 13)
    const height = dv.getInt32(o + 21, true) * U
    const rot = dv.getFloat64(o + 27, true)
    const mirror = dv.getUint8(o + 35) !== 0
    const strokeW = dv.getInt32(o + 36, true) * U
    let isComment = false, isDesignator = false, trueType = false
    let text = subs[1].len > 0 ? latin1(b, subs[1].o + 1, b[subs[1].o]) : ''
    if (len >= 137) {
      isComment = dv.getUint8(o + 40) !== 0; isDesignator = dv.getUint8(o + 41) !== 0
      trueType = dv.getUint8(o + 43) === 1
      const wi = dv.getUint32(o + 115, true)
      const ws = wide.get(wi)
      if (ws !== undefined && (ws.length >= text.length || /[^\x00-\x7f]/.test(ws))) text = ws
    }
    const f = fpOf(ci)
    if (f) {
      const c = comps[ci]
      if (isDesignator) { if (!f.ref) f.ref = text; if (!truthy(c.NAMEON, true)) return; text = f.ref }
      else if (isComment) { f.value = text; if (!truthy(c.COMMENTON, false)) return }
    }
    if (/^\.(Designator|Comment)$/i.test(text) && f) text = /Designator/i.test(text) ? f.ref : f.value
    if (!text || text.startsWith('.')) return
    if (!layer.endsWith('.SilkS') && !isCu(layer)) return
    const t: TextItem = { layer, text: text.replace(/\r\n/g, '\n'), at, rot, size: trueType ? height * 0.72 : height, thickness: strokeW || height * 0.12, mirror, justify: mirror ? 'right' : 'left', vAlign: 'bottom' }
    if (f) f.texts.push(t); else texts.push(t)
  })

  // ---------- Rechteckfüllungen ----------
  binRecords('Fills6', (type, [s], _b, dv) => {
    if (type !== REC.FILL || s.len < 37) return
    const o = s.o
    const layer = layerName(dv.getUint8(o))
    if (dv.getUint8(o + 2) === 2 || layer.startsWith('Plane')) return
    const p1 = pos(dv, o + 13), p2 = pos(dv, o + 21), rot = dv.getFloat64(o + 29, true)
    const c = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }, hw = Math.abs(p2.x - p1.x) / 2, hh = Math.abs(p2.y - p1.y) / 2
    const pts = [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }].map(p => add(rotate(p, rot), c))
    if (isCu(layer)) zones.push({ layer, net: net(dv.getUint16(o + 3, true)), polys: [pts], filled: true })
    else addGraphic(dv.getUint16(o + 7, true), layer, { t: 'poly', pts, w: 0, fill: true })
  })

  // ---------- Regionen (Polygonfüllungen, freie Flächen, Ausschnitte) ----------
  const readRegion = (s: { o: number; len: number }, b: Uint8Array, dv: DataView) => {
    const o = s.o
    if (s.len < 22) return undefined
    const holeCount = dv.getUint16(o + 14, true)
    const plen = dv.getUint32(o + 18, true)
    if (22 + plen + 4 > s.len) return undefined
    const props = parseProps(latin1(b, o + 22, plen))
    let q = o + 22 + plen
    const end = o + s.len
    const ring = (): Vec2[] | undefined => {
      if (q + 4 > end) return undefined
      const n = dv.getUint32(q, true); q += 4
      if (n > 2_000_000 || q + n * 16 > end) return undefined
      const pts: Vec2[] = []
      for (let i = 0; i < n; i++, q += 16) pts.push({ x: dv.getFloat64(q, true) * U, y: -dv.getFloat64(q + 8, true) * U })
      return pts
    }
    const outline = ring()
    if (!outline) return undefined
    const holes: Vec2[][] = []
    for (let i = 0; i < holeCount; i++) { const h = ring(); if (!h) break; if (h.length >= 3) holes.push(h) }
    return { props, outline, holes }
  }
  binRecords('Regions6', (type, [s], b, dv) => {
    if (type !== REC.REGION) return
    const o = s.o
    const layer = layerName(dv.getUint8(o))
    const r = readRegion(s, b, dv)
    if (!r || r.outline.length < 3) return
    if (truthy(r.props.ISBOARDCUTOUT)) { cutouts.push(r.outline); return }
    // Polygon-Ausschnitte (KIND 1) und Sperrflächen halten gegossene Kupferflächen frei
    if ((dv.getUint8(o + 2) === 2 || Math.round(num(r.props.KIND, 0)) === 1) && (isCu(layer) || layer === 'Keepout' || layer === 'Multi')) pourCutouts.push({ layer: isCu(layer) ? layer : '*', poly: r.outline })
    if (dv.getUint8(o + 2) === 2 || Math.round(num(r.props.KIND, 0)) !== 0 || layer.startsWith('Plane')) return
    if (isCu(layer)) {
      // Gegossene Polygonflächen tragen ihr Netz oft nicht selbst, sondern über das zugehörige Polygon
      let nn = net(dv.getUint16(o + 3, true))
      const pi = dv.getUint16(o + 5, true)
      if (!nn && pi !== 0xffff && polyNet[pi] !== undefined) nn = polyNet[pi]
      zones.push({ layer, net: nn, polys: [r.outline], holes: [r.holes], filled: true, pour: pi !== 0xffff ? polyToPour[pi] : undefined })
    }
    else addGraphic(dv.getUint16(o + 7, true), layer, { t: 'poly', pts: r.outline, w: 0, fill: true })
  })

  // ---------- 3D-Körper: Umriss und Höhe je Bauteil, eingebettete STEP-Modelle ----------
  const models3d: Model3D[] = []
  const stepData: Record<string, Uint8Array> = {}
  {
    const ids = propRecords('Models').map(p => p.ID ?? '')
    ids.forEach((id, k) => {
      const want = `/models/${k}`
      const i = cfb.FullPaths.findIndex(p => p.toLowerCase().endsWith(want))
      const c = i >= 0 ? cfb.FileIndex[i].content as unknown as Uint8Array | number[] : undefined
      if (id && c && c.length) stepData[id] = c instanceof Uint8Array ? c : Uint8Array.from(c)
    })
  }
  binRecords('ComponentBodies6', (type, [s], b, dv) => {
    if (type !== REC.BODY) return
    const ci = dv.getUint16(s.o + 7, true)
    const f = fpOf(ci)
    const r = readRegion(s, b, dv)
    if (!r) return
    const id = r.props.MODELID
    if (id && stepData[id]) models3d.push({
      key: id, name: r.props['MODEL.NAME'] ?? '', at: { x: unit(r.props['MODEL.2D.X']), y: -unit(r.props['MODEL.2D.Y']) },
      rot: num(r.props['MODEL.2D.ROTATION']), rx: num(r.props['MODEL.3D.ROTX']), ry: num(r.props['MODEL.3D.ROTY']), rz: num(r.props['MODEL.3D.ROTZ']),
      dz: unit(r.props['MODEL.3D.DZ']), side: f?.side ?? 'top', ref: f?.ref
    })
    if (!f) return
    const h = unit(r.props.OVERALLHEIGHT, 0)
    if (h > (f.height ?? 0)) f.height = h
    if (r.outline.length >= 3) f.localGraphics.push({ layer: `${f.side === 'top' ? 'F' : 'B'}.Fab`, shape: { t: 'poly', pts: r.outline.map(p => toLocal(f, p)), w: 0, fill: false } })
  })
  footprints.forEach((f, i) => { if (!f.height && compH[i] > 0) f.height = compH[i] })

  // ---------- Platinenkontur ----------
  const outlinePts: Vec2[] = []
  {
    const vs: { x: number; y: number; round: boolean; cx: number; cy: number; r: number; sa: number; ea: number }[] = []
    for (let i = 0; bp[`VX${i}`] !== undefined && bp[`VY${i}`] !== undefined; i++)
      vs.push({ x: unit(bp[`VX${i}`]), y: unit(bp[`VY${i}`]), round: Math.round(num(bp[`KIND${i}`])) !== 0, cx: unit(bp[`CX${i}`]), cy: unit(bp[`CY${i}`]), r: unit(bp[`R${i}`]), sa: num(bp[`SA${i}`]), ea: num(bp[`EA${i}`]) })
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i], nx = vs[(i + 1) % vs.length]
      outlinePts.push({ x: v.x, y: -v.y })
      if (!v.round || v.r <= 0) continue
      // Bogen von v nach nx um (cx, cy); Altium-Winkel laufen gegen den Uhrzeigersinn (y nach oben)
      const a0 = Math.atan2(v.y - v.cy, v.x - v.cx), a1 = Math.atan2(nx.y - v.cy, nx.x - v.cx)
      let sweep = ((v.ea - v.sa) % 360 + 360) % 360 || 360
      const dS = Math.abs(((a0 / DEG - v.sa) % 360 + 540) % 360 - 180), dE = Math.abs(((a0 / DEG - v.ea) % 360 + 540) % 360 - 180)
      const ccw = dS <= dE
      let d = a1 - a0
      if (ccw) { while (d <= 0) d += 2 * Math.PI } else { while (d >= 0) d -= 2 * Math.PI }
      if (Math.abs(Math.abs(d) / DEG - sweep) > 20 && Math.abs(d) > Math.PI * 1.9) sweep = 360
      const n = Math.max(3, Math.ceil(Math.abs(d) * v.r / 0.15))
      for (let k = 1; k < n; k++) { const a = a0 + d * k / n; outlinePts.push({ x: v.cx + v.r * Math.cos(a), y: -(v.cy + v.r * Math.sin(a)) }) }
    }
    // doppelten Schlusspunkt entfernen
    while (outlinePts.length > 3 && Math.hypot(outlinePts[0].x - outlinePts[outlinePts.length - 1].x, outlinePts[0].y - outlinePts[outlinePts.length - 1].y) < 1e-4) outlinePts.pop()
  }
  const allFps = [...footprints, ...freePads]
  const content = emptyBBox()
  for (const f of allFps) for (const p of f.pads) for (const q of padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, content)
  for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, content)
  for (const v of vias) shapeBBox({ t: 'circle', c: v.at, r: v.d / 2, w: 0, fill: true }, content)
  const hasContent = Number.isFinite(content.minX)
  const padCenters = allFps.flatMap(f => f.pads.map(p => p.at))
  const coverage = (loop: Vec2[]) => padCenters.length ? padCenters.filter(p => pointInPoly(p.x, p.y, loop)).length / padCenters.length : 1

  let outline: Vec2[][] = outlinePts.length >= 3 ? [outlinePts] : []
  // Häufig (z. B. nach EasyEDA-Import) ist die Board-Form nicht gesetzt und die Kontur nur auf einer
  // Mechanik-/Keepout-Lage gezeichnet. Dann die kleinste geschlossene Kontur nehmen, die alle Pads umschließt.
  {
    const cur = outline[0]
    const curArea = cur ? Math.abs(polyArea(cur)) : Infinity
    const curOk = cur ? coverage(cur) > 0.98 : false
    let best: Vec2[] | undefined, bestArea = curOk ? curArea * 0.8 : Infinity, bestLayer = ''
    const byLayer = new Map<string, Shape[]>()
    for (const g of graphics) if (/^(Mech\d+|Keepout)$/.test(g.layer) && g.shape.t !== 'poly') { if (!byLayer.has(g.layer)) byLayer.set(g.layer, []); byLayer.get(g.layer)!.push(g.shape) }
    for (const [layer, shapes] of byLayer) for (const loop of chainLoops(shapes, 0.05)) {
      const a = Math.abs(polyArea(loop))
      if (a > 4 && a < bestArea && coverage(loop) > 0.98) { best = loop; bestArea = a; bestLayer = layer }
    }
    if (best) {
      outline = [best]
      // Innenkonturen derselben Lage als Ausschnitte
      for (const loop of chainLoops(byLayer.get(bestLayer)!, 0.05)) if (loop !== best && Math.abs(polyArea(loop)) < bestArea * 0.5 && loop.every(p => pointInPoly(p.x, p.y, best!))) cutouts.push(loop)
      if (cur) warnings.push(`Board-Form in Altium nicht gesetzt oder zu groß – Kontur von Lage „${bestLayer.replace('Mech', 'Mechanical ')}" übernommen.`)
    } else if (!curOk && hasContent) {
      outline = [[{ x: content.minX - 2, y: content.minY - 2 }, { x: content.maxX + 2, y: content.minY - 2 }, { x: content.maxX + 2, y: content.maxY + 2 }, { x: content.minX - 2, y: content.maxY + 2 }]]
      warnings.push('Keine passende Platinenkontur gefunden – Rechteck um alle Elemente angenommen. In Altium „Design » Board Shape » Define from selected objects" ausführen.')
    }
  }
  if (!outline.length) throw new Error('Die Datei enthält weder eine Board-Form noch Kupfer – nichts darzustellen.')
  for (const c of cutouts) outline.push(c)
  // Versorgungsebenen (negative Planes) näherungsweise als durchgehende Kupferfläche
  for (const n of planeIds) {
    const nn = bp[`PLANE${n}NETNAME`]
    zones.push({ layer: `InPlane${n}.Cu`, net: Math.max(0, nets.indexOf(nn ?? '\0')), polys: [outline[0]], holes: [cutouts], filled: true })
  }
  if (planeIds.length) warnings.push(`${planeIds.length} Versorgungsebene(n) (Internal Planes) werden als durchgehende Kupferfläche angenommen; Freistellungen und geteilte Ebenen sind nicht berücksichtigt.`)
  void planeUsed
  if (!allFps.some(f => f.pads.length) && !tracks.length) warnings.push('Die Platine ist leer: keine Bauteile und keine Leiterbahnen gefunden.')
  const bbox = emptyBBox()
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)

  // Bauteile ohne Pads und ohne Bezeichner sind reine Grafik (Logos usw.)
  for (const f of footprints) if (!f.value) f.value = f.props.LibRef ?? ''

  // Freie 3D-Körper (ohne Bauteilbezug) dem Bauteil zuordnen, in dessen Pad-Bereich sie liegen
  for (const m of models3d) {
    if (m.ref) continue
    let best: Footprint | undefined, bestA = Infinity
    for (const f of footprints) {
      if (!f.pads.length) continue
      const xs = f.pads.map(p => p.at.x), ys = f.pads.map(p => p.at.y)
      const x0 = Math.min(...xs) - 1.5, x1 = Math.max(...xs) + 1.5, y0 = Math.min(...ys) - 1.5, y1 = Math.max(...ys) + 1.5
      if (m.at.x < x0 || m.at.x > x1 || m.at.y < y0 || m.at.y > y1) continue
      const a = (x1 - x0) * (y1 - y0)
      if (a < bestA && !models3d.some(o => o.ref === f.ref && o.key !== m.key)) { bestA = a; best = f }
    }
    if (best) { m.ref = best.ref; m.side = best.side }
  }

  const board: Board = {
    maskExpansion,
    models3d: models3d.length ? models3d : undefined, stepData: models3d.length ? stepData : undefined,
    name, source: 'altium', thickness, copperLayers, copperThickness, outline, bbox,
    graphics, texts, tracks, vias, zones, pours: pours.length ? pours : undefined, pourCutouts: pourCutouts.length ? pourCutouts : undefined, footprints: allFps, nets, warnings
  }
  if (fileRules) {
    const d = defaultRules(board), f = fileRules
    board.rules = { ...d, clearance: f.clearance ?? d.clearance, trackWidth: f.trackWidth ?? d.trackWidth, viaDrill: f.viaDrill ?? d.viaDrill, viaDia: f.viaDia ?? d.viaDia, edge: f.edge ?? d.edge, classes: f.classes, partClearance: f.partClearance, origin: 'aus der Altium-Datei' }
  }
  return board
}
