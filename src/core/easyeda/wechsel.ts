// Hin und Her zwischen EasyEDA Pro und BoardLab: Maße umrechnen, Änderungen von BoardLab für EasyEDA aufbereiten und die Befunde
// zweier Runden vergleichen. Ohne Dateizugriff und ohne Verbindung (die macht mcp/easyeda).
// EasyEDA: mil, y nach oben. BoardLab: mm, y nach unten. Winkel zählen in beiden gegen den Uhrzeigersinn.
import { arcPoints, distToSegment, rotate } from '../geom'
import type { Board, Footprint, Vec2 } from '../model'

/** Kürzere Leiterbahnstücke (mil) verwirft EasyEDA beim Anlegen; sie liegen ohnehin im Kupfer der Nachbarn */
const CRUMB = 0.1
const MIL = 0.0254, r3 = (v: number) => Math.round(v * 1000) / 1000 || 0
export const toEasy = (p: Vec2): Vec2 => ({ x: r3(p.x / MIL), y: r3(-p.y / MIL) })
export const fromEasy = (x: number, y: number): Vec2 => ({ x: r3(x * MIL), y: r3(-y * MIL) })
export const mil = (mm: number) => r3(mm / MIL)
/** Breiten und Durchmesser aufgerundet: 0,5 mm sind 19,685 mil und damit einen Hauch zu schmal für die eigene Regel */
const milUp = (mm: number) => Math.ceil(mm / MIL * 1000 - 1e-6) / 1000
const norm = (a: number) => ((a % 360) + 360) % 360

/** Bauteil, wie EasyEDA es meldet (mil) */
export interface EasyPart { ref: string; x: number; y: number; rot: number; layer: number; box?: number[] | null }
export interface PushParts { parts: { ref: string; x: number; y: number; rot: number; layer: number }[]; unknown: string[] }
/** Versatz zwischen dem Ankerpunkt in EasyEDA und dem Ursprung in BoardLab, im System des Bauteils (Oberseite) */
function shiftOf(f: Footprint, e: EasyPart): Vec2 {
  const at = fromEasy(e.x, e.y), d = rotate({ x: f.at.x - at.x, y: f.at.y - at.y }, -f.rot)
  return f.side === 'bottom' ? { x: d.x, y: -d.y } : d
}
/** Was sich gegenüber dem Stand aus EasyEDA (base) an der Lage der Bauteile geändert hat */
export function movedParts(base: Board, now: Board, easy: EasyPart[]): PushParts {
  const was = new Map(base.footprints.filter(f => f.ref).map(f => [f.ref, f])), at = new Map(easy.map(e => [e.ref, e])), out: PushParts = { parts: [], unknown: [] }
  for (const f of now.footprints) {
    if (!f.ref) continue
    const old = was.get(f.ref), e = at.get(f.ref)
    if (!old || !e) { out.unknown.push(f.ref); continue }
    const turn = Math.abs((norm(f.rot - old.rot) + 180) % 360 - 180)
    if (Math.hypot(f.at.x - old.at.x, f.at.y - old.at.y) < 1e-3 && turn < 1e-3 && f.side === old.side) continue
    const s = shiftOf(old, e), d = rotate(f.side === 'bottom' ? { x: s.x, y: -s.y } : s, f.rot), p = toEasy({ x: f.at.x - d.x, y: f.at.y - d.y })
    out.parts.push({ ref: f.ref, ...p, rot: norm(f.rot), layer: f.side === 'bottom' ? 2 : 1 })
  }
  return out
}

