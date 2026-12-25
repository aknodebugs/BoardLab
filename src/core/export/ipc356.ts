// Netzliste für den elektrischen Test (Flying Probe / Adapter) nach IPC-D-356A.
// Feste Spalten (1-basiert), 80 Zeichen je Zeile:
//   1–3   Satzart: 317 = durchkontaktierte Bohrung (Pad, Via), 327 = SMD-Pad, 367 = Loch ohne Hülse, 307 = Sackloch oder
//         verdecktes Via, 027 = Folgesatz dazu mit dem Pad an der Oberfläche; 999 = Dateiende; P = Parameter, C = Kommentar
//   4–17  Netzname (max. 14 Zeichen; längere über Alias NNAMEn mit P-Satz, unverbundene Pads „N/C")
//  21–26  Bezeichner (Vias: „VIA")      27 '-'      28–31 Pin      32 'M' = mitten im Netz (Via, Kupfer ohne Pinnummer)
//  33–37  Bohrung „D" + 4 Ziffern       38 P/U = durchkontaktiert / nicht durchkontaktiert
//  39–41  Zugang „A" + 2 Ziffern: 00 = beide Seiten, 01 = oben, n = unterste Kupferlage
//  42–49  „X" + Vorzeichen + 6 Ziffern  50–57 „Y" + Vorzeichen + 6 Ziffern (y nach oben wie im Gerber)
//  58–62  Breite „X" + 4 Ziffern        63–67 Höhe „Y" + 4 Ziffern (0 = rund)      68–71 Drehung „R" + 3 Ziffern (Grad)
//  73–74  Lötstopp „S" + Ziffer: 0 = beide Seiten frei, 1 = oben abgedeckt, 2 = unten abgedeckt, 3 = beide abgedeckt
//  75–80  „L01L02" = von Lage bis Lage (nur 307)
// Einheiten: „UNITS CUST 1" = metrisch, Koordinaten und Maße in 0,001 mm; CUST 0 = Zoll in 0,0001" (der Standard, den
// jedes Programm liest).
// Das Format ist knapp: 14 Zeichen je Netz, 6 je Bezeichner, 4 je Pin, Pads und Bohrungen bis 25,4 mm (metrisch 9,999 mm), keine
// Langlöcher, nur ASCII. Was nicht hineinpasst, wird eindeutig gekürzt und steht vollständig in Kommentarzeilen am Anfang
// (C NET, REF, PIN, SIZE, DRILL, SLOT); der Leser setzt es daraus wieder ein.
import { isPin, viaLayers, type Board, type Pad, type Vec2 } from '../model'
import { distToLoop, drillPos, innerPoint, padOutline, pointInPoly, shapeAreas } from '../geom'
import { viaRing } from '../edit/barrels'

export interface Ipc356Options { units?: 'mm' | 'inch'; job?: string; date?: Date }

export interface Ipc356Record {
  /** 317, 327, 367 oder 307 */
  type: string
  /** ungekürzte Namen, soweit die Datei sie nennt; ohne Netz 'N/C', Vias 'VIA' */
  net: string; ref: string; pin: string; mid: boolean
  /** Bohrung, beim Langloch die schmale Seite; slot: Langloch längs und quer im gedrehten System des Pads */
  drill?: number; slot?: Vec2; plated?: boolean; access: number
  /** w und h: Padmaße, 0 = nicht genannt (verdeckte Vias) */
  x: number; y: number; w: number; h: number; round?: boolean; rot: number; mask: number
  /** Sackloch oder verdecktes Via: von Lage bis Lage, ab 1 gezählt */
  layers?: [number, number]
}
export interface Ipc356File {
  records: Ipc356Record[]; units: 'mm' | 'inch'
  /** Alias → Netzname, wie im P-Satz */
  aliases: Map<string, string>
  end: boolean
  /** Sätze, die nicht ausgewertet wurden (je Satzart einmal) */
  unknown: string[]
}

/** Zeichenvorrat der Datei: druckbares ASCII ohne Leerzeichen. Akzente fallen weg, alles andere wird '_'. */
const ascii = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/μ/g, 'u').replace(/Ω/g, 'Ohm').replace(/ß/g, 'ss').replace(/[^\x21-\x7e]/g, '_')
/** Beliebigen Text verlustfrei in ASCII ohne Leerzeichen schreiben und zurück */
const esc = (s: string) => s.replace(/[^\x21-\x7e]|\\/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
const unesc = (s: string) => s.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))

