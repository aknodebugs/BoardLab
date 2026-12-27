// Lage eines Bauteils in der Bestückungsliste: Mitte und Drehung, wie JLCPCB sie zählt.
//
// Mitte: JLCPCB verlangt „the X/Y coordinate of the component centroid" (Hilfeseite „Pick & Place File for PCB Assembly", Stand
//   09.09.2026) und sagt nicht, ob Körper oder Pads gemeint sind. EasyEDA (gleicher Hersteller) schreibt in seine Liste die Mitte
//   des Hüllrechtecks aller gelöteten Pads: Spalte „Mid X/Y" neben „Ref X/Y" = Bezugspunkt. So rechnen auch die gängigen
//   Ausgabeprogramme. Nachgemessen an vier veröffentlichten Bestückungslisten (3 × KiCad,
//   1 × EasyEDA, oben und unten): 254 von 256 Teilen auf 0,05 mm; die zwei anderen sind erklärt (nach der Ausgabe verschobenes
//   Teil, mitgezähltes Halteloch).
// Drehung: gegen den Uhrzeigersinn auf die Bestückungsseite gesehen, bezogen auf die Nulllage der Bauform im Katalog (EasyEDA/LCSC).
//   oben:  Drehung = Drehung des Bauteils + Versatz der Nulllage
//   unten: Drehung = 180° − Drehung des Bauteils + Versatz
//   Herleitung unten: Bibliothek p (Draufsicht) liegt auf der Platine als R(θ)·Sy·p (Sy: an der x-Achse gespiegelt). Von unten gesehen
//   (Sx davor): Sx·R(θ)·Sy = R(−θ)·Sx·Sy = R(180° − θ). KiCad rechnet in der Positionsdatei mit „negative X" genauso; JLCPCB liest es
//   nach den Aufzeichnungen der Ausgabeprogramme seit Juli 2022 so (davor zweimal anders) – deshalb bleibt es ein Hinweis zum Ansehen.
import { padOutline, rotate, sideView } from '../geom'
import { fitPads } from '../library/padFit'
import { classify } from '../packages'
import { isPin } from '../model'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { lcscOf } from './jlc'
import { CPL_TABLE } from './cplTable.gen'

const norm = (a: number) => { const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : r }
const nameOf = (lib: string) => lib.split(':').pop() ?? lib
/** gelötete Pads: Kupfer, keine unverkupferten Löcher, keine reinen Pastenfelder */
const soldered = (f: Footprint) => f.pads.filter(p => p.type !== 'np_thru' && p.layers.some(l => l.endsWith('.Cu')))

/** Mitte des Bauteils für die Bestückung: Mitte des Hüllrechtecks aller gelöteten Pads, im Raster des Bauteils gemessen. */
export function placementCenter(f: Footprint): Vec2 {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of soldered(f)) for (const q of padOutline(p)) {
    const l = rotate({ x: q.x - f.at.x, y: q.y - f.at.y }, -f.rot)
    x0 = Math.min(x0, l.x); x1 = Math.max(x1, l.x); y0 = Math.min(y0, l.y); y1 = Math.max(y1, l.y)
  }
  if (!(x1 >= x0) || !(y1 >= y0)) return f.at
  const c = rotate({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, f.rot)
  return { x: f.at.x + c.x, y: f.at.y + c.y }
}

/** Hat das Bauteil SMD-Anschlüsse, die nicht zugleich bedrahtet sind? (Kühlfahne eines TO-220 trägt die Nummer eines Beins → nein) */
const ownSmdPins = (f: Footprint) => {
  const thru = new Set(f.pads.filter(p => p.type === 'thru').map(p => p.num))
  return f.pads.some(p => p.type === 'smd' && isPin(p) && p.layers.some(l => l.endsWith('.Paste')) && !thru.has(p.num))
}
/** Setzt der Automat das Teil? SMD-Teile und gemischte (USB-Buchse mit Durchsteck-Laschen), nicht rein bedrahtete. */
export const isPlaced = (f: Footprint) => f.pads.some(p => p.type === 'smd') && (!f.tht || ownSmdPins(f))
/** Gemischt: SMD-Anschlüsse und dazu bedrahtete, die keine Wärme-Vias unter einem SMD-Pad sind. */
export function isMixed(f: Footprint): boolean {
  if (!isPlaced(f)) return false
  const smd = new Set(f.pads.filter(p => p.type === 'smd').map(p => p.num))
  return f.pads.some(p => p.type === 'thru' && isPin(p) && !smd.has(p.num))
}

