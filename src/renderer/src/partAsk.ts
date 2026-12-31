// Fragen zu den Leistungen der Bauteile, je Bauteil eine Zeile: Aus den offenen Angaben der Verlustrechnung wird, welche Felder dazu
// gehören (Schaltfrequenz, DCR, Ruhestrom … oder gleich die Leistung). Ohne React, geprüft in tests/uiFlow.ts.
import type { Input } from '@core/calc/basis'
import type { Footprint } from '@core/model'
import { libKey } from '@core/parts/resolve'
import type { AutoPower } from '@core/thermal/autoPower'
import type { LossKey } from '@core/thermal/partPower'
import { NOT_ASKED, type Question } from './basisText'

/** Datenblattwerte, die für alle Bauteile dieses Typs gelten (eigene Bibliothek) */
export type TypeKey = 'rdsOn' | 'vf'
export interface PartQuestion extends Question {
  refs: string[]
  loss: LossKey[]
  type: TypeKey[]
  /** Leistung oder Strom lässt sich statt dessen eintragen */
  watts: boolean
  /** Gefragt ist nach Netzspannungen: Felder in Volt für diese Netze */
  volts?: string[]
}
export const isPartQuestion = (q: Question): q is PartQuestion => 'refs' in q

const LOSS: [RegExp, LossKey[]][] = [[/^DCR /, ['dcr']], [/^Ruhestrom /, ['iq']], [/^Wirkungsgrad /, ['efficiency']], [/^Schaltfrequenz /, ['fsw', 'tr', 'tf']], [/^Schaltzeiten /, ['tr', 'tf']], [/^Sperrspannung /, ['vds']]]
const TYPE: [RegExp, TypeKey][] = [[/^Rds\(on\) /, 'rdsOn'], [/^Flussspannung /, 'vf']]
const WATTS = /^(Leistung|Strom durch|Drainstrom|Ausgangsstrom|Ausgangsspannung|Spannungen|Widerstandswert|Einschaltdauer|Betriebsart)/
export const lossFor = (i: Input): LossKey[] => LOSS.find(([re]) => re.test(i.name))?.[1] ?? []
export const typeFor = (i: Input): TypeKey | undefined => TYPE.find(([re]) => re.test(i.name))?.[1]

const ORDER = ['U', 'IC', 'Q', 'T', 'D', 'L', 'R', 'LED']
const prio = (ref: string) => { const k = ORDER.indexOf(ref.match(/^[A-Za-z]+/)?.[0].toUpperCase() ?? ''); return k < 0 ? 99 : k }
export const OPEN_R = 'Verlustleistung von Widerständen'
const names = (l: string[]) => l.length > 4 ? `${l.slice(0, 3).join(', ')} und ${l.length - 3} weitere` : l.length > 1 ? `${l.slice(0, -1).join(', ')} und ${l[l.length - 1]}` : l[0]

/** Frage für mehrere gleiche Bauteile: „U2 und U3 (UCC27524)" statt nur „U2" */
export function askAll(ask: string, ref: string, value: string, refs: string[]): string {
  if (refs.length < 2) return ask
  const one = [value ? `${ref} (${value})` : '', ref].find(x => x && ask.includes(x)); if (!one) return `${ask.replace(/\?$/, '')} für ${names(refs)}?`
  const all = `${names(refs)}${value ? ` (${value})` : ''}`, [a, ...b] = ask.split(one), pre: [RegExp, string][] = [[/der Spule $/, `der Spulen ${all}`], [/\bdurch $/, `durch jeden von ${all}`], [/\bvon $/, `von ${all}`], [/für $/, `für ${all}`], [/^Wird $/, `Werden ${all}`]]
  const hit = pre.find(([re]) => re.test(a)); return (hit ? a.replace(hit[0], hit[1]) : a + `jeder von ${all}`) + b.join(one)
}

/**
 * Eine Frage je Bauteiltyp und Angabe, die mit der größten Wirkung auf die Temperatur zuerst; ganz unbekannte Leistungen fehlen in der Summe und stehen davor.
 * Viele Widerstände ohne bekannten Strom werden eine gemeinsame Zeile. Was die Temperatur kaum ändert, fragt schon autoPower.ts nicht (ASK_K).
 */
