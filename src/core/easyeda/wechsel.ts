// Hin und Her zwischen EasyEDA Pro und BoardLab: Maße umrechnen, Änderungen von BoardLab für EasyEDA aufbereiten und die Befunde
// zweier Runden vergleichen. Ohne Dateizugriff und ohne Verbindung (die macht mcp/easyeda).
// EasyEDA: mil, y nach oben. BoardLab: mm, y nach unten. Winkel zählen in beiden gegen den Uhrzeigersinn.
import { carryJudged } from '../review/reviewTrail'
import { rulesOf, type DesignRules } from '../rules'
import { pairsOf } from '../quality/common'
import { bareOutline } from '../contour'
import { arcPoints, distToSegment, rotate } from '../geom'
import type { Board, Footprint, Pour, Vec2 } from '../model'

/** Kürzere Leiterbahnstücke (mil) verwirft EasyEDA beim Anlegen; sie liegen ohnehin im Kupfer der Nachbarn */
const CRUMB = 0.1
const MIL = 0.0254, r3 = (v: number) => Math.round(v * 1000) / 1000 || 0
/** Beim Lesen aufgefallen: Die Datei hört mittendrin auf oder ist beschädigt. Ein solcher Stand zählt nicht als neue Runde */
export const cutOff = (b: Pick<Board, 'warnings'>): boolean => (b.warnings ?? []).some(w => /abgeschnitten|beschädigt/.test(w))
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
/** Bögen, wie sie in EasyEDA liegen: Netz, Lage und Enden. Zum Löschen; angelegt werden von hier nur Geraden */
export type EasyArc = [net: string, layer: number, x1: number, y1: number, x2: number, y2: number]
export const arcsFor = (b: Board, inner: number[]): EasyArc[] => b.tracks.flatMap(t => { if (!t.m) return []; const [l] = copperFor({ ...b, tracks: [{ ...t, m: undefined }], vias: [] }, inner).lines; return l ? [l.slice(0, 6) as unknown as EasyArc] : [] })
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
    else { const off = a.vias.filter(v => !b.vias.some(w => Math.hypot(v.at.x - w.at.x, v.at.y - w.at.y) < 0.01 && (a.nets[v.net] ?? '') === (b.nets[w.net] ?? '') && (v.span?.join() ?? '') === (w.span?.join() ?? '') && Math.abs(v.d - w.d) < 0.01 && Math.abs(v.drill - w.drill) < 0.01)).length; if (off) out.push(`${off} Vias liegen in EasyEDA anders`) }
  }
  return out
}

const near = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y) < 0.01
/** Angaben am Bauteil neben Wert und Bauform: Bestellnummer, Felder, nicht bestücken */
const fieldsOf = (f: Footprint) => JSON.stringify([!!f.dnp, !!f.excludeFromBom, !!f.excludeFromPos, Object.entries(f.props).sort(([a], [b]) => a < b ? -1 : 1)])
/** Einstellungen einer Fläche. solidDrill setzt BoardLab beim Anordnen selbst, EasyEDA kennt es nicht: Das ist keine Änderung des Nutzers (looseTerminals) */
const settingsOf = (p: Pour) => JSON.stringify([p.clearance, p.edgeClearance, p.minWidth, p.connect, p.connectSmd ?? p.connect, p.thermalGap, p.spokeWidth, p.removeIslands, p.islandMin, p.priority, !!p.firm, p.netClearance ?? {}])
const sameLine = (a: Vec2[], b: Vec2[]) => a.length === b.length && a.every((p, i) => near(p, b[i]))
/** Einträge ohne Gegenstück auf der anderen Seite, dazu die gefundenen Paare */
function lone<T>(a: T[] = [], b: T[] = [], eq: (x: T, y: T) => boolean): [here: T[], there: T[], pairs: [T, T][]] {
  if (a === b) return [[], [], []]
  const rest = [...b], pairs: [T, T][] = [], here = a.filter(x => { const i = rest.findIndex(y => eq(x, y)); if (i >= 0) pairs.push([x, rest.splice(i, 1)[0]]); return i < 0 }); return [here, rest, pairs]
}
/**
 * Alles, was sameLayout nicht vergleicht und was beim Holen des Stands aus EasyEDA verloren ginge: Bauteile, Umriss, Flächen, Sperrbereiche,
 * Texte, Zeichnungen, Angaben und Netze an den Bauteilen. a = hier, b = EasyEDA. skip: Flächen, die gleich übertragen werden.
 * Die Füllungen (zones) fehlen mit Absicht: Sie folgen aus Flächen und Kupfer und ändern sich bei jedem Neufüllen.
 */
