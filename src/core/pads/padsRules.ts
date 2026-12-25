// PADS: Entwurfsregeln aus „RULES_SECTION". Jeder Regelsatz gilt FOR (für) Netze, Netzklassen oder einzelne Verbindungen
// AGAINST (gegen) alles oder eine andere Klasse, auf allen Lagen oder einer. Der Abstand steht darin je Paar von Objektarten.
import type { Board } from '../model'
import { fileRules, type DesignRules, type DiffPair, type NetClass } from '../rules'
import { kid, miscUnit, num, val, type Node, type PadsFile } from './padsFile'

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 3 })
/** Zuerst (MAIN) die Paare, an denen eine Leiterbahn, ein Via oder ein Durchsteckpad beteiligt ist */
const MAIN = 7, CU = ['TRACK_TO_TRACK', 'VIA_TO_TRACK', 'VIA_TO_VIA', 'PAD_TO_TRACK', 'PAD_TO_VIA', 'PAD_TO_PAD', 'SMD_TO_TRACK', 'SMD_TO_VIA', 'SMD_TO_PAD', 'SMD_TO_SMD', 'COPPER_TO_TRACK', 'COPPER_TO_VIA', 'COPPER_TO_PAD', 'COPPER_TO_SMD', 'COPPER_TO_COPPER']
const EDGE = ['OUTLINE_TO_TRACK', 'OUTLINE_TO_VIA', 'OUTLINE_TO_PAD', 'OUTLINE_TO_SMD']

interface RuleSet {
  /** Netze, für die der Satz gilt (undefined = alle), und wogegen */
  nets?: Set<string>; against?: Set<string>
  name: string; other: string; cls: boolean; layer: number
  /** Abstand für die Prüfung: der kleinste für Leiterbahnen, Vias und Durchsteckpads. Der Wert zwischen zwei SMD-Pads ist oft
   *  viel kleiner; als Grundregel gälten damit auch zu enge Leiterbahnen als in Ordnung. low = kleinster überhaupt.
   *  Dazu größter Abstand, größter Abstand von Kupferflächen, Rand, Bahnbreiten; 0 = nicht angegeben */
  min: number; low: number; max: number; pour: number; edge: number; pourEdge: number; track: number; std: number
}
export interface PadsRules {
  /** Regeln für die Prüfung; undefined, wenn die Datei keine nennt */
  design(board: Board): DesignRules | undefined
  /** Abstand einer Fläche des Netzes a auf Lage layer zu Netz b, und der Fläche zum Platinenrand */
  pourGap(a: string, b: string, layer: number): number
  pourEdge: number
  warnings: string[]
}

