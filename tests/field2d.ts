// Feldrechnung im Leitungsquerschnitt gegen exakte Lösungen:  npx tsx tests/field2d.ts
//
// Exakte Vergleichswerte (alle über konforme Abbildung, K = vollständiges elliptisches Integral 1. Art, η0 = 376,73 Ω):
//  – Streifenleiter, Bahn unendlich dünn, Flächenabstand b (Cohn 1954): Z = η0/(4√εr)·K(k')/K(k), k = tanh(πw/2b)
//  – Bahnpaar darin (Cohn 1955, „Shielded Coupled-Strip Transmission Line", IRE MTT-3):
//      Gleichtakt k = tanh(πw/2b)·tanh(π(w+s)/2b), Gegentakt k = tanh(πw/2b)/tanh(π(w+s)/2b)
//  – mit Masse im Abstand g daneben: t = tanh(πz/b) bildet die obere Hälfte auf die Halbebene ab, die Bahn auf |t| < tanh(πw/2b),
//      die Masse auf |t| > tanh(π(w+2g)/2b) → k = Quotient der beiden, gleiche Formel
//  – zwei Dielektrika ober- und unterhalb der dünnen Bahn, Flächen gleich weit weg: im Spalt quert keine Feldlinie die Grenze,
//      beide Hälften sind unabhängig → wirksames εr = (εr1 + εr2)/2, exakt
//  – dicke Bahn (Dicke t), breit gegen b: C/ε0 = 4·(w/(b−t) + Cf), Cf = [2m·ln(m+1) − (m−1)·ln(m²−1)]/π, m = 1/(1−t/b)
//      (Randkapazität nach Cohn 1954 / Getsinger 1962; Einfluss der endlichen Breite e^(−2πw/b), hier unter 0,001 %)
//  – Koaxialleitung: C = 2πε/ln(ra/ri)
import { line2d, minEnergy, pair2d, type Grid2D, type Mode2D, type Section2D } from '../src/core/calc/field2d'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER '} ${m}`); if (!c) failed++ }
const f = (v: number, d = 3) => v.toFixed(d).replace('.', ',')
const ETA = 376.730313668, P = Math.PI, th = Math.tanh
const K = (k: number) => { let a = 1, g = Math.sqrt(1 - k * k); for (let i = 0; i < 40; i++) { const n = (a + g) / 2; g = Math.sqrt(a * g); a = n } return P / (2 * a) }
const zk = (k: number, er: number) => ETA / 4 / Math.sqrt(er) * K(Math.sqrt(1 - k * k)) / K(k)
let worst = 0
/** höchstens 0,03 % daneben und der exakte Wert innerhalb der gerechneten Schranken */
const exact = (name: string, soll: number, r: Mode2D) => {
  const d = r.z / soll - 1; worst = Math.max(worst, Math.abs(d))
  ok(Math.abs(d) < 3e-4 && r.zLo <= soll && soll <= r.zHi, `${name}: ${f(r.z)} Ω, exakt ${f(soll)} Ω (${f(d * 100, 3)} %, Schranken ±${f((r.zHi / r.zLo - 1) * 50, 2)} %)`)
}
const half = (er1: number, er2 = er1, h = 0.5) => ({ below: [{ h, er: er1 }], above: [{ h, er: er2 }] })

console.log('Streifenleiter, unendlich dünn (Cohn 1954)')
for (const w of [0.05, 0.3, 1, 5]) exact(`w/b ${f(w, 2)}`, zk(th(P * w / 2), 4.5), line2d({ w, t: 0, ...half(4.5) }))
exact('zwei Dielektrika 3,0 / 6,0', zk(th(P * 0.3 / 2), 4.5), line2d({ w: 0.3, t: 0, ...half(3, 6) }))

