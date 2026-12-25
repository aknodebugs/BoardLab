// Lagenaufbau: Dicke und Dielektrizitätszahl der Schichten zwischen den Kupferlagen – Grundlage für den Impedanzrechner.
// Gespeichert wird nur die Wahl (board.stackup); ohne Wahl gilt ein Standardaufbau, der als „angenommen" gekennzeichnet
// ist. Die JLC-Aufbauten sind abgelesene Werte mit Quelle und Datum; JLC kann sie ändern.
import type { Board } from './model'
import { INNER_CU, isInner, LAYER_INFO, OUTER_CU } from './edit/layers'
import type { Input } from './calc/basis'
import type { LineGeom } from './calc/impedance'
import type { DesignRules } from './rules'
import { polyArea } from './geom'
import { isGround } from './netNames'

/** Schicht zwischen zwei Kupferlagen. Mehrere Lagen Prepreg in einem Spalt sind zusammengefasst. */
export interface Dielectric { kind: 'prepreg' | 'core'; material?: string; h: number; er: number }
/** Gespeicherte Wahl: Schlüssel aus STACKUPS oder 'custom' mit eigenen Schichten (Länge = Kupferlagen − 1). */
export interface StackupRef { id: string; diel?: Dielectric[] }

export interface Stackup {
  id: string; name: string
  layers: number
  /** Platinendicke in mm, für die der Aufbau gilt */
  thickness: number
  /** Kupferdicke außen/innen in mm, wie der Hersteller sie für den Aufbau angibt */
  cuOuter: number; cuInner?: number
  /** Schichten von oben nach unten */
  diel: Dielectric[]
  source: string; checked: string
  note?: string
}

/** Lötstopplack auf den Außenlagen in mm: c1 neben, c2 auf der Bahn (1,2 / 0,6 mil, „Solder mask Parameters" auf jlcpcb.com/impedance, 12/2026) */
export const SOLDERMASK = { c1: 0.0305, c2: 0.0152, er: 3.8 }
export const SOLDERMASK_ER = SOLDERMASK.er
/** Ätzprofil: um diesen Anteil der Kupferdicke ist die Bahn oben schmaler (Impedanzrechner von JLCPCB, 12/2026: 0,5 mil bei 1,6 mil Kupfer) */
export const ETCH_RATIO = 0.5 / 1.6
const JLC_SRC = 'jlcpcb.com/impedance', JLC_DATE = '2026-12'
const pp = (material: string, h: number, er: number): Dielectric => ({ kind: 'prepreg', material, h, er })
const core = (h: number): Dielectric => ({ kind: 'core', material: 'Kern', h, er: 4.6 })
const P7628 = (h = 0.2104) => pp('7628', h, 4.4), P3313 = () => pp('3313', 0.0994, 4.1), P2116 = (h = 0.1164) => pp('2116', h, 4.16), P1080 = () => pp('1080', 0.0764, 3.91)
const jlc = (id: string, layers: number, diel: Dielectric[], note?: string): Stackup => ({ id, name: id, layers, thickness: 1.6, cuOuter: 0.035, cuInner: 0.0152, diel, source: JLC_SRC, checked: JLC_DATE, note })

/** Bekannte Aufbauten. 'fr4-2l' passt sich der Platinendicke an. */
export const STACKUPS: Record<string, Stackup> = {
  'fr4-2l': { id: 'fr4-2l', name: 'FR4, 2 Lagen', layers: 2, thickness: 1.6, cuOuter: 0.035, diel: [core(1.53)].map(d => ({ ...d, material: 'FR4', er: 4.5 })), source: 'üblicher FR4-Wert', checked: JLC_DATE, note: 'Kern = Platinendicke ohne Kupfer, εr 4,5 geschätzt' },
  'JLC04161H-7628': jlc('JLC04161H-7628', 4, [P7628(), core(1.065), P7628()], 'JLC-Standard für 4 Lagen, 1,6 mm'),
  'JLC04161H-3313': jlc('JLC04161H-3313', 4, [P3313(), core(1.265), P3313()]),
  'JLC04161H-2116': jlc('JLC04161H-2116', 4, [P2116(), core(1.265), P2116()]),
  'JLC04161H-1080': jlc('JLC04161H-1080', 4, [P1080(), core(1.265), P1080()]),
  // auf der JLC-Seite heißt er JLC06161H-3313; der Schlüssel bleibt, er steht in gespeicherten Projekten
  'JLC06161H': { ...jlc('JLC06161H', 6, [P3313(), core(0.55), P2116(0.1088), core(0.55), P3313()], 'JLC-Standard für 6 Lagen, 1,6 mm'), name: 'JLC06161H-3313' },
  // das mittlere Prepreg liegt zwischen zwei Kernen und ist dort dünner gepresst als außen
  'JLC06161H-7628': jlc('JLC06161H-7628', 6, [P7628(), core(0.4), P7628(0.2028), core(0.4), P7628()]),
  'JLC06161H-1080': jlc('JLC06161H-1080', 6, [P1080(), core(0.55), P7628(0.2028), core(0.55), P1080()])
}

