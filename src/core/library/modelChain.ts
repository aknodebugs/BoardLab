// Bausteine der automatischen 3D-Modellsuche (UI-frei): Modell einer passenden Bibliotheks-Bauform auf ein Bauteil
// übertragen und unter mehreren passenden KiCad-Bauformen die plausibelste wählen.
import type { ModelRef } from '../model'
import type { PkgFrom, PkgInfo, PkgKind, PkgStyle } from '../packages'
import { rotate } from '../geom'
import type { PadFit } from './padFit'

/**
 * Modell der Bibliotheks-Bauform auf das Bauteil übertragen. Versatz wie in KiCad/EasyEDA: mm, y nach oben, bezogen auf
 * den Ursprung der Bauform; die Drehung um z wirkt wie die Drehung der Pads (siehe modelPlacement: rz innen, rot außen).
 * KiCad zählt die Drehwinkel seiner Modelle im Uhrzeigersinn, EasyEDA dagegen.
 */
export function transferModel(m: ModelRef, fit: Pick<PadFit, 'rot' | 'shift'>): ModelRef {
  const c = rotate({ x: m.offset[0], y: -m.offset[1] }, fit.rot)
  return { ...m, offset: [c.x + fit.shift.x, -(c.y + fit.shift.y), m.offset[2]], rotate: [m.rotate[0], m.rotate[1], m.rotate[2] + (/^easyeda:/i.test(m.path) ? fit.rot : -fit.rot)] }
}

/** KiCad-Bibliotheken, die zu einem Bezeichner passen (R → Widerstände …). Leer = keine Vorliebe. */
const CATEGORY: [RegExp, RegExp][] = [
  [/^(R|RN|RV|VR)$/, /^(Resistor|Potentiometer|Varistor)/],
  [/^C$/, /^Capacitor/],
  [/^(L|FB|FL)$/, /^(Inductor|Ferrite)/],
  [/^LED$/, /^LED/],
  [/^(D|ZD|TVS)$/, /^(Diode|LED|Package_TO_SOT)/], // Dioden im SOT-23 liegen bei KiCad unter den Transistorgehäusen
  [/^(Q|T)$/, /^Package_(TO_SOT|DirectFET|SO|DFN_QFN)/],
  [/^(U|IC)$/, /^Package_/],
  [/^(J|CN|P|X|CON|H)$/, /^(Connector|TerminalBlock)/],
  [/^(Y|XTAL|OSC)$/, /^(Crystal|Oscillator)/],
  [/^(SW|S|BTN|KEY)$/, /^Button_Switch/],
  [/^F$/, /^(Fuse|Resistor_SMD)/], // SMD-Sicherung: Körper wie ein Chipwiderstand gleicher Größe
  [/^TP$/, /^TestPoint/],
  [/^K$/, /^Relay/],
  [/^BZ$/, /^Buzzer/],
  [/^BT$/, /^Battery/]
]
export const refCategory = (ref: string): RegExp | null => {
  const p = ref.replace(/[\d_.-].*$/, '').toUpperCase()
  return CATEGORY.find(([re]) => re.test(p))?.[1] ?? null
}

/** Zahlen und Wortteile eines Bauform-Namens („CAP-TH_BD12.5-P5.00" → 12.5, 5, CAP, TH …) für den Namensvergleich. */
export function nameTokens(name: string): { nums: Set<string>; words: Set<string> } {
  const n = (name.split(':').pop() ?? name).toUpperCase()
  const nums = new Set((n.match(/\d+(?:\.\d+)?/g) ?? []).map(v => /^0\d{3}$/.test(v) ? v : String(+v)))
  const words = new Set(n.split(/[^A-Z0-9.]+/).flatMap(t => t.split(/(?<=[A-Z])(?=\d)|(?<=\d)(?=[A-Z])/)).filter(t => /^[A-Z]{2,}$/.test(t)))
  return { nums, words }
}

/** Zahlen eines Namens, die etwas belegen: Maße („3.0", „4x4", „5mm") und Baugrößen („0603", „53261") – eine einzelne Ziffer mitten in einer Teilenummer nicht */
const telling = (name: string) => new Set(((name.split(':').pop() ?? name).toUpperCase().match(/\d+\.\d+|\d{2,}|\d(?=X\d|MM)|(?<=\dX)\d/g) ?? []).map(v => /^0\d{3}$/.test(v) ? v : String(+v)))
/**
 * Wie gut passt der Name einer Kandidaten-Bauform zum eingelesenen Namen? Gemeinsame Maße zählen doppelt.
 * poles: streng zählen – als Beleg, dass es dieselbe Bauform ist, taugen weder die Polzahl noch einzelne Ziffern.
 */
