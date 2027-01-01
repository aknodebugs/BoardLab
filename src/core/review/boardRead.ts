// Platine lesen, ohne etwas beantworten zu müssen: je Baustein alles, was zum Urteilen nötig ist (Pins mit Namen, Netz, Spannung und Nachbarn, Lage,
// gerechnete Zahlen, Grenzen, Meldungen, Datenblattwerte mit Seite). Kleine Teile stehen als eine Zeile dahinter, damit keines übersehen wird.
import { inertParts } from './guided'
import { matchText, sheetOf, showRange } from '../datasheet/facts'
import { dskey } from '../datasheet/store'
import { QUANTITIES } from '../datasheet/values'
import { mpnOf } from '../export/jlc'
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { netSums, reviewPlan } from './boardSteps'
import { show, type LimitCtx } from './derating'
import { isReport } from './evidence'
import { tools } from './valueRules'

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }), de = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
/** So viele Nachbarn je Netz stehen dabei; der Rest ist gezählt */
const PEERS = 12, SMALL = /^(R|C|L|FB|D|LED|TP|H|MH|FID|JP|F|RN|CP|ZD)\d/
const volts = (c: LimitCtx, n: number): string => { const v = c.volts.get(n); return !v || c.gnd(n) ? '' : v.min !== undefined && v.min !== v.v ? `${show(v.min, 'V')} bis ${show(v.v, 'V')}` : show(v.v, 'V') }
/** Ganze Platine gemeint? */
export const wholeBoard = (spec: string): boolean => /^\s*(alle[s]?|all|\*|platine|board)\s*$/i.test(spec)

