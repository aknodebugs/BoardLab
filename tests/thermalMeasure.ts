// Wärme: Messung gegen Rechnung (core/thermal/measure.ts):  npx tsx tests/thermalMeasure.ts
//   (a) Vergleich: Abweichung = gemessen − gerechnet, Umrechnung auf die Umgebung der Messung, Prozent der Erwärmung
//   (b) Kalibrierung: „Messwerte" aus einer Rechnung mit anderen Parametern → Vorschlag senkt die Abweichung deutlich,
//       Größen ohne Einfluss (keine Durchsteck-Pads) bleiben unverändert
//   (c) ohne Kalibrierung rechnet das Modell bitgleich wie bisher
//   (d) Ausrichtung des Wärmebilds (2 und 4 Punkte), Projekt speichern/laden, alte Projekte unverändert
import type { Board, Via } from '../src/core/model'
import { simulateThermal, defaultThermalSettings, K_FR4_Z, type HeatMap, type ThermalSettings } from '../src/core/thermal/solver'
import { calibrate, compareMeasurements, homography4, similarity2, applyH, imageTransform, sanitizeThermalMeasure, withCalib, boardCorners, CALIB_DEFAULT, type ThermalPoint } from '../src/core/thermal/measure'
import { saveProject, loadProject } from '../src/core/edit/project'
import { thermalCompare } from '../src/mcp/checks3'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const square = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const via = (x: number, y: number): Via => ({ at: { x, y }, d: 0.6, drill: 0.3, net: 1 })
const board: Board = {
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [square(0, 0, 30, 20)], bbox: { minX: 0, minY: 0, maxX: 30, maxY: 20 },
  graphics: [], texts: [], tracks: [], vias: [via(15, 10), via(16, 10)], footprints: [], nets: ['', 'GND'], warnings: [],
  zones: [{ layer: 'F.Cu', net: 1, polys: [square(10, 6, 20, 14)], filled: true }, { layer: 'B.Cu', net: 1, polys: [square(2, 2, 28, 18)], filled: true }]
}
const src = (P: number, x0: number, y0: number, x1: number, y1: number): HeatMap => {
  const dx = 0.1, nx = Math.round((x1 - x0) / dx), ny = Math.round((y1 - y0) / dx)
  return { ox: x0, oy: y0, dx, nx, ny, data: new Float32Array(nx * ny).fill(P / (nx * ny)), layer: 'F.Cu' }
}
const heat = [src(0.6, 13, 8, 17, 12)]
const base: ThermalSettings = { ...defaultThermalSettings, ambient: 25, frames: 6, duration: 120, maxCells: 6000 }
const sim = (s: ThermalSettings) => simulateThermal(board, [], s, undefined, heat)

// (c) ohne Kalibrierung bitgleich; withCalib(…, undefined) ändert nichts
const r0 = sim(base), r0b = sim(withCalib(base, undefined)), r0c = sim({ ...base, kFr4Z: K_FR4_Z, convCal: 1 })
ok(r0.steady.every((v, i) => v === r0b.steady[i]) && r0.steady.every((v, i) => v === r0c.steady[i]), 'ohne Kalibrierung (bzw. mit den Standardwerten) bitgleiches Ergebnis')
const rk = sim({ ...base, kFr4Z: 0.9 })
ok(rk.layerSteady[1][Math.floor((10 - rk.oy) / rk.dx) * rk.nx + Math.floor((25 - rk.ox) / rk.dx)] !== r0.layerSteady[1][Math.floor((10 - r0.oy) / r0.dx) * r0.nx + Math.floor((25 - r0.ox) / r0.dx)], 'k_z wirkt auf das Feld der Unterseite')

