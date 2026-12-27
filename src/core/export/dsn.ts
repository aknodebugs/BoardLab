// Übergabe an einen Autorouter im Specctra-Format: DSN schreiben (Platine, Bauteile, Netze, Regeln) und die
// Antwort (SES, „Session") wieder einlesen. Erprobtes Gegenstück ist Freerouting; das Format lesen auch andere Router.
import { lockPlanes } from '../edit/route/planes'
import { isBanned, viaLayers, viaSpan, type Board, type Pad, type Track, type Vec2, type Via } from '../model'
import { arcPoints, capsule, circlePoints, drillOutline, drillPos, padOutline } from '../geom'
import { limitsOf, netRules, pairClearance, rulesOf, type DesignRules } from '../rules'
import { analyzeCopper } from '../edit/copper'
import { parseSExpr, type SExpr } from '../sexpr'

export interface DsnOptions {
  /** Vorhandene Leiterbahnen und Vias mitgeben und schützen – der Router verlegt nur den Rest. */
  keepWiring: boolean
  /** Kupferflächen als Versorgungsflächen mitgeben: Der Router schließt deren Pins kurz (bei SMD mit einem Via) an die Fläche an, statt das Netz mit Leiterbahnen zu verlegen. */
  pourAsPlane: boolean
}
export interface DsnResult { text: string; nets: number; /** Netze, die über ihre Kupferfläche angeschlossen werden */ planes: string[]; pins: number; /** die Maße, mit denen verlegt wird */ rules: DesignRules }

