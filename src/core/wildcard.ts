// Platzhalter in Netz- und Bauteilnamen ohne regulären Ausdruck: „a*a*a*…b" als Ausdruck probiert bei einem langen Namen jede
// Aufteilung durch und hält den Rechner fest. Muster kommen aus fremden Dateien und von der KI.

/** * = beliebig viele, ? = genau ein Zeichen, für den ganzen Namen; Groß und Klein zählen */
export function glob(p: string, s: string): boolean {
  let i = 0, j = 0, star = -1, from = 0
  while (j < s.length) {
    if (p[i] === '*') { star = i++; from = j } else if (i < p.length && (p[i] === '?' || p[i] === s[j])) { i++; j++ } else if (star >= 0) { i = star + 1; j = ++from } else return false
  }
  while (p[i] === '*') i++
  return i === p.length
}
// Zeichen für Zeichen wie der Schalter i eines regulären Ausdrucks: ß bleibt ß, µ (Mikro) und μ (griechisch) sind gleich
const fold = (s: string) => s.replace(/[^\0-\x7f]|[a-z]/g, c => { const u = c.toUpperCase(); return u.length > 1 || (u < '\x80' && c >= '\x80') ? c : u })
export interface Wild { test(s: string): boolean }
/** Muster ohne Rücksicht auf Groß und Klein; `one`: auch ? ist ein Platzhalter, sonst steht es für sich selbst */
export function wild(p: string, one = false): Wild {
  const f = fold(p)
  if (one || !f.includes('?')) return { test: s => glob(f, fold(s)) }
  // Stücke zwischen den Sternen der Reihe nach suchen
  const [head, ...rest] = f.split('*'), tail = rest.pop()
  return { test: s => {
    const t = fold(s); if (tail === undefined) return t === head
    if (!t.startsWith(head) || !t.endsWith(tail) || t.length < head.length + tail.length) return false
    let at = head.length; for (const x of rest) { const i = t.indexOf(x, at); if (i < 0) return false; at = i + x.length }
    return at <= t.length - tail.length
  } }
}
