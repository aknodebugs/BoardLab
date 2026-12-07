import type { Board, Footprint, Graphic, Pad, Pour, Shape, TextItem, Vec2, Zone } from '../model'
import { parseSExpr, child, children, num, str, hasAtom, type SExpr } from '../sexpr'
import { add, rotate, chainLoops, emptyBBox, shapeBBox, arcPoints, DEG, padPolygon } from '../geom'

const xy = (e: SExpr[] | undefined): Vec2 => ({ x: num(e?.[1]), y: num(e?.[2]) })

function strokeWidth(e: SExpr[]): number {
  const st = child(e, 'stroke')
  if (st) return num(child(st, 'width')?.[1])
  return num(child(e, 'width')?.[1])
}
function isFilled(e: SExpr[]): boolean {
  const f = child(e, 'fill')
  if (!f) return false
  const v = str(f[1])
  return v === 'solid' || v === 'yes'
}
function ptsOf(e: SExpr[] | undefined): Vec2[] {
  const out: Vec2[] = []
  if (!e) return out
  for (let i = 1; i < e.length; i++) {
    const c = e[i]
    if (!Array.isArray(c)) continue
    if (c[0] === 'xy') out.push({ x: num(c[1]), y: num(c[2]) })
    else if (c[0] === 'arc') {
      const p = arcPoints(xy(child(c, 'start')), xy(child(c, 'mid')), xy(child(c, 'end')))
      for (const q of p) out.push(q)
    }
  }
  return out
}

/** gr_* / fp_* Grafik → Shape (in den Koordinaten der Datei). */
function parseShape(e: SExpr[]): Shape | undefined {
  const kind = str(e[0]).replace(/^(gr|fp)_/, '')
  const w = strokeWidth(e)
  if (kind === 'line') return { t: 'line', a: xy(child(e, 'start')), b: xy(child(e, 'end')), w }
  if (kind === 'rect') {
    const a = xy(child(e, 'start')), b = xy(child(e, 'end'))
    return { t: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], w, fill: isFilled(e) }
  }
  if (kind === 'circle') {
    const c = xy(child(e, 'center')), p = xy(child(e, 'end'))
    return { t: 'circle', c, r: Math.hypot(p.x - c.x, p.y - c.y), w, fill: isFilled(e) }
  }
  if (kind === 'arc') {
    const mid = child(e, 'mid')
    if (mid) return { t: 'arc', a: xy(child(e, 'start')), m: xy(mid), b: xy(child(e, 'end')), w }
    // altes Format: start = Mittelpunkt, end = Startpunkt, angle = Winkel
    const c = xy(child(e, 'start')), s = xy(child(e, 'end')), ang = num(child(e, 'angle')?.[1])
    const rot = (deg: number): Vec2 => {
      const a = deg * DEG, dx = s.x - c.x, dy = s.y - c.y
      return { x: c.x + dx * Math.cos(a) - dy * Math.sin(a), y: c.y + dx * Math.sin(a) + dy * Math.cos(a) }
    }
    return { t: 'arc', a: s, m: rot(ang / 2), b: rot(ang), w }
  }
  if (kind === 'poly') {
    const pts = ptsOf(child(e, 'pts'))
    if (pts.length < 2) return undefined
    return { t: 'poly', pts, w, fill: child(e, 'fill') ? isFilled(e) : true }
  }
  if (kind === 'curve') {
    const p = ptsOf(child(e, 'pts'))
    if (p.length < 4) return undefined
    const pts: Vec2[] = []
    for (let i = 0; i <= 16; i++) {
      const t = i / 16, u = 1 - t
      pts.push({
        x: u * u * u * p[0].x + 3 * u * u * t * p[1].x + 3 * u * t * t * p[2].x + t * t * t * p[3].x,
        y: u * u * u * p[0].y + 3 * u * u * t * p[1].y + 3 * u * t * t * p[2].y + t * t * t * p[3].y
      })
    }
    return { t: 'poly', pts, w, fill: false }
  }
  return undefined
}

