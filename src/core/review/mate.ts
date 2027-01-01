// Steckverbinder zwischen Platinen: Je Platine ein Stecker, Zuordnung Pin ↔ Pin, dann Abgleich der Netze.
//
// Geprüft wird, was beim Zusammenstecken schiefgeht: Versorgung auf Masse (Kurzschluss), unterschiedliche Spannungen auf
// einem Pin (5 V auf einen 3V3-Pin), zwei Quellen gegeneinander, Versorgung auf Signal, TX auf TX, unbelegte Gegenpins,
// Strom je Pin (wo das Netz einen Strom in seiner Netzklasse hat) und die Mechanik aus dem Footprint (Pinzahl, Raster,
// Reihen, Stift/Buchse). Spannungen kommen aus Netznamen und der Spannungsverfolgung (review/voltages.ts).
import { kindPrefix } from '../model'
import { isPin } from '../model'
import type { Board, Footprint, Vec2 } from '../model'
import type { Finding } from '../checks'
import { netVoltages, padRoles } from './voltages'
import { railVoltage } from '../parts/resolve'
import { findSeed } from '../parts/db'
import { netCurrents } from '../current/ampacity'
import { GND_RE, isEarthName } from '../netNames'
import { classify } from '../packages'
import { sideView } from '../geom'

/** straight: gleiche Pinnummer; mirror: Platine um die Längsachse des Steckers gewendet (Reihen getauscht);
 *  reverse: um die Querachse gewendet (1 ↔ n); custom: eigene Zuordnung */
export type MateMode = 'straight' | 'mirror' | 'reverse' | 'custom'
export const MATE_MODES: Record<MateMode, string> = {
  straight: 'gerade (gleiche Pinnummer)',
  mirror: 'gespiegelt – Gegenplatine um die Längsachse gewendet (Reihen getauscht)',
  reverse: 'umgekehrt – Gegenplatine um die Querachse gewendet (1 ↔ letzter Pin)',
  custom: 'eigene Zuordnung'
}
/** Verweis im Projekt: Gegenplatine (Pfad), Stecker hier und dort, Zuordnung */
export interface MateRef { path: string; name?: string; ref: string; otherRef: string; mode: MateMode; map?: Record<string, string> }

/** local: Lage in der Ansicht auf die Steckseite (Bibliotheksansicht), auch bei Steckern auf der Unterseite */
export interface ConnPin { num: string; net: string; local: Vec2 }
export interface ConnInfo {
  ref: string; value: string; lib: string
  pins: ConnPin[]
  /** kleinster Mittenabstand benachbarter Pins (mm) */
  pitch?: number
  rows: number
  gender: 'male' | 'female' | 'unknown'
  genderWhy: string
  /** Pinnummern, die mehrfach mit verschiedenen Netzen vorkommen */
  twice?: string[]
}

