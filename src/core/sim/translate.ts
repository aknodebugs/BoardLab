// Schaltplan/Netzliste → Simulationsnetz. Es wird nur simuliert, was ein Modell hat; alles andere steht in `parts`
// mit Status „nicht simuliert“ und Grund – nichts wird stillschweigend weggelassen oder angenommen. Werte, die nicht aus
// dem Schaltplan oder der Bauteildatenbank stammen, tragen eine Kennzeichnung „geschätzt“ (meta.est).
import type { Board } from '../model'
import { parseOhms, parseFarads } from '../export/passiveValues'
import { findSeed, type PartData } from '../parts/db'
import { railVoltage } from '../parts/resolve'
import { padRoles, regulatorOut, netVoltages } from '../review/voltages'
import { dcWave, VT_DEFAULT, type SimElem, type SimNetlist, type Wave, type Meta } from './netlist'

/** Ein Bauteil in der Form, die der Übersetzer braucht (aus Platine/Schaltplan oder von Hand für Tests) */
export interface SimPart {
  ref: string; value: string; lib?: string; props?: Record<string, string>
  pads: { num: string; net: string }[]
  dnp?: boolean
  /** Pinname je Pad-Nummer in Großbuchstaben (z. B. { '1': 'K', '2': 'A' }, { '1': 'VIN' }) */
  roles?: Record<string, string>
  /** Datenbankeintrag (Regler, MOSFET, Diode …) */
  seed?: PartData
}
export interface SimSource { net: string; v: number; rs?: number; wave?: Wave }
export interface SimLoad { net: string; r?: number; i?: number }
export interface TranslateOptions {
  /** Einspeisungen. Fehlt die Angabe, werden sie aus Netzname und Steckern abgeleitet (und als angenommen gekennzeichnet). */
  sources?: SimSource[]
  /** Lasten für Netze, an denen nicht simulierte Bausteine hängen (ohne sie fehlt deren Strom) */
  loads?: SimLoad[]
  /** Taster/Schalter geschlossen (Kennung → true) */
  closed?: Record<string, boolean>
  /** Spannungen aus der Spannungsverfolgung (Netz → V, Herkunft) für die Auto-Einspeisung */
  hints?: Record<string, { v: number; how: string }>
  /** nach Auto-Einspeisung suchen (Standard: nur ohne eigene Einspeisungen) */
  auto?: boolean
}
export type PartStatus = 'simuliert' | 'angenommen' | 'nicht simuliert' | 'ohne Wirkung' | 'nicht bestückt'
export interface PartReport {
  ref: string; value: string; status: PartStatus
  /** was gerechnet wird, bzw. warum nicht */
  model: string
  /** geschätzte Parameter mit Begründung */
  est?: Record<string, string>
}
export interface Translation {
  netlist: SimNetlist
  parts: PartReport[]
  /** angewandte Einspeisungen mit Herkunft */
  sources: { net: string; v: number; how: string; assumed: boolean }[]
  warnings: string[]
}