export function readParts(board: Board, spec: string): { items: (object | string)[]; missing: string[]; /** Meldungen und Lücken, die zu keinem Bauteil gehören; nur bei der ganzen Platine */ general?: string[] } {
  const plan = reviewPlan(board), { c } = plan.facts, t = tools(c), parts = board.footprints.filter(f => f.ref), by = new Map(parts.map(f => [f.ref.toUpperCase(), f])), all = wholeBoard(spec)
  const names = [...new Set(spec.split(/[\s,;]+/).filter(Boolean).map(r => r.toUpperCase()))], missing = all ? [] : names.filter(r => !by.has(r))
  const net = (n: number) => { const v = volts(c, n); return `${c.name(n)}${v ? ` (${v})` : ''}` }, role = (f: Footprint) => c.roles(f), at = (f: Footprint) => `${f.side === 'bottom' ? 'unten' : 'oben'}, x ${de(f.at.x)}, y ${de(f.at.y)}, ${de(((f.rot % 360) + 360) % 360)}°`
  const pinsOf = (f: Footprint) => { const seen = new Map<number, string[]>(), r = role(f); for (const p of f.pads) if (isPin(p) && p.num) { const l = seen.get(p.net) ?? seen.set(p.net, []).get(p.net)!, k = `${p.num}${r.get(p.num) && r.get(p.num) !== p.num ? ` ${r.get(p.num)}` : ''}`; if (!l.includes(k)) l.push(k) } return [...seen] }
  const head = (f: Footprint) => `${f.ref} ${f.value}`.trim() + (f.dnp ? ' (nicht bestückt)' : '')
  const small = (f: Footprint): string => `${head(f)}, ${f.lib.split(':').pop() ?? ''}, ${at(f)}: ${pinsOf(f).map(([n, l]) => n ? `${l.join(', ')} an ${net(n)}` : `${l.join(', ')} offen`).join('; ') || 'ohne Anschluss'}${notes(f)}`
  const limitsOf = (f: Footprint) => plan.facts.limits.flatMap((l, i) => l.ref === f.ref ? [{ ok: l.state === 'ok', text: `G${i + 1} ${l.what}: ${show(l.value!, l.unit)}, ${l.dir === 'max' ? 'höchstens' : 'mindestens'} ${show(l.limit!, l.unit)}${l.state === 'ok' ? '' : ' (Reserve knapp oder verletzt)'}` }] : [])
  const toldOf = (f: Footprint) => plan.found.flatMap((x, i) => isReport(x) && x.refs?.includes(f.ref) ? [`M${i + 1} ${x.severity === 'error' ? 'Fehler' : 'Warnung'}: ${x.title}`] : []), gapsOf = (f: Footprint) => plan.gaps.filter(([, r]) => r.includes(f.ref)).map(([k]) => k)
  /** Anhang der Zeile eines kleinen Teils: Was auffällt, steht ganz da, Eingehaltenes ist gezählt */
  const notes = (f: Footprint): string => { const l = limitsOf(f), bad = l.filter(x => !x.ok).map(x => x.text), fine = l.length - bad.length, told = toldOf(f), gaps = gapsOf(f); return `${told.length ? `. BoardLab meldet ${told.join('; ')}` : ''}${bad.length ? `. Grenzen: ${bad.join('; ')}` : ''}${gaps.length ? `. Nicht geprüft: ${gaps.join('; ')}` : ''}${fine ? `. ${fine} ${fine === 1 ? 'Grenze' : 'Grenzen'} eingehalten, Werte mit read "${f.ref}"` : ''}` }
  const peers = (f: Footprint, n: number): string => {
    if (c.gnd(n)) return ''
    const l = [...new Map(c.on(n).filter(q => q.f !== f).map(q => [q.f, q])).values()].sort((a, b) => natural(a.f.ref, b.f.ref)).map(q => { const k = c.nets(q.f), far = k.length === 2 && SMALL.test(q.f.ref) ? k.find(x => x !== n) : undefined; return far !== undefined ? `${head(q.f)} → ${c.gnd(far) ? 'Masse' : c.name(far)}` : `${head(q.f)} Pin ${q.pad.num}${role(q.f).get(q.pad.num) && role(q.f).get(q.pad.num) !== q.pad.num ? ` ${role(q.f).get(q.pad.num)}` : ''}` })
    return `: ${l.slice(0, PEERS).join(', ') || 'sonst nichts'}${l.length > PEERS ? ` … ${l.length - PEERS} weitere von ${l.length}, vollständig mit list_nets name "${c.name(n)}"` : ''}`
  }
  const near = (f: Footprint) => parts.filter(g => g !== f).map(g => ({ g, d: Math.hypot(g.at.x - f.at.x, g.at.y - f.at.y) })).sort((a, b) => a.d - b.d).slice(0, 5).map(x => `${x.g.ref} ${de(x.d)} mm`).join(', ')
  const sheet = (f: Footprint): object => {
    const s = sheetOf(f), own = Object.values(board.datasheets ?? {}).find(e => dskey(e.mpn) === dskey(mpnOf(f.props) || f.value))
    const rows = [...(s?.values ?? []).map(v => `${QUANTITIES[v.q].label}: ${showRange(v)}${v.cond ? ` (${v.cond})` : ''}, S. ${v.page}`), ...(own ? [...own.extract.abs.map(r => ['Grenzwert', r] as const), ...own.extract.rec.map(r => ['Betrieb', r] as const)].map(([k, r]) => `${k} ${r.name}: „${r.quote}", S. ${r.page}`) : [])]
    return rows.length ? { datasheet: [...new Set(rows)], datasheet_note: `Automatisch gelesen, im Datenblatt nachsehen.${s ? ` ${matchText(s.match, s.source)}.` : ''}` } : { datasheet: `Keine Werte gelesen${s || own ? '' : ', kein Datenblatt geladen'}. Was du aus dem Kopf weißt, als „Fachwissen" angeben.` }
  }
  const block = (f: Footprint): object => {
    const pins = pinsOf(f), sums = pins.flatMap(([n]) => n ? netSums(c, t, n, f, f.at).map(x => `${c.name(n)}: ${x}`) : []), limits = limitsOf(f).map(x => x.text)
    const told = toldOf(f), gaps = gapsOf(f)
    return { ref: f.ref, value: f.value, ...(mpnOf(f.props) ? { mpn: mpnOf(f.props) } : {}), footprint: f.lib.split(':').pop() ?? '', ...(f.dnp ? { dnp: true } : {}), at: at(f), nearest: near(f), pins: pins.map(([n, l]) => n ? `${l.join(', ')} an ${net(n)}${peers(f, n)}` : `${l.join(', ')}: offen`),
      ...(sums.length ? { calculated: [...new Set(sums)] } : {}), ...(limits.length ? { limits } : {}), ...(told.length ? { boardlab_found: told } : {}), ...(gaps.length ? { not_checked: gaps } : {}), ...sheet(f) }
  }
  if (!all) return { items: names.flatMap(r => by.get(r) ?? []).map(block), missing }
  const order = [...parts].sort((a, b) => natural(a.ref, b.ref)), big = order.filter(f => !SMALL.test(f.ref))
  return { items: [...big.map(block), ...order.filter(f => SMALL.test(f.ref)).map(small)], missing, general: [...board.footprints.filter(f => !f.ref && !inertParts(board).has(f)).map(f => `Ohne Bezeichner: ${small(f).trim()}`), ...plan.found.flatMap((x, i) => isReport(x) && !x.refs?.some(r => by.has(r.toUpperCase())) ? [`M${i + 1} ${x.severity === 'error' ? 'Fehler' : 'Warnung'}: ${x.title}`] : []), ...plan.gaps.filter(([, r]) => !r.some(x => by.has(x.toUpperCase()))).map(([k]) => `Nicht geprüft: ${k}`)] }
}
