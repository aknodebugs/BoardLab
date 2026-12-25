// Netznamen deuten: Masse, Schutzleiter, Netzspannung. Namen aus hierarchischen Schaltplänen („/Netzteil/GND") zählen
// nach ihrem letzten Teil. Alles, was aus Namen schließt (Schaltung, Wärme, EMV, Regelprüfung), nutzt diese eine Stelle.

/** Letzter Teil des Netznamens ohne Blattpfad, in Großbuchstaben */
export const netLeaf = (n: string) => (n.split('/').pop() ?? n).trim().toUpperCase()

/** Masse: GND, AGND, PGND_2, GNDA, GND@1, VSS, VSSA, 0V, MASSE … (0V9 oder PERIPH_3V3 nicht) */
export const GND_RE = /^(?:.*\/)?(?:[ACDPSV]?GND[A-Z]{0,3}\d*(?:[-_ .@][A-Z0-9]+)*|VSS[A-Z]{0,3}\d*(?:[-_ .@][A-Z0-9]+)*|0V(?:[-_ .][A-Z0-9]+)*|MASSE|GROUND|EARTH)$/i
export const isGround = (n: string) => GND_RE.test(n)

/** Zusätze, mit denen ein Leiter hinter Sicherung, Schalter oder Klemme weitergeführt wird (L_OUT, N_F, L1_SW …) */
const SUFFIX = /^(IN|OUT|F|FUSE|FUSED|SW|SWITCHED|LAST|LOAD|GESCHALTET|REL|RELAIS|EIN|AUS|EINGANG|AUSGANG|NACH|VOR|K?\d{1,2})$/
const WORD = /^(MAINS|NETZ|NETZSPANNUNG|VAC|(?:100|110|115|120|127|200|208|220|230|240|277|380|400|415|480)V?(?:AC)?)$/
const PHASE: Record<string, MainsRole> = { L: 'L', LINE: 'L', LIVE: 'L', HOT: 'L', PHASE: 'L', PH: 'L', ACL: 'L', L1: 'L1', L2: 'L2', L3: 'L3', ACL1: 'L1', ACL2: 'L2', ACL3: 'L3', N: 'N', NEUTRAL: 'N', NULLLEITER: 'N', ACN: 'N' }

/** Außenleiter (L unbestimmt, sonst L1–L3), Neutralleiter, Netzseite hinter Gleichrichter oder Widerstand */
export type MainsRole = 'L' | 'L1' | 'L2' | 'L3' | 'N' | 'prim'
/** Netzspannung am Namen: sure = eindeutig (AC_L, 230V_N, MAINS), sonst nur glaubhaft, wenn mehr dafür spricht (L, N, L1_OUT) */
export function mainsName(n: string): { role: MainsRole; sure: boolean } | null {
  const t = netLeaf(n).replace(/([A-Z])'$/, '$1').split(/[-_ .]+/).filter(Boolean)
  if (!t.length) return null
  let role: MainsRole | undefined, word = false, ac = false
  for (const x of t) {
    if (WORD.test(x)) { word = true; continue }
    if (/^AC(IN|OUT)?\d?$|^ACIN\d?$/.test(x)) { ac = true; continue }
    if (!role && x in PHASE) { role = PHASE[x]; if (x.startsWith('AC') || x === 'NEUTRAL' || x === 'NULLLEITER') word = true; continue }
    if (!SUFFIX.test(x)) return null
  }
  if (role) return { role, sure: word || ac }
  return word && t[0] !== undefined && !/^\d/.test(t[0]) ? { role: 'L', sure: true } : word || ac ? { role: 'L', sure: false } : null
}
/** Schutzleiter */
export const isEarthName = (n: string) => /^(PE|PEN|SCHUTZLEITER|PROTECTIVE[-_ ]?EARTH)([-_ .]?(IN|OUT|\d))?$/.test(netLeaf(n))