const prefix: (f: Footprint) => string = kindPrefix
const de = (v: number, d = 2) => (+v.toFixed(d)).toLocaleString('de-DE', { maximumFractionDigits: d })
/** Masse oder Schutzleiter */
const isGndNet = (n: string) => GND_RE.test(n) || isEarthName(n)
const plain = (n: string) => n.replace(/^\//, '')

export function isConnector(f: Footprint): boolean {
  if (!f.ref || f.pads.filter(p => isPin(p)).length < 2) return false
  const p = prefix(f), t = `${f.lib} ${f.value}`
  return /^(J|P|X|CN|CON|XS|XP|K)$/.test(p) && !/relay|relais/i.test(t) || /connector|header|socket|pinheader|pinsocket|JST|molex|terminal|steck|buchse|IDC|FPC|FFC/i.test(t) && !/^(U|IC|R|C|L|D|Q)$/.test(p)
}
export const connectors = (b: Board) => b.footprints.filter(isConnector)

function genderOf(f: Footprint): { g: ConnInfo['gender']; why: string } {
  // erst eindeutige Wörter, dann das Kürzel F/M; „F1" als Zusatz im Namen sagt nichts
  const t = `${f.lib} ${f.value}`, fem = /socket|female|buchse|receptacle/i.exec(t) ?? (/header|male|stift|plug|stecker/i.test(t) ? null : /[_-]F(?=[_-]|\s|$)/i.exec(t))
  if (fem) return { g: 'female', why: `Buchse laut „${fem[0].replace(/[_-]/g, '')}" im Footprint/Wert` }
  const mal = /PinHeader|header|male|stift|plug|stecker/i.exec(t) ?? (/hdr|leiste|strip|\dx\d/i.test(t) ? /[_-]M(?=[_-]|\s|$)/i.exec(t) : null)
  if (mal) return { g: 'male', why: `Stiftleiste/Stecker laut „${mal[0].replace(/[_-]/g, '')}" im Footprint/Wert` }
  // Auf der Platine sitzt bei USB die Buchse; „M“ gehört dort zur Typnummer (TYPE-C-31-M-12)
  if (classify(f).kind === 'usb') return { g: 'female', why: 'USB-Anschluss auf der Platine, also die Buchse' }
  return { g: 'unknown', why: 'aus Footprint-Name und Wert nicht erkennbar' }
}

export function connInfo(board: Board, f: Footprint): ConnInfo {
  const pads = f.pads.filter(p => isPin(p) && p.num !== '')
  // gleiche Nummer mehrfach (Befestigungslaschen, Schirm): erstes Pad mit Netz zählt; verschiedene Netze werden gemeldet
  const pins: ConnPin[] = [], twice = new Set<string>()
  for (const p of pads) {
    const net = p.net ? board.nets[p.net] ?? '' : '', old = pins.find(q => q.num === p.num)
    if (!old) pins.push({ num: p.num, net, local: { ...sideView(f, p.local) } })
    else if (!old.net) old.net = net
    else if (net && net !== old.net) twice.add(p.num)
  }
  pins.sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
  // Raster: kleinster Abstand gleich großer Pads (Laschen und Schirm sind größer)
  const sz = (p: typeof pads[number]) => p.size.x * p.size.y
  const med = [...pads].map(sz).sort((a, b) => a - b)[Math.floor(pads.length / 2)] ?? 0
  const sig = pads.filter(p => sz(p) <= med * 2.5)
  let pitch = Infinity
  for (let i = 0; i < sig.length; i++) for (let j = i + 1; j < sig.length; j++) { const d = Math.hypot(sig[i].local.x - sig[j].local.x, sig[i].local.y - sig[j].local.y); if (d > 0.05 && d < pitch) pitch = d }
  const { long } = axes(pins)
  const across = new Set(sig.map(p => Math.round((long === 'x' ? p.local.y : p.local.x) * 10)))
  const g = genderOf(f)
  return { ref: f.ref, value: f.value, lib: f.lib, pins, pitch: Number.isFinite(pitch) ? Math.round(pitch * 1000) / 1000 : undefined, rows: Math.max(1, across.size), gender: g.g, genderWhy: g.why, ...(twice.size ? { twice: [...twice] } : {}) }
}

function axes(pins: ConnPin[]): { long: 'x' | 'y'; cx: number; cy: number } {
  const xs = pins.map(p => p.local.x), ys = pins.map(p => p.local.y)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
  return { long: Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 'x' : 'y', cx, cy }
}

/** Zuordnung Pin A → Pin B (Nummern) */
export function pairPins(a: ConnInfo, b: ConnInfo, mode: MateMode, map?: Record<string, string>): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>()
  if (mode === 'custom') { for (const p of a.pins) out.set(p.num, map?.[p.num] && b.pins.some(q => q.num === map[p.num]) ? map[p.num] : undefined); return out }
  if (mode === 'straight') { for (const p of a.pins) out.set(p.num, b.pins.some(q => q.num === p.num) ? p.num : undefined); return out }
  // geometrisch: Lage relativ zur Mitte, A gewendet, nächster Pin von B
  const ga = axes(a.pins), gb = axes(b.pins)
  const tol = Math.max(0.3, (Math.min(a.pitch ?? 2.54, b.pitch ?? 2.54)) * 0.4)
  const turned = (v: Vec2): [number, number] => {
    const x = v.x - ga.cx, y = v.y - ga.cy
    return (mode === 'mirror') === (ga.long === 'x') ? [x, -y] : [-x, y] // um die Längsachse x wenden → y spiegeln
  }
  // Liegt der Gegenstecker im Footprint anders herum, wird gedreht (nie gespiegelt – sonst tauschten die Reihen ein zweites Mal).
  // Von den zwei möglichen Drehungen gilt die, bei der Pin 1 an der erwarteten Seite ankommt: gewendet um die Längsachse bei Pin 1,
  // um die Querachse am anderen Ende.
  const rots: ((x: number, y: number) => [number, number])[] = ga.long === gb.long ? [(x, y) => [x, y], (x, y) => [-x, -y]] : [(x, y) => [-y, x], (x, y) => [y, -x]]
  const along = (x: number, y: number) => gb.long === 'x' ? x : y
  const oneB = b.pins[0] ? along(b.pins[0].local.x - gb.cx, b.pins[0].local.y - gb.cy) : 0
  const rot = a.pins[0] ? rots.find(r => Math.sign(along(...r(...turned(a.pins[0].local)))) === Math.sign(oneB) * (mode === 'mirror' ? 1 : -1)) ?? rots[0] : rots[0]
  for (const p of a.pins) {
    const [x, y] = rot(...turned(p.local))
    let best: string | undefined, bd = tol
    for (const q of b.pins) { const d = Math.hypot(q.local.x - gb.cx - x, q.local.y - gb.cy - y); if (d < bd) { bd = d; best = q.num } }
    out.set(p.num, best)
  }
  return out
}

