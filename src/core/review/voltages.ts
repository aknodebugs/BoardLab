// Spannungen durch die Schaltung verfolgen: Ausgehend von eindeutigen Quellen (Netznamen wie 3V3/+5V/GND,
// USB-VBUS, Akku, Reglerausgänge) wird jedem erreichbaren Netz eine Spannung zugeordnet – über Sicherungen,
// Ferrite, Spulen, 0-Ω-Brücken und Dioden (abzüglich Flussspannung) sowie über Spannungsteiler.
// Angegeben wird die höchste zu erwartende Spannung (für Grenzwertprüfungen), mit Herkunft.
import type { Board, Footprint } from '../model'
import { railVoltage } from '../parts/resolve'
import { findSeed, pinoutFor } from '../parts/db'
import { parseOhm } from '../circuit/build'
import { unitPins } from '../schematic/schematic'

export interface NetVoltage {
  v: number
  /** Wie die Spannung zustande kommt, z. B. „Netzname", „Ausgang U2 (AMS1117-3.3)", „über F1", „Teiler R3/R4". */
  how: string
  /** abgeleitet (nicht direkt am Namen ablesbar) */
  derived: boolean
  refs?: string[]
}

const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const de = (v: number) => (Math.round(v * 100) / 100).toString().replace('.', ',')

