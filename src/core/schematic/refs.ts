// Angaben im Projekt, die ein Bauteil oder Netz nur beim Namen nennen, beim Umbenennen nachziehen: Freigaben, hingenommene
// Punkte, Eingaben (Leistungen, Ströme, Kühlkörper, Schalter), Lasten des Prüfstands, Häkchen der Inbetriebnahme. Alles auf
// einmal und nicht der Reihe nach, sonst würde beim Tausch (R7 → R1, R1 → R2) aus R7 am Ende R2.
import type { Board } from '../model'
import { waiverKey } from '../review/waivers'

/** alter → neuer Name, getrennt nach Bauteilen und Netzen */
export interface RefMap { refs: Map<string, string>; nets: Map<string, string> }
export const inverse = (m: RefMap): RefMap => ({ refs: new Map([...m.refs].map(([a, b]) => [b, a])), nets: new Map([...m.nets].map(([a, b]) => [b, a])) })

/** Ersetzt ganze Namen in einem Text („R1 zu 96 % ausgelastet", „pol:R1", „J1.2"); Netze zuerst, weil sie Bezeichner enthalten können */
export function textRenamer(m: RefMap): (t: string) => string {
  const all = new Map([...m.refs, ...m.nets]); if (!all.size) return t => t
  const alt = [...all.keys()].filter(Boolean).sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alt})(?![\\p{L}\\p{N}_])`, 'gu')
  // „ESP32-C3" ist ein Typname und nicht der Kondensator C3; „R1-R4" nennt dagegen zwei Bauteile
  const inName = (t: string, at: number, ref: string) => { const w = /([\p{L}\p{N}]+)-$/u.exec(t.slice(Math.max(0, at - 24), at))?.[1]; return !!w && !/^[A-Z]{1,2}\d+$/.test(w) && w.replace(/\d+$/, '') !== ref.replace(/\d+$/, '') }
  return t => t.replace(re, (x, at: number) => !m.nets.has(x) && inName(t, at, x) ? x : all.get(x) ?? x)
}
const keys = <T,>(o: Record<string, T>, f: (k: string) => string): Record<string, T> => Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v]))
const ofRef = (m: RefMap) => (k: string) => m.refs.get(k) ?? k, ofNet = (m: RefMap) => (k: string) => m.nets.get(k) ?? k
/** „R1" oder „J1.A4" (Bauteil mit Pad) */
const ofPin = (m: RefMap) => (k: string) => { const i = k.indexOf('.'); return i < 0 ? ofRef(m)(k) : ofRef(m)(k.slice(0, i)) + k.slice(i) }

export const renameByRef = <T,>(o: Record<string, T>, m: RefMap): Record<string, T> => keys(o, ofRef(m))
/** Ströme je Netz: Schlüssel ist das Netz, die Anschlüsse darin nennen Bauteile */
export const renameTerms = <T extends { ref: string }>(o: Record<string, T[]>, m: RefMap): Record<string, T[]> =>
  Object.fromEntries(Object.entries(o).map(([k, l]) => [ofNet(m)(k), Array.isArray(l) ? l.map(t => t && typeof t.ref === 'string' ? { ...t, ref: ofRef(m)(t.ref) } : t) : l]))
/** Einstellungen der Schaltungssimulation (circuit/build.ts, CircuitConfig) */
export function renameSim<C extends object>(cfg: C, m: RefMap): C {
  const c = cfg as Record<string, unknown>, isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
  const out: Record<string, unknown> = { ...c }
  if (isObj(c.ext)) out.ext = keys(c.ext, ofNet(m))
  for (const k of ['pins', 'gpio', 'connPins', 'closed', 'flip', 'pinmap']) if (isObj(c[k])) out[k] = keys(c[k] as Record<string, unknown>, ofPin(m))
  if (typeof c.gnd === 'string') out.gnd = ofNet(m)(c.gnd)
  if (typeof c.fwRef === 'string') out.fwRef = m.refs.get(c.fwRef) ?? c.fwRef
  return out as C
}
/** Gespeicherte Eingaben (Texte mit JSON, siehe renderer/boardInputs.ts); Firmware-Quelltext bleibt, wie er ist */
export function renameInputs(v: Record<string, string>, m: RefMap): Record<string, string> {
  return Object.fromEntries(Object.entries(v).map(([k, t]) => {
    try {
      const o = JSON.parse(t); if (!o || typeof o !== 'object' || Array.isArray(o)) return [k, t]
      if (/^(power|sinks)(\.|$)/.test(k)) return [k, JSON.stringify(renameByRef(o, m))]
      if (/^current(\.|$)/.test(k)) return [k, JSON.stringify(renameTerms(o, m))]
      if (k === 'sim') return [k, JSON.stringify(renameSim(o, m))]
    } catch { /* unlesbar: unverändert lassen */ }
    return [k, t]
  }))
}

/** Alle benannten Angaben der Platine nachziehen (Bauteile, Netze und Schaltplan selbst ändert der Aufrufer) */
export function renameMentions(b: Board, m: RefMap): Board {
  if (!m.refs.size && !m.nets.size) return b
  const text = textRenamer(m), out: Board = { ...b }
  if (b.waivers) out.waivers = b.waivers.map(w => {
    const n = { ...w, title: text(w.title), reason: text(w.reason), ...(w.area === 'dfm' ? { kind: text(w.kind) } : {}), ...(w.objs ? { objs: w.objs.map(text).sort() } : {}) }
    return w.objs?.length ? { ...n, key: waiverKey({ ...n, severity: 'warn' }) } : n
  })
  // Der Fingerabdruck enthält die Bezeichner: Nach dem Umbenennen sind diese Fragen wieder offen, das Urteil bleibt als Vorlage lesbar
  const ofJudged = (j: NonNullable<Board['judged']>[number]): typeof j => ({ ...j, id: text(j.id), reason: text(j.reason), refs: j.refs.map(text), ...(j.lines ? { lines: j.lines.map(l => ({ ...l, key: text(l.key), text: text(l.text), why: text(l.why), ...(l.place ? { place: text(l.place) } : {}), ...(l.is ? { is: text(l.is) } : {}), ...(l.earlier ? { earlier: l.earlier.map(e => ({ ...e, text: text(e.text) })) } : {}) })) } : {}), ...(j.against?.places ? { against: { ...j.against, places: j.against.places.map(text) } } : {}), ...(j.bare ? { bare: { ...(j.bare.l ? { l: j.bare.l.map(text) } : {}), ...(j.bare.m ? { m: j.bare.m.map(text) } : {}) } } : {}), ...(j.past ? { past: j.past.map(ofJudged) } : {}) })
  if (b.judged) out.judged = b.judged.map(ofJudged)
  if (b.settled) out.settled = b.settled.map(s => ({ ...s, key: text(s.key), ...(s.text ? { text: text(s.text) } : {}), ...(s.of ? { of: text(s.of) } : {}), ...(s.note ? { note: text(s.note) } : {}) }))
  // Angaben an Steckern und Teilen: „#U1“ ist ein Teil, sonst ein Netz, mit „=“ die ganze Schiene, mit „>“ der Ladestrom
  if (b.plugs) out.plugs = keys(b.plugs, k => k.startsWith('#') ? '#' + ofRef(m)(k.slice(1)) : (/^[=>]/.exec(k)?.[0] ?? '') + ofNet(m)(k.replace(/^[=>]/, '')))
  if (b.inputs) out.inputs = { ...b.inputs, v: renameInputs(b.inputs.v, m) }
  if (b.bench) out.bench = {
    ...b.bench, ...(b.bench.sources ? { sources: keys(b.bench.sources, ofNet(m)) } : {}),
    ...(b.bench.loads ? { loads: b.bench.loads.map(l => ({ ...l, net: ofNet(m)(l.net), ...(l.ref ? { ref: ofRef(m)(l.ref) } : {}) })) } : {})
  }
  if (b.bringup) out.bringup = { ...b.bringup, status: keys(b.bringup.status, text), ...(b.bringup.notes ? { notes: keys(b.bringup.notes, text) } : {}) }
  return out
}
