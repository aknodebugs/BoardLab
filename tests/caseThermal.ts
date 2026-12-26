// Wärme im Gehäuse: Plausibilität des Knotenmodells, Kamineffekt und Lüfter-Arbeitspunkt gegen Handrechnung,
// Warnungen, Speichern der Einstellungen.
//   npx tsx tests/caseThermal.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { computeCase, type CaseResult } from '../src/core/case/studio'
import { wallBody } from '../src/core/case/fit'
import { caseHeat, chimneyFlow, fanPoint, fanCurve, orificeK, singleFlow, ventOpenings, CASE_MATERIALS, softenOf, FAN_ANCHOR, type HeatPart } from '../src/core/case/heat'
import { hForced } from '../src/core/thermal/film'
import { defaultCase, normalizeCase, type CaseSettings, type CaseVent } from '../src/core/case/types'
import { saveProject, loadProject } from '../src/core/edit/project'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b))
const f = (v: number, d = 2) => v.toFixed(d)

const board = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const hot: HeatPart[] = [{ ref: 'Q1', power: 1.5 }, { ref: 'Q2', power: 0.8 }, { ref: 'U3', power: 0.4 }]
const powers = Object.fromEntries(hot.map(p => [p.ref, p.power]))
const base = defaultCase()
const geo: CaseResult = await computeCase(board, base, { powers })
const scale = (k: number) => hot.map(p => ({ ...p, power: p.power * k }))
const S = (p: Partial<CaseSettings> = {}): CaseSettings => ({ ...base, ...p, heat: { ...base.heat, ...(p.heat ?? {}) } })
const heat = (s: CaseSettings, parts = hot, g: CaseResult = geo, lin = false) => caseHeat(board, s, { ...g, ...wallBody(g.faces) }, parts, { linear: lin })

console.log('Formeln gegen Handrechnung')
{
  // Q = Cd·A*·√(2·g·H·ΔT/Ti): A_ein = A_aus = 1000 mm², H = 50 mm, Ti = 45 °C, Ta = 25 °C, Cd = 0,6
  // A* = 1e-3/√2 = 7,0711e-4 m²; √(2·9,81·0,05·20/318,15) = 0,248333 → Q = 0,6·7,0711e-4·0,248333 = 1,05359e-4 m³/s
  const q = chimneyFlow(1e-3, 1e-3, 0.05, 45, 25, 0.6)
  ok(rel(q, 1.05359e-4) < 2e-3, `Kamineffekt: ${q.toExponential(4)} m³/s = Handrechnung 1,05359e-4 m³/s (${f(q * 3600, 3)} m³/h)`)
  ok(chimneyFlow(1e-3, 1e-3, 0.05, 25, 25, 0.6) === 0 && chimneyFlow(0, 1e-3, 0.05, 45, 25, 0.6) === 0, 'ohne Temperaturunterschied oder ohne Zuluft kein Durchsatz')
  ok(rel(chimneyFlow(1e-3, 1e-3, 0.2, 45, 25, 0.6) / q, 2) < 1e-9, 'vierfache Höhe → doppelter Durchsatz (√H)')
  // einseitig: Q = Cd·A/3·√(g·h·ΔT/Ti) = 0,6·1e-3/3·√(9,81·0,02·20/318,15) = 2e-4·0,111064 = 2,22128e-5
  const q1 = singleFlow(1e-3, 0.02, 45, 25, 0.6)
  ok(rel(q1, 2.22128e-5) < 2e-3, `Öffnung auf einer Höhe: ${q1.toExponential(4)} m³/s = Handrechnung 2,22128e-5`)
  // Lüfter: Q_max 10 m³/h, p_max 20 Pa, Öffnung 200 mm², Cd 0,6, ρ 1,2 kg/m³
  // k = 1,2/(2·0,36·(2e-4)²) = 4,1667e7 Pa/(m³/s)²; b = 20/(10/3600) = 7200
  // Q = (−7200 + √(7200² + 4·4,1667e7·20)) / (2·4,1667e7) = 6,1179e-4 m³/s = 2,2024 m³/h; Δp = 15,595 Pa
  const k = orificeK(200e-6, 0.6, 1.2)
  ok(rel(k, 4.16667e7) < 1e-4, `Blendenwiderstand k = ${k.toExponential(4)} Pa/(m³/s)²`)
  const op = fanPoint(10, 20, k)
  ok(rel(op.q, 6.1179e-4) < 3e-3 && rel(op.dp, 15.595) < 3e-3, `Arbeitspunkt ${op.q.toExponential(4)} m³/s, ${f(op.dp)} Pa = Handrechnung 6,1179e-4 m³/s, 15,60 Pa`)
  ok(rel(20 * (1 - op.q / (10 / 3600)), op.dp) < 1e-9, 'Arbeitspunkt liegt auf Lüfter- und Anlagenkennlinie')
  ok(fanPoint(10, 20, Infinity).q === 0 && rel(fanPoint(10, 20, 0).q, 10 / 3600) < 1e-12, 'ohne Öffnung kein Durchsatz, ohne Widerstand Q_max')
  const c40 = fanCurve({ size: 40, speed: 'low' }), c40n = fanCurve({ size: 40, speed: 'normal' })
  ok(c40.qMax === FAN_ANCHOR[40].q && !c40.estimate && /Noctua/.test(c40.src), `40 mm „leise" = Datenblatt Noctua NF-A4x10 5V (${f(c40.qMax, 1)} m³/h)`)
  ok(c40n.estimate && rel(c40n.qMax, 8.2 / 0.7) < 1e-9 && rel(c40n.pMax, FAN_ANCHOR[40].p / 0.49) < 1e-9, '40 mm „normal": Ähnlichkeitsgesetze Q ~ n, p ~ n², als Schätzung markiert')
  const own = fanCurve({ size: 30, own: { q: 12, p: 40, pel: 1 } })
  ok(own.qMax === 12 && own.pMax === 40 && own.pel === 1 && /eigene/.test(own.src), 'eigene Datenblattwerte haben Vorrang')
  for (const m of Object.values(CASE_MATERIALS)) ok(m.k > 0.1 && m.k < 0.3 && softenOf(m) > 50 && m.kSrc.length > 10 && m.tSrc.length > 10, `${m.id}: λ ${m.k} W/(m·K), weich ab ${softenOf(m)} °C, mit Quelle`)
}

