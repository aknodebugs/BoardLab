// Regeln, Netzklassen, Lagenaufbau und Lackfarbe einer KiCad-Platine. Bis KiCad 5 stehen die Regeln in der Platinendatei,
// seit KiCad 6 in der Projektdatei (.kicad_pro) daneben.
import type { Board } from '../model'
import { fabFor, fileRules, type DesignRules, type DiffPair, type NetClass } from '../rules'
import { matchStackup, type Dielectric, type StackupRef } from '../stackup'
import { child, children, num, parseSExpr, str, type SExpr } from '../sexpr'

/** Netzklasse; gap und pairW: Abstand und Breite der Bahnen eines Differenzpaars, prio: Rang bei mehreren Klassen (klein geht vor) */
interface KicadClass { name: string; nets: string[]; clearance?: number; width?: number; viaD?: number; viaDrill?: number; microDrill?: number; gap?: number; pairW?: number; prio?: number; color?: string }
/** Das Nötige aus der Projektdatei (JSON); unbekannte Einträge bleiben unbeachtet */
export interface KicadProject {
  vars: Record<string, string>
  rules: Record<string, number>
  classes: KicadClass[]
  /** Netz → Klassen, dann Muster → Klasse */
  assigned: Map<string, string[]>
  patterns: { pattern: string; cls: string }[]
  netColors: Record<string, string>
  /** Klassen, deren Netze keine Differenzpaare sind, auch wenn sie so heißen (nur in Dateien von BoardLab, exportProject.ts) */
  noPairs: string[]
}
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : []
/** Maß größer 0, auf 1 nm gerundet (KiCad schreibt 0.39999999999999997) */
const pos = (v: unknown): number | undefined => typeof v === 'number' && v > 0 && v < 100 ? Math.round(v * 1e6) / 1e6 : undefined
/** Abstand einer Klasse; 0 ist eine Angabe („nur der Mindestabstand der Platine") */
const gapOf = (v: unknown): number | undefined => v === 0 ? 0 : pos(v)
const text = (v: unknown): string => typeof v === 'string' ? v : ''
/** „rgb(200, 52, 52)" oder „rgba(…, 0.8)" → #rrggbb; ganz durchsichtig = nicht gesetzt */
const colorOf = (v: unknown): string | undefined => {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(text(v))
  return m && (m[4] === undefined || +m[4] > 0.01) ? '#' + [1, 2, 3].map(i => Math.min(255, +m[i]).toString(16).padStart(2, '0')).join('') : undefined
}

export function readKicadProject(json: string): KicadProject | undefined {
  let j: Record<string, unknown>
  try { j = obj(JSON.parse(json)) } catch { return undefined }
  const net = obj(j.net_settings), rules = obj(obj(obj(j.board).design_settings).rules)
  if (!j.net_settings && !j.board) return undefined
  const assigned = new Map<string, string[]>()
  for (const [k, v] of Object.entries(obj(net.netclass_assignments))) assigned.set(k, (Array.isArray(v) ? v : [v]).map(text).filter(Boolean))
  return {
    vars: Object.fromEntries(Object.entries(obj(j.text_variables)).filter((e): e is [string, string] => typeof e[1] === 'string')),
    rules: Object.fromEntries(Object.entries(rules).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]))),
    classes: arr(net.classes).map(obj).filter(c => text(c.name)).map(c => ({ name: text(c.name), nets: arr(c.nets).map(text).filter(Boolean), clearance: gapOf(c.clearance), width: pos(c.track_width), viaD: pos(c.via_diameter), viaDrill: pos(c.via_drill), microDrill: pos(c.microvia_drill), gap: pos(c.diff_pair_gap), pairW: pos(c.diff_pair_width), prio: typeof c.priority === 'number' ? c.priority : undefined, color: colorOf(c.pcb_color) })),
    assigned,
    patterns: arr(net.netclass_patterns).map(obj).map(p => ({ pattern: text(p.pattern), cls: text(p.netclass) })).filter(p => p.pattern && p.cls),
    netColors: Object.fromEntries(Object.entries(obj(net.net_colors)).map(([k, v]) => [k, colorOf(v)]).filter((e): e is [string, string] => !!e[1])),
    noPairs: arr(obj(j.boardlab).no_pairs).map(text)
  }
}

