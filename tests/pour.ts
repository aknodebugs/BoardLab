// Kupferflächen neu füllen und mit der Originalfüllung vergleichen:  npx tsx tests/pour.ts <Platinen ...>
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { compareFills, refillZones } from '../src/core/edit/pour'

for (const file of process.argv.slice(2)) {
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  console.log(basename(file))
  for (const p of b.pours ?? []) console.log(`  Fläche ${b.nets[p.net]} auf ${p.layer}: ${p.outline.length} Ecken, Abstand ${p.clearance.toFixed(3)}, Kante ${p.edgeClearance.toFixed(3)}, Steg min ${p.minWidth.toFixed(3)}, Anschluss ${p.connect} (Spalt ${p.thermalGap.toFixed(3)}, Steg ${p.spokeWidth.toFixed(3)}), Sonderabstände: ${Object.entries(p.netClearance ?? {}).map(([n, c]) => b.nets[+n] + '=' + c.toFixed(2)).join(', ') || 'keine'}`)
  const r = refillZones(b)
  console.log(`  ${r.pours} Flächen gefüllt in ${r.ms} ms, ${r.islandsRemoved} Inseln entfernt, ${r.board.zones.reduce((n, z) => n + z.polys.reduce((m, p) => m + p.length, 0) + (z.holes ?? []).flat().reduce((m, p) => m + p.length, 0), 0)} Eckpunkte`)
  for (const c of compareFills(b, r.board)) console.log(`  ${c.layer}: Original ${c.before.toFixed(1)} mm², neu ${c.after.toFixed(1)} mm², gemeinsam ${c.common.toFixed(1)} mm²  → ${(100 * c.common / Math.max(c.before, c.after)).toFixed(2)} % deckungsgleich; nur im Original ${(c.before - c.common).toFixed(1)}, nur neu ${(c.after - c.common).toFixed(1)} mm²`)
  const c0 = checkLayout(b), c1 = checkLayout(r.board)
  console.log(`  Prüfung vorher: ${c0.airwires.length} offen, ${c0.clashes.filter(c => c.short).length} Kurzschluss, ${c0.clashes.length} eng | nachher: ${c1.airwires.length} offen, ${c1.clashes.filter(c => c.short).length} Kurzschluss, ${c1.clashes.length} eng`)
  for (const s of c1.clashes.slice(0, 5)) console.log(`    ${s.gap.toFixed(3)} ${s.layer} ${s.what}`)
  for (const a of c1.airwires.slice(0, 5)) console.log(`    offen ${b.nets[a.net]} (${a.a.x.toFixed(1)},${a.a.y.toFixed(1)}) → (${a.b.x.toFixed(1)},${a.b.y.toFixed(1)})`)
  // Regelabstand der Flächen einhalten? Nur Funde, an denen eine Kupferfläche beteiligt ist; je Netz gilt dessen Sonderabstand
  const minClr = Math.min(...(b.pours ?? []).map(p => p.clearance))
  const tight = (bd: typeof b) => checkLayout(bd, minClr - 0.004).clashes.filter(c => /Kupferfläche/.test(c.what))
  console.log(`  Abstand Fläche ↔ fremdes Kupfer unter ${(minClr - 0.004).toFixed(3)} mm: Original ${tight(b).length}, neu ${tight(r.board).length}`)
  for (const s of tight(r.board).slice(0, 4)) console.log(`    ${s.gap.toFixed(3)} ${s.layer} ${s.what}`)
  for (const p of b.pours ?? []) for (const [n, c] of Object.entries(p.netClearance ?? {})) {
    const near = (bd: typeof b) => checkLayout(bd, c - 0.01).clashes.filter(k => /Kupferfläche/.test(k.what) && k.nets.includes(+n) && k.nets.includes(p.net)).map(k => k.gap)
    const o = near(b), nw = near(r.board)
    console.log(`  Sonderabstand ${b.nets[+n]} (${c.toFixed(2)} mm): kleinster Abstand Original ${o.length ? Math.min(...o).toFixed(2) : '≥ Regel'}, neu ${nw.length ? Math.min(...nw).toFixed(2) : '≥ Regel'}`)
  }
}