export function nameScore(own: string, cand: string, poles?: number): number {
  const a = nameTokens(own), b = nameTokens(cand)
  let s = 0
  for (const v of poles === undefined ? a.nums : telling(own)) if (b.nums.has(v) && +v !== poles) s += 2
  // Gehäusefamilie (LFPAK, WSON, SMC …) wiegt mehr als Kürzel wie EP oder TL
  for (const w of a.words) if (b.words.has(w)) s += w.length >= 4 ? 3 : 1
  return s
}

/** Gehäusemaße aus dem Namen (mm, sortiert): EasyEDA „…_L3.0-W3.0…", KiCad „…_3x4mm…". null = nicht angegeben. */
export function bodyDims(name: string): [number, number] | null {
  const n = name.split(':').pop() ?? name
  const ee = /(?:^|[_-])L(\d+(?:\.\d+)?)-W(\d+(?:\.\d+)?)(?:[_-]|$)/i.exec(n)
  const kc = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:x\d+(?:\.\d+)?)?mm(?:_|$)/i.exec(n)
  const metric = /(?:^|_)(\d{2})(\d{2})Metric(?:_|$)/i.exec(n) // KiCad „C_0603_1608Metric" = 1,6 × 0,8 mm
  const m = ee ?? kc
  const d = m ? [+m[1], +m[2]] : metric ? [+metric[1] / 10, +metric[2] / 10] : null
  if (!d) return null
  d.sort((x, y) => x - y)
  return [d[0], d[1]]
}
/** Körperdurchmesser aus dem Namen: EasyEDA „BD5.9" (nicht „D0.6" = Drahtdurchmesser), KiCad „_D5.0mm". */
export function bodyDiameter(name: string): number | null {
  const n = name.split(':').pop() ?? name
  const m = /(?:^|[_-])BD(\d+(?:\.\d+)?)(?:[_-]|$)/i.exec(n) ?? /_D(\d+(?:\.\d+)?)mm(?:_|$)/i.exec(n)
  return m ? +m[1] : null
}
/** Einbaulage aus dem Namen: EasyEDA „…-V-…"/„…-H-…", KiCad „Vertical"/„Horizontal". */
export function mountDir(name: string): 'v' | 'h' | null {
  const n = (name.split(':').pop() ?? name).toUpperCase()
  if (/VERTICAL|(?:^|[_-])V(?:[_-]|$)/.test(n)) return 'v'
  if (/HORIZONTAL|(?:^|[_-])H(?:[_-]|$)/.test(n)) return 'h'
  return null
}
/** Widersprechen sich die Gehäusemaße beider Namen (mehr als 0,3 mm)? Fehlt eine Angabe, widerspricht nichts. */
export function dimsConflict(own: string, cand: string): boolean {
  const a = bodyDims(own), b = bodyDims(cand)
  if (a && b && (Math.abs(a[0] - b[0]) > 0.3 || Math.abs(a[1] - b[1]) > 0.3)) return true
  // Durchmesser: EasyEDA misst den Kragen (LED 5 mm → BD5.9), KiCad die Linse – darum 1 mm Spiel
  const da = bodyDiameter(own), db = bodyDiameter(cand)
  if (da && db && Math.abs(da - db) > 1) return true
  if (da && !db && /RECT|OVAL|SQUARE/i.test(cand)) return true
  // stehend gegen liegend (gleiche Pads, ganz anderer Körper)
  const va = mountDir(own), vb = mountDir(cand)
  return !!va && !!vb && va !== vb
}
/** Nennen beide Namen Gehäusemaße, die übereinstimmen? (Bonus bei der Wahl zwischen gleich gut passenden Bauformen) */
export function dimsAgree(own: string, cand: string): boolean {
  const a = bodyDims(own), b = bodyDims(cand)
  return !!a && !!b && Math.abs(a[0] - b[0]) <= 0.1 && Math.abs(a[1] - b[1]) <= 0.1
}

// ---------- Bauart und Körper vergleichen ----------