/** Funktion eines Netzes auf seiner Platine */
export interface PinFn { kind: 'gnd' | 'supply' | 'signal' | 'nc'; net: string; v?: number; /** Nennspannung, wenn sie abweicht (Akku) */ vn?: number; vHow?: string; source?: string; current?: number; pinsOfNet: number }

function pinFunctions(board: Board, info: ConnInfo): Map<string, PinFn> {
  const volts = netVoltages(board)
  const amps = netCurrents(board)
  const idx = new Map(board.nets.map((n, i) => [n, i]))
  // Quellen auf dieser Platine: Reglerausgänge und Akkus
  const src = new Map<number, string>()
  for (const f of board.footprints) {
    if (!f.ref) continue
    const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib)
    if (seed?.cls === 'ldo' || seed?.cls === 'switcher' || seed?.cls === 'psu' || /regulator|regler|LDO/i.test(`${f.lib} ${f.props.Description ?? ''}`)) {
      const roles = padRoles(board, f)
      for (const p of f.pads) if (p.net && /^(OUT|VOUT|VO|OUTPUT)$/.test(roles.get(p.num) ?? '')) src.set(p.net, `Ausgang ${f.ref} (${f.value})`)
    }
    if (prefix(f) === 'BT' || /battery|akku|18650|lipo/i.test(`${f.value} ${f.lib}`)) for (const p of f.pads) if (p.net && !isGndNet(board.nets[p.net] ?? '')) src.set(p.net, `Akku ${f.ref}`)
  }
  const count = new Map<string, number>()
  for (const p of info.pins) if (p.net) count.set(p.net, (count.get(p.net) ?? 0) + 1)
  const out = new Map<string, PinFn>()
  for (const p of info.pins) {
    if (!p.net) { out.set(p.num, { kind: 'nc', net: '', pinsOfNet: 0 }); continue }
    const n = idx.get(p.net) ?? 0
    const nv = volts.get(n)
    const named = railVoltage(p.net)
    const isGnd = isGndNet(plain(p.net)) || named === 0
    // nur ein Pad im ganzen Netz: der Pin hängt nirgends dran
    const used = board.footprints.reduce((s, f) => s + f.pads.filter(q => q.net === n).length, 0) + board.tracks.filter(t => t.net === n).length
      + board.vias.filter(x => x.net === n).length + board.zones.filter(z => z.net === n && z.polys.length > 0).length   // Pin nur an einer Kupferfläche
    const lonely = used <= 1 && !isGnd
    const supply = !isGnd && nv && nv.v > 0 && (named !== undefined || /^(Ausgang|USB-VBUS|Akku|Netzname, als Schiene)/.test(nv.how) || src.has(n))
    out.set(p.num, {
      kind: lonely ? 'nc' : isGnd ? 'gnd' : supply ? 'supply' : 'signal', net: p.net,
      ...(nv && !isGnd ? { v: nv.v, vHow: nv.how, ...(Math.abs(nv.nom - nv.v) > 0.05 ? { vn: nv.nom } : {}) } : {}), ...(src.has(n) ? { source: src.get(n) } : {}),
      ...(amps.get(n)?.current ? { current: amps.get(n)!.current } : {}), pinsOfNet: count.get(p.net) ?? 1
    })
  }
  return out
}

