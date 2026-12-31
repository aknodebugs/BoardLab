// Eingaben zu einer Platine, die nicht in der Platine selbst stehen (Leistungen, Ströme, Kühlkörper, Schalterstellungen, Firmware).
// Sie gehören zum Inhalt der Platine, nicht zu ihrem Namen: Zwei verschiedene „main.kicad_pcb" dürfen sich keine Werte vererben.
// Gemerkt werden sie auf diesem Rechner und in der Projektdatei; die Firmware nur, wenn der
// Nutzer es anschaltet: Im Quelltext stehen oft Zugangsdaten.
import { emptyConfig } from '@core/circuit/build'
import { alteNummern } from '@core/circuit/gpio'
import { hatInhalt, liesAblage } from '@core/firmware/ablage'
import type { Board, SavedInputs } from '@core/model'
import { pullShared } from './gemerkt'
import { recall } from './store'

const PRE = 'boardlab:inputs:', MAX = 80
/** Je Platine bleiben so viele geöffnete oder gespeicherte Stände und so viele Zwischenstände (die Sicherung hinkt ein paar Änderungen nach) */
const FIRM = 3, INTERIM = 5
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
  return { t: q.t, v, ...(typeof q.g === 'string' && /^[0-9a-z]{2,20}$/.test(q.g) ? { g: q.g } : {}) }
}
/** Eintrag im Speicher: dazu, ob es ein geöffneter oder gespeicherter Stand ist */
type Entry = SavedInputs & { f?: true }
const entry = (t: string | null): Entry | null => { const e = parse(t); return e && (JSON.parse(t!) as Entry).f === true ? { ...e, f: true } : e }
const empty = (t: string | undefined) => t === undefined || /^(\{\}|\[\]|null|"")?$/.test(t)
/** Die Schaltungssimulation gibt jeder Platine ihre Vorgabe mit: Das ist noch keine Eingabe */
const nothing = (k: string, t: string) => empty(t) || k === 'sim' && t === JSON.stringify(emptyConfig())
/** eigener Sketch im Eintrag? Er steht nirgendwo sonst und fällt darum nie weg */
const sketch = (e: SavedInputs) => hatInhalt(liesAblage(e.v.fw))
const entries = (s: Store): [string, Entry][] => { const l: [string, Entry][] = []; for (let i = 0; i < s.length; i++) { const k = s.key(i), e = k?.startsWith(PRE) ? entry(s.getItem(k)) : null; if (e) l.push([k!, e]) } return l.sort((a, c) => c[1].t - a[1].t) }

/**
 * Eingaben für eine geöffnete Platine: der jüngere Stand aus Rechner und Projektdatei. old = nur unter dem gleichen Namen gefunden, bitte prüfen.
 * pins = von Hand zugeordnete Pins einer früheren Version, die es an diesem Controller nicht gibt und die deshalb wegfielen.
 */