/** Eingelesener Aufbau, der einem bekannten entspricht (Schichtdicken auf 4 µm genau); sonst undefined */
export const matchStackup = (n: number, diel: Dielectric[]): StackupRef | undefined => {
  const s = Object.values(STACKUPS).find(s => s.layers === n && n > 2 && s.diel.every((d, i) => Math.abs(d.h - diel[i].h) < 0.004))
  return s && { id: s.id }
}

/** Aufbauten, die zu einer Lagenzahl passen (für die Auswahl). */
export const stackupChoices = (n: number): Stackup[] => Object.values(STACKUPS).filter(s => s.layers === n)

export interface ResolvedStackup {
  id: string; name: string
  diel: Dielectric[]
  /** nicht ausdrücklich gewählt, sondern angenommen oder geschätzt */
  assumed: boolean
  note?: string
}

const cuOf = (b: Board, l: string) => b.copperThickness[l] ?? (isInner(l) ? INNER_CU : OUTER_CU)
const totalCu = (b: Board) => b.copperLayers.reduce((s, l) => s + cuOf(b, l), 0)

/** Zwei Lagen: Kern = Platinendicke ohne das Kupfer beider Seiten, FR4 mit εr 4,5. */
function twoLayer(b: Board): Dielectric[] {
  return [{ kind: 'core', material: 'FR4', h: +Math.max(0.05, b.thickness - totalCu(b)).toFixed(4), er: 4.5 }]
}
/** Ohne passenden Tabellenwert: außen je 0,2104 mm Prepreg (εr 4,4), der Rest gleichmäßig auf die inneren Spalte (εr 4,6). */
function estimate(b: Board): Dielectric[] {
  const n = b.copperLayers.length, rest = b.thickness - totalCu(b)
  if (n <= 3) return Array.from({ length: n - 1 }, () => ({ kind: 'core' as const, material: 'FR4', h: +Math.max(0.05, rest / (n - 1)).toFixed(4), er: 4.5 }))
  const inner = Math.max(0.05, (rest - 2 * 0.2104) / (n - 3))
  return Array.from({ length: n - 1 }, (_, i) => i === 0 || i === n - 2 ? pp('7628', 0.2104, 4.4) : { kind: 'core' as const, material: 'Kern', h: +inner.toFixed(4), er: 4.6 })
}

/**
 * Lagenaufbau der Platine: die gespeicherte Wahl, wenn sie zur Lagenzahl passt, sonst ein Standard –
 * 1 Lage: keiner; 2 Lagen: FR4 (geschätzt); 4/6 Lagen mit 1,5–1,7 mm: JLC-Standard (angenommen); sonst geschätzt.
 */