// ---------------------------------------------------------------- Nulllage

/** Bauform aus dem Katalog von EasyEDA/LCSC selbst (Namensschema „SOT-23-5_L2.9-W1.6…", „USB-C-SMD_…", „USB-C_SMD-TYPE-C-…", „CASE-D_7343"): ihre Nulllage IST die von JLCPCB. */
const CATALOG_NAME = /_L\d+(\.\d+)?-W\d|_BD\d|^[A-Z][A-Z0-9-]*(-(SMD|TH)_|_(SMD|TH)-)|^CASE-[A-Z]_\d{4}|^LED\d{4}-(R-)?[RF]D/
const CHIP_NAME = /^(C|R|L|F|FB|LED)\d{4}(_|$)/
export const isCatalogFootprint = (board: Board | undefined, f: Footprint) => { const n = nameOf(f.lib); return CATALOG_NAME.test(n) || (board?.source === 'easyeda' && CHIP_NAME.test(n)) }

/** Winkel von a nach b, gegen den Uhrzeigersinn, in der Draufsicht der Bibliothek */
const angle = (a: Vec2, b: Vec2) => norm(Math.atan2(a.y - b.y, b.x - a.x) * 180 / Math.PI)
const turn = (d: number) => { const n = norm(d), q = Math.round(n / 90) * 90; return { deg: q % 360, off: Math.abs(n - q) } }

interface Family {
  what: string; re: RegExp; pins?: (n: number) => boolean
  /** Winkel Pad 1 → Pad 2 (bei Zweipolern K → A bzw. + → −) in der Nulllage des Katalogs */
  zero: number
  /** einheitlich im Katalog; false = dort kommen beide Lagen vor oder es gibt zu wenige Belege */
  sure: boolean
  /** Beleg, erscheint im Hinweis */
  src: string
}
/**
 * Nulllagen je Bauform. Ausgezählt an rund 90 verschiedenen gerichteten Bauformen des EasyEDA/LCSC-Katalogs (Stand 12/2026: Lage von Pad 1 und 2,
 * bei Dioden die Pinnamen K/A), gegengeprüft an veröffentlichten Bestückungslisten. Es zählt die Lage der Pads, nicht der Name der
 * Bibliothek: Damit gilt dieselbe Zeile für KiCad, Altium, EAGLE und eigene Bauformen, gleich wie sie dort gezeichnet sind.
 */