/** Kurznamen mit höchstens max Zeichen. Eindeutig auch ohne Groß- und Kleinschreibung, denn manche Prüfgeräte unterscheiden sie nicht. */
function shorten(names: Iterable<string>, max: number, reserved: string[] = []): Map<string, string> {
  const list = [...new Set(names)], plain = list.map(ascii), n = new Map<string, number>(), taken = new Set(reserved), out = new Map<string, string>()
  for (const p of plain) n.set(p.toUpperCase(), (n.get(p.toUpperCase()) ?? 0) + 1)
  // zuerst, was unverändert passt – kein gekürzter Name darf einem echten den Platz nehmen
  list.forEach((s, i) => { const k = plain[i].toUpperCase(); if (plain[i].length <= max && n.get(k) === 1 && !taken.has(k)) { out.set(s, plain[i]); taken.add(k) } })
  list.forEach((s, i) => {
    for (let k = 1; !out.has(s); k++) { const e = '~' + k.toString(36).toUpperCase(), c = plain[i].slice(0, max - e.length) + e; if (!taken.has(c.toUpperCase())) { out.set(s, c); taken.add(c.toUpperCase()) } }
  })
  return out
}

const NC = 'N/C', NNAME = /^NNAME\d+$/i
/** Netz eines Testpunkts; ohne Verbindung N/C */
const netOf = (board: Board, net: number) => { const n = board.nets[net] ?? ''; return !net || !n || /^unconnected-/i.test(n) ? NC : n }

/** Namen der Netze in den Testsätzen: bis 14 Zeichen direkt, sonst und bei Verwechslungsgefahr ein Alias NNAMEn (alias: dessen Netzname im P-Satz) */
function netNames(names: Set<string>): { short: Map<string, string>; alias: Map<string, string> } {
  const short = new Map<string, string>([[NC, NC]]), alias = new Map<string, string>(), n = new Map<string, number>(), taken = new Set<string>(), long: string[] = []
  for (const s of names) { const k = ascii(s).toUpperCase(); n.set(k, (n.get(k) ?? 0) + 1) }
  for (const s of names) { const p = ascii(s), k = p.toUpperCase(); if (s === NC) continue; if (p.length <= 14 && n.get(k) === 1 && k !== NC && !NNAME.test(p)) { short.set(s, p); taken.add(k) } else long.push(s) }
  long.forEach((s, i) => {
    // im P-Satz ist Platz für 58 Zeichen; behalten wird das Ende, weil lange Namen meist gleich anfangen
    let name = ascii(s).slice(-58)
    for (let k = 1; taken.has(name.toUpperCase()); k++) { const e = '~' + k; name = ascii(s).slice(e.length - 58) + e }
    taken.add(name.toUpperCase()); short.set(s, 'NNAME' + (i + 1)); alias.set('NNAME' + (i + 1), name)
  })
  return { short, alias }
}

/** Messpunkt eines Pads: die Bohrung, sonst die Padmitte – bei einer eigenen Form, deren Mitte frei liegt, ein Punkt auf ihrem Kupfer */
export function probePoint(p: Pad): Vec2 {
  if (p.drill) return drillPos(p)
  if (!p.poly) return p.at
  const o = padOutline(p)
  return pointInPoly(p.at.x, p.at.y, o) && distToLoop(p.at, o) > 0.05 ? p.at : innerPoint(o)
}

interface Point extends Omit<Ipc356Record, 'x' | 'y' | 'w' | 'h'> { at: Vec2; size: Vec2; via?: boolean }