export function otherChanges(a: Board, b: Board, skip: (p: Pour) => boolean = () => false): string[] {
  const out: string[] = [], list = (l: string[]) => l.slice(0, 6).join(', ') + (l.length > 6 ? ` und ${l.length - 6} weitere` : ''), say = (what: string, here: number, there: number) => { if (here) out.push(`${what}: ${here} ${here === 1 ? 'fehlt' : 'fehlen'} in EasyEDA`); if (there) out.push(`${what}: ${there} nur in EasyEDA`) }
  if (a.footprints !== b.footprints) {
    const was = new Map(b.footprints.map(f => [f.ref, f])), now = new Set(a.footprints.map(f => f.ref)), fresh = a.footprints.filter(f => f.ref && !was.has(f.ref)).map(f => f.ref), gone = b.footprints.filter(f => f.ref && !now.has(f.ref)).map(f => f.ref)
    if (fresh.length) out.push(`Bauteil ${list(fresh)} fehlt in EasyEDA`)
    if (gone.length) out.push(`Bauteil ${list(gone)} nur in EasyEDA`)
    const [x, y] = lone(a.footprints.filter(f => !f.ref), b.footprints.filter(f => !f.ref), (p, q) => p === q || p.lib === q.lib && near(p.at, q.at)); say('Bauform ohne Bezeichner (Loch, Marke)', x.length, y.length)
    const nets: string[] = [], values: string[] = [], fields: string[] = []
    for (const f of a.footprints) { const o = f.ref ? was.get(f.ref) : undefined; if (!o || o === f) continue
      if (o.value !== f.value || o.lib !== f.lib) values.push(f.ref)
      if (fieldsOf(o) !== fieldsOf(f)) fields.push(f.ref)
      f.pads.forEach((p, i) => { const q = o.pads[i]; if (q && q.num === p.num && (a.nets[p.net] ?? '') !== (b.nets[q.net] ?? '')) nets.push(`${f.ref}.${p.num}`) }) }
    if (values.length) out.push(`Wert oder Bauform anders: ${list(values)}`)
    if (fields.length) out.push(`Angaben am Bauteil anders (Bestellnummer, Felder, nicht bestücken): ${list(fields)}`)
    if (nets.length) out.push(`Netz am Pad anders: ${list(nets)}`)
  }
  // Löcher und Schlitze eines Bauteils wandern wie seine Sperrbereiche mit ihm
  if (a.outline !== b.outline) { const [x, y] = lone(bareOutline(a).slice(1), bareOutline(b).slice(1), sameLine); if (!sameLine(a.outline[0] ?? [], b.outline[0] ?? [])) out.push('Umriss der Platine anders'); say('Ausschnitt', x.length, y.length) }
  if (a.copperLayers.join() !== b.copperLayers.join()) out.push(`${a.copperLayers.length} Kupferlagen hier, ${b.copperLayers.length} in EasyEDA`)
  const name = (x: Board, p: Pour) => `${p.trunk ? 'Leistungsfläche' : 'Fläche'} ${x.nets[p.net] || 'ohne Netz'} auf ${p.layer}`, [p, q, both] = lone(a.pours, b.pours, (x, y) => x === y || x.layer === y.layer && (a.nets[x.net] ?? '') === (b.nets[y.net] ?? '') && sameLine(x.outline, y.outline))
  for (const x of p) if (!skip(x)) out.push(`${name(a, x)} fehlt in EasyEDA`)
  for (const x of q) out.push(`${name(b, x)} nur in EasyEDA`)
  for (const [x, y] of both) if (x !== y && settingsOf(x) !== settingsOf(y)) out.push(`${name(a, x)}: Einstellungen anders`)
  // Sperrbereiche eines Bauteils wandern mit ihm
  { const [x, y] = lone(a.pourCutouts?.filter(c => !c.part), b.pourCutouts?.filter(c => !c.part), (c, d) => c === d || c.layer === d.layer && sameLine(c.poly, d.poly)); say('Sperrbereich', x.length, y.length) }
  { const [x, y] = lone(a.texts, b.texts, (c, d) => c === d || c.text === d.text && c.layer === d.layer && near(c.at, d.at)); if (x.length) out.push(`Text ${list(x.map(t => `„${t.text}"`))} fehlt in EasyEDA`); if (y.length) out.push(`Text ${list(y.map(t => `„${t.text}"`))} nur in EasyEDA`) }
  { const [x, y] = lone(a.graphics, b.graphics, (c, d) => c === d || c.layer === d.layer && JSON.stringify(c.shape) === JSON.stringify(d.shape)); say('Zeichnung', x.length, y.length) }
  if (a.sketches !== b.sketches && Object.keys(a.sketches ?? {}).length) out.push(`Skizze auf ${list(Object.keys(a.sketches!))} fehlt in EasyEDA`)
  return out
}
/** Flächen, die hier Schraubklemmen voll anbinden, in EasyEDA aber nicht */
export const looseTerminals = (a: Board, b: Board): string[] => lone(a.pours?.filter(p => p.solidDrill), b.pours?.filter(p => p.solidDrill), (x, y) => x.layer === y.layer && (a.nets[x.net] ?? '') === (b.nets[y.net] ?? ''))[0].map(p => `Fläche ${a.nets[p.net]} auf ${p.layer}: In EasyEDA hängen Schraubklemmen an Stegen, bei hohem Strom dort voll anbinden`)
/** Alles, worin sich zwei Stände unterscheiden */
export const allChanges = (a: Board, b: Board): string[] => [...sameLayout(a, b), ...otherChanges(a, b)]
/** Ist das dieselbe Platine in einem anderen Stand (und nicht die zweite im selben Projekt)? Gemessen an den gemeinsamen Bauteilen */
export function sameBoard(a: Board, b: Board): boolean {
  const x = new Set(a.footprints.map(f => f.ref).filter(Boolean)), y = b.footprints.map(f => f.ref).filter(Boolean); if (!x.size || !y.length) return true
  return y.filter(r => x.has(r)).length * 2 > Math.min(x.size, y.length)
}

