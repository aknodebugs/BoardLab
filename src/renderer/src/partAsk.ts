// Fragen zu den Leistungen der Bauteile, je Bauteil eine Zeile: Aus den offenen Angaben der Verlustrechnung wird, welche Felder dazu
// gehören (Schaltfrequenz, DCR, Ruhestrom … oder gleich die Leistung). Ohne React, geprüft in tests/uiFlow.ts.
import type { Input } from '@core/calc/basis'
import type { Footprint } from '@core/model'
import { libKey } from '@core/parts/resolve'
import type { AutoPower } from '@core/thermal/autoPower'
import type { LossKey } from '@core/thermal/partPower'
import type { Question } from './basisText'

/** Datenblattwerte, die für alle Bauteile dieses Typs gelten (eigene Bibliothek) */
export type TypeKey = 'rdsOn' | 'vf'
export interface PartQuestion extends Question {
  refs: string[]
  loss: LossKey[]
  type: TypeKey[]
  /** Leistung oder Strom lässt sich statt dessen eintragen */
  watts: boolean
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

/**
 * Offene Bauteile zuerst (sie fehlen in der Summe), danach Angaben, die einen breiten Bereich enger machen. Viele Widerstände ohne
 * bekannten Strom werden eine gemeinsame Zeile, gleiche Bauteile mit derselben Frage nach dem Typ ebenso.
 */
export function partQuestions(parts: Footprint[], auto: AutoPower[], powers: Record<string, number>): PartQuestion[] {
  const by = new Map(auto.map(a => [a.ref, a]))
  const rows: { q: PartQuestion; open: boolean; width: number; key: string }[] = [], rs: string[] = []
  const many = parts.filter(f => prio(f.ref) === 6 && by.get(f.ref)?.how === 'offen' && !(f.ref in powers)).length > 3
  for (const f of parts) {
    const a = by.get(f.ref)
    if (!a || f.ref in powers) continue
    const open = a.how === 'offen', asks = (a.basis?.inputs ?? []).filter(i => i.ask && !i.net)
    if (open && many && prio(f.ref) === 6) { rs.push(f.ref); continue }
    if (!asks.length && !open) continue
    const loss = [...new Set(asks.flatMap(lossFor))], type = [...new Set(asks.map(typeFor).filter((x): x is TypeKey => !!x))]
    // Ohne Umrechnung (a.amp) gibt es nur ein Feld in Watt: Dann darf die Frage nicht nach Ampere klingen
    const amps = (i: Input) => !a.amp && !lossFor(i).length && /^Welche[rnm]? \S*[Ss]trom\b/.test(i.ask ?? '')
    const first = asks.find(i => !amps(i))?.ask ?? (asks.length && a.how === 'offen' ? `Welche Leistung setzt ${f.ref} im Betrieb um? In Watt: Spannung am Bauteil mal Strom.` : `Wie viel Leistung setzt ${f.ref} um?`), watts = open && !type.includes('rdsOn') || asks.some(i => WATTS.test(i.name))
    rows.push({ open, width: (a.basis?.hi ?? 0) - (a.basis?.lo ?? 0), key: open && type.length === 1 && !loss.length && !watts ? `${libKey(f.value)}|${type}` : f.ref, q: {
      id: `leistung:${f.ref}`, kind: 'leistung', refs: [f.ref], loss, type, watts,
      input: { name: `Verlustleistung ${f.ref}`, ref: f.ref, ask: first, trust: open ? 'fehlt' : asks[0].trust, value: open ? '' : a.w !== undefined ? `${a.w.toLocaleString('de-DE', { maximumFractionDigits: 3 })} W` : '',
        source: open ? [f.value, a.note.replace(/ – Leistung eintragen$/, '')].filter(Boolean).join(' · ') : undefined }
    } })
  }
  rows.sort((a, b) => Number(b.open) - Number(a.open) || (a.open ? prio(a.q.refs[0]) - prio(b.q.refs[0]) : b.width - a.width))
  const out = new Map<string, PartQuestion>()
  for (const r of rows) {
    const o = out.get(r.key)
    if (!o) out.set(r.key, r.q)
    else { o.refs.push(...r.q.refs); o.input = { ...o.input, name: `Verlustleistung ${names(o.refs)}`, ask: `${o.type[0] === 'rdsOn' ? 'Welchen Einschaltwiderstand Rds(on)' : 'Welche Flussspannung'} nennt das Datenblatt für ${names(o.refs)}?` } }
  }
  if (rs.length) out.set(OPEN_R, { id: `sonst:${OPEN_R}`, kind: 'sonst', refs: rs, loss: [], type: [], watts: false,
    input: { name: OPEN_R, value: '', trust: 'fehlt', ask: `Führt einer von ${rs.length} Widerständen viel Strom?`, source: 'Strom unbekannt; an Signalen ist die Wärme meist vernachlässigbar, im Leistungsteil nicht' } })
  return [...out.values()]
}
/** Fragen nach dem Strom eines Netzes (Vorgabe im Projekt) */
export const netAsks = (auto: AutoPower[]): Input[] => {
  const seen = new Set<string>()
  return auto.flatMap(a => a.basis?.inputs ?? []).filter(i => !!i.ask && !!i.net && !seen.has(i.net) && !!seen.add(i.net))
}