const um = (mm: number) => String(Math.round(mm * 10000) / 10)
/** Das Format kennt kein Anführungszeichen im Namen */
const bare = (s: string) => s.replace(/"/g, "'")
const q = (s: string) => '"' + bare(s) + '"'
/** Mit Bindestrich immer in Anführungszeichen: „MH-1-2" ließe offen, wo der Bezeichner aufhört – der Router findet dann keinen Pin */
const id = (s: string) => /^[\w.+*#$%&/<>=~@]+$/.test(s) ? s : q(s)
/** Namen der Reihe nach eindeutig machen: R1, R1 → R1, R1@2 */
const unique = (names: string[]): string[] => {
  const used = new Set<string>(), given = new Set(names)
  return names.map(n => { let u = n; for (let k = 2; used.has(u) || (u !== n && given.has(u)); k++) u = `${n}@${k}`; used.add(u); return u })
}
/** Netznamen, wie sie in der Übergabe stehen; beim Einlesen der Antwort gelten dieselben */
const dsnNets = (b: Board): string[] => unique(b.nets.map((n, i) => bare(n || `Netz_${i}`)))
const P = (p: Vec2, o: Vec2 = { x: 0, y: 0 }) => `${um(p.x - o.x)} ${um(-(p.y - o.y))}`
/** Via mit Restring: Vorgaben ohne Ring (Durchmesser kaum über der Bohrung) werden auf Bohrung + 0,3 mm angehoben. */
const viaFor = (d: number, drill: number) => d < drill + 0.2 ? Math.round((drill + 0.3) * 1000) / 1000 : d
const mode = (v: number[]) => { const c = new Map<number, number>(); for (const x of v) { const k = Math.round(x * 1000) / 1000; c.set(k, (c.get(k) ?? 0) + 1) } return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] }
/** Regeln für den Router. Hat die Platine keine eigenen Regeln, wäre die Vorgabe die Fertigungsgrenze – verlegt wird dann so, wie die Platine schon verlegt ist, sonst mit üblichen Maßen. */
export function routeRules(board: Board): DesignRules {
  const r = rulesOf(board)
  if (board.rules) {
    // verlegt wird mit den Standardmaßen, geprüft gegen die Untergrenzen
    const viaDrill = Math.max(r.viaDrill, r.viaStd?.drill ?? 0), viaDia = Math.max(r.viaDia, r.viaStd?.d ?? 0)
    return { ...r, trackWidth: Math.max(r.trackWidth, r.trackStd ?? 0), viaDrill, viaDia: viaFor(viaDia, viaDrill), classes: r.classes.map(c => c.trackStd ? { ...c, trackWidth: Math.max(c.trackWidth ?? r.trackWidth, c.trackStd) } : c) }
  }
  const drill = mode(board.vias.map(v => v.drill)) ?? 0.3, dia = mode(board.vias.filter(v => Math.abs(v.drill - drill) < 1e-3).map(v => v.d)) ?? 0.6
  return { ...r, clearance: Math.max(r.clearance, 0.15), trackWidth: Math.max(r.trackWidth, mode(board.tracks.map(t => t.w)) ?? 0.25), viaDrill: Math.max(r.viaDrill, drill), viaDia: viaFor(Math.max(r.viaDia, dia), Math.max(r.viaDrill, drill)) }
}
/** Paare der Abstandstabelle innerhalb einer Netzklasse – so liest Freerouting den Abstand von Netzen derselben Klasse untereinander. */
const INNER_PAIRS = ['wire_wire', 'wire_pin', 'wire_smd', 'wire_via', 'pin_pin', 'pin_smd', 'pin_via', 'smd_smd', 'smd_via', 'via_via'].join(' ')
export const viaName = (b: Board, d: number, drill: number, on = b.copperLayers) => `Via[${b.copperLayers.indexOf(on[0])}-${b.copperLayers.indexOf(on[on.length - 1])}]_${Math.round(d * 1000)}:${Math.round(drill * 1000)}_um`

/**
 * Pads mit eigenem, größerem Abstand (Passermarke): Sperrfläche um das Pad auf seinen Kupferlagen, damit der Router den
 * Hof frei lässt – wie bei den Bohrungen um den vollen Abstand erweitert. Nur für Pads ohne Netz: Über einem Netz-Pad
 * sperrte sie auch dessen eigene Leiterbahn aus.
 */
function padKeepouts(board: Board, rules: DesignRules): string[] {
  const out: string[] = []
  for (const f of board.footprints) for (const p of f.pads) {
    const need = p.clearance ?? 0
    if (p.type === 'np_thru' || p.net || need <= rules.clearance + 1e-6) continue
    const layers = p.type === 'thru' ? ['signal'] : p.layers.filter(l => board.copperLayers.includes(l))
    const circle = p.shape === 'circle' || (p.shape === 'oval' && Math.abs(p.size.x - p.size.y) < 1e-6)
    const poly = circle ? [] : padOutline(p, need)
    for (const l of layers) out.push(circle
      ? `    (keepout "" (circle ${l} ${um(p.size.x + 2 * need)} ${P(p.at)}))`
      : `    (keepout "" (polygon ${l} 0 ${[...poly, poly[0]].map(v => P(v)).join(' ')}))`)
  }
  return out
}

const loop = (l: Vec2[]) => [...l, l[0]].map(v => P(v)).join(' ')
/**
 * Sperrbereiche der Platine und Kupfer ohne Netz (Zeichnungen, Texte, lose Bahnen). Wo Bahnen verboten sind, darf auch
 * kein Via hin (keepout); ist nur das Via verboten, sperrt via_keepout. Kupfer, das an einem Netz oder an den Pads des
 * eigenen Bauteils hängt, bleibt frei – sonst käme auch die eigene Bahn nicht mehr heran.
 */
function areaKeepouts(board: Board): string[] {
  const cu = board.copperLayers, out: string[] = []
  for (const k of board.pourCutouts ?? []) {
    const kind = isBanned(k, 'track') ? 'keepout' : isBanned(k, 'via') ? 'via_keepout' : null
    if (kind && k.poly.length >= 3 && (k.layer === '*' || cu.includes(k.layer))) out.push(`    (${kind} "" (polygon ${k.layer === '*' ? 'signal' : k.layer} 0 ${loop(k.poly)}))`)
  }
  for (const o of analyzeCopper(board, 0, true).owners) {
    if (!o.free || o.net || o.allow || o.bridges) continue
    const t = o.kind === 'track' ? board.tracks[o.i] : null, v = o.kind === 'via' ? board.vias[o.i] : null
    const polys = o.poly ? [o.poly] : t ? (t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b]).flatMap((p, i, l) => i ? [capsule(l[i - 1], p, t.w / 2)] : []) : v ? [circlePoints(v.at, v.d / 2)] : (o.segs ?? []).map(s => capsule(s.a, s.b, Math.max(s.r, 0.01)))
    for (const l of o.layers) for (const p of polys) if (p.length >= 3) out.push(`    (keepout "" (polygon ${cu[l]} 0 ${loop(p)}))`)
  }
  return out
}

