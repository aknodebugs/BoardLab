// Womit eine Leistungsplatine beurteilbar wird: Zu jedem ungeprüften Leistungsteil steht fest, welche Angabe an welchem Netz fehlt.
// Ein Strom oder eine Spannung klärt oft ein Dutzend Teile, deshalb zuerst die Netze mit den meisten. So reichen wenige Antworten des Nutzers.
import { isPin } from '../model'
import { isConnector } from '../design/place'
import type { LimitCheck, LimitCtx } from '../review/derating'

/** Ab dieser Grenze (V) ist ein Halbleiter für hohe Spannung gedacht (Richtwert): Ohne bekannte Netzspannung bleibt offen, ob Teil und Abstände reichen */
export const HIGH_RATING = 200
const CONTROL = /^(G|GATE|B|BASE|EN\w*|FB\w*|SS|COMP|RT|BOOT|BST|CB|SENSE|ADJ|PG|PGOOD|MODE|SYNC|GND|AGND|PGND|EP|EPAD)\d?$/
const SHOWN = 5
/** Höchstens fünf Netze, wichtigstes zuerst; leer, wenn sich nichts am Netz eintragen lässt */
export function askFor(c: LimitCtx, open: readonly Pick<LimitCheck, 'ref' | 'missing'>[]): string[] {
  const need = { a: new Map<number, Set<string>>(), v: new Map<number, Set<string>>() }, types = new Map<string, number>()
  for (const x of open) {
    const f = c.parts.find(p => p.ref === x.ref), kind = /Strom/.test(x.missing ?? '') ? 'a' : /pannung/.test(x.missing ?? '') ? 'v' : undefined; if (!f) continue
    if (!kind) { if (/Grenzwert|Sättigungsstrom|Dropout/.test(x.missing ?? '')) types.set(f.value, (types.get(f.value) ?? 0) + 1); continue }
    const roles = c.roles(f)
    for (const n of new Set(f.pads.filter(p => isPin(p) && p.net > 0 && !CONTROL.test((roles.get(p.num) || p.num).toUpperCase())).map(p => p.net))) {
      if (c.gnd(n) || (kind === 'a' ? c.amps(n) : c.v(n)) !== undefined) continue
      const s = need[kind].get(n) ?? new Set(); s.add(x.ref); need[kind].set(n, s)
    }
  }
  // Ein Netz an der Klemme kennt der Nutzer am ehesten, und von dort leitet sich das meiste ab
  const rate = (n: number, s: Set<string>) => s.size * (c.on(n).some(q => isConnector(q.f)) ? 2 : 1), top = (m: Map<number, Set<string>>) => [...m].sort((a, b) => rate(b[0], b[1]) - rate(a[0], a[1]))
  const a = top(need.a), v = top(need.v), na = Math.min(a.length, Math.max(SHOWN - Math.min(v.length, 2), 3)), names = (l: [number, Set<string>][]) => l.map(([n]) => c.name(n)).join(', ')
  return [
    ...(na ? [`Strom auf ${names(a.slice(0, na))}`] : []), ...(v.length && na < SHOWN ? [`Spannung an ${names(v.slice(0, SHOWN - na))}`] : []),
    ...(types.size && !a.length && !v.length ? [`Grenzwerte aus dem Datenblatt zu ${[...types].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t]) => t).join(', ')}`] : [])
  ]
}
