// Was der Leistungsbaum an die übrigen Rechnungen weitergibt: Ströme und Spannungen für die Verlustleistung je Bauteil, Quellen und Lasten
// je Netz für Spannungsabfall, Engstellen und Kupferwärme. Dazu die Betriebsfälle (Last in Prozent, Tastgrad, Dauer).
//
// Ohne Angaben an den Steckern (Board.plugs fehlt) ändert sich nichts: Dann kommt genau heraus, was autoPower.ts allein liefert.
// Ein Strom aus dem Baum schließt eine Frage nur, wenn der Baum das Netz vollständig kennt. Sonst bleibt das Bauteil offen, sein Wert ist ein Mindestwert.
import { isPin, type Board, type Footprint } from '../model'
import type { Input } from '../calc/basis'
import { classify } from '../packages'
import { catalogLimits } from '../parts/catalog'
import { resolvePart } from '../parts/resolve'
import { rdsHot } from '../thermal/losses'
import { netVoltages, type NetVoltage } from '../review/voltages'
import { autoPowers, unproven, type AutoPower, type AutoPowerInput } from '../thermal/autoPower'
import { netCurrents } from './ampacity'
import type { LoadCase } from './plugInput'
import { planFlow, type FlowPlan, type NetTerms } from './flow'
import { ampSay, powerTree, RETURN, wattSay, type NetFlow, type PowerTree } from './tree'

export const activeCase = (b: Board): LoadCase | undefined => b.loadCases?.find(c => c.on)

