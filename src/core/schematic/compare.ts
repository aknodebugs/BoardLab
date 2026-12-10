// Abgleich Schaltplan ↔ Platine nach dem Import: Stimmen die Verbindungen der Schaltplan-Pins mit den Pad-Netzen überein?
// Verglichen wird die Verbindung, nicht der Name: Ein Schaltplannetz „Net-(R1-2)" und ein Platinennetz „$1N23" passen
// zusammen, wenn sie genau dieselben Pins verbinden. Abweichungen sind Pins, deren Pad in einem anderen Netz liegt als
// die übrigen Pins desselben Schaltplannetzes, Pins ohne Pad, Pads mit Netz ohne Pin und Bauteile nur auf einer Seite.
import type { Board } from '../model'
import { buildNetlist, isPowerDef, type Netlist, type Schematic } from './schematic'

export interface PinMismatch { ref: string; num: string; sch: string; pcb: string; why: string }
export interface CompareReport {
  /** Bauteile nur im Schaltplan; note erklärt bekannte Gründe (z. B. „nicht auf die Platine übernommen") */
  onlySch: { ref: string; note?: string }[]
  /** Bauteile nur auf der Platine (Bohrungen, Logos, Prüfpunkte …) */
  onlyPcb: { ref: string; note?: string }[]
  pins: PinMismatch[]
  /** gleiche Verbindung, anderer Name (nur Hinweis) */
  renamed: { sch: string; pcb: string }[]
  /** verglichene Pins und Netze */
  checked: { pins: number; nets: number }
  /** Abweichungen ohne Erklärung */
  open: number
}

const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })

