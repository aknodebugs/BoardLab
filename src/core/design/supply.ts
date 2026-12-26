// Versorgungsbaum: woher jede Spannung der Platine kommt – Quelle → Schutz → Regler → Schienen → Verbraucher.
// Abgeleitet aus den Bausteinen des Plans (wer speist ein Netz, wer hängt daran) und den Strömen je Netz; damit steht in
// Plan, Bericht und Werkzeugen dieselbe Erklärung, und sie kann nicht von der Schaltung abweichen.
// Nur Typen aus plan.ts/requirements.ts (plan.ts ruft supplyTree auf).
import type { PlannedBlock } from './plan'
import type { Requirements } from './requirements'

export interface SupplyRail {
  /** Netzname im Schaltplan */
  net: string
  /** Spannungsbereich (V) und größter Strom (A; 0 = nicht bilanziert) */
  vMin: number; vMax: number; amps: number
  /** Herkunft in Worten („von der Schraubklemme", „Abwärtsregler AP63200 aus VIN") */
  from: string
  /** Verbraucher an diesem Netz (Bausteintitel, gleiche zusammengefasst) */
  users: string[]
  /** Netze, die aus diesem erzeugt werden */
  rails: SupplyRail[]
}
export interface SupplyTree {
  /** Quelle in einem Satz, mit der Annahme zur Stromart */
  source: string
  rails: SupplyRail[]
  /** der Baum als eingerückte Zeilen – für Bericht, Entscheidungstext und Werkzeuge */
  lines: string[]
}

const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const RAIL = /^(VIN_EXT|VIN_RAW|VIN_S|VIN|VBUS|V_BAT_IN|V_BAT_RAW|VBAT|VSYS_BAT|VMOT_RAW|VMOT|VSYS|\+5V|\+3V3)$/
/** Bausteine, die aus einem Netz ein anderes machen: Netznamen des Bausteins (vor dem Umbenennen), Text, feste Ausgangsspannung oder Abfall. */
// {Q}, {U} im Text: Wert des Bauteils mit diesem Schlüssel
const CONV: Record<string, { in: string; out: string; text: string; v?: [number, number]; drop?: number }> = {
  protect: { in: 'VIN_EXT', out: 'VIN_RAW', text: 'hinter Sicherung (PTC) und TVS' },
  revpol: { in: 'VIN_RAW', out: 'VIN', text: 'hinter dem Verpolschutz (P-MOSFET {Q})' },
  revpol_z: { in: 'VIN_RAW', out: 'VIN', text: 'hinter dem Verpolschutz (P-MOSFET {Q} mit Z-Diode)' },
  isense: { in: 'VIN_S', out: 'VIN', text: 'hinter dem Messwiderstand 10 mΩ' },
  buck5v: { in: 'VIN', out: '+5V', text: 'Abwärtsregler {U}', v: [5, 5] },
  buck3v3: { in: 'VIN', out: '+3V3', text: 'Abwärtsregler {U}', v: [3.3, 3.3] },
  ldo3v3: { in: '+5V', out: '+3V3', text: 'Längsregler AMS1117-3.3', v: [3.3, 3.3] },
  ldo3v3_lp: { in: 'VIN', out: '+3V3', text: 'LDO AP2112K-3.3', v: [3.3, 3.3] },
  buckboost3v3: { in: 'VIN', out: '+3V3', text: 'Auf-/Abwärtsregler TPS63001', v: [3.3, 3.3] },
  bat_fuse: { in: 'V_BAT_IN', out: 'V_BAT_RAW', text: 'hinter der Sicherung {F}' },
  bat_guard: { in: 'V_BAT_RAW', out: 'VBAT', text: 'hinter Verpolschutz und Zellenschutz' },
  bat_rev: { in: 'V_BAT_RAW', out: 'VBAT', text: 'hinter dem Verpolschutz der Zelle ({Q})' },
  lipo: { in: 'VBAT', out: 'VSYS_BAT', text: 'Lastpfad des Ladereglers BQ24074: 4,4 V bei gestecktem USB, sonst Zellspannung', v: [3.0, 4.5] },
  vsys_feed: { in: 'VFEED', out: 'VSYS', text: 'über die Schottky-Diode SS14', drop: 0.4 }
}
/** Steckverbinder, die nur anschließen und keine Verbraucher sind. */
const PLUG = /^(pwr_in|usbc|j_bat|j_vmot|j_out|j_sense|j_esc\d)$/

/**
 * Baut den Versorgungsbaum aus den geplanten Bausteinen. currents = Strom je Netz (A) aus der Strombilanz des Plans.
 */
