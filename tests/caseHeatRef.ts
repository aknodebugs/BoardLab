// Wärme im Gehäuse gegen unabhängige Vergleichswerte: gemessene Kunststoffgehäuse, exakte Lösungen, Grenzfälle, Energiebilanz,
// dazu die Fälle aus der Fehlersuche (heiße Stelle je Wand, nichts kälter als die Innenluft, Lüfter außen, Lüftergröße, Kupferflächen).
//   npx tsx tests/caseHeatRef.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { computeCase, type CaseResult } from '../src/core/case/studio'
import { caseHeat, infillFactor, CASE_MATERIALS, softenOf, ventOpenings, type HeatPart } from '../src/core/case/heat'
import { CP_AIR, GRAV, RHO_AIR, bessel, boxWalls, chimneyFlow, fanAgainst, fanPoint, openingSpeed, orificeK, singleFlow, slotFriction, solveNet, spotResistance, ventExchange, type Cover, type NetIn } from '../src/core/case/heatModel'
import { air, enclosureAir } from '../src/core/thermal/film'
import { copperNear } from '../src/core/case/checks'
import { defaultCase, type CaseFace, type CaseSettings, type CaseVent, type FanSize } from '../src/core/case/types'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const f = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
const dev = (got: number, want: number) => `${got >= want ? '+' : ''}${f((got / want - 1) * 100)} %`

console.log('Gemessene Kunststoffgehäuse')
{
  // Netzteile in verschlossenen Rittal-Gehäusen PK (Polycarbonat, IP66), 230 V, Last außerhalb, Fühler 1 cm rechts neben dem Gerät.
  // Beckhoff, Betriebsanleitungen PS1111-2402-0002 (V1.1), PS2001-2405-0000 (V1.2.0), PS1021-2405-0000 (V1.1), PS1011-2410-0000 (V1.1):
  // Kapitel „Use in a tightly sealed enclosure" (Temperaturen) und 3.7 „Efficiency and losses" (Verluste bei 230 V, Volllast);
  // infosys.beckhoff.com, z. B. /content/1033/ps2001-2405-0000/8810803723.html. PS2001: Verlust auch aus 94,3 % bei 120 W = 7,25 W.
  // Wanddicke 3 mm ist angenommen (nicht angegeben); 1 mm mehr oder weniger ändert bei 10 W etwa 0,6 K.
  const cases: [string, [number, number, number], [number, number, number], number, number, number][] = [
    ['PS1111, 5,4 W, 110 × 180 × 165 mm', [110, 165, 180], [36, 91, 90], 5.4, 21.0, 9.2],
    ['PS2001, 7,3 W, 110 × 180 × 165 mm', [110, 165, 180], [32, 102, 124], 7.3, 25.5, 14.1],
    ['PS1021, 10,0 W, 110 × 180 × 165 mm', [110, 165, 180], [39, 124, 124], 10.0, 24.4, 17.1],
    ['PS1011, 12,1 W, 180 × 180 × 165 mm', [180, 165, 180], [49, 124, 124], 12.1, 24.9, 23.7],
  ]
  const run = (box: [number, number, number], body: [number, number, number], P: number, ta: number, cover: Partial<Record<CaseFace, Cover>>, t = 3) => {
    const [a, b, c] = body.map(x => x * 1e-3), A = a * b + a * c + b * c   // Gerät als stehende Platte mit gleicher Oberfläche
    return solveNet({ ta, kEff: 0.2, walls: boxWalls(box[0], box[1], box[2], t, cover), board: { P, a: A, plate: { areaPerPerimeter: Math.sqrt(A) / 4, short: Math.sqrt(A), flow: c }, upright: true, gapTop: 0.03, gapBottom: 0.03, eff: 1 }, gDome: 0, parts: [], pAir: 0, vent: { kind: 'none' }, cd: 0.6, vIn: 0, lFlow: 100 }).air - ta
  }
  let sum = 0
  for (const [name, box, body, P, ta, want] of cases) {
    const got = run(box, body, P, ta, { back: { kind: 'wand' } }), free = run(box, body, P, ta, {})
    sum += got / want - 1
    ok(want >= got * 0.8 && want <= got * 1.47, `${name}: gemessen ${f(want)} K, gerechnet ${f(got)} K (${dev(got, want)}), Rückwand frei ${f(free)} K – Messwert liegt in der Spanne −20/+47 %`)
  }
  ok(Math.abs(sum / cases.length) < 0.15, `Mittel der vier Abweichungen ${f(sum / cases.length * 100)} % – ohne Anpassung der Konstanten`)
  ok(Math.abs(run([110, 165, 180], [39, 124, 124], 10, 24.4, {}, 4) - run([110, 165, 180], [39, 124, 124], 10, 24.4, {}, 2)) < 1.5, 'Annahme Wanddicke 2 … 4 mm ändert weniger als 1,5 K')
}

