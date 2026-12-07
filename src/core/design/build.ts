// Schaltplan aus dem Plan: die Bausteine der Reihe nach einsetzen (insertBlock prüft jeden selbst gegen seine
// Netzliste), verbunden wird allein über die Netznamen. Danach die ganze Netzliste samt ERC – deren Meldungen sind das
// Ergebnis, nicht eine Ausnahme: Der Ablauf soll sehen, was fehlt, statt abzubrechen.
import type { LibSymbol } from '../library/kicadLib'
import { blockSymbols, insertBlock } from '../schematic/blocks'
import { buildNetlist, type SchIssue, type Schematic } from '../schematic/schematic'
import type { DesignPlan } from './plan'

/** Alle Symbole, die für den Plan aus der Bibliothek geladen sein müssen („Bibliothek:Name"). */
export const planSymbols = (plan: DesignPlan): string[] => [...new Set(plan.blocks.flatMap(b => blockSymbols(b.block)))]
/** Alle Footprints des Plans – für syncToBoard. */
export const planFootprints = (plan: DesignPlan): string[] => [...new Set(plan.blocks.flatMap(b => b.block.parts.map(p => p.footprint)))]

/**
 * Setzt alle Bausteine des Plans in den Schaltplan s. refs: je Baustein (Schlüssel = Baustein-ID, ab dem zweiten
 * gleicher Art „id#2", „id#3" …) die Bezeichner je Bauteilschlüssel, z. B. refs.esp32s3.U = "U3".
 * Ein Baustein, der sich nicht einsetzen lässt (Symbol fehlt, Pinname stimmt nicht), wird übersprungen und als Fehler gemeldet.
 */
export function buildFromPlan(s: Schematic, plan: DesignPlan, defs: Map<string, LibSymbol>): { sch: Schematic; refs: Record<string, Record<string, string>>; issues: SchIssue[] } {
  let sch = s
  const refs: Record<string, Record<string, string>> = {}, failed: SchIssue[] = []
  const seen = new Map<string, number>()
  for (const pb of plan.blocks) {
    const n = (seen.get(pb.block.id) ?? 0) + 1
    seen.set(pb.block.id, n)
    const key = n === 1 ? pb.block.id : `${pb.block.id}#${n}`
    const miss = blockSymbols(pb.block).filter(id => !defs.has(id))
    if (miss.length) { failed.push({ level: 'error', text: `${pb.block.title}: Symbol fehlt in der Bibliothek (${miss.join(', ')})` }); continue }
    try {
      const r = insertBlock(sch, pb.block, defs, pb.rename)
      sch = r.sch; refs[key] = r.refs
    } catch (e) {
      failed.push({ level: 'error', text: `${pb.block.title}: ${e instanceof Error ? e.message : String(e)}` })
    }
  }
  return { sch, refs, issues: [...failed, ...buildNetlist(sch).issues] }
}