console.log('Plausibilität des Modells (Demo-Platine, 2,7 W)')
{
  const zero = heat(S(), hot.map(p => ({ ...p, power: 0 })))
  ok(Math.abs(zero.air - 25) < 1e-6 && Object.values(zero.faces).every(x => Math.abs(x.in - 25) < 1e-6 && Math.abs(x.out - 25) < 1e-6), 'ohne Wärme: Innenluft und Wände = Umgebung')
  ok(zero.missing.some(m => m.kind === 'power'), 'ohne Leistung: fragt nach den Verlustleistungen')

  const a = heat(S()), b2 = heat(S(), scale(2))
  console.log(`  geschlossen: Innenluft ${f(a.air, 1)} °C, ${a.sentence}`)
  ok(a.air > 25 && a.air < 150, `geschlossen erwärmt sich die Innenluft (${f(a.air, 1)} °C)`)
  const r = (b2.air - 25) / (a.air - 25)
  ok(r > 1.6 && r < 2.0, `doppelte Leistung → Anstieg × ${f(r)} (Konvektion nichtlinear: etwas weniger als doppelt)`)
  const la = heat(S(), hot, geo, true), lb = heat(S(), scale(2), geo, true)
  ok(Math.abs((lb.air - 25) / (la.air - 25) - 2) < 0.01, `linearer Teil (Wärmeübergänge fest): doppelte Leistung → Anstieg × ${f((lb.air - 25) / (la.air - 25), 3)}`)
  const bal = a.paths.walls + a.paths.vent
  ok(rel(bal, a.totalPower) < 0.01, `Energiebilanz: Wände ${f(a.paths.walls, 3)} W + Luft ${f(a.paths.vent, 3)} W = ${f(a.totalPower, 3)} W`)
  ok(a.faces.top.in > a.faces.top.out && a.faces.top.out > 25, 'Deckel innen wärmer als außen, außen wärmer als die Umgebung')
  ok(a.parts.every(p => p.t > a.air), 'Bauteile wärmer als die Innenluft')

  // dünnere Wand, besser leitendes Material, geringere Füllung
  const thin = heat(S({ wall: 1.2, top: 1.2, floor: 1.2 })), thick = heat(S({ wall: 4, top: 4, floor: 4 }))
  ok(thin.air < a.air && a.air < thick.air, `dünnere Wand kühler: 1,2 mm ${f(thin.air)} < Standard ${f(a.air)} < 4 mm ${f(thick.air)} °C`)
  const abs = heat(S({ material: 'ABS' })), pc = heat(S({ material: 'PC' }))
  ok(pc.air < abs.air, `höhere Wärmeleitfähigkeit kühler: PC (0,20) ${f(pc.air)} < ABS (0,17) ${f(abs.air)} °C`)
  ok(heat(S({ heat: { ...base.heat, infill: 40 } })).air > a.air, 'geringere Wandfüllung → wärmer')
  ok(rel(heat(S({ heat: { ...base.heat, ambient: 40 } })).air - 40, a.air - 25) < 0.1, `Schaltschrank 40 °C: Anstieg ähnlich wie bei 25 °C`)

  // Schlitze: Zuluft unten vorne, Abluft im Deckel; mehr Fläche → kühler
  const fr = geo.faces.front, top = geo.faces.top
  const vIn = geo.levels.floorTop + 3 - fr.o[2]
  const vents = (n: number): CaseVent[] => [
    { id: 'a', face: 'front', u: 0, v: vIn, n: 1, w: 1.6, l: n * 3, pitch: 3.6, along: 'u' },
    { id: 'b', face: 'top', u: 0, v: 0, n, w: 1.6, l: 14, pitch: 3.6, along: 'u' }
  ]
  const v5 = heat(S({ ventsOn: true, vents: vents(5) })), v10 = heat(S({ ventsOn: true, vents: vents(10) }))
  const o5 = ventOpenings(vents(5), geo.faces)
  console.log(`  Schlitze 5: Innenluft ${f(v5.air)} °C, ${f(v5.variants.find(x => x.current)!.flow.q, 3)} m³/h; 10: ${f(v10.air)} °C`)
  ok(v5.current === 'vents' && v5.variants.find(x => x.current)!.flow.kind === 'chimney', 'Schlitze unten und oben → Kamineffekt')
  ok(v5.air < a.air && v10.air < v5.air, `größere Öffnung → kühler: geschlossen ${f(a.air)} > 5 Schlitze ${f(v5.air)} > 10 Schlitze ${f(v10.air)} °C`)
  ok(rel(o5[1].area, 5 * (1.6 * 14 - (4 - Math.PI) * 0.64)) < 1e-9, `Schlitzfläche mit runden Enden: ${f(o5[1].area, 1)} mm²`)
  const vb = v5.paths.walls + v5.paths.vent
  ok(rel(vb, v5.totalPower) < 0.01 && v5.paths.vent > 0, `Energiebilanz mit Luftwechsel: ${f(v5.paths.walls, 3)} + ${f(v5.paths.vent, 3)} W = ${f(v5.totalPower, 3)} W`)

  // Lüfter
  const fan = heat(S({ ventsOn: true, vents: vents(10), fan: { on: true, size: 40, face: 'top', u: 25, v: 0, volt: 12, speed: 'normal', dir: 'out' } }))
  const fl = fan.variants.find(x => x.current)!.flow
  console.log(`  Lüfter 40 mm: Innenluft ${f(fan.air)} °C, ${f(fl.q, 2)} m³/h bei ${f(fl.fan!.dp, 1)} Pa`)
  ok(fan.current === 'fan' && fan.air < v10.air, `Lüfter → kühler: ${f(fan.air)} < Schlitze ${f(v10.air)} °C`)
  ok(rel(fan.paths.walls + fan.paths.vent, fan.totalPower + fl.fan!.pel) < 0.01, 'Energiebilanz mit Lüfter (Lüfterleistung als Wärme in der Luft)')
  const k10 = orificeK(ventOpenings(vents(10), geo.faces).reduce((s, o) => s + o.area, 0) * 1e-6, 0.6, 101325 / (287.05 * 298.15))
  ok(rel(fl.q / 3600, fanPoint(fl.fan!.qMax, fl.fan!.pMax, k10).q) < 1e-9, 'Lüfter-Arbeitspunkt im Ergebnis = fanPoint mit der Schlitzfläche')
  ok(fan.variants.map(v => v.key).join() === 'closed,vents,fan', 'Vergleich geschlossen / Schlitze / Lüfter')
  ok(fan.variants[0].air > fan.variants[1].air && fan.variants[1].air > fan.variants[2].air, 'Vergleichstabelle fällt: geschlossen > Schlitze > Lüfter')

  // Warnungen
  const shortC = heat(S({ ventsOn: true, vents: [{ id: 'k', face: 'top', u: 25, v: 22, n: 2, w: 1.6, l: 14, pitch: 3.6, along: 'u' }], fan: { on: true, size: 40, face: 'top', u: 25, v: 0 } }))
  ok(shortC.checks.some(c => c.title === 'Kurzschluss-Strömung'), 'Schlitze direkt neben dem Lüfter → Warnung Kurzschluss-Strömung')
  ok(shortC.checks.some(c => /zu klein/.test(c.title)), 'kleine Zuluftfläche → Warnung „Öffnungen zu klein"')
  const noVent = heat(S({ fan: { on: true, size: 40, face: 'top', u: 0, v: 0 } }))
  ok(noVent.checks.some(c => c.title === 'Lüfter ohne Zu-/Abluft'), 'Lüfter ohne Öffnung → Warnung')
  const pla = heat(S({ material: 'PLA' }), scale(2))
  ok(pla.checks.some(c => c.level === 'error' && /PLA wird weich/.test(c.title)), `PLA bei 5,4 W: Erweichung gemeldet (${pla.checks.find(c => /PLA/.test(c.title))?.detail})`)
  const pcs = heat(S({ material: 'PC' }), scale(0.3))
  const some = pcs.checks.find(c => /^PC/.test(c.title))
  ok(some?.level === 'warn' && some.unknown === true && /nur mit den eingetragenen/.test(some.title) && !pcs.checks.some(c => /hält$/.test(c.title)), `PC bei 0,8 W, warme Bauteile ohne Leistung: kein „hält" (${some?.detail})`)
  const none0 = pcs.basis.inputs!.filter(i => i.trust === 'fehlt' && i.ref).map((i): HeatPart => ({ ref: i.ref!, power: 0 }))
  ok(none0.length > 0 && heat(S({ material: 'PC' }), [...scale(0.3), ...none0]).checks.some(c => c.level === 'ok' && /PC hält/.test(c.title)), 'PC bei 0,8 W, übrige Bauteile mit 0 W beantwortet: hält')
  ok(a.suggestions.length > 0 && a.assumptions.length >= 8, `${a.suggestions.length} Vorschläge, ${a.assumptions.length} Annahmen`)

  // Lüfter an, keine Schlitze: die aktuelle Ausführung rechnet nur mit den vorhandenen Öffnungen (keine), nicht mit dem
  // Schlitz-Vorschlag (sonst „PLA hält" bei ~30 °C statt Erweichung)
  {
    const sF = S({ material: 'PLA', fan: { on: true, size: 40, face: 'back', u: 0, v: 0, volt: 12, speed: 'normal', dir: 'out' } })
    const fr0 = heat(sF), cv = fr0.variants.find(x => x.current)!
    ok(fr0.current === 'fan' && cv.flow.aIn === 0 && cv.flow.q === 0 && !/Schlitz-Vorschlag/.test(cv.note), `Lüfter ohne Öffnung: aktuelle Ausführung ohne Vorschlagsschlitze (Zuluft ${f(cv.flow.aIn, 0)} mm², ${f(cv.flow.q, 2)} m³/h; ${cv.note})`)
    ok(Math.abs(fr0.air - cv.air) < 1e-9 && fr0.air > fr0.variants.find(x => x.key === 'closed')!.air - 5, `Lüfter ohne Öffnung: Innenluft ${f(fr0.air, 1)} °C nicht kühler als geschlossen (${f(fr0.variants.find(x => x.key === 'closed')!.air, 1)} °C) – er rührt nur um`)
    ok(!fr0.checks.some(c => /PLA hält/.test(c.title)) && fr0.checks.some(c => /PLA wird weich|PLA: wenig Abstand/.test(c.title)), `PLA mit Lüfter ohne Öffnung: ${fr0.checks.find(c => /PLA/.test(c.title))?.title}`)
    const vRow = fr0.variants.find(x => x.key === 'vents')
    ok(!vRow || (vRow.suggested && /Vorschlag/.test(vRow.note)), 'Vorschlagsschlitze nur in der Vergleichszeile und dort als Vorschlag gekennzeichnet')
  }

  // erzwungene Konvektion: h = 0,664·Re^½·Pr^⅓·k/L; Luft 25 °C: k 0,0260, ν 1,56e-5, Pr 0,71; v 0,3 m/s, L 0,08 m → Re 1538, h = 7,55 W/(m²K)
  ok(rel(hForced(0.3, 0.08, 25), 7.55) < 0.01 && hForced(0, 0.08, 25) === 0, `h_erzwungen(0,3 m/s; 80 mm) = ${f(hForced(0.3, 0.08, 25), 3)} W/(m²K) (Handrechnung 7,55)`)

  // Lüfter-Vorschlag: innen nur, wo der Lüfterkörper (Bautiefe) Platine, Bauteile und Dome frei lässt; sonst außen
  {
    // im engen Gehäuse ist innen kein Platz; mit 18 mm Luft über den Bauteilen passt der Lüfter
    const roomy = { airTop: 18 }, sug = heat(S(roomy), hot, await computeCase(board, S(roomy), { powers })).fanSuggestion!
    ok(!!sug && sug.mount === 'inside', `Lüfter-Vorschlag innen: ${sug?.size} mm, ${sug?.face}, u ${sug?.u}, v ${sug?.v}`)
    const gs = await computeCase(board, S({ ...roomy, fan: sug }), { powers })
    const fc = gs.checks.find(c => c.id === 'fan')
    ok(fc?.level === 'ok', `vorgeschlagene Lage besteht die Prüfung „Lüfter hat innen Platz": ${fc?.detail}`)
    const L0 = geo.levels, blk = { ref: 'BLOCK', kind: 'module', label: 'x', value: 'x', c: { x: (geo.bounds.min[0] + geo.bounds.max[0]) / 2, y: (geo.bounds.min[1] + geo.bounds.max[1]) / 2 }, rot: 0, hl: 500, hw: 500, z0: L0.floorTop, z1: L0.lidInner, side: 'top' } as CaseResult['boxes'][number]
    const full = heat(S(), hot, { ...geo, boxes: [...geo.boxes, blk] })
    ok(full.fanSuggestion?.mount === 'outside' && /außen/.test(full.variants.find(x => x.key === 'fan')!.note), `innen kein Platz → Vorschlag „außen aufsetzen": ${full.variants.find(x => x.key === 'fan')!.note}`)
  }

  // Betriebsfall typisch
  const typ = heat(S({ heat: { ...base.heat, load: 'typical', typical: { Q1: 0.5 } } }))
  ok(typ.missing.some(m => m.kind === 'typical' && m.refs.join() === 'Q2,U3'), 'typischer Betrieb: fehlende Werte werden erfragt (Q2, U3)')
  ok(typ.air < a.air, 'typischer Betrieb mit weniger Leistung → kühler')
}

