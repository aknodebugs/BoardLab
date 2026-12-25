// Wellenwiderstand gegen unabhängige Werte:  npx tsx tests/impedanceRef.ts
//  1. Mikrostreifen und Paar, unendlich dünn: Spiegelladungsreihe nach P. Silvester, „TEM wave properties of microstrip
//     transmission lines", Proc. IEE 115 (1968), hier mit Tschebyschow-Ansatz – anderes Verfahren als die Feldrechnung
//  2. Impedanzrechner des Herstellers: jlcpcb.com/pcb-impedance-calculator, abgelesen am 25.12.2026 (4 Lagen, 1,6 mm, L1 über L2)
//  3. geschlossene Formeln über den üblichen Bereich (Tabelle zum Kopf von src/core/calc/impedance.ts)
import { lineFormula, lineZ, microstrip, microstripIpc, pairFormula, pairZ, stripline, striplineIpc, widthFor, z01, type LineGeom } from '../src/core/calc/impedance'
import { line2d, pair2d, type Section2D } from '../src/core/calc/field2d'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER '} ${m}`); if (!c) failed++ }
const f = (v: number, d = 2) => v.toFixed(d).replace('.', ',')
const pct = (a: number, b: number, d = 1) => `${f((a / b - 1) * 100, d)} %`