export type EasyLine = [net: string, layer: number, x1: number, y1: number, x2: number, y2: number, width: number]
export type EasyVia = [net: string, x: number, y: number, d: number, drill: number]
/** Leiterbahnen und Vias; inner = Kennungen der Innenlagen in EasyEDA von oben nach unten. Bögen werden zu kurzen Geraden. */
export function copperFor(b: Board, inner: number[]): { lines: EasyLine[]; vias: EasyVia[]; arcs: number; skipped: string[] } {
  const id = (l: string) => l === 'F.Cu' ? 1 : l === 'B.Cu' ? 2 : inner[Number(/^In(\d+)\.Cu$/.exec(l)?.[1] ?? 0) - 1]
  const lines: EasyLine[] = [], vias: EasyVia[] = [], skipped: string[] = []; let arcs = 0
  const net = (n: number) => n ? b.nets[n] ?? '' : ''
  for (const t of b.tracks) {
    const l = id(t.layer); if (!l) { skipped.push(`Leiterbahn auf ${t.layer}: Diese Lage gibt es in EasyEDA nicht`); continue }
    const p = (t.m ? (arcs++, arcPoints(t.a, t.m, t.b, 0.2)) : [t.a, t.b]).map(toEasy)
    for (let i = 1; i < p.length; i++) if (Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y) > CRUMB) lines.push([net(t.net), l, p[i - 1].x, p[i - 1].y, p[i].x, p[i].y, milUp(t.w)])
  }
  for (const v of b.vias) {
    if (v.span && !(v.span.includes('F.Cu') && v.span.includes('B.Cu'))) { skipped.push(`Sackloch oder verdecktes Via von ${net(v.net) || 'ohne Netz'}`); continue }
    const p = toEasy(v.at); vias.push([net(v.net), p.x, p.y, milUp(v.d), milUp(v.drill)])
  }
  return { lines, vias, arcs, skipped: [...new Set(skipped)] }
}
/** Vieleck in der Schreibweise von EasyEDA: x, y, 'L', x, y, … (geschlossen) */
export const polyFor = (l: Vec2[]): (number | 'L')[] => { const p = l.map(toEasy); return [p[0].x, p[0].y, 'L', ...[...p.slice(1), p[0]].flatMap(q => [q.x, q.y])] }

const STEP = 0.1
/** EasyEDA legt eng benachbarte Stücke desselben Netzes übereinander (gemessen bis 0,05 mm); die Regelprüfung danach rechnet mit der neuen Lage */
const SHIFT = 0.06
/** Länge der Leiterbahnen von a je Netz und Lage, über denen in b keine mindestens gleich breite Bahn desselben Netzes liegt */
function bare(a: Board, b: Board): Map<string, number> {
  const key = (x: Board, t: Board['tracks'][number]) => `${x.nets[t.net] ?? ''} auf ${t.layer}`, cut = (t: Board['tracks'][number]) => t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
  const have = new Map<string, { a: Vec2; b: Vec2; w: number }[]>(), out = new Map<string, number>()
  for (const t of b.tracks) { const p = cut(t), k = key(b, t), l = have.get(k) ?? []; for (let i = 1; i < p.length; i++) l.push({ a: p[i - 1], b: p[i], w: t.w }); have.set(k, l) }
  for (const t of a.tracks) {
    const p = cut(t), k = key(a, t), l = (have.get(k) ?? []).filter(s => s.w >= t.w - 0.01)
    for (let i = 1; i < p.length; i++) {
      const u = p[i - 1], v = p[i], len = Math.hypot(v.x - u.x, v.y - u.y), n = Math.max(1, Math.ceil(len / STEP)); if (len < CRUMB * MIL) continue
      for (let j = 0; j < n; j++) { const f = (j + 0.5) / n, q = { x: u.x + (v.x - u.x) * f, y: u.y + (v.y - u.y) * f }; if (!l.some(s => distToSegment(q, s.a, s.b) < SHIFT)) out.set(k, (out.get(k) ?? 0) + len / n) }
    }
  }
  return out
}
/** Stimmen Lage und Kupfer zweier Stände überein? Liefert die Abweichungen in Worten. */
export function sameLayout(a: Board, b: Board, parts = true, copper = true): string[] {
  const out: string[] = []
  if (parts) {
    const was = new Map(a.footprints.map(f => [f.ref, f]))
    for (const f of b.footprints) { const o = f.ref ? was.get(f.ref) : undefined; if (!o) continue; const d = Math.hypot(f.at.x - o.at.x, f.at.y - o.at.y); if (d > 0.01 || f.side !== o.side || Math.abs((norm(f.rot - o.rot) + 180) % 360 - 180) > 0.05) out.push(`${f.ref} liegt anders (${r3(d)} mm${f.side !== o.side ? ', andere Seite' : ''})`) }
  }
  if (copper) {
    // EasyEDA teilt Bahnen an Kreuzungen und verschmilzt überlappende: Gezählt wird, ob dasselbe Kupfer daliegt, nicht wie viele Stücke
    const lost = bare(a, b), extra = bare(b, a)
    for (const [k, l] of lost) if (l > 0.05) out.push(`Leiterbahn ${k}: ${r3(l)} mm fehlen in EasyEDA`)
    for (const [k, l] of extra) if (l > 0.05) out.push(`Leiterbahn ${k}: ${r3(l)} mm nur in EasyEDA`)
    if (a.vias.length !== b.vias.length) out.push(`${a.vias.length} Vias hier, ${b.vias.length} in EasyEDA`)
    else { const off = a.vias.filter(v => !b.vias.some(w => Math.hypot(v.at.x - w.at.x, v.at.y - w.at.y) < 0.01 && (a.nets[v.net] ?? '') === (b.nets[w.net] ?? '') && Math.abs(v.d - w.d) < 0.01 && Math.abs(v.drill - w.drill) < 0.01)).length; if (off) out.push(`${off} Vias liegen in EasyEDA anders`) }
  }
  return out
}