export function exportDsn(board: Board, opt: DsnOptions = { keepWiring: true, pourAsPlane: true }): DsnResult {
  const rules = routeRules(board), nr = netRules(board, rules).map(r => ({ ...r, viaDia: viaFor(r.viaDia, r.viaDrill) }))
  const cu = board.copperLayers, names = dsnNets(board), netName = (n: number) => names[n] ?? `Netz_${n}`
  // Auf einem Nutzen gibt es R1 mehrfach: Mit demselben Namen hielte der Router alle für ein Bauteil und schlösse ihre Netze kurz
  const refs = unique(board.footprints.map((f, i) => bare(f.ref || `X${i + 1}`)))
  const L: string[] = []
  const pourNets = new Set(opt.pourAsPlane ? (board.pours ?? []).map(p => p.net).filter(n => n > 0) : [])
  const routed = (n: number) => n > 0
  const via = viaName(board, rules.viaDia, rules.viaDrill)

  L.push(`(pcb ${q(board.name || 'Platine')}`)
  L.push('  (parser', '    (string_quote ")', '    (space_in_quoted_tokens on)', '    (host_cad "BoardLab")', '    (host_version "1")', '  )')
  L.push('  (resolution um 10)', '  (unit um)', '  (structure')
  // Masseebenen als Versorgungslage: Dort legt der Autorouter keine Bahnen, Vias verbinden sie trotzdem
  const closed = new Set(lockPlanes(board).ground)
  cu.forEach((l, i) => L.push(`    (layer ${l}`, `      (type ${closed.has(l) ? 'power' : 'signal'})`, `      (property (index ${i}))`, '    )'))
  const outer = board.outline[0] ?? [{ x: board.bbox.minX, y: board.bbox.minY }, { x: board.bbox.maxX, y: board.bbox.minY }, { x: board.bbox.maxX, y: board.bbox.maxY }, { x: board.bbox.minX, y: board.bbox.maxY }]
  L.push(`    (boundary (path pcb 0 ${[...outer, outer[0]].map(p => P(p)).join(' ')}))`)
  for (const cut of board.outline.slice(1)) L.push(`    (keepout "" (polygon signal 0 ${[...cut, cut[0]].map(p => P(p)).join(' ')}))`)
  // Bohrungen ohne Kupfer: Sperrfläche auf allen Lagen, Langlöcher in ihrer Form
  const hole = Math.max(rules.clearance, limitsOf(rules, board).npthToTrack)
  for (const f of board.footprints) for (const p of f.pads) if (p.type === 'np_thru') L.push(p.drill?.w && p.drill.w !== p.drill.d
    ? `    (keepout "" (polygon signal 0 ${loop(drillOutline(p, hole))}))`
    : `    (keepout "" (circle signal ${um((p.drill?.d ?? Math.max(p.size.x, p.size.y)) + 2 * hole)} ${P(drillPos(p))}))`)
  L.push(...padKeepouts(board, rules), ...areaKeepouts(board))
  for (const p of board.pours ?? []) if (pourNets.has(p.net) && cu.includes(p.layer)) L.push(`    (plane ${q(netName(p.net))} (polygon ${p.layer} 0 ${[...p.outline, p.outline[0]].map(x => P(x)).join(' ')}))`)
  L.push(`    (via ${q(via)})`)
  L.push('    (rule', `      (width ${um(rules.trackWidth)})`, `      (clearance ${um(rules.clearance)})`, `      (clearance ${um(rules.clearance)} (type default_smd))`, `      (clearance ${um(Math.min(rules.clearance, 0.1))} (type smd_smd))`, '    )', '  )')

  // Bauteile: je Bauteil ein eigenes Bild mit absolut gedrehten Pads – so braucht es weder Drehung noch Spiegelung
  const stacks = new Map<string, string>()
  const stackOf = (p: Pad): string => {
    const layers = p.type === 'thru' ? cu : p.layers.filter(l => l.endsWith('.Cu') && cu.includes(l))
    const key = `${p.shape}|${p.size.x}|${p.size.y}|${((p.rot % 360) + 360) % 360}|${p.rratio}|${p.poly ? p.poly.map(v => `${um(v.x)},${um(v.y)}`).join(' ') : ''}|${layers.join(',')}`
    let name = stacks.get(key)
    if (!name) {
      name = `Pad_${stacks.size + 1}_${Math.round(p.size.x * 1000)}x${Math.round(p.size.y * 1000)}`
      const circle = p.shape === 'circle' || (p.shape === 'oval' && Math.abs(p.size.x - p.size.y) < 1e-6)
      const poly = circle ? [] : padOutline({ ...p, at: { x: 0, y: 0 } })
      const shapes = layers.map(l => circle ? `      (shape (circle ${l} ${um(p.size.x)}))` : `      (shape (polygon ${l} 0 ${[...poly, poly[0]].map(v => P(v)).join(' ')}))`)
      stacks.set(key, name); stackDefs.push(`    (padstack ${q(name)}`, ...shapes, '      (attach off)', '    )')
    }
    return name
  }
  const stackDefs: string[] = [], images: string[] = [], places: string[] = []
  const pinOf = new Map<string, string>() // "fi:pi" → Bezeichner-Pin
  let pins = 0
  board.footprints.forEach((f, fi) => {
    const ref = refs[fi]
    const used = new Map<string, number>(), lines: string[] = []
    f.pads.forEach((p, pi) => {
      if (p.type === 'np_thru' || !(p.type === 'thru' || p.layers.some(l => l.endsWith('.Cu') && cu.includes(l)))) return
      const base = p.num || 'P', k = used.get(base) ?? 0; used.set(base, k + 1)
      const num = k ? `${base}@${k}` : base
      lines.push(`      (pin ${q(stackOf(p))} ${id(num)} ${P(p.at, f.at)})`)
      pinOf.set(fi + ':' + pi, `${id(ref)}-${id(num)}`); pins++
    })
    if (!lines.length) return
    images.push(`    (image ${q('B_' + ref)}`, ...lines, '    )')
    places.push(`    (component ${q('B_' + ref)}`, `      (place ${id(ref)} ${P(f.at)} front 0 (PN ${q(f.value || ref)}))`, '    )')
  })
  L.push('  (placement', ...places, '  )')
  const viaSizes = new Map<string, { d: number; on: string[] }>([[via, { d: rules.viaDia, on: cu }]])
  for (const r of nr) viaSizes.set(viaName(board, r.viaDia, r.viaDrill), { d: r.viaDia, on: cu })
  if (opt.keepWiring) for (const v of board.vias) { const on = viaLayers(v, board.copperLayers); viaSizes.set(viaName(board, v.d, v.drill, on), { d: v.d, on }) }
  for (const [name, { d, on }] of viaSizes) stackDefs.push(`    (padstack ${q(name)}`, ...on.map(l => `      (shape (circle ${l} ${um(d)}))`), '      (attach off)', '    )')
  L.push('  (library', ...images, ...stackDefs, '  )')

  // Netze und Klassen
  const members = new Map<number, string[]>()
  board.footprints.forEach((f, fi) => f.pads.forEach((p, pi) => { const pin = pinOf.get(fi + ':' + pi); if (pin && routed(p.net)) { const l = members.get(p.net) ?? []; l.push(pin); members.set(p.net, l) } }))
  L.push('  (network')
  const nets = [...members.keys()].sort((a, b) => a - b)
  for (const n of nets) L.push(`    (net ${q(netName(n))}`, `      (pins ${members.get(n)!.join(' ')})`, '    )')
  const groups = new Map<string, number[]>()
  for (const n of nets) {
    // Paare, deren Bahnen enger liegen dürfen als die Klasse es verlangt, bekommen eine eigene Klasse
    const r = nr[n], q = r.pair, close = q && pairClearance(nr, n, q.net, rules.clearance), tight = q && close! < (r.inner ?? r.clearance) - 1e-9
    const k = `${r.trackWidth}|${r.clearance}|${r.viaDia}|${r.viaDrill}|${tight ? close : r.inner !== undefined && r.inner !== r.clearance ? r.inner : ''}|${tight ? Math.min(n, q.net) : ''}`; const g = groups.get(k) ?? []; g.push(n); groups.set(k, g)
  }
  let ci = 0
  for (const [k, g] of groups) {
    const [w, c, vd, vdr] = k.split('|').map(Number), inner = k.split('|')[4], cname = ci++ ? 'K' + ci : 'default'
    // Abstand innerhalb der Klasse (z. B. Netzspannung gegen Netzspannung) als eigenes Paar der Abstandstabelle
    L.push(`    (class ${cname} ${g.map(n => q(netName(n))).join(' ')}`, `      (circuit (use_via ${q(viaName(board, vd, vdr))}))`, `      (rule (width ${um(w)}) (clearance ${um(c)})${inner ? ` (clearance ${um(+inner)} (type ${INNER_PAIRS}))` : ''})`, '    )')
  }
  L.push('  )')

  // Vorhandene Verdrahtung, geschützt
  L.push('  (wiring')
  if (opt.keepWiring) {
    for (const t of board.tracks) {
      if (!routed(t.net) || !cu.includes(t.layer)) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b]
      for (let i = 1; i < pts.length; i++) L.push(`    (wire (path ${t.layer} ${um(t.w)} ${P(pts[i - 1])} ${P(pts[i])}) (net ${q(netName(t.net))}) (type protect))`)
    }
    for (const v of board.vias) if (routed(v.net)) L.push(`    (via ${q(viaName(board, v.d, v.drill, viaLayers(v, board.copperLayers)))} ${P(v.at)} (net ${q(netName(v.net))}) (type protect))`)
  }
  L.push('  )', ')')
  return { text: L.join('\n') + '\n', nets: nets.length, planes: [...pourNets].filter(n => members.has(n)).map(n => board.nets[n] || netName(n)), pins, rules }
}