/** Erkannte Bauform für den Vergleich (packages.ts): Art, Aussehen, liegend, Körper in der Draufsicht (mm) und woher die Maße stammen */
export interface Shape3 { kind: PkgKind; style?: PkgStyle; flat?: boolean; l: number; w: number; h: number; from?: PkgFrom; hFrom?: PkgFrom }
export const shapeOf = (k: PkgInfo): Shape3 => ({ kind: k.kind, ...(k.style ? { style: k.style } : {}), ...(k.flat ? { flat: true } : {}), l: k.l, w: k.w, h: k.h, from: k.from, hFrom: k.hFrom })

/** In welchen KiCad-Bibliotheken eine Bauform zu suchen ist; fehlt sie, entscheidet der Bezeichner (refCategory). */
const KIND_LIB: Partial<Record<PkgKind, RegExp>> = {
  chipR: /^Resistor_SMD/, chipC: /^Capacitor_SMD/, chipL: /^(Inductor_SMD|Ferrite|RF_Antenna)/, chipLED: /^LED_SMD/, chipF: /^(Fuse|Resistor_SMD)/,
  diode: /^(Diode_SMD|Package_TO_SOT_SMD)/, tantal: /^Capacitor_(Tantalum_)?SMD/, elecSMD: /^Capacitor_SMD/, elecTHT: /^Capacitor_THT/, led5050: /^LED_SMD/, ledTHT: /^LED_THT/,
  gullwing: /^(Package_|Diode_SMD|OptoDevice|Transformer_SMD|Relay_SMD)/, qfn: /^(Package_|LED_SMD|Oscillator|Diode_SMD)/, bga: /^Package_/,
  dpak: /^Package_TO_SOT_SMD/, to220: /^Package_(TO_SOT_THT|SIP)/, to92: /^Package_TO_SOT_THT/, crystalSMD: /^(Crystal|Oscillator)/, crystalTHT: /^(Crystal|Oscillator)/,
  header: /^Connector_(Pin|IDC|Samtec|Harwin|Multicomp|Wuerth)/, socket: /^Connector_(PinSocket|Samtec|Harwin)/, usb: /^Connector_USB/, terminal: /^(TerminalBlock|Connector_(Phoenix|Wuerth|Wago|Molex))/,
  connector: /^Connector(?!_(PinHeader|PinSocket|USB))/, jack: /^Connector_(BarrelJack|Audio)/, rj45: /^Connector_RJ/, sdcard: /^Connector_Card/, xt: /^Connector_AMASS/,
  switch: /^Button_Switch/, pot: /^(Potentiometer|Rotary_Encoder|Capacitor_SMD)/, axial: /^(Resistor|Diode|Inductor|Capacitor)_THT/, radial: /^(Capacitor_THT|Varistor|Inductor_THT|Resistor_THT|Fuse)/,
  fuseTHT: /^Fuse/, battery: /^Battery/, buzzer: /^Buzzer/, relay: /^Relay/, module: /^(Module|RF_)/
}
const THT_LIB: Partial<Record<PkgStyle, RegExp>> = {
  dip: /^Package_DIP/, dipSocket: /^(Package_DIP|Socket)/, sip: /^(Package_SIP|Resistor_THT)/, seg7: /^Display_7Segment/, display: /^Display/, psu: /^Converter/, transformer: /^Transformer/, bridge: /^Diode_THT/, can: /^(Package_TO_SOT_THT|OptoDevice)/, glass: /^(Valve|Diode_THT)/
}
export const kindLibrary = (s: Pick<Shape3, 'kind' | 'style'>): RegExp | undefined => s.kind === 'tht' ? s.style && THT_LIB[s.style] : KIND_LIB[s.kind]