/** Strom je Pin – Richtwert nach Raster (geschätzt: typische Stiftleisten/Buchsen; Datenblatt des Steckers gilt) */
export function pinRating(pitch?: number): number {
  if (!pitch || !Number.isFinite(pitch)) return 1
  return pitch < 1.5 ? 1 : pitch < 2.2 ? 2 : pitch < 3.2 ? 3 : 5
}

export interface MateRow { a: string; b?: string; fa: PinFn; fb?: PinFn; level: 'ok' | 'info' | 'warn' | 'error'; text: string }
export interface MateReport {
  a: ConnInfo; b: ConnInfo; nameA: string; nameB: string; mode: MateMode
  rows: MateRow[]
  mech: { level: MateRow['level']; text: string }[]
  /** Pins von B ohne Gegenstück auf A */
  orphansB: string[]
  counts: { error: number; warn: number; info: number; ok: number }
  findings: Finding[]
}

const fnText = (f?: PinFn) => !f ? '–' : f.kind === 'nc' ? 'unbelegt' : f.kind === 'gnd' ? `${plain(f.net)} (Masse)` : f.kind === 'supply' ? `${plain(f.net)} (${f.v !== undefined ? de(f.v) + ' V' : 'Versorgung'})` : `${plain(f.net)}${f.v !== undefined ? ` (${de(f.v)} V)` : ''}`
const sigKey = (n: string) => plain(n).toUpperCase().replace(/[^A-Z0-9]/g, '')
// TX/RX und SDO/SDI heißen aus Sicht des Bausteins, müssen also gekreuzt werden. Nebensignale (LED_TX, TX_EN) sind keine Datenleitungen.
const side = /LED|(^|[^A-Z])(EN|ENABLE|DIS|SEL|INT|IRQ|ACT|PWR)\d*($|[^A-Z])/i
const isTx = (n: string) => !side.test(plain(n)) && /(^|[^A-Z])(TXD?|SDO|DOUT)(\d|$|[^A-Z])/i.test(plain(n))
const isRx = (n: string) => !side.test(plain(n)) && /(^|[^A-Z])(RXD?|SDI|DIN)(\d|$|[^A-Z])/i.test(plain(n))
/** Leitungen mit fester Aufgabe auf dem Bus: MOSI gehört auf MOSI, SDA auf SDA */
const fixedLine = (n: string) => /(^|[^A-Z])(MOSI|MISO|COPI|CIPO|SCLK|SCK|SDA|SCL)(\d|$|[^A-Z])/i.exec(plain(n))?.[2].toUpperCase().replace('COPI', 'MOSI').replace('CIPO', 'MISO').replace('SCLK', 'SCK')
/** Kleinster Abstand zweier Spannungen; ein Akku darf mit Nenn- oder Ladeschlussspannung verglichen werden */
const gap = (a: PinFn, b: PinFn) => Math.min(...[a.v!, a.vn ?? a.v!].flatMap(x => [b.v!, b.vn ?? b.v!].map(y => Math.abs(x - y))))