/** Kapazität/ε0 einer dünnen Bahn (Breite u, Höhe 1), mit s als Paar: sign −1 Gegentakt, +1 Gleichtakt */
function silvester(u: number, er: number, s?: number, sign = 1): number {
  const N = 24, Q = 200, q = (1 - er) / (1 + er), a = u / 2
  // Green'sche Funktion je 1/(2π(1+εr)): Σ q^(n−1)·ln[(4n² + d²)/(4(n−1)² + d²)]; der Pol −ln d² steckt getrennt im Ansatz
  const G = (d: number) => { let v = 0, k = 1; for (let n = 1; n < 4000 && Math.abs(k) > 1e-13; n++, k *= q) v += k * (Math.log(4 * n * n + d * d) - (n === 1 ? 0 : Math.log(4 * (n - 1) ** 2 + d * d))); return v }
  const A: number[][] = []
  for (let i = 0; i < N; i++) {
    const ti = Math.PI * (i + 0.5) / N, xi = Math.cos(ti), row: number[] = []
    for (let m = 0; m < N; m++) {
      // ∫ T_m(ξ')·ln|ξ−ξ'|/√(1−ξ'²) dξ' = −π·ln2 (m = 0) bzw. −π/m·T_m(ξ)
      let v = m === 0 ? 2 * Math.PI * (Math.LN2 - Math.log(a)) : 2 * Math.PI / m * Math.cos(m * ti)
      for (let j = 0; j < Q; j++) {
        const t = Math.PI * (j + 0.5) / Q, x = Math.cos(t), c = Math.PI / Q * Math.cos(m * t)
        v += c * G(a * (xi - x))
        if (s !== undefined) { const e = a * (xi + x) + s + u; v += sign * c * (G(e) - Math.log(e * e)) }
      }
      row.push(v / (2 * Math.PI * (1 + er)))
    }
    A.push([...row, 1])
  }
  for (let c = 0; c < N; c++) {
    let p = c
    for (let r = c; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    const row = A[c]; A[c] = A[p]; A[p] = row
    for (let r = c + 1; r < N; r++) { const k = A[r][c] / A[c][c]; for (let j = c; j <= N; j++) A[r][j] -= k * A[c][j] }
  }
  const x = new Array<number>(N)
  for (let r = N - 1; r >= 0; r--) { let v = A[r][N]; for (let j = r + 1; j < N; j++) v -= A[r][j] * x[j]; x[r] = v / A[r][r] }
  return Math.PI * x[0]
}
const ref = (u: number, er: number, s?: number, sign?: number) => { const c = silvester(u, er, s, sign), c0 = silvester(u, 1, s, sign); return { z: 376.730313668 / Math.sqrt(c * c0), eeff: c / c0 } }

console.log('Mikrostreifen, unendlich dünn: Spiegelladungen (Silvester 1968)')
{
  let worst = 0, hj = 0
  for (const [u, er] of [[0.1, 4.4], [0.5, 4.4], [1.8, 4.4], [6, 4.4], [1, 9.6], [20, 2.2]]) {
    const r = ref(u, er), m = line2d({ w: u, t: 0, below: [{ h: 1, er }] }), h = microstrip(u, 1, er, 0).z
    worst = Math.max(worst, Math.abs(m.z / r.z - 1), Math.abs(m.eeff / r.eeff - 1)); hj = Math.max(hj, Math.abs(h / r.z - 1))
    console.log(`       w/h ${f(u, 1)} εr ${f(er, 1)}: ${f(r.z, 3)} Ω, Feldrechnung ${f(m.z, 3)} Ω (${pct(m.z, r.z, 3)}), Hammerstad-Jensen ${f(h, 3)} Ω (${pct(h, r.z, 3)})`)
  }
  ok(worst < 3e-4, `Feldrechnung: Z und εeff höchstens ${f(worst * 100, 3)} % daneben`)
  ok(hj < 2e-3, `Hammerstad-Jensen: höchstens ${f(hj * 100, 3)} % daneben (die Arbeit nennt für εeff 0,2 %)`)
  const air = 376.730313668 / silvester(1, 1)
  ok(Math.abs(z01(1) / air - 1) < 1e-4, `Luftleitung w/h 1: ${f(air, 3)} Ω, Hammerstad-Jensen ${f(z01(1), 3)} Ω`)
}
console.log('Bahnpaar, unendlich dünn: Spiegelladungen')
{
  let worst = 0
  for (const [u, s, er] of [[1, 0.3, 4.4], [1.5, 1, 4.4], [0.5, 0.2, 9.6]]) {
    const p = pair2d({ w: u, s, t: 0, below: [{ h: 1, er }] }), o = ref(u, er, s, -1), e = ref(u, er, s, 1)
    worst = Math.max(worst, ...[[p.odd, o], [p.even, e]].flatMap(([x, y]) => [Math.abs(x.z / y.z - 1), Math.abs(x.eeff / y.eeff - 1)]))
    console.log(`       w ${f(u, 1)} s ${f(s, 1)} εr ${f(er, 1)}: Gegentakt ${f(o.z, 3)} / ${f(p.odd.z, 3)} Ω, Gleichtakt ${f(e.z, 3)} / ${f(p.even.z, 3)} Ω`)
  }
  ok(worst < 3e-4, `Feldrechnung: Z und εeff höchstens ${f(worst * 100, 3)} % daneben`)
}

console.log('Impedanzrechner von JLCPCB')
{
  // Maße, wie der Hersteller rechnet: Kupfer 1,6 mil, oben 0,5 mil schmaler (in der Antwort W2 = W1 − 0,5), Lack 1,2 / 0,6 mil εr 3,8;
  // Schichten 7628: 0,2104 mm εr 4,4; 3313: 0,0994 mm εr 4,1. Für 7628 gibt die Antwort Z, εeff und C aus, für 3313 ist es der Zielwert.
  const mil = 0.0254, mask = { c1: 1.2 * mil, c2: 0.6 * mil, er: 3.8 }
  const S = (h: number, er: number, w: number, o: Partial<Section2D> = {}): Section2D => ({ w: w * mil, wTop: (w - 0.5) * mil, t: 1.6 * mil, below: [{ h, er }], ...o })
  const a = [
    { n: '7628 einzeln mit Lack', s: S(0.2104, 4.4, 14.123, { mask }), z: 49.836, eeff: 3.3242, c: 122.033 },
    { n: '7628 einzeln ohne Lack', s: S(0.2104, 4.4, 14.8477), z: 50.084, eeff: 3.1321, c: 117.868 },
    { n: '7628 Masse daneben 8 mil, ohne Lack', s: S(0.2104, 4.4, 13.166, { coplanar: 8 * mil }), z: 50.18, eeff: 2.8033, c: 111.297 },
    { n: '7628 Paar Spalt 8 mil mit Lack', s: S(0.2104, 4.4, 11.4434, { s: 8 * mil, mask }), z: 90.294, eeff: 2.9625 },
    { n: '3313 einzeln mit Lack', s: S(0.0994, 4.1, 5.94, { mask }), z: 50 }, { n: '3313 einzeln ohne Lack', s: S(0.0994, 4.1, 6.72), z: 50 },
    { n: '3313 Masse daneben 8 mil, ohne Lack', s: S(0.0994, 4.1, 6.44, { coplanar: 8 * mil }), z: 50 }, { n: '3313 Paar Spalt 8 mil mit Lack', s: S(0.0994, 4.1, 6.05, { s: 8 * mil, mask }), z: 90 },
    // öffentliche Angabe eines Nutzers: courses.fedevel.com/forum, „Altium impedance setup" (JLC-Rechner, 7628, 85 Ω, Spalt 4 mil, Breite 8,09 mil)
    { n: '7628 Paar Spalt 4 mil mit Lack', s: S(0.2104, 4.4, 8.09, { s: 4 * mil, mask }), z: 85 },
  ]
  let worst = 0, geo = 0
  for (const x of a) {
    const r = x.s.s ? pair2d(x.s).odd : line2d(x.s), z = x.s.s ? 2 * r.z : r.z
    worst = Math.max(worst, Math.abs(z / x.z - 1))
    // Kapazität ohne Dielektrikum: hängt nur von den Maßen ab
    const c0 = r.c * 1e12 / r.eeff, j0 = x.c && x.c / x.eeff!
    if (j0) geo = Math.max(geo, Math.abs(c0 / j0 - 1))
    console.log(`       ${x.n}: ${f(x.z)} Ω, Feldrechnung ${f(z)} Ω (${pct(z, x.z)})${x.eeff ? `, εeff ${f(x.eeff, 3)} / ${f(r.eeff, 3)}` : ''}${j0 ? `, C ohne Dielektrikum ${f(j0)} / ${f(c0)} pF/m` : ''}`)
  }
  ok(worst < 0.022, `Wellenwiderstand höchstens ${f(worst * 100, 1)} % auseinander`)
  ok(geo < 2e-3, `Kapazität ohne Dielektrikum höchstens ${f(geo * 100, 2)} % auseinander – der Rest kommt vom Dielektrikum (der Hersteller rechnet wie mit εr 4,20–4,31)`)
}

console.log('Formeln gegen Feldrechnung (εr 4,4)')
{
  const dev = { hj: 0, hjN: 0, wh: 0, ipcPair: [0, 0], off: 0 }
  for (const t of [0.02, 0.17, 0.35]) for (const u of [0.1, 0.3, 1, 3, 12]) {
    const d = microstrip(u, 1, 4.4, t).z / line2d({ w: u, t, below: [{ h: 1, er: 4.4 }] }).z - 1
    if (u < 0.3) dev.hjN = Math.max(dev.hjN, Math.abs(d)); else dev.hj = Math.max(dev.hj, Math.abs(d))
  }
  for (const t of [0.03, 0.1]) for (const u of [0.1, 0.35, 1, 2]) { const h = (1 - t) / 2; dev.wh = Math.max(dev.wh, Math.abs(stripline(u, h, h, 4.4, t).z / line2d({ w: u, t, below: [{ h, er: 4.4 }], above: [{ h, er: 4.4 }] }).z - 1)) }
  for (const g of [{ kind: 'micro', h: 0.2104, er: 4.4, t: 0.035 }, { kind: 'micro', h: 1.53, er: 4.5, t: 0.035 }, { kind: 'strip', h1: 0.2424, h2: 0.2424, er: 4.4, t: 0.0152 }] as LineGeom[]) for (const w of [0.1, 0.3, 1]) for (const s of [0.1, 0.2, 0.5]) {
    const d = pairFormula(g, w, s).z / pairZ(g, w, s).z - 1
    dev.ipcPair = [Math.min(dev.ipcPair[0], d), Math.max(dev.ipcPair[1], d)]
  }
  dev.off = lineFormula({ kind: 'strip', h1: 0.1, h2: 0.5, er: 4.4, t: 0.0152 }, 0.15).z / lineZ({ kind: 'strip', h1: 0.1, h2: 0.5, er: 4.4, t: 0.0152 }, 0.15).z - 1
  ok(dev.hj < 0.004 && dev.hjN < 0.02, `Hammerstad-Jensen: ${f(dev.hj * 100, 1)} % ab w/h 0,3, ${f(dev.hjN * 100, 1)} % bei 0,1`)
  ok(dev.wh < 0.005, `Wheeler, mittig: ${f(dev.wh * 100, 1)} %`)
  ok(dev.off > 0.04, `Wheeler, außermittig 1:5: +${f(dev.off * 100, 1)} % – Formel nicht brauchbar`)
  ok(dev.ipcPair[0] < -0.1 && dev.ipcPair[1] > 0.25, `IPC-Paarformeln: ${f(dev.ipcPair[0] * 100, 0)} … +${f(dev.ipcPair[1] * 100, 0)} % – Formel nicht brauchbar`)
  const u = [0.3, 1], i = u.map(w => microstripIpc(w, 1, 4.4, 0.17) / line2d({ w, t: 0.17, below: [{ h: 1, er: 4.4 }] }).z - 1)
  ok(i.every(d => Math.abs(d) < 0.05) && Math.abs(striplineIpc(1, 1, 4.4, 0.03) / line2d({ w: 1, t: 0.03, below: [{ h: 0.485, er: 4.4 }], above: [{ h: 0.485, er: 4.4 }] }).z - 1) > 0.1, `IPC-2141A einzeln: ${i.map(d => f(d * 100, 1)).join(' / ')} %; Streifenleiter mit w/b = 1 unbrauchbar`)
}

console.log('Schnittstelle: Breitensuche, Spanne, Angaben')
{
  const mask = { c1: 0.0305, c2: 0.0152, er: 3.8 }, g: LineGeom = { kind: 'micro', h: 0.2104, er: 4.4, t: 0.035, mask, etch: 0.011 }
  const list: [string, LineGeom, number, number?][] = [['50 Ω', g, 50], ['Paar 90 Ω, s 0,2', g, 90, 0.2], ['2 Lagen, Paar 90 Ω, s 0,15', { ...g, h: 1.53, er: 4.5 }, 90, 0.15],
    ['innen 1:2', { kind: 'strip', h1: 0.2, h2: 0.4, er: 4.5, er1: 4.4, er2: 4.6, t: 0.0152, etch: 0.005 }, 50], ['innen mit einer Fläche', { kind: 'micro', h: 0.3, er: 4.4, t: 0.0152, cover: { h: 0.2, er: 4.4 } }, 50], ['5 Ω', g, 5]]
  for (const [n, geo, z, s] of list) {
    const t0 = performance.now(), r = widthFor(geo, z, s), ms = performance.now() - t0
    ok(!!r && Math.abs(r.res.z / z - 1) < 2e-4 && ms < 1500, `${n}: ${r && f(r.w, 4)} mm → ${r && f(r.res.z, 3)} Ω, Formel ${r && f(r.res.formula!, 1)} Ω (${ms.toFixed(0)} ms)`)
  }
  ok(widthFor(g, 5000) === null && widthFor(g, 1) === null && widthFor(g, -1) === null && widthFor(g, NaN) === null, 'nicht erreichbare und ungültige Ziele: null')
  const one = lineZ(g, 0.352), two = pairZ(g, 0.2886, 0.2), b = one.basis!, p = two.basis!
  ok(b.lo! < one.z && one.z < b.hi! && b.lo! > one.z * 0.8 && b.hi! < one.z * 1.2, `einzeln mit Toleranz: ${f(b.lo!, 1)} … ${f(one.z, 1)} … ${f(b.hi!, 1)} Ω`)
  ok((p.hi! - p.lo!) / two.z > (b.hi! - b.lo!) / one.z && two.zCommon! > two.z / 4, `Paar mit Toleranz: ${f(p.lo!, 1)} … ${f(two.z, 1)} … ${f(p.hi!, 1)} Ω (schmalere Bahn = größerer Spalt), Gleichtakt ${f(two.zCommon!, 1)} Ω`)
  // Spanne von Hand: ±20 % Breite allein
  const wide = lineZ(g, 0.352 * 0.8).z
  ok(b.hi! >= wide - 0.1, `schmalste erlaubte Bahn (−20 %) ergibt ${f(wide, 1)} Ω und liegt in der Spanne`)
  ok(b.inputs!.length >= 5 && b.limits!.some(l => /geschlossen angenommen/.test(l)) && b.limits!.some(l => /Masse auf derselben Lage/.test(l)) && !b.limits!.some(l => /Ohne Lötstopplack/.test(l)), 'Angaben und Grenzen genannt')
  ok(lineZ({ kind: 'micro', h: 0.2104, er: 4.4, t: 0.035 }, 0.35).basis!.limits!.some(l => /Ohne Lötstopplack/.test(l)), 'ohne Lack gerechnet: steht dabei')
  ok(Math.abs(Math.sqrt(one.l! / one.c! * 1e3) - one.z) < 1e-6 && Math.abs(Math.sqrt(one.l! * one.c! * 1e3) - one.delay) < 1e-6, `L ${f(one.l!, 3)} nH/mm und C ${f(one.c!, 3)} pF/mm passen zu Z und Laufzeit`)
  const bad = lineZ({ kind: 'micro', h: 0.2, er: 0.5, t: 0.035 }, 0.3)
  ok(/Formel/.test(bad.basis!.method) && /nicht bekannt/.test(bad.basis!.limits![0]), 'Feldrechnung nicht möglich: Ersatz durch die Formel wird genannt')
}

console.log('Ganzer Bereich der Oberfläche')
{
  let n = 0, bad = 0, slow = 0
  for (const w of [0.01, 0.1, 1, 20]) for (const h of [0.05, 0.2, 1.53]) for (const t of [0, 0.0152, 0.07]) for (const s of [undefined, 0.05, 2]) {
    const g: LineGeom = { kind: 'micro', h, er: 4.4, t, mask: { c1: 0.0305, c2: 0.0152, er: 3.8 }, etch: t * 0.3 }, t0 = performance.now()
    const r = s === undefined ? lineZ(g, w) : pairZ(g, w, s)
    slow = Math.max(slow, performance.now() - t0); n++
    if (!(r.z > 0 && r.z < 600 && r.eeff > 1 && r.eeff < 4.4) || r.c === undefined) bad++
  }
  ok(bad === 0 && slow < 1000, `${n} Fälle von 0,01 bis 20 mm Breite: alle gerechnet, längster ${slow.toFixed(0)} ms`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
