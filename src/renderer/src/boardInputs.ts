// Eingaben zu einer Platine, die nicht in der Platine selbst stehen (Leistungen, Ströme, Kühlkörper, Schalterstellungen, Firmware).
// Sie gehören zum Inhalt der Platine, nicht zu ihrem Namen: Zwei verschiedene „main.kicad_pcb" dürfen sich keine Werte vererben.
// Gemerkt werden sie auf diesem Rechner und – ohne Firmware-Quelltext, darin stehen oft Zugangsdaten – in der Projektdatei.
import type { Board, SavedInputs } from '@core/model'
import { recall } from './store'

const PRE = 'boardlab:inputs:', MAX = 80
/** Felder mit ihrem früheren Schlüssel (dort hing nur der Name an) */
const OLD: [field: string, key: (name: string) => string][] = [
  ['power', n => 'boardlab:power:' + n], ['power.voll', n => `boardlab:power:${n}:volllast`], ['current', n => 'boardlab:current:' + n], ['current.voll', n => `boardlab:current:${n}:volllast`],
  ['sinks', n => 'boardlab:sinks:' + n], ['sim', n => 'boardlab:sim:' + n], ['fw', n => 'boardlab:fw:' + n]
]
const LOCAL_ONLY = new Set(['fw'])
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
/** Speicher dieses Rechners. Ist er gesperrt, wirft schon der Griff nach localStorage: Lesen ergibt dann nichts, Schreiben fängt writeInputs ab */
const HERE: Store = { getItem: recall, setItem: (k, v) => localStorage.setItem(k, v), removeItem: k => localStorage.removeItem(k), key: i => localStorage.key(i), get length() { return localStorage.length } }

/** Kennung aus Bauteilen (Bezeichner, Wert, Bauform) und Netznamen; Verschieben und Verlegen ändern sie nicht */
export function boardId(b: Pick<Board, 'footprints' | 'nets'>): string {
  let h1 = 0x811c9dc5, h2 = 0x1b873593
  const eat = (s: string) => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13) } h1 ^= 0xff; h2 ^= 0x1f }
  for (const s of b.footprints.map(f => `${f.ref}|${f.value}|${f.lib}`).sort()) eat(s)
  for (const n of [...b.nets].sort()) eat(n)
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)
}
const parse = (t: string | null): SavedInputs | null => { try { const x = JSON.parse(t ?? '') as SavedInputs; return cleanInputs(x) } catch { return null } }
/** Nur Zeitstempel und Texte; alles andere aus einer fremden Datei fällt weg */
export function cleanInputs(x: unknown): SavedInputs | null {
  const q = x as SavedInputs | undefined
  if (!q || typeof q !== 'object' || !Number.isFinite(q.t) || !q.v || typeof q.v !== 'object') return null
  const v = Object.fromEntries(Object.entries(q.v).filter(([k, t]) => OLD.some(o => o[0] === k) && typeof t === 'string' && t.length < 2e6))
  return { t: q.t, v }
}
const empty = (t: string | undefined) => t === undefined || /^(\{\}|\[\]|null|"")?$/.test(t)

/** Eingaben für eine geöffnete Platine: der jüngere Stand aus Rechner und Projektdatei. old = nur unter dem gleichen Namen gefunden, bitte prüfen. */
export function readInputs(b: Board, s: Store = HERE): { v: Record<string, string>; old: boolean } {
  const here = parse(s.getItem(PRE + boardId(b))), file = cleanInputs(b.inputs)
  if (here || file) return { v: file && (!here || file.t > here.t) ? { ...Object.fromEntries(Object.entries(here?.v ?? {}).filter(([k]) => LOCAL_ONLY.has(k))), ...file.v } : { ...here!.v }, old: false }
  // Werte früherer Versionen: nur Einträge zu Bauteilen und Netzen, die es hier gibt
  const v: Record<string, string> = {}, refs = new Set(b.footprints.map(f => f.ref)), nets = new Set(b.nets)
  for (const [k, key] of OLD) {
    const t = s.getItem(key(b.name)); if (!t) continue
    if (/^(power|sinks|current)/.test(k)) try {
      const o = Object.fromEntries(Object.entries(JSON.parse(t) as Record<string, unknown>).filter(([n]) => (k.startsWith('current') ? nets : refs).has(n)))
      if (Object.keys(o).length) v[k] = JSON.stringify(o)
    } catch { /* unlesbar */ } else v[k] = t
  }
  return { v, old: Object.entries(v).some(([k, t]) => /^(power|sinks|current)/.test(k) && !empty(t)) }
}
/** Merken; ein neuer Zeitstempel nur bei geändertem Inhalt. Die ältesten Platinen fallen aus dem Speicher. */
export function writeInputs(b: Board, v: Record<string, string>, now: number, s: Store = HERE): void {
  const key = PRE + boardId(b), had = parse(s.getItem(key))
  if (!had && Object.values(v).every(empty)) return
  if (had && JSON.stringify(had.v) === JSON.stringify(v)) return
  try {
    s.setItem(key, JSON.stringify({ t: now, v }))
    if (had) return
    const all: [string, number][] = []
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(PRE)) all.push([k, parse(s.getItem(k))?.t ?? 0]) }
    for (const [k] of all.sort((a, c) => c[1] - a[1]).slice(MAX)) s.removeItem(k)
  } catch { /* Speicher voll oder gesperrt: beim nächsten Start eben die Vorgabe */ }
}
/** Platine mit ihren Eingaben für die Projektdatei */
export function withInputs(b: Board, s: Store = HERE): Board {
  const here = parse(s.getItem(PRE + boardId(b))); if (!here) return b
  const v = Object.fromEntries(Object.entries(here.v).filter(([k, t]) => !LOCAL_ONLY.has(k) && !empty(t)))
  if (!Object.keys(v).length) { if (!b.inputs) return b; const { inputs: _, ...rest } = b; return rest }
  return { ...b, inputs: { t: here.t, v } }
}