function judge(fa: PinFn, fb: PinFn | undefined, rating: number, nameB: string): { level: MateRow['level']; text: string } {
  if (!fb) return fa.kind === 'nc' ? { level: 'ok', text: 'unbelegt, kein Gegenpin' } : { level: 'warn', text: `Kein Gegenpin auf ${nameB} – das Signal endet offen` }
  if (fa.kind === 'nc' && fb.kind === 'nc') return { level: 'ok', text: 'beide unbelegt' }
  if (fa.kind === 'nc' || fb.kind === 'nc') {
    const used = fa.kind === 'nc' ? fb : fa
    return { level: used.kind === 'supply' ? 'warn' : 'info', text: `nur auf einer Seite belegt (${fnText(used)})${used.kind === 'supply' ? ' – Versorgung liegt offen am Stecker' : ''}` }
  }
  const cur = (f: PinFn) => f.current !== undefined ? f.current / Math.max(1, f.pinsOfNet) : undefined
  const ia = cur(fa), ib = cur(fb), i = Math.max(ia ?? 0, ib ?? 0)
  const curNote = i > 0 ? (i > rating ? { level: 'warn' as const, text: `${de(i)} A je Pin über dem Richtwert ${rating} A (geschätzt nach Raster; Datenblatt des Steckers prüfen) – mehr Pins parallel` } : i > rating * 0.8 ? { level: 'info' as const, text: `${de(i)} A je Pin, nahe am Richtwert ${rating} A (geschätzt)` } : undefined) : undefined
  const RANK = { ok: 0, info: 1, warn: 2, error: 3 } as const
  const withCur = (r: { level: MateRow['level']; text: string }): { level: MateRow['level']; text: string } => !(i > 0) ? r
    : !curNote ? { ...r, text: `${r.text}; ${de(i)} A je Pin` }
      : { level: RANK[curNote.level] > RANK[r.level] ? curNote.level : r.level, text: `${r.text}; ${curNote.text}` }
  if (fa.kind === 'gnd' && fb.kind === 'gnd') return withCur({ level: 'ok', text: 'Masse auf Masse' })
  if (fa.kind === 'gnd' || fb.kind === 'gnd') {
    const o = fa.kind === 'gnd' ? fb : fa
    return o.kind === 'supply' ? { level: 'error', text: `Kurzschluss: Masse auf Versorgung ${fnText(o)}` } : { level: 'warn', text: `Masse auf Signal ${plain(o.net)} – Signal liegt dauerhaft auf 0 V` }
  }
  if (fa.kind === 'supply' && fb.kind === 'supply') {
    const d = fa.v !== undefined && fb.v !== undefined ? gap(fa, fb) : 0, top = Math.max(Math.abs(fa.v ?? 0), Math.abs(fb.v ?? 0))
    if (d > Math.max(0.3, 0.1 * top))
      return { level: 'error', text: `Spannungskonflikt: ${de(fa.v!)} V (${plain(fa.net)}) auf ${de(fb.v!)} V (${plain(fb.net)})` }
    if (fa.source && fb.source) return withCur({ level: 'warn', text: `Versorgung auf Versorgung: beide Platinen erzeugen die Spannung (${fa.source} / ${fb.source}) – zwei Quellen gegeneinander, nur eine speisen lassen` })
    // 5 bis 10 % Unterschied: außerhalb der üblichen Versorgungstoleranz, aber kein sicherer Schaden
    if (d > Math.max(0.1, 0.05 * top)) return withCur({ level: fa.vHow === 'Netzname' && fb.vHow === 'Netzname' ? 'warn' : 'info', text: `Versorgungen weichen ab: ${de(fa.v!)} V (${plain(fa.net)}) auf ${de(fb.v!)} V (${plain(fb.net)}) – mehr als die üblichen ± 5 %` })
    if (fa.v === undefined || fb.v === undefined) return withCur({ level: 'info', text: `Versorgung ${plain(fa.net)} auf ${plain(fb.net)}: Spannung nicht bekannt, nicht geprüft` })
    return withCur({ level: 'ok', text: `Versorgung ${fa.v !== undefined ? de(fa.v) + ' V' : ''} durchgereicht${fa.source ? ` (Quelle hier: ${fa.source})` : fb.source ? ` (Quelle dort: ${fb.source})` : ''}` })
  }
  if (fa.kind === 'supply' || fb.kind === 'supply') {
    const s = fa.kind === 'supply' ? fa : fb, o = fa.kind === 'supply' ? fb : fa
    return { level: 'warn', text: `Versorgung ${fnText(s)} auf Signal ${plain(o.net)} – Pegel und Belastbarkeit des Eingangs prüfen` }
  }
  // Signal ↔ Signal
  if (fa.v !== undefined && fb.v !== undefined && Math.abs(fa.v - fb.v) > Math.max(0.3, 0.1 * Math.max(Math.abs(fa.v), Math.abs(fb.v))))
    return { level: 'warn', text: `Pegel unterschiedlich: ${de(fa.v)} V gegen ${de(fb.v)} V` }
  const la = fixedLine(fa.net), lb = fixedLine(fb.net)
  if (la && lb && la !== lb) return { level: 'warn', text: `${plain(fa.net)} auf ${plain(fb.net)}: verschiedene Busleitungen – ${la} gehört auf ${la}` }
  if ((isTx(fa.net) && isTx(fb.net)) || (isRx(fa.net) && isRx(fb.net))) return { level: 'warn', text: `${plain(fa.net)} auf ${plain(fb.net)}: Sender auf Sender bzw. Empfänger auf Empfänger – meist muss gekreuzt werden (TX ↔ RX)` }
  if (sigKey(fa.net) === sigKey(fb.net)) return withCur({ level: 'ok', text: 'gleiches Signal' })
  if ((isTx(fa.net) && isRx(fb.net)) || (isRx(fa.net) && isTx(fb.net))) return withCur({ level: 'ok', text: 'gekreuzt (TX ↔ RX)' })
  return withCur({ level: 'info', text: `Netznamen verschieden (${plain(fa.net)} / ${plain(fb.net)}) – Zuordnung bitte bestätigen` })
}