/** Angaben, die nur BoardLab kennt: Sie bleiben, wenn der neue Stand aus EasyEDA kommt */
const OWN = ['settled', 'stackup', 'pairTargets', 'netVolts', 'plugs', 'loadCases', 'cplRot', 'cplZero', 'titleBlock', 'case', 'bringup', 'checks', 'bench', 'inputs', 'waivers', 'judged', 'former', 'measured', 'datasheets', 'fabCompare', 'thermalMeasure', 'release', 'signoff', 'mates', 'design', 'approvals'] as const
export function keepOwn(from: Board, to: Board): Board {
  return { ...to, ...Object.fromEntries(OWN.filter(k => from[k] !== undefined && to[k] === undefined).map(k => [k, from[k]])) }
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return (a ?? undefined) === (b ?? undefined)
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]))
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>; return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => same(x[k], y[k]))
}
/** Was BoardLab von selbst ergänzt oder nachrechnet (Füllung, Hüllmaß, gefundene 3D-Modelle, Hinweise), ist keine Änderung des Nutzers */
const AUTO = new Set<string>([...OWN, 'rules', 'warnings', 'name', 'edited', 'bbox', 'zones', 'nets', 'models3d', 'freeBodies', 'stepData', 'refinish', 'copperThickness', 'thickness', 'look']), AUTO_PART = new Set(['models', 'found', 'drawn', 'body'])
const LABEL: Record<string, string> = { schematic: 'Schaltplan', footprints: 'Bezeichner, Pads oder Sperre an Bauteilen', graphics: 'Zeichnung oder Bestückungsdruck', texts: 'Texte', sketches: 'Skizzen', params: 'Parameter', logos: 'Logos' }
/** Alles, was beim Nachladen verloren ginge: auch das, was allChanges nicht vergleicht (Schaltplan, Lage der Bezeichner, Padmaße …). shown: Stand, wie er zuletzt geladen wurde */
export function ownChanges(now: Board, shown: Board): string[] {
  if (now === shown) return []
  const out = allChanges(now, shown), a = now as unknown as Record<string, unknown>, b = shown as unknown as Record<string, unknown>
  const part = (f: Footprint) => Object.fromEntries(Object.entries(f).filter(([k]) => !AUTO_PART.has(k)))
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (AUTO.has(k) || a[k] === b[k]) continue
    if (k === 'footprints' ? now.footprints.length === shown.footprints.length && now.footprints.every((f, i) => f === shown.footprints[i] || same(part(f), part(shown.footprints[i]))) : same(a[k], b[k])) continue
    // Lage, Kupfer und Netze nennt allChanges genauer
    if (LABEL[k] ? k === 'texts' ? !out.some(t => t.startsWith('Text')) : k !== 'footprints' || !out.length : !out.length) out.push(LABEL[k] ?? 'Angaben zur Platine')
  }
  return out
}
/** Zwei Stände derselben Datei ohne jeden Unterschied: auch Regeln, Padmaße, Schaltplan und Füllung, die allChanges nicht vergleicht */
export function sameFile(a: Board, b: Board): boolean {
  if (allChanges(a, b).length) return false
  const x = a as unknown as Record<string, unknown>, y = b as unknown as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => k === 'warnings' || k === 'stepData' || same(x[k], y[k]))
}
/** Fehlt im neuen Stand plötzlich das meiste? Eine leere oder am Zeilenende abgeschnittene Datei sieht sonst aus wie eine fast fehlerfreie Platine */
export function shrunk(was: Board, now: Board): string {
  const half = (a: number, b: number) => a > 0 && !b || a >= 20 && b * 2 < a
  return half(was.footprints.length, now.footprints.length) ? 'Bauteile' : half(was.tracks.length, now.tracks.length) ? 'Leiterbahnen' : ''
}

/** Neuer Stand aus der Datei, mit allem, was der Nutzer nur in BoardLab eingetragen hat. Eigene Netzklassen und Breiten gelten weiter; die Regeln der Datei nur, solange hier niemand etwas geändert hat (base: Stand, wie er zuletzt aus der Datei kam) */
export function carryOver(from: Board, to: Board, base: Board = to): Board {
  const mine = from.rules && JSON.stringify(from.rules) !== JSON.stringify(base.rules) ? from.rules : undefined
  return follow(from, { ...carryJudged(from.judged, keepOwn(from, to)), ...(mine ? { rules: mine } : {}), ...keepBuild(from, to, base) }, !!mine, !to.netVolts, !to.pairTargets, !to.plugs)
}
/** Netznamen in den übernommenen Vorgaben auf den neuen Stand bringen, wenn EasyEDA Netze umbenannt hat. Was sich nicht zuordnen lässt, behält seinen Namen */
function follow(from: Board, b: Board, rules: boolean, volts: boolean, targets: boolean, plugs: boolean): Board {
  const i: Inputs = { ...(volts && from.netVolts ? { netVolts: from.netVolts } : {}), ...(plugs && from.plugs ? { plugs: from.plugs } : {}), ...(targets && from.pairTargets ? { pairTargets: from.pairTargets } : {}), ...(rules ? { rules: from.rules } : {}) }, names = namesIn(i); if (!names.length) return b
  const find = netFinder(b, anchors(from, i)), to = new Map(names.map(n => [n, /[*?]/.test(n) ? n : find(n) ?? n])), m = (n: string) => to.get(n) ?? n
  if (names.every(n => leaf(m(n)) === leaf(n))) return b
  // Treffen sich zwei Werte auf einem Netz, gilt der höhere; der andere bleibt unter seinem alten Namen stehen
  const rec = <T,>(o: Record<string, T>, size: (v: T) => number) => { const out: Record<string, T> = {}; for (const [k, v] of Object.entries(o).sort((x, y) => size(y[1]) - size(x[1]))) out[m(k) in out ? k : m(k)] = v; return out }
  const r = i.rules, next: Board = { ...b, ...(i.netVolts ? { netVolts: rec(i.netVolts, v => Math.abs(v.nom)) } : {}), ...(i.plugs ? { plugs: renamed(i.plugs, m) } : {}), ...(r ? { rules: { ...b.rules!, ...(r.netCurrent ? { netCurrent: rec(r.netCurrent, v => v) } : {}), ...(r.classes ? { classes: r.classes.map(c => ({ ...c, nets: [...new Set(c.nets.map(m))] })) } : {}), ...(r.diffPairs ? { diffPairs: r.diffPairs.map(p => ({ ...p, p: m(p.p), n: m(p.n) })) } : {}), ...(r.lengthGroups ? { lengthGroups: r.lengthGroups.map(g => ({ ...g, nets: [...new Set(g.nets.map(m))] })) } : {}) } } : {}) }
  if (i.pairTargets) {
    const was = pairsOf(from), is = pairsOf(next), out: NonNullable<Board['pairTargets']> = {}
    for (const [k, v] of Object.entries(i.pairTargets)) { const p = was.find(x => x.pair.name === k)?.pair, l = p && [p.p, p.n].map(n => leaf(find(n) ?? n)), hit = l && is.find(x => l.every(n => [x.pair.p, x.pair.n].some(y => leaf(y) === n))); out[hit && !(hit.pair.name in out) ? hit.pair.name : k] = v }
    next.pairTargets = out
  }
  return next
}
/** Angaben an den Steckern mit ihren neuen Netznamen; ein schon vergebener Name wird nicht überschrieben */
const renamed = (o: NonNullable<Board['plugs']>, m: (n: string) => string): NonNullable<Board['plugs']> => { const out: NonNullable<Board['plugs']> = {}; for (const [k, v] of Object.entries(o)) { const n = k.startsWith('#') ? k : (/^[=>]/.exec(k)?.[0] ?? '') + m(railKey(k)); out[n in out ? k : n] = v } return out }
/** Lagenaufbau und Aussehen, soweit in BoardLab gewählt: Kupferdicken und Plattendicke gehören zum Aufbau. Bei anderer Lagenzahl gilt die Datei */
export const keepBuild = (from: Board, to: Board, base: Board): Partial<Board> => Object.fromEntries((['stackup', 'copperThickness', 'thickness', 'look'] as const).filter(k => from[k] !== undefined && !same(from[k], base[k]) && (k === 'look' || same(from.copperLayers, to.copperLayers))).map(k => [k, from[k]]))