console.log('Exakte Lösungen und Grenzfälle des Netzes')
{
  const box = (p: Partial<NetIn>): NetIn => ({ ta: 25, kEff: 0.2, walls: boxWalls(100, 80, 60, 2), gDome: 0, parts: [], pAir: 0, vent: { kind: 'none' }, cd: 0.6, vIn: 0, lFlow: 100, ...p })
  const z = solveNet(box({}))
  ok(Math.abs(z.air - 25) < 1e-6 && Object.values(z.wallIn).every(t => Math.abs(t - 25) < 1e-6), 'ohne Leistung: alles auf Umgebungstemperatur')
  // Wärmedichte Wände, zwei Öffnungen A im Abstand H: P = ρ·cp·Q·ΔT und Q = Cd·A/√2·√(2gH·ΔT/Ti)
  // → ΔT = (P/(ρ·cp·Cd·A/√2))^(2/3)·(Ti/(2gH))^(1/3), Ti = Ta + ΔT (wenige Schritte)
  const P = 5, A = 1e-3, H = 0.05
  let dT = 10
  for (let i = 0; i < 50; i++) dT = (P / (RHO_AIR(25) * CP_AIR * 0.6 * A / Math.SQRT2)) ** (2 / 3) * ((298.15 + dT) / (2 * GRAV * H)) ** (1 / 3)
  const ad = solveNet(box({ kEff: 1e-9, pAir: P, vent: { kind: 'open', strips: [{ a: A, z: 0, s: 0 }, { a: A, z: H, s: 0 }] } })), got = ad.air - 25
  ok(Math.abs(got / dT - 1) < 0.02, `wärmedichte Wände, 5 W, 2 × 1000 mm², 50 mm Höhe: ${f(got, 2)} K, geschlossene Formel ${f(dT, 2)} K (${dev(got, dT)}; die Formel rechnet mit gleicher Dichte innen und außen)`)
  ok(Math.abs(ad.qVent / P - 1) < 1e-4, `Energiebilanz: ${f(ad.qVent, 4)} W über die Luft von 5 W`)
  const wide = solveNet(box({ pAir: P, vent: { kind: 'open', strips: [{ a: 1, z: 0, s: 0 }, { a: 1, z: H, s: 0 }] } }))
  ok(Math.abs((wide.air - 25) / (dT * 1000 ** (-2 / 3)) - 1) < 0.1, `sehr große Öffnungen (2 × 1 m²): Innenluft nur ${f(wide.air - 25, 2)} K über der Umgebung (Formel ${f(dT / 100, 2)} K)`)
  const closed = solveNet(box({ pAir: P })), ins = solveNet(box({ pAir: P, kEff: 0.002 }))
  ok(ins.air > closed.air + 50, `Dämmwand (λ 0,002): ${f(ins.air)} °C statt ${f(closed.air)} °C`)
  ok(Math.abs(Object.values(closed.wallQ).reduce((a, b) => a + b, 0) / P - 1) < 1e-4, 'geschlossen: Summe der Wandströme = 5 W')
  // Zweite, unabhängig geschriebene Rechnung (thermal/film.ts: eine Wandtemperatur für alle Flächen, Wand ohne Widerstand)
  const Ab = 2 * 0.09 * 0.07, plate = { areaPerPerimeter: 0.09 * 0.07 / 0.32, perimeter: 0.32, short: 0.07, flow: 0.09 }
  const e = enclosureAir(5, 25, { w: 0.1, l: 0.08, h: 0.06 }, Ab, plate, 0.03, 0.9)
  const m = solveNet(box({ kEff: 1e4, walls: boxWalls(100, 80, 60, 0.01), board: { P: 5, a: Ab / 2, plate, upright: false, gapTop: 0.03, gapBottom: 0.03, eff: 1 } }))
  ok(Math.abs((m.air - 25) / (e.air - 25) - 1) < 0.1, `gleicher Fall in thermal/film.ts: ${f(m.air - 25, 2)} K gegen ${f(e.air - 25, 2)} K (${dev(m.air - 25, e.air - 25)})`)
  // Enger Spalt: bei 0,5 mm trägt die Leitung k/g = 0,026/0,0005 = 52 W/(m²K) – dazu Strahlung ≈ 5; Platine fast auf Deckeltemperatur
  const thin = solveNet(box({ board: { P: 5, a: Ab / 2, plate, upright: false, gapTop: 5e-4, gapBottom: 0.03, eff: 1 } }))
  const qTop = 0.0063 * (thin.board - thin.wallIn.top) * (air((thin.board + thin.wallIn.top) / 2).k / 5e-4 + 5.6)
  ok(thin.board < m.board && Math.abs(thin.wallQ.top / qTop - 1) < 0.25, `Platine 0,5 mm unter dem Deckel: ${f(qTop, 2)} W von Hand über den Spalt, der Deckel gibt ${f(thin.wallQ.top, 2)} W ab; Platine ${f(thin.board)} °C`)
}

