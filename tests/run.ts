// Kern-Tests ohne Oberfläche:  npm test  [optional: Pfade zu .kicad_pcb-Dateien]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { classify } from '../src/core/packages'
import { simulateThermal, defaultThermalSettings } from '../src/core/thermal/solver'
import { runChecks, netStats, ipc2221Current } from '../src/core/checks'
import { jlcBomCsv, jlcCplCsv } from '../src/core/export/jlc'

let failed = 0
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? '  ok  ' : ' FAIL '} ${msg}`); if (!cond) failed++ }
const here = dirname(fileURLToPath(import.meta.url))

// ---------- Demo-Platine ----------
const demoText = demoKicadPcb()
mkdirSync(resolve(here, '../resources'), { recursive: true })
{ // nur schreiben, wenn sich die Demo wirklich geändert hat – sonst ändert jeder Testlauf die Zeilenenden der eingecheckten Datei
  const file = resolve(here, '../resources/demo.kicad_pcb'), lf = (s: string) => s.replace(/\r\n/g, '\n')
  let old = ''; try { old = readFileSync(file, 'utf8') } catch { /* fehlt noch */ }
  if (lf(old) !== lf(demoText)) writeFileSync(file, demoText)
}
const demo = importKicadPcb(demoText, 'Demo')
console.log(`Demo: ${demo.footprints.length} Footprints, ${demo.tracks.length} Segmente, ${demo.vias.length} Vias, ${demo.zones.length} Zonen, ${demo.nets.length} Netze`)
ok(demo.outline.length === 1 && demo.outline[0].length > 20, 'Kontur mit runden Ecken geschlossen')
ok(Math.abs((demo.bbox.maxX - demo.bbox.minX) - 72) < 0.01 && Math.abs((demo.bbox.maxY - demo.bbox.minY) - 46) < 0.01, 'Platinenmaß 72 × 46 mm')
ok(demo.warnings.length === 0, 'keine Import-Warnungen: ' + demo.warnings.join(' | '))
const kinds = Object.fromEntries(demo.footprints.map(f => [f.ref || f.lib, classify(f)]))
console.log('  Gehäuse:', demo.footprints.filter(f => f.ref).map(f => `${f.ref}=${kinds[f.ref].kind}(${kinds[f.ref].l.toFixed(1)}×${kinds[f.ref].w.toFixed(1)}×${kinds[f.ref].h})`).join(' '))
const expectKind: Record<string, string> = { R1: 'chipR', C1: 'elecSMD', C4: 'chipC', Q1: 'dpak', U1: 'gullwing', U2: 'gullwing', U3: 'gullwing', Y1: 'crystalSMD', J1: 'usb', J2: 'header', J4: 'xt', J5: 'terminal', D1: 'chipLED', D3: 'diode', SW1: 'switch' }
for (const [r, k] of Object.entries(expectKind)) ok(kinds[r]?.kind === k, `${r} erkannt als ${k} (ist: ${kinds[r]?.kind})`)

// ---------- IPC-2221 ----------
ok(Math.abs(ipc2221Current(0.254, 0.035, 10, true) - 0.86) < 0.1, `IPC-2221: 10 mil / 1 oz / +10 K ≈ 0,9 A (ist ${ipc2221Current(0.254, 0.035).toFixed(2)})`)

// ---------- Thermik ----------
const powers = [{ ref: 'Q1', power: 1.2 }, { ref: 'Q2', power: 1.2 }, { ref: 'R1', power: 0.9 }, { ref: 'U2', power: 0.7 }, { ref: 'U1', power: 0.15 }, { ref: 'U3', power: 0.1 }]
const res = simulateThermal(demo, powers, { ...defaultThermalSettings })
console.log(`Thermik: Gitter ${res.nx}×${res.ny} (dx ${res.dx.toFixed(2)} mm), ${res.ms} ms, h≈${res.hAvg.toFixed(1)} W/m²K (beide Seiten), Tmax stationär ${res.steadyMax.toFixed(1)} °C`)
for (const p of res.parts) console.log(`  ${p.ref.padEnd(4)} ${p.power.toFixed(2)} W  Platine ${p.steadyBoard.toFixed(1)} °C  Sperrschicht ${p.steadyJunction.toFixed(1)} °C  (nach ${res.times[res.times.length - 1]} s: ${p.board[p.board.length - 1].toFixed(1)} °C)`)
ok(res.totalPower > 4.2 && res.totalPower < 4.3, 'Gesamtleistung 4,25 W')
// Energiebilanz: mittlere Übertemperatur × h × Fläche ≈ Leistung
{
  let area = 0, sum = 0
  for (let i = 0; i < res.steady.length; i++) if (res.inside[i]) { area++; sum += res.steady[i] - res.ambientEff }
  const A = area * (res.dx * 1e-3) ** 2
  const meanDT = sum / area
  const pEst = meanDT * res.hAvg * A
  console.log(`  Energiebilanz: Fläche ${(A * 1e4).toFixed(1)} cm², mittlere Übertemperatur ${meanDT.toFixed(1)} K → ~${pEst.toFixed(2)} W abgegeben`)
  ok(pEst > res.totalPower * 0.75 && pEst < res.totalPower * 1.35, 'Energiebilanz im stationären Zustand plausibel')
}
// Seit 0.7.2 rechnet das Lagenmodell Ober- und Unterseite getrennt; ohne Thermal-Vias unter Q1/Q2/R1 muss die Wärme durchs FR4
// und die Oberseite wird deutlich wärmer als im 2D-Modell (Dicke gleich warm). Die alte Spanne gilt weiter für das 2D-Modell.
const res2d = simulateThermal(demo, powers, { ...defaultThermalSettings, model: '2d' })
console.log(`  Modell ${res.model}: Tmax ${res.steadyMax.toFixed(1)} °C · 2D: ${res2d.steadyMax.toFixed(1)} °C`)
ok(res2d.steadyMax > 40 && res2d.steadyMax < 140, 'Stationäre Maximaltemperatur im plausiblen Bereich (2D)')
ok(res.model === 'lagen' && res.steadyMax >= res2d.steadyMax && res.steadyMax < 220, 'Lagenmodell: wärmer als 2D, aber im plausiblen Bereich')
ok(res.frames[res.frames.length - 1].every(Number.isFinite), 'keine NaN im Temperaturfeld')
{
  const q1 = res.parts.find(p => p.ref === 'Q1')!
  let mono = true
  for (let i = 1; i < q1.board.length; i++) if (q1.board[i] < q1.board[i - 1] - 0.01) mono = false
  ok(mono, 'Erwärmung von Q1 verläuft monoton')
  ok(q1.steadyBoard >= q1.board[q1.board.length - 1] - 0.5, 'stationärer Wert ≥ Wert nach Simulationsdauer')
}
{
  const forced = simulateThermal(demo, powers, { ...defaultThermalSettings, cooling: 'forced', airSpeed: 2, frames: 10 })
  const encl = simulateThermal(demo, powers, { ...defaultThermalSettings, enclosure: true, frames: 10 })
  console.log(`  mit Lüfter 2 m/s: ${forced.steadyMax.toFixed(1)} °C · im Gehäuse: ${encl.steadyMax.toFixed(1)} °C (Innenluft ${encl.ambientEff.toFixed(1)} °C)`)
  ok(forced.steadyMax < res.steadyMax - 5, 'Lüfter senkt die Temperatur deutlich')
  ok(encl.steadyMax > res.steadyMax + 3, 'Gehäuse erhöht die Temperatur')
}

// ---------- Prüfungen und Export ----------
const findings = runChecks(demo)
console.log('Prüfung:', findings.map(f => `[${f.severity}] ${f.title}`).join(' · '))
const ns = netStats(demo)
ok(ns.find(n => n.name === '+12V')!.power && !ns.find(n => n.name === 'PWM_A')!.power, 'Versorgungsnetze erkannt')
const bom = jlcBomCsv(demo), cpl = jlcCplCsv(demo)
ok(bom.split('\r\n')[0] === 'Comment,Designator,Footprint,LCSC Part #' && bom.includes('C4,C5,C6'), 'BOM gruppiert gleiche Bauteile')
ok(cpl.includes('Q1,IRLR7843,TO-252-2,137.0000mm,-69.3900mm,90,top'), 'CPL enthält Q1 mit Position und Drehung')

// ---------- echte Dateien ----------
for (const file of process.argv.slice(2)) {
  try {
    const t0 = Date.now()
    const b = importKicadPcb(readFileSync(file, 'utf8'), basename(file))
    const w = b.bbox.maxX - b.bbox.minX, h = b.bbox.maxY - b.bbox.minY
    console.log(`${basename(file)}: ${w.toFixed(1)}×${h.toFixed(1)} mm, ${b.copperLayers.length} Lagen, ${b.footprints.length} Footprints, ${b.tracks.length} Segmente, ${b.vias.length} Vias, ${b.zones.length} Zonen, Konturen ${b.outline.length}, ${Date.now() - t0} ms`)
    for (const wn of b.warnings) console.log('   Hinweis:', wn)
    ok(w > 1 && h > 1 && w < 1000, 'plausible Abmessungen')
    const r = simulateThermal(b, b.footprints.filter(f => f.ref).slice(0, 2).map(f => ({ ref: f.ref, power: 0.2 })), { ...defaultThermalSettings, frames: 5 })
    ok(r.frames[r.frames.length - 1].every(Number.isFinite), `Thermik läuft (${r.nx}×${r.ny}, ${r.ms} ms)`)
  } catch (e) { ok(false, `${basename(file)}: ${(e as Error).message}`) }
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