const GND_RE = /^\/?([ADPS]?GND\w*|VSS\w*|0V|MASSE|EARTH)$/i
const prefixOf = (ref: string) => (ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const PROTECTION = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMF\d|P6KE|P4SMA|PESD|USBLC|TPD\d|PRTR|SRV05|ZENER|BZX|BZT|MMSZ|BZV|\bZ\d|ZD/i
const SCHOTTKY = /SS\d|1N58|BAT|MBR|SB\d|SK\d|B5819|PMEG|RB\d|schottky/i
const num = (s: string) => parseFloat(s.replace(',', '.'))
const de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')

/** Induktivität in Henry aus „10u", „4.7uH", „100µH", „2m2" */
export function parseHenries(text: string): number | undefined {
  const s = text.trim()
  let m = /^(\d+)([nuµμm])(\d+)\s*H?(?![A-Za-z0-9])/.exec(s)
  const mult: Record<string, number> = { n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3 }
  if (m) return num(`${m[1]}.${m[3]}`) * mult[m[2]]
  m = /^(\d+(?:[.,]\d+)?)\s*([nuµμm])H?(?![A-Za-z0-9])/.exec(s)
  return m ? num(m[1]) * mult[m[2]] : undefined
}

/** LED-Durchlassspannung nach Farbe: grobe Richtwerte, nicht aus einem Datenblatt */
function ledVf(text: string): { vf: number; why: string } {
  const t = text.toLowerCase()
  const c: [RegExp, number, string][] = [[/\bir\b|infrared|infrarot|940|850/, 1.3, 'Infrarot'], [/red|rot\b/, 2.0, 'rot'], [/orange|amber|yellow|gelb/, 2.1, 'gelb/orange'], [/green|grün|gruen/, 2.2, 'grün'], [/blue|blau/, 3.0, 'blau'], [/white|weiss|weiß|rgb/, 3.0, 'weiß']]
  for (const [re, v, n] of c) if (re.test(t)) return { vf: v, why: `geschätzt: ${de(v)} V bei 10 mA (Farbe ${n}, Richtwert)` }
  return { vf: 2.0, why: 'geschätzt: 2,0 V bei 10 mA (Farbe unbekannt)' }
}

/** Sättigungsstrom aus einem Punkt der Kennlinie (Vf bei If, Idealitätsfaktor n) */
const isFrom = (vf: number, i: number, n: number) => i / Math.exp(vf / (n * VT_DEFAULT))

/** Teile aus einer Platine (Footprints mit Pads und Netzen) */
export function partsFromBoard(board: Board): SimPart[] {
  return board.footprints.filter(f => f.ref).map(f => {
    const roles = padRoles(board, f)
    return {
      ref: f.ref, value: f.value, lib: f.lib, props: f.props, dnp: f.dnp,
      pads: f.pads.filter(p => p.type !== 'np_thru').map(p => ({ num: p.num, net: board.nets[p.net] ?? '' })),
      roles: Object.fromEntries(roles), seed: findSeed(f.value, f.props.LibRef ?? '', f.lib)
    }
  })
}
/** Übersetzen direkt aus einer Platine inkl. Spannungsverfolgung als Hinweis für die Einspeisung */
export function translateBoard(board: Board, o: TranslateOptions = {}): Translation {
  const hints: Record<string, { v: number; how: string }> = {}
  for (const [n, nv] of netVoltages(board)) if (/^(USB-VBUS|Akku)/.test(nv.how) && board.nets[n]) hints[board.nets[n]] = { v: nv.v, how: nv.how }
  return translate(partsFromBoard(board), { hints, ...o })
}

/** Das Netz aus Teilen aufbauen. */
export function translate(parts: SimPart[], o: TranslateOptions = {}): Translation {
  const warnings: string[] = []
  const reports: PartReport[] = []
  const nodes = ['0']
  const nodeOf = new Map<string, number>()
  const isGnd = (net: string) => !!net && (GND_RE.test(net) || railVoltage(net) === 0)
  let priv = 0
  const node = (net: string, ref: string, pad: string): number => {
    if (isGnd(net)) return 0
    const name = net || `~${ref}.${pad}`
    let k = nodeOf.get(name)
    if (k === undefined) { k = nodes.length; nodes.push(name); nodeOf.set(name, k); if (!net) priv++ }
    return k
  }
  const elems: SimElem[] = []
  const closed = o.closed ?? {}
  const driven = new Map<string, string>() // Netz → was es speist (Regler, Netzteil)
  const hasGnd = parts.some(p => p.pads.some(q => isGnd(q.net)))
  if (!hasGnd) warnings.push('Kein Massenetz (GND, VSS, 0V …) gefunden – ohne Bezugspotential lässt sich nicht simulieren.')

  const report = (p: SimPart, status: PartStatus, model: string, est?: Record<string, string>) => reports.push({ ref: p.ref, value: p.value, status, model, ...(est && Object.keys(est).length ? { est } : {}) })
  const add = (e: SimElem) => { elems.push(e) }

  for (const p of parts) {
    if (p.dnp) { report(p, 'nicht bestückt', 'nicht bestückt – wird nicht gerechnet'); continue }
    const pre = prefixOf(p.ref)
    const pads = p.pads
    const text = `${p.value} ${p.lib ?? ''} ${p.props?.LibRef ?? ''} ${p.props?.Description ?? ''}`
    const nets = [...new Set(pads.map(q => q.net).filter(Boolean))]
    const twoPin = pads.length === 2
    const byNum = [...pads].sort((x, y) => x.num.localeCompare(y.num, undefined, { numeric: true }))
    const N = (q: { num: string; net: string }) => node(q.net, p.ref, q.num)
    const roleOf = (q: { num: string }) => (p.roles?.[q.num] ?? '').toUpperCase()
    const meta = (what: string, est?: Record<string, string>): Meta => ({ what, ...(est ? { est } : {}) })

    // ---------- Zweipole
    if (pre === 'R' || pre === 'RES') {
      const r = parseOhms(p.value)
      if (!twoPin || r === undefined) { report(p, 'nicht simuliert', twoPin ? `Wert „${p.value}“ nicht lesbar` : 'kein Zweipol (Netzwerk/Potentiometer)'); continue }
      const est: Record<string, string> = {}
      let rv = r
      if (r < 1e-3) { rv = 1e-3; est.R = '0-Ω-Brücke als 1 mΩ gerechnet' }
      add({ t: 'R', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), r: rv, meta: meta(`Widerstand ${de(r)} Ω`, est) })
      report(p, est.R ? 'angenommen' : 'simuliert', `Widerstand ${de(r)} Ω`, est); continue
    }
    if (pre === 'C') {
      const c = parseFarads(p.value)?.value
      if (!twoPin || c === undefined) { report(p, 'nicht simuliert', twoPin ? `Wert „${p.value}“ nicht lesbar` : 'kein Zweipol'); continue }
      add({ t: 'C', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), c, meta: meta(`Kondensator ${de(c * 1e6)} µF`) })
      report(p, 'simuliert', `Kondensator ${de(c * 1e6)} µF (ideal, ohne ESR, ohne Spannungsabhängigkeit)`); continue
    }
    if (pre === 'L') {
      const l = parseHenries(p.value)
      if (!twoPin || l === undefined) { report(p, 'nicht simuliert', twoPin ? `Wert „${p.value}“ nicht lesbar` : 'kein Zweipol (Übertrager)'); continue }
      const est = { rs: 'Gleichstromwiderstand nicht im Schaltplan, 10 mΩ angenommen' }
      add({ t: 'L', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), l, rs: 0.01, meta: meta(`Spule ${de(l * 1e6)} µH`, est) })
      report(p, 'angenommen', `Spule ${de(l * 1e6)} µH (ohne Sättigung)`, est); continue
    }
    if (pre === 'FB' || pre === 'F') {
      if (!twoPin) { report(p, 'nicht simuliert', 'kein Zweipol'); continue }
      const est = { R: pre === 'F' ? 'Sicherung: Widerstand nicht angegeben, 50 mΩ angenommen (Auslösen wird nicht gerechnet)' : 'Ferrit: Gleichstromwiderstand nicht angegeben, 100 mΩ angenommen' }
      add({ t: 'R', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), r: pre === 'F' ? 0.05 : 0.1, meta: meta(pre === 'F' ? 'Sicherung' : 'Ferrit', est) })
      report(p, 'angenommen', pre === 'F' ? 'Sicherung als 50 mΩ' : 'Ferrit als 100 mΩ', est); continue
    }
    // ---------- Dioden und LEDs
    if (pre === 'D' || pre === 'LED' || (p.seed && (p.seed.cls === 'diode' || p.seed.cls === 'led') && twoPin)) {
      if (!twoPin) { report(p, 'nicht simuliert', 'mehr als zwei Anschlüsse (Mehrfachdiode, adressierbare LED oder IC)'); continue }
      if (PROTECTION.test(text) && !/LED/i.test(text)) { report(p, 'nicht simuliert', 'Schutz- oder Z-Diode: Durchbruch nicht modelliert, im Normalbetrieb ohne Einfluss'); continue }
      // Anode/Kathode: Pinnamen A/K, sonst KiCad-Regel Pad 1 = Kathode, Pad 2 = Anode
      const pa = pads.find(q => /^(A|ANODE|\+)$/.test(roleOf(q))), pk = pads.find(q => /^(K|C|CATHODE|-)$/.test(roleOf(q)))
      let anode = pa, cath = pk, how = 'Pinnamen'
      if (!anode || !cath || anode === cath) { cath = byNum[0]; anode = byNum[1]; how = 'angenommen: Pad 1 = Kathode, Pad 2 = Anode (KiCad-Regel)' }
      const isLed = /LED/i.test(text) || p.seed?.cls === 'led'
      const est: Record<string, string> = {}
      let vf: number, n: number, iref = 0.01
      if (isLed) { const l = ledVf(text); vf = l.vf; n = 2; est.Vf = l.why; est.n = 'geschätzt: Idealitätsfaktor 2 (LED)' }
      else if (p.seed?.vf) { vf = p.seed.vf; n = SCHOTTKY.test(text) ? 1.05 : 1.8; iref = Math.max(0.01, (p.seed.ifMax ?? 0.02) / 2); est.n = `geschätzt: Idealitätsfaktor ${de(n)}`; est.Iref = `geschätzt: Bezugsstrom ${de(iref)} A (Datenbank nennt Vf ${de(vf)} V ohne Strom, angenommen bei halbem Nennstrom)` }
      else if (SCHOTTKY.test(text)) { vf = 0.35; n = 1.05; est.Vf = 'geschätzt: 0,35 V bei 10 mA (Schottky, Richtwert)'; est.n = 'geschätzt: 1,05' }
      else { vf = 0.7; n = 1.8; est.Vf = 'geschätzt: 0,7 V bei 10 mA (Silizium, Richtwert)'; est.n = 'geschätzt: 1,8' }
      if (how !== 'Pinnamen') est.Polung = how
      add({ t: 'D', ref: p.ref, a: N(anode), k: N(cath), is: isFrom(vf, iref, n), n, vt: VT_DEFAULT, meta: meta(isLed ? `LED (Vf ${de(vf)} V bei ${de(iref * 1000)} mA)` : `Diode (Vf ${de(vf)} V bei ${de(iref * 1000)} mA)`, est) })
      report(p, 'angenommen', `${isLed ? 'LED' : 'Diode'}, Shockley-Kennlinie durch Vf ${de(vf)} V bei ${de(iref * 1000)} mA`, est); continue
    }
    // ---------- MOSFET
    if ((pre === 'Q' || pre === 'T' || p.seed?.cls === 'mosfet') && p.seed?.cls !== 'bjt' && pads.length >= 3 && !/NPN|PNP|BJT/i.test(text)) {
      const g = pads.find(q => /^G(ATE)?$/.test(roleOf(q))), d = pads.find(q => /^D(RAIN)?$/.test(roleOf(q))), s = pads.find(q => /^S(OURCE)?$/.test(roleOf(q)))
      if (!g || !d || !s) { report(p, 'nicht simuliert', 'MOSFET: Gate/Drain/Source aus den Pinnamen nicht erkennbar (Pinbelegung fehlt)'); continue }
      const pmos = p.seed?.channel === 'P' || /P[-_ ]?(CH|KANAL|MOS)|PMOS|IRF9|IRF4905|AO3401|SI23|DMP/i.test(text)
      const est: Record<string, string> = { Vth: 'geschätzt: Schwellspannung 2 V (nicht in der Datenbank)' }
      if (!pmos && !p.seed?.channel) est.Kanal = 'geschätzt: N-Kanal'
      let ron = 0.1
      if (p.seed?.rdsOn) ron = p.seed.rdsOn / 1000; else est.Rds = 'geschätzt: 100 mΩ (kein Datenbankeintrag)'
      add({ t: 'SW', ref: p.ref, a: N(d), b: N(s), cp: N(g), cn: N(s), ron, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos, meta: meta(`${pmos ? 'P' : 'N'}-Kanal-MOSFET Rds(on) ${de(ron * 1000)} mΩ`, est) })
      // Body-Diode (Source → Drain bei N-Kanal)
      const bd = { vf: 0.7, n: 1.8, iref: 0.01 }
      add({ t: 'D', ref: p.ref, a: pmos ? N(d) : N(s), k: pmos ? N(s) : N(d), is: isFrom(bd.vf, bd.iref, bd.n), n: bd.n, vt: VT_DEFAULT, meta: { what: 'Body-Diode', aux: true, est: { Vf: 'geschätzt: 0,7 V bei 10 mA' } } })
      report(p, 'angenommen', `${pmos ? 'P' : 'N'}-Kanal-MOSFET als Schalter (Rds(on) ${de(ron * 1000)} mΩ${p.seed?.rdsOn ? ' laut Datenbank' : ' geschätzt'}, Schwelle 2 V geschätzt), Body-Diode; ohne Kapazitäten und Schaltzeiten`, est); continue
    }
    if (pre === 'Q' && (p.seed?.cls === 'bjt' || /NPN|PNP|BJT|2N\d|BC\d|S8050|S8550/i.test(text))) { report(p, 'nicht simuliert', 'Bipolartransistor: kein Modell in dieser Simulation'); continue }
    // ---------- Regler
    if (p.seed?.cls === 'ldo' || p.seed?.cls === 'switcher' || (pre === 'U' && /regulator|regler|LDO|78\d\d|1117|AP2112|ME6211|MT3608/i.test(text))) {
      const find = (re: RegExp) => pads.filter(q => q.net && re.test(roleOf(q))).map(q => q.net)
      const ins = [...new Set(find(/^(V?IN|VI|INPUT|VBUS|VCC|VDD)\d?$/))], outs = [...new Set(find(/^(V?OUT|VO|OUTPUT|SW)\d?$/))]
      const gndNet = pads.find(q => /^(GND|VSS|PGND|AGND|G)$/.test(roleOf(q)) || isGnd(q.net))?.net
      const est: Record<string, string> = {}
      const sw = p.seed?.cls === 'switcher'
      const boost = sw && /boost|aufwärts|MT3608|TPS61|XL6009|SX1308|MT3608/i.test(`${text} ${p.seed?.desc ?? ''}`)
      if (ins.length !== 1 || outs.length !== 1 || !gndNet || ins[0] === outs[0]) { report(p, 'nicht simuliert', `Regler: Eingang, Ausgang oder Masse nicht eindeutig an den Pinnamen erkennbar (Eingang ${ins.join('/') || '?'}, Ausgang ${outs.join('/') || '?'})`); continue }
      let vset = p.seed?.vout ?? regulatorOut(p.value) ?? regulatorOut(p.props?.LibRef ?? '')
      if (vset === undefined) { const rv = railVoltage(outs[0]); if (rv !== undefined && rv > 0) { vset = rv; est.vset = `aus dem Netznamen ${outs[0]} (Regler einstellbar, Rückführung nicht ausgewertet)` } }
      if (vset === undefined || !(vset > 0)) { report(p, 'nicht simuliert', 'Regler: Ausgangsspannung nicht bestimmbar (einstellbar, Netzname ohne Spannung)'); continue }
      let drop = p.seed?.dropout
      if (drop === undefined) { drop = sw ? 0.5 : 1.0; est.dropout = `geschätzt: ${de(drop)} V Eingangs-Ausgangs-Differenz` }
      let eff = p.seed?.efficiency
      if (sw && eff === undefined) { eff = 0.85; est.eff = 'geschätzt: Wirkungsgrad 85 %' }
      est.iq = `geschätzt: Ruhestrom ${sw ? 2 : 5} mA`
      est.rout = 'geschätzt: Ausgangswiderstand 50 mΩ (Lastregelung)'
      add({ t: 'REG', ref: p.ref, in: node(ins[0], p.ref, ''), out: node(outs[0], p.ref, ''), gnd: node(gndNet, p.ref, ''), vset, dropout: boost ? 0 : drop, iq: sw ? 0.002 : 0.005, eff: eff ?? 1, kind: boost ? 'boost' : sw ? 'buck' : 'ldo', rout: 0.05, meta: meta(`${boost ? 'Aufwärtswandler' : sw ? 'Schaltregler' : 'Linearregler'} → ${de(vset)} V`, est) })
      driven.set(outs[0], p.ref)
      report(p, 'angenommen', `${boost ? 'Aufwärtswandler' : sw ? 'Schaltregler' : 'Linearregler'} ${ins[0]} → ${outs[0]} ${de(vset)} V, ${sw ? `Wirkungsgrad ${de((eff ?? 0.85) * 100)} %` : 'Eingangsstrom = Ausgangsstrom + Ruhestrom'}; Aktivierung (EN), Strombegrenzung und Anlauf nicht gerechnet`, est); continue
    }
    // ---------- Netzteil-Baugruppen
    if (p.seed?.cls === 'psu') {
      const outs = [...new Set(pads.filter(q => q.net && !isGnd(q.net) && railVoltage(q.net) !== undefined && (railVoltage(q.net) ?? 0) > 0).map(q => q.net))]
      if (!outs.length) { report(p, 'nicht simuliert', 'Netzteil: Ausgangsspannung nicht erkennbar (Netz nach der Spannung benennen)'); continue }
      const est = { rs: 'geschätzt: Innenwiderstand 50 mΩ' }
      for (const n of outs) { add({ t: 'V', ref: p.ref, a: node(n, p.ref, ''), b: 0, wave: dcWave(railVoltage(n)!), rs: 0.05, meta: meta(`Netzteil ${n}`, est) }); driven.set(n, p.ref) }
      report(p, 'angenommen', `Netzteil als Spannungsquelle an ${outs.join(', ')} (Netzseite wird nicht simuliert)`, est); continue
    }
    // ---------- Schalter, Taster
    if (/^(SW|S|SWITCH|BTN|TAST)$/.test(pre) && twoPin) {
      const isClosed = !!closed[p.ref]
      add({ t: 'SW', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), cp: 0, cn: 0, ron: 0.05, roff: 1e9, vth: 0, mode: isClosed ? 'closed' : 'open', f: 0, duty: 0, delay: 0, pmos: false, meta: meta(`Schalter ${isClosed ? 'geschlossen' : 'offen'}`, { ron: 'geschätzt: 50 mΩ' }) })
      report(p, 'angenommen', `Schalter/Taster ${isClosed ? 'geschlossen' : 'offen'} (Einstellung, 50 mΩ geschätzt)`, { ron: 'geschätzt: 50 mΩ' }); continue
    }
    // ---------- ohne Wirkung / ohne Modell
    if (/^(TP|H|MH|FID|LOGO|G|NT|MK)$/.test(pre)) { report(p, 'ohne Wirkung', 'Prüfpunkt, Bohrung oder Marke – elektrisch ohne Wirkung'); continue }
    if (/^(J|P|X|CN|USB|CON|BT|JP|SJ)$/.test(pre)) { report(p, 'nicht simuliert', 'Anschluss/Stecker: Einspeisung und Last über „Quellen“ und „Lasten“ vorgeben'); continue }
    if (/^(U|IC)$/.test(pre) || pads.length > 3) { report(p, 'nicht simuliert', `Baustein ohne Modell (${p.value}): seine Last und Funktion fehlen in der Simulation`); continue }
    report(p, 'nicht simuliert', `kein Modell für ${p.value || p.ref}`)
  }

  // ---------- Einspeisungen
  const sources: Translation['sources'] = []
  const srcs: SimSource[] = o.sources ?? []
  const addSource = (s: SimSource, how: string, assumed: boolean) => {
    const idx = nodeOf.get(s.net)
    if (idx === undefined && !isGnd(s.net)) { warnings.push(`Einspeisung an Netz „${s.net}“: Netz kommt in keinem simulierten Bauteil vor.`); return }
    if (driven.has(s.net)) { warnings.push(`Netz „${s.net}“ wird schon von ${driven.get(s.net)} gespeist; Einspeisung ignoriert.`); return }
    add({ t: 'V', ref: 'Quelle ' + s.net, a: node(s.net, '', ''), b: 0, wave: s.wave ?? dcWave(s.v), rs: s.rs ?? 0.05, meta: { what: `Einspeisung ${s.net}`, est: s.rs === undefined ? { rs: 'geschätzt: Innenwiderstand 50 mΩ' } : undefined } })
    driven.set(s.net, 'Quelle')
    sources.push({ net: s.net, v: s.wave?.kind === 'dc' || !s.wave ? s.v : NaN, how, assumed })
  }
  for (const s of srcs) addSource(s, 'vorgegeben', false)
  if (o.auto ?? !srcs.length) {
    const connNets = new Set<string>()
    for (const p of parts) if (!p.dnp && /^(J|P|X|CN|USB|CON|BT)$/.test(prefixOf(p.ref))) for (const q of p.pads) if (q.net) connNets.add(q.net)
    for (const net of nodes.slice(1)) {
      if (driven.has(net) || !connNets.has(net)) continue
      const hint = o.hints?.[net]
      if (hint && hint.v > 0) addSource({ net, v: hint.v }, `angenommen: ${hint.how}`, true)
      else { const v = railVoltage(net); if (v && v > 0) addSource({ net, v }, `angenommen: Netzname „${net}“ am Stecker`, true) }
    }
  }
  // ---------- Lasten
  for (const l of o.loads ?? []) {
    const idx = nodeOf.get(l.net)
    if (idx === undefined) { warnings.push(`Last an Netz „${l.net}“: Netz kommt in keinem simulierten Bauteil vor.`); continue }
    let r = l.r
    if (r === undefined && l.i !== undefined && l.i > 0) {
      const reg = elems.find(e => e.t === 'REG' && e.out === idx) as Extract<SimElem, { t: 'REG' }> | undefined
      const sv = sources.find(s => s.net === l.net)?.v
      const vn = reg?.vset ?? (sv && Number.isFinite(sv) ? sv : undefined) ?? railVoltage(l.net)
      if (!vn) { warnings.push(`Last ${l.i} A an „${l.net}“: Nennspannung unbekannt – als Widerstand nicht darstellbar, bitte Widerstand angeben.`); continue }
      r = vn / l.i
    }
    if (!(r !== undefined && r > 0)) { warnings.push(`Last an „${l.net}“ ohne Wert.`); continue }
    add({ t: 'R', ref: 'Last ' + l.net, a: idx, b: 0, r, meta: { what: `Last ${de(r)} Ω`, est: l.i !== undefined ? { R: 'Konstantstromlast als Widerstand bei Nennspannung gerechnet' } : undefined } })
  }
  // ---------- Hinweise
  for (const r of reports) if (r.status === 'nicht simuliert' && /^(U|IC)/i.test(r.ref)) warnings.push(`${r.ref} (${r.value}) ist nicht simuliert – sein Strom fehlt, sofern er nicht über eine Last vorgegeben wird.`)
  if (priv) warnings.push(`${priv} Anschluss${priv === 1 ? '' : 'e'} ohne Netz bleiben offen (schwebend).`)
  warnings.push('Alle Massenetze (GND, AGND, PGND, VSS …) gelten als ein Knoten.')
  for (const n of nodes.slice(1)) {
    if (n.startsWith('~')) continue
    const rv = railVoltage(n)
    if (rv && rv > 0 && !driven.has(n) && !(o.loads ?? []).some(l => l.net === n)) { /* Netz mit Namensspannung ohne Quelle */ if (!elems.some(e => e.t === 'REG' && (e.out === nodeOf.get(n)))) warnings.push(`Netz ${n} (nach dem Namen ${de(rv)} V) hat keine Quelle in der Simulation – es liegt auf 0 V, solange keine Einspeisung vorgegeben ist.`) }
  }
  return { netlist: { nodes, elems }, parts: reports, sources, warnings: [...new Set(warnings)] }
}