console.log('Bahnpaar (Cohn 1955), Dielektrika 4 und 5')
for (const [w, s] of [[0.3, 0.1], [0.3, 0.5], [0.1, 0.02], [1, 1]]) {
  const r = pair2d({ w, s, t: 0, ...half(4, 5) }), a = th(P * w / 2), b = th(P * (w + s) / 2)
  exact(`w ${f(w, 1)} s ${f(s, 2)} Gegentakt`, zk(a / b, 4.5), r.odd); exact(`w ${f(w, 1)} s ${f(s, 2)} Gleichtakt`, zk(a * b, 4.5), r.even)
  ok(r.zDiff === 2 * r.odd.z && r.zCommon === r.even.z / 2, 'Zdiff = 2·Gegentakt, Zcommon = Gleichtakt/2')
}

console.log('Masse daneben auf derselben Lage')
for (const [w, g] of [[0.2, 0.1], [1, 0.05]]) exact(`w ${f(w, 1)} Spalt ${f(g, 2)}`, zk(th(P * w / 2) / th(P * (w + 2 * g) / 2), 4.5), line2d({ w, t: 0, coplanar: g, ...half(4, 5) }))

console.log('Dicke Bahn (Randkapazität Cohn/Getsinger)')
for (const t of [0.1, 0.3]) { const m = 1 / (1 - t), Cf = (2 * m * Math.log(m + 1) - (m - 1) * Math.log(m * m - 1)) / P; exact(`t/b ${f(t, 1)}, w/b 2`, ETA / (4 * (2 * m + Cf)), line2d({ w: 2, t, ...half(1, 1, (1 - t) / 2) })) }

console.log('Koaxialleitung (gebogenes Gitter, beide Prinzipien)')
{
  const na = 49, nr = 33, ri = 1, ra = 2.3, n = na * nr
  const g: Grid2D = { nx: na, ny: nr, x: new Float64Array(n), y: new Float64Array(n), k: new Float64Array((na - 1) * (nr - 1)).fill(1) }
  const phi = new Float64Array(n).fill(NaN), psi = new Float64Array(n).fill(NaN)
  for (let i = 0; i < na; i++) for (let j = 0; j < nr; j++) {
    const p = i * nr + j, r = ri * Math.pow(ra / ri, j / (nr - 1)), a = P / 2 * (1 - i / (na - 1)) // Drehsinn wie im Gitter der Leitung
    g.x[p] = r * Math.cos(a); g.y[p] = r * Math.sin(a)
    if (j === 0) phi[p] = 1; if (j === nr - 1) phi[p] = 0; if (i === 0) psi[p] = 0; if (i === na - 1) psi[p] = 1
  }
  const soll = 2 * P / Math.log(ra / ri), hi = 4 * minEnergy(g, phi), lo = 4 / minEnergy(g, psi)
  ok(Math.abs(hi / soll - 1) < 5e-4 && Math.abs(lo / soll - 1) < 5e-4, `C/ε0 ${f(lo, 4)} … ${f(hi, 4)}, exakt ${f(soll, 4)}`)
}

console.log('Plattenkondensator als Grenzfall (geschichtetes Dielektrikum)')
{
  // breite Bahn: 20 mm mehr Breite bringen genau 20·(1/(0,3/3 + 0,7/5) + 4/0,5) mehr Kapazität
  const s = (w: number): Section2D => ({ w, t: 0.05, below: [{ h: 0.7, er: 5 }, { h: 0.3, er: 3 }], above: [{ h: 0.5, er: 4 }] })
  const d = (line2d(s(30)).c - line2d(s(10)).c) / 20 / 8.8541878128e-12, soll = 1 / 0.24 + 8
  ok(Math.abs(d / soll - 1) < 3e-4, `Zuwachs je mm ${f(d, 4)}, exakt ${f(soll, 4)}`)
}

