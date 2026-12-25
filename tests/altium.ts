// Altium-Import gegen echte Dateien prüfen:  npx tsx tests/altium.ts <datei.PcbDoc> [...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { classify } from '../src/core/packages'
import { simulateThermal, defaultThermalSettings } from '../src/core/thermal/solver'
import { runChecks } from '../src/core/checks'
import { pointInPoly } from '../src/core/geom'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
for (const file of process.argv.slice(2)) {
  console.log(`\n=== ${basename(file)}`)
  try {
    const t0 = Date.now()
    const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
    const w = b.bbox.maxX - b.bbox.minX, h = b.bbox.maxY - b.bbox.minY
    const pads = b.footprints.flatMap(f => f.pads)
    console.log(`${w.toFixed(2)} × ${h.toFixed(2)} mm, Dicke ${b.thickness} mm, Lagen ${b.copperLayers.join('/')} (${b.copperLayers.map(l => Math.round(b.copperThickness[l] * 1000)).join('/')} µm), ${Date.now() - t0} ms`)
    console.log(`${b.footprints.filter(f => f.ref).length} Bauteile, ${pads.length} Pads, ${b.tracks.length} Leiterbahnen, ${b.vias.length} Vias, ${b.zones.length} Flächen (${b.zones.reduce((s, z) => s + (z.holes?.[0]?.length ?? 0), 0)} Aussparungen), ${b.nets.length - 1} Netze, ${b.texts.length + b.footprints.reduce((s, f) => s + f.texts.length, 0)} Texte, Konturen ${b.outline.length}`)
    for (const wn of b.warnings) console.log('   Hinweis:', wn)
    console.log('  ' + b.footprints.filter(f => f.ref).map(f => { const k = classify(f); return `${f.ref}[${f.value}|${f.lib}]=${k.kind} ${k.l.toFixed(1)}×${k.w.toFixed(1)}×${k.h}${f.height ? '*' : ''} ${f.pads.length}p` }).join('\n  '))
    ok(w > 2 && h > 2 && w < 600 && h < 600, 'plausible Abmessungen')
    const inside = pads.filter(p => pointInPoly(p.at.x, p.at.y, b.outline[0])).length
    ok(pads.length === 0 || inside / pads.length > 0.98, `Pads innerhalb der Kontur: ${inside}/${pads.length}`)
    ok(pads.every(p => p.size.x > 0.05 && p.size.x < 30 && p.size.y > 0.05 && p.size.y < 30), 'Pad-Größen plausibel')
    ok(b.tracks.every(t => t.w > 0.02 && t.w < 20), 'Leiterbahnbreiten plausibel')
    // Durchmesser gleich Bohrung ist erlaubt: ein Via ohne Restring, meist nur ein Loch zur Wärmeabfuhr
    ok(b.vias.every(v => v.d >= v.drill - 1e-6 && v.drill > 0.05 && v.d < 10), 'Via-Maße plausibel')
    const netted = pads.filter(p => p.net > 0).length
    ok(pads.length === 0 || netted / pads.length > 0.2, `Pads mit Netz: ${netted}/${pads.length}`)
    const loc = b.footprints.filter(f => f.ref && f.pads.length).every(f => f.pads.every(p => Math.hypot(p.local.x, p.local.y) < 80))
    ok(loc, 'Pad-Lokalkoordinaten plausibel')
    const first = b.footprints.filter(f => f.ref && f.pads.length).slice(0, 2).map(f => ({ ref: f.ref, power: 0.3 }))
    const r = simulateThermal(b, first, { ...defaultThermalSettings, frames: 6 })
    ok(r.steady.every(Number.isFinite) && r.steadyMax >= 25 && r.steadyMax < 400, `Thermik läuft (${r.nx}×${r.ny}, ${r.ms} ms, Tmax ${r.steadyMax.toFixed(1)} °C)`)
    console.log('  Prüfung:', runChecks(b).map(f => `[${f.severity}] ${f.title}`).join(' · '))
  } catch (e) { ok(false, (e as Error).stack ?? String(e)) }
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
