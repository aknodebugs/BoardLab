// Zusatzangaben einer Projektdatei auf ihre Form prüfen: Schriftfeld, Skizzen, Lagenaufbau, 3D-Modelle, Freigabestand, Nebenangaben
// an Pads und Bauteilen. Eine beschädigte oder fremde Datei kann dort alles Mögliche enthalten – ohne die Prüfung brächen Ansicht,
// Export oder Freigabe erst später ab. Lesbares bleibt unverändert stehen, Unlesbares fällt weg und wird gezählt.
import type { Want } from '../design/built'
import type { Board, Footprint, Model3D, ModelRef, Pad, TextItem, Vec2 } from '../model'
import type { SkConstraint, SkEntity, Sketch } from '../sketch/sketch'
import { cleanRelease } from '../export/release'
import { cleanSignoff } from '../export/signoff'
import { cleanCase, cleanPlug } from '../current/plugInput'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown): v is string => typeof v === 'string'
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isPt = (p: unknown): p is Vec2 => isObj(p) && fin(p.x) && fin(p.y)
const opt = (v: unknown, good: (x: unknown) => boolean) => v === undefined || good(v)
const triple = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(fin)
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

/** Nur Einträge mit lesbarem Wert; undefined = nichts übrig. „__proto__" ist nie ein Name. */
function entries<T>(raw: unknown, good: (v: unknown) => v is T, lose: (n: number) => void): Record<string, T> | undefined {
  if (!isObj(raw)) { lose(1); return undefined }
  const all = Object.entries(raw), l = all.filter((e): e is [string, T] => e[0] !== '__proto__' && good(e[1]))
  if (l.length === all.length) return raw as Record<string, T>
  lose(all.length - l.length)
  return l.length ? Object.fromEntries(l) : undefined
}

/** Skizze: Punkte, dann Elemente mit vorhandenen Punkten, dann Bedingungen und Merkmale mit vorhandenen Elementen */
function cleanSketch(raw: unknown, lose: (n: number) => void): Sketch | undefined {
  if (!isObj(raw)) { lose(1); return undefined }
  const pick = <T>(a: unknown, good: (x: Record<string, unknown>) => boolean): T[] => {
    if (!Array.isArray(a)) { lose(1); return [] }
    const o = a.filter(x => isObj(x) && fin(x.id) && good(x)); if (o.length < a.length) lose(a.length - o.length)
    return (o.length < a.length ? o : a) as T[]
  }
  const points = pick<Sketch['points'][number]>(raw.points, isPt), P = new Set<unknown>(points.map(p => p.id))
  const entities = pick<SkEntity>(raw.entities, e => e.t === 'line' ? P.has(e.a) && P.has(e.b) : e.t === 'circle' ? P.has(e.c) && fin(e.r) : e.t === 'arc' && P.has(e.a) && P.has(e.b) && P.has(e.c)), E = new Set<unknown>(entities.map(e => e.id))
  const refs = (c: Record<string, unknown>, keys: string[], set: Set<unknown>) => keys.every(k => c[k] === undefined || set.has(c[k])), need = (c: Record<string, unknown>, ...k: string[]) => k.every(x => c[x] !== undefined)
  const NEED: Record<string, string[]> = {
    horizontal: [], vertical: [], parallel: ['l1', 'l2'], perpendicular: ['l1', 'l2'], collinear: ['l1', 'l2'], equal: ['e1', 'e2'], tangent: ['e1', 'e2'], concentric: ['e1', 'e2'], onCurve: ['p', 'e'], midpoint: ['p', 'l'],
    symmetric: ['p', 'q', 'l'], fix: ['p', 'x', 'y'], equalOffset: ['p', 'l', 'q', 'k'], distance: ['p', 'q', 'v', 'dir', 'off'], pointLine: ['p', 'l', 'v', 'off'], radius: ['e', 'v', 'show', 'off'], angle: ['l1', 'l2', 'v', 'off']
  }
  const constraints = pick<SkConstraint>(raw.constraints, c => str(c.t) && has(NEED, c.t) && need(c, ...NEED[c.t]) && refs(c, ['p', 'q'], P) && refs(c, ['l', 'k', 'l1', 'l2', 'e', 'e1', 'e2'], E)
    && (c.l !== undefined || need(c, 'p', 'q') || !/^(horizontal|vertical)$/.test(c.t)) && opt(c.v, fin) && opt(c.x, fin) && opt(c.y, fin) && opt(c.off, isPt) && opt(c.expr, str))
  const features = raw.features === undefined ? undefined : pick<NonNullable<Sketch['features']>[number]>(raw.features, f => opt(f.net, str) && (f.kind === 'hole' ? E.has(f.ent) && opt(f.ring, fin) : (f.kind === 'pour' || f.kind === 'keepout') && str(f.layer) && Array.isArray(f.ents) && f.ents.every(x => E.has(x))))
  const top = [points, entities, constraints, features ?? []].reduce((m, l) => l.reduce((a, x) => Math.max(a, x.id), m), 0)
  return { ...(raw as unknown as Sketch), points, entities, constraints, next: fin(raw.next) && raw.next > top ? raw.next : top + 1, ...(features ? { features } : {}) }
}