console.log('Speichern und ältere Projekte')
{
  const s = S({ material: 'PC', fan: { on: true, size: 60, face: 'top', u: 0, v: 0, volt: 24, speed: 'high', dir: 'in', own: { q: 30, p: 25 } }, heat: { ambient: 40, load: 'typical', typical: { Q1: 0.7 }, reserve: 20, target: 55, infill: 80, cd: 0.65 } })
  const back = loadProject(saveProject({ ...board, case: s }))
  const n = normalizeCase(back.case)
  ok(n.material === 'PC' && n.heat.ambient === 40 && n.heat.load === 'typical' && n.heat.typical.Q1 === 0.7 && n.heat.target === 55 && n.heat.infill === 80 && n.heat.cd === 0.65 && n.heat.reserve === 20, 'Wärme-Einstellungen bleiben im Projekt erhalten')
  ok(n.fan?.size === 60 && n.fan.volt === 24 && n.fan.speed === 'high' && n.fan.dir === 'in' && n.fan.own?.q === 30, 'Lüfter mit Spannung, Klasse, Richtung und eigenen Werten bleibt erhalten')
  const old = normalizeCase({ v: 1, material: 'PETG', fan: { on: true, size: 30, face: 'back', u: 0, v: 0 } })
  ok(old.heat.ambient === 25 && old.heat.reserve === 15 && old.heat.load === 'full' && old.fan?.volt === 12 && old.fan.speed === 'normal', 'ältere Einstellungen ohne Wärmefelder bekommen Startwerte')
}

console.log('Bereich der Leistung bei Schlitzen oder Lüfter')
for (const [name, s] of [['Schlitze', S({ ventsOn: true, vents: geo.ventSuggest })], ['Lüfter', S({ fan: { on: true, size: 30, face: 'back', u: 0, v: 0 } })]] as const) {
  let r: ReturnType<typeof heat> | undefined, why = ''
  try { r = heat(s, hot.map(p => ({ ...p, pLo: p.power * 0.7, pHi: p.power * 1.4 })), await computeCase(board, s, { powers })) } catch (e) { why = (e as Error).message }
  ok(!!r && r.current !== 'closed' && Number.isFinite(r.air), `${name}: gerechnet${r ? `, Innenluft ${f(r.air, 1)} °C` : ' – ' + why}`)
}

console.log(failed ? `\n${failed} Fehler` : '\nWärme im Gehäuse: alles in Ordnung')
process.exit(failed ? 1 : 0)