/** Angaben, die nur BoardLab kennt: Sie bleiben, wenn der neue Stand aus EasyEDA kommt */
const OWN = ['settled', 'stackup', 'pairTargets', 'netVolts', 'cplRot', 'cplZero', 'titleBlock', 'case', 'bringup', 'checks', 'bench', 'inputs', 'waivers', 'datasheets', 'fabCompare', 'thermalMeasure', 'release', 'mates', 'design'] as const
export function keepOwn(from: Board, to: Board): Board {
  return { ...to, ...Object.fromEntries(OWN.filter(k => from[k] !== undefined && to[k] === undefined).map(k => [k, from[k]])) }
}

// ---------- Befunde zweier Runden ----------
export interface Point { /** woher: Regelprüfung, Schaltung, Schaltplan, EasyEDA … */ from: string; level: 'error' | 'warn'; text: string; at?: Vec2 }
export interface Round { n: number; points: { key: string; level: Point['level']; text: string }[] }
/** Gleicher Befund trotz anderer Messwerte: Zahlen mit Einheit und Zähler fallen weg, Bezeichner wie R1 oder 3V3 bleiben */
export const pointKey = (p: Point) => `${p.from}|${p.text.replace(/[≥≤<>]?\s*-?\d+(?:[.,]\d+)?\s*(?:mm²|mm|µm|mil|°|%|K|Ω|mΩ|kΩ|V|A|mA|W|µF|nF|pF)(?![\wäöü])/g, '#').replace(/(^|[\s(+])\d+(?:[.,]\d+)?(?=$|[\s):;,.])/g, '$1#').replace(/\s+/g, ' ').trim()}`
export function compareRounds(before: Round | null, now: Point[]): { round: Round; fixed: string[]; fresh: Point[]; stayed: Point[] } {
  const seen = new Map<string, Point>(), often = new Map<string, number>(); for (const p of now) { const k = pointKey(p), o = seen.get(k); often.set(k, (often.get(k) ?? 0) + 1); if (!o || o.level === 'warn' && p.level === 'error') seen.set(k, p) }
  // Gleiches an mehreren Stellen steht einmal da – mit der Zahl, sonst sähen zwanzig Verstöße aus wie einer
  for (const [k, p] of seen) if (often.get(k)! > 1) seen.set(k, { ...p, text: `${p.text} (${often.get(k)}-mal)` })
  const old = new Map((before?.points ?? []).map(p => [p.key, p]))
  return {
    round: { n: (before?.n ?? 0) + 1, points: [...seen].map(([key, p]) => ({ key, level: p.level, text: p.text })) },
    fixed: [...old.values()].filter(p => !seen.has(p.key)).map(p => p.text),
    fresh: [...seen].filter(([k]) => !old.has(k)).map(([, p]) => p), stayed: [...seen].filter(([k]) => old.has(k)).map(([, p]) => p)
  }
}