const FAMILIES: Family[] = [
  { what: 'VSSOP-8 klein (2,3 × 2 mm)', re: /VSSOP-?8[_-].*2\.3x2(\.0)?mm|VSSOP-?8_L2\.3/i, pins: n => n === 8, zero: 90, sure: true, src: 'Katalog 1 von 1, Bestückungsliste 1 von 1' },
  { what: 'SO/TSSOP', re: /(^|[^A-Z])(HT|HV|HM|V|T|M|Q|L|E|H|P)?S{1,2}O(IC|P|J)?(II)?[-_ ]?(EP|W|N)?[-_ ]?\d/i, pins: n => n >= 4, zero: 0, sure: true, src: 'Katalog 15 von 15' },
  { what: 'QFP', re: /QFP/i, pins: n => n >= 16, zero: 0, sure: true, src: 'Katalog 4 von 4' },
  { what: 'QFN', re: /QFN|MLF|QFPN/i, pins: n => n >= 6, zero: 0, sure: false, src: 'im Katalog zwei Lagen: 12 zu 5' },
  { what: 'DFN/SON', re: /DFN|SON|MLP/i, pins: n => n >= 4, zero: 0, sure: false, src: 'im Katalog zwei Lagen: 8 zu 5' },
  { what: 'SOT-23', re: /SOT-?23(?![-_ ]?[5-8])|TO-236|SC-59/i, pins: n => n === 3, zero: 90, sure: true, src: 'Katalog 3 von 3, Bestückungslisten 7 von 9' },
  { what: 'SOT-23-5/-6', re: /SOT-?2[356]|SC-74/i, pins: n => n >= 5, zero: 90, sure: false, src: 'im Katalog zwei Lagen: 3 zu 4' },
  { what: 'SC-70/SOT-363', re: /SC-?70|SOT-?3[256]3/i, pins: n => n >= 5, zero: 90, sure: true, src: 'Katalog 2 von 2' },
  { what: 'SC-70/SOT-323', re: /SC-?70|SOT-?323/i, pins: n => n === 3, zero: 90, sure: false, src: 'kein Beleg im Katalog' },
  { what: 'SOT-223', re: /SOT-?223/i, pins: n => n >= 3, zero: 90, sure: true, src: 'Katalog 1 von 1, Bestückungsliste 1 von 1' },
  { what: 'SOT-89/SOT-143', re: /SOT-?89|SOT-?143/i, pins: n => n >= 3, zero: 90, sure: false, src: 'kein Beleg im Katalog' },
  { what: 'Quarz/Oszillator', re: /CRYSTAL|XTAL|OSC|QUARZ/i, pins: n => n === 4, zero: 0, sure: true, src: 'Katalog 2 von 2, Bestückungslisten 3 von 3' }
]

/** Pad mit dieser Nummer, bei mehreren (Kühlfahne = Pin 2) das nächste an ref */
const padNo = (P: { num: string; at: Vec2 }[], num: string, ref?: Vec2) => {
  const l = P.filter(p => p.num === num)
  return ref ? l.sort((a, b) => Math.hypot(a.at.x - ref.x, a.at.y - ref.y) - Math.hypot(b.at.x - ref.x, b.at.y - ref.y))[0] : l[0]
}
const topPads = (f: Footprint) => f.pads.filter(p => isPin(p)).map(p => ({ num: p.num, at: sideView(f, p.local), pin: p.pin }))
const NEG = /^(K\d?|C|CATHODE|KATHODE|KATODE|-|−|N|NEG|V?-)$/i, POS = /^(A\d?|ANODE|\+|P|POS|V?\+)$/i
/** Pad von Kathode bzw. Minus: aus den Pin- oder Pad-Namen; sonst nach der KiCad-Regel (Diode, LED: 1 = K; CP_: 1 = +). */
function negativePad<T extends { num: string; pin?: string }>(P: T[], lib: string, kicad: boolean): T | undefined {
  const by = (re: RegExp) => P.find(p => re.test((p.pin ?? '').trim())) ?? P.find(p => re.test(p.num))
  const neg = by(NEG), pos = by(POS)
  if (neg && pos !== neg) return neg
  if (pos) return P.find(p => p.num !== pos.num)
  const n = nameOf(lib)
  if (kicad && /^(D|LED)_/.test(n)) return P.find(p => p.num === '1')
  if (kicad && /^CP_/.test(n)) return P.find(p => p.num === '2')
  return undefined
}

export interface CplZero { /** Versatz der Nulllage, Grad */ deg: number; from: 'eigene' | 'katalog' | 'tabelle' | ''; /** steht die Drehung fest? */ sure: boolean; /** Grund, bei sure=false für den Hinweis */ why: string }
const zero = (deg: number, from: CplZero['from'], sure: boolean, why: string): CplZero => ({ deg, from, sure, why })

const isKicad = (board: Board | undefined, f: Footprint) => board ? board.source === 'kicad' || (board.source === 'boardlab' && f.lib.includes(':') && !/^(EasyEDA|LCSC|Eigene|MountingHole):/i.test(f.lib)) : false