console.log('Öffnungen und Lüfter')
{
  const st = (z: number, a = 1e-3) => ({ a, z, s: 0 }), two = ventExchange([st(0), st(0.05)], 45, 25, 0.6).q, hand = chimneyFlow(1e-3, 1e-3, 0.05, 45, 25, 0.6)
  ok(Math.abs(two / hand - 1) < 0.02, `zwei Öffnungen: ${two.toExponential(3)} m³/s, ASHRAE-Formel ${hand.toExponential(3)} (${dev(two, hand)})`)
  const tall = ventExchange(Array.from({ length: 200 }, (_, i) => st(0.1 * (i + 0.5) / 200, 1e-3 / 200)), 45, 25, 0.6).q, one = singleFlow(1e-3, 0.1, 45, 25, 0.6)
  ok(Math.abs(tall / one - 1) < 0.03, `eine 100 mm hohe Öffnung: ${tall.toExponential(3)} m³/s, CIBSE AM10 ${one.toExponential(3)} (${dev(tall, one)})`)
  // Langer enger Kanal: Hagen-Poiseuille v = w²·Δp/(12·μ·t); w = 0,5 mm, t = 50 mm, Δp = 0,1 Pa, μ = 1,849e-5 → 2,253e-3 m/s … l sehr groß
  const a25 = air(25), rho = RHO_AIR(25), mu = a25.nu * rho, v = openingSpeed(0.1, rho, a25.nu, 0.6, slotFriction(5e-4, 1, 0.05)), hp = 25e-8 * 0.1 / (12 * mu * 0.05)
  ok(Math.abs(v / hp - 1) < 0.02, `enger Kanal: ${v.toExponential(3)} m/s, Hagen-Poiseuille ${hp.toExponential(3)} m/s (${dev(v, hp)})`)
  // Gelochte Bleche bei freier Konvektion: K = 2,5·(1 − β)/β² für t/d = 0,5, Re 34–54 (Ishizuka/Hatakeyama, HEFAT 2011, Gl. 9), auf die
  // Lochgeschwindigkeit bezogen für kleine β also 2,5. Rundes Loch: s = 32·t/d² + 6π/d (Hagen-Poiseuille und Sampson)
  for (const re of [34, 54]) {
    const d = 3e-3, sp = 32 * 0.5 / d + 6 * Math.PI / d, vh = re * a25.nu / d, K = Math.max(1 / 0.36, 1 + 2 * a25.nu * sp / vh)
    ok(Math.abs(openingSpeed(K * rho / 2 * vh * vh, rho, a25.nu, 0.6, sp) / vh - 1) < 1e-6 && Math.abs(Math.sqrt(2.5 / K) - 1) < 0.15, `Lochblech Re ${re}: Widerstandszahl ${f(K, 2)}, gemessen 2,50 – Durchsatz ${dev(Math.sqrt(2.5 / K), 1)}`)
  }
  const slot = slotFriction(1.6e-3, 14e-3, 2e-3), real = ventExchange([{ a: 1e-4, z: 0, s: slot }, { a: 1e-4, z: 0.02, s: slot }], 45, 25, 0.6).q, ideal = chimneyFlow(1e-4, 1e-4, 0.02, 45, 25, 0.6)
  ok(real < 0.7 * ideal && real > 0.3 * ideal, `gedruckte Schlitze 1,6 × 14 mm, 20 mm Höhe, 20 K: Reibung lässt nur ${f(real / ideal * 100, 0)} % der reibungsfreien Formel durch`)
  const fp = fanPoint(10, 20, orificeK(2e-4, 0.6, rho)), fa = fanAgainst(10, 20, [st(0, 2e-4)], 25, 0.6)
  ok(Math.abs(fa.q / fp.q - 1) < 1e-9 && fanAgainst(10, 20, [], 25, 0.6).q === 0, 'Lüfter gegen Blende = geschlossene Lösung; ohne Öffnung kein Durchsatz')
}