export function stackupOf(b: Board): ResolvedStackup {
  const n = b.copperLayers.length, ref = b.stackup
  if (n <= 1) return { id: 'none', name: 'eine Lage', diel: [], assumed: true, note: 'Bei einer Lage gibt es keine Bezugsfläche.' }
  if (ref) {
    const s = STACKUPS[ref.id]
    if (s && s.layers === n) return { id: s.id, name: s.name, diel: s.id === 'fr4-2l' ? twoLayer(b) : s.diel, assumed: false, note: s.note }
    if (ref.id === 'custom' && ref.diel?.length === n - 1 && ref.diel.every(d => d.h > 0 && d.er >= 1)) return { id: 'custom', name: 'Eigene Werte', diel: ref.diel, assumed: false }
    // aus dem Import: 'kicad', 'altium', 'easyeda', 'eagle', 'pads', 'pcad' tragen ihre Schichten wie 'custom'
    if (ref.diel?.length === n - 1 && ref.diel.every(d => d.h > 0 && d.er >= 1)) return { id: ref.id, name: ({ kicad: 'aus KiCad', altium: 'aus Altium', easyeda: 'aus EasyEDA', eagle: 'aus EAGLE', pads: 'aus PADS', pcad: 'aus P-CAD' } as Record<string, string>)[ref.id] ?? ref.id, diel: ref.diel, assumed: false }
  }
  if (n === 2) return { id: 'fr4-2l', name: STACKUPS['fr4-2l'].name, diel: twoLayer(b), assumed: true, note: 'geschätzt: FR4, εr 4,5' }
  const std = b.thickness >= 1.5 && b.thickness <= 1.7 ? (n === 4 ? 'JLC04161H-7628' : n === 6 ? 'JLC06161H' : '') : ''
  if (std) return { id: std, name: STACKUPS[std].name, diel: STACKUPS[std].diel, assumed: true, note: 'angenommen: JLC-Standard' }
  return { id: 'estimate', name: 'geschätzt', diel: estimate(b), assumed: true, note: `geschätzt für ${n} Lagen und ${String(b.thickness).replace('.', ',')} mm` }
}

/** Tiefe jeder Kupferlage (Mitte des Kupfers) unter der Oberseite in mm, aus dem Lagenaufbau */
export function layerDepths(b: Board, st: ResolvedStackup = stackupOf(b)): number[] {
  const out: number[] = []
  let z = 0
  b.copperLayers.forEach((l, i) => { const t = cuOf(b, l); out.push(z + t / 2); z += t + (st.diel[i]?.h ?? 0) })
  return out
}

// ---------- Rolle einer Kupferlage ----------

const PLANE_ROLE = /^(GND|Versorgung)$/
export interface LayerRole {
  /** Text wie im Lagen-Dialog: „Fläche GND", „Signal", „frei" oder die vorgesehene Rolle */
  role: string
  /** dient als Bezugsfläche (Kupferfläche oder Füllung darauf, oder leer und als GND/Versorgung vorgesehen) */
  plane: boolean
  /** nur vorgesehen, noch nicht angelegt */
  planned: boolean
  /** Leiterbahnen liegen darauf */
  signal: boolean
  /** Netze der Flächen bzw. vorgesehene Rolle */
  what: string
}

/**
 * Was eine Kupferlage ist. Flächen zählen als Kupferfläche (Pour) oder als Füllung ohne Vorgabe (Zone aus KiCad/Altium),
 * aber nicht als Teardrop. Außenlagen gelten immer als Signallagen. names = Lagenstapel (Standard: der der Platine).
 */
export function layerRole(b: Board | null, layer: string, names: string[] = b?.copperLayers ?? [layer]): LayerRole {
  const info = LAYER_INFO[names.length]?.stack[names.indexOf(layer)]
  const plannedPlane = !!info && PLANE_ROLE.test(info) && isInner(layer)
  if (!b) return { role: info ?? 'Signal', plane: plannedPlane, planned: plannedPlane, signal: !plannedPlane, what: info ?? '' }
  const signal = b.tracks.some(t => t.layer === layer)
  if (!isInner(layer)) return { role: info ?? 'Signal', plane: false, planned: false, signal: true, what: '' }
  const nets = [...new Set([...(b.pours ?? []).filter(p => p.layer === layer).map(p => p.net), ...b.zones.filter(z => z.layer === layer && !z.tear).map(z => z.net)])]
  if (nets.length) { const what = nets.map(n => b.nets[n] || 'ohne Netz').join(', '); return { role: 'Fläche ' + what, plane: true, planned: false, signal, what } }
  if (signal) return { role: 'Signal', plane: false, planned: false, signal: true, what: '' }
  return { role: 'frei', plane: plannedPlane, planned: plannedPlane, signal: false, what: plannedPlane ? info! : '' }
}
export const isPlane = (b: Board, layer: string) => layerRole(b, layer).plane