export function readInputs(b: Board, s: Store = HERE): { v: Record<string, string>; old: boolean; pins: string[] } {
  const r = gemerkt(b, s)
  try { const cfg = JSON.parse(r.v.sim ?? '') as object | null; if (cfg && typeof cfg === 'object') { const n = alteNummern(b, cfg); if (n.cfg !== cfg) return { v: { ...r.v, sim: JSON.stringify(n.cfg) }, old: r.old, pins: n.weg } } } catch { /* nichts gespeichert oder unlesbar */ }
  return { ...r, pins: [] }
}
function gemerkt(b: Board, s: Store): { v: Record<string, string>; old: boolean } {
  const key = PRE + boardId(b); if (s === HERE) pullShared(key)
  const here = parse(s.getItem(key)), file = cleanInputs(b.inputs)
  if (here || file) {
    // Hat ein anderes Programm die Projektdatei geändert (ein Teil mehr), ist die Kennung neu: Den Sketch findet dann die Herkunft
    const mine = here ?? (file?.g ? entries(s).find(([, e]) => e.g === file.g && sketch(e))?.[1] : undefined)
    return { v: file && (!here || file.t > here.t) ? { ...Object.fromEntries(Object.entries(mine?.v ?? {}).filter(([k]) => LOCAL_ONLY.has(k))), ...file.v } : { ...here!.v }, old: false }
  }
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
/**
 * Merken; ein neuer Zeitstempel nur bei geändertem Inhalt. Die ältesten Platinen fallen aus dem Speicher.
 * trail: Herkunft der Platine. Jede Bauteil-, Wert- oder Netzänderung ergibt eine neue Kennung; ohne die Herkunft zählte jeder
 * Zwischenstand als eigene Platine und verdrängte die anderen.
 */
export function writeInputs(b: Board, v: Record<string, string>, now: number, s: Store = HERE, trail?: { g: string; firm: boolean }): void {
  const id = boardId(b), key = PRE + id, had = entry(s.getItem(key))
  if (!had && Object.entries(v).every(([k, t]) => nothing(k, t))) return
  const g = trail?.g ?? had?.g ?? id, firm = trail?.firm || had?.f, same = had && JSON.stringify(had.v) === JSON.stringify(v)
  if (same && (!trail || had.g === g && had.f === (firm ? true : undefined))) return
  const text = JSON.stringify({ t: same ? had.t : now, v, g, ...(firm ? { f: true } : {}) } satisfies Entry)
  try {
    // Speicher voll: zuerst weichen die ältesten Platinen ohne eigenen Sketch
    try { s.setItem(key, text) } catch { for (const [k] of entries(s).filter(([k, x]) => k !== key && !sketch(x)).slice(5)) s.removeItem(k); s.setItem(key, text) }
    if (had) return
    const all = entries(s), own = all.filter(([, e]) => e.g === g)
    for (const [k] of [...own.filter(([, e]) => e.f).slice(FIRM), ...own.filter(([, e]) => !e.f).slice(INTERIM)]) if (k !== key) s.removeItem(k)
    const boards = [...new Set(all.map(([k, e]) => e.g ?? k))]
    for (const [k, e] of all) if (boards.indexOf(e.g ?? k) >= MAX && !sketch(e)) s.removeItem(k)
  } catch { /* Speicher voll oder gesperrt: beim nächsten Start eben die Vorgabe */ }
}
/** Herkunft der offenen Platine über alle Änderungen hinweg. Der geöffnete und jeder gespeicherte Stand bleiben: Dorthin kommt zurück, wer ohne Speichern schließt. */
export class InputTrail {
  private g = ''; private firm = ''
  constructor(private readonly s: Store = HERE) {}
  open(b: Board) { this.firm = boardId(b); this.g = entry(this.s.getItem(PRE + this.firm))?.g ?? cleanInputs(b.inputs)?.g ?? this.firm }
  write(b: Board, v: Record<string, string>, now: number) { if (!this.g) this.open(b); writeInputs(b, v, now, this.s, { g: this.g, firm: boardId(b) === this.firm }) }
  saved(b: Board) { this.firm = boardId(b); const e = entry(this.s.getItem(PRE + this.firm)); if (e) writeInputs(b, e.v, e.t, this.s, { g: this.g || this.firm, firm: true }) }
}
/** Platine mit ihren Eingaben für die Projektdatei */
export function withInputs(b: Board, s: Store = HERE): Board {
  const here = parse(s.getItem(PRE + boardId(b))); if (!here) return b
  const v = Object.fromEntries(Object.entries(here.v).filter(([k, t]) => (!LOCAL_ONLY.has(k) || k === 'fw' && liesAblage(t).mit) && !empty(t)))
  if (!Object.keys(v).length) { if (!b.inputs) return b; const { inputs: _, ...rest } = b; return rest }
  return { ...b, inputs: { t: here.t, v, ...(here.g ? { g: here.g } : {}) } }
}