const modelRef = (m: unknown): m is ModelRef => isObj(m) && str(m.path) && triple(m.offset) && triple(m.scale) && triple(m.rotate)
const placed = (m: unknown): m is Model3D => isObj(m) && str(m.key) && str(m.name) && isPt(m.at) && [m.rot, m.rx, m.ry, m.rz, m.dz].every(fin) && (m.side === 'top' || m.side === 'bottom') && opt(m.ref, str) && opt(m.sum, str)
const SHAPES = ['rect', 'roundrect', 'circle', 'oval', 'custom'], TYPES = ['smd', 'thru', 'np_thru', 'connect']
const loop = (l: unknown) => Array.isArray(l) && l.every(isPt)
/** Umriss einer Fläche: weniger als drei Punkte ergeben keinen Körper */
const area = (l: unknown) => loop(l) && (l as unknown[]).length > 2
const goodDrill = (d: unknown) => isObj(d) && fin(d.d) && d.d >= 0 && opt(d.w, w => fin(w) && w > 0) && opt(d.off, isPt)

/** Nebenangaben eines Pads; unbekannte Form oder Art, die sich nicht deuten lässt, meldet false (das Pad fällt weg) */
function cleanPad(p: Pad, lose: (n: number) => void): Pad | null {
  if (!SHAPES.includes(p.shape) || !TYPES.includes(p.type) || !p.layers.every(str)) { lose(1); return null }
  // „w: 0" heißt: kein Langloch
  let q = isObj(p.drill) && (p.drill as { w?: unknown }).w === 0 ? { ...p, drill: (({ w: _, ...d }) => d)(p.drill!) } : p
  const drop = (k: keyof Pad) => { lose(1); const { [k]: _, ...rest } = q; q = rest as Pad }
  if (!opt(q.drill, goodDrill)) drop('drill')
  if (!opt(p.poly, area)) drop('poly')
  for (const k of ['pasteMargin', 'pasteRatio', 'maskGrow', 'clearance'] as const) if (!opt(p[k], fin)) drop(k)
  if (!opt(p.join, j => isObj(j) && opt(j.gap, fin) && opt(j.width, fin) && opt(j.how, str))) drop('join')
  return fin(q.rratio) ? q : { ...q, rratio: 0.25 }
}
function cleanText(t: TextItem, lose: (n: number) => void): TextItem {
  const { glyphs, ...rest } = t, bad = glyphs !== undefined && !(isObj(glyphs) && str(glyphs.text) && Array.isArray(glyphs.polys) && glyphs.polys.every(loop))
  if (bad) lose(1)
  const q = bad ? rest : t
  return str(q.layer) && fin(q.rot) && fin(q.thickness) ? q : { ...q, layer: str(q.layer) ? q.layer : 'F.SilkS', rot: fin(q.rot) ? q.rot : 0, thickness: fin(q.thickness) ? q.thickness : 0.15 }
}
/** Zahlen und Ja/Nein in Zusatzangaben sind lesbar, sie stehen nur nicht als Text da */
const plain = (o: unknown): unknown => isObj(o) && Object.values(o).some(v => fin(v) || typeof v === 'boolean') ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fin(v) || typeof v === 'boolean' ? String(v) : v])) : o
function cleanPart(f: Footprint, lose: (n: number) => void): Footprint {
  const g: Footprint = { ...f, pads: f.pads.map(p => cleanPad(p, lose)).filter((p): p is Pad => !!p), texts: f.texts.map(t => cleanText(t, lose)), models: f.models.filter(m => modelRef(m) || (lose(1), false)), props: entries(plain(f.props), str, lose) ?? {} }
  const check = (k: keyof Footprint, good: (v: unknown) => boolean) => { if (!opt(g[k], good)) { lose(1); delete g[k] } }
  check('descr', str); check('height', fin); check('found', m => modelRef(m) && ((m as { src?: unknown }).src === 'kicad' || (m as { src?: unknown }).src === 'easyeda'))
  if (Array.isArray(g.solids)) { const l = (g.solids as unknown[]).filter(s => isObj(s) && area(s.pts) && fin(s.z0) && fin(s.z1) && opt(s.color, str) && opt(s.opacity, fin)); if (l.length < g.solids.length) { lose(g.solids.length - l.length); if (l.length) g.solids = l as Footprint['solids']; else delete g.solids } } else check('solids', () => false)
  check('body', b => isObj(b) && str(b.sig) && [b.minX, b.minY, b.maxX, b.maxY, b.z0, b.z1].every(fin))
  check('model3d', m => isObj(m) && str(m.id) && str(m.title) && ([m.size, m.rotate, m.offset] as unknown[]).every(v => Array.isArray(v) && v.length === 3 && v.every(fin)))
  check('role', r => r === 'test' || r === 'fiducial')
  return g
}

