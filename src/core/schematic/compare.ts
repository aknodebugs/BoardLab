// Abgleich Schaltplan ↔ Platine nach dem Import: Stimmen die Verbindungen der Schaltplan-Pins mit den Pad-Netzen überein?
// Verglichen wird die Verbindung, nicht der Name: Ein Schaltplannetz „Net-(R1-2)" und ein Platinennetz „$1N23" passen
// zusammen, wenn sie genau dieselben Pins verbinden. Abweichungen sind Pins, deren Pad in einem anderen Netz liegt als
// die übrigen Pins desselben Schaltplannetzes, Pins ohne Pad, Pads mit Netz ohne Pin und Bauteile nur auf einer Seite.
import { isPin, type Board, type Footprint } from '../model'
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
/** Pin-Schlüssel „R1:2" zerlegen (der Bezeichner kann selbst einen Doppelpunkt enthalten). */
const split = (k: string) => { const i = k.lastIndexOf(':'); return { ref: k.slice(0, i), num: k.slice(i + 1) } }
const add = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const a = m.get(k); if (!a) m.set(k, [v]); else if (!a.includes(v)) a.push(v) }

export function compareSchematicBoard(board: Board, sch: Schematic = board.schematic!, nl: Netlist = buildNetlist(sch)): CompareReport {
  const pins: PinMismatch[] = []
  const miss = (k: string, sch: string, pcb: string, why: string) => { pins.push({ ...split(k), sch, pcb, why }) }
  // Schaltplan: Pin → Netze (leer = offen). Eine Nummer kann mehrfach vorkommen, auch in verschiedenen Netzen.
  const schNets = new Map<string, string[]>()
  for (const n of nl.nets) for (const p of n.pins) { const k = p.ref + ':' + p.num; if (n.pins.length > 1 || n.named) add(schNets, k, n.name); else if (!schNets.has(k)) schNets.set(k, []) }
  const schRefs = new Map<string, { dnp: boolean; noPcb: boolean }>()
  for (const y of sch.symbols) if (!isPowerDef(sch.defs[y.def])) {
    const e = schRefs.get(y.ref) ?? { dnp: false, noPcb: false }
    if (y.dnp) e.dnp = true
    if (/^no$/i.test(y.props?.['EasyEDA: Convert to PCB'] ?? '')) e.noPcb = true
    schRefs.set(y.ref, e)
  }
  // Platine: Pad → Netze (leer = ohne Netz); offen = Pads einer Nummer ohne Netz, obwohl andere Pads derselben Nummer eines haben
  const pcbNets = new Map<string, string[]>(), pcbRefs = new Map<string, Footprint>(), bare = new Set<string>()
  for (const f of board.footprints) {
    if (!pcbRefs.has(f.ref)) pcbRefs.set(f.ref, f)
    for (const p of f.pads) {
      if (!p.num) continue
      const k = f.ref + ':' + p.num, n = p.net ? board.nets[p.net] ?? '' : ''
      if (n) add(pcbNets, k, n); else { if (!pcbNets.has(k)) pcbNets.set(k, []); if (isPin(p)) bare.add(k) }
    }
  }
  const users = new Map<string, number>() // Platinennetz → Zahl seiner Anschlüsse
  for (const ns of pcbNets.values()) for (const n of ns) users.set(n, (users.get(n) ?? 0) + 1)
  const onlySch = [...schRefs].filter(([r]) => !pcbRefs.has(r)).map(([ref, e]) => ({ ref, note: e.noPcb ? 'im Schaltplan „nicht auf die Platine übernehmen" (Convert to PCB: no)' : undefined }))
  const onlyPcb = [...pcbRefs].filter(([r]) => !schRefs.has(r)).map(([ref, f]) =>
    ({ ref, note: !f.pads.length ? 'ohne Pads (Logo, Bohrung, Zeichnung)' : !f.pads.some(p => p.net) ? 'Pads ohne Netz (z. B. Befestigungsloch)' : undefined }))
  // Pins ohne Pad und Pads ohne Pin (nur bei Bauteilen auf beiden Seiten)
  const both = (k: string) => { const { ref } = split(k); return schRefs.has(ref) && pcbRefs.has(ref) }
  for (const [k, ns] of schNets) if (ns.length && !pcbNets.has(k) && both(k)) for (const n of ns) miss(k, n, '', 'Pin hat kein Pad mit dieser Nummer')
  for (const [k, ns] of pcbNets) if (ns.length && !schNets.has(k) && both(k)) for (const n of ns) if (users.get(n)! > 1) miss(k, '', n, 'Pad liegt in einem Netz, der Schaltplan kennt den Pin nicht')
  // Netze vergleichen: je Schaltplannetz das häufigste Platinennetz
  const groups = new Map<string, { k: string; pcb: string[] }[]>()
  for (const [k, ns] of schNets) { const pcb = pcbNets.get(k); if (pcb) for (const n of ns) { const g = groups.get(n); if (g) g.push({ k, pcb }); else groups.set(n, [{ k, pcb }]) } }
  const pcbOwner = new Map<string, string>() // Platinennetz → Schaltplannetz (Mehrheit)
  const mainOf = new Map<string, string>() // Schaltplannetz → Platinennetz
  const schNames = new Set(nl.nets.map(n => n.name.toUpperCase()))
  /** Gleicher Name? KiCad schreibt Beschriftungen des Hauptblatts mit „/" davor („/3V3") – das ist keine Umbenennung, solange nicht beide Namen vorkommen. */
  const sameName = (sch: string, pcb: string) => { const a = sch.toUpperCase(), b = pcb.toUpperCase(); return a === b || (a.replace(/^\//, '') === b.replace(/^\//, '') && !schNames.has(b)) }
  const renamed: { sch: string; pcb: string }[] = []
  for (const [n, g] of [...groups].sort((a, b) => natural(a[0], b[0]))) {
    const count = new Map<string, number>()
    for (const e of g) for (const p of e.pcb) count.set(p, (count.get(p) ?? 0) + 1)
    const main = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    mainOf.set(n, main)
    for (const e of g) if (!e.pcb.length) miss(e.k, n, '', 'Pad auf der Platine ohne Netz')
      else if (!e.pcb.includes(main)) miss(e.k, n, e.pcb[0], `Pad in ${e.pcb.join(' und ')}, die anderen Pins von ${n} in ${main || 'keinem Netz'}`)
    if (main) {
      const prev = pcbOwner.get(main)
      if (prev && prev !== n) for (const e of g.filter(x => x.pcb.includes(main))) miss(e.k, n, main, `Platinennetz ${main} verbindet die Schaltplannetze ${prev} und ${n}`)
      else { pcbOwner.set(main, n); if (!sameName(n, main)) renamed.push({ sch: n, pcb: main }) }
    }
  }
  // Mehrere Pads mit derselben Nummer: jedes muss in einem Netz liegen, das der Schaltplan für den Pin kennt
  for (const [k, ns] of schNets) {
    const pcb = pcbNets.get(k)
    if (!ns.length || !pcb?.length) continue
    const mains = ns.map(n => mainOf.get(n)!)
    if (pcb.some(p => mains.includes(p))) for (const p of pcb) if (!mains.includes(p)) miss(k, ns[0], p, `ein weiteres Pad mit der Nummer ${split(k).num} liegt in ${p} statt in ${mains.filter(m => pcb.includes(m)).join(' oder ')}`)
    if (bare.has(k)) miss(k, ns[0], '', `ein weiteres Pad mit der Nummer ${split(k).num} hat auf der Platine kein Netz`)
  }
  // Pins, die im Schaltplan offen sind, deren Pad aber mit anderen verbunden ist
  for (const [k, ns] of schNets) if (!ns.length && both(k)) for (const p of pcbNets.get(k) ?? []) if (users.get(p)! > 1) miss(k, '', p, `im Schaltplan offen, auf der Platine an ${p}`)
  pins.sort((a, b) => natural(a.ref, b.ref) || natural(a.num, b.num))
  const open = pins.length + onlySch.filter(x => !x.note).length + onlyPcb.filter(x => !x.note).length
  return { onlySch, onlyPcb, pins, renamed, checked: { pins: [...schNets.keys()].filter(k => pcbNets.has(k)).length, nets: groups.size }, open }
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
