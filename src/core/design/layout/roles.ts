// Rollen der Bauteile und ihre Zugehörigkeit: Welches Kleinteil gehört zu welchem Baustein, Stecker, Taster – und an welchen
// Pin? Arbeitet aus der Netzliste und nutzt die Bausteinkennung (place.group), wenn es sie gibt. So gilt dasselbe für
// Platinen aus dem Baukasten, für von Hand zusammengesetzte Schaltpläne und für eingelesene fremde Platinen.
import type { Board, Footprint } from '../../model'
import { isFiducial, isTestPoint } from '../../model'
import { isGround, netRole } from '../../netNames'
import { isAntenna, isConnector } from '../place'

export type Kind = 'rf' | 'conn' | 'ic' | 'button' | 'led' | 'fet' | 'pass' | 'hole'
export interface PartInfo {
  fi: number; ref: string; kind: Kind; group: string; block: string
  /** Teil, an dem es hängt (Platz in footprints); fehlt = eigene Einheit */
  owner?: number
  /** Stützkondensator: Netz und Pads (Nummern) des Versorgungspins, an den er gehört */
  pin?: { net: number; pads: string[] }
  /** Kapazität in Farad (nur Kondensatoren gegen Masse) */
  farad?: number
  /** Schutzbauteil, das unmittelbar an den Stecker gehört */
  guard?: boolean
  /** Stärke der Bindung – bestimmt die Reihenfolge beim Setzen */
  link: number
  /** darf an jedem Pad des Netzes in der Einheit sitzen, nicht nur an dem des Bezugsteils (Diode am Schaltknoten) */
  any?: boolean
}
export interface Roles { parts: Map<number, PartInfo>; gnd: boolean[]; rail: boolean[]; /** Controller oder Funkmodul */ mcu?: number }

const idOf = (f: Footprint) => f.props.FootprintId ?? f.lib
const GUARD = /USBLC|\bTVS|\bESD|SMBJ|SMAJ|SMF\d|PESD|TPD\dE|SP05|PRTR|SRV05|\bNUP|PSM712|SM712|\bPTC\b|Polyfuse/i
/** Kapazität aus dem Wert („100n", „10µF/50V", „2,2µF", „4u7"); NaN = nicht lesbar */
export function faradOf(v: string): number {
  const m = /(\d+(?:[.,]\d+)?)\s*([pnuµμm])(\d*)/i.exec(v)
  if (!m) return NaN
  const k: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3 }
  return Number(m[1].replace(',', '.') + (m[3] && !/[.,]/.test(m[1]) ? '.' + m[3] : '')) * (k[m[2].toLowerCase()] ?? NaN)
}