export function checkMate(boardA: Board, refA: string, boardB: Board, refB: string, mode: MateMode, map?: Record<string, string>, nameB = 'Gegenplatine'): MateReport {
  const fA = boardA.footprints.find(f => f.ref === refA), fB = boardB.footprints.find(f => f.ref === refB)
  if (!fA) throw new Error(`Stecker ${refA} gibt es auf dieser Platine nicht.`)
  if (!fB) throw new Error(`Stecker ${refB} gibt es auf ${nameB} nicht.`)
  const a = connInfo(boardA, fA), b = connInfo(boardB, fB)
  const pairs = pairPins(a, b, mode, map)
  const fa = pinFunctions(boardA, a), fb = pinFunctions(boardB, b)
  const rating = pinRating(Math.min(a.pitch ?? Infinity, b.pitch ?? Infinity) || undefined)
  const rows: MateRow[] = a.pins.map(p => {
    const q = pairs.get(p.num), A = fa.get(p.num)!, B = q ? fb.get(q) : undefined
    return { a: p.num, b: q, fa: A, fb: B, ...judge(A, B, rating, nameB) }
  })
  const used = new Set([...pairs.values()].filter(Boolean))
  const orphansB = b.pins.filter(p => !used.has(p.num)).map(p => p.num)
  for (const n of orphansB) { const B = fb.get(n)!; if (B.kind !== 'nc') rows.push({ a: '', b: n, fa: { kind: 'nc', net: '', pinsOfNet: 0 }, fb: B, level: 'warn', text: `Pin ${n} auf ${nameB} (${fnText(B)}) hat keinen Gegenpin hier` }) }
  const mech: MateReport['mech'] = []
  if (a.pins.length !== b.pins.length) mech.push({ level: 'warn', text: `Pinzahl verschieden: ${a.pins.length} gegen ${b.pins.length}` })
  else mech.push({ level: 'ok', text: `Pinzahl gleich (${a.pins.length})` })
  if (a.pitch && b.pitch) mech.push(Math.abs(a.pitch - b.pitch) > 0.05 ? { level: 'error', text: `Raster verschieden: ${de(a.pitch)} mm gegen ${de(b.pitch)} mm – passt mechanisch nicht` } : { level: 'ok', text: `Raster gleich (${de(a.pitch)} mm)` })
  else mech.push({ level: 'info', text: 'Raster nicht bestimmbar (zu wenige Pins)' })
  for (const [i, n] of [[a, refA], [b, refB]] as const) if (i.twice) mech.push({ level: 'warn', text: `${n}: Pin ${i.twice.join(', ')} ist mehrfach vorhanden und liegt an verschiedenen Netzen – geprüft ist nur das erste` })
  if (a.rows !== b.rows) mech.push({ level: 'warn', text: `Reihenzahl verschieden: ${a.rows} gegen ${b.rows}` })
  if (a.gender !== 'unknown' && a.gender === b.gender) mech.push({ level: 'warn', text: `Beide ${a.gender === 'male' ? 'Stiftleiste/Stecker' : 'Buchse'} – direkt stecken geht nicht, nur über Kabel oder Zwischenstück (dann Zuordnung des Kabels wählen)` })
  else if (a.gender === 'unknown' || b.gender === 'unknown') mech.push({ level: 'info', text: `Stift/Buchse nicht sicher erkennbar: ${refA} ${a.genderWhy}; ${refB} ${b.genderWhy}` })
  else mech.push({ level: 'ok', text: `Stift auf Buchse (${refA}: ${a.gender === 'male' ? 'Stift' : 'Buchse'}, ${refB}: ${b.gender === 'male' ? 'Stift' : 'Buchse'})` })
  if (mode === 'straight' && a.rows > 1) mech.push({ level: 'info', text: 'Zweireihig und „gerade": stimmt für ein Flachbandkabel bzw. gleich ausgerichtete Platinen; stehen sich die Stecker gegenüber, „gespiegelt" wählen.' })
  const counts = { error: 0, warn: 0, info: 0, ok: 0 }
  for (const r of [...rows, ...mech]) counts[r.level]++
  const nameA = boardA.name || 'diese Platine'
  const findings: Finding[] = [...mech.filter(m => m.level === 'error' || m.level === 'warn').map(m => ({ severity: m.level as 'error' | 'warn', category: 'Schaltung' as const, title: `${refA} ↔ ${nameB}/${refB}: ${m.text}`, detail: `Mechanik der Steckverbindung ${refA} (${a.value}) mit ${refB} (${b.value}) auf ${nameB}.`, refs: [refA] })),
    ...rows.filter(r => r.level === 'error' || r.level === 'warn').map(r => ({ severity: r.level as 'error' | 'warn', category: 'Schaltung' as const, title: `${refA}.${r.a || '–'} ↔ ${nameB}/${refB}.${r.b ?? '–'}: ${r.text.split(' – ')[0]}`, detail: `${r.text}. Hier: ${fnText(r.fa)}; dort: ${fnText(r.fb)}. Zuordnung: ${MATE_MODES[mode]}.`, refs: [refA] }))]
  return { a, b, nameA, nameB, mode, rows, mech, orphansB, counts, findings }
}