/** Zweipoler: ungepolt zählt nur die Achse, gepolt die Seite der Kathode bzw. des Minuspols. */
function twoPole(board: Board | undefined, f: Footprint, P: ReturnType<typeof topPads>): CplZero {
  const n = nameOf(f.lib), kind = classify(f).kind, pre = (/^[A-Za-z]+/.exec(f.ref)?.[0] ?? '').toUpperCase()
  const axis = turn(angle(P[0].at, P[1].at))
  const diode = kind === 'diode' || kind === 'chipLED' || /^(D|LED|ZD|DZ|TVS|DS|CR)$/.test(pre) || /^(D|LED)[_-]/.test(n)
  const cap = kind === 'tantal' || kind === 'elecSMD' || /^CP_|TANTAL|CASE-[A-E]\b/i.test(n)
  if (!diode && !cap) {
    const free = kind === 'chipR' || kind === 'chipC' || kind === 'chipL' || kind === 'chipF' || kind === 'crystalSMD' || /^(R|C|L|FB|F|FU|FER|Y|XTAL|NTC|RT)$/.test(pre)
    return free && axis.off < 5 ? zero(axis.deg % 180, axis.deg % 180 ? 'tabelle' : '', true, 'ungepolter Zweipoler') : zero(axis.deg % 180, '', false, 'unbekannter Zweipoler – Lage von Pad 1 prüfen')
  }
  if (diode && (P.every(p => /^A[12]$/i.test(p.pin ?? '')) || /-BI(\b|_)/.test(n) || /^(P?\d?SM[A-DFJ]*\d|SMAJ|SMBJ|SMCJ|P6KE|1\.5KE)[\d.]*CA/i.test(f.value.trim()))) return zero(axis.deg % 180, '', true, 'beide Richtungen gleich')
  const neg = negativePad(P, f.lib, isKicad(board, f)), other = neg && P.find(p => p.num !== neg.num)
  if (!neg || !other) return zero(axis.deg, '', false, diode ? 'welches Pad die Kathode ist, steht nicht in der Datei' : 'welches Pad der Pluspol ist, steht nicht in der Datei')
  // Dioden: Kathode links; Tantal/Elko: Plus rechts, also ebenfalls Minus links → Winkel Minus → Plus = 0
  const t = turn(angle(neg.at, other.at))
  const why = kind === 'chipLED' || /LED/i.test(n + pre) ? 'LED: im Katalog liegt die Kathode mal links, mal rechts' : diode ? 'Diode: Kathode im Katalog meist links (12 von 13), nicht immer' : 'gepolter Kondensator: Pluspol im Katalog mal rechts, mal links'
  return zero(t.deg, t.deg ? 'tabelle' : '', false, why)
}

/** Versatz der Nulllage aus der Bauform (ohne Netz): Lage der Pads gegen die Nulllage, die der JLC-Katalog für diese Bauform verwendet. */
export function familyZero(board: Board | undefined, f: Footprint): CplZero {
  // Teile der Bausteine: schon gegen die Katalog-Bauform ihrer Nummer gerechnet (tools/drehtabelle.ts), nur für die Bauform der Bibliothek
  const code = lcscOf(f.props), known = code && isKicad(board, f) ? CPL_TABLE[`${code}|${nameOf(f.lib)}`] : undefined
  if (known !== undefined) return zero(known, 'tabelle', true, `mit der Katalog-Bauform von ${code} verglichen`)
  if (isCatalogFootprint(board, f)) return zero(0, 'katalog', true, 'Bauform aus dem EasyEDA/LCSC-Katalog')
  const P = topPads(f), nums = new Set(P.map(p => p.num)), n = nameOf(f.lib)
  if (P.length <= 1) return zero(0, '', true, 'ein Anschluss')
  if (P.length === 2) return twoPole(board, f, P)
  // Name sagt nichts (z. B. „TI-D8_N"): Beinreihen ab 8 Polen erkennt die Gehäuseerkennung an den Pads selbst
  const fam = FAMILIES.find(x => x.re.test(n) && (!x.pins || x.pins(nums.size))) ?? (nums.size >= 8 && classify(f).kind === 'gullwing' ? FAMILIES.find(x => x.what === 'SO/TSSOP') : undefined)
  if (!fam) return zero(0, '', false, 'für diese Bauform ist keine Nulllage bekannt')
  const a = padNo(P, '1'), b = a && padNo(P, '2', a.at)
  if (!a || !b) return zero(0, '', false, `${fam.what}: Pads heißen nicht 1, 2, …`)
  const t = turn(angle(a.at, b.at) - fam.zero)
  if (t.off > 20) return zero(t.deg, '', false, `${fam.what}: Pad 1 und 2 liegen anders als üblich`)
  // Spiegelbildlich nummeriert (Pads von unten gesehen gezeichnet)? Dann stimmt keine Drehung. In der Nulllage liegt der Rest
  // der Pads links der Richtung 1 → 2.
  const c = { x: P.reduce((s, p) => s + p.at.x, 0) / P.length, y: P.reduce((s, p) => s + p.at.y, 0) / P.length }
  const side = (b.at.x - a.at.x) * (a.at.y - c.y) - (a.at.y - b.at.y) * (c.x - a.at.x)
  if (side < -1e-6) return zero(t.deg, '', false, `${fam.what}: Pads sind spiegelbildlich nummeriert`)
  return zero(t.deg, t.deg ? 'tabelle' : '', fam.sure, `${fam.what}: ${fam.src}`)
}