// (a) Vergleich
const pts = (r: typeof r0, shift: number): ThermalPoint[] => {
  const at = (x: number, y: number, f: number) => r.layerSteady[f][Math.floor((y - r.oy) / r.dx) * r.nx + Math.floor((x - r.ox) / r.dx)]
  return [
    { id: 'a', at: { x: 15, y: 10 }, side: 'top', t: at(15, 10, 0) + shift, ambient: 25 + shift },
    { id: 'b', at: { x: 15, y: 10 }, side: 'bottom', t: at(15, 10, 1) + shift, ambient: 25 + shift },
    { id: 'c', at: { x: 25, y: 10 }, side: 'top', t: at(25, 10, 0) + shift, ambient: 25 + shift },
    { id: 'd', at: { x: 5, y: 15 }, side: 'bottom', t: at(5, 15, 1) + shift, ambient: 25 + shift },
    { id: 'e', at: { x: 18, y: 4 }, side: 'top', t: at(18, 4, 0) + shift, ambient: 25 + shift }
  ]
}
const same = compareMeasurements(board, r0, pts(r0, -3), 25)
ok(same.n === 5 && same.rms < 1e-4, `eigene Rechnung als Messung, Umgebung 3 K tiefer: Abweichung ${same.rms.toExponential(1)} K (Umrechnung auf die Messumgebung)`)
const p1: ThermalPoint[] = [{ id: 'x', at: { x: 15, y: 10 }, side: 'top', t: same.rows[0].predicted! + 5, ambient: 22 }]
const c1 = compareMeasurements(board, r0, p1, 25)
ok(Math.abs(c1.rows[0].dev! - 5) < 1e-6 && Math.abs(c1.rows[0].devPct! - 5 / (p1[0].t - 22) * 100) < 1e-6, `Abweichung +5 K = ${c1.rows[0].devPct!.toFixed(1)} % der gemessenen Erwärmung`)
ok(c1.verdict.level === 'warn' || c1.verdict.level === 'ok' || c1.verdict.level === 'error', `Gesamtbewertung: ${c1.verdict.text}`)
const tr = compareMeasurements(board, r0, [{ id: 't', at: { x: 15, y: 10 }, side: 'top', t: 30, ambient: 25, minutes: 0.5 }], 25)
ok(tr.rows[0].predicted! < same.rows[0].predicted! + 3 - 0.01 && /nach 0,5 min/.test(tr.rows[0].basis), `Messung nach 0,5 min: Vergleich mit dem Bild zu dieser Zeit (${tr.rows[0].predicted!.toFixed(1)} °C < eingeschwungen ${(same.rows[0].predicted! + 3).toFixed(1)} °C)`)
const out = compareMeasurements(board, r0, [{ id: 'o', at: { x: 80, y: 80 }, side: 'top', t: 30, ambient: 25 }, { id: 'p', ref: 'U9', side: 'top', t: 30, ambient: 25 }], 25)
ok(out.n === 0 && !!out.rows[0].why && /U9/.test(out.rows[1].why ?? ''), 'Punkte außerhalb und unbekannte Bauteile: kein Vergleich, mit Grund')

// (b) Kalibrierung: „Messung" aus k_z 0,7 und Konvektion × 1,3
const truth = sim({ ...base, kFr4Z: 0.7, convCal: 1.3 })
const meas = pts(truth, 0)
const t0 = Date.now()
const cal = calibrate(board, meas, 25, p => sim(withCalib(base, p)))
console.log(`       Vorschlag k_z ${cal.params.kz.toFixed(3)}, Pad ${cal.params.tht.toFixed(2)}, Konvektion ${cal.params.conv.toFixed(3)}; RMS ${cal.before.rms.toFixed(2)} → ${cal.after.rms.toFixed(3)} K, ${cal.sims} Rechnungen, ${Date.now() - t0} ms`)
ok(cal.after.rms < cal.before.rms * 0.25, `Kalibrierung senkt die Abweichung deutlich (${cal.before.rms.toFixed(2)} → ${cal.after.rms.toFixed(2)} K)`)
ok(cal.params.conv > 1.1 && cal.params.kz > K_FR4_Z, 'Richtung stimmt: Konvektion größer, k_z größer als der Standard')
ok(cal.fixed.includes('tht') && cal.params.tht === CALIB_DEFAULT.tht, 'ohne Durchsteck-Pads bleibt der Pad-Faktor unverändert (ohne Einfluss)')
ok(cal.before.rows.length === meas.length && cal.after.rows.every(r => r.dev !== undefined), 'Abweichung vorher/nachher je Messpunkt')