function transformShape(s: Shape, at: Vec2, rot: number): Shape {
  const T = (p: Vec2) => add(rotate(p, rot), at)
  if (s.t === 'line') return { ...s, a: T(s.a), b: T(s.b) }
  if (s.t === 'arc') return { ...s, a: T(s.a), m: T(s.m), b: T(s.b) }
  if (s.t === 'circle') return { ...s, c: T(s.c) }
  return { ...s, pts: s.pts.map(T) }
}

function isHidden(e: SExpr[]): boolean {
  if (hasAtom(e, 'hide')) return true
  const h = child(e, 'hide')
  if (h && str(h[1]) !== 'no') return true
  const eff = child(e, 'effects')
  if (eff) {
    if (hasAtom(eff, 'hide')) return true
    const h2 = child(eff, 'hide')
    if (h2 && str(h2[1]) !== 'no') return true
  }
  return false
}

function parseText(e: SExpr[], text: string): TextItem | undefined {
  const at = child(e, 'at')
  const layerE = child(e, 'layer')
  if (!at || !layerE) return undefined
  const eff = child(e, 'effects')
  const font = eff && child(eff, 'font')
  const size = font ? num(child(font, 'size')?.[2], 1) : 1
  const thickness = font ? num(child(font, 'thickness')?.[1], size * 0.15) : size * 0.15
  const just = eff && child(eff, 'justify')
  return {
    layer: str(layerE[1]), text, at: xy(at), rot: num(at[3]), size, thickness,
    mirror: !!just && hasAtom(just, 'mirror'),
    justify: just ? (hasAtom(just, 'left') ? 'left' : hasAtom(just, 'right') ? 'right' : 'center') : 'center'
  }
}