// ---------- Prüfungen von EasyEDA auf Deutsch ----------
export interface EasyErc { rule: string; type: string; net: string; items: string[] }
export interface EasyDrc { type: string; rule: string; a: string; b: string; is: string; min: string; layer: string; x?: number; y?: number }
const PART: Record<string, string> = { 'SMD Pad': 'Pad', 'TH Pad': 'Durchsteckpad', 'Through-hole Pad': 'Durchsteckpad', Track: 'Leiterbahn', Via: 'Via', Hole: 'Bohrung', 'Copper Region': 'Kupferfläche', 'Copper Pour': 'Kupferfläche', 'Slot Region': 'Langloch', 'Board Outline': 'Platinenkante', Pad: 'Pad' }
const words = (t: string) => { let s = t; for (const k of Object.keys(PART).sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(`\\b${k}\\b`, 'gi'), PART[k]); return s.replace(/\bto\b/gi, '↔') }
/** Kennung von EasyEDA (e292) sagt niemandem etwas, das Netz schon */
const who = (t: string) => words(t).replace(/:\s*e\d[\w]*/g, '').trim()
export function ercPoints(all: EasyErc[]): Point[] {
  // Offene Pins meldet EasyEDA in Päckchen: zusammenfassen, sonst sieht jede Runde anders aus
  const loose = all.filter(d => d.rule === 'CHECKFLOATPIN'), outside = all.filter(d => d.rule === 'OBJECTOUTSIDESHEET'), join = (l: EasyErc[]): EasyErc[] => l.length ? [{ ...l[0], items: [...new Set(l.flatMap(d => d.items))] }] : []
  return [...all.filter(d => !loose.includes(d) && !outside.includes(d)), ...join(loose), ...join(outside)].flatMap((d): Point[] => {
    const from = 'EasyEDA Schaltplan', items = d.items.slice(0, 12).join(', ') + (d.items.length > 12 ? ` und ${d.items.length - 12} weitere` : ''), nets = [...new Set(d.net.split(/[、,]/).map(s => s.trim()).filter(Boolean))]
    // Für EasyEDA nur eine Warnung: Zwei Namen an einer Leitung heißt, beide Netze sind verbunden
    if (d.rule === 'ONENETNAME') return [{ from, level: 'error', text: `Eine Leitung trägt mehrere Netznamen: ${nets.join(' und ')} sind dadurch verbunden` }]
    if (d.rule === 'CHECKFLOATPIN') return [{ from, level: 'warn', text: `Pins ohne Anschluss: ${items}` }]
    if (d.rule === 'OBJECTOUTSIDESHEET') return [{ from, level: 'warn', text: `Außerhalb des Blatts: ${items}` }]
    return [{ from, level: /err|fatal/i.test(d.type) ? 'error' : 'warn', text: [d.rule, nets.join(', '), items].filter(Boolean).join(' – ') }]
  })
}
/** Fundstellen der Platinenprüfung; die Koordinaten dort zählen in 10 mil */
export function drcPoints(l: EasyDrc[]): Point[] {
  return l.map(d => ({
    from: 'EasyEDA Platine', level: 'error' as const, ...(d.x !== undefined && d.y !== undefined ? { at: fromEasy(d.x * 10, d.y * 10) } : {}),
    text: `${/connect/i.test(d.rule) ? 'Verbindung offen: ' : ''}${d.a || d.b ? [who(d.a), who(d.b)].filter(Boolean).join(' ↔ ') : words(d.type)}${d.is ? `: ${d.is.replace('.', ',')}` : ''}${d.min ? `, verlangt ${d.min.replace('.', ',')}` : ''}`
  }))
}