console.log('Heiße Stelle in der Wand')
{
  // Tafelwerte: Abramowitz/Stegun Tab. 9.8 und 9.11
  const tab: [number, number, number, number, number][] = [[1, 1.2660659, 0.5651591, 0.4210244, 0.6019072], [3, 4.8807926, 3.9533702, 0.0347395, 0.0401564], [5, 27.239872, 24.335642, 0.0036911, 0.0040446]]
  ok(tab.every(([x, a, b, c, d]) => { const y = bessel(x); return [[y.i0, a], [y.i1, b], [y.k0, c], [y.k1, d]].every(([p, q]) => Math.abs(p / q - 1) < 2e-5) }), 'Zylinderfunktionen bei x = 1, 3, 5 = Tafelwerte')
  // Unabhängig: Kreisscheibe als Wärmequelle auf der Innenseite einer Platte, Wärmeleitung in r und z, finite Volumen
  const fd = (R: number, t: number, k: number, h1: number, h2: number, q: number) => {
    const dr = 0.5e-3, nr = Math.round(0.06 / dr), nz = 8, dz = t / nz, T = new Float64Array(nr * nz), id = (i: number, j: number) => j * nr + i
    for (let it = 0; it < 30000; it++) {
      let d = 0
      for (let i = 0; i < nr; i++) {
        const r0 = i * dr, r1 = r0 + dr, a = Math.PI * (r1 * r1 - r0 * r0), src = r1 <= R + 1e-9
        for (let j = 0; j < nz; j++) {
          let g = 0, s = 0
          const add = (G: number, x: number) => { g += G; s += G * x }
          if (i > 0) add(k * 2 * Math.PI * r0 * dz / dr, T[id(i - 1, j)])
          if (i < nr - 1) add(k * 2 * Math.PI * r1 * dz / dr, T[id(i + 1, j)])
          if (j > 0) add(k * a / dz, T[id(i, j - 1)])
          if (j < nz - 1) add(k * a / dz, T[id(i, j + 1)])
          if (j === 0) { if (src) s += q * a / (Math.PI * R * R); else add(a / (1 / (h2 - h1) + dz / 2 / k), 0) }
          if (j === nz - 1) add(a / (1 / h1 + dz / 2 / k), 0)
          const x = T[id(i, j)] + 1.8 * (s / g - T[id(i, j)]); d = Math.max(d, Math.abs(x - T[id(i, j)])); T[id(i, j)] = x
        }
      }
      if (d < 1e-7) break
    }
    return T[0] + q / (Math.PI * R * R) * dz / 2 / k
  }
  for (const [R, t] of [[5e-3, 2e-3], [10e-3, 2e-3], [4e-3, 3e-3]]) {
    const a = Math.PI * R * R, sp = spotResistance(a, 0.2 * t, 9, 14), got = 0.2 * (sp.peak + t / (2 * 0.2 * a)), want = fd(R, t, 0.2, 9, 14, 0.2)
    ok(got / want > 0.97 && got / want < 1.2, `0,2 W auf Ø ${f(R * 2e3, 0)} mm, Wand ${f(t * 1e3, 0)} mm: ${f(got)} K, Feldrechnung ${f(want)} K (${dev(got, want)})`)
  }
  const big = spotResistance(1, 4e-4, 9, 14)
  ok(Math.abs(big.peak * 9 - 1) < 1e-3, 'sehr große Fläche: Grenzfall 1/(h·A) ohne Ausbreitung')
}