// ---------- Geometrie einer Leiterbahn für den Impedanzrechner ----------

export type LineGeometry =
  | ({ kind: 'micro'; ref: string; planned: boolean; warn?: string; twoLayer?: boolean } & Extract<LineGeom, { kind: 'micro' }>)
  | ({ kind: 'strip'; refs: [string, string]; planned: boolean; warn?: string } & Extract<LineGeom, { kind: 'strip' }>)
  | { kind: 'plane'; what: string; planned: boolean }
  | { kind: 'none'; why: string }

const mmDe = (v: number) => String(+v.toFixed(2)).replace('.', ',')
/** Auf der Lage liegt schon eine Kupferfläche oder Füllung (Teardrops zählen nicht) – für „vorgesehen" bei der Gegenseite. */
const hasFill = (b: Board, l: string) => (b.pours ?? []).some(p => p.layer === l) || b.zones.some(z => z.layer === l && !z.tear)
/** Anteil der Platine (umschließendes Rechteck), den Kupferflächen auf der Lage bedecken; undefined = keine gefüllte Fläche vorhanden */
function fillShare(b: Board, l: string): number | undefined {
  const Z = b.zones.filter(z => z.layer === l && !z.tear && z.polys.length), A = (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY)
  if (!Z.length || !(A > 0)) return undefined
  return Z.reduce((s, z) => s + z.polys.reduce((q, p, i) => q + Math.abs(polyArea(p)) - (z.holes?.[i] ?? []).reduce((h, x) => h + Math.abs(polyArea(x)), 0), 0), 0) / A
}
/** Außenlage, auf der auch eine Massefläche liegt */
const groundBeside = (b: Board, layer: string) => !isInner(layer) && b.zones.some(z => z.layer === layer && !z.tear && isGround(b.nets[z.net] ?? ''))
/** Hinweise, die am Wert zweifeln lassen: kleine Bezugsfläche, Masse neben der Bahn */
function doubts(b: Board, layer: string, refs: string[]): string | undefined {
  const out = refs.flatMap(r => { const s = fillShare(b, r); return s !== undefined && s < 0.5 ? [`Die Fläche auf ${lname(r)} bedeckt nur ${Math.round(s * 100)} % der Platine – der Wert gilt nur für Bahnen direkt darüber.`] : [] })
  if (groundBeside(b, layer)) out.push(`Auf dieser Lage liegt auch Masse. Ihren freien Abstand zur Bahn angeben („Masse daneben"), sonst ist der Wert zu hoch${b.copperLayers.length === 2 ? ' – auf 2 Lagen um bis zu 70 %' : ''}.`)
  return out.join(' ') || undefined
}
const joinWarn = (...w: (string | undefined)[]) => w.filter(Boolean).join(' ') || undefined
const lname = (l: string) => l === 'F.Cu' ? 'Kupfer oben' : l === 'B.Cu' ? 'Kupfer unten' : 'Kupfer innen ' + l.replace(/\D/g, '')