/** Alle Testpunkte: jedes Pad mit Kupfer oder Loch und jedes Via */
function points(board: Board): Point[] {
  const L = board.copperLayers, n = L.length, out: Point[] = []
  const access = (top: boolean, bottom: boolean) => n === 1 ? 1 : top === bottom ? 0 : top ? 1 : n
  const mask = (top: boolean, bottom: boolean) => (top ? 0 : 1) | (bottom ? 0 : 2)
  // Öffnungen im Lack, die nicht am Pad selbst stehen (eigene Pads ohne Kupfer, gezeichnete Flächen)
  const extra: Record<string, Vec2[][]> = {}
  const open = (p: Pad, layer: string, at: Vec2) => p.layers.includes(layer) || (extra[layer] ??= [
    ...board.footprints.flatMap(f => f.pads).filter(q => !q.drill && !isPin(q) && q.layers.includes(layer)).map(q => padOutline(q)),
    ...[...board.graphics, ...board.footprints.flatMap(f => f.graphics)].filter(g => g.layer === layer).flatMap(g => shapeAreas(g.shape))]).some(l => pointInPoly(at.x, at.y, l))
  for (const f of board.footprints) for (const p of f.pads) {
    const cu = isPin(p), at = probePoint(p), base = { ref: f.ref || 'NOREF', pin: p.num, rot: p.rot, round: p.shape === 'circle' && !p.poly && Math.abs(p.size.x - p.size.y) < 1e-6 }
    if (p.drill) {
      const s = { x: p.drill.d, y: p.drill.w ?? p.drill.d }, d = Math.min(s.x, s.y), slot = Math.abs(s.x - s.y) > 1e-4 ? s : undefined
      const top = p.layers.includes(L[0]), bottom = p.layers.includes(L[n - 1])
      out.push({ ...base, type: cu ? '317' : '367', net: cu ? netOf(board, p.net) : NC, mid: cu && !p.num, drill: d, slot, plated: cu, access: cu ? access(top, bottom) : access(true, true), at,
        size: cu ? p.size : { x: Math.max(s.x, p.size.x), y: Math.max(s.y, p.size.y) }, mask: mask(open(p, 'F.Mask', at), open(p, 'B.Mask', at)) })
    } else if (cu) {
      const li = L.findIndex(l => p.layers.includes(l)), top = p.layers.includes(L[0]), bottom = p.layers.includes(L[n - 1])
      out.push({ ...base, type: '327', net: netOf(board, p.net), mid: !p.num, access: top || bottom ? access(top, bottom) : li + 1, at, size: p.size, mask: mask(top && open(p, 'F.Mask', at), bottom && open(p, 'B.Mask', at)) })
    }
  }
  for (const v of board.vias) {
    const on = viaLayers(v, L), a = L.indexOf(on[0]), b = a + on.length - 1, part = on.length < n
    const top = viaRing(v, L[0], board), bottom = viaRing(v, L[n - 1], board), d = top || bottom || part ? v.d : v.drill
    // Sackloch: Zugang von der Außenseite, die es erreicht; verdecktes Via: seine oberste Lage
    out.push({ via: true, type: part ? '307' : '317', net: netOf(board, v.net), ref: 'VIA', pin: '', mid: true, drill: v.drill, plated: true, access: !part ? access(top, bottom) : a === 0 ? 1 : b === n - 1 ? n : a + 1, at: v.at,
      size: { x: d, y: d }, round: true, rot: 0, mask: mask(v.tentTop === false && a === 0, v.tentBottom === false && b === n - 1), ...(part ? { layers: [a + 1, b + 1] as [number, number] } : {}) })
  }
  return out
}