console.log('Material')
{
  ok(infillFactor('PLA', 100) === 1 && Math.abs(infillFactor('PLA', 60) * 0.182 - 0.140) < 1e-9 && Math.abs(infillFactor('ABS', 40) * 0.172 - 0.118) < 1e-9, 'Füllgrad: PLA 60 % 0,140 und ABS 40 % 0,118 W/(m·K) wie gemessen (Materials 18 (2025) 3950, Tab. 2 und 4)')
  ok(infillFactor('PETG', 10) < infillFactor('PETG', 40) && infillFactor('PETG', 10) > 0.026 / 0.2, 'unter 40 % Füllung fällt der Wert weiter, bleibt über ruhender Luft')
  ok(softenOf(CASE_MATERIALS.PLA) === 55, 'PLA weich ab 55 °C (HDT ISO 75, Prusament PLA, Datenblatt V1.1)')
}

console.log('Ganze Rechnung: Fälle aus der Fehlersuche')
{
  const board = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const base = defaultCase(), all: HeatPart[] = [{ ref: 'Q1', power: 1.5 }, { ref: 'Q2', power: 0.8 }, { ref: 'U3', power: 0.4 }]
  const geo: CaseResult = await computeCase(board, base, { powers: Object.fromEntries(all.map(p => [p.ref, p.power])) })
  const S = (p: Partial<CaseSettings> = {}): CaseSettings => ({ ...base, ...p, heat: { ...base.heat, ...(p.heat ?? {}) } })
  // Q1 in die Gehäuseecke, 1 mm vor Deckel, linker und vorderer Wand
  const q1 = geo.boxes.find(b => b.ref === 'Q1')!, x0 = geo.bounds.min[0] + base.wall, y0 = geo.bounds.min[1] + base.wall, hl = 5, hw = 4
  const moved = { ...q1, rot: 0, hl, hw, c: { x: x0 + 1 + hl, y: y0 + 1.5 + hw }, z0: 0, z1: geo.levels.lidInner - 1, side: 'top' as const }
  const corner = { ...geo, boxes: geo.boxes.map(b => b.ref === 'Q1' ? moved : b) }
  const c = caseHeat(board, S(), corner, all), pt = c.parts.find(p => p.ref === 'Q1')!, sp = c.spots.filter(x => /Q1/.test(x.what))
  ok(sp.length === 3 && pt.direct!.q < 0.75 * c.paths.direct, `Bauteil in der Ecke: drei heiße Stellen, engster Spalt ${f(pt.direct!.q * 1000, 0)} mW von zusammen ${f(c.paths.direct * 1000, 0)} mW (${sp.map(x => `${x.what} ${f(x.t)} °C`).join(', ')})`)
  const top = sp.find(x => /Deckel/.test(x.what))!
  ok(top.t < pt.t && top.t > c.faces.top.in, `heiße Stelle ${f(top.t)} °C bleibt unter dem Bauteil (${f(pt.t)} °C)`)
  // Nichts kälter als die Innenluft, auch wenn fast alle Wärme direkt an die Wand geht
  const big = caseHeat(board, S(), corner, [{ ref: 'Q1', power: 3 }, { ref: 'Q2', power: 0.02 }, { ref: 'U3', power: 0.02 }])
  let min = Infinity
  big.board!.field.forEach((t, i) => { if (big.board!.inside[i]) min = Math.min(min, t) })
  ok(big.parts.every(p => p.t > big.air) && min >= big.air - 1e-3, `3 W mit direktem Weg, 2 × 0,02 W daneben: kältestes Bauteil ${f(Math.min(...big.parts.map(p => p.t)))} °C, Platine ab ${f(min)} °C, Innenluft ${f(big.air)} °C`)
  ok(Math.abs((big.paths.walls + big.paths.vent) / big.totalPower - 1) < 0.005, `Energiebilanz mit direktem Weg: ${f(big.paths.walls, 3)} W von ${f(big.totalPower, 3)} W`)
  // Lüfter außen: Motorwärme
  const fr = geo.faces.front, vents: CaseVent[] = [{ id: 'a', face: 'front', u: 0, v: geo.levels.floorTop + 3 - fr.o[2], n: 1, w: 1.6, l: 40, pitch: 3.6, along: 'u' }]
  const fan = (mount: 'inside' | 'outside', dir: 'in' | 'out') => { const r = caseHeat(board, S({ ventsOn: true, vents, fan: { on: true, size: 40, face: 'top', u: 20, v: 0, mount, dir, own: { q: 10, p: 25, pel: 1 } } }), geo, all); return r.paths.walls + r.paths.vent - r.totalPower }
  const heat = [fan('outside', 'out'), fan('outside', 'in'), fan('inside', 'out')]
  ok(Math.abs(heat[0]) < 0.02 && Math.abs(heat[1] - 1) < 0.02 && Math.abs(heat[2] - 1) < 0.02, `Motorwärme 1 W im Gehäuse: außen/blasend hinaus ${f(heat[0], 2)} W, außen/hinein ${f(heat[1], 2)} W, innen ${f(heat[2], 2)} W`)
  // Lüftergröße nur, wenn sie passt
  const block = { ...q1, ref: 'BLOCK', c: { x: (geo.bounds.min[0] + geo.bounds.max[0]) / 2, y: (geo.bounds.min[1] + geo.bounds.max[1]) / 2 }, rot: 0, hl: 500, hw: 500, z0: geo.levels.floorTop, z1: geo.levels.lidInner, side: 'top' as const }
  const small = (w: number, d: number, h: number) => caseHeat(board, S(), { ...geo, boxes: [...geo.boxes, block], size: { w, d, h } }, [{ ref: 'U3', power: 3 }], { })
  const s1 = small(70, 47, 20), sizes = s1.suggestions.flatMap(t => [...t.matchAll(/Lüfter (\d+) mm/g)].map(m => +m[1] as FanSize))
  ok(sizes.every(x => x + 6 <= 47) && (s1.fanSuggestion?.size ?? 0) <= 40, `Deckel 70 × 47 mm: vorgeschlagen ${s1.fanSuggestion?.size} mm (${sizes.join(', ')})`)
  const s2 = small(29, 29, 20)
  ok(!s2.fanSuggestion && !s2.variants.some(v => v.key === 'fan') && s2.suggestions.some(t => /kein Platz/.test(t)), 'Gehäuse 29 × 29 × 20 mm: kein Lüfter vorgeschlagen, sondern gesagt, dass keiner passt')
  // Aufstellung
  const face = (x: CaseFace): CaseVent => ({ id: x, face: x, u: 0, v: 0, n: 3, w: 1.6, l: 14, pitch: 3.6, along: 'u' })
  const oH = ventOpenings([face('front'), face('back')], geo.faces), oW = ventOpenings([face('front'), face('back')], geo.faces, [0, 1, 0])
  ok(oH[0].z === oH[1].z && oW[1].z - oW[0].z > 30, `Schlitze vorn und hinten: auf dem Tisch gleiche Höhe, an der Wand ${f(oW[1].z - oW[0].z, 0)} mm Höhenunterschied`)
  const v = [face('front'), face('back')], tisch = caseHeat(board, S({ ventsOn: true, vents: v }), geo, all), wand = caseHeat(board, S({ ventsOn: true, vents: v, din: { on: true } }), geo, all)
  const q = (r: typeof tisch) => r.variants.find(x => x.current)!.flow
  ok(tisch.lage === 'tisch' && wand.lage === 'schiene' && q(wand).kind === 'chimney' && q(wand).q > 2 * q(tisch).q, `Hutschiene: Kaminwirkung ${f(q(wand).q, 3)} m³/h, auf dem Tisch ${f(q(tisch).q, 3)} m³/h`)
  // Bereich, Eingaben, Fragen
  const r = caseHeat(board, S(), geo, all), b = r.basis
  ok(b.lo! < r.air && b.hi! > r.air && b.lo! > 25 && r.parts.every(p => p.basis!.hi! > p.t), `Bereich der Innenluft ${f(b.lo!)}–${f(b.hi!)} °C um ${f(r.air)} °C, jedes Bauteil mit Bereich`)
  ok(b.inputs!.some(i => i.name === 'Aufstellung' && !!i.ask) && b.inputs!.every(i => i.trust !== 'fehlt' || !!i.ask), `${b.inputs!.filter(i => i.ask).length} Fragen nach fehlenden Angaben`)
  ok(r.checks.some(x => x.unknown && /nicht belegt/.test(x.title)), 'ohne Datenblattgrenze: „nicht belegt" statt stillschweigend in Ordnung')
  const none = caseHeat(board, S(), geo, [])
  ok(none.checks.length === 1 && none.checks[0].unknown === true && none.basis.lo === undefined && !none.checks.some(x => x.level === 'ok'), 'ohne Leistung: „nicht geprüft", kein „hält"')

  console.log('Kupfer unter dem Schraubenkopf')
  const plain = (z: Board['zones']): Board => ({ ...board, footprints: [], tracks: [], vias: [], zones: z }), cu = board.copperLayers[0], sq = (a: number) => [{ x: -a, y: -a }, { x: a, y: -a }, { x: a, y: a }, { x: -a, y: a }]
  const near = (z: Board['zones']) => copperNear(plain(z), { x: 0, y: 0 }, 3, 'top').length
  ok(near([{ layer: cu, net: 1, filled: true, polys: [sq(20)] }]) === 1, 'Kupferfläche unter dem Kopf wird gefunden')
  ok(near([{ layer: cu, net: 1, filled: true, polys: [sq(20)], holes: [[sq(4)]] }]) === 0 && near([{ layer: cu, net: 1, filled: true, polys: [sq(20)], holes: [[sq(2)]] }]) === 1, 'Aussparung 8 × 8 mm reicht für Ø 6 mm, 4 × 4 mm nicht')
  ok(near([{ layer: board.copperLayers[board.copperLayers.length - 1], net: 1, filled: true, polys: [sq(20)] }]) === 0, 'Fläche auf der anderen Seite zählt nicht')
}

console.log(failed ? `\n${failed} Fehler` : '\nWärme im Gehäuse gegen Vergleichswerte: alles in Ordnung')
process.exit(failed ? 1 : 0)