export function supplyTree(req: Requirements, blocks: PlannedBlock[], currents: Record<string, number>): SupplyTree {
  const netOf = (b: PlannedBlock, name: string) => b.rename[name] ?? name
  const netsOf = (b: PlannedBlock) => b.block.nets.map(n => netOf(b, n.name)).filter(n => RAIL.test(n))
  // Steckmodul mit eigenem Regler (Pico): erzeugt +3V3 aus VSYS bzw. aus seiner eigenen USB-Buchse
  const convOf = (b: PlannedBlock): { in?: string; out: string; text: string; v?: [number, number]; drop?: number } | undefined => {
    const c = CONV[b.block.id]
    if (c) return b.block.nets.some(n => n.name === c.in) && b.block.nets.some(n => n.name === c.out) ? { ...c, text: c.text.replace(/\{(\w)\}/, (_, k) => (b.block.parts.find(p => p.key === k)?.value ?? '').replace(/(WU|DDA)$/, '')), in: netOf(b, c.in), out: netOf(b, c.out) } : undefined
    if (/^pico/.test(b.block.id) && b.block.nets.some(n => n.name === '+3V3'))
      return b.block.nets.some(n => n.name === 'VSYS') ? { in: 'VSYS', out: '+3V3', text: 'Schaltregler des Steckmoduls', v: [3.3, 3.3] } : { out: '+3V3', text: 'Schaltregler des Steckmoduls, gespeist über dessen USB-Buchse', v: [3.3, 3.3] }
    return undefined
  }
  const convs = blocks.map(b => ({ b, c: convOf(b) })).filter((x): x is { b: PlannedBlock; c: NonNullable<ReturnType<typeof convOf>> } => !!x.c)
  const all = [...new Set(blocks.flatMap(netsOf))]
  const { source: src, vMin, vMax } = req.power
  const rootRange = (net: string): [number, number] => net === 'VBUS' ? (src === 'usb' ? [vMin, vMax] : [4.5, 5.5]) : /BAT/.test(net) ? [3.0, 4.2] : net === 'VMOT' || net === 'VMOT_RAW' ? [req.motorVoltage ?? 2.7, req.motorVoltage ?? 10.8] : [vMin, vMax]
  const rootFrom = (net: string) => net === 'VBUS' ? (blocks.some(b => b.block.id === 'usbc') ? 'von der USB-C-Buchse' : 'vom Pin VBUS des Steckmoduls (dessen USB-Buchse)')
    : /BAT/.test(net) ? 'von der Li-Ion-Zelle am Akkuanschluss' : net === 'VMOT' || net === 'VMOT_RAW' ? 'von der Klemme der Motorversorgung' : 'von der Schraubklemme'
  const seen = new Set<string>()
  const build = (net: string, range: [number, number], from: string): SupplyRail => {
    seen.add(net)
    const users = new Map<string, number>()
    for (const b of blocks) {
      if (PLUG.test(b.block.id) || !netsOf(b).includes(net)) continue
      const c = convOf(b)
      if (c && (c.out === net || c.in === net)) continue
      users.set(b.block.title, (users.get(b.block.title) ?? 0) + 1)
    }
    const rails = convs.filter(x => x.c.in === net && !seen.has(x.c.out)).map(x => {
      const r: [number, number] = x.c.v ?? [range[0] - (x.c.drop ?? 0), range[1] - (x.c.drop ?? 0)]
      return build(x.c.out, r, x.c.v || x.c.drop ? `${x.c.text} aus ${net}` : x.c.text)
    })
    return { net, vMin: range[0], vMax: range[1], amps: currents[net] ?? 0, from, users: [...users].map(([t, n]) => n > 1 ? `${n} × ${t}` : t), rails }
  }
  // Wurzeln: Netze, die kein Baustein aus einem anderen erzeugt – in der Reihenfolge Klemme, USB, Akku, Motorversorgung
  const made = new Set(convs.map(x => x.c.out))
  const order = ['VIN_EXT', 'VIN_RAW', 'VIN_S', 'VIN', 'VBUS', 'V_BAT_IN', 'V_BAT_RAW', 'VBAT', 'VSYS_BAT', 'VMOT_RAW', 'VMOT', 'VSYS', '+5V', '+3V3']
  const rails: SupplyRail[] = []
  for (const net of order) if (all.includes(net) && !made.has(net) && !seen.has(net)) rails.push(build(net, rootRange(net), rootFrom(net)))
  // erzeugte Netze ohne Wurzel im Plan (Modul an der eigenen USB-Buchse): eigener Ast
  for (const x of convs) if (!x.c.in && !seen.has(x.c.out)) rails.push(build(x.c.out, x.c.v ?? [3.3, 3.3], x.c.text))

  const nominal = Math.abs((vMin + vMax) / 2 - Math.round((vMin + vMax) / 2)) < 0.05 ? ` (Nennwert ${Math.round((vMin + vMax) / 2)} V)` : ''
  const source = src === 'usb' ? `USB: 5 V Gleichspannung (${de(vMin)}–${de(vMax)} V) aus einem USB-Netzteil oder PC – die Wandlung aus der Netzspannung macht das Netzteil.`
    : src === 'battery' ? 'Eine Li-Ion-Zelle (3,0–4,2 V Gleichspannung), geladen aus 5 V über USB-C.'
      : `Schraubklemme: ${de(vMin)}–${de(vMax)} V Gleichspannung${nominal} aus einem externen Netzteil oder Akku. Angenommen ist Gleichspannung – Wechselspannung (Trafo) oder Netzspannung darf nicht an die Klemme; einen Gleichrichter oder ein Netzteil auf der Platine gibt es im Baukasten nicht.`
  const lines: string[] = ['Quelle – ' + source]
  const print = (r: SupplyRail, depth: number) => {
    const pad = '  '.repeat(depth)
    const v = r.vMin === r.vMax ? `${de(r.vMin)} V` : `${de(r.vMin)}–${de(r.vMax)} V`
    lines.push(`${pad}${r.net}: ${v}${r.amps > 0 ? `, bis ${de(r.amps, 2)} A` : ''} – ${r.from}` + (r.users.length ? `. Versorgt: ${r.users.join(', ')}.` : '.'))
    for (const c of r.rails) print(c, depth + 1)
  }
  for (const r of rails) print(r, 0)
  return { source, rails, lines }
}

/** Alle Schienen des Baums flach (für Suche nach einem Netz). */
export function supplyRails(t: SupplyTree): SupplyRail[] {
  const out: SupplyRail[] = []
  const walk = (r: SupplyRail) => { out.push(r); r.rails.forEach(walk) }
  t.rails.forEach(walk)
  return out
}