/** Arten, deren Körper sich gleichen oder die je nach Zeichnung mal so, mal so erkannt werden */
const ALIKE: PkgKind[][] = [['chipR', 'chipF'], ['chipLED', 'led5050', 'qfn'], ['gullwing', 'qfn', 'diode'], ['qfn', 'bga'], ['header', 'connector'], ['socket', 'connector'], ['terminal', 'connector'], ['usb', 'connector'], ['radial', 'fuseTHT']]
/** Aussehen, das nur eine Eigenschaft nennt, aber keine andere Bauart */
const PLAIN = new Set<PkgStyle | undefined>([undefined, 'power', 'lga', 'plcc', 'drum'])
/** Arten, bei denen die Lage (stehend oder liegend) das ganze Teil ändert */
const POSED = new Set<PkgKind>(['header', 'socket', 'connector', 'jack', 'rj45', 'usb', 'xt', 'switch', 'pot', 'to220', 'to92', 'ledTHT', 'elecTHT', 'crystalTHT', 'axial'])
/** Gleiche Bauart: Ein Drucktaster ist kein DIP-Schalter, eine stehende Leiste keine liegende. */
export function sameKind(a: Shape3, b: Shape3): boolean {
  if (a.kind === 'generic' || a.kind === 'tht' && (!a.style || a.style === 'box')) return true
  if (a.kind !== b.kind && !ALIKE.some(g => g.includes(a.kind) && g.includes(b.kind))) return false
  if (POSED.has(a.kind) && !!a.flat !== !!b.flat) return false
  // „box" heißt: Stecker unbekannter Art
  return a.style === b.style || a.style === 'box' || PLAIN.has(a.style) && PLAIN.has(b.style)
}

/** Körper der Bibliotheks-Bauform nach der Drehung um rot: größter Unterschied je Seite, bezogen auf die Seite */
export function bodyGap(own: Shape3, lib: Shape3, rot: number): number {
  const [l, w] = rot % 180 ? [lib.w, lib.l] : [lib.l, lib.w]
  return Math.max(Math.abs(own.l - l) / Math.max(own.l, l, 0.1), Math.abs(own.w - w) / Math.max(own.w, w, 0.1))
}
/**
 * Passen die Körpermaße zusammen, wenn die Bibliotheks-Bauform um rot gedreht wird? Aus den Pads geschätzte Maße dürfen weiter
 * abweichen, ebenso bei gleicher Gehäusebezeichnung (family) – der Umriss in der Datei schließt oft die Beinchen mit ein.
 */
export function bodyFits(own: Shape3, lib: Shape3, rot: number, family = false): boolean {
  const [l, w] = rot % 180 ? [lib.w, lib.l] : [lib.l, lib.w], known = !family && !!own.from && own.from !== 'est'
  const ok = (a: number, b: number) => Math.abs(a - b) <= (known ? 0.25 + 0.06 * Math.min(a, b) : 0.4 + 0.2 * Math.min(a, b))
  if (!ok(own.l, l) || !ok(own.w, w)) return false
  // Bauhöhe nur, wenn das Bauteil sie wirklich nennt und die der Bibliothek nicht bloß geschätzt ist
  const says = own.hFrom === 'file' || own.hFrom === 'name' || own.hFrom === 'model'
  // Chipkondensatoren gibt es je Baugröße flach und hoch – das ändert am Aussehen wenig
  return !says || !lib.hFrom || lib.hFrom === 'est' || Math.abs(own.h - lib.h) <= Math.max(own.kind === 'chipC' && lib.kind === 'chipC' ? 1 : 0.6, 0.25 * own.h)
}
/** Unterschied der Bauhöhen, bezogen auf die größere; 0, wenn eine Seite sie nur schätzt. Trennt „EIA-3528-21" von der flachen „-12". */
export const heightGap = (own: Shape3, lib: Shape3): number => own.hFrom && own.hFrom !== 'est' && lib.hFrom && lib.hFrom !== 'est' ? Math.abs(own.h - lib.h) / Math.max(own.h, lib.h, 0.1) : 0

const FAMILY = /(?<![A-Z])(?:(?:T?SOT|SOD|SC|DO|TO|CFP|LL)-?\d{2,4}[A-Z]{0,2}|SM[ABCFP]|MINI-?MELF|MICRO-?MELF)(?![A-Z0-9])/g
const families = (name: string) => ((name.split(':').pop() ?? name).toUpperCase().match(FAMILY) ?? []).map(s => s.replace('-', ''))
/** Bauarten, bei denen die Bibliothek nach Herstellernummern benannt ist */
const BY_NUMBER = new Set<PkgKind>(['connector', 'usb', 'jack', 'rj45', 'sdcard', 'xt', 'terminal', 'switch', 'pot', 'relay', 'battery', 'buzzer'])
/** Steht die Herstellernummer der Bibliotheks-Bauform („SM04B-SRSS-TB") auch im Namen des Bauteils? Dann ist es dasselbe Teil. */
export const samePart = (own: Shape3 | undefined, name: string, cand: string): boolean => !!own && BY_NUMBER.has(own.kind) && (cand.split(':').pop() ?? cand).toUpperCase().split('_').some(t =>
  t.length >= 7 && (/[A-Z]/.test(t) && /\d/.test(t) && !/^\d+X\d+|MM$|METRIC$/.test(t) || /^\d{4,}-\d{3,}$/.test(t)) && name.toUpperCase().includes(t))