export function readRules(f: PadsFile): PadsRules {
  const warnings: string[] = [], root = f.misc.find(n => /^RULES_SECTION/.test(n.key)), u = miscUnit(root?.key.split(/\s+/)[1])
  const members = new Map<string, string[]>()
  for (const c of kid(root, 'NET_CLASS')?.kids ?? []) if (c.key.startsWith('NET_CLASS ')) members.set(c.key.slice(10).trim(), c.kids.filter(k => k.key.startsWith('NET ')).map(k => k.key.slice(4).trim()))

  const sets: RuleSet[] = [], design = kid(root, 'DESIGN')
  let links = 0, speed = 0
  const who = (n: Node | undefined): { nets?: Set<string>; name: string; cls: boolean; link: boolean } => {
    const out = new Set<string>(), names: string[] = []
    let cls = false, link = false
    for (const k of n?.kids ?? []) {
      const m = /^(DEFAULT|NET_CLASS|NET|GROUP|CONNECTION|ASSOCIATED_NET)\b\s*(.*)$/.exec(k.key); if (!m || m[1] === 'DEFAULT') continue
      if (m[1] === 'NET_CLASS') { cls = true; names.push(m[2]); for (const x of members.get(m[2]) ?? []) out.add(x) } else if (m[1] === 'NET') { names.push(m[2]); out.add(m[2]) } else link = true
    }
    return { nets: names.length ? out : undefined, name: names[0] ? names[0] + (names.length > 1 ? ` +${names.length - 1}` : '') : '', cls, link }
  }
  for (const s of design?.kids ?? []) {
    if (!s.key.startsWith('RULE_SET')) continue
    const a = who(kid(s, 'FOR')), b = who(kid(s, 'AGAINST')), c = kid(s, 'CLEARANCE_RULE')
    if (!c) { if (kid(s, 'HIGH_SPEED_RULE') && (a.nets || a.link)) speed++; continue }
    if (a.link || b.link) { links++; continue }
    const v = (ks: string[]) => ks.map(k => num(val(c, k)) * u).filter(x => x > 0), lo = (l: number[]) => l.length ? r4(Math.min(...l)) : 0, hi = (l: number[]) => l.length ? r4(Math.max(...l)) : 0
    sets.push({
      nets: a.nets, against: b.nets, name: a.name, other: b.name, cls: a.cls, layer: num(val(s, 'LAYER')),
      min: lo(v(CU.slice(0, MAIN))) || lo(v(CU)), low: lo(v(CU)), max: hi(v(CU)), pour: hi(v(CU.slice(10))), edge: lo(v(EDGE)), pourEdge: hi(v(['OUTLINE_TO_COPPER'])) || hi(v(EDGE)), track: hi(v(['MIN_TRACK_WIDTH'])), std: hi(v(['REC_TRACK_WIDTH']))
    })
  }
  const base = sets.find(s => !s.nets && !s.against && !s.layer), plain = sets.filter(s => s.nets && !s.against && !s.layer), special = sets.filter(s => s !== base && !plain.includes(s))

  // ---------- Differenzpaare ----------
  const pairs: DiffPair[] = []
  let oddPairs = 0
  for (const s of design?.kids ?? []) {
    if (!s.key.startsWith('DIF_PAIR')) continue
    const nets = s.kids.filter(k => k.key.startsWith('NET ')).map(k => k.key.slice(4).trim()), gap = num(val(s, 'GAP')) * u, width = num(val(s, 'WIDTH')) * u
    if (nets.length !== 2 || !(gap > 0)) { oddPairs++; continue }
    // Plus und Minus am ersten unterschiedlichen Zeichen erkennen: TXP2/TXN2, D+/D-, CANH/CANL
    const k = [...nets[0]].findIndex((ch, i) => ch !== nets[1][i]), [x, y] = [nets[0][k] ?? '', nets[1][k] ?? ''], swap = /[-NML]/i.test(x) && /[+PH]/i.test(y)
    pairs.push({ name: s.key.slice(9).trim() || nets[0], p: nets[swap ? 1 : 0], n: nets[swap ? 0 : 1], gap: r4(gap), ...(width > 0 ? { width: r4(width) } : {}) })
  }

  const of = (net: string, list = plain) => list.find(s => !s.cls && s.nets!.has(net)) ?? list.find(s => s.nets!.has(net))
  return {
    warnings, pourEdge: base?.pourEdge ?? 0,
    pourGap(a, b, layer) {
      const hit = special.filter(s => s.against && (!s.layer || s.layer === layer) && ((s.nets?.has(a) && s.against.has(b)) || (s.nets?.has(b) && s.against.has(a)))).sort((x, y) => y.layer - x.layer)[0]
      if (hit?.pour) return hit.pour
      return Math.max(base?.pour ?? 0, of(a)?.pour ?? 0, of(b)?.pour ?? 0)
    },
    design(board) {
      if (!base) return undefined
      const out = fileRules(board, {
        clearance: base.min || undefined, trackWidth: base.track || undefined, edge: base.edge || undefined, ...(base.std > base.track ? { trackStd: base.std } : {}), origin: 'aus der PADS-Datei'
      })
      // Regeln je Netz gehen denen der Netzklasse vor; gleiche Werte kommen in eine Klasse
      const known = new Set(board.nets), groups = new Map<string, NetClass>(), used = new Set<string>()
      const own = (s: RuleSet): Partial<NetClass> => ({
        ...(s.min && Math.abs(s.min - base.min) > 1e-4 ? { clearance: s.min } : {}), ...(s.track && Math.abs(s.track - base.track) > 1e-4 ? { trackWidth: s.track } : {}),
        ...(s.std > s.track && Math.abs(s.std - base.std) > 1e-4 ? { trackStd: s.std } : {})
      })
      const put = (key: string, name: string, nets: string[], v: Partial<NetClass>) => {
        const g = groups.get(key); if (g) { g.nets.push(...nets.filter(n => !g.nets.includes(n))); return }
        let n = name; for (let k = 2; used.has(n); k++) n = `${name} (${k})`
        used.add(n); groups.set(key, { name: n, nets, ...v })
      }
      for (const s of plain.filter(s => !s.cls)) { const v = own(s), nets = [...s.nets!].filter(n => known.has(n)); if (nets.length && Object.keys(v).length) put(JSON.stringify(v), nets[0], nets, v) }
      for (const g of groups.values()) if (g.nets.length > 1) g.name += ` +${g.nets.length - 1}`
      for (const [name, nets] of members) {
        const s = plain.find(s => s.cls && s.name === name) ?? plain.find(s => s.cls && nets.length && nets.every(n => s.nets!.has(n))), inner = special.find(s => s.cls && !s.layer && s.name === name && s.other === name)
        const list = nets.filter(n => known.has(n)); if (list.length) put('K ' + name, name, list, { ...(s ? own(s) : {}), ...(inner?.min ? { inner: inner.min } : {}) })
      }
      out.classes = [...groups.values()]
      const both = pairs.filter(p => known.has(p.p) && known.has(p.n)); if (both.length) out.diffPairs = both

      // Was sich nicht abbilden lässt, wird genannt
      if (base.max > base.min + 1e-3) warnings.push(`Die Datei verlangt je Objektart verschiedene Abstände (${de(base.low)} bis ${de(base.max)} mm, z. B. Leiterbahn zu Pad). BoardLab prüft alle mit ${de(out.clearance)} mm.`)
      if (base.low < base.min - 1e-3) warnings.push(`Zwischen SMD-Pads oder an Kupferflächen erlaubt die Datei ${de(base.low)} mm, für Leiterbahnen, Vias und Durchsteckpads mindestens ${de(base.min)} mm. BoardLab prüft alles mit ${de(out.clearance)} mm und kann dort strenger sein als PADS.`)
      const between = special.filter(s => s.against && !(s.name === s.other)), big = between.filter(s => s.min).sort((a, b) => b.max - a.max)[0]
      if (between.length) warnings.push(`${between.length} Abstandsregel(n) der Datei gelten nur zwischen zwei bestimmten Netzklassen${big ? ` (größte: „${big.name}" gegen „${big.other}" ${de(big.max)} mm)` : ''}. Beim Füllen der Flächen zählen sie, die Regelprüfung kennt sie nicht: Diese Abstände bitte selbst prüfen.`)
      const layered = special.filter(s => !s.against && s.layer); if (layered.length) warnings.push(`${layered.length} Regelsatz/-sätze gelten nur auf einer Lage und sind nicht übernommen; dort gilt die Grundregel.`)
      if (links) warnings.push(`${links} Regelsatz/-sätze gelten nur für einzelne Verbindungen (Pin zu Pin) und sind nicht übernommen; dort gilt die Regel des Netzes.`)
      if (speed) warnings.push(`${speed} Vorgabe(n) für Leitungslängen und Impedanz sind nicht übernommen.`)
      if (oddPairs) warnings.push(`${oddPairs} Differenzpaar(e) ohne Abstand oder ohne zwei Netze sind nicht übernommen.`)
      return out
    }
  }
}