// ---------------------------------------------------------------- Abgleich mit der Bauform zur LCSC-Nummer

/**
 * Drehversatz allein aus der Lage gleich nummerierter Pads: für Bauformen, deren Lötflächen sich in Länge und Mitte unterscheiden (KiCad nach
 * IPC, Katalog nach Hersteller). Verlangt dieselben Nummern, höchstens 1,2 mm Abweichung je Pad und einen klaren Abstand zur zweitbesten Lage.
 */
export function turnByNumbers(own: Pad[], lib: Pad[]): number | undefined {
  const by = (ps: Pad[]) => { const m = new Map<string, Vec2[]>(); for (const p of ps) if (isPin(p) && p.num) m.set(p.num, [...(m.get(p.num) ?? []), p.local]); return new Map([...m].map(([k, l]) => [k, { x: l.reduce((s, v) => s + v.x, 0) / l.length, y: l.reduce((s, v) => s + v.y, 0) / l.length }] as const)) }
  const a = by(own), b = by(lib), nums = [...a.keys()].filter(k => b.has(k))
  if (nums.length < 3 || nums.length < Math.max(a.size, b.size) - 1) return undefined
  const tries = [0, 90, 180, 270].map(rot => {
    const d = nums.map(k => { const q = rotate(b.get(k)!, rot), p = a.get(k)!; return { x: p.x - q.x, y: p.y - q.y } })
    const c = { x: d.reduce((s, v) => s + v.x, 0) / d.length, y: d.reduce((s, v) => s + v.y, 0) / d.length }
    return { rot, worst: Math.max(...d.map(v => Math.hypot(v.x - c.x, v.y - c.y))) }
  }).sort((x, y) => x.worst - y.worst)
  return tries[0].worst <= 1.2 && tries[1].worst > Math.max(1.5, 2.5 * tries[0].worst) ? tries[0].rot : undefined
}

export interface CatalogPin { num: string; name: string }
/** Ergebnis: Versatz der Nulllage; pinout = Anschlüsse, die an derselben Stelle anders heißen; fit=false: Pads passen nicht aufeinander. */
export interface CatalogFit { fit: boolean; deg: number; sure: boolean; pinout: string[] }
const SHORT: [RegExp, string][] = [[/^(G|GATE)\d?$/i, 'G'], [/^(S|SOURCE)\d?$/i, 'S'], [/^(D|DRAIN)\d?$/i, 'D'], [/^(B|BASE)\d?$/i, 'B'], [/^(E|EMITTER)\d?$/i, 'E'], [/^(K|CATHODE|KATHODE)\d?$/i, 'K'], [/^(A|ANODE)\d?$/i, 'A'], [/^(\+|POS)$/i, '+'], [/^(-|NEG)$/i, '-'], [/^(GND|VSS)$/i, 'GND'], [/^(VOUT|OUT|VO|OUTPUT)$/i, 'OUT'], [/^(VIN|IN|VI|INPUT)$/i, 'IN']]
const roleOf = (s: string | undefined) => SHORT.find(([re]) => re.test((s ?? '').trim()))?.[1]