/** Nennen beide Namen dieselbe Gehäusebezeichnung („SOD-323", „SOT-23", „SMB")? */
export const sameFamily = (own: string, cand: string): boolean => { const a = families(own); return a.length > 0 && families(cand).some(x => a.includes(x)) }

/** Sieht man dem Teil an, wie herum es sitzt? Widerstände, Folienkondensatoren, Stiftleisten nicht – alles mit Polung oder Steckseite schon. */
export const turnable = (own: Shape3 | undefined, lib: Shape3 | undefined): boolean => !own || !lib || [own, lib].every(s =>
  ['chipR', 'chipC', 'chipL', 'chipF', 'fuseTHT', 'crystalTHT'].includes(s.kind) || (s.kind === 'header' || s.kind === 'socket') && !s.style && !s.flat || s.kind === 'radial' && s.style !== 'box' || s.kind === 'axial' && s.style !== 'glass')

/**
 * Reicht das als Beleg, dass es dieselbe Bauform ist? Körpermaße aus Datei oder Name (geprüft in bodyFits) genügen. Sind sie
 * nur aus den Pads geschlossen, muss der Name mitsprechen (names, siehe nameScore) oder jedes Pad auch in der Größe passen –
 * bei wenigen Pads sehr genau. sizeDiff: Unterschied der Padgrößen je Pad in mm; close: alle Padmitten liegen nah beieinander.
 */
export function looksAlike(own: Shape3 | undefined, pads: number, names: number, sizeDiff: number, close = true): boolean {
  if (!own) return names >= 2 || pads >= 3
  if (own.kind === 'generic' || own.style === 'box' || own.kind === 'tht' && !own.style) return names >= 4
  if (own.from === 'file' || own.from === 'name' || own.from === 'model') return true
  // Drosseln verbergen ihre Pads oft unter dem Körper: Aus den Pads allein lässt sich ihre Größe nicht schließen
  if (own.kind === 'chipL') return own.from !== 'est' && Math.max(own.l, own.w) < 2.6 || names >= 2
  if (/^chip/.test(own.kind) || ['diode', 'tantal', 'elecSMD', 'header', 'socket'].includes(own.kind) || own.style === 'dip') return true
  return names >= 2 || close && (pads >= 8 && sizeDiff <= 0.4 || pads >= 3 && sizeDiff <= 0.12)
}
/** Pads eines gepolten Zweipolers, die Namen statt Nummern tragen, so nummerieren wie die KiCad-Bibliothek: Diode 1 = Kathode, Kondensator 1 = Plus. */
export function poleNumbers<T extends { num: string }>(own: Shape3 | undefined, pads: T[]): T[] {
  if (!own || pads.length !== 2) return pads
  const cap = own.kind === 'tantal' || own.kind === 'elecSMD' || own.kind === 'elecTHT'
  if (!cap && !['diode', 'chipLED', 'led5050', 'ledTHT', 'axial'].includes(own.kind)) return pads
  const pole = (s: string) => /^(\+|A|AN|ANODE|P|POS|PLUS)$/i.test(s) ? 'A' : /^(-|–|K|C|KA|CATHODE|KATHODE|N|NEG|MINUS)$/i.test(s) ? 'K' : ''
  const [p, q] = pads.map(x => pole(x.num.trim()))
  return p && q && p !== q ? pads.map((x, i) => ({ ...x, num: ((i ? q : p) === 'A') === cap ? '1' : '2' })) : pads
}
/** Name der Bauform ohne Bibliothek und ohne Zusätze, die am Körper nichts ändern (Handlötpads, Wärme-Vias, Pad-Vergrößerung) */
export const plainName = (lib: string): string => (lib.split(':').pop() ?? lib).toUpperCase().replace(/_?(HANDSOLDER(ING)?|PAD\d+(\.\d+)?X\d+(\.\d+)?MM|THERMALVIAS|CLEARMASK|REFLOW(FIRST|SECOND)?|CASTELLATED)(?=_|$)/g, '').trim()