console.log('Innere Widerspruchsfreiheit')
{
  const b: Section2D = { w: 0.37, t: 0.035, below: [{ h: 0.21, er: 4.4 }] }, z = line2d(b).z, k = 10
  const big = line2d({ w: b.w * k, t: b.t * k, below: [{ h: 2.1, er: 4.4 }] }).z
  ok(Math.abs(big / z - 1) < 1e-6, `alle Maße × 10: derselbe Wert (${f(big)} Ω)`)
  ok(Math.abs(line2d({ ...b, mask: { c1: 0.03, c2: 0.015, er: 1 } }).z / z - 1) < 3e-4, 'Lack mit εr 1 = kein Lack')
  const air = line2d({ ...b, below: [{ h: 0.21, er: 1 }] }).z, deep = line2d({ ...b, mask: { c1: 40.035, c2: 40, er: 4.4 } })
  ok(Math.abs(deep.z * Math.sqrt(4.4) / air - 1) < 2e-3 && Math.abs(deep.eeff - 4.4) < 0.02, `ganz eingebettet: εeff ${f(deep.eeff)} = εr, Z = Z(Luft)/√εr`)
  const wide = z, slim = line2d({ ...b, w: 0.34 }).z, trap = line2d({ ...b, wTop: 0.34 }).z
  ok(trap > wide && trap < slim, `Trapez 0,37/0,34: ${f(trap)} Ω liegt zwischen den Rechtecken ${f(wide)} und ${f(slim)} Ω`)
  const masked = line2d({ ...b, mask: { c1: 0.0305, c2: 0.0152, er: 3.8 } })
  ok(masked.z < z && masked.eeff > line2d(b).eeff, `Lack senkt den Wert: ${f(z, 2)} → ${f(masked.z, 2)} Ω`)
  const far = line2d({ ...b, coplanar: 0.63 }).z, near = line2d({ ...b, coplanar: 0.15 }).z
  ok(far / z > 0.985 && near / z < 0.95, `Masse daneben im Abstand 3·h: ${f((far / z - 1) * 100, 1)} %, bei 0,15 mm: ${f((near / z - 1) * 100, 1)} %`)
  const p = pair2d({ ...b, s: 6 })
  ok(Math.abs(p.odd.z / p.even.z - 1) < 2e-3 && Math.abs(p.odd.z / z - 1) < 2e-3, 'weit getrenntes Paar = zwei einzelne Bahnen')
  const m = line2d(b)
  ok(Math.abs(Math.sqrt(m.l / m.c) - m.z) < 1e-6 && Math.abs(Math.sqrt(m.l * m.c) * 1e9 - m.delay) < 1e-9, `Z = √(L/C) und Laufzeit = √(L·C): ${f(m.l * 1e9, 1)} nH/m, ${f(m.c * 1e12, 1)} pF/m, ${f(m.delay)} ps/mm`)
}

console.log('Eingaben und Zeit')
{
  let bad = 0
  for (const s of [{ w: 0, t: 0.03, below: [{ h: 0.2, er: 4 }] }, { w: 1, t: -1, below: [{ h: 0.2, er: 4 }] }, { w: NaN, t: 0, below: [{ h: 0.2, er: 4 }] }, { w: 1, t: 0, below: [{ h: 0.2, er: 0.5 }] }, { w: 1, t: 0, below: [] }, { w: 1, t: 0, below: [{ h: Infinity, er: 4 }] }]) try { line2d(s) } catch { bad++ }
  ok(bad === 6, 'ungültige Maße werden abgelehnt, statt eine Zahl zu liefern')
  const t0 = performance.now(), r = pair2d({ w: 0.15, wTop: 0.14, s: 0.15, t: 0.035, below: [{ h: 0.21, er: 4.4 }], mask: { c1: 0.03, c2: 0.015, er: 3.8 }, coplanar: 0.2 }), ms = performance.now() - t0
  ok(ms < 1000 && r.zDiff > 0, `aufwendigster Fall (Paar, Lack, Trapez, Masse daneben): ${ms.toFixed(0)} ms`)
}
console.log(`größte Abweichung von den exakten Werten: ${f(worst * 100, 4)} %`)
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