// ---------- SES einlesen ----------

export interface SesResult { board: Board; tracks: number; vias: number; nets: number; unknownNets: string[] }
const isList = (e: SExpr | undefined): e is SExpr[] => Array.isArray(e)
const kids = (e: SExpr[], name: string) => e.filter((c): c is SExpr[] => isList(c) && c[0] === name)
const kid = (e: SExpr[] | undefined, name: string) => e ? kids(e, name)[0] : undefined
const UNIT: Record<string, number> = { um: 0.001, mm: 1, mil: 0.0254, inch: 25.4, cm: 10 }

/**
 * Liest das Ergebnis des Routers. keepWiring wie beim Export: Dann bleibt die vorhandene Verdrahtung stehen und nur
 * neue Stücke kommen dazu; sonst wird die Verdrahtung der verlegten Netze durch die des Routers ersetzt.
 */
export function importSes(board: Board, text: string, opt: { keepWiring: boolean } = { keepWiring: true }): SesResult {
  const end = { open: 0 }, root = parseSExpr(text.replace(/\(\s*string_quote[^)]*\)/g, ''), end).find(e => isList(e) && e[0] === 'session') as SExpr[] | undefined
  if (!root) throw new Error('Das ist keine Specctra-Session (.ses).')
  if (end.open) throw new Error('Die Session (.ses) ist abgeschnitten – ein Teil der Leiterbahnen fehlt. Bitte im Router noch einmal speichern.')
  const routes = kid(root, 'routes')
  if (!routes) throw new Error('Die Session enthält keine Leiterbahnen (Abschnitt „routes" fehlt).')
  const res = kid(routes, 'resolution') ?? kid(root, 'resolution')
  const k = (UNIT[String(res?.[1] ?? 'um')] ?? 0.001) / (Number(res?.[2]) || 1)
  const pt = (x: SExpr, y: SExpr): Vec2 => ({ x: Math.round(Number(x) * k * 1e5) / 1e5, y: Math.round(-Number(y) * k * 1e5) / 1e5 })
  // Via-Größen: aus dem Namen, sonst aus der mitgelieferten Beschreibung
  const lib = kid(routes, 'library_out'), viaD = new Map<string, number>()
  for (const ps of lib ? kids(lib, 'padstack') : []) { const c = kid(kid(ps, 'shape'), 'circle'); if (c) viaD.set(String(ps[1]), Number(c[2]) * k) }
  const rules = rulesOf(board)
  const viaSize = (name: string): { d: number; drill: number; span?: [string, string] } => {
    // Name wie von viaName: Lagen von–bis, Durchmesser und Bohrung
    const m = /_(\d+):(\d+)_um$/.exec(name), l = /\[(\d+)-(\d+)\]/.exec(name), span = l ? viaSpan(board.copperLayers[+l[1]] ?? '', board.copperLayers[+l[2]] ?? '', board.copperLayers) : {}
    if (m) return { d: Number(m[1]) / 1000, drill: Number(m[2]) / 1000, ...span }
    const d = viaD.get(name) ?? rules.viaDia
    return { d, drill: Math.min(rules.viaDrill, d / 2), ...span }
  }
  const netIdx = new Map(dsnNets(board).map((n, i) => [n, i] as const))
  const tracks: Track[] = [], vias: Via[] = [], unknownNets: string[] = [], seenNets = new Set<number>()
  for (const net of kids(kid(routes, 'network_out') ?? [], 'net')) {
    const n = netIdx.get(String(net[1]))
    if (n === undefined || n === 0) { unknownNets.push(String(net[1])); continue }
    for (const w of kids(net, 'wire')) {
      const p = kid(w, 'path'); if (!p) continue
      const layer = String(p[1]), width = Math.round(Number(p[2]) * k * 1e5) / 1e5
      if (!board.copperLayers.includes(layer)) continue
      for (let i = 3; i + 3 < p.length; i += 2) { const a = pt(p[i], p[i + 1]), b = pt(p[i + 2], p[i + 3]); if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-5) { tracks.push({ layer, a, b, w: width, net: n }); seenNets.add(n) } }
    }
    for (const v of kids(net, 'via')) { vias.push({ at: pt(v[2], v[3]), ...viaSize(String(v[1])), net: n }); seenNets.add(n) }
  }
  const key = (t: { layer: string; a: Vec2; b: Vec2 }) => { const a = `${Math.round(t.a.x * 1000)},${Math.round(t.a.y * 1000)}`, b = `${Math.round(t.b.x * 1000)},${Math.round(t.b.y * 1000)}`; return t.layer + '|' + (a < b ? a + '|' + b : b + '|' + a) }
  let outTracks: Track[], outVias: Via[], addedT: number, addedV: number
  if (opt.keepWiring) {
    // was schon da ist (auch als Teilstück eines Bogens), nicht doppelt aufnehmen
    const have = new Set<string>()
    for (const t of board.tracks) { const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b]; for (let i = 1; i < pts.length; i++) have.add(key({ layer: t.layer, a: pts[i - 1], b: pts[i] })) }
    // Vias an derselben Stelle können verschiedene Lagen verbinden (übereinander gesetzte Sackloch-Vias)
    const keyV = (v: Via) => `${Math.round(v.at.x * 1000)},${Math.round(v.at.y * 1000)},${viaLayers(v, board.copperLayers).join()}`, haveV = new Set(board.vias.map(keyV))
    const nt = tracks.filter(t => !have.has(key(t))), nv = vias.filter(v => !haveV.has(keyV(v)))
    outTracks = [...board.tracks, ...nt]; outVias = [...board.vias, ...nv]; addedT = nt.length; addedV = nv.length
  } else {
    outTracks = [...board.tracks.filter(t => !seenNets.has(t.net)), ...tracks]; outVias = [...board.vias.filter(v => !seenNets.has(v.net)), ...vias]; addedT = tracks.length; addedV = vias.length
  }
  return { board: addedT || addedV || !opt.keepWiring ? { ...board, tracks: outTracks, vias: outVias, edited: true } : board, tracks: addedT, vias: addedV, nets: seenNets.size, unknownNets }
}