/** Passenden Gegenstecker vorschlagen: gleiche Pinzahl und gleiches Raster, sonst gleiche Pinzahl */
export function suggestPartner(a: ConnInfo, other: Board): string | undefined {
  const infos = connectors(other).map(f => connInfo(other, f))
  const same = infos.filter(i => i.pins.length === a.pins.length)
  return (same.find(i => i.pitch && a.pitch && Math.abs(i.pitch - a.pitch) < 0.05) ?? same[0] ?? infos[0])?.ref
}

export function mateMarkdown(r: MateReport): string {
  const L = [`# Steckverbindung ${r.nameA}/${r.a.ref} ↔ ${r.nameB}/${r.b.ref}`, '', `Zuordnung: ${MATE_MODES[r.mode]}. Ergebnis: ${r.counts.error} Fehler, ${r.counts.warn} Warnungen, ${r.counts.info} Hinweise.`, '', '## Mechanik', ...r.mech.map(m => `- [${m.level}] ${m.text}`), '', '## Pins', '', `| ${r.a.ref} | hier | ${r.b.ref} | dort | Bewertung |`, '|---|---|---|---|---|']
  for (const x of r.rows) L.push(`| ${x.a || '–'} | ${fnText(x.fa)} | ${x.b ?? '–'} | ${fnText(x.fb)} | ${x.level}: ${x.text} |`)
  L.push('', 'Strom je Pin: Richtwert nach Raster (geschätzt), Ströme aus den Netzklassen. Spannungen aus Netznamen und Spannungsverfolgung – Funktion je Pin bitte am Schaltplan bestätigen.')
  return L.join('\n')
}
export const pinFnText = fnText

export function sanitizeMates(raw: unknown): MateRef[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: MateRef[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const m = x as Record<string, unknown>
    if (typeof m.path !== 'string' || typeof m.ref !== 'string' || typeof m.otherRef !== 'string' || !m.ref || !m.otherRef) continue
    const mode: MateMode = m.mode === 'mirror' || m.mode === 'reverse' || m.mode === 'custom' ? m.mode : 'straight'
    const r: MateRef = { path: m.path, ref: m.ref, otherRef: m.otherRef, mode }
    if (typeof m.name === 'string' && m.name) r.name = m.name
    if (mode === 'custom' && m.map && typeof m.map === 'object') { const mp: Record<string, string> = {}; for (const [k, v] of Object.entries(m.map as Record<string, unknown>)) if (typeof v === 'string' && v) mp[k] = v; r.map = mp }
    out.push(r)
  }
  return out.length ? out : undefined
}
