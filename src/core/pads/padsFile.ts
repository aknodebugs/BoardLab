// PADS Layout ASCII (.asc) lesen. Kopfzeile „!PADS-POWERPCB-V9.5-MILS! …", danach Abschnitte (*PCB*, *PARTDECAL*, *ROUTE* …)
// aus Datensätzen mit fester Zeilenzahl. Die Spalten unterscheiden sich je Version; die *REMARK*-Zeilen der Datei nennen sie.
// Alle Längen kommen hier in mm heraus, y zeigt noch nach oben und Winkel laufen gegen den Uhrzeigersinn, wie in PADS.
import { realOf } from '../import/number'
import type { Vec2 } from '../model'

/** Ecke eines Linienzugs; mit arc läuft es zur nächsten Ecke auf einem Bogen um c (sweep in Grad, positiv = gegen den Uhrzeigersinn) */
export interface Corner extends Vec2 { arc?: { c: Vec2; sweep: number } }
/** Teilstück einer Zeichnung. ext: Pin (Kupfer im Bauteil) oder die Verbote eines Sperrbereichs */
export interface Piece { kind: string; pts: Corner[]; w: number; level: number; ext: string }
export interface RawText { at: Vec2; ori: number; level: number; h: number; w: number; mirror: boolean; hj: string; vj: string; font: string; text: string }
/** Beschriftung eines Bauteils: text ist der Name der Angabe („Ref.Des.", „Part Type", „Value" …), vis die Anzeigeart */
export interface RawLabel extends RawText { vis: string; /** dreht sich so, dass er nie auf dem Kopf steht */ upright?: boolean }
export type StackShape = 'R' | 'S' | 'RF' | 'OF' | 'A' | 'O' | 'RT' | 'ST' | 'RA' | 'SA'
/** Zeile eines Pad-Stapels. level: −2 Bestückungsseite, −1 innen, 0 Gegenseite, sonst Lagennummer. Wärmefallen (RT, ST): len =
 *  Außenmaß, off = Stegbreite */
export interface StackLine { level: number; size: number; shape: StackShape; ori: number; len: number; off: number; corner: number; inner: number }
export interface Slot { ori: number; len: number; off: number }
export interface Stack { pin: number; lines: StackLine[]; drill: number; plated: boolean; slot?: Slot }
export interface Decal { name: string; pieces: Piece[]; texts: RawText[]; labels: RawLabel[]; terms: { at: Vec2; name: string }[]; stacks: Stack[] }
/** eco: Teil gehört zum Schaltplan und zur Stückliste */
export interface PartType { name: string; decals: string[]; kind: string; pins: string[]; eco: boolean; /** Pin → Name seiner Funktion, soweit das Bauteil Namen kennt */ func: Map<string, string> }
export interface Part { ref: string; type: string; decal: string; at: Vec2; ori: number; mirror: boolean; /** gegen Verschieben gesperrt */ glued: boolean; alt: number; labels: RawLabel[] }
export interface ViaDef { name: string; drill: number; lines: StackLine[]; from?: number; to?: number }
/** Punkt eines Leiterzugs; layer und w gelten bis zum nächsten Punkt. turn: Der Punkt ist die Mitte eines Bogens (Drehsinn) */
export interface RoutePt { at: Vec2; layer: number; w: number; via: string; turn?: 'CW' | 'CCW' }
export interface Route { net: string; pts: RoutePt[] }
export interface PourItem { name: string; type: string; flags: number; owner: string; net: string; grid: number; prio: number; pieces: Piece[] }
export interface LineItem { name: string; type: string; pieces: Piece[]; texts: RawText[]; net: string }
/** Eintrag im *MISC*-Teil: „SCHLÜSSEL Wert" und die Einträge in den geschweiften Klammern dahinter */
export interface Node { key: string; kids: Node[] }