/** Bringt alle Zusatzangaben in Ordnung (Platine selbst: repairBoard in project.ts). Rückgabe: Zahl der weggefallenen Angaben */
export function cleanExtras(b: Board): number {
  let lost = 0
  const lose = (n: number) => { lost += n }
  const set = <K extends keyof Board>(k: K, clean: (v: unknown) => Board[K] | undefined) => {
    if (b[k] === undefined) return
    const v = b[k] === null ? undefined : clean(b[k])
    if (v === undefined) delete b[k]; else b[k] = v
  }
  const only = <T>(good: (v: unknown) => boolean) => (v: unknown) => good(v) ? v as T : (lose(1), undefined)
  set('maskExpansion', only(fin))
  set('look', only(v => isObj(v) && opt(v.mask, str) && opt(v.finish, f => f === 'enig' || f === 'hasl') && opt(v.edgePlating, f => typeof f === 'boolean')))
  set('titleBlock', v => entries(v, str, lose))
  set('textVars', v => entries(v, str, lose))
  set('pairTargets', v => entries(v, (x): x is { ohm: number; tol?: number } => isObj(x) && fin(x.ohm) && x.ohm > 0 && opt(x.tol, fin), lose))
  // Bereich in der falschen Reihenfolge oder ohne Herkunft lässt sich nicht deuten; 0 V gibt es nur als Masse am Netznamen
  set('netVolts', v => entries(v, (x): x is NonNullable<Board['netVolts']>[string] => isObj(x) && fin(x.min) && fin(x.nom) && fin(x.max) && x.min <= x.nom && x.nom <= x.max && (x.nom !== 0 || !x.min && !x.max) && Math.max(Math.abs(x.min), Math.abs(x.max)) <= 1000 && (x.source === 'plan' || x.source === 'nutzer'), lose))
  set('plugs', v => { if (!isObj(v)) { lose(1); return undefined } return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const c = k === '__proto__' ? undefined : cleanPlug(x); if (!c) lose(1); return c ? [[k, c]] : [] })) })
  set('loadCases', v => { if (!Array.isArray(v)) { lose(1); return undefined } const l = v.map(cleanCase).filter((c): c is NonNullable<typeof c> => !!c); lose(v.length - l.length); return l })
  set('cplRot', v => entries(v, fin, lose))
  set('cplZero', v => entries(v, fin, lose))
  set('stackup', only(v => isObj(v) && str(v.id) && opt(v.diel, l => Array.isArray(l) && l.every(d => isObj(d) && fin(d.h) && fin(d.er) && str(d.kind) && opt(d.material, str)))))
  set('params', v => { if (!Array.isArray(v)) { lose(1); return undefined } const l = v.filter(p => isObj(p) && str(p.name) && str(p.expr) && opt(p.note, str)); lose(v.length - l.length); return l.length < v.length ? l : v })
  set('sketches', v => { if (!isObj(v)) { lose(1); return undefined } return Object.fromEntries(Object.entries(v).flatMap(([k, s]) => { const c = k === '__proto__' ? (lose(1), undefined) : cleanSketch(s, lose); return c ? [[k, c]] : [] })) })
  set('logos', v => entries(v, (x): x is NonNullable<Board['logos']>[string] => isObj(x) && str(x.src) && str(x.name) && fin(x.width) && fin(x.rot), lose))
  set('bringup', v => {
    if (!isObj(v) || !isObj(v.status)) { lose(1); return undefined }
    const { notes, at, ...rest } = v, n = notes === undefined ? undefined : entries(notes, str, lose)
    return { ...rest, status: entries(v.status, str, lose) ?? {}, ...(n ? { notes: n } : {}), ...(str(at) ? { at } : {}) } as Board['bringup']
  })
  set('design', v => { if (!isObj(v) || !str(v.wish)) { lose(1); return undefined } const l = (x: unknown) => Array.isArray(x) ? x.filter(str) : []; return { wish: v.wish, assumptions: l(v.assumptions), open: l(v.open), ...(l(v.unseen).length ? { unseen: l(v.unseen) } : {}), ...(Array.isArray(v.want) ? { want: v.want.filter((w): w is Want => isObj(w) && str(w.key) && (['n', 'v', 'rail'] as const).every(k => w[k] === undefined || fin(w[k])) && (['id', 'quote'] as const).every(k => w[k] === undefined || str(w[k]))) } : {}) } })
  set('settled', v => { if (!Array.isArray(v)) { lose(1); return undefined } const l = v.filter(x => isObj(x) && str(x.key) && str(x.reason) && (['text', 'of', 'note'] as const).every(k => opt(x[k], str)) && opt(x.way, w => w === 'wish' || w === 'risk') && opt(x.marks, m => isObj(m) && Object.values(m).every(fin))); lose(v.length - l.length); return l.length < v.length ? l : v })
  set('release', v => cleanRelease(v) ?? (lose(1), undefined))
  set('signoff', v => cleanSignoff(v) ?? (lose(1), undefined))
  set('models3d', v => { if (!Array.isArray(v)) { lose(1); return undefined } const l = v.filter(placed); lose(v.length - l.length); return l.length < v.length ? l : v })
  set('freeBodies', v => { if (!Array.isArray(v)) { lose(1); return undefined } const l = v.filter(x => isObj(x) && area(x.outline) && fin(x.z0) && fin(x.z1) && x.z1 > x.z0 && str(x.color) && (x.side === 'top' || x.side === 'bottom')); lose(v.length - l.length); return l.length < v.length ? l : v })
  set('stepData', v => entries(v, (x): x is Uint8Array => x instanceof Uint8Array, lose))
  b.texts = b.texts.map(t => cleanText(t, lose))
  b.footprints = b.footprints.map(f => cleanPart(f, lose))
  return lost
}