// (d) Ausrichtung
const src4 = [{ x: 100, y: 50 }, { x: 900, y: 80 }, { x: 870, y: 620 }, { x: 120, y: 600 }], dst4 = boardCorners(board, 'top')
const H = homography4(src4, dst4)!
ok(src4.every((p, i) => { const q = applyH(H, p); return Math.hypot(q.x - dst4[i].x, q.y - dst4[i].y) < 1e-6 }), 'vier Ecken: projektive Abbildung trifft alle Ecken')
const S = similarity2([{ x: 0, y: 0 }, { x: 300, y: 200 }], [{ x: 0, y: 0 }, { x: 30, y: 20 }])!
const sq = applyH(S, { x: 150, y: 100 })
ok(Math.abs(sq.x - 15) < 1e-9 && Math.abs(sq.y - 10) < 1e-9, 'zwei Punkte: Ähnlichkeitsabbildung (Maßstab 1:10)')
const tf = imageTransform(board, { name: 'b', data: '', w: 1000, h: 700, side: 'bottom', pts: src4 })!
const back = tf.toImage(tf.toBoard({ x: 400, y: 300 }))
ok(Math.hypot(back.x - 400, back.y - 300) < 1e-6 && Math.abs(tf.toBoard(src4[0]).x - 30) < 1e-6, 'Unterseite: oben links im Bild = rechte Platinenkante (von unten gesehen), Hin- und Rückweg gleich')

// Projekt: speichern/laden, alte Projekte, kaputte Einträge
const withM: Board = { ...board, thermalMeasure: { points: [...meas, { id: 'z', ref: 'U1', side: 'top', t: 50, ambient: 23, minutes: 15, condition: '12 V, 1 A', current: 1, emissivity: 0.95, surface: 'copper', when: '2026-12-10 14:00' }], calib: { ...cal.params, n: 5, at: '2026-12-10T14:00:00Z', rmsBefore: 3, rmsAfter: 0.2 }, image: { name: 'x.jpg', data: 'data:image/jpeg;base64,AAAA', w: 10, h: 8, side: 'top', pts: [{ x: 0, y: 0 }, { x: 9, y: 7 }] } } }
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x)
const re = loadProject(saveProject(withM))
ok(canon(re.thermalMeasure) === canon(withM.thermalMeasure), 'Messpunkte, Wärmebild und Kalibrierung überstehen Speichern und Laden')
const old = loadProject(saveProject(board))
ok(!('thermalMeasure' in old) && !('mates' in old), 'altes Projekt ohne Messpunkte lädt unverändert')
const junk = sanitizeThermalMeasure({ points: [{ t: 'x' }, { id: 'q', side: 'top', t: 40, ambient: 20 }, { id: 'r', ref: 'R1', t: 40, ambient: 20, emissivity: 3 }], calib: { kz: -1, tht: 4, conv: 1 }, image: { data: 'javascript:1', w: 1, h: 1, pts: [] } })
ok(junk?.points.length === 1 && junk.points[0].ref === 'R1' && junk.points[0].emissivity === undefined && !junk.calib && !junk.image, 'kaputte Einträge fallen weg (ohne Ort, falsche Zahlen, fremde Bilddaten)')

// MCP thermal_compare: Bauteil mit Verlustleistung, Kalibrierung übernehmen
const withPart: Board = { ...board, footprints: [{ ref: 'U1', value: 'LM7805', lib: 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', at: { x: 15, y: 10 }, rot: 0, side: 'top', pads: [], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }] }
try {
  const m = thermalCompare(withPart, { points: [{ ref: 'U1', temp_c: 60, ambient_c: 22 }, { x: 25, y: 10, side: 'bottom', temp_c: 30, ambient_c: 22, surface: 'copper' }], powers: { U1: 0.5 }, save_points: true }) as { out: { rows: { deviation_k: number | null; warning?: string }[]; verdict: { level: string } }; board?: Board }
  ok(m.out.rows.length === 2 && m.out.rows.every(r => r.deviation_k !== null) && !!m.out.rows[1].warning && m.board?.thermalMeasure?.points.length === 2, `thermal_compare: Vergleich je Punkt, Hinweis bei blankem Kupfer, Punkte gespeichert (${m.out.verdict.level})`)
} catch (e) { ok(false, 'thermal_compare: ' + (e as Error).message) }

console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