// ---------- Vorgaben je Projekt ----------
/** Was die Prüfung braucht und EasyEDA nicht kennt: eingetragene Spannungen, Ströme und Netzklassen, Lagenaufbau, dazu die Urteile der geführten Prüfung (sie hängen am Fingerabdruck der Teile). Freigaben gehören nicht dazu, sie gelten für einen Stand */
export type Inputs = Partial<Pick<Board, 'netVolts' | 'plugs' | 'loadCases' | 'stackup' | 'copperThickness' | 'thickness' | 'pairTargets' | 'judged' | 'former' | 'measured'>> & { /** nur, was von den Regeln der Datei abweicht */ rules?: Partial<DesignRules>; /** Lagenzahl, für die der Aufbau gewählt wurde */ layers?: number
  /** Anschlüsse (Teil.Pin) je Netz mit einer Vorgabe: EasyEDA vergibt Namen wie $1N5 neu, der Name allein führt an die falsche Leitung */ pins?: Record<string, string[]>
  /** Netze (+, −) je Leitungspaar mit eigenem Zielwert: Auch dessen Name hängt am Netznamen */ pairs?: Record<string, [string, string]>
  /** Teile dieser Anschlüsse [Bauform, Wert, x, y, Unterseite]: Nach einer neuen Nummerierung erkennt man sie an ihrem Platz */ parts?: Record<string, [string, string, number, number, 0 | 1]>
  /** alle Netznamen von damals (klein, ohne Schrägstrich): zeigt, ob ein anderer Name neu ist */ names?: string[]
  /** Vorgaben, deren Netz gerade nicht zu finden ist oder die einem höheren Wert weichen mussten. Sie bleiben, bis das Netz wieder da ist oder der Nutzer sie verwirft */ waiting?: Inputs }
