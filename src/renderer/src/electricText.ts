// Texte der elektrischen Übersicht: Überschrift, Reihenfolge und Zahlen je Netz. Ohne React, damit tests/uiKopf.ts sie prüfen kann.
import type { Board } from '@core/model'
import type { AmpsFrom, NetElectrics, PairElectrics } from '@core/current/overview'
import { pairView, splitPairs } from './pairsText'
import { isGround } from '@core/netNames'

export type HeadTone = 'ok' | 'warn' | 'bad' | 'open'
export interface ElectricHead { tone: HeadTone; title: string; note?: string }
const de = (v: number, d: number) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
/** drei gültige Stellen, bei runden Werten weniger */
const three = (v: number) => { const a = Math.abs(v); return (+v.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3)).toLocaleString('de-DE') }
export const ampText = (a: number) => a >= 1 ? `${three(a)} A` : a >= 1e-3 ? `${three(a * 1e3)} mA` : `${three(a * 1e6)} µA`
export const voltText = (v: number) => v >= 1 ? `${three(v)} V` : v >= 1e-3 ? `${de(v * 1e3, v < 0.01 ? 1 : 0)} mV` : `${de(v * 1e6, 0)} µV`
/** Erwärmung; über 100 K gelten die Kurven der IPC nicht mehr, dann steht keine Zahl da, die genau aussieht */
export const riseText = (k: number, bound = false) => k > 100 ? bound ? 'bis über 100 K' : '> 100 K' : k > 0 && k < 0.1 ? '< 0,1 K' : `${bound ? '≤ ' : ''}+${de(k, k < 10 ? 1 : 0)} K`
/** Woher der Strom kommt, in einem Wort */
export const FROM_SHORT: Record<AmpsFrom, string> = { net: 'eingegeben', class: 'Netzklasse', flow: 'gerechnet', sim: 'Simulation', tree: 'hergeleitet', unknown: '' }

/** Wird das Netz zu warm? Erwärmung über der Grenze oder ein Leiter, der den Strom nicht trägt */
export const tooWarm = (n: NetElectrics, dT = 10) => n.state !== 'ok' && (!!n.rise && n.rise.k > dT || n.current.amps !== undefined && (!!n.narrow && !n.solved && n.current.amps > n.narrow.cap || !!n.vias.load && n.vias.load.amps > n.vias.load.cap))
/** Netze, für die ein Strom überhaupt zählt: mindestens zwei Anschlüsse */
/**
 * Was gegen eine zu schmale Bahn hilft: Breite, die den Netzstrom allein trägt. Aus I = k·ΔT^0,44·(b·d)^0,725 (IPC-2221) folgt bei
 * gleicher Lage, Dicke und Erwärmung b₂ = b₁·(I₂/I₁)^(1/0,725). Nur wenn die Tragfähigkeit der Bahn bekannt und zu klein ist.
 */
export function needText(n: Pick<NetElectrics, 'current' | 'narrow' | 'solved'>, dT: number): string {
  const a = n.current.amps, b = n.narrow
  // mit gerechneter Verteilung fließt durch die Bahn meist weniger als der Netzstrom: keine Breite behaupten
  if (n.solved || a === undefined || !b || !(b.cap > 0) || a <= b.cap) return ''
  const w = Math.ceil(b.w * (a / b.cap) ** (1 / 0.725) * 100) / 100
  return ` Abhilfe: Für ${ampText(a)} braucht eine einzelne Bahn dort mindestens ${de(w, 2)} mm (IPC-2221, +${dT} K); sonst Fläche gießen, dickeres Kupfer oder Strom aufteilen.`
}
export const relevant = (l: readonly NetElectrics[]) => l.filter(n => n.pads > 1)

