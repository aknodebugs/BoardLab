// Schaltsymbole erzeugen statt zeichnen: aus einer Pin-Tabelle wird ein Kastensymbol (eigene Bauteile),
// aus den Daten von EasyEDA das Originalsymbol eines LCSC-Teils.
import type { Vec2 } from '../model'
import type { LibSymbol, SymPin, SymShape } from './kicadLib'

export type PinSide = 'L' | 'R' | 'T' | 'B'
export interface SymSpecPin { num: string; name: string; type: string; side: PinSide }
/** Beschreibung eines eigenen Symbols – wird so gespeichert und lässt sich wieder bearbeiten. */
export interface SymSpec { name: string; prefix: string; footprint: string; descr: string; datasheet: string; pins: SymSpecPin[] }

const G = 2.54, H = 1.27
const up = (v: number, g: number) => Math.ceil(v / g - 1e-9) * g
const r2 = (v: number) => Math.round(v * 100) / 100

/** Verteilt Pins wie bei einem IC-Gehäuse: erste Hälfte links von oben nach unten, zweite rechts von unten nach oben. */
export function dipSides<T extends { num: string }>(pins: T[]): (T & { side: PinSide })[] {
  const n = pins.length, half = Math.ceil(n / 2)
  return [...pins.slice(0, half).map(p => ({ ...p, side: 'L' as const })), ...pins.slice(half).reverse().map(p => ({ ...p, side: 'R' as const }))]
}
/** Liest eine Pin-Liste aus Text: je Zeile „Nummer Name [Typ]“, getrennt durch Leerzeichen, Tab, Komma oder Semikolon. */
export function parsePinList(text: string): { num: string; name: string; type: string }[] {
  const types: Record<string, string> = { in: 'input', input: 'input', eingang: 'input', out: 'output', output: 'output', ausgang: 'output', io: 'bidirectional', bidi: 'bidirectional', pwr: 'power_in', power: 'power_in', versorgung: 'power_in', passive: 'passive', passiv: 'passive', nc: 'no_connect' }
  const out: { num: string; name: string; type: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const f = line.trim().split(/[\s,;]+/).filter(Boolean)
    if (!f.length) continue
    const t = f.length > 2 ? types[f[f.length - 1].toLowerCase()] : undefined
    const name = (t ? f.slice(1, -1) : f.slice(1)).join('_')
    out.push({ num: f[0], name: name || f[0], type: t ?? guessPinType(name) })
  }
  return signalOut(out)
}
/** Pin-Art aus dem Namen: Reglerausgänge speisen (VOUT, VO), Masse und Versorgung in allen üblichen Schreibweisen (VDDA, IOVDD, GNDA, EPAD).
 *  Für alles andere ist „passiv" ehrlich – die Prüfung sagt dann nichts Falsches. */
export function guessPinType(name: string): string {
  const n = name.trim().replace(/~\{([^}]*)\}/g, '$1').replace(/[ _]+/g, '')
  if (/^(NC\d*|N\.C\.|N\/C|DNC)$/i.test(n)) return 'no_connect'
  if (/^(V_?OUT\d?|VO\d?|VREGOUT)[+-]?$/i.test(n)) return 'power_out'
  if (/^(V(CC|DD|IN|BAT|BUS|SS|EE|REF)?\d*|GND\d*|[AD]?GND|[AD]?V[CD][CD]|\+?\d+V\d*|VS[+-]?|PGND|EP)$/i.test(n)) return 'power_in'
  return /^(EPAD|E?PAD|GNDPAD|[A-Z]*GND[A-Z]?\d*|[ADP]?VSS[A-Z]{0,2}\d*|([ADP]|IO|USB|CORE)?V(CC|DD)((?!EN|OK|FB|PG)[A-Z]{1,2}|CORE|ANA)?\d*([VP]\d+)?|[AP]?VIN\d?|VBAT[T+]?|V\+|VSYS|VMOT|VM)$/i.test(n) ? 'power_in' : 'passive'
}

/** VOUT speist nur bei einem Regler (mit Eingangspin VIN); bei Sensor oder Verstärker ist es ein Signalausgang */
const signalOut = <T extends { name: string; type: string }>(pins: T[]): T[] =>
  pins.some(p => /^P?(V?IN|VI|VBAT)\d?[+-]?$/i.test(p.name.replace(/[ _]/g, ''))) ? pins : pins.map(p => p.type === 'power_out' ? { ...p, type: 'output' } : p)