export function exportIpc356(board: Board, opts: Ipc356Options = {}): string {
  const mm = (opts.units ?? 'inch') === 'mm'
  // Board-mm → Ganzzahl in Dateieinheit
  const u = (v: number) => Math.round(mm ? v * 1000 : v / 25.4 * 10000)
  const coord = (c: 'X' | 'Y', v: number) => { const n = Math.min(999999, Math.abs(u(v))); return c + (v < 0 && n ? '-' : '+') + String(n).padStart(6, '0') }
  const size = (c: string, v: number) => c + String(Math.min(9999, Math.max(0, u(v)))).padStart(4, '0')
  const two = (n: number) => String(n).padStart(2, '0')

  const pts = points(board), nets = netNames(new Set(pts.map(p => p.net))), refs = shorten(pts.filter(p => !p.via).map(p => p.ref), 6, ['VIA'])
  const pinsOf = new Map<string, Set<string>>()
  for (const p of pts) if (p.pin) { const s = pinsOf.get(p.ref); if (s) s.add(p.pin); else pinsOf.set(p.ref, new Set([p.pin])) }
  const pins = new Map([...pinsOf].map(([r, l]) => [r, shorten(l, 4)]))
  const shortRef = (p: Point) => p.via ? 'VIA' : refs.get(p.ref)!, shortPin = (p: Point) => p.pin ? pins.get(p.ref)!.get(p.pin)! : ''

  const notes: string[] = []
  /** Kommentarzeilen: Schlüssel und Text, bei Bedarf auf mehrere Zeilen verteilt */
  const note = (tag: string, key: string, text: string) => { const head = `C  ${tag.padEnd(5)} ${key} `, n = 80 - head.length; for (let i = 0; i < text.length; i += n) notes.push(head + text.slice(i, i + n)) }
  for (const [full, s] of nets.short) if (esc(full) !== (nets.alias.get(s) ?? s)) note('NET', s, esc(full))
  for (const [full, s] of refs) if (full !== s) note('REF', s, esc(full))
  for (const [ref, m] of pins) for (const [full, s] of m) if (full !== s) note('PIN', `${refs.get(ref)} ${s}`, esc(full))

  const recs: { net: string; lines: string[] }[] = []
  for (const p of pts) {
    const net = nets.short.get(p.net)!, xy = coord('X', p.at.x) + coord('Y', -p.at.y), who = net.padEnd(14) + '   ' + shortRef(p).padEnd(6) + (p.pin ? '-' : ' ') + shortPin(p).padEnd(4)
    const surface = `A${two(p.access)}${xy}${size('X', p.size.x)}${p.round ? 'Y0000' : size('Y', p.size.y)}R${String(p.round ? 0 : Math.round(((p.rot % 360) + 360) % 360) % 360).padStart(3, '0')} S${p.mask}`
    const hole = p.drill !== undefined ? size('D', p.drill) + (p.plated ? 'P' : 'U') : '      ', dims = (s: Vec2) => `${s.x.toFixed(3)} x ${s.y.toFixed(3)} mm`, name = `${shortRef(p)}${p.pin ? '-' + shortPin(p) : ''} ${xy}`
    if (u(p.size.x) > 9999 || u(p.size.y) > 9999) note('SIZE', name, dims(p.size))
    if (p.drill !== undefined && u(p.drill) > 9999) note('DRILL', name, `${p.drill.toFixed(3)} mm`)
    if (p.slot) note('SLOT', name, dims(p.slot))
    const lines = [p.layers ? `307${who}M${hole}A${two(p.access)}${xy}${' '.repeat(14)} S${p.mask}L${two(p.layers[0])}L${two(p.layers[1])}` : p.type + who + (p.mid ? 'M' : ' ') + hole + surface]
    if (p.layers && (p.layers[0] === 1 || p.layers[1] === board.copperLayers.length)) lines.push(`027${who}       ${surface}`)
    recs.push({ net, lines: lines.map(s => s.padEnd(80)) })
  }
  recs.sort((a, b) => a.net < b.net ? -1 : a.net > b.net ? 1 : 0)

  const job = ascii(opts.job ?? board.name).slice(0, 60), date = (opts.date ?? new Date()).toISOString().replace(/\.\d+Z$/, 'Z')
  const head = [
    `P  JOB   ${job}`,
    'P  CODE  00',
    `P  UNITS CUST ${mm ? 1 : 0}`,
    'P  DIM   N',
    'P  VER   IPC-D-356A',
    'P  IMAGE PRIMARY',
    'C  IPC-D-356A netlist generated by BoardLab',
    `C  Created: ${date}`,
    `C  Units: ${mm ? 'millimeters, 0.001 mm resolution' : 'inches, 0.0001 in resolution'}`,
    ...[...nets.alias].map(([a, name]) => `P  ${a.padEnd(10)} ${name}`),
    ...(notes.length ? ['C  Names, sizes and slots that do not fit the fixed columns:', ...notes] : []),
    'C'
  ]
  return [...head, ...recs.flatMap(r => r.lines), '999', ''].join('\n')
}