export function importKicadPcb(text: string, name = 'Board'): Board {
  const root = parseSExpr(text)[0]
  if (!Array.isArray(root) || root[0] !== 'kicad_pcb') throw new Error('Keine gültige .kicad_pcb-Datei')
  const warnings: string[] = []

  // --- Lagen ---
  const cuNames: string[] = []
  for (const l of (child(root, 'layers') ?? []).slice(1)) {
    if (Array.isArray(l) && str(l[1]).endsWith('.Cu')) cuNames.push(str(l[1]))
  }
  const rank = (n: string) => n === 'F.Cu' ? -1 : n === 'B.Cu' ? 1e6 : Number(n.replace(/\D/g, '')) || 0
  cuNames.sort((a, b) => rank(a) - rank(b))
  if (!cuNames.length) cuNames.push('F.Cu', 'B.Cu')
  const allCu = cuNames

  const copperThickness: Record<string, number> = {}
  for (const n of cuNames) copperThickness[n] = n === 'F.Cu' || n === 'B.Cu' ? 0.035 : 0.0175
  const setup = child(root, 'setup')
  const stackup = setup && child(setup, 'stackup')
  if (stackup) for (const l of children(stackup, 'layer')) {
    const n = str(l[1]); const t = child(l, 'thickness')
    if (n.endsWith('.Cu') && t) copperThickness[n] = num(t[1], copperThickness[n])
  }
  const general = child(root, 'general')
  const thickness = num(general && child(general, 'thickness')?.[1], 1.6) || 1.6

  // --- Netze ---
  const nets: string[] = ['']
  const netByNum = new Map<number, number>([[0, 0]])
  const netByName = new Map<string, number>([['', 0]])
  for (const n of children(root, 'net')) {
    const nm = str(n[2])
    if (num(n[1]) === 0) continue
    netByNum.set(num(n[1]), nets.length); netByName.set(nm, nets.length); nets.push(nm)
  }
  const netOf = (e: SExpr[]): number => {
    const n = child(e, 'net')
    if (!n) return 0
    const a = str(n[1])
    if (/^-?\d+$/.test(a) && n.length <= 3 && netByNum.has(Number(a))) {
      return netByNum.get(Number(a))!
    }
    const nm = n.length > 2 ? str(n[2]) : a
    let idx = netByName.get(nm)
    if (idx === undefined) { idx = nets.length; nets.push(nm); netByName.set(nm, idx) }
    return idx
  }
  const resolveLayers = (e: SExpr[] | undefined): string[] => {
    const out = new Set<string>()
    if (!e) return []
    for (let i = 1; i < e.length; i++) {
      const l = str(e[i])
      if (!l) continue
      if (l === '*.Cu') allCu.forEach(c => out.add(c))
      else if (l === 'F&B.Cu') { out.add('F.Cu'); out.add('B.Cu') }
      else if (l.startsWith('*.')) { out.add('F' + l.slice(1)); out.add('B' + l.slice(1)) }
      else out.add(l)
    }
    return [...out]
  }

  const graphics: Graphic[] = []
  const texts: TextItem[] = []
  const tracks: Board['tracks'] = []
  const vias: Board['vias'] = []
  const zones: Zone[] = []
  const pours: Pour[] = []
  const pourCutouts: { layer: string; poly: Vec2[] }[] = []
  const footprints: Footprint[] = []
  let unfilledZones = 0

  for (let i = 1; i < root.length; i++) {
    const e = root[i]
    if (!Array.isArray(e)) continue
    const h = str(e[0])
    if (h === 'segment') {
      tracks.push({ layer: str(child(e, 'layer')?.[1]), a: xy(child(e, 'start')), b: xy(child(e, 'end')), w: num(child(e, 'width')?.[1]), net: netOf(e) })
    } else if (h === 'arc') {
      tracks.push({ layer: str(child(e, 'layer')?.[1]), a: xy(child(e, 'start')), m: xy(child(e, 'mid')), b: xy(child(e, 'end')), w: num(child(e, 'width')?.[1]), net: netOf(e) })
    } else if (h === 'via') {
      vias.push({ at: xy(child(e, 'at')), d: num(child(e, 'size')?.[1]), drill: num(child(e, 'drill')?.[1]), net: netOf(e) })
    } else if (h === 'zone') {
      const ko = child(e, 'keepout')
      if (ko) {
        // Sperrzone: hält gegossene Kupferflächen frei, wenn sie das Füllen verbietet
        if (str(child(ko, 'copperpour')?.[1]) === 'not_allowed') for (const layer of resolveLayers(child(e, 'layers') ?? child(e, 'layer')).filter(l => l.endsWith('.Cu'))) for (const p of children(e, 'polygon').map(q => ptsOf(child(q, 'pts'))).filter(q => q.length >= 3)) pourCutouts.push({ layer, poly: p })
        continue
      }
      const net = netOf(e)
      // Vorgabe der Fläche (Umriss und Regeln) – daraus kann der Layout-Editor neu füllen
      const zl = resolveLayers(child(e, 'layers') ?? child(e, 'layer')).filter(l => l.endsWith('.Cu'))
      const cp = child(e, 'connect_pads'), mode = cp && !Array.isArray(cp[1]) ? str(cp[1]) : ''
      const fl = child(e, 'fill')
      const firstPour = new Map<string, number>()
      for (const o of children(e, 'polygon').map(p => ptsOf(child(p, 'pts'))).filter(p => p.length >= 3)) for (const layer of zl) {
        if (!firstPour.has(layer)) firstPour.set(layer, pours.length)
        pours.push({
          layer, net, outline: o, clearance: num(child(cp ?? [], 'clearance')?.[1]) || 0.2, edgeClearance: 0.3,
          minWidth: num(child(e, 'min_thickness')?.[1]) || 0.2, connect: mode === 'yes' ? 'solid' : mode === 'no' ? 'none' : 'relief',
          thermalGap: num(child(fl ?? [], 'thermal_gap')?.[1]) || 0.5, spokeWidth: num(child(fl ?? [], 'thermal_bridge_width')?.[1]) || 0.5,
          removeIslands: num(child(fl ?? [], 'island_removal_mode')?.[1]) !== 1, priority: num(child(e, 'priority')?.[1])
        })
      }      const fills = children(e, 'filled_polygon')
      if (fills.length) {
        const byLayer = new Map<string, Vec2[][]>()
        for (const f of fills) {
          const l = str(child(f, 'layer')?.[1]) || str(child(e, 'layer')?.[1])
          const p = ptsOf(child(f, 'pts'))
          if (p.length >= 3) { if (!byLayer.has(l)) byLayer.set(l, []); byLayer.get(l)!.push(p) }
        }
        for (const [layer, polys] of byLayer) zones.push({ layer, net, polys, filled: true, pour: firstPour.get(layer) })
      } else {
        const ls = resolveLayers(child(e, 'layers') ?? child(e, 'layer'))
        const polys = children(e, 'polygon').map(p => ptsOf(child(p, 'pts'))).filter(p => p.length >= 3)
        if (polys.length) { unfilledZones++; for (const layer of ls) zones.push({ layer, net, polys, filled: false, pour: firstPour.get(layer) }) }
      }
    } else if (h.startsWith('gr_')) {
      const layer = str(child(e, 'layer')?.[1])
      if (h === 'gr_text') { const t = parseText(e, str(e[1])); if (t && !isHidden(e)) texts.push(t) }
      else { const s = parseShape(e); if (s) graphics.push({ layer, shape: s }) }
    } else if (h === 'footprint' || h === 'module') {
      footprints.push(parseFootprint(e))
    }
  }
  if (unfilledZones) warnings.push(`${unfilledZones} Kupferfläche(n) ohne gespeicherte Füllung – Umriss wird als Vollfläche angenommen. In KiCad „Alle Zonen füllen" (B) und speichern.`)

  function parseFootprint(e: SExpr[]): Footprint {
    const atE = child(e, 'at')
    const at = xy(atE), rot = num(atE?.[3])
    const layer = str(child(e, 'layer')?.[1], 'F.Cu')
    const props: Record<string, string> = {}
    const fpTexts: TextItem[] = []
    let ref = '', value = ''
    const pushText = (c: SExpr[], text: string) => {
      if (isHidden(c)) return
      const t = parseText(c, text)
      if (!t) return
      t.at = add(rotate(t.at, rot), at)
      fpTexts.push(t)
    }
    for (const c of children(e, 'fp_text')) {
      const kind = str(c[1]), text = str(c[2])
      if (kind === 'reference') ref = text
      else if (kind === 'value') value = text
      pushText(c, text)
    }
    for (const c of children(e, 'property')) {
      const k = str(c[1]), v = str(c[2])
      props[k] = v
      if (k === 'Reference') ref = v
      else if (k === 'Value') value = v
      if (child(c, 'at') && child(c, 'layer')) pushText(c, v)
    }
    for (const t of fpTexts) t.text = t.text.replace(/\$\{REFERENCE\}|%R/g, ref).replace(/\$\{VALUE\}|%V/g, value)

    const localGraphics: Graphic[] = []
    const fpGraphics: Graphic[] = []
    for (let i = 1; i < e.length; i++) {
      const c = e[i]
      if (!Array.isArray(c)) continue
      const h = str(c[0])
      if (!h.startsWith('fp_') || h === 'fp_text') continue
      const s = parseShape(c)
      if (!s) continue
      const l = str(child(c, 'layer')?.[1])
      localGraphics.push({ layer: l, shape: s })
      fpGraphics.push({ layer: l, shape: transformShape(s, at, rot) })
    }

    const pads: Pad[] = []
    // Lötstopp-Aufweitung und eigener Abstand: am Pad oder für den ganzen Footprint; Pad-Eigenschaft nennt Passermarke/Prüfpunkt
    const fpMask = child(e, 'solder_mask_margin'), fpClr = num(child(e, 'clearance')?.[1])
    const cuProps: string[] = [] // Pad-Eigenschaft je Kupfer-Pad
    for (const p of children(e, 'pad')) {
      const prop = str(child(p, 'property')?.[1])
      const maskE = child(p, 'solder_mask_margin') ?? fpMask, mask = maskE ? num(maskE[1]) : 0
      const clr = num(child(p, 'clearance')?.[1], fpClr)
      const pAt = child(p, 'at')
      const local = xy(pAt)
      const sz = child(p, 'size')
      const typ = str(p[2])
      let shape = str(p[3]) as Pad['shape']
      if (shape as string === 'trapezoid') shape = 'rect'
      const drillE = child(p, 'drill')
      let drill: Pad['drill']
      if (drillE) {
        if (str(drillE[1]) === 'oval') drill = { d: num(drillE[2]), w: num(drillE[3], num(drillE[2])) }
        else if (typeof drillE[1] === 'string') drill = { d: num(drillE[1]) }
      }
      pads.push({
        num: str(p[1]),
        type: typ === 'thru_hole' ? 'thru' : typ === 'np_thru_hole' ? 'np_thru' : typ === 'connect' ? 'connect' : 'smd',
        shape, local, at: add(rotate(local, rot), at), rot: num(pAt?.[3]),
        size: { x: num(sz?.[1]), y: num(sz?.[2]) },
        rratio: num(child(p, 'roundrect_rratio')?.[1], 0.25),
        drill: drill && drill.d > 0 ? drill : undefined,
        layers: resolveLayers(child(p, 'layers')),
        net: netOf(p),
        ...(mask ? { maskGrow: mask } : {}),
        ...(clr > 0 ? { clearance: clr } : {})
      })
      const q = pads[pads.length - 1]
      if (q.type !== 'np_thru' && (q.type === 'thru' || q.layers.some(l => l.endsWith('.Cu')))) cuProps.push(prop)
    }
    // Rolle nur, wenn jedes Kupfer-Pad sie trägt: Ein IC mit eingebetteten lokalen Passermarken oder ein Stecker mit
    // einem Prüf-Pad bleibt ein normales Bauteil (Stückliste, Bestückung)
    const role: Footprint['role'] = !cuProps.length ? undefined
      : cuProps.every(x => /^pad_prop_fiducial/.test(x)) ? 'fiducial'
        : cuProps.every(x => x === 'pad_prop_testpoint') ? 'test' : undefined
    const attr = child(e, 'attr')
    const dnpE = child(e, 'dnp')
    const models = children(e, 'model').map(m => {
      const v3 = (n: string, d: number): [number, number, number] => {
        const c = child(m, n) ?? (n === 'offset' ? child(m, 'at') : undefined)
        const x = c && child(c, 'xyz')
        return x ? [num(x[1], d), num(x[2], d), num(x[3], d)] : [d, d, d]
      }
      return { path: str(m[1]), offset: v3('offset', 0), scale: v3('scale', 1), rotate: v3('rotate', 0) }
    })
    return {
      ref, value, lib: str(e[1]), at, rot, side: layer.startsWith('B.') ? 'bottom' : 'top',
      pads, graphics: fpGraphics, localGraphics, texts: fpTexts, models, props,
      dnp: (!!attr && hasAtom(attr, 'dnp')) || (!!dnpE && str(dnpE[1]) !== 'no'),
      excludeFromBom: !!attr && hasAtom(attr, 'exclude_from_bom'),
      excludeFromPos: !!attr && hasAtom(attr, 'exclude_from_pos_files'),
      tht: (!!attr && hasAtom(attr, 'through_hole')) || pads.some(p => p.type === 'thru'),
      ...(role ? { role } : {})
    }
  }

  // --- Kontur ---
  const edge: Shape[] = graphics.filter(g => g.layer === 'Edge.Cuts').map(g => g.shape)
  for (const f of footprints) for (const g of f.graphics) if (g.layer === 'Edge.Cuts') edge.push(g.shape)
  let outline = chainLoops(edge)
  const bbox = emptyBBox()
  if (outline.length) {
    for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)
  } else {
    for (const t of tracks) { shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, bbox) }
    for (const f of footprints) for (const p of f.pads) for (const q of padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, bbox)
    if (!Number.isFinite(bbox.minX)) { bbox.minX = 0; bbox.minY = 0; bbox.maxX = 50; bbox.maxY = 30 }
    bbox.minX -= 2; bbox.minY -= 2; bbox.maxX += 2; bbox.maxY += 2
    outline = [[{ x: bbox.minX, y: bbox.minY }, { x: bbox.maxX, y: bbox.minY }, { x: bbox.maxX, y: bbox.maxY }, { x: bbox.minX, y: bbox.maxY }]]
    warnings.push('Keine geschlossene Platinenkontur (Edge.Cuts) gefunden – Rechteck um alle Elemente angenommen.')
  }

  return {
    maskExpansion: setup && child(setup, 'pad_to_mask_clearance') ? num(child(setup, 'pad_to_mask_clearance')?.[1]) : undefined,
    name, source: 'kicad', thickness, copperLayers: cuNames, copperThickness,
    outline, bbox, graphics, texts, tracks, vias, zones, pours: pours.length ? pours : undefined, pourCutouts: pourCutouts.length ? pourCutouts : undefined, footprints, nets, warnings
  }
}