// Ein leeres Feld heißt: Die Oberfläche ist offen, eingetragen ist nichts. Dann bleibt alles, wie es ohne Angaben ist
const treeOf = (b: Board): PowerTree | undefined => { if (!b.plugs || !Object.keys(b.plugs).length) return undefined; try { return powerTree(b) } catch { return undefined } }
const clean = (n: string) => n.replace(/^\//, '')

/** Strom je Netz aus dem Baum (Effektivwert), für die Übersicht je Netz. Liegt der größte mögliche Strom weit über dem erwarteten (Funkspitze eines Moduls), zählt er: Eine Bahn muss auch ihn tragen */
export function treeAmps(board: Board): Map<string, { a: number; complete: boolean; why: string; /** Mittelwert (A), wenn ein Wandler den Strom in Pulsen zieht */ mean?: number }> {
  const d = Math.sqrt(activeCase(board)?.duty ?? 1)
  return new Map([...treeOf(board)?.flows.values() ?? []].filter(f => f.eff > 0).map(f => [board.nets[f.net], { a: (f.complete ? Math.max(f.eff, f.amps + (f.more ?? 0), f.hi > 1.3 * f.amps ? f.hi : 0) : f.eff) * d, complete: f.complete, why: f.why[0] ?? '', ...(f.eff > 1.3 * f.amps && f.amps > 0 && f.why[0] !== RETURN && !f.rectified ? { mean: f.amps * d } : {}) }]))
}
/** Netze, an denen eine vorhandene Angabe (Strom des Netzes, Netzklasse) und der Leistungsbaum auseinandergehen. Gerechnet wird mit dem größeren Wert */
export function ampConflicts(board: Board): string[] {
  const own = netCurrents(board), t = treeOf(board); if (!t) return []
  const big = (a: number, b: number) => a > 1.2 * b + 0.1, l = [...t.flows.values()].flatMap(f => { const c = own.get(f.net); return c && f.why[0] !== RETURN && !t.ac.has(f.net) && (big(c.current, f.eff) || big(f.eff, c.current)) ? [{ n: clean(board.nets[f.net]), c, f }] : [] }).sort((a, b) => Math.max(b.c.current, b.f.eff) - Math.max(a.c.current, a.f.eff))
  return l.slice(0, 6).map(({ n, c, f }) => `${n}: ${c.from === 'net' ? 'eingetragen' : 'in der Netzklasse'} ${ampSay(c.current)}, aus Versorgung und Last ${f.complete ? '' : 'mindestens '}${ampSay(f.eff)}. Gerechnet wird mit dem größeren Wert.`).concat(l.length > 6 ? [`${l.length - 6} weitere Netze mit abweichendem Strom`] : [])
}

const why = (t: PowerTree, f: NetFlow, b: Board) => `aus Versorgung und Last hergeleitet${f.complete ? '' : ', Mindestwert'}: ${clean(b.nets[f.net])} führt ${ampSay(f.amps)}${f.eff > f.amps * 1.05 ? `, effektiv ${ampSay(f.eff)}` : ''}${t.sources.length > 1 ? ', die stärkste Quelle allein gerechnet' : ''}`

/** Verlustleistung je Bauteil: autoPowers mit den Strömen, Spannungen und Einschaltanteilen des Leistungsbaums */
export function plugPowers(input: AutoPowerInput): AutoPower[] {
  const { board } = input, t = treeOf(board); if (!t?.ready) return autoPowers(input)
  const volts = new Map(input.volts ?? netVoltages(board)); for (const [n, v] of t.volts) if (!volts.has(n) && !t.ac.has(n) && !t.upTo.has(n)) volts.set(n, { v, nom: v, how: 'aus Versorgung und Windungsverhältnis', derived: true, sources: [] } satisfies NetVoltage)
  for (const [ref, z] of Object.entries(t.zeners)) volts.set(z.net, { v: z.volts, nom: z.volts, how: `gehalten von ${ref}`, derived: true, sources: [] } satisfies NetVoltage)
  const own = input.currents ?? netCurrents(board), loss = { ...input.loss }; for (const [ref, duty] of Object.entries(t.duty)) loss[ref] = { duty, ...loss[ref] }
  // Bleibt am Transistor nichts, weil die Last laut Angabe die volle Spannung bekommt, ist er ein Schalter
  const drops: NonNullable<AutoPowerInput['drops']> = {}; for (const [ref, v] of Object.entries(t.drops)) if (v < 0.05) { if (loss[ref]?.duty === undefined) loss[ref] = { ...loss[ref], duty: 1 } } else drops[ref] = { v, how: 'Versorgung minus Spannung der Last, aus den Angaben an den Steckern' }
  // Der Rückstrom ist nur so vollständig wie die Ströme, aus denen er besteht
  const allKnown = [...t.flows.values()].every(f => f.complete || f.why[0] === RETURN), least = (f: NetFlow) => f.why[0] === RETURN ? !allKnown : !f.complete
  const run = (hi: boolean, duty?: Record<string, number>) => {
    const currents: NonNullable<AutoPowerInput['currents']> = new Map([...t.flows.values()].filter(f => f.amps > 0 && !t.ac.has(f.net)).map(f => [f.net, { current: (f.rectified ? f.amps : f.eff) * (hi && f.amps ? f.hi / f.amps : 1), from: 'schaltung' as const, how: why(t, f, board), ...(least(f) ? { least: true as const } : { most: Math.max(f.hi, f.amps + (f.more ?? 0)) * (f.amps && !f.rectified ? Math.max(1, f.eff / f.amps) : 1) }) }]))
    // Es gilt der größere Strom: Hergeleitetes verdrängt nie eine größere Angabe, und eine kleinere Angabe verdeckt keinen größeren Strom
    for (const [n, c] of own) if (!((currents.get(n)?.current ?? 0) > c.current)) currents.set(n, { ...c, ...(c.from !== 'net' && currents.get(n)?.least ? { least: true as const } : {}) })
    return autoPowers({ ...input, drops, volts, loss: duty ? { ...loss, ...Object.fromEntries(Object.entries(duty).map(([k, x]) => [k, { ...loss[k], duty: x }])) } : loss, currents })
  }
  // Einschaltanteil auf den Strom beziehen, mit dem autoPowers rechnet (der kleinere Netzstrom an Drain und Source): Ist er schon ein Effektivwert, zählt der Tastgrad nicht doppelt
  for (const [ref, i] of Object.entries(t.fets)) { const f = board.footprints.find(x => x.ref === ref), l = [...new Set((f?.pads ?? []).filter(p => p.net).map(p => p.net))].map(n => t.flows.get(n)?.eff ?? 0).filter(x => x > 0.05 * i), at = Math.min(...l); if (l.length && loss[ref]?.duty !== undefined && input.loss?.[ref]?.duty === undefined) loss[ref] = { ...loss[ref], duty: Math.min(1, loss[ref].duty! * i * i / (at * at)) } }
  const plain = new Map(autoPowers(input).map(a => [a.ref, a])), list = run(false), top = new Map(run(true).map(a => [a.ref, a])), other = Object.keys(t.idle).length ? new Map(run(false, t.idle).map(a => [a.ref, a])) : new Map<string, AutoPower>(), byRef = new Map(board.footprints.map(f => [f.ref, f])), duty = activeCase(board)?.duty ?? 1
  const nets = (f: Footprint | undefined) => [...new Set((f?.pads ?? []).filter(p => p.net && isPin(p)).map(p => p.net))]
  // Verlust, den der Wirkungsgrad einer Stufe verlangt und den ihre Bauteile noch nicht erklären: auf die offenen Teile verteilt, sichtbar als Schätzung
  const rest = new Map<string, { w: number; hi: number; title: string }>()
  for (const s of t.stages) {
    const l = list.filter(a => s.refs.includes(a.ref)), open = l.filter(a => a.how === 'offen' || a.how === 'grob' && a.vague === 'offen'), sum = l.filter(a => !open.includes(a)).reduce((k, a) => k + (a.w ?? 0), 0); if (!open.length) continue
    // Baustein mit eingebauten Schaltern und Übertrager tragen erfahrungsgemäß mehr als ein einzelner Transistor oder eine Drossel (Richtwert)
    const share = (ref: string) => /^(U|IC|PS)\d/.test(ref) ? 6 : /^T\d/.test(ref) ? 2 : 1, all = open.reduce((k, a) => k + share(a.ref), 0)
    for (const a of open) { const old = rest.get(a.ref); rest.set(a.ref, { w: (old?.w ?? 0) + Math.max(0, s.loss[0] - sum) * share(a.ref) / all, hi: (old?.hi ?? 0) + Math.max(0, s.loss[2] - sum) * share(a.ref) / all, title: s.title }) }
  }
  const gndNets = new Set([...t.flows.values()].filter(x => x.why[0] === RETURN).map(x => x.net)), back = new Map<string, number>()
  for (const n of gndNets) for (const x of t.flows.get(n)!.outs) { const f = byRef.get(x.ref), l = nets(f); if (/^(Q|T|M)\d/.test(x.ref) && l.length === 3 && l.filter(m => gndNets.has(m)).length === 2) back.set(x.ref, Math.max(back.get(x.ref) ?? 0, t.flows.get(n)!.outs.filter(y => y.ref === x.ref).reduce((k, y) => k + y.amps, 0))) }
  // Eine Frage entfällt nur, wenn sie auch mit dem größten Strom entfällt und der Strom vollständig bekannt ist; sonst kommt sie zurück
  const stillAsked = (q: AutoPower): AutoPower => {
    const hi = top.get(q.ref); if (!q.skip || !unproven(q) && !(hi && !hi.skip)) return q
    const { skip: _skip, ...o } = q, ask = [hi, list.find(a => a.ref === q.ref)].flatMap(a => a?.basis?.inputs ?? []).filter(i => i.ask), had = o.basis?.inputs ?? []
    return { ...o, ...(o.basis ? { basis: { ...o.basis, inputs: [...had.filter(i => !ask.some(x => x.name === i.name)), ...ask.filter((i, k) => ask.findIndex(x => x.name === i.name) === k)], limits: o.basis.limits?.filter(l => !/^Nicht gefragt: /.test(l)) } } : {}) }
  }
  const one = (a: AutoPower): AutoPower => {
    const f = byRef.get(a.ref), mine = nets(f).map(n => t.flows.get(n)).filter((x): x is NetFlow => !!x && x.amps > 0), least = mine.filter(x => !x.complete && x.why[0] !== RETURN && !((own.get(x.net)?.current ?? 0) >= x.eff && own.get(x.net)?.from === 'net')), hi = top.get(a.ref), r = rest.get(a.ref)
    let q: AutoPower = a
    // Z-Diode als Querregler: Uz mal der Strom, den die Schiene übrig lässt; ohne Last fließt alles durch die Diode
    const z = t.zeners[a.ref]; if (z) { const w = z.amps * z.volts, open = mine.some(x => x.net === z.net && !x.complete); return { ...a, w: w * duty, how: 'berechnet', vague: undefined, current: z.amps, note: `Uz · I: ${String(+z.volts.toPrecision(3)).replace('.', ',')} V mal ${ampSay(z.amps)}${open ? '; die Schiene zieht vielleicht mehr, dann wird es weniger' : ''}`, basis: { method: 'Uz · I, Strom aus dem Vorwiderstand', lo: 0, hi: z.most * z.volts * 1.1, inputs: [{ name: 'Strom', value: ampSay(z.amps), trust: 'geschaetzt', source: 'aus Versorgung und Vorwiderstand hergeleitet', ref: a.ref }], limits: [] } } }
    // Diode, deren Strom der Baum kennt (Freilauf, Gleichrichter, Oder-Verknüpfung): Mittelwert mal Flussspannung
    const im = t.diodes[a.ref]; if (im && f && (a.w === undefined || Math.abs(a.w / im - 0.65) > 0.4 || /angenommen/.test(a.note))) {
      const vf0 = resolvePart(f, input.pkgs.get(a.ref) ?? classify(f), input.lib).data?.vf, vf = vf0 ?? (/SS\d|1N58|B[58]\d|MBR|STPS|SK\d|BAT|SCHOTTKY|PMEG|RB\d|SB\d/i.test(f.value) ? 0.5 : 0.9), w = im * vf, open = mine.some(x => !x.complete && x.why[0] !== RETURN)
      q = { ...a, w, how: vf0 ? 'berechnet' : 'grob', ...(open || !vf0 ? { vague: 'offen' as const } : {}), current: im, note: `Mittelwert ${ampSay(im)} mal ${String(vf).replace('.', ',')} V Flussspannung${vf0 ? '' : ' (Richtwert)'}`, basis: { method: 'Mittelwert des Stroms mal Flussspannung', lo: 0.7 * w, hi: 1.5 * w, inputs: [{ name: 'Strom', value: ampSay(im), trust: 'geschaetzt', source: 'aus Versorgung und Last hergeleitet', ref: a.ref }, { name: 'Flussspannung', value: `${String(vf).replace('.', ',')} V`, trust: vf0 ? 'datenblatt' : 'richtwert', source: vf0 ? 'Bauteildaten' : 'übliche Größe dieser Diodenart', ref: a.ref }], limits: [] } }
      return duty < 1 ? { ...q, w: w * duty } : q
    }
    // Vollbrücke am Gleichstrommotor: Zwei Transistoren leiten, die anderen beiden erst bei umgekehrter Drehrichtung
    if (t.idle[a.ref] && (a.w ?? 0) < 1e-9) { const w = other.get(a.ref)?.w; q = { ...a, w: 0, note: `leitet nur bei umgekehrter Drehrichtung${w ? `, dann ${wattSay(w)}` : ''}`, ...(w === undefined ? { how: 'offen', w: undefined } : {}), basis: { ...(a.basis ?? { method: a.note }), lo: 0, ...(w ? { hi: w } : {}) } }; return q }
    // Kennt der Baum den Strom, fehlt aber ein Bauteilwert, gilt eine belegte Obergrenze aus der Schaltung weiter
    const before = plain.get(a.ref); if (a.how === 'offen' && before && !unproven(before)) q = before
    // Verpolschutz oder Trennung in der Masseleitung: Der ganze Rückstrom fließt hindurch, geteilt auf die gleichen Transistoren daneben
    const gnd = back.get(a.ref); if (gnd && f && unproven(a) && q === a) {
      const d = resolvePart(f, input.pkgs.get(a.ref) ?? classify(f), input.lib).data, r25 = d?.rdsOn ?? catalogLimits(f)?.part?.rdsOn
      if (r25) { const R = r25 * rdsHot(d?.vdsMax, 125) / 1000, w = gnd * gnd * R; return { ...a, w: w * duty, how: 'berechnet', vague: 'offen', current: gnd, note: `I²·R mit ${ampSay(gnd)} Rückstrom und ${String(+(R * 1000).toPrecision(3)).replace('.', ',')} mΩ warm (Mindestwert)`, basis: { method: 'I²·Rds(on) bei 125 °C', inputs: [{ name: 'Strom', value: ampSay(gnd), trust: 'geschaetzt', source: 'Rückstrom aus Versorgung und Last hergeleitet', ref: a.ref }], limits: ['Lasten ohne Angabe fehlen im Strom'] } } }
      return { ...a, note: `${ampSay(gnd)} Rückstrom fließen hindurch, der Einschaltwiderstand ist nicht bekannt`, how: 'offen', w: undefined, basis: { method: 'I²·Rds(on)', inputs: [{ name: 'Einschaltwiderstand', value: '', trust: 'fehlt', ref: a.ref, ask: `Welchen Einschaltwiderstand hat ${a.ref} (${f.value})?` }] } }
    }
    if (r && r.w > 0) { const input: Input = { name: 'Verlust der Stufe', value: wattSay(r.w), trust: 'geschaetzt', source: `${r.title}: Verlust laut Wirkungsgrad abzüglich der gerechneten Bauteile, auf die offenen Teile verteilt`, ref: a.ref }; q = { ...a, w: r.w, how: 'grob', vague: 'offen', note: `Anteil am Verlust von ${r.title}, aus dem Wirkungsgrad geschätzt`, basis: { method: 'Verlust der Stufe aus dem Wirkungsgrad, auf die offenen Teile verteilt (Schätzung)', lo: 0, hi: Math.max(r.w, r.hi), inputs: [input, ...(a.basis?.inputs ?? []).filter(x => x.ask)], limits: ['Die Verteilung auf die Bauteile ist nicht gerechnet'] } } }
    else if (a.w !== undefined && q === a) {
      const max = least.length ? undefined : hi?.basis?.hi ?? hi?.w; if (max !== undefined && max > (a.basis?.hi ?? a.w)) q = { ...q, basis: { ...(a.basis ?? { method: a.note }), hi: max } }
      if (least.length && a.current !== undefined && unproven(before ?? a)) q = { ...q, vague: 'offen', note: /\(Mindestwert/.test(a.note) ? a.note : `${a.note} (Mindestwert: ${least[0].why[0] ?? 'Strom nicht vollständig bekannt'})` }
    }
    // Der Baum darf eine Frage nur schließen, wenn er alle Lastwege kennt
    if (least.length && !unproven(q) && before && unproven(before)) q = { ...q, vague: 'offen', note: /\(Mindestwert/.test(q.note) ? q.note : `${q.note} (Mindestwert: ${least[0].why[0] ?? 'Strom nicht vollständig bekannt'})` }
    return duty < 1 && q.w !== undefined ? { ...q, w: q.w * duty, note: `${q.note}, gemittelt über ${Math.round(duty * 100)} % Einschaltzeit`, ...(q.basis ? { basis: { ...q.basis, ...(q.basis.lo !== undefined ? { lo: q.basis.lo * duty } : {}), ...(q.basis.hi !== undefined ? { hi: q.basis.hi * duty } : {}) } } : {}) } : q
  }
  return list.map(a => stillAsked(one(a)))
}

/** Wie der gerechnete Lastfall heißt, wenn aus den Steckern gerechnet wird. Am Lautsprecher ist das der Sinuston bei voller Aussteuerung, nicht die übliche Last */
export function loadName(board: Board): string | undefined {
  const t = treeOf(board); if (!t?.ready) return undefined
  const c = activeCase(board); return c ? `Fall „${c.name}“` : t.rows.some(r => r.kind === 'ton' && r.role === 'last' && (r.input.amps ?? r.input.watts ?? r.input.ohm)) ? 'Dauerton bei Vollaussteuerung' : 'eingetragene Last'
}

/** So viele Netze rechnet ein Lauf aus dem Baum, die mit dem größten Strom zuerst */
export const TREE_NETS = 24
/** Quellen und Lasten je Netz aus dem Baum, für Spannungsabfall und Engstellen */
export function treeTerms(board: Board, max = TREE_NETS): { terms: NetTerms; left: string[] } {
  const t = treeOf(board), terms: NetTerms = {}, left: string[] = []; if (!t) return { terms, left }
  const parts = new Map(board.footprints.map(f => [f.ref, f])), d = Math.sqrt(activeCase(board)?.duty ?? 1), top = Math.max(0, ...[...t.flows.values()].map(f => f.eff))
  for (const f of [...t.flows.values()].sort((a, b) => b.eff - a.eff)) {
    if (f.eff < Math.max(0.02, top / 500)) continue
    const name = board.nets[f.net], sum = (l: NetFlow['ins']) => { const m = new Map<string, number>(); for (const x of l) m.set(x.ref, (m.get(x.ref) ?? 0) + x.amps); return m }, ins = sum(f.ins), outs = sum(f.outs)
    // Fließt in ein Teil abwechselnd Strom hinein und heraus (Wicklung), zählt es als Quelle; die übrigen Gegenstellen sind Lasten
    const both = [...ins.keys()].filter(r => outs.has(r)); if (both.length) for (const r of both) { outs.delete(r); for (const [k, a] of ins) if (!both.includes(k)) { outs.set(k, (outs.get(k) ?? 0) + a); ins.delete(k) } }
    const pads = (ref: string) => [...new Set((parts.get(ref)?.pads ?? []).filter(p => p.net === f.net && isPin(p) && p.num).map(p => p.num))]
    const src = [...ins.keys()].flatMap(ref => pads(ref).map(pad => ({ ref, pad, role: 'source' as const, current: 0 }))), load = [...outs].flatMap(([ref, a]) => { const l = pads(ref); return l.map(pad => ({ ref, pad, role: 'load' as const, current: a * d / l.length })) }).filter(x => x.current > 1e-6)
    if (!src.length || !load.length) continue
    if (Object.keys(terms).length >= max) { left.push(clean(name)); continue }
    terms[name] = [...src, ...load]
  }
  return { terms, left }
}
/** Plan der Stromrechnung: eigene Angaben je Pin gehen vor, die übrigen Netze kommen aus dem Baum */
export function plugFlow(board: Board, own: NetTerms, auto: AutoPower[], eff: Record<string, number>, volts?: Map<string, number>): FlowPlan & { fromTree: string[] } {
  const plan = planFlow(board, own, auto, eff, volts), { terms } = treeTerms(board), fromTree = Object.keys(terms).filter(n => !own[n]?.length); if (!fromTree.length) return { ...plan, fromTree }
  return { ...plan, terms: { ...plan.terms, ...Object.fromEntries(fromTree.map(n => [n, terms[n]])) }, ready: [...new Set([...plan.ready, ...fromTree])], open: plan.open.filter(x => !fromTree.includes(x.net)), fromTree }
}