const BUILD = ['stackup', 'copperThickness', 'thickness'] as const
/** before: die bisher gemerkten Vorgaben. Findet sich zu einem Namen heute kein Anschluss, gelten die von damals weiter */
export function inputsOf(b: Board, base: Board, before?: Inputs): Inputs | undefined {
  const out: Inputs = {}, was = rulesOf(base) as unknown as Record<string, unknown>
  for (const k of ['netVolts', 'plugs', 'loadCases', 'pairTargets', 'judged', 'former', 'measured', ...BUILD] as const) if (b[k] !== undefined && !same(b[k], base[k])) Object.assign(out, { [k]: b[k] })
  if (BUILD.some(k => out[k] !== undefined)) out.layers = b.copperLayers.length
  const rules = b.rules ? Object.fromEntries(Object.entries(b.rules).filter(([k, v]) => v !== undefined && !same(v, was[k]))) : {}
  if (Object.keys(rules).length) out.rules = rules as Partial<DesignRules>
  if (out.pairTargets) { const l = pairsOf(b).filter(x => out.pairTargets![x.pair.name]).map((x): [string, [string, string]] => [x.pair.name, [x.pair.p, x.pair.n]]); if (l.length) out.pairs = Object.fromEntries(l) }
  return Object.keys(out).length ? { ...out, ...anchors(b, out, before) } : undefined
}
/** Woran die Netze der Vorgaben auf einem späteren Stand wiederzuerkennen sind */
function anchors(b: Board, out: Inputs, before?: Inputs): Pick<Inputs, 'pins' | 'parts' | 'names'> {
  const named = namesIn(out), pins: Record<string, string[]> = {}, parts: NonNullable<Inputs['parts']> = {}
  if (named.length) {
    const at = netPins(b), spot = new Map(b.footprints.map(f => [f.ref, f]))
    // Einige weitere selbst benannte Netze als Zeugen: Hängen deren Anschlüsse woanders, ist neu nummeriert worden
    const has = new Set(named.map(leaf)), extra = [...at.keys()].filter(k => !/^\$/.test(k) && !has.has(k)).slice(0, 20)
    for (const k of [...named, ...extra]) {
      const l = at.get(leaf(k))?.slice(0, has.has(leaf(k)) ? PINS_MAX : 4) ?? before?.pins?.[k]; if (!l) continue
      pins[k] = l; for (const x of l) { const ref = refOf(x), f = at.has(leaf(k)) ? spot.get(ref) : undefined, was = before?.parts?.[ref]; if (f) parts[ref] = placeOf(f); else if (was && !parts[ref]) parts[ref] = was }
    }
    if (Object.keys(pins).length) return { pins, parts, names: [...new Set(b.nets.filter(Boolean).map(leaf))] }
  }
  return {}
}
/** Netzname eines Schlüssels in Board.plugs: „=3V3“ gibt den Strom der ganzen Schiene vor, „>VBAT“ den Ladestrom eines Akkus; „#U1“ ist ein Teil */
const railKey = (k: string) => k.replace(/^[=>]/, '')
const leaf = (n: string) => n.replace(/^\//, '').toLowerCase(), PINS_MAX = 60
/** Teil eines Anschlusses „R1.2" */
const refOf = (pin: string) => pin.slice(0, pin.indexOf('.'))
const placeOf = (f: Footprint): NonNullable<Inputs['parts']>[string] => [f.lib, f.value, +f.at.x.toFixed(2), +f.at.y.toFixed(2), f.side === 'bottom' ? 1 : 0]
/** alle Netznamen, an denen eine Vorgabe hängt */
const namesIn = (i: Inputs): string[] => [...new Set([...Object.keys(i.netVolts ?? {}), ...Object.keys(i.plugs ?? {}).filter(k => !k.startsWith('#')).map(railKey), ...Object.keys(i.rules?.netCurrent ?? {}), ...(i.rules?.classes ?? []).flatMap(c => c.nets), ...(i.rules?.diffPairs ?? []).flatMap(p => [p.p, p.n]), ...(i.rules?.lengthGroups ?? []).flatMap(g => g.nets), ...Object.values(i.pairs ?? {}).flat(), ...Object.keys(i.pairTargets ?? {})])]
/** Anschlüsse je Netzname (ohne führenden Schrägstrich, klein geschrieben) */
function netPins(b: Board): Map<string, string[]> {
  const out = new Map<string, Set<string>>()
  for (const f of b.footprints) for (const p of f.pads) if (p.net && f.ref && p.num) { const k = leaf(b.nets[p.net] ?? ''), s = out.get(k) ?? new Set(); s.add(`${f.ref}.${p.num}`); out.set(k, s) }
  return new Map([...out].map(([k, s]) => [k, [...s].sort()]))
}
/**
 * Netz zu einem gespeicherten Namen auf dem neuen Stand, in dieser Reihenfolge:
 * 1. Gibt es den selbst vergebenen Namen noch und hängt noch einer der damaligen Anschlüsse daran, bleibt es dabei (auch wenn das Netz geteilt ist).
 * 2. Das Netz, an dem mindestens die Hälfte der damaligen Anschlüsse hängt. Ein Teil gilt als dasselbe, wenn es mit Bauform und Wert am alten Platz sitzt, auch unter
 *    neuem Bezeichner; sonst zählt der Bezeichner. Der allein kann nach einer neuen Nummerierung ein anderes Teil meinen: Steht der eigene Name noch da und gab es das andere Netz schon, gilt der Name.
 * 3. Der selbst vergebene Name. Namen wie $1N5 vergibt EasyEDA jedes Mal neu, sie allein sagen nichts.
 * undefined, wenn nichts davon trifft.
 */
function netFinder(b: Board, i: Inputs): (name: string) => string | undefined {
  const { pins, parts } = i, at = netPins(b), real = new Map(b.nets.filter(Boolean).map(n => [leaf(n), n])), where = new Map<string, string>(); for (const [k, l] of at) for (const p of l) where.set(p, k)
  const known = i.names && new Set(i.names), key = (p: NonNullable<Inputs['parts']>[string]) => JSON.stringify(p), spot = new Map<string, string | null>(), byRef = new Map(b.footprints.map(f => [f.ref, f]))
  for (const f of b.footprints) if (f.ref) { const k = key(placeOf(f)); spot.set(k, spot.has(k) ? null : f.ref) }
  const sure = new Map<string, string>(); for (const [ref, p] of Object.entries(parts ?? {})) { const now = spot.get(key(p)); if (now) sure.set(ref, now) }
  const taken = new Set(sure.values())
  /** heutiger Bezeichner und ob er am Platz erkannt ist */
  const today = (ref: string): { ref: string; sure: boolean } | undefined => {
    const s = sure.get(ref); if (s) return { ref: s, sure: true }
    const was = parts?.[ref], f = byRef.get(ref); if (!f || taken.has(ref) || was && f.lib !== was[0] && f.value !== was[1]) return undefined
    return { ref, sure: false }
  }
  const seen = (name: string) => (pins?.[name] ?? []).flatMap(p => { const t = today(refOf(p)), n = t && where.get(t.ref + p.slice(p.indexOf('.'))); return n ? [{ n, sure: t.sure }] : [] })
  // Passt an den selbst benannten Netzen mehr als jeder fünfte Anschluss nicht mehr zum Namen, ist neu nummeriert worden: Dann sagen die Bezeichner auch über die anderen nichts
  let right = 0, off = 0; if (known) for (const k of Object.keys(pins ?? {})) if (!/^\$/.test(leaf(k)) && real.has(leaf(k))) for (const o of seen(k)) if (!o.sure) { if (o.n === leaf(k)) right++; else off++ }
  const refsHold = off * 4 <= right
  return name => {
    const k = leaf(name), own = !/^\$/.test(k), alive = real.has(k), old = seen(name)
    const firm = old.filter(o => o.sure), votes = firm.length ? firm : refsHold ? old : []
    if (own && alive && votes.some(o => o.n === k)) return name
    const n = new Map<string, number>(); for (const o of votes) n.set(o.n, (n.get(o.n) ?? 0) + 1)
    const best = [...n].sort((x, y) => y[1] - x[1] || Number(y[0] === k) - Number(x[0] === k))[0]
    if (best && best[1] * 2 >= votes.length && !(own && alive && !firm.length && known?.has(best[0]))) return best[0] === k ? name : real.get(best[0])?.replace(/^\//, '')
    return alive && (own || !!pins && !pins[name]) ? name : undefined
  }
}
/** Ergebnis von withInputs. said: was gilt; lost: Vorgaben ohne erkennbares Netz; merged: Vorgaben, die sich widersprechen, weil ihre Netze jetzt verbunden sind; renamed: Vorgaben, die auf ein Netz mit anderem Namen gewandert sind; back: Zurückgelegtes, das wieder gilt; waiting: was zurückgelegt bleibt */
export interface Restored { board: Board; said: string[]; lost: string[]; merged: string[]; renamed: string[]; back: string[]; waiting?: Inputs }
const de = (v: number) => String(+v.toFixed(3)).replace('.', ',')
type Volt = NonNullable<Board['netVolts']>[string]
const pairGone = (p: { name: string; p: string; n: string }, a?: string, z?: string) => a !== undefined && z !== undefined ? `${p.p} und ${p.n} (Leitungspaar ${p.name}, beide liegen auf einem Netz)` : `${[a === undefined ? p.p : '', z === undefined ? p.n : ''].filter(Boolean).join(' und ')} (Leitungspaar ${p.name})`
const volt = (v: Volt) => `${de(v.nom)} V`, amp = (v: number) => `${de(v)} A`
/** Zwei Sätze zurückgelegter Vorgaben zusammen; bei gleichem Namen gilt der erste */
function joinInputs(a: Inputs, b: Inputs): Inputs {
  const rec = <T,>(x?: Record<string, T>, y?: Record<string, T>) => x || y ? { ...y, ...x } : undefined
  const list = <T extends { name: string; nets: string[] }>(x: T[] = [], y: T[] = []) => { const o = x.map(c => ({ ...c, nets: [...c.nets] })); for (const c of y) { const h = o.find(q => q.name === c.name); if (h) h.nets = [...new Set([...h.nets, ...c.nets])]; else o.push(c) } return o.length ? o : undefined }
  const rules = { netCurrent: rec(a.rules?.netCurrent, b.rules?.netCurrent), classes: list(a.rules?.classes, b.rules?.classes), lengthGroups: list(a.rules?.lengthGroups, b.rules?.lengthGroups), diffPairs: a.rules?.diffPairs || b.rules?.diffPairs ? [...a.rules?.diffPairs ?? [], ...(b.rules?.diffPairs ?? []).filter(p => !a.rules?.diffPairs?.some(q => same(p, q)))] : undefined }
  const build = a.layers !== undefined ? a : b, out: Inputs = { netVolts: rec(a.netVolts, b.netVolts), plugs: rec(a.plugs, b.plugs), pairTargets: rec(a.pairTargets, b.pairTargets), pairs: rec(a.pairs, b.pairs), pins: rec(a.pins, b.pins), parts: rec(a.parts, b.parts), names: a.names ?? b.names, ...Object.fromEntries([...BUILD, 'layers' as const].map(k => [k, build[k]])), rules: Object.values(rules).some(Boolean) ? clean(rules) as Partial<DesignRules> : undefined }
  return clean(out)
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
/** Zurückgelegtes mit dem, woran man seine Netze wiedererkennt; undefined, wenn nichts zurückliegt */
function parked(w: Inputs, from: Inputs): Inputs | undefined {
  const x = clean({ ...w, rules: w.rules && Object.keys(clean(w.rules)).length ? clean(w.rules) : undefined }); if (!Object.keys(x).length) return undefined
  const names = namesIn(x), pick = <T,>(o: Record<string, T> | undefined, l: string[]) => { const e = l.flatMap(k => o?.[k] !== undefined ? [[k, o[k]] as const] : []); return e.length ? Object.fromEntries(e) : undefined }, pins = pick(from.pins, names)
  return clean({ ...x, pins, parts: pins && pick(from.parts, [...new Set(Object.values(pins).flat().map(refOf))]), names: pins && from.names })
}
/** Gespeicherte Vorgaben auf den frisch gelesenen Stand legen. Der Lagenaufbau gilt nur bei gleicher Lagenzahl. Was sich nicht zuordnen lässt, wird genannt und zurückgelegt, nie gelöscht */
export function withInputs(b: Board, i?: Inputs): Restored {
  if (!i) return { board: b, said: [], lost: [], merged: [], renamed: [], back: [] }
  const lost: string[] = [], merged: string[] = [], moved = new Map<string, string>(), aside: Inputs & { rules: Partial<DesignRules> } = { rules: {} }, find0 = netFinder(b, i)
  const find = (name: string) => { const n = find0(name); if (n !== undefined && leaf(n) !== leaf(name)) moved.set(name, n); return n }
  // Aufgegangen in einem Netz, das es schon gab: Die Vorgabe gilt dort und bleibt unter ihrem Namen gemerkt, falls sich die Netze wieder trennen
  const real = new Set(b.nets.map(leaf)), known = new Set(i.names), joined = (k: string, n: string) => leaf(k) !== leaf(n) && !real.has(leaf(k)) && known.has(leaf(n)) && !/^\$/.test(leaf(n))
  // Je Netz ein Wert; liegen zwei jetzt auf einem Netz, gilt der höhere, der andere wird zurückgelegt
  const one = <T,>(o: Record<string, T> | undefined, unit: (v: T) => string, size: (v: T) => number, put: (k: string, v: T) => void): Record<string, T> | undefined => {
    if (!o) return undefined
    const out = new Map<string, { k: string; v: T }>()
    for (const [k, v] of Object.entries(o)) {
      const n = find(k); if (n === undefined) { lost.push(`${k} (${unit(v)})`); put(k, v); continue }
      const had = out.get(n), win = !had || size(v) > size(had.v); if (had && unit(had.v) !== unit(v)) { merged.push(`${had.k} (${unit(had.v)}) und ${k} (${unit(v)}) liegen jetzt auf einem Netz ${n}, es gilt ${unit(win ? v : had.v)}`); if (win) put(had.k, had.v); else put(k, v) } else if (had || joined(k, n)) put(k, v)
      if (win) out.set(n, { k, v })
    }
    return Object.fromEntries([...out].map(([n, x]) => [n, x.v]))
  }
  const netVolts = one(i.netVolts, volt, v => Math.abs(v.nom), (k, v) => { (aside.netVolts ??= {})[k] = v }), netCurrent = one(i.rules?.netCurrent, amp, v => v, (k, v) => { (aside.rules.netCurrent ??= {})[k] = v })
  const plugs = i.plugs && Object.fromEntries(Object.entries(i.plugs).flatMap(([k, v]) => { if (k.startsWith('#')) return [[k, v]]; const n = find(railKey(k)); if (n === undefined) { lost.push(`${railKey(k)} (Angabe am Stecker)`); (aside.plugs ??= {})[k] = v; return [] } return [[(/^[=>]/.exec(k)?.[0] ?? '') + n, v]] })), told = Object.keys(plugs ?? {}).length
  // Netze in Klassen, Paaren und Gruppen: Ein Name, den es nicht mehr gibt, hielte eine Vorgabe am Leben, die nirgends gilt
  // Platzhalter wie VBUS* stehen für kein bestimmtes Netz und bleiben
  const at = (n: string) => /[*?]/.test(n) ? n : find(n)
  const kept = <T extends { name: string; nets: string[] }>(what: string, l: T[] | undefined, put: (x: T) => void): T[] | undefined => l?.map(c => {
    const nets = new Map<string, string>(), off: string[] = []; for (const n of c.nets) { const m = at(n); if (m === undefined) { off.push(n); lost.push(`${n} (${what} ${c.name})`) } else if (nets.has(leaf(m))) { if (leaf(n) !== leaf(m)) off.push(n) } else { nets.set(leaf(m), m); if (joined(n, m)) off.push(n) } }
    if (off.length) put({ ...c, nets: off })
    return { ...c, nets: [...nets.values()] }
  })
  const classes = kept('Netzklasse', i.rules?.classes, c => (aside.rules.classes ??= []).push(c)), groups = kept('Längengruppe', i.rules?.lengthGroups, g => (aside.rules.lengthGroups ??= []).push(g))
  // Leitungspaare: Zielwert, Paar und Längengruppe wandern mit ihren Netzen
  const more = { ...(i.rules?.diffPairs ? { diffPairs: i.rules.diffPairs.flatMap(p => { const a = at(p.p), z = at(p.n); if (a !== undefined && z !== undefined && leaf(a) !== leaf(z)) { if (joined(p.p, a) || joined(p.n, z)) (aside.rules.diffPairs ??= []).push(p); return [{ ...p, p: a, n: z }] } lost.push(pairGone(p, a, z)); (aside.rules.diffPairs ??= []).push(p); return [] }) } : {}), ...(groups ? { lengthGroups: groups.filter(g => g.nets.length) } : {}) }
  const now = i.pairTargets && i.pairs ? pairsOf(b, { ...rulesOf(b), ...more }) : []
  const targets = i.pairTargets && Object.fromEntries(Object.entries(i.pairTargets).flatMap(([k, v]) => {
    const old = i.pairs?.[k], off = (what: string) => { lost.push(`${what} (${de(v.ohm)} Ω)`); (aside.pairTargets ??= {})[k] = v; if (old) (aside.pairs ??= {})[k] = old; return [] }
    if (!old) { const m = i.pins?.[k] ? find(k) : k; return m === undefined ? off(k) : [[m, v]] }
    const at = old.map(find), hit = now.find(x => at.every(m => m !== undefined && [x.pair.p, x.pair.n].some(y => leaf(y) === leaf(m)))); return hit ? [[hit.pair.name, v]] : off(`Leitungspaar ${k}`)
  })), pairs = Object.keys(targets ?? {}).length
  const said: string[] = [], n = (k: number, one: string, more: string) => `${k} ${k === 1 ? one : more}`, own = BUILD.some(k => i[k] !== undefined), build = own && i.layers === b.copperLayers.length, volts = Object.keys(netVolts ?? {}).length, amps = Object.keys(netCurrent ?? {}).length
  if (volts) said.push(n(volts, 'Spannung', 'Spannungen')); if (amps) said.push(n(amps, 'Strom', 'Ströme')); if (i.rules && Object.keys(i.rules).some(k => k !== 'netCurrent')) said.push('Regeln und Netzklassen')
  if (told) said.push(n(told, 'Angabe zu den Steckern', 'Angaben zu den Steckern'))
  if (build) said.push('Lagenaufbau'); else if (own) { lost.push(`Lagenaufbau${i.layers ? ` für ${i.layers} Lagen` : ''}`); for (const k of [...BUILD, 'layers'] as const) if (i[k] !== undefined) Object.assign(aside, { [k]: i[k] }) }
  if (pairs) said.push('Leitungspaare')
  if (i.judged?.length) said.push(n(i.judged.length, 'Urteil der geführten Prüfung', 'Urteile der geführten Prüfung'))
  const board: Board = { ...b, ...(netVolts && volts ? { netVolts } : {}), ...(plugs && told ? { plugs } : {}), ...(i.loadCases ? { loadCases: i.loadCases } : {}), ...(pairs ? { pairTargets: targets } : {}), ...(i.judged ? { judged: carryJudged(i.judged, b).judged } : {}), ...(i.former ? { former: b.former ?? i.former } : {}), ...(i.measured ? { measured: i.measured } : {}), ...(build ? Object.fromEntries(BUILD.filter(k => i[k] !== undefined).map(k => [k, i[k]])) : {}), ...(i.rules ? { rules: { ...(b.rules ?? rulesOf(b)), ...i.rules, ...(netCurrent ? { netCurrent: amps ? netCurrent : undefined } : {}), ...(classes ? { classes } : {}), ...more } } : {}) }
  const mine = parked(aside, i), old = i.waiting ? revive(board, i.waiting, build) : undefined, waiting = mine && old?.waiting ? joinInputs(mine, old.waiting) : mine ?? old?.waiting
  for (const [a, z] of old?.moved ?? []) moved.set(a, z)
  return { board: old?.board ?? board, said: [...said, ...(old?.back.length ? ['Zurückgelegtes'] : [])], lost: [...new Set([...lost, ...old?.lost ?? []])], merged: [...merged, ...old?.merged ?? []], renamed: [...moved].map(([a, z]) => `${a} → ${z}`), back: old?.back ?? [], ...(waiting ? { waiting } : {}) }
}
/** Zurückgelegte Vorgaben wieder anwenden, soweit ihr Netz zu finden ist. Was am Netz heute eingetragen ist, geht vor; ein anderer Wert bleibt zurückgelegt und steht als Widerspruch da */
function revive(b: Board, w: Inputs, built: boolean): { board: Board; back: string[]; lost: string[]; merged: string[]; moved: Map<string, string>; waiting?: Inputs } {
  const find0 = netFinder(b, w), back: string[] = [], lost: string[] = [], merged: string[] = [], moved = new Map<string, string>(), still: Inputs & { rules: Partial<DesignRules> } = { rules: {} }
  const find = (n: string) => { const m = find0(n); if (m !== undefined && leaf(m) !== leaf(n)) moved.set(n, m); return m }, at = (n: string) => /[*?]/.test(n) ? n : find(n)
  const rules: DesignRules = { ...(b.rules ?? rulesOf(b)) }; let changed = false
  const one = <T,>(o: Record<string, T> | undefined, cur: Record<string, T> | undefined, unit: (v: T) => string, put: (k: string, v: T) => void): Record<string, T> | undefined => {
    let out = cur; for (const [k, v] of Object.entries(o ?? {})) {
      const n = find(k); if (n === undefined) { lost.push(`${k} (${unit(v)})`); put(k, v); continue }
      const had = out && Object.entries(out).find(([x]) => leaf(x) === leaf(n))?.[1]
      if (had === undefined) { out = { ...out, [n]: v }; back.push(`${n} (${unit(v)})`) } else if (unit(had) !== unit(v)) { merged.push(`${k} (${unit(v)}) liegt jetzt auf dem Netz ${n}, dort gilt ${unit(had)}`); put(k, v) } else if (leaf(k) !== leaf(n)) put(k, v)
    }
    return out
  }
  const netVolts = one(w.netVolts, b.netVolts, volt, (k, v) => { (still.netVolts ??= {})[k] = v }), amps = one(w.rules?.netCurrent, rules.netCurrent, amp, (k, v) => { (still.rules.netCurrent ??= {})[k] = v })
  let plugs = b.plugs; for (const [k, v] of Object.entries(w.plugs ?? {})) { const n = k.startsWith('#') ? k : find(railKey(k)), key = n === undefined || k.startsWith('#') ? k : (/^[=>]/.exec(k)?.[0] ?? '') + n; if (n === undefined) { lost.push(`${railKey(k)} (Angabe am Stecker)`); (still.plugs ??= {})[k] = v } else if (!plugs?.[key]) { plugs = { ...plugs, [key]: v }; back.push(`${railKey(key)} (Angabe am Stecker)`) } else if (!same(plugs[key], v)) { merged.push(`${railKey(k)}: Am Stecker gilt die heutige Angabe`); (still.plugs ??= {})[k] = v } }
  if (amps !== rules.netCurrent) { rules.netCurrent = amps; changed = true }
  const join = <T extends { name: string; nets: string[] }>(what: string, l: T[] | undefined, cur: T[] | undefined, put: (x: T) => void): T[] | undefined => {
    let out = cur; for (const c of l ?? []) {
      const off: string[] = [], on: string[] = []; for (const n of c.nets) { const m = at(n); if (m === undefined) { off.push(n); lost.push(`${n} (${what} ${c.name})`) } else if (leaf(m) !== leaf(n) && (out?.find(x => x.name === c.name)?.nets ?? on).some(x => leaf(x) === leaf(m))) off.push(n); else on.push(m) }
      if (off.length) put({ ...c, nets: off }); const had = out?.find(x => x.name === c.name), add = on.filter(n => !had?.nets.some(x => leaf(x) === leaf(n))); if (!add.length) continue
      out = had ? out!.map(x => x === had ? { ...x, nets: [...x.nets, ...add] } : x) : [...out ?? [], { ...c, nets: add }]; for (const n of add) back.push(`${n} (${what} ${c.name})`)
    }
    if (out !== cur) changed = true; return out
  }
  rules.classes = join('Netzklasse', w.rules?.classes, rules.classes, c => (still.rules.classes ??= []).push(c)) ?? []
  const groups = join('Längengruppe', w.rules?.lengthGroups, rules.lengthGroups, g => (still.rules.lengthGroups ??= []).push(g)); if (groups) rules.lengthGroups = groups
  for (const p of w.rules?.diffPairs ?? []) {
    const a = at(p.p), z = at(p.n); if (a === undefined || z === undefined || leaf(a) === leaf(z)) { lost.push(pairGone(p, a, z)); (still.rules.diffPairs ??= []).push(p); continue }
    if (rules.diffPairs?.some(q => [leaf(q.p), leaf(q.n)].sort().join() === [leaf(a), leaf(z)].sort().join())) { if (leaf(a) !== leaf(p.p) || leaf(z) !== leaf(p.n)) (still.rules.diffPairs ??= []).push(p); continue }
    rules.diffPairs = [...rules.diffPairs ?? [], { ...p, p: a, n: z }]; changed = true; back.push(`Leitungspaar ${p.name}`)
  }
  let pairTargets = b.pairTargets; const now = w.pairTargets ? pairsOf(b, rules) : []
  for (const [k, v] of Object.entries(w.pairTargets ?? {})) {
    const old = w.pairs?.[k], l = old?.map(find), name = !old ? w.pins?.[k] ? find(k) : k : now.find(x => l!.every(m => m !== undefined && [x.pair.p, x.pair.n].some(y => leaf(y) === leaf(m))))?.pair.name
    if (name === undefined) { lost.push(`Leitungspaar ${k} (${de(v.ohm)} Ω)`); (still.pairTargets ??= {})[k] = v; if (old) (still.pairs ??= {})[k] = old; continue }
    if (!pairTargets?.[name]) { pairTargets = { ...pairTargets, [name]: v }; back.push(`Leitungspaar ${name} (${de(v.ohm)} Ω)`) } else if (!same(pairTargets[name], v)) { merged.push(`Leitungspaar ${k} (${de(v.ohm)} Ω): Heute ist ${de(pairTargets[name].ohm)} Ω eingetragen`); (still.pairTargets ??= {})[k] = v; if (old) (still.pairs ??= {})[k] = old }
  }
  const own = BUILD.some(k => w[k] !== undefined), fits = own && w.layers === b.copperLayers.length, build = fits && !built
  if (build) back.push('Lagenaufbau'); else if (own && !fits) { lost.push(`Lagenaufbau${w.layers ? ` für ${w.layers} Lagen` : ''}`); for (const k of [...BUILD, 'layers'] as const) if (w[k] !== undefined) Object.assign(still, { [k]: w[k] }) }
  const waiting = parked(still, w)
  return { back, lost, merged, moved, ...(waiting ? { waiting } : {}), board: { ...b, ...(netVolts ? { netVolts } : {}), ...(plugs ? { plugs } : {}), ...(pairTargets ? { pairTargets } : {}), ...(changed ? { rules } : {}), ...(build ? Object.fromEntries(BUILD.filter(k => w[k] !== undefined).map(k => [k, w[k]])) : {}) } }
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
  // „verlangt <=": Ein Paar läuft stellenweise weiter auseinander als eingestellt, etwa am Stecker oder im Längenausgleich. Fertigen lässt sich das. Andere Höchstwerte (etwa eine zu große Bohrung) bleiben Fehler
  return l.map(d => ({
    from: 'EasyEDA Platine', level: /^\s*(<|≤)/.test(d.min ?? '') && /differential|pair/i.test(d.rule) ? 'warn' as const : 'error' as const, ...(d.x !== undefined && d.y !== undefined ? { at: fromEasy(d.x * 10, d.y * 10) } : {}),
    text: `${/connect/i.test(d.rule) ? 'Verbindung offen: ' : ''}${d.a || d.b ? [who(d.a), who(d.b)].filter(Boolean).join(' ↔ ') : words(d.type)}${d.is ? `: ${d.is.replace('.', ',')}` : ''}${d.min ? `, verlangt ${d.min.replace('.', ',')}` : ''}`
  }))
}