/** Herkunft der Maße für die Impedanzrechnung (Basis.inputs) */
function lineInputs(b: Board, st: ResolvedStackup, layer: string, value: string, planned?: string): Input[] {
  const known = STACKUPS[st.id], t = cuOf(b, layer)
  return [
    { name: 'Lagenaufbau', value, trust: st.assumed ? 'geschaetzt' : known ? 'richtwert' : st.id === 'custom' ? 'eingabe' : 'platine', source: known ? `${st.name}, ${known.source} (${known.checked})` : st.name, ask: st.assumed ? 'Mit welchem Lagenaufbau wird die Platine bestellt?' : undefined },
    ...(planned ? [{ name: 'Bezugsfläche', value: `${planned}, noch nicht angelegt`, trust: 'geschaetzt' as const, ask: 'Ist dort eine durchgehende Massefläche vorgesehen?' }] : []),
    { name: 'Kupferdicke', value: `${um(t)} µm`, trust: b.copperThickness[layer] === undefined ? 'geschaetzt' : 'platine' },
    { name: 'Ätzprofil', value: `Bahn oben ${um(t * ETCH_RATIO)} µm schmaler`, trust: 'richtwert', source: 'Impedanzrechner jlcpcb.com (12/2026): 0,5 mil bei 1,6 mil Kupfer' },
    ...(groundBeside(b, layer) ? [{ name: 'Masse daneben', value: '', trust: 'fehlt' as const, ask: 'Auf dieser Lage liegt auch Masse: Wie groß ist ihr freier Abstand zur Bahn? Ohne Angabe ist der Wert zu hoch.' }] : []),
    ...(isInner(layer) ? [] : [{ name: 'Lötstopplack', value: `${um(SOLDERMASK.c1)} µm neben, ${um(SOLDERMASK.c2)} µm auf der Bahn, εr ${String(SOLDERMASK.er).replace('.', ',')}`, trust: 'richtwert' as const, source: 'jlcpcb.com/impedance (12/2026)' }]),
  ]
}
const um = (v: number) => (v * 1000).toFixed(1).replace('.', ',').replace(/,0$/, '')
const mm4 = (v: number) => String(+v.toFixed(4)).replace('.', ',')
const erDe = (v: number) => String(+v.toFixed(2)).replace('.', ',')

/**
 * Leitungsart und Maße für eine Bahn auf dieser Lage: von der Lage nach oben und unten bis zur nächsten Fläche.
 * h = Summe der Dielektrika plus Kupfer der Lagen dazwischen; εr = Σh/Σ(h/εr) über die durchlaufenen Dielektrika.
 * Die Kupferdicke kommt immer aus board.copperThickness. Außenlagen bekommen Lötstopplack, alle Bahnen das übliche Ätzprofil;
 * eine Innenbahn mit nur einer Fläche bekommt das Dielektrikum der anderen Seite bis zur Außenseite (cover).
 */