export interface PadsFile {
  version: number
  /** 250-Lagen-Modus: Die festen Zeichenlagen 21–30 liegen dort auf 121–130 */
  wide: boolean
  params: Map<string, string[]>
  texts: RawText[]; lines: LineItem[]; vias: Map<string, ViaDef>; decals: Map<string, Decal>; types: Map<string, PartType>; parts: Part[]
  routes: Route[]; pins: Map<string, string[]>; pours: PourItem[]; misc: Node[]
  tests: number; jumpers: number; fromLibrary: number
  /** Zeilen, die sich nicht deuten ließen, je Abschnitt: Anzahl und erste Zeilennummer */
  bad: Map<string, { n: number; at: number }>
  unknown: string[]
  /** Länge in Einheiten der Datei → mm (für Zahlen aus params) */
  mm: number
  /** Schlusszeile *END* gelesen */
  end: boolean
  /** Netze, zu denen ein Eintrag im Leiterbahnteil keine einzige Verbindung nennt */
  hollow: Set<string>
}

/** Datenbankeinheit (BASIC): 2/3 Nanometer */
const DB = 1 / 1.5e6
const UNITS: [RegExp, number][] = [[/^BASIC$/, DB], [/^MILS?$/, 0.0254], [/^(INCH|INCHES)$/, 25.4], [/^(METRIC|MM)$/, 1]]
/** Maßeinheit hinter einem Abschnitt im *MISC*-Teil („LAYER MILS", „RULES_SECTION METRIC"); DATA und PARENT meinen Datenbankeinheiten */
export const miscUnit = (word: string | undefined) => UNITS.find(([re]) => re.test((word ?? '').toUpperCase()))?.[1] ?? DB

export const isPadsAscii = (head: string): boolean => /^\uFEFF?\s*[!*]PADS/i.test(head)

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
export const isNum = (s: string | undefined): s is string => s !== undefined && NUM.test(s)
export const num = (s: string | undefined, d = 0) => isNum(s) ? realOf(s) : d
const split = (l: string) => l.trim().split(/\s+/)
/** Mitte eines Bogens, wenn die Datei nur Anfangswinkel und Bogenwinkel nennt */
const arcCenter = (a: Vec2, b: Vec2, start: number, sweep: number): Vec2 => {
  const s = Math.sin(Math.abs(sweep) * Math.PI / 360), r = s > 1e-9 ? Math.hypot(b.x - a.x, b.y - a.y) / (2 * s) : 0, t = start * Math.PI / 180
  return { x: a.x - r * Math.cos(t), y: a.y - r * Math.sin(t) }
}

const CODE_PAGE: Record<string, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1253: 'windows-1253', 1254: 'windows-1254' }
/** Bytes einer als Latin-1 eingelesenen Datei; undefined, wenn der Text schon richtig entziffert ist */
export function rawBytes(text: string): Uint8Array | undefined {
  const byChar = new Map<string, number>(), hi = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 32 }, (_, i) => 128 + i))
  for (let i = 0; i < 32; i++) byChar.set(hi[i], 128 + i)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), b = c < 256 ? c : byChar.get(text[i]); if (b === undefined) return undefined // solche Zeichen gibt es in Latin-1 nicht
    bytes[i] = b
  }
  return bytes
}
export const asUtf8 = (bytes: Uint8Array): string | undefined => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return undefined } }
/** Text im Zeichensatz, den der Kopf nennt („…-CP1250!"). Eingelesen wird die Datei als Latin-1; daraus lassen sich die Bytes zurückholen. */
function recode(text: string): string {
  const bytes = /[\x80-\uffff]/.test(text) ? rawBytes(text) : undefined; if (!bytes) return text
  const cp = /^[^\n]*-CP(\d+)/i.exec(text)?.[1], set = cp ? CODE_PAGE[cp] : undefined
  return asUtf8(bytes) ?? (set ? new TextDecoder(set).decode(bytes) : text)
}

/** Untereintrag bzw. dessen Wert */
export const kid = (n: Node | undefined, name: string): Node | undefined => n?.kids.find(k => k.key === name || k.key.startsWith(name + ' '))
export const val = (n: Node | undefined, name: string): string | undefined => { const k = kid(n, name); return k && k.key.slice(name.length).trim() }