/** Eine Überschrift für alles. „Nichts zu beheben" steht nur da, wenn jedes Netz und jedes Paar bewertet ist; pairs = null: nicht gerechnet. */
export function electricHead(all: readonly NetElectrics[], dT = 10, pairs: PairElectrics[] | null = []): ElectricHead {
  const head = netHead(all, dT), main = pairs ? splitPairs(pairs).main.map(p => pairView(p).tone) : [], bad = main.filter(t => t === 'warn').length, open = main.filter(t => t === 'info').length
  const word = (n: number) => `${n} Differenzpaar${n === 1 ? '' : 'e'}`, more = (t: string) => ({ ...head, note: [head.note, t].filter(Boolean).join(', ') })
  if (bad) return head.tone === 'bad' || head.tone === 'warn' ? more(`${word(bad)} prüfen`) : { tone: 'warn', title: `${word(bad)} prüfen`, note: head.tone === 'open' ? [head.title, head.note].filter(Boolean).join(', ') : 'Ströme in Ordnung' }
  if (head.tone === 'ok' && (open || !pairs)) return { tone: 'open', title: 'Ströme in Ordnung', note: pairs ? `Impedanz von ${word(open)} nicht sicher` : 'Differenzpaare nicht gerechnet' }
  return head
}
function netHead(all: readonly NetElectrics[], dT: number): ElectricHead {
  const l = relevant(all), bad = l.filter(n => n.state === 'fail'), warn = l.filter(n => n.state === 'warn'), blind = l.filter(n => n.state === 'unknown')
  const noAmps = blind.filter(n => n.current.amps === undefined), power = noAmps.filter(n => n.power), nets = (n: number) => `${n} ${n === 1 ? 'Netz' : 'Netze'}`
  const rest = noAmps.length ? `Strom für ${nets(noAmps.length)} unbekannt` : blind.length ? `${nets(blind.length)} nicht ganz bewertet` : undefined
  if (!l.length) return { tone: 'open', title: 'Keine Netze zu bewerten' }
  const hit = [...bad, ...warn]
  if (hit.length) {
    const warm = hit.filter(n => tooWarm(n, dT)), one = hit.length === 1, all = warm.length === hit.length
    // Als Obergrenze gerechnet ist „zu warm" noch nicht bewiesen
    const sure = bad.length > 0
    return { tone: bad.length ? 'bad' : 'warn', title: all ? sure ? `${nets(hit.length)} ${one ? 'wird' : 'werden'} zu warm` : `${nets(hit.length)} ${one ? 'könnte' : 'könnten'} zu warm werden` : `${nets(hit.length)} prüfen`, ...(rest ? { note: rest } : {}) }
  }
  if (power.length) return { tone: 'open', title: `Strom für ${power.length} Versorgungsnetz${power.length === 1 ? '' : 'e'} unbekannt`, ...(noAmps.length > power.length ? { note: `dazu ${noAmps.length - power.length} Signalnetze ohne Angabe` } : {}) }
  if (blind.length) return l.length === blind.length ? { tone: 'open', title: rest! } : { tone: 'open', title: `${l.length - blind.length} von ${l.length} Netzen in Ordnung`, note: rest! }
  return { tone: 'ok', title: 'Nichts zu beheben', note: `${nets(l.length)} bewertet` }
}

const RANK = { fail: 0, warn: 1, unknown: 2, ok: 2 }
/** Schlechteste zuerst: Befunde, dann nach Erwärmung, dann Versorgungsnetze ohne Strom, zuletzt der Rest nach Namen */
export function electricOrder(all: readonly NetElectrics[]): NetElectrics[] {
  const w = (n: NetElectrics) => n.current.amps !== undefined ? 0 : n.power ? 1 : 2
  return [...relevant(all)].sort((a, b) => RANK[a.state] - RANK[b.state] || w(a) - w(b) || (b.rise?.k ?? -1) - (a.rise?.k ?? -1) || (b.current.amps ?? 0) - (a.current.amps ?? 0) || a.name.localeCompare(b.name, 'de', { numeric: true }))
}
/** Zuerst gezeigt: alle Befunde und bekannten Ströme, dazu die Versorgungsnetze, höchstens `max` */
export const firstNets = (l: readonly NetElectrics[], max = 7) => { const hit = l.filter(n => n.state === 'fail' || n.state === 'warn').length, n = l.filter(x => x.state === 'fail' || x.state === 'warn' || x.current.amps !== undefined || x.power).length; return l.slice(0, Math.max(hit, Math.min(max, n || max))) }

const layerName = (l: string) => l === 'F.Cu' ? 'oben' : l === 'B.Cu' ? 'unten' : 'innen ' + l.replace(/\D/g, '')
/** Lagen, Kupfer und Masseflächen in einer Zeile */
export function boardLine(b: Board): string {
  const L = b.copperLayers, um = (l: string) => { const t = b.copperThickness[l]; return t > 0 ? `${(Math.round(t * 1e4) / 10).toLocaleString('de-DE')} µm` : 'Dicke unbekannt' }
  const outer = [...new Set([L[0], L[L.length - 1]].filter(Boolean).map(um))].join('/'), inner = [...new Set(L.slice(1, -1).map(um))].join('/')
  // Massefläche: gefülltes Kupfer an Masse über mindestens der halben Platine
  const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, a, i) => { const q = p[(i + 1) % p.length]; return s + a.x * q.y - q.x * a.y }, 0)) / 2
  const need = (b.outline[0]?.length ? area(b.outline[0]) : (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY)) / 2
  const gnd = L.filter(l => b.zones.filter(z => z.layer === l && z.filled && !z.tear && isGround(b.nets[z.net] ?? '')).reduce((s, z) => s + z.polys.reduce((t, q) => t + area(q), 0), 0) >= need && need > 0)
  return [`${L.length} ${L.length === 1 ? 'Lage' : 'Lagen'}`, inner ? `Kupfer ${outer} außen, ${inner} innen` : `Kupfer ${outer}`, gnd.length ? `Massefläche ${gnd.map(layerName).join(', ')}` : 'keine große Massefläche'].join(' · ')
}
