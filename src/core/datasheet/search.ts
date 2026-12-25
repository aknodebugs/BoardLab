// Volltextsuche im Datenblatt: einfacher Seitenindex, tolerant gegen Groß-/Kleinschreibung, Umlaute, Einheiten und Dezimalkomma;
// ein paar deutsch/englische Fachwörter finden sich gegenseitig. Alles lokal, ohne Modell.
import type { DsPageText } from './types'

const SYN: string[][] = [
  ['spannung', 'voltage'], ['strom', 'current'], ['eingang', 'input'], ['ausgang', 'output'], ['ruhestrom', 'quiescent', 'standby'],
  ['frequenz', 'frequency'], ['schaltfrequenz', 'switching frequency'], ['temperatur', 'temperature'], ['widerstand', 'resistance', 'resistor'],
  ['leistung', 'power'], ['verlustleistung', 'power dissipation'], ['referenz', 'reference'], ['rueckkopplung', 'feedback'], ['versorgung', 'supply'],
  ['grenzwert', 'maximum rating', 'absolute maximum'], ['betriebsbedingung', 'operating condition', 'recommended operating'], ['anschluss', 'pin', 'terminal'],
  ['kondensator', 'capacitor'], ['spule', 'inductor'], ['drossel', 'inductor'], ['masse', 'ground', 'gnd'], ['gehaeuse', 'package'], ['freigabe', 'enable'],
  ['abschaltung', 'shutdown'], ['unterspannung', 'undervoltage', 'uvlo'], ['uebertemperatur', 'thermal shutdown', 'overtemperature'], ['verstaerkung', 'gain'],
  ['rauschen', 'noise'], ['ausschalt', 'turn-off', 'turnoff'], ['einschalt', 'turn-on', 'turnon'], ['steigzeit', 'rise time'], ['fallzeit', 'fall time']
]

/** Text für den Vergleich vereinheitlichen: klein, Umlaute → ae/oe/ue/ss, Akzente weg, µ → u, Ω → ohm, Gedankenstriche → „-“, Dezimalkomma → Punkt, „3,3 V“ → „3.3v“ */
export function norm(s: string): string {
  return s.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[µμ]/g, 'u').replace(/ω|Ω/g, 'ohm').replace(/℃/g, '°c')
    .replace(/[–−—‒­]/g, '-')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s+(?=[a-z°%]|ohm)/g, '$1')
    .replace(/\s+/g, ' ')
}

export interface SearchHit { page: number; score: number; snippets: { text: string; /** Wörter der Anfrage in der Zeile, für die Hervorhebung */ marks: string[] }[] }
export interface PageIndex { pages: { page: number; lines: string[]; nlines: string[]; ntext: string }[] }

export function buildIndex(pages: DsPageText[]): PageIndex {
  return {
    pages: pages.map(p => {
      const lines = p.text.split('\n').filter(l => l.trim())
      const nlines = lines.map(norm)
      return { page: p.page, lines, nlines, ntext: nlines.join(' ') }
    })
  }
}

/** Suchwörter mit Alternativen (Synonyme deutsch/englisch) */
function terms(query: string): string[][] {
  const out: string[][] = []
  const known = (t: string) => SYN.find(g => g[0] === t)
  // Synonyme gelten in beide Richtungen: „voltage“ findet auch „Spannung“; ein Wort kann in mehreren Gruppen stehen (inductor)
  const same = (t: string) => SYN.filter(g => g.includes(t)).flat()
  for (const raw of norm(query).split(/[\s;]+/)) {
    const t = raw.replace(/^[("'„]+|[)"'“,.:]+$/g, '')
    if (t.length < 2) continue
    // Zusammensetzungen wie „Eingangsspannung“ → „Eingang“ + „Spannung“ (beide müssen vorkommen, in beliebiger Reihenfolge)
    const parts = [t]
    for (const g of SYN) {
      const w = g[0]
      if (w.length >= 5 && t.length >= w.length + 5 && t.startsWith(w)) { const rest = t.slice(w.length).replace(/^s/, ''); if (known(rest)) { parts.splice(0, 1, w, rest); break } }
    }
    for (const part of parts) {
      const alts = new Set([part])
      for (const o of same(part)) alts.add(o)
      out.push([...alts])
    }
  }
  return out
}
const count = (hay: string, needle: string) => { let n = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length } return n }

/** Seiten, auf denen alle Suchwörter vorkommen, nach Trefferzahl sortiert; je Seite die besten Zeilen mit einer Zeile Umgebung */
export function search(idx: PageIndex, query: string, max = 20): SearchHit[] {
  const ts = terms(query)
  if (!ts.length) return []
  const hits: SearchHit[] = []
  for (const p of idx.pages) {
    let score = 0, all = true
    for (const alts of ts) { const n = alts.reduce((a, w) => a + count(p.ntext, w), 0); if (!n) { all = false; break } score += 1 + Math.log2(n) }
    if (!all) continue
    // Zeilen bewerten: je Suchwort, das in ihr vorkommt
    const scored = p.nlines.map((l, i) => ({ i, k: ts.filter(alts => alts.some(w => l.includes(w))).length })).filter(x => x.k > 0).sort((a, b) => b.k - a.k || a.i - b.i)
    const used = new Set<number>(), snippets: SearchHit['snippets'] = []
    for (const s of scored) {
      if (snippets.length >= 3) break
      if (used.has(s.i)) continue
      const from = Math.max(0, s.i - 1), to = Math.min(p.lines.length - 1, s.i + 1)
      for (let j = from; j <= to; j++) used.add(j)
      const marks = ts.flatMap(alts => alts.filter(w => p.nlines[s.i].includes(w)))
      snippets.push({ text: p.lines.slice(from, to + 1).join(' ').slice(0, 320), marks: [...new Set(marks)] })
    }
    hits.push({ page: p.page, score: score + (scored[0]?.k ?? 0) * 2, snippets })
  }
  return hits.sort((a, b) => b.score - a.score || a.page - b.page).slice(0, max)
}

/** Suche im gespeicherten Auszug (nur Zitate), wenn das PDF nicht geladen ist: je Seite die Zitate als Zeilen */
export function indexOfQuotes(quotes: { page: number; text: string }[]): PageIndex {
  const by = new Map<number, string[]>()
  for (const q of quotes) { const l = by.get(q.page) ?? []; l.push(q.text); by.set(q.page, l) }
  return buildIndex([...by].sort((a, b) => a[0] - b[0]).map(([page, l]) => ({ page, text: l.join('\n') })))
}