export function readPads(raw: string): PadsFile {
  const src = recode(raw.replace(/^\uFEFF/, '')), head = src.slice(0, 200).split(/\r?\n/)[0].trim()
  if (/^[!*]PADS-?LOGIC|^[!*]PADS-?POWERLOGIC/i.test(head)) throw new Error('Das ist ein PADS-Schaltplan, keine Platine. Bitte in PADS Layout über „Datei → Exportieren" eine .asc mit allen Abschnitten schreiben.')
  if (/^[!*]PADS-?LIB/i.test(head)) throw new Error('Das ist eine PADS-Bibliothek, keine Platine.')
  const h = /^[!*]PADS-[A-Z0-9]+-V?([\d.]+)-([A-Z]+)((?:-[A-Z0-9]+)*)[!*]?/i.exec(head)
  if (!h && !/^\*PADS-?(PCB|2000)/i.test(head)) throw new Error(`Der Dateikopf „${head.slice(0, 60)}" nennt keine Version und Maßeinheit. BoardLab liest PADS Layout ab Version 5 (.asc).`)
  // Jahreszahlen (V2005, V2007) lagen zwischen Version 5 und 9
  const v0 = num(h?.[1]), version = v0 >= 1000 ? 5 + (v0 - 2000) / 10 : v0, mm = h ? UNITS.find(([re]) => re.test(h[2].toUpperCase()))?.[1] : DB
  if (!mm) throw new Error(`Die Maßeinheit „${h![2]}" im Dateikopf kennt BoardLab nicht (möglich: MILS, INCHES, METRIC, BASIC).`)
  const basic = mm === DB, lines = src.split(/\r\n|\r|\n/)

  const f: PadsFile = {
    version, wide: /-250L/i.test(h?.[3] ?? ''), params: new Map(), texts: [], lines: [], vias: new Map(), decals: new Map(), types: new Map(), parts: [], routes: [], pins: new Map(), pours: [], misc: [],
    tests: 0, jumpers: 0, fromLibrary: 0, bad: new Map(), unknown: [], mm, end: false, hollow: new Set()
  }
  let i = 1, sec = ''
  const bad = (at = i) => { const e = f.bad.get(sec); if (e) e.n++; else f.bad.set(sec, { n: 1, at: at + 1 }) }
  /** Steht vor Zeile k ein Abschnittswechsel oder das Ende? */
  const stop = (k: number) => k >= lines.length || /^\*[A-Z]+/.test(lines[k])
  const isBrace = (l: string) => l === '{' || l === '}'

  // Spalten, die es erst ab einer Version gibt. Nennt die Datei ihre Spalten selbst, zählt das.
  const remarks = (re: RegExp) => { for (const l of lines) if (l.startsWith('*REMARK*') && re.test(l)) return l; return undefined }
  const pieceCols = remarks(/PIECETYPE\s+CORNERS\s+WIDTH(?!.*ARCS)/), stackCols = remarks(/LEVEL SIZE SHAPE FINORI/)
  const hasStyle = pieceCols ? /LINESTYLE/.test(pieceCols) : version >= 9.4
  const hasCorner = stackCols ? /CORNERRADIUS/.test(stackCols) : version >= 9
  const hasFont = version >= 5.4

  // ---------- Bausteine ----------
  /** n Ecken ab der laufenden Zeile lesen; sep: Bögen stehen als eigene Zeile mit ihrer Mitte (Kupferflächen) */
  const corners = (n: number, u: number, o: Vec2, sep = false): Corner[] => {
    const out: Corner[] = [], open: { k: number; start: number }[] = []
    for (let k = 0; k < n && i < lines.length; k++, i++) {
      const t = split(lines[i]); if (!isNum(t[0]) || !isNum(t[1])) { bad(); break }
      const p: Corner = { x: o.x + num(t[0]) * u, y: o.y + num(t[1]) * u }
      if (t.length < 4) { out.push(p); continue }
      const sweep = num(t[3]) / 10
      if (sep) { if (out.length) out[out.length - 1].arc = { c: p, sweep }; continue }
      if (t.length >= 8) p.arc = { c: { x: o.x + (num(t[4]) + num(t[6])) / 2 * u, y: o.y + (num(t[5]) + num(t[7])) / 2 * u }, sweep }
      else { p.arc = { c: { x: p.x, y: p.y }, sweep }; open.push({ k: out.length, start: num(t[2]) / 10 }) }
      out.push(p)
    }
    for (const e of open) { const a = out[e.k], b = out[e.k + 1]; if (b) a.arc!.c = arcCenter(a, b, e.start, a.arc!.sweep); else delete a.arc }
    return out
  }
  const PIECE = /^(OPEN|CLOSED|CIRCLE|COP\w+|KPT\w+|BRD\w+|CIRCUR|TAG|BASPNT|ARWLN\d|ARWHD\d|EXTLN\d)$/
  const piece = (u: number, o: Vec2): Piece | undefined => {
    const t = split(lines[i] ?? ''); if (!PIECE.test(t[0]) || !isNum(t[1])) return undefined
    const s = hasStyle ? 1 : 0; i++
    return { kind: t[0], w: num(t[2]) * u, level: num(t[3 + s]), ext: t[4 + s] ?? '', pts: corners(num(t[1]), u, o) }
  }
  const isText = (t: string[]) => t.length >= 6 && t.slice(0, 6).every(isNum)
  /** Text oder (mit vis) Beschriftung: Kopf, ab Version 2005 die Schrift, dann der Text selbst */
  const textAt = (t: string[], u: number, o: Vec2, vis = ''): RawLabel => {
    const mirror = t[6] === 'M', r = t.slice(/^[MN]$/.test(t[6] ?? '') ? 7 : 6), start = i++
    const font = hasFont && /^(Regular|Bold|Italic|Underline)\b/i.test(lines[i] ?? '') ? lines[i++].trim() : ''
    if (i >= lines.length) bad(start)
    return { vis, at: { x: o.x + num(t[0]) * u, y: o.y + num(t[1]) * u }, ori: num(t[2]), level: num(t[3]), h: num(t[4]) * u, w: num(t[5]) * u, mirror, hj: r[0] ?? 'LEFT', vj: r[1] ?? 'DOWN', font, text: (lines[i++] ?? '').trim(), ...(/^(ORTHO|ANGLED)$/.test(r[2] ?? '') ? { upright: true } : {}) }
  }
  const label = (u: number): RawLabel | undefined => { const t = split(lines[i] ?? ''); return /^(VALUE|NONE|NAME|FULL_NAME|BOTH|FULL_BOTH)$/.test(t[0]) && isText(t.slice(1)) ? textAt(t.slice(1), u, { x: 0, y: 0 }, t[0]) : undefined }
  const SHAPES = new Set(['R', 'S', 'RF', 'OF', 'A', 'O', 'RT', 'ST', 'RA', 'SA'])
  /** Zeilen eines Pad-Stapels; bei Bauteilen steht die Bohrung in der Zeile der Bestückungsseite, bei Vias im Kopf */
  const stackLines = (n: number, u: number, via: boolean): Omit<Stack, 'pin'> => {
    const out: Omit<Stack, 'pin'> = { lines: [], drill: 0, plated: true }
    for (let k = 0; k < n && !stop(i); k++, i++) {
      const t = split(lines[i]), shape = t[2] === 'ODD' ? 'O' : t[2]
      if (!isNum(t[0]) || !isNum(t[1]) || !SHAPES.has(shape)) { bad(); if (/^PAD$/.test(t[0]) || t.length < 3) break; continue }
      const p = t.findIndex((x, j) => j > 2 && /^[PN]$/.test(x)), a = t.slice(3, p < 0 ? undefined : p).map(x => num(x)), l: StackLine = { level: num(t[0]), size: num(t[1]) * u, shape: shape as StackShape, ori: 0, len: 0, off: 0, corner: 0, inner: 0 }
      let k0 = 0
      if (shape === 'RT' || shape === 'ST') {
        // Wärmefalle: in Bauteilen „Winkel Außenmaß Steg Anzahl", in Vias „Außenmaß Winkel Steg Anzahl"
        l.ori = a[via ? 1 : 0] ?? 0; l.len = (a[via ? 0 : 1] ?? 0) * u; l.off = (a[2] ?? 0) * u; k0 = 4
      } else if (shape === 'RF' || shape === 'OF') { l.ori = a[0] ?? 0; l.len = (a[1] ?? 0) * u; l.off = (a[2] ?? 0) * u; k0 = 3 } else if (shape === 'A') { l.inner = (a[0] ?? 0) * u; k0 = 1 }
      if (hasCorner && (shape === 'S' || shape === 'RF')) l.corner = (a[k0++] ?? 0) * u
      out.lines.push(l)
      if (via || !(a[k0] > 0)) continue
      out.drill = a[k0] * u; out.plated = p < 0 || t[p] === 'P'
      const s = p < 0 ? [] : t.slice(p + 1).map(x => num(x))
      if (s.length >= 2 && s[1] > 0 && (Math.abs(s[1] * u - out.drill) > 1e-3 || Math.abs(s[2] ?? 0) * u > 1e-3)) out.slot = { ori: s[0], len: s[1] * u, off: (s[2] ?? 0) * u }
    }
    return out
  }
  /** „a.b.c"-Bezeichner je Wort über mehrere Zeilen, bis n beisammen sind */
  const words = (n: number): string[] => { const out: string[] = []; while (out.length < n && !stop(i) && lines[i].trim()) out.push(...split(lines[i++])); return out }
  const pinsOf = (net: string) => { let l = f.pins.get(net); if (!l) f.pins.set(net, l = []); return l }
  const reuse = () => { if (/^\s*\.REUSE\./.test(lines[i] ?? '')) i++ }

  // ---------- Abschnitte ----------
  let route: Route | undefined, net = '', width = 0, told = true
  const close = () => { if (!told && sec === 'ROUTE' && net) f.hollow.add(net); told = true }
  const O = { x: 0, y: 0 }
  const read: Record<string, (t: string[], l: string) => void> = {
    PCB: (t, l) => { i++; const key = /^(REAL WIDTH|ASSOCIATEDNETPREFIX\d|\S+)/.exec(l.trim())![0]; f.params.set(key, split(l.trim().slice(key.length))) },
    TEXT: t => { if (isText(t)) f.texts.push(textAt(t, mm, O)); else { bad(); i++ } },
    LINES: t => {
      if (!/^(LINES|BOARD|COPPER|COPCUT|KEEPOUT)$/.test(t[1] ?? '') || !isNum(t[2]) || !isNum(t[3])) { bad(); i++; return }
      const o = { x: num(t[2]) * mm, y: num(t[3]) * mm }, it: LineItem = { name: t[0], type: t[1], pieces: [], texts: [], net: '' }, rest = t.slice(5); i++; reuse()
      for (let k = num(t[4], 1); k > 0; k--) { const p = piece(mm, o); if (!p) { bad(); break } it.pieces.push(p) }
      for (let x = split(lines[i] ?? ''); isText(x) && !stop(i); x = split(lines[i] ?? '')) it.texts.push(textAt(x, mm, o))
      // hinten: [Kennzeichen] [Zahl der Texte] [Netz]; ein Netz darf auch „5" heißen – dann passt die Zahl nicht zu den Texten
      const last = rest[rest.length - 1]
      if (it.type === 'COPPER' && rest.length > 1 && (!isNum(last) || num(last) !== it.texts.length)) it.net = last
      f.lines.push(it)
    },
    VIA: t => {
      if (!isNum(t[1]) || !isNum(t[2])) { bad(); i++; return }
      i++; const s = stackLines(num(t[2]), mm, true)
      f.vias.set(t[0], { name: t[0], drill: num(t[1]) * mm, lines: s.lines, ...(isNum(t[3]) && isNum(t[4]) ? { from: num(t[3]), to: num(t[4]) } : {}) })
    },
    PARTDECAL: t => {
      if (!/^[IM]$/.test(t[1] ?? '') || !t.slice(2, 7).every(isNum)) { bad(); i++; return }
      const start = i++, d: Decal = { name: t[0], pieces: [], texts: [], labels: [], terms: [], stacks: [] }
      // Außer in Datenbankeinheiten rechnet jede Bauform in ihrer eigenen Einheit: I = mil, M = mm. In Zoll-Dateien
      // kann I auch Zoll heißen – ein Pad über 2 Zoll gibt es nicht, also entscheidet das größte Pad.
      let u = basic ? mm : t[1] === 'M' ? 1 : 0.0254
      if (mm === 25.4 && t[1] === 'I') { let big = 0; for (let k = i; !stop(k) && k < i + 20000 && !(/^\s*$/.test(lines[k])); k++) { const q = /^\s*-?\d+\s+(\S+)\s+(R|S|RF|OF|A|O)\b/.exec(lines[k]); if (q) big = Math.max(big, num(q[1])) } if (big <= 2) u = 25.4 }
      for (let k = num(t[4]); k > 0; k--) { const p = piece(u, O); if (!p) { bad(); break } d.pieces.push(p) }
      for (let x = split(lines[i] ?? ''); isText(x); x = split(lines[i] ?? '')) d.texts.push(textAt(x, u, O))
      for (let x = label(u); x; x = label(u)) d.labels.push(x)
      for (let x = split(lines[i] ?? ''); /^T[-+]?[\d.]/.test(x[0]) && isNum(x[1]); x = split(lines[++i] ?? '')) d.terms.push({ at: { x: num(x[0].slice(1)) * u, y: num(x[1]) * u }, name: x[4] ?? '' })
      for (let x = split(lines[i] ?? ''); x[0] === 'PAD' && isNum(x[2]); x = split(lines[i] ?? '')) { i++; d.stacks.push({ pin: num(x[1]), ...stackLines(num(x[2]), u, false) }) }
      if (d.terms.length !== num(t[5])) bad(start)
      f.decals.set(d.name, d)
    },
    PARTTYPE: t => {
      // Bis Version 2005 steht hinter der Bauform noch ihre Einheit
      const k = [2, 3].find(q => t.slice(q + 1, q + 5).length === 4 && t.slice(q + 1, q + 5).every(isNum)); if (!k) { bad(); i++; return }
      i++
      const p: PartType = { name: t[0], decals: t[1].split(':'), kind: t[k], pins: [], eco: t[k + 5] !== 'N', func: new Map() }
      // Gatter: je Pin „Nummer.Tauschgruppe.Art.Name", der Name darf selbst Punkte enthalten; danach feste Pins „SIGPIN 7 GND"
      for (let g = num(t[k + 1]); g > 0 && !stop(i) && lines[i].trim(); g--) { const x = split(lines[i++]); for (const w of words(num(x[2]))) { const m = /^([^.]+)\.[^.]*\.[^.]*\.(.+)$/.exec(w); if (m) p.func.set(m[1], m[2]) } }
      for (let g = num(t[k + 2]); g > 0 && !stop(i) && lines[i].trim(); g--) { const x = split(lines[i++]); if (x[0] === 'SIGPIN' && x[1] && x[2]) p.func.set(x[1], x[2]) }
      p.pins = words(num(t[k + 3]))
      f.types.set(p.name, p)
    },
    PART: t => {
      if (t.length < 2) { bad(); i++; return }
      i++; reuse()
      const [type, decal = ''] = t[1].split('@'), labels: RawLabel[] = []
      for (let x = label(mm); x; x = label(mm)) labels.push(x)
      const one = (ref: string): Part => ({ ref, type, decal, at: { x: num(t[2]) * mm, y: num(t[3]) * mm }, ori: num(t[4]), mirror: t[6] === 'M', glued: t[5] === 'G', alt: num(t[7]), labels })
      const row = /^(.*)\{(\d+)-(\d+)\}$/.exec(t[0])
      if (row) for (let n = +row[2]; n <= +row[3] && n - +row[2] < 5000; n++) f.parts.push(one(row[1] + n)); else f.parts.push(one(t[0]))
    },
    ROUTE: t => {
      i++
      if (t.length >= 4 && t.slice(0, 4).every(isNum)) {
        if (!route) { bad(i - 1); return }
        width = num(t[3], width)
        const x = t[5] ?? '', turn = x === 'CW' || x === 'CCW' ? x : undefined
        route.pts.push({ at: { x: num(t[0]) * mm, y: num(t[1]) * mm }, layer: num(t[2]), w: width * mm, via: turn || /^(THERMAL|TEARDROP|REUSE|R)$/.test(x) && !f.vias.has(x) ? '' : x, ...(turn ? { turn } : {}) })
        return
      }
      const pins = t.filter((x, k) => x.includes('.') && x !== '.REUSE.' && t[k - 1] !== '.REUSE.')
      if (!pins.length || pins.length > 2) { bad(i - 1); return }
      told = true; pinsOf(net).push(...pins); f.routes.push(route = { net, pts: [] })
    },
    POUR: t => {
      if (!/^(POUROUT|HATOUT|VOIDOUT|PADTHERM|VIATHERM)$/.test(t[1] ?? '') || !isNum(t[2]) || !isNum(t[3])) { bad(); i++; return }
      i++; reuse()
      const o = { x: num(t[2]) * mm, y: num(t[3]) * mm }, own = t[1] === 'POUROUT', it: PourItem = { name: t[0], type: t[1], flags: num(t[5]), owner: t[6] ?? '', net: own && t[7] && t[7] !== '-1' ? t[7] : '', grid: own ? num(t[8], -1) * mm : -1, prio: own ? num(t[10]) : 0, pieces: [] }
      for (let k = num(t[4], 1); k > 0; k--) {
        const x = split(lines[i] ?? ''); if (!/^(POLY|CIRCLE|SEG|CUTOUT|CIRCUT)$/.test(x[0])) { bad(); break }
        i++; it.pieces.push({ kind: x[0], w: num(x[3]) * mm, level: num(x[4]), ext: '', pts: corners(num(x[1]) + num(x[2]), mm, o, true) })
      }
      f.pours.push(it)
    },
    TESTPOINT: () => { f.tests++; i++ },
    JUMPER: () => { f.jumpers++; i++; while (label(mm)) { /* Beschriftung der Brücke */ } },
    CLUSTER: () => { i++ }, REUSE: () => { i++ }, STANDARD: () => { i++ }, END: () => { i++ }
  }
  /** Netzliste: *CONNECTION* nennt Pin-Paare, *NET* beliebig viele Pins je Netz */
  const list = (t: string[]) => { i++; pinsOf(net).push(...t.filter((x, k) => x.includes('.') && x !== '.REUSE.' && t[k - 1] !== '.REUSE.')) }
  const misc = () => {
    const stack: Node[][] = [f.misc]
    for (; i < lines.length; i++) {
      const l = lines[i].trim(); if (!l) continue
      if (stack.length === 1 && /^\*[A-Z]+\*/.test(l)) { if (l.startsWith('*REMARK*')) continue; return }
      const top = stack[stack.length - 1]
      if (l === '{') { const last = top[top.length - 1]; if (last) stack.push(last.kids); else { stack.push([]); bad() } } else if (l === '}') { if (stack.length > 1) stack.pop() } else top.push({ key: l, kids: [] })
    }
  }

  while (i < lines.length) {
    const l = lines[i]
    if (!l.trim() || isBrace(l.trim())) { i++; continue }
    const c = /^\*([A-Z]+)\*?/.exec(l)
    if (c) {
      const w = c[1]
      if (w === 'REMARK') i++
      else if (/^SIG(NAL)?$/.test(w)) { close(); net = split(l)[1] ?? ''; told = false; pinsOf(net); route = undefined; i++ }
      else if (w === 'GET') { f.fromLibrary++; i++ }
      else { close(); if (w === 'END') f.end = true; sec = /^PARTT/.test(w) ? 'PARTTYPE' : /^CONN/.test(w) ? 'CONN' : /^NET/.test(w) ? 'NET' : w; route = undefined; net = ''; i++; if (sec === 'MISC') misc(); else if (!read[sec] && sec !== 'CONN' && sec !== 'NET') f.unknown.push(w) }
      continue
    }
    if (sec === 'CONN' || sec === 'NET') { list(split(l)); continue }
    const r = read[sec]; if (!r) { if (sec) bad(); i++; continue }
    r(split(l), l)
  }
  return f
}