/** Kastensymbol aus der Beschreibung: Pins im 2,54-mm-Raster, Namen im Kasten, Nummern am Pin. */
export function boxSymbol(spec: SymSpec): LibSymbol {
  const by = (s: PinSide) => spec.pins.filter(p => p.side === s)
  const L = by('L'), R = by('R'), T = by('T'), B = by('B')
  const len = (p: SymSpecPin[]) => p.reduce((m, x) => Math.max(m, x.name.length), 0)
  const rows = Math.max(L.length, R.length, 1)
  const vert = (len(T) + len(B)) * 0.9 // Platz für die stehenden Namen oben und unten
  const w = Math.max(4 * G, up((len(L) + len(R)) * 0.9 + 3, G), up((Math.max(T.length, B.length) + 1) * G, G))
  const h = Math.max(2 * G, up((rows + 1) * G + vert, G))
  const x0 = -up(w / 2, H), x1 = x0 + w, y1 = up(h / 2, H), y0 = y1 - h
  const pins: SymPin[] = []
  const pin = (p: SymSpecPin, at: Vec2, rot: number) => pins.push({ num: p.num, name: p.name, type: p.type || 'passive', at: { x: r2(at.x), y: r2(at.y) }, rot, len: G, unit: 0, hidden: false })
  const top = y1 - (T.length ? len(T) * 0.9 : 0)
  L.forEach((p, i) => pin(p, { x: x0 - G, y: up(top, H) - G * (i + 1) }, 0))
  R.forEach((p, i) => pin(p, { x: x1 + G, y: up(top, H) - G * (i + 1) }, 180))
  const cx = (x0 + x1) / 2
  const col = (n: number, i: number) => Math.round((cx - (n - 1) * G / 2 + i * G) / H) * H
  T.forEach((p, i) => pin(p, { x: col(T.length, i), y: y1 + G }, 270))
  B.forEach((p, i) => pin(p, { x: col(B.length, i), y: y0 - G }, 90))
  const shapes: SymShape[] = [{ unit: 0, t: 'rect', a: { x: r2(x0), y: r2(y1) }, b: { x: r2(x1), y: r2(y0) }, fill: 'background' }]
  return { name: spec.name, extends: '', props: symProps(spec.prefix, spec.name, spec.footprint, spec.datasheet, spec.descr), pins, shapes, units: 1 }
}
const symProps = (prefix: string, value: string, footprint: string, datasheet: string, descr: string): Record<string, string> =>
  ({ Reference: prefix.replace(/[^A-Za-z#]/g, '') || 'U', Value: value, Footprint: footprint, Datasheet: datasheet, Description: descr })

// ---------- EasyEDA-Symbol (LCSC-Teile) ----------

const U = 0.254 // EasyEDA rechnet in 10 mil
const ELEC = ['passive', 'input', 'output', 'bidirectional', 'power_in']
type Rec = Record<string, unknown>
const Rr = (v: unknown): Rec => v && typeof v === 'object' ? v as Rec : {}
const Ss = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''

/**
 * Schaltsymbol aus der EasyEDA-Antwort zu einem LCSC-Teil. Pins liegen danach im 1,27-mm-Raster.
 * Gibt null zurück, wenn kein Symbol mit Pins enthalten ist.
 */
export function easyedaSymbol(result: unknown, code = ''): LibSymbol | null {
  const res = Rr(result), data = Rr(res.dataStr), head = Rr(data.head), para = Rr(head.c_para)
  const shapes = (Array.isArray(data.shape) ? data.shape : []).filter((s): s is string => typeof s === 'string')
  const ox = Number(head.x) || 0, oy = Number(head.y) || 0
  const P = (x: unknown, y: unknown): Vec2 => ({ x: r2((Number(x) - ox) * U), y: r2(-(Number(y) - oy) * U) })
  const snap = (p: Vec2): Vec2 => ({ x: r2(Math.round(p.x / H) * H), y: r2(Math.round(p.y / H) * H) })
  const nums = (s: string) => s.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite)
  const pts = (s: string): Vec2[] => { const n = nums(s), o: Vec2[] = []; for (let i = 0; i + 1 < n.length; i += 2) o.push(P(n[i], n[i + 1])); return o }
  const pins: SymPin[] = [], out: SymShape[] = []
  for (const s of shapes) {
    const f = s.split('~')
    if (f[0] === 'P') {
      const seg = s.split('^^'), path = (seg[2] ?? '').split('~')[0]
      const m = /([hv])\s*(-?[\d.]+)/i.exec(path)
      const name = (seg[3] ?? '').split('~')[4] ?? '', num = (seg[4] ?? '').split('~')[4] ?? ''
      if (!num || !m) continue
      const d = Number(m[2]), horiz = m[1].toLowerCase() === 'h'
      // Richtung vom Pin-Ende zum Körper; EasyEDA zählt y nach unten, das Symbol nach oben
      const rot = horiz ? (d >= 0 ? 0 : 180) : (d >= 0 ? 270 : 90)
      pins.push({ num, name: name || num, type: ELEC[Number(f[2])] ?? 'passive', at: snap(P(f[4], f[5])), rot, len: r2(Math.abs(d) * U) || G, unit: 0, hidden: f[1] !== 'show' })
    } else if (f[0] === 'R') {
      const a = P(f[1], f[2]), w = Number(f[5]) * U, h = Number(f[6]) * U
      if (w > 0 && h > 0) out.push({ unit: 0, t: 'rect', a, b: { x: r2(a.x + w), y: r2(a.y - h) }, fill: 'background' })
    } else if (f[0] === 'E') {
      const rx = Number(f[3]) * U, ry = Number(f[4]) * U
      if (rx > 0) out.push({ unit: 0, t: 'circle', c: P(f[1], f[2]), r: r2((rx + (ry || rx)) / 2), fill: f[8] && f[8] !== 'none' ? 'outline' : 'none' })
    } else if (f[0] === 'PL' || f[0] === 'PG') {
      const q = pts(f[1] ?? ''); if (q.length > 1) { if (f[0] === 'PG') q.push(q[0]); out.push({ unit: 0, t: 'poly', pts: q, fill: 'none' }) }
    } else if (f[0] === 'PT') {
      // Pfad aus Geraden (M/L/Z); Kurven werden ausgelassen
      const d = f[1] ?? ''
      if (/^[MLZ\s\d.,-]+$/i.test(d)) for (const part of d.split(/(?=M)/i)) { const q = pts(part.replace(/[MLZ]/gi, ' ')); if (q.length > 1) { if (/Z/i.test(part)) q.push(q[0]); out.push({ unit: 0, t: 'poly', pts: q, fill: f[5] && f[5] !== 'none' && /Z/i.test(part) ? 'outline' : 'none' }) } }
    } else if (f[0] === 'L') {
      const q = [P(f[1], f[2]), P(f[3], f[4])]; out.push({ unit: 0, t: 'poly', pts: q, fill: 'none' })
    }
  }
  if (!pins.length) return null
  // EasyEDA führt bei den meisten Teilen jeden Pin als „undefiniert": Ohne Angabe zählt der Name, sonst bliebe die Pin-Prüfung blind. Steckerpins
  // bleiben passiv: VBUS an einer Buchse ist kein Verbraucher.
  const plug = /^(J|P|CN|USB|CON|X|H)/i.test(Ss(para.pre))
  // „NC" ebenso: An einem Quarz gehört so ein Pad an Masse
  if (!plug && pins.every(p => p.type === 'passive')) {
    const types = signalOut(pins.map(p => ({ name: p.name, type: guessPinType(p.name) })))
    pins.forEach((p, i) => { if (types[i].type !== 'no_connect') p.type = types[i].type })
  }
  const name = Ss(para.name) || Ss(res.title) || code
  const pkg = Ss(para.package)
  const sym: LibSymbol = {
    name, extends: '', pins, shapes: out, units: 1,
    props: { ...symProps(Ss(para.pre).replace(/\?+$/, ''), name, code ? 'LCSC:' + code : '', '', [Ss(para.Manufacturer), pkg].filter(Boolean).join(' · ')), ...(code ? { LCSC: code } : {}), ...(Ss(para['Manufacturer Part']) ? { MPN: Ss(para['Manufacturer Part']) } : {}) }
  }
  // ohne Körperzeichnung (nur Pins): Kasten um die Pin-Enden ergänzen
  if (!out.length) {
    const ends = pins.map(p => ({ x: p.at.x + Math.round(Math.cos(p.rot * Math.PI / 180)) * p.len, y: p.at.y + Math.round(Math.sin(p.rot * Math.PI / 180)) * p.len }))
    const xs = ends.map(e => e.x), ys = ends.map(e => e.y)
    sym.shapes.push({ unit: 0, t: 'rect', a: { x: Math.min(...xs), y: Math.max(...ys) + H }, b: { x: Math.max(...xs), y: Math.min(...ys) - H }, fill: 'background' })
  }
  return sym
}
