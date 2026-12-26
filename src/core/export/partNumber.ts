// LCSC-Nummer ohne Netz beurteilen: Die eingebaute Liste (partMeta.gen.ts) kennt die Teile der Bausteine mit Herstellernummer. Daraus
// lässt sich lesen, ob Nummer und Wert zusammengehören. Eine Nummer, die dort fehlt, ist „nicht geprüft" – nie stillschweigend richtig.
import { parseFarad, parseHenry, partOhm } from '../circuit/values'
import { PART_META } from '../design/partMeta.gen'
import type { Footprint } from '../model'
import { lcscOf } from './jlc'

/** Nummern aus Bausteinen älterer Versionen, die heute eine andere haben; Herstellernummer aus dem JLC-Sortiment vom 03.12.2026 bzw. dem Baustein buck5v */
const FORMER: Record<string, string> = { C440198: 'GRM21BR61H106KE43L', C780769: 'AP63203WU' }
export interface NumberCheck { /** kein Eintrag = keine Nummer */ state: 'passt' | 'unbekannt' | 'falsch'; code: string; text: string }

/** Widerstand aus der Herstellernummer: „0603WAF1502T5E" = 150 · 10², „…510KT5E" = 510 · 0,01, „RC0603FR-0715KL" */
export function ohmOfMpn(mpn: string): number | undefined {
  let m = /^\d{4}W[A-Z\d]{2}(\d{3})([\dJKL])T/.exec(mpn); if (m) return +m[1] * (m[2] === 'J' ? 0.1 : m[2] === 'K' ? 0.01 : m[2] === 'L' ? 0.001 : 10 ** +m[2])
  m = /^RC\d{4}[A-Z]{2}-\d{2}([\dRKM]+)L$/.exec(mpn); return m ? partOhm(m[1]) : undefined
}
/** Kapazität aus der Herstellernummer: dreistelliger Code in pF an der üblichen Stelle */
export function faradOfMpn(mpn: string): number | undefined {
  const m = /^CL\d\d[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^\d{4}(?:B|CG|X|F|N)(\d\d)(\d)[A-Z]\d{3}/.exec(mpn) ?? /^GRM\w{6}[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^(?:CC|C)\d{4}.*?(\d\d)(\d)$/.exec(mpn)
  return m ? +m[1] * 10 ** (+m[2] - 12) : undefined
}
/** Induktivität aus der Herstellernummer: „CKCS5040-4.7uH/M“, „FNR4030S2R2MT“ */
export function henryOfMpn(mpn: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)UH/i.exec(mpn); if (m) return +m[1] * 1e-6
  const r = /[-S](\d+)R(\d)(?=[-M]|$)/.exec(mpn); return r ? +`${r[1]}.${r[2]}` * 1e-6 : undefined
}
/** Bezeichner, hinter denen sicher kein Widerstand oder Kondensator steckt; alles andere (RPA1, JP1 …) bleibt offen */
const OTHER = /^(?:U|IC|Q|D|LED|J|K|L|SW|Y|X)$/
const near = (a: number, b: number) => Math.abs(a - b) <= 0.011 * Math.max(Math.abs(a), Math.abs(b))
const pre = (ref: string) => /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? ''
const bare = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')

export function checkNumber(f: Pick<Footprint, 'ref' | 'value' | 'props'>): NumberCheck | undefined {
  const code = lcscOf(f.props); if (!code) return undefined
  const mpn = (PART_META[code]?.mpn ?? FORMER[code])?.toUpperCase()
  if (!mpn) return { state: 'unbekannt', code, text: `${f.ref} (${code})` }
  const p = pre(f.ref), r = ohmOfMpn(mpn), c = faradOfMpn(mpn), l = henryOfMpn(mpn), no = (what: string): NumberCheck => ({ state: 'falsch', code, text: `${f.ref} soll ${f.value} sein, ${code} ist ${what} (${mpn})` })
  if (r !== undefined && c === undefined) { const want = p === 'R' ? partOhm(f.value) : undefined; return p === 'C' || OTHER.test(p) ? no('ein Widerstand') : want !== undefined && !near(want, r) ? no('ein anderer Wert') : { state: 'passt', code, text: '' } }
  if (c !== undefined) { const want = p === 'C' ? parseFarad(f.value) : undefined; return p === 'R' || OTHER.test(p) ? no('ein Kondensator') : want !== undefined && !near(want, c) ? no('ein anderer Wert') : { state: 'passt', code, text: '' } }
  if (l !== undefined && p === 'L') { const want = parseHenry(f.value); return want !== undefined && !near(want, l) ? no('ein anderer Wert') : { state: 'passt', code, text: '' } }
  // Halbleiter: Steht im Wert ein Typ, muss die Herstellernummer mit ihm anfangen (Gehäuse- und Rollenkürzel am Ende dürfen abweichen)
  const want = bare(f.value.split(/[\s/,(]/)[0]), have = bare(mpn)
  if (/^(?:U|Q|D|IC)$/.test(p) && /^(?=.*[A-Z])(?=(?:.*\d){2})[A-Z0-9]{5,}$/.test(want)) { const n = Math.min(want.length, have.length, 7); if (want.slice(0, n) !== have.slice(0, n) && !have.includes(want.slice(0, n)) && !want.includes(have.slice(0, n))) return no('ein anderes Teil') }
  return { state: 'passt', code, text: '' }
}

/** Meint der neue Wert dasselbe Teil („15k" und „15 kΩ")? Dann bleibt die Bestellnummer gültig. */
export function sameMeaning(ref: string, a: string, b: string): boolean {
  if (bare(a) === bare(b)) return true
  const p = pre(ref), num = p === 'R' ? partOhm : p === 'C' ? parseFarad : p === 'L' ? parseHenry : undefined, x = num?.(a), y = num?.(b)
  if (x === undefined || y === undefined || !near(x, y)) return false
  // Zusätze wie Spannung, Toleranz oder Leistung machen ein anderes Teil daraus
  const extra = (t: string) => [...t.toUpperCase().replace(/,/g, '.').matchAll(/\d+(?:\.\d+)?\s*(?:V|%|W)(?![A-Z])/g)].map(m => m[0].replace(/\s/g, '')).sort().join()
  return extra(a) === extra(b)
}