/** IPC-D-356A-Datei einlesen (Testsätze 3x7 mit Folgesätzen) – für Gegenprüfung und Tests. */
export function readIpc356(text: string): Ipc356File {
  const lines = text.split(/\r?\n/), units = lines.some(l => /^P\s+UNITS\s+(CUST\s+1|SI)\b/.test(l)) ? 'mm' : 'inch', k = units === 'mm' ? 1 / 1000 : 25.4 / 10000
  const aliases = new Map<string, string>(), nets = new Map<string, string>(), refs = new Map<string, string>(), pins = new Map<string, string>(), sizes = new Map<string, Vec2>(), slots = new Map<string, Vec2>(), drills = new Map<string, number>()
  const records: Ipc356Record[] = [], unknown: string[] = [], keys: string[] = []
  const strange = (s: string) => { if (!unknown.includes(s) && unknown.length < 20) unknown.push(s) }
  if (!lines.some(l => /^P\s+UNITS\s+(CUST(\s+[012])?|SI)\s*$/.test(l))) strange('keine oder unbekannte Einheit')
  const more = (m: Map<string, string>, key: string, s: string) => m.set(key, (m.get(key) ?? '') + unesc(s))
  let end = false
  for (const l of lines) {
    if (!l.trim() || end) continue
    if (l[0] === 'P') { const m = /^P\s+(NNAME\d+)\s+(\S+)/.exec(l); if (m) aliases.set(m[1], m[2]); continue }
    if (l[0] === 'C') {
      const m = /^C  (NET|REF|PIN|SIZE|DRILL|SLOT) +(\S+) (\S.*)$/.exec(l); if (!m) continue
      if (m[1] === 'NET') more(nets, m[2], m[3]); else if (m[1] === 'REF') more(refs, m[2], m[3])
      else if (m[1] === 'PIN') { const [, p, s] = /^(\S+) (\S+)$/.exec(m[3]) ?? []; if (p) more(pins, m[2] + ' ' + p, s) }
      else if (m[1] === 'DRILL') { const q = /^(\S+) ([\d.]+) mm$/.exec(m[3]); if (q) drills.set(m[2] + ' ' + q[1], +q[2]) }
      else { const q = /^(\S+) ([\d.]+) x ([\d.]+) mm$/.exec(m[3]); if (q) (m[1] === 'SIZE' ? sizes : slots).set(m[2] + ' ' + q[1], { x: +q[2], y: +q[3] }) }
      continue
    }
    if (/^999\s*$/.test(l)) { end = true; continue }
    const c = (a: number, b = a) => l.slice(a - 1, b), num = (a: number, b: number) => { const s = c(a, b).trim(); return /^[+-]?\d+$/.test(s) ? Number(s) : undefined }
    const cont = /^0[0-4]7/.test(l)
    if (!cont && !/^3[012346]7/.test(l)) { strange(`Satzart ${l.slice(0, 3)}`); continue }
    const xy = c(42, 57), net = c(4, 17).trim(), ref = c(21, 26).trim(), pin = c(28, 31).trim(), key = `${ref}${pin ? '-' + pin : ''} ${xy}`, x = num(43, 49), y = num(51, 57), w = num(59, 62), h = num(64, 67)
    const surface = { w: (w ?? 0) * k, h: (h || w || 0) * k, ...(w !== undefined && !h ? { round: true } : {}), rot: num(69, 71) ?? 0 }
    // Folgesatz: Pad eines Sacklochs an der Oberfläche
    if (cont) { const last = records[records.length - 1]; if (last && !last.w && keys[keys.length - 1] === key && w !== undefined) Object.assign(last, surface); continue }
    if (x === undefined || y === undefined) { strange('Testsatz ohne Koordinaten'); continue }
    const big = sizes.get(key), slot = slots.get(key), from = num(76, 77), to = num(79, 80), d = num(34, 37)
    records.push({
      type: c(1, 3), net: nets.get(net) ?? aliases.get(net) ?? net, ref: refs.get(ref) ?? ref, pin: pins.get(ref + ' ' + pin) ?? pin, mid: c(32) === 'M',
      ...(c(33) === 'D' && d !== undefined ? { drill: drills.get(key) ?? d * k, plated: c(38) === 'P' } : {}), ...(slot ? { slot } : {}), access: num(40, 41) ?? 0, x: x * k, y: -y * k, ...surface, ...(big ? { w: big.x, h: big.y } : {}), mask: num(74, 74) ?? 0,
      ...(c(75) === 'L' && from !== undefined && to !== undefined ? { layers: [from, to] as [number, number] } : {})
    })
    keys.push(key)
  }
  return { records, units, aliases, end, unknown }
}