/** Namen der Regeln aus der Regeldatei neben der Platine (.kicad_dru); BoardLab nennt sie, wertet sie aber nicht aus */
export const customRules = (dru: string): string[] => parseSExpr(dru.replace(/^\s*#.*$/gm, '')).filter((e): e is SExpr[] => Array.isArray(e) && e[0] === 'rule').map(e => str(e[1]) || 'ohne Namen')

/** Bus „D[0..7]" oder Busgruppe „/MEM{A[0..1] CLK}" in die Namen seiner Adern zerlegt; alles andere bleibt, wie es ist */
export function busMembers(p: string): string[] {
  const v = /^([^\s[\]{}]*)\[(\d+)\.\.(\d+)\]([-+PN]*)$/.exec(p)
  if (v && +v[2] !== +v[3] && Math.abs(+v[2] - +v[3]) < 1000) {
    const [lo, hi] = [+v[2], +v[3]].sort((a, b) => a - b), width = [v[2], v[3]].some(x => x.length > 1 && x[0] === '0') ? Math.max(v[2].length, v[3].length) : 0
    return Array.from({ length: hi - lo + 1 }, (_, i) => v[1] + String(lo + i).padStart(width, '0') + v[4])
  }
  const g = /^([^\s[\]{}]*)\{([^{}]+)\}$/.exec(p)
  return g && !/[~^_]$/.test(g[1]) ? g[2].split(/[\s,]+/).filter(Boolean).flatMap(busMembers) : [p]
}
/** * und ? als Platzhalter für den ganzen Namen – ohne regulären Ausdruck, damit kein Muster den Rechner festhält */
function glob(p: string, s: string): boolean {
  let i = 0, j = 0, star = -1, from = 0
  while (j < s.length) {
    if (p[i] === '*') { star = i++; from = j } else if (i < p.length && (p[i] === '?' || p[i] === s[j])) { i++; j++ } else if (star >= 0) { i = star + 1; j = ++from } else return false
  }
  while (p[i] === '*') i++
  return i === p.length
}
/**
 * Muster einer Netzklasse: Es passt, wenn es als Platzhalter-Muster oder als regulärer Ausdruck auf den Namen passt; Groß und
 * Klein zählen. ^ und $ stehen dabei nur ganz außen: „VCC|GND" trifft alles, was mit VCC beginnt, und GND.
 * odd: lässt sich als Ausdruck nicht gefahrlos auswerten (verschachtelte Wiederholungen).
 */
export function netPattern(p: string): { test: (n: string) => boolean; odd: boolean } {
  let re: RegExp | undefined
  const odd = p.length > 200 || /\)\s*[*+{]/.test(p) || (p.match(/[*+]|\{\d/g) ?? []).length > 6
  if (!odd && /[\\^$.|?*+()[\]{}]/.test(p)) try { re = new RegExp((p.startsWith('^') ? '' : '^') + p + (p.endsWith('$') ? '' : '$')) } catch { /* kein regulärer Ausdruck */ }
  return { test: n => glob(p, n) || re?.exec(n)?.index === 0, odd }
}

/** Mehrere Klassen eines Netzes zu einer zusammengefasst: Je Wert gilt die erste Klasse, die ihn nennt */
const merge = (l: KicadClass[]): KicadClass => {
  const of = <K extends keyof KicadClass>(k: K) => l.find(c => c[k] !== undefined)?.[k]
  return l.length === 1 ? l[0] : { name: l.map(c => c.name).join(', '), nets: [], clearance: of('clearance'), width: of('width'), viaD: of('viaD'), viaDrill: of('viaDrill'), gap: of('gap'), pairW: of('pairW'), color: of('color') }
}
/** Partnernetz eines Differenzpaars nach KiCads Namensregel: P und N oder + und − am Ende, danach höchstens Ziffern und Unterstriche */
export const twin = (n: string) => {
  const m = /^(.*)([-+PN])([\d_]*)$/.exec(n)
  return m ? { base: m[1], other: m[1] + ({ '+': '-', '-': '+', P: 'N', N: 'P' } as Record<string, string>)[m[2]] + m[3], plus: m[2] === '+' || m[2] === 'P' } : undefined
}
/** Werte, die KiCad jeder neuen Klasse mitgibt – stehen sie noch drin, hat niemand die Klasse für Paare eingerichtet */
const PAIR_STD = { gap: 0.25, width: 0.2 }
/** Verlangt eine Klasse so viel Abstand (mm), geht es um Spannung: Dann macht der Name aus zwei Netzen kein Paar, das enger liegen darf */
const PAIR_MAX = 1

const de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 3 })
/** Entwurfsregeln; undefined, wenn weder die Datei noch das Projekt welche nennt */
export function kicadRules(root: SExpr[], board: Board, project?: KicadProject): DesignRules | undefined {
  const fab = fabFor(board), setup = child(root, 'setup') ?? [], old = children(root, 'net_class')
  let list: KicadClass[], min: (k: string) => number | undefined, origin: string
  const members = new Map<string, { c: KicadClass; nets: string[] }>()
  if (project?.classes.length) {
    list = project.classes; origin = 'aus der KiCad-Projektdatei'
    min = k => pos(project.rules[k])
    // Seit KiCad 9 darf ein Netz in mehreren Klassen sein (nach Rang), davor zählt die erste passende
    const pats = project.patterns.flatMap(p => busMembers(p.pattern).map(m => ({ ...p, ...netPattern(m) }))), known = new Map(list.map(c => [c.name, c])), ranked = list.some(c => c.prio !== undefined)
    const odd = pats.filter(p => p.odd && !board.nets.some(n => n && p.test(n)))
    if (odd.length) board.warnings.push(`Diese Muster für Netzklassen kann BoardLab nicht auswerten: ${odd.slice(0, 4).map(p => `„${p.pattern.slice(0, 60)}" (${p.cls})`).join(', ')}. Für die betroffenen Netze gilt die Grundregel – bitte die Klasse im Layout zuweisen.`)
    for (const n of board.nets) {
      if (!n) continue
      const all = [...new Set([...(project.assigned.get(n) ?? []), ...list.filter(c => c.nets.includes(n)).map(c => c.name), ...pats.filter(p => p.test(n)).map(p => p.cls)])]
      const own = (ranked ? all.flatMap(c => known.get(c) ?? []).sort((a, b) => (a.prio ?? -1) - (b.prio ?? -1) || (a.name < b.name ? -1 : 1)) : all.slice(0, 1).flatMap(c => known.get(c) ?? [])).filter(c => c.name !== 'Default')
      if (!own.length) continue
      const c = merge(own); if (!members.has(c.name)) members.set(c.name, { c, nets: [] })
      members.get(c.name)!.nets.push(n)
    }
  } else if (old.length) {
    const v = (e: SExpr[], k: string) => pos(num(child(e, k)?.[1]))
    list = old.map(e => ({ name: str(e[1]), nets: children(e, 'add_net').map(a => str(a[1])).filter(Boolean), clearance: gapOf(num(child(e, 'clearance')?.[1], -1)), width: v(e, 'trace_width'), viaD: v(e, 'via_dia'), viaDrill: v(e, 'via_drill'), gap: v(e, 'diff_pair_gap'), pairW: v(e, 'diff_pair_width') }))
    const KEY: Record<string, string[]> = { min_clearance: ['clearance_min'], min_track_width: ['trace_min'], min_via_diameter: ['via_min_size'], min_through_hole_diameter: ['through_hole_min', 'via_min_drill'], min_via_annular_width: ['via_min_annulus'], min_hole_to_hole: ['hole_to_hole_min'] }
    min = k => (KEY[k] ?? []).map(x => v(setup, x)).find(x => x !== undefined); origin = 'aus der KiCad-Datei'
    for (const c of list) if (c.name !== 'Default' && c.nets.length) members.set(c.name, { c, nets: c.nets })
  } else return undefined
  const std = list.find(c => c.name === 'Default') ?? list[0], track = min('min_track_width') ?? Math.min(fab.track, std.width ?? fab.track), viaD = min('min_via_diameter') ?? fab.viaDia, drill = min('min_through_hole_diameter') ?? fab.viaDrill
  const least = min('min_clearance') ?? 0, clearance = Math.max(least, std.clearance ?? 0)
  const viaOf = (c: KicadClass) => c.viaD && c.viaDrill && c.viaD > c.viaDrill ? { d: Math.max(c.viaD, viaD), drill: Math.max(c.viaDrill, drill) } : undefined, viaStd = viaOf(std)
  const classes: NetClass[] = [...members.values()].map(({ c, nets }) => {
    const via = viaOf(c)
    return {
      name: c.name, nets,
      ...(c.clearance !== undefined && Math.max(c.clearance, least) !== clearance ? { clearance: Math.max(c.clearance, least) } : {}),
      // Breite und Via der Klasse sind in KiCad der Vorschlag für neue Bahnen; geprüft wird gegen die Untergrenzen der Platine
      ...(c.width && c.width > track && c.width !== std.width ? { trackStd: c.width } : {}), ...(via && (via.d !== viaStd?.d || via.drill !== viaStd.drill) ? { viaStd: via } : {}), ...(c.color ? { color: c.color } : {})
    }
  })
  // Differenzpaare: aus Klassen mit eigenen Paarmaßen, sonst nur dort, wo die Bahnen enger liegen dürfen als der Abstand der Klasse
  const of = new Map([...members.values()].flatMap(({ c, nets }) => nets.map(n => [n, c] as const))), nets = new Set(board.nets), diffPairs: DiffPair[] = []
  const power: string[] = []
  for (const n of board.nets) {
    const t = twin(n); if (!t?.plus || !nets.has(t.other)) continue
    const own = of.get(n), c = own ? merge([own, std]) : std, { gap, pairW } = c, clr = Math.max(c.clearance ?? 0, least)
    if (!gap || project?.noPairs.includes((own ?? std).name) || !(gap < clr - 1e-9 || (own && (gap !== PAIR_STD.gap || (pairW ?? PAIR_STD.width) !== PAIR_STD.width)))) continue
    if (clr >= PAIR_MAX && gap < clr) { power.push(`${n} und ${t.other} (${de(gap)} statt ${de(clr)} mm)`); continue }
    const long = t.base.replace(/[_\-.]+$/, '') || n, short = long.split('/').pop() || long
    const name = [short, long, n].find(x => !diffPairs.some(p => p.name === x)) ?? `${n} ${diffPairs.length + 1}`
    diffPairs.push({ name, p: n, n: t.other, gap: Math.max(gap, least), ...(pairW ? { width: pairW } : {}) })
  }
  if (power.length) board.warnings.push(`KiCad behandelt diese Netze wegen ihrer Namen als Differenzpaar und lässt sie enger zusammen, als ihre Netzklasse verlangt: ${power.slice(0, 4).join(', ')}${power.length > 4 ? ' …' : ''}. BoardLab prüft den Abstand der Netzklasse.`)
  // Restring, Bohrung zu Bohrung und Kupfer zu Bohrung prüft die Regelprüfung selbst (limitsOf in rules.ts)
  const extra: Pick<DesignRules, 'viaRing' | 'holeToHole' | 'holeToCopper'> = { viaRing: min('min_via_annular_width'), holeToHole: min('min_hole_to_hole'), holeToCopper: min('min_hole_clearance') }
  const out = fileRules(board, {
    diffPairs: diffPairs.length ? diffPairs : undefined, clearance: clearance || undefined, trackWidth: track, viaDia: viaD, viaDrill: drill, edge: min('min_copper_edge_clearance'), classes, origin,
    trackStd: std.width && Math.max(std.width, track),
    viaStd, netColors: project && Object.keys(project.netColors).length ? project.netColors : undefined
  })
  return { ...out, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) }
}

/** Bohrung eines Vias, zu dem die Datei keine nennt: die der Netzklasse, beim Micro-Via deren eigener Wert (so hält es KiCad) */
export function classDrill(root: SExpr[], project?: KicadProject): (net: string, micro?: boolean) => number {
  const old = children(root, 'net_class'), of = new Map<string, SExpr[]>(), get = (c: SExpr[] | undefined, micro?: boolean) => num(child(c ?? [], micro ? 'uvia_drill' : 'via_drill')?.[1])
  for (const c of old) for (const a of children(c, 'add_net')) of.set(str(a[1]), c)
  const std = old.find(c => str(c[1]) === 'Default') ?? old[0], own = project?.classes.find(c => c.name === 'Default')
  return (net, micro) => get(of.get(net), micro) || get(std, micro) || (micro ? own?.microDrill : own?.viaDrill) || 0
}

/** Kennzeichen am Material eines Lagenaufbaus, den BoardLab nur angenommen hat: Er wird beim Lesen nicht zu einer echten Angabe */
export const ASSUMED = '(angenommen)'
/** Dicke und εr der Schichten zwischen den Kupferlagen; mehrere Teilschichten („addsublayer") zusammengefasst */
export function kicadStackup(root: SExpr[], copper: string[]): StackupRef | undefined {
  const st = child(child(root, 'setup') ?? [], 'stackup'); if (!st) return undefined
  const diel: Dielectric[] = []; let cu = 0
  for (const l of children(st, 'layer')) {
    const name = str(l[1])
    if (name.endsWith('.Cu')) { cu++; continue }
    if (!/^dielectric/i.test(name) || !cu || cu >= copper.length) continue
    let h = 0, inv = 0, sub: { h: number; er: number } = { h: 0, er: 4.5 }
    const done = () => { h += sub.h; inv += sub.h / Math.max(1, sub.er); sub = { h: 0, er: sub.er } }
    for (const e of l) if (e === 'addsublayer') done(); else if (Array.isArray(e)) { if (e[0] === 'thickness') sub.h = num(e[1]); else if (e[0] === 'epsilon_r') sub.er = num(e[1], 4.5) }
    done()
    const type = str(child(l, 'type')?.[1]), material = str(child(l, 'material')?.[1])
    if (material.endsWith(ASSUMED)) return undefined
    if (h > 0) diel[cu - 1] = { kind: /prepreg/i.test(type) ? 'prepreg' : 'core', ...(material ? { material } : {}), h: +h.toFixed(5), er: +(h / inv).toFixed(3) }
  }
  if (copper.length < 2 || diel.length !== copper.length - 1 || Array.from(diel).some(d => !d)) return undefined
  return matchStackup(copper.length, diel) ?? { id: 'kicad', diel }
}

const MASK: [RegExp, string, [number, number, number]][] = [
  [/green|grün/i, 'green', [28, 110, 55]], [/black|schwarz/i, 'black', [20, 20, 22]], [/blue|blau/i, 'blue', [18, 70, 145]], [/red\b|rot/i, 'red', [160, 30, 30]],
  [/white|weiß/i, 'white', [235, 235, 230]], [/purple|violet/i, 'purple', [80, 38, 118]], [/yellow|gelb/i, 'yellow', [205, 172, 30]]
]
/** Lackfarbe und Oberfläche aus dem Lagenaufbau */
export function kicadLook(root: SExpr[]): Board['look'] {
  const st = child(child(root, 'setup') ?? [], 'stackup'); if (!st) return undefined
  const c = str(child(children(st, 'layer').find(l => /Mask$/.test(str(l[1])) && child(l, 'color')) ?? [], 'color')?.[1]), hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c), fin = str(child(st, 'copper_finish')?.[1])
  const near = hex && [...MASK].sort((a, b) => far(a[2]) - far(b[2]))[0][1]
  function far(m: [number, number, number]) { return m.reduce((s, v, i) => s + (v - parseInt(hex![i + 1], 16)) ** 2, 0) }
  const mask = near || MASK.find(m => m[0].test(c))?.[1], finish = /gold|enig|enepig/i.test(fin) ? 'enig' as const : /hal\b|hasl|tin|solder|silver/i.test(fin) ? 'hasl' as const : undefined
  return mask || finish ? { ...(mask ? { mask } : {}), ...(finish ? { finish } : {}) } : undefined
}