export function lineGeometry(b: Board, layer: string, st: ResolvedStackup = stackupOf(b)): LineGeometry {
  const L = b.copperLayers, i = L.indexOf(layer), n = L.length
  if (i < 0) return { kind: 'none', why: `Lage ${layer} gibt es nicht.` }
  if (n <= 1) return { kind: 'none', why: 'Bei einer Lage gibt es keine Bezugsfläche – Impedanz lässt sich nicht führen.' }
  const roles = L.map(l => layerRole(b, l))
  const own = roles[i]
  if (own.plane && !own.signal) return { kind: 'plane', what: own.what, planned: own.planned }
  const t = cuOf(b, layer), etch = t * ETCH_RATIO
  const outer = (h: number, er: number, ref: string, planned: boolean) => ({ kind: 'micro' as const, h, er, t, etch, mask: SOLDERMASK, ref, planned, src: lineInputs(b, st, layer, `${mm4(h)} mm bis ${lname(ref)}, εr ${erDe(er)}`, planned ? lname(ref) : undefined) })
  // von Lage i in Richtung dir bis zur nächsten Fläche: Höhe, εr und welche Lage
  const walk = (dir: 1 | -1) => {
    let h = 0, dh = 0, he = 0
    for (let j = i + dir; j >= 0 && j < n; j += dir) {
      const d = st.diel[dir > 0 ? j - 1 : j]
      if (!d) return null
      h += d.h; dh += d.h; he += d.h / d.er
      if (roles[j].plane) return { h, dh, he, er: dh / he, ref: L[j], planned: roles[j].planned, direct: Math.abs(j - i) === 1 }
      h += cuOf(b, L[j]) // Kupfer dazwischen zählt zur Höhe, nicht zum εr
    }
    return null
  }
  if (n === 2) {
    const d = st.diel[0], other = L[1 - i]
    return { ...outer(d.h, d.er, other, !hasFill(b, other)), twoLayer: true, warn: joinWarn(`Auf 2 Lagen liegt die Gegenseite ${mmDe(d.h)} mm tiefer – für geführte Impedanz 4 Lagen wählen.`, doubts(b, layer, [other])) }
  }
  const up = walk(-1), down = walk(1)
  if (i === 0 || i === n - 1) {
    const r = i === 0 ? down : up
    if (!r) {
      // keine Fläche im Stapel: die Gegenseite als Bezug (wie bei 2 Lagen)
      let dh = 0, he = 0, cu = 0
      for (const d of st.diel) { dh += d.h; he += d.h / d.er }
      for (const l of L.slice(1, -1)) cu += cuOf(b, l)
      // Kupfer dazwischen zählt zur Höhe, nicht zum εr (wie in walk)
      return { ...outer(dh + cu, dh / he, L[n - 1 - i], !hasFill(b, L[n - 1 - i])), warn: 'Im Stapel liegt keine Fläche – Bezug ist die Gegenseite, das ergibt sehr breite Bahnen.' }
    }
    return { ...outer(r.h, r.er, r.ref, r.planned), warn: joinWarn(r.direct ? undefined : `Unter dieser Lage liegt keine Fläche – Bezug ist erst ${lname(r.ref)}.`, doubts(b, layer, [r.ref])) }
  }
  if (up && down) {
    const er = (up.dh + down.dh) / (up.he + down.he)
    const pl = [up, down].filter(x => x.planned).map(x => lname(x.ref)).join(' und ')
    return { kind: 'strip', h1: up.h, h2: down.h, er, er1: up.er, er2: down.er, base: st.diel[i - 1]?.kind === 'core' && st.diel[i]?.kind !== 'core' ? 1 : 2, t, etch, refs: [up.ref, down.ref], planned: up.planned || down.planned,
      src: lineInputs(b, st, layer, `${mm4(up.h)} mm nach oben (εr ${erDe(up.er)}), ${mm4(down.h)} mm nach unten (εr ${erDe(down.er)})`, pl || undefined), warn: joinWarn(up.direct && down.direct ? undefined : 'Nicht beide Nachbarlagen sind Flächen – gerechnet bis zur nächsten Fläche.', doubts(b, layer, [up.ref, down.ref])) }
  }
  const r = up ?? down
  if (r) {
    // Dielektrikum der anderen Seite bis zur Außenseite der Platine
    let dh = 0, he = 0, cu = 0
    for (let j = i; r === up ? j < n - 1 : j > 0; j += r === up ? 1 : -1) { const d = st.diel[r === up ? j : j - 1]; dh += d.h; he += d.h / d.er; cu += j === i ? 0 : cuOf(b, L[j]) }
    return { kind: 'micro', h: r.h, er: r.er, t, etch, cover: { h: dh + cu, er: dh / he }, ref: r.ref, planned: r.planned, src: lineInputs(b, st, layer, `${mm4(r.h)} mm bis ${lname(r.ref)}, εr ${erDe(r.er)}`, r.planned ? lname(r.ref) : undefined), warn: 'Nur auf einer Seite liegt eine Fläche – als eingebettete Bahn über einer Fläche gerechnet. Kupfer auf der anderen Seite ist nicht berücksichtigt und senkt den Wert.' }
  }
  return { kind: 'none', why: 'Ober- und unterhalb dieser Lage liegt keine Fläche – ohne Bezugsfläche lässt sich die Impedanz nicht führen.' }
}

// ---------- Aufbau wählen ----------

/**
 * Lagenaufbau setzen (ein Rückgängig-Schritt): speichert die Wahl und setzt das Innenkupfer auf den Tabellenwert.
 * Außenkupfer wird nur angepasst, wenn es 1 oz (35 µm) ist – 2-oz-Platinen bleiben, sonst änderten sich Fertigungsprofil und Preis.
 */
