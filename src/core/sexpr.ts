// Minimaler, schneller S-Expression-Parser für KiCad-Dateien.
import { realOf } from './import/number'
export type SExpr = string | SExpr[]

/** end.open: Listen, die am Dateiende noch offen sind (0 = vollständig). Mehr als 0 heißt: Die Datei hört mittendrin auf. */
export function parseSExpr(src: string, end?: { open: number }): SExpr[] {
  const root: SExpr[] = []
  const stack: SExpr[][] = [root]
  const n = src.length
  let i = 0
  while (i < n) {
    const c = src.charCodeAt(i)
    if (c === 40) { // (
      const list: SExpr[] = []
      stack[stack.length - 1].push(list)
      stack.push(list)
      i++
    } else if (c === 41) { // )
      if (stack.length > 1) stack.pop()
      i++
    } else if (c === 34) { // "
      let s = ''
      i++
      let start = i
      while (i < n) {
        const d = src.charCodeAt(i)
        if (d === 92) { // backslash
          s += src.slice(start, i)
          const e = src[i + 1]
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e
          i += 2
          start = i
        } else if (d === 34) break
        else i++
      }
      s += src.slice(start, i)
      i++
      stack[stack.length - 1].push(s)
    } else if (c <= 32) {
      i++
    } else {
      const start = i
      while (i < n) {
        const d = src.charCodeAt(i)
        if (d <= 32 || d === 40 || d === 41) break
        i++
      }
      stack[stack.length - 1].push(src.slice(start, i))
    }
  }
  if (end) end.open = stack.length - 1
  return root
}

export const isList = (e: SExpr | undefined): e is SExpr[] => Array.isArray(e)
export const head = (e: SExpr): string => (Array.isArray(e) && typeof e[0] === 'string' ? e[0] : '')

/** Erstes Kind mit passendem Kopf. */
export function child(e: SExpr[], name: string): SExpr[] | undefined {
  for (let i = 1; i < e.length; i++) {
    const c = e[i]
    if (Array.isArray(c) && c[0] === name) return c
  }
  return undefined
}
export function children(e: SExpr[], name: string): SExpr[][] {
  const out: SExpr[][] = []
  for (let i = 1; i < e.length; i++) {
    const c = e[i]
    if (Array.isArray(c) && c[0] === name) out.push(c)
  }
  return out
}
export const num = (e: SExpr | undefined, d = 0): number => {
  if (typeof e !== 'string') return d
  return realOf(e, d)
}
export const str = (e: SExpr | undefined, d = ''): string => (typeof e === 'string' ? e : d)
/** Hat die Liste ein Wort (Atom) als direktes Kind? */
export const hasAtom = (e: SExpr[], word: string): boolean => e.includes(word)