/** Gepolter Zweipoler: Drehversatz aus der Lage von Kathode bzw. Minus in beiden Bauformen, unabhängig von der Größe der Lötflächen. */
export function turnByCathode(board: Board | undefined, f: Footprint, std: Footprint, pins: CatalogPin[] = []): number | undefined {
  const mine = f.pads.filter(p => isPin(p)).map(p => ({ num: p.num, at: p.local, pin: p.pin })), cat = std.pads.filter(p => isPin(p)).map(p => ({ num: p.num, at: p.local, pin: p.pin ?? pins.find(q => q.num === p.num)?.name }))
  if (mine.length !== 2 || cat.length !== 2) return undefined
  const a = negativePad(mine, f.lib, isKicad(board, f)), b = negativePad(cat, '', false); if (!a || !b) return undefined
  const t = turn(angle(a.at, mine.find(p => p !== a)!.at) - angle(b.at, cat.find(p => p !== b)!.at))
  return t.off < 5 ? t.deg : undefined
}
/**
 * Vergleicht ein Bauteil mit der Katalog-Bauform seiner LCSC-Nummer (std in der Draufsicht, unverdreht). Der Drehversatz stammt aus der
 * Lage der Pads; bei gepolten Zweipolern zählt die Kathode, nicht die Pad-Nummer (die ist im Katalog mal 1, mal 2).
 */
export function catalogFit(board: Board | undefined, f: Footprint, std: Footprint, pins: CatalogPin[] = []): CatalogFit {
  const own = f.side === 'bottom' ? f.pads.map((p): Pad => ({ ...p, local: sideView(f, p.local) })) : f.pads
  const no: CatalogFit = { fit: false, deg: 0, sure: false, pinout: [] }
  const fit = fitPads(own, std.pads, undefined, true)
  if (!fit) return no
  const libPins = std.pads.filter(p => isPin(p)).map(p => ({ num: p.num, at: p.local, pin: p.pin ?? pins.find(q => q.num === p.num)?.name }))
  const mine = own.filter(p => isPin(p)).map(p => ({ num: p.num, at: p.local, pin: p.pin }))
  let deg = fit.rot, sure = fit.sure !== false
  if (mine.length === 2 && libPins.length === 2) {
    const free = twoPole(board, f, mine)
    if (free.sure) return { fit: true, deg: free.deg, sure: true, pinout: [] }
    const a = negativePad(mine, f.lib, isKicad(board, f)), b = negativePad(libPins, '', false)
    if (!a || !b) return { fit: true, deg, sure: false, pinout: [] }
    const A = mine.find(p => p !== a)!, B = libPins.find(p => p !== b)!, t = turn(angle(a.at, A.at) - angle(b.at, B.at))
    return { fit: true, deg: t.deg, sure: t.off < 20, pinout: [] }
  }
  // Anschlussnamen an derselben Stelle (Transistor G/S/D, Regler IN/GND/OUT): anders benannt = anderes Teil oder andere Belegung
  const pinout: string[] = []
  for (const p of mine) {
    const r = roleOf(p.pin); if (!r) continue
    const q = libPins.map(x => ({ x, at: rotate(x.at, fit.rot) })).map(({ x, at }) => ({ x, d: Math.hypot(at.x + fit.shift.x - p.at.x, at.y + fit.shift.y - p.at.y) })).sort((x, y) => x.d - y.d)[0]
    const l = roleOf(q?.x.pin)
    if (l && l !== r) pinout.push(`Pad ${p.num}: hier ${r}, im Katalog ${l}`)
  }
  if (pinout.length) sure = false
  return { fit: true, deg, sure, pinout }
}