export function setStackup(b: Board, id: string, diel?: Dielectric[]): { board: Board; changes: string[] } {
  const n = b.copperLayers.length
  if (id === 'custom') {
    if (!diel || diel.length !== n - 1 || !diel.every(d => d.h > 0 && d.er >= 1)) throw new Error(`Eigene Werte brauchen ${n - 1} Schichten mit Dicke und εr.`)
    return { board: { ...b, stackup: { id, diel } }, changes: [`Lagenaufbau: eigene Werte (${diel.map(d => mmDe(d.h) + ' mm').join(' / ')})`] }
  }
  const s = STACKUPS[id]
  if (!s) throw new Error(`Lagenaufbau ${id} gibt es nicht. Vorhanden: ${Object.keys(STACKUPS).join(', ')}`)
  if (s.layers !== n) throw new Error(`${id} ist für ${s.layers} Lagen, die Platine hat ${n}.`)
  const ct = { ...b.copperThickness }, changes: string[] = [`Lagenaufbau ${s.name}`]
  if (s.cuInner !== undefined) for (const l of b.copperLayers.filter(isInner)) {
    const old = cuOf(b, l)
    if (Math.abs(old - s.cuInner) > 1e-6) { ct[l] = s.cuInner; changes.push(`Innenkupfer ${lname(l).replace('Kupfer innen', 'innen')} ${um(old)} → ${um(s.cuInner)} µm`) }
  }
  for (const l of [b.copperLayers[0], b.copperLayers[n - 1]]) {
    const old = cuOf(b, l)
    if (Math.abs(old - s.cuOuter) < 1e-6) continue
    if (Math.abs(old - OUTER_CU) < 1e-6) { ct[l] = s.cuOuter; changes.push(`Außenkupfer ${um(old)} → ${um(s.cuOuter)} µm`) }
    else if (!changes.some(c => c.startsWith('Außenkupfer'))) changes.push(`Außenkupfer ${um(old)} µm bleibt – die JLC-Tabelle gilt für 1 oz, Breiten sind Näherung`)
  }
  // gleiche Meldungen für mehrere Innenlagen zusammenfassen
  const inner = changes.filter(c => c.startsWith('Innenkupfer'))
  const merged = inner.length > 1 && new Set(inner.map(c => c.replace(/^Innenkupfer innen \d+ /, ''))).size === 1 ? [`Innenkupfer ${inner[0].replace(/^Innenkupfer innen \d+ /, '')}`] : inner
  return { board: { ...b, stackup: { id: s.id }, copperThickness: ct }, changes: [changes[0], ...merged, ...changes.filter(c => c.startsWith('Außenkupfer'))] }
}

/** Kurztext einer Schicht für die Anzeige, z. B. „Prepreg 7628 · 0,21 mm · εr 4,4". */
export const dielText = (d: Dielectric) => `${d.kind === 'core' ? 'Kern' : 'Prepreg'}${d.material && d.material !== 'Kern' ? ' ' + d.material : ''} · ${mmDe(d.h)} mm · εr ${String(+d.er.toFixed(2)).replace('.', ',')}`

/**
 * Hinweis für die Bestellampel: Sind auf 4/6 Lagen Breiten für Impedanz gerechnet (Paar mit Breite, Klasse „Impedanz …"
 * oder „Paar …", oder ein gewählter Aufbau), muss bei JLC genau dieser Aufbau gewählt werden – sonst baut JLC den
 * Standard (7628) und die Breiten stimmen nicht.
 */
export function impedanceOrderHint(b: Board, rules: DesignRules): { level: 'info'; title: string; detail: string; go: 'layout' } | null {
  const n = b.copperLayers.length
  if (n !== 4 && n !== 6) return null
  const used = !!b.stackup || (rules.diffPairs ?? []).some(p => p.width) || rules.classes.some(c => /^(Impedanz|Paar)\b/i.test(c.name))
  if (!used) return null
  const st = stackupOf(b)
  if (st.id.startsWith('JLC')) return { level: 'info', title: `Lagenaufbau ${st.name}`, detail: `Lagenaufbau beim Bestellen: ${st.name} wählen und Impedanzkontrolle ankreuzen – die Breiten sind dafür gerechnet.${st.assumed ? ' (Angenommen, weil kein Aufbau gewählt ist – im Rechner unter Impedanz festlegen.)' : ''}`, go: 'layout' }
  return { level: 'info', title: 'Lagenaufbau', detail: `Die Breiten sind für einen ${st.assumed ? 'geschätzten' : 'eigenen'} Aufbau gerechnet (${st.name}). Für Impedanzkontrolle beim Hersteller genau diesen Aufbau bestellen oder im Rechner einen JLC-Aufbau wählen.`, go: 'layout' }
}