export function analyse(board: Board, skip: Set<number> = new Set()): Roles {
  const gnd = board.nets.map((n, i) => i > 0 && isGround(n)), fps = board.footprints
  const place = new Map((board.schematic?.symbols ?? []).filter(s => s.place && s.ref).map(s => [s.ref, s.place!.group]))
  const on = new Map<number, Set<number>>()   // Netz → Bauteile
  fps.forEach((f, i) => f.pads.forEach(p => { if (p.net > 0 && p.type !== 'np_thru') (on.get(p.net) ?? on.set(p.net, new Set()).get(p.net)!).add(i) }))
  const netsOf = (i: number) => [...new Set(fps[i].pads.filter(p => p.net > 0 && p.type !== 'np_thru').map(p => p.net))]
  const parts = new Map<number, PartInfo>()
  fps.forEach((f, fi) => {
    // Logos und Beschriftungen ohne Pads bleiben, wo sie sind
    if (skip.has(fi) || isFiducial(f) || isTestPoint(f) || !f.pads.length) return
    const id = idOf(f), n = new Set(f.pads.map(p => p.num)).size
    const kind: Kind = /MountingHole|Mounting_?Hole/i.test(id) || (!!f.pads.length && f.pads.every(p => p.type === 'np_thru')) || (/^M?H\d/i.test(f.ref) && f.pads.every(p => p.net <= 0 || gnd[p.net])) ? 'hole' : isAntenna(f) ? 'rf' : isConnector(f) ? 'conn'
      : /^(SW|S|ENC)\d/i.test(f.ref) || /Button_Switch|Rotary_Encoder/i.test(id) ? 'button' : /^LED_/i.test(id.slice(id.indexOf(':') + 1)) && n <= 2 ? 'led'
      : /^(Q|T)\d/i.test(f.ref) || (/TO-252|SOT-23\b(?!-)/i.test(id) && n === 3 && !/^(U|IC|D)/i.test(f.ref)) ? 'fet' : /^(U|IC|K|RL)\d/i.test(f.ref) || n >= 5 ? 'ic' : 'pass'
    const group = place.get(f.ref) ?? f.ref
    parts.set(fi, { fi, ref: f.ref, kind, group, block: group.includes(':') ? group.slice(0, group.indexOf(':')) : '', link: 0, ...(GUARD.test(f.value + ' ' + f.lib) || /^F\d/i.test(f.ref) ? { guard: true } : {}) })
  })
  // Schienen: Name oder mindestens drei Kondensatoren gegen Masse
  const caps: number[] = []
  for (const p of parts.values()) {
    const f = fps[p.fi], ns = netsOf(p.fi)
    if (p.kind === 'pass' && /^C\d/i.test(p.ref) && ns.length === 2 && gnd[ns[0]] !== gnd[ns[1]]) { p.farad = faradOf(f.value); caps.push(p.fi) }
  }
  const hot = (i: number) => netsOf(i).find(n => !gnd[n])!
  const nCap = new Map<number, number>(); for (const c of caps) nCap.set(hot(c), (nCap.get(hot(c)) ?? 0) + 1)
  const rail = board.nets.map((n, i) => i > 0 && !gnd[i] && (netRole(n).role === 'rail' || (nCap.get(i) ?? 0) >= 3))
  // Controller: Funkmodul, sonst der Baustein mit den meisten belegten Pins
  const ics = [...parts.values()].filter(p => p.kind === 'ic' || p.kind === 'rf')
  let mcu = ics.find(p => p.kind === 'rf')?.fi ?? [...parts.values()].find(p => /^Module:(?!Pololu)/.test(idOf(fps[p.fi])))?.fi
  if (mcu === undefined) { const c = ics.filter(p => fps[p.fi].pads.length >= 20).sort((a, b) => netsOf(b.fi).length - netsOf(a.fi).length)[0]; mcu = c?.fi }

  // ── Stützkondensatoren: jeder Versorgungspin bekommt zuerst den kleinsten eigenen, danach folgen die großen ──
  /** Wandler, deren Leistungsteil als Gruppe gesetzt wird */
  const core = new Set<number>()
  interface Need { ic: PartInfo; net: number; pads: string[]; x: number; y: number; caps: number; small: number }
  const needs: Need[] = []
  for (const u of ics) {
    if (u.guard && !caps.some(c => parts.get(c)!.group === u.group)) continue
    for (const p of fps[u.fi].pads) {
      if (p.net <= 0 || gnd[p.net] || !nCap.has(p.net)) continue
      const n = needs.find(q => q.ic === u && q.net === p.net && Math.hypot(q.x - p.at.x, q.y - p.at.y) < 2.7)
      if (n) n.pads.push(p.num); else needs.push({ ic: u, net: p.net, pads: [p.num], x: p.at.x, y: p.at.y, caps: 0, small: 0 })
    }
  }
  const val = (c: number) => { const v = parts.get(c)!.farad!; return Number.isFinite(v) ? v : 1e-7 }
  // Schaltpins, Freigaben und Rückführungen sind keine Versorgungspins
  const isFeed = (n: Need) => { const f = fps[n.ic.fi], names = f.pads.filter(p => n.pads.includes(p.num)).map(p => p.pin ?? ''); return names.some(s => s) && names.every(s => /^(~?\{?EN|FB|SW|LX|CE|SHDN|NRST|~?\{?RST|IO\d|GPIO\d|P[A-H]\d)/i.test(s)) }
  // ── Abwärtswandler: Eingangskondensator, Diode, Spule und Ausgangskondensatoren sind eine Gruppe. Den Ausgang misst der Regler nur über
  // seinen Teiler, die Kondensatoren dort gehören deshalb an die Spule – sonst zögen sie zum nächsten Baustein der Schiene.
  const groupOf = (p: PartInfo) => p.group.includes(':') ? p.group : ''
  for (const u of ics) {
    const f = fps[u.fi], sw = f.pads.filter(p => p.net > 0 && /^(SW|LX|PH)$/i.test(p.pin ?? '')), n = sw[0]?.net
    if (u.fi === mcu || n === undefined || sw.some(p => p.net !== n) || netsOf(u.fi).length < 4) continue
    const near = [...on.get(n)!].map(i => parts.get(i)).filter((p): p is PartInfo => !!p && p !== u && p.owner === undefined && netsOf(p.fi).length === 2)
    const other = (p: PartInfo) => netsOf(p.fi).find(m => m !== n)!, coil = near.find(p => /^L\d/i.test(p.ref)), out = coil && other(coil)
    if (!coil || out === undefined || gnd[out] || needs.some(q => q.ic === u && q.net === out && !isFeed(q))) continue
    const at = (p: PartInfo, link: number, any = false) => { p.owner = u.fi; p.link = link; if (any) p.any = true; p.pin = { net: n, pads: sw.map(q => q.num) } }
    for (const p of near) if (/^D\d/i.test(p.ref) && gnd[other(p)]) at(p, 97, true); else if (/^C\d/i.test(p.ref) && netsOf(u.fi).includes(other(p)) && !gnd[other(p)]) at(p, 99)
    at(coil, 98)
    const g = groupOf(u), big = caps.filter(c => hot(c) === out && val(c) >= 4e-6 && parts.get(c)!.owner === undefined && (g ? parts.get(c)!.group === g : true)).sort((a, b) => val(b) - val(a) || a - b).slice(0, g ? 9 : 2)
    for (const c of big) { const p = parts.get(c)!; p.owner = coil.fi; p.link = 96; p.pin = { net: out, pads: fps[coil.fi].pads.filter(q => q.net === out).map(q => q.num) } }
    core.add(u.fi)
  }
  for (const c of [...caps].sort((a, b) => val(a) - val(b) || a - b)) {
    if (parts.get(c)!.owner !== undefined) continue
    const p = parts.get(c)!, net = hot(c), all = needs.filter(n => n.net === net && !isFeed(n)), own = all.filter(n => n.ic.group === p.group), small = val(c) < 1e-6
    // Ausgangskondensatoren eines Schaltreglers bleiben an ihrer Spule, auch wenn der Regler selbst nur über den Teiler am Ausgang hängt
    const list = own.length ? own : p.group.includes(':') && [...parts.values()].some(q => q.group === p.group && (q.kind === 'ic' || (!small && /^L\d/i.test(q.ref))) && q.fi !== c && netsOf(q.fi).includes(net)) ? [] : all
    if (!list.length) continue
    // Regler brauchen zuerst ihre großen Kondensatoren, alle anderen Bausteine zuerst 100 nF
    const regs = (n: Need) => fps[n.ic.fi].pads.length <= 8 && /Regulator|TO-?263|SOT-223|TSOT|SOT-89/i.test(idOf(fps[n.ic.fi]) + ' ' + (board.schematic?.symbols.find(s => s.ref === n.ic.ref)?.def ?? '')) ? 1 : 0
    const rank = (n: Need) => (small ? n.small * 10 + (own.length ? 0 : regs(n) * 5) : n.caps - n.small ? 20 + n.caps : 0) + (small ? 0 : own.length ? 0 : (1 - regs(n)) * 2) + (n.caps ? 0.5 : 0) - fps[n.ic.fi].pads.length / 1000
    const best = list.reduce((a, b) => rank(b) < rank(a) - 1e-9 ? b : a)
    best.caps++; if (small) best.small++
    p.owner = best.ic.fi; p.pin = { net, pads: best.pads }; p.link = small ? 100 : core.has(best.ic.fi) && val(c) < 5e-5 ? 99.5 : 60
  }

  // ── übrige Teile: stärkste Verbindung zu einem Ankerteil, Ketten sind erlaubt (Quarz → Lastkondensatoren) ──
  const signalTo = (i: number, j: number) => netsOf(i).filter(n => !gnd[n] && on.get(n)!.has(j))
  const isXtal = (i: number) => /^(Y|X)\d/i.test(fps[i].ref) || /Crystal|Oscillator/i.test(idOf(fps[i]))
  const strength = (a: PartInfo, b: PartInfo): number => {
    let s = 0, shared = 0
    for (const n of signalTo(a.fi, b.fi)) {
      const k = on.get(n)!.size, name = (board.nets[n] ?? '').split('/').pop()!.toUpperCase()
      shared++
      // Schienen verbinden alles mit allem: sie zählen nur für Schutzteile und am Stecker
      if (rail[n] && (k > 4 || !(a.guard || b.guard || b.kind === 'conn'))) continue
      let w = 10 / Math.max(1, k - 1)
      if (b.fi === mcu) w *= a.kind === 'pass' && /(^|_)(EN|N?RST|RESET|RUN|BOOT|IO0|CHIP_PU)$/.test(name) ? 1.5 : 0.7
      if (isXtal(b.fi) || isXtal(a.fi)) w *= 1.6
      s += w
    }
    if (!shared) return 0
    // Taster an der Auswahlleitung des Flash: Der Widerstand sitzt am Flash, sonst hängt die lange Leitung zum Taster am schnellen Bus
    if (b.kind === 'button' && /^R\d/i.test(a.ref) && netsOf(a.fi).some(n => /QSPI|FLASH_(?:CS|SS)/i.test(board.nets[n] ?? ''))) return 0.1
    if (a.group === b.group && a.group.includes(':')) s += 3
    if (b.kind === 'conn' || parts.get(b.owner ?? -1)?.kind === 'conn') {
      // Schutz an den Stecker; Schalter und Freilaufdiode an die Klemme ihrer Last
      if (a.guard) s += b.kind === 'conn' ? 60 : 50
      else if (b.kind === 'conn' && a.kind === 'fet' && signalTo(a.fi, b.fi).some(n => on.get(n)!.size <= 5)) s += 30
      else if (b.kind === 'conn' && /^D\d/i.test(a.ref) && signalTo(a.fi, b.fi).length >= 2) s += 40
      // Verpolschutz hinter Sicherung und TVS
      else if (a.kind === 'fet' && b.guard && signalTo(a.fi, b.fi).some(n => on.get(n)!.size <= 6)) s += 25
    }
    return s
  }
  const root = (p: PartInfo): boolean => p.kind === 'rf' || p.kind === 'conn' || p.kind === 'button' || (p.kind === 'ic' && !(p.guard && [...parts.values()].some(q => q.kind === 'conn' && signalTo(p.fi, q.fi).length)))
    // Anzeige-LED: eigene Einheit, außer sie hängt unmittelbar an einem Baustein, der nicht der Controller ist (Ladeanzeige)
    || (p.kind === 'led' && !ics.some(u => u.fi !== mcu && signalTo(p.fi, u.fi).some(n => !rail[n])))
  // Relais mit eigener Klemme: Kontakte und Klemme teilen mindestens zwei Netze, die sonst niemand hat – ein Kanal, eine Einheit
  for (const k of ics) {
    if (!/^(K|RL|REL)\d/i.test(k.ref) && !/Relay|Relais/i.test(idOf(fps[k.fi]))) continue
    const j = [...parts.values()].filter(q => q.kind === 'conn').map(q => ({ q, n: signalTo(k.fi, q.fi).filter(n => on.get(n)!.size === 2).length })).sort((a, b) => b.n - a.n)[0]
    if (j && j.n >= 2) { k.owner = j.q.fi; k.link = 200 }
  }
  const done = new Set([...parts.values()].filter(p => root(p) || p.kind === 'hole').map(p => p.fi))
  const size = new Map<number, number>()
  const rootOf = (i: number): number => { let k = i; for (let n = 0; n < 50; n++) { const o = parts.get(k)?.owner; if (o === undefined) return k; k = o } return k }
  for (const p of parts.values()) if (p.owner !== undefined) { done.add(p.fi); size.set(rootOf(p.fi), (size.get(rootOf(p.fi)) ?? 0) + 1) }
  // nur Teile, die ein Netz außer Masse teilen, kommen in Frage; Schienen mit sehr vielen Teilen tragen nichts bei
  const mates = new Map<number, Set<number>>([...parts.keys()].map(i => [i, new Set(netsOf(i).filter(n => !gnd[n] && on.get(n)!.size <= 40).flatMap(n => [...on.get(n)!]).filter(j => j !== i && parts.has(j)))]))
  const links = new Map<number, Map<number, number>>()
  for (;;) {
    let bs = 0, ba: PartInfo | undefined, bb: PartInfo | undefined
    for (const a of parts.values()) {
      if (done.has(a.fi)) continue
      const m = links.get(a.fi) ?? links.set(a.fi, new Map()).get(a.fi)!
      for (const i of mates.get(a.fi)!) {
        if (!done.has(i)) continue
        const b = parts.get(i)!
        if (b.kind === 'hole' || (b.farad !== undefined && b.pin)) continue
        // die Stärke ändert sich nicht mehr, sobald b zugeordnet ist
        let s = m.get(i) ?? NaN
        if (s !== s) m.set(i, s = strength(a, b))
        // sehr große Einheiten nicht weiter wachsen lassen
        if ((size.get(rootOf(i)) ?? 0) > 12) s *= 0.5
        if (s > bs + 1e-9) { bs = s; ba = a; bb = b }
      }
    }
    if (!ba || !bb || bs < 2.4) {
      // nichts hängt mehr eng genug: das Teil mit den meisten Netzen wird selbst zum Anker (Verpolschutz, Transistorstufe, Teiler)
      const rest = [...parts.values()].filter(p => !done.has(p.fi)).sort((a, b) => (b.kind === 'fet' ? 9 : 0) + netsOf(b.fi).length - (a.kind === 'fet' ? 9 : 0) - netsOf(a.fi).length || a.fi - b.fi)[0]
      if (!rest) break
      done.add(rest.fi); continue
    }
    ba.owner = bb.fi; ba.link = bs
    if (isXtal(ba.fi)) ba.link = 90
    done.add(ba.fi); size.set(rootOf(bb.fi), (size.get(rootOf(bb.fi)) ?? 0) + 1)
  }
  // Quarz, sein Vorwiderstand und die Lastkondensatoren vor den großen Kondensatoren setzen, sonst nehmen die ihm den Platz am Baustein
  for (const y of parts.values()) if (isXtal(y.fi)) for (const n of netsOf(y.fi)) if (!gnd[n] && !rail[n]) for (const i of on.get(n)!) {
    const p = parts.get(i); if (!p || p === y || p.kind !== 'pass' || p.owner === undefined) continue
    p.link = Math.max(p.link, y.owner === i ? 91 : 89)
  }
  return { parts, gnd, rail, mcu }
}
/** Einheit eines Teils: das Ankerteil am Ende der Kette */
export function rootOf(r: Roles, fi: number): number { let k = fi; for (let n = 0; n < 50; n++) { const o = r.parts.get(k)?.owner; if (o === undefined) return k; k = o } return k }
