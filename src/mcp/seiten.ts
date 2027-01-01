// Lange Listen und Texte in Teilen ausgeben, die in eine Antwort passen. Jeder Teil sagt, wie viel es insgesamt gibt und wo es weitergeht: Eine große
// Platine wird sonst still zur Hälfte gelesen.
import { netShown } from '../core/netNames'
import type { Board, Footprint } from '../core/model'
import { isPin } from '../core/model'
import type { CutNote } from './fit'
import { padRoles } from '../core/review/voltages'

/** Zeichen je Teil; der Rest der Antwort (Kopf, Befunde) braucht auch Platz */
export const LIST_ROOM = 30_000, TEXT_ROOM = 20_000
export interface Page<R> { total: number; offset: number; returned: number; items: R[]; /** fehlt, wenn nichts mehr kommt */ next_offset?: number; next?: string }

/** Ganze Liste, wenn sie passt und niemand eine Seite wollte, sonst eine Seite. Nie mehr, als hineinpasst, auch bei großem limit */
export function pageFit<R>(l: R[], a: { limit?: number; offset?: number }, tool: string, room = LIST_ROOM): R[] | Page<R> {
  const asked = a.limit !== undefined || a.offset !== undefined; if (!asked && JSON.stringify(l).length <= room) return l
  const from = a.offset ?? 0, items: R[] = []; let size = 0
  for (const x of l.slice(from, from + (a.limit ?? (asked ? 100 : l.length)))) { size += JSON.stringify(x).length + 1; if (size > room && items.length) break; items.push(x) }
  const end = from + items.length
  return { total: l.length, offset: from, returned: items.length, items, ...(end < l.length ? { next_offset: end, next: `Das sind ${items.length} von ${l.length}. Weiter mit ${tool} und offset ${end}.` } : {}) }
}

/** Wie pageFit, aber immer als Seite: für Listen, zu denen noch ein Hinweis gehört */
export const pageOf = <R>(l: R[], a: { limit?: number; offset?: number }, tool: string, room = LIST_ROOM): Page<R> => pageFit(l, { offset: a.offset ?? 0, limit: a.limit ?? l.length }, tool, room) as Page<R>

/** Schaltungstext zeilenweise in Teilen */
export function textPage(text: string, offset = 0, room = TEXT_ROOM): { circuit: string; circuit_lines?: { total: number; offset: number; returned: number; next_offset?: number; next?: string } } {
  const lines = text.split('\n'), out: string[] = []; if (!offset && text.length <= room) return { circuit: text }
  let size = 0; for (const l of lines.slice(offset)) { size += l.length + 1; if (size > room && out.length) break; out.push(l) }
  const end = offset + out.length
  return { circuit: out.join('\n'), circuit_lines: { total: lines.length, offset, returned: out.length, ...(end < lines.length ? { next_offset: end, next: `Die Schaltung geht weiter: design_review {"brief": true, "offset": ${end}}. Je Bauteil kürzer: design_review {"ref": "U1"}.` } : {}) } }
}

const MAIN = /^(U|IC|Q|T|J|P|CN|K|X|Y|D|VR|M|A)\d/
/** Netzliste einer Baugruppe: jeder Pin mit Netz und allem, was daran hängt, bei Zweipolern mit der anderen Seite */
export function groupNetlist(b: Board, spec: string): { parts: object[]; missing?: string[]; modules?: string[]; shortened?: CutNote[] } {
  const asked = [...new Set(spec.split(/[\s,;]+/).filter(Boolean).map(r => r.toUpperCase()))], refs = asked.slice(0, 6), by = new Map(b.footprints.filter(f => f.ref).map(f => [f.ref.toUpperCase(), f])), missing = refs.filter(r => !by.has(r))
  const on = new Map<number, { f: Footprint; num: string }[]>(); for (const f of b.footprints) if (f.ref) for (const p of f.pads) if (p.net && isPin(p)) (on.get(p.net) ?? on.set(p.net, []).get(p.net)!).push({ f, num: p.num })
  const name = (n: number) => netShown(b, n), PEERS = 40
  const view = (f: Footprint) => {
    const roles = padRoles(b, f), seen = new Map<string, string[]>()
    for (const p of f.pads) if (isPin(p)) { const k = `${p.net}`, t = `${p.num}${roles.get(p.num) && roles.get(p.num) !== p.num ? ` ${roles.get(p.num)}` : ''}`, l = seen.get(k) ?? seen.set(k, []).get(k)!; if (!l.includes(t)) l.push(t) }
    const pins = [...seen].map(([k, l]) => {
      const n = +k; if (!n) return `${l.join(', ')}: offen`
      const rest = (on.get(n) ?? []).filter(q => q.f !== f), one = [...new Set(rest.map(q => { const nets = [...new Set(q.f.pads.filter(p => p.net && isPin(p)).map(p => p.net))], far = nets.length === 2 && !MAIN.test(q.f.ref) ? nets.find(x => x !== n) : undefined; return far ? `${q.f.ref} ${q.f.value} → ${name(far)}` : `${q.f.ref}.${q.num}${MAIN.test(q.f.ref) ? '' : ` ${q.f.value}`}` }))]
      return `${l.join(', ')} an ${name(n)}: ${one.slice(0, PEERS).join(', ') || 'sonst nichts'}${one.length > PEERS ? ` … ${one.length - PEERS} weitere von ${one.length}, vollständig mit list_nets name "${name(n)}"` : ''}`
    })
    return { ref: f.ref, value: f.value, footprint: f.lib.split(':').pop() ?? '', ...(f.dnp ? { dnp: true } : {}), pins }
  }
  return { parts: refs.flatMap(r => by.get(r) ?? []).map(view), ...(missing.length ? { missing, modules: b.footprints.filter(f => MAIN.test(f.ref)).map(f => f.ref).slice(0, 200) } : {}), ...(asked.length > 6 ? { shortened: [{ field: 'parts', total: asked.length, returned: 6, next: `Noch einmal mit ref "${asked.slice(6).join(', ')}", höchstens sechs je Aufruf.` }] } : {}) }
}