export function partQuestions(parts: Footprint[], auto: AutoPower[], powers: Record<string, number>): PartQuestion[] {
  const by = new Map(auto.map(a => [a.ref, a]))
  const rows: { q: PartQuestion; open: boolean; weight: number; key: string; value: string; ask: string }[] = [], rs: string[] = []
  const many = parts.filter(f => prio(f.ref) === 6 && by.get(f.ref)?.how === 'offen' && !(f.ref in powers)).length > 3
  for (const f of parts) {
    const a = by.get(f.ref)
    if (!a || f.ref in powers) continue
    const open = a.how === 'offen', all = (a.basis?.inputs ?? []).filter(i => i.ask), asks = all.filter(i => !i.net)
    // Fehlt nur der Strom eines Netzes, steht dafür schon eine Frage da (netAsks); sie gilt für alle Teile an diesem Netz
    if (open && all.length && !asks.length) continue
    if (open && many && prio(f.ref) === 6) { rs.push(f.ref); continue }
    if (!asks.length && !open) continue
    const loss = [...new Set(asks.flatMap(lossFor))], type = [...new Set(asks.map(typeFor).filter((x): x is TypeKey => !!x))]
    // Ohne Umrechnung (a.amp) gibt es nur ein Feld in Watt: Dann darf die Frage nicht nach Ampere klingen
    const amps = (i: Input) => !a.amp && !lossFor(i).length && /^Welche[rnm]? \S*[Ss]trom\b/.test(i.ask ?? ''), volts = asks.some(i => /^Spannungen /.test(i.name)) && a.nets?.length ? a.nets : undefined
    const first = asks.find(i => !amps(i))?.ask ?? (asks.length && a.how === 'offen' ? `Welche Leistung setzt ${f.ref} im Betrieb um? In Watt: Spannung am Bauteil mal Strom.` : `Wie viel Leistung setzt ${f.ref} um?`), watts = !volts && (open && !type.includes('rdsOn') || asks.some(i => WATTS.test(i.name)))
    // Dieselben Netze zählen mit: Zwei gleiche Regler an verschiedenen Schienen brauchen zwei Antworten
    rows.push({ open, weight: a.effectK ?? (a.basis?.hi ?? 0) - (a.basis?.lo ?? 0), key: `${libKey(f.value) || f.ref}|${prio(f.ref)}|${loss}|${type}|${watts}|${volts ?? ''}`, value: f.value, ask: first, q: {
      id: `leistung:${f.ref}`, kind: 'leistung', refs: [f.ref], loss, type, watts, ...(volts ? { volts } : {}), ...(a.effectK !== undefined && !open ? { effect: a.effectK } : {}),
      input: { name: `Verlustleistung ${f.ref}`, ref: f.ref, ask: first, trust: open ? 'fehlt' : asks[0].trust, value: open ? '' : a.w !== undefined ? `${a.w.toLocaleString('de-DE', { maximumFractionDigits: 3 })} W` : '',
        source: open ? [f.value, a.note.replace(/ – Leistung eintragen$/, '')].filter(Boolean).join(' · ') : a.effectK !== undefined ? `${a.note.split(/; |: /)[0]} · ändert die Temperatur dieses Bauteils um höchstens ${Math.round(a.effectK)} K` : undefined }
    } })
  }
  // Je Zeile zählt, was alle Bauteile dieses Typs zusammen ausmachen
  const out = new Map<string, { q: PartQuestion; open: boolean; weight: number; row: typeof rows[number] }>()
  for (const r of rows) {
    const o = out.get(r.key)
    if (!o) { out.set(r.key, { q: r.q, open: r.open, weight: r.weight, row: r }); continue }
    o.q.refs.push(...r.q.refs); o.weight = Math.max(o.weight, r.weight); if (r.q.effect !== undefined) o.q.effect = Math.max(o.q.effect ?? 0, r.q.effect)
    o.q.input = { ...o.q.input, name: `Verlustleistung ${names(o.q.refs)}`, ask: askAll(o.row.ask, o.q.refs[0], o.row.value, o.q.refs) }
  }
  const list = [...out.values()].sort((a, b) => Number(b.open) - Number(a.open) || (a.open ? prio(a.q.refs[0]) - prio(b.q.refs[0]) || b.q.refs.length - a.q.refs.length : b.weight - a.weight)).map(x => x.q)
  if (rs.length) list.push({ id: `sonst:${OPEN_R}`, kind: 'sonst', refs: rs, loss: [], type: [], watts: false,
    input: { name: OPEN_R, value: '', trust: 'fehlt', ask: `Führt einer von ${rs.length} Widerständen viel Strom?`, source: 'Strom unbekannt; an Signalen ist die Wärme meist vernachlässigbar, im Leistungsteil nicht' } })
  // Wonach mit Grund nicht gefragt wird, steht dabei, zählt aber nicht als offen (basisNote.tsx zeigt es unter der Liste)
  for (const x of notAsked(parts, auto, powers)) list.push({ id: `${NOT_ASKED}${x.refs[0]}`, kind: 'sonst', refs: x.refs, loss: [], type: [], watts: false, input: { name: `Leistung ${names(x.refs)}`, value: '', trust: 'geschaetzt', source: notAskedText(x) } })
  return list
}
export interface NotAsked { refs: string[]; value: string; why: string }
/** Angaben, die fehlen oder ungenau sind, nach denen aber niemand gefragt wird, weil keine Antwort etwas ändern könnte: je Bauteiltyp eine Zeile mit Grund */
export function notAsked(parts: Footprint[], auto: AutoPower[], powers: Record<string, number>): NotAsked[] {
  const by = new Map(auto.map(a => [a.ref, a])), out = new Map<string, NotAsked & { w: number }>()
  for (const f of parts) {
    const a = by.get(f.ref); if (!a?.skip || f.ref in powers) continue
    const k = `${libKey(f.value) || f.ref}|${prio(f.ref)}`, w = a.basis?.hi ?? a.w ?? 0, o = out.get(k)
    if (!o) out.set(k, { refs: [f.ref], value: f.value, why: a.skip, w }); else { o.refs.push(f.ref); if (w > o.w) { o.w = w; o.why = a.skip } }
  }
  return [...out.values()].sort((a, b) => b.w - a.w).map(({ w: _w, ...x }) => x)
}
export const notAskedText = (x: NotAsked): string => `${names(x.refs)}${x.value ? ` (${x.value})` : ''}: ${x.refs.length > 1 ? 'je Stück ' : ''}${x.why}`
/** Fragen nach dem Strom eines Netzes (Vorgabe im Projekt) */
export const netAsks = (auto: AutoPower[]): Input[] => {
  const seen = new Set<string>()
  return auto.flatMap(a => a.basis?.inputs ?? []).filter(i => !!i.ask && !!i.net && !seen.has(i.net) && !!seen.add(i.net))
}