/** Ausgangsspannung eines Festspannungsreglers aus Wert/Typ: AMS1117-3.3, LM7805, HT7333, XC6206P332, ME6211C33, MCP1700-3302, AP2112K-3.3, 3V3 … */
export function regulatorOut(text: string): number | undefined {
  const t = text.toUpperCase()
  if (/ADJ|LM317|LM337|\bADJUST/.test(t)) return undefined
  let m = t.match(/(?:^|[^0-9])(\d{1,2})V(\d{1,2})(?![0-9])/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(/[-_ ](\d{1,2}\.\d{1,2})(?:V)?(?![0-9])/); if (m) return +m[1]
  m = t.match(/(?<![0-9])78L?(05|06|08|09|10|12|15|18|24)/); if (m) return +m[1]
  m = t.match(/(?<![0-9])79L?(05|12|15)/); if (m) return -m[1]
  m = t.match(/HT7[35](\d)(\d)/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(/XC6206P(\d)(\d)/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(/ME6211C(\d)(\d)/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(/MCP170[023]-?(\d)(\d)0/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(/RT9013-?(\d)(\d)/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(/[-_ ](\d{1,2})V?$/); if (m && +m[1] >= 1 && +m[1] <= 48) return +m[1]
  return undefined
}

/** Pin-Rolle eines Pads aus Schaltplan-Pinnamen oder der Gehäusebelegung der Datenbank. */
export function padRoles(board: Board, f: Footprint): Map<string, string> {
  const roles = new Map<string, string>()
  const sym = board.schematic?.symbols.filter(s => s.ref === f.ref) ?? []
  for (const s of sym) { const d = board.schematic!.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) roles.set(p.num, p.name.toUpperCase().replace(/~\{|\}|[\s_]/g, '')) }
  if (!roles.size) {
    const po = pinoutFor(findSeed(f.value, f.props.LibRef ?? '', f.lib), f.lib.split(':').pop() ?? '')
    po?.pins.forEach((r, i) => roles.set(String(i + 1), r))
  }
  return roles
}

export function netVoltages(board: Board): Map<number, NetVoltage> {
  const out = new Map<number, NetVoltage>()
  const set = (n: number, nv: NetVoltage) => { if (n > 0 && !out.has(n)) { out.set(n, nv); return true } return false }
  // 1) Netznamen
  board.nets.forEach((name, n) => { const v = n ? railVoltage(name) : undefined; if (v !== undefined) set(n, { v, how: 'Netzname', derived: false }) })
  // 2) Quellen: USB-VBUS, Akku, Reglerausgänge
  const regs: { f: Footprint; out: number[]; inp: number[]; v: number; label: string }[] = []
  for (const f of board.footprints) {
    if (!f.ref) continue
    const roles = padRoles(board, f)
    const p = prefix(f), text = `${f.value} ${f.lib}`
    // USB: VBUS-Pins (Typ C A4/B4/A9/B9, Micro/Mini Pin 1, oder Pinname VBUS)
    if ((p === 'J' || p === 'USB' || p === 'CN' || p === 'P') && /USB/i.test(text)) {
      const typeC = f.pads.some(x => /^[AB]5$/i.test(x.num))
      for (const pad of f.pads) {
        const nm = roles.get(pad.num) ?? ''
        if (pad.net && (nm === 'VBUS' || (typeC ? /^[AB](4|9)([AB](4|9))?$/i.test(pad.num) : pad.num === '1' && !roles.size))) set(pad.net, { v: 5, how: `USB-VBUS an ${f.ref}`, derived: true, refs: [f.ref] })
      }
    }
    if (p === 'BT' || /battery|akku|li-?ion|lipo|18650/i.test(text)) {
      const plus = f.pads.find(x => x.num === '1' || /^\+|POS/i.test(roles.get(x.num) ?? ''))
      const cells = +(text.match(/(\d)S\b/i)?.[1] ?? 1)
      const li = /li|18650|lipo|3\.7/i.test(text)
      const v = li ? 4.2 * cells : +(text.match(/(\d+(?:[.,]\d+)?)\s*V/i)?.[1].replace(',', '.') ?? 0)
      if (plus?.net && v > 0) set(plus.net, { v, how: `Akku/Batterie ${f.ref}${li ? ' (voll geladen)' : ''}`, derived: true, refs: [f.ref] })
    }
    const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib)
    if (seed?.cls === 'ldo' || seed?.cls === 'switcher' || /regulator|regler|LDO/i.test(`${f.lib} ${f.props.Description ?? ''}`)) {
      const v = seed?.vout ?? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? '')
      const outs = f.pads.filter(x => x.net && /^(OUT|VOUT|VO|OUTPUT)$/.test(roles.get(x.num) ?? '')).map(x => x.net)
      const ins = f.pads.filter(x => x.net && /^(IN|VIN|VI|INPUT)$/.test(roles.get(x.num) ?? '')).map(x => x.net)
      if (v !== undefined && outs.length) regs.push({ f, out: [...new Set(outs)], inp: [...new Set(ins)], v, label: `${f.ref} (${f.value})` })
    }
  }
  for (const r of regs) for (const n of r.out) set(n, { v: r.v, how: `Ausgang ${r.label}`, derived: true, refs: [r.f.ref] })

  // 3) Weitergabe über Zweipole, bis sich nichts mehr ändert
  type Two = { f: Footprint; a: number; b: number; drop: number; dir?: 'ab' }
  const twos: Two[] = []
  for (const f of board.footprints) {
    if (!f.ref) continue
    const pads = f.pads.filter(x => x.type !== 'np_thru')
    const nets = [...new Set(pads.map(x => x.net).filter(Boolean))]
    if (nets.length !== 2) continue
    const p = prefix(f), [a, b] = nets
    if (p === 'F' || p === 'FB' || (p === 'L' && !/coupled|trafo|transformer/i.test(f.lib))) twos.push({ f, a, b, drop: 0 })
    else if ((p === 'R' || p === 'JP') && (parseOhm(f.value) ?? 1) <= 0.5) twos.push({ f, a, b, drop: 0 })
    else if (p === 'D' && !/LED|zener|Z\d|TVS|ESD|SMAJ|SMBJ|P6KE|BZX|BZT/i.test(`${f.value} ${f.lib}`)) {
      // Diode: Anode → Kathode. KiCad: Pad 1 = K, Pad 2 = A (oder Pinnamen A/K aus dem Schaltplan)
      const roles = padRoles(board, f)
      const kPad = pads.find(x => roles.get(x.num) === 'K') ?? pads.find(x => x.num === '1'), aPad = pads.find(x => roles.get(x.num) === 'A') ?? pads.find(x => x.num === '2')
      if (!kPad || !aPad || !kPad.net || !aPad.net || kPad.net === aPad.net) continue
      const schottky = /SS\d|1N58|BAT|MBR|SB\d|SK\d|B5819|PMEG|RB\d|schottky/i.test(`${f.value} ${f.lib}`)
      twos.push({ f, a: aPad.net, b: kPad.net, drop: schottky ? 0.3 : 0.7, dir: 'ab' })
    }
  }
  for (let pass = 0, changed = true; changed && pass < 50; pass++) {
    changed = false
    for (const t of twos) {
      const va = out.get(t.a), vb = out.get(t.b)
      if (va && !vb && va.v > 0) changed = set(t.b, { v: Math.max(0, va.v - t.drop), how: t.drop ? `${de(va.v)} V über ${t.f.ref} (−${de(t.drop)} V)` : `über ${t.f.ref} von ${board.nets[t.a]}`, derived: true, refs: [t.f.ref] }) || changed
      if (vb && !va && vb.v > 0 && !t.dir) changed = set(t.a, { v: vb.v, how: `über ${t.f.ref} von ${board.nets[t.b]}`, derived: true, refs: [t.f.ref] }) || changed
    }
    // Spannungsteiler: unbekanntes Netz mit genau einem Widerstand zu einer bekannten Spannung und einem nach Masse
    if (!changed) for (let n = 1; n < board.nets.length; n++) {
      if (out.has(n)) continue
      const rs = board.footprints.filter(f => prefix(f) === 'R' && f.pads.some(x => x.net === n))
      const drivers = board.footprints.filter(f => f.pads.some(x => x.net === n) && /^(L|D|Q|F|FB|BT|J|U)$/.test(prefix(f)) && !/^U/.test(f.ref))
      if (rs.length !== 2 || drivers.length) continue
      const far = rs.map(r => r.pads.find(x => x.net && x.net !== n)?.net ?? 0)
      const vs = far.map(m => out.get(m)?.v), ohm = rs.map(r => parseOhm(r.value))
      const top = vs.findIndex(v => v !== undefined && v > 0), bot = vs.findIndex(v => v === 0)
      if (top < 0 || bot < 0 || top === bot || !ohm[0] || !ohm[1]) continue
      const v = vs[top]! * ohm[bot]! / (ohm[top]! + ohm[bot]!)
      changed = set(n, { v, how: `Teiler ${rs[top].ref}/${rs[bot].ref} an ${de(vs[top]!)} V`, derived: true, refs: [rs[top].ref, rs[bot].ref] }) || changed
    }
  }
  return out
}