export function compareSchematicBoard(board: Board, sch: Schematic = board.schematic!, nl: Netlist = buildNetlist(sch)): CompareReport {
  const pins: PinMismatch[] = []
  // Schaltplan: Pin → Netz („" = offen)
  const schNet = new Map<string, string>()
  for (const n of nl.nets) for (const p of n.pins) schNet.set(p.ref + ':' + p.num, n.pins.length > 1 || n.named ? n.name : '')
  const schRefs = new Map<string, { dnp: boolean; noPcb: boolean }>()
  for (const y of sch.symbols) if (!isPowerDef(sch.defs[y.def])) {
    const e = schRefs.get(y.ref) ?? { dnp: false, noPcb: false }
    if (y.dnp) e.dnp = true
    if (/^no$/i.test(y.props?.['EasyEDA: Convert to PCB'] ?? '')) e.noPcb = true
    schRefs.set(y.ref, e)
  }
  // Platine: Pad → Netz
  const pcbNet = new Map<string, string>(), pcbRefs = new Map<string, number>()
  for (const f of board.footprints) {
    pcbRefs.set(f.ref, f.pads.length)
    for (const p of f.pads) {
      if (!p.num) continue
      const k = f.ref + ':' + p.num, n = p.net ? board.nets[p.net] ?? '' : ''
      if (!pcbNet.has(k) || (n && !pcbNet.get(k))) pcbNet.set(k, n)
    }
  }
  const onlySch = [...schRefs].filter(([r]) => !pcbRefs.has(r)).map(([ref, e]) => ({ ref, note: e.noPcb ? 'im Schaltplan „nicht auf die Platine übernehmen" (Convert to PCB: no)' : undefined }))
  const onlyPcb = [...pcbRefs].filter(([r]) => !schRefs.has(r)).map(([ref, pads]) => {
    const f = board.footprints.find(x => x.ref === ref)!
    const netted = f.pads.some(p => p.net)
    return { ref, note: !pads ? 'ohne Pads (Logo, Bohrung, Zeichnung)' : !netted ? 'Pads ohne Netz (z. B. Befestigungsloch)' : undefined }
  })
  // Pins ohne Pad und Pads ohne Pin (nur bei Bauteilen auf beiden Seiten)
  const both = new Set([...schRefs.keys()].filter(r => pcbRefs.has(r)))
  for (const [k, n] of schNet) { const ref = k.slice(0, k.lastIndexOf(':')); if (both.has(ref) && !pcbNet.has(k) && n) pins.push({ ref, num: k.slice(ref.length + 1), sch: n, pcb: '', why: 'Pin hat kein Pad mit dieser Nummer' }) }
  for (const [k, n] of pcbNet) { const ref = k.slice(0, k.lastIndexOf(':')); if (both.has(ref) && !schNet.has(k) && n) { const shared = [...pcbNet.values()].filter(x => x === n).length > 1; if (shared) pins.push({ ref, num: k.slice(ref.length + 1), sch: '', pcb: n, why: 'Pad liegt in einem Netz, der Schaltplan kennt den Pin nicht' }) } }
  // Netze vergleichen: je Schaltplannetz das häufigste Platinennetz
  const groups = new Map<string, { k: string; pcb: string }[]>()
  for (const [k, n] of schNet) { if (!n || !pcbNet.has(k)) continue; const g = groups.get(n) ?? []; g.push({ k, pcb: pcbNet.get(k)! }); groups.set(n, g) }
  const pcbOwner = new Map<string, string>() // Platinennetz → Schaltplannetz (Mehrheit)
  const renamed: { sch: string; pcb: string }[] = []
  for (const [n, g] of [...groups].sort((a, b) => natural(a[0], b[0]))) {
    const count = new Map<string, number>()
    for (const e of g) count.set(e.pcb, (count.get(e.pcb) ?? 0) + 1)
    const main = [...count].filter(([p]) => p).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    for (const e of g) {
      if (e.pcb === main) continue
      const ref = e.k.slice(0, e.k.lastIndexOf(':'))
      pins.push({ ref, num: e.k.slice(ref.length + 1), sch: n, pcb: e.pcb, why: e.pcb ? `Pad in ${e.pcb}, die anderen Pins von ${n} in ${main || 'keinem Netz'}` : 'Pad auf der Platine ohne Netz' })
    }
    if (main) {
      const prev = pcbOwner.get(main)
      if (prev && prev !== n) for (const e of g.filter(x => x.pcb === main)) { const ref = e.k.slice(0, e.k.lastIndexOf(':')); pins.push({ ref, num: e.k.slice(ref.length + 1), sch: n, pcb: main, why: `Platinennetz ${main} verbindet die Schaltplannetze ${prev} und ${n}` }) }
      else { pcbOwner.set(main, n); if (main.toUpperCase() !== n.toUpperCase()) renamed.push({ sch: n, pcb: main }) }
    }
  }
  // Pins, die im Schaltplan offen sind, deren Pad aber mit anderen verbunden ist
  for (const [k, n] of schNet) {
    if (n || !pcbNet.get(k)) continue
    const p = pcbNet.get(k)!, others = [...pcbNet].filter(([kk, v]) => v === p && kk !== k).length
    const ref = k.slice(0, k.lastIndexOf(':'))
    if (others && both.has(ref)) pins.push({ ref, num: k.slice(ref.length + 1), sch: '', pcb: p, why: `im Schaltplan offen, auf der Platine an ${p}` })
  }
  pins.sort((a, b) => natural(a.ref, b.ref) || natural(a.num, b.num))
  const open = pins.length + onlySch.filter(x => !x.note).length + onlyPcb.filter(x => !x.note).length
  return { onlySch, onlyPcb, pins, renamed, checked: { pins: [...schNet.keys()].filter(k => pcbNet.has(k)).length, nets: groups.size }, open }
}

/** Kurzbericht in Zeilen (für Hinweise beim Import, MCP und Tests). */
export function compareLines(r: CompareReport, max = 12): string[] {
  const out: string[] = []
  out.push(r.open ? `Abgleich Schaltplan ↔ Platine: ${r.open} Abweichung(en) bei ${r.checked.pins} verglichenen Pins in ${r.checked.nets} Netzen.`
    : `Abgleich Schaltplan ↔ Platine: alle ${r.checked.pins} Pins in ${r.checked.nets} Netzen stimmen mit den Pad-Netzen überein.`)
  for (const p of r.pins.slice(0, max)) out.push(`  ${p.ref} Pin ${p.num}: ${p.why}`)
  if (r.pins.length > max) out.push(`  … und ${r.pins.length - max} weitere Pins`)
  const os = r.onlySch.filter(x => !x.note), op = r.onlyPcb.filter(x => !x.note)
  if (os.length) out.push(`  nur im Schaltplan: ${os.map(x => x.ref).join(', ')}`)
  if (op.length) out.push(`  nur auf der Platine: ${op.map(x => x.ref).join(', ')}`)
  const es = r.onlySch.filter(x => x.note), ep = r.onlyPcb.filter(x => x.note)
  if (es.length) out.push(`  erklärt nur im Schaltplan: ${es.map(x => `${x.ref} (${x.note})`).join(', ')}`)
  if (ep.length) out.push(`  erklärt nur auf der Platine: ${ep.map(x => `${x.ref} (${x.note})`).join(', ')}`)
  return out
}
