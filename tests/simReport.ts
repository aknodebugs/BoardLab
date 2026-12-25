// Prüfstandsbericht: Inhalt, Maskierung fremder Texte, „nicht bekannt“ statt leerer Felder.
//   npx tsx tests/simReport.ts
import { curvesCsv, curveSvg, reportStudies, simReportHtml, type Curve, type SimReportInput } from '../src/core/export/simReport'
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const base: SimReportInput = {
  name: 'Netzteil <b>x</b>', date: '25. Dezember 2026', load: 'max', state: { loads: [{ net: '+3V3', typ: 0.02 }] },
  snap: { ambient: 40, nets: [{ net: '+3V3', volts: 3.3, ohms: 1, state: 'bestimmt', amps: 0.02, missing: ['U2'] }, { net: 'SIG"><script>', volts: NaN, ohms: Infinity, state: 'schwebend', why: 'kein Gleichstrompfad' }], rails: [{ net: '+3V3', from: 'Regler', ref: 'U1', set: 3.3, volts: 3.3, amps: 0.02, missing: ['U2'], state: 'unknown', why: 'Strom von U2 fehlt.' }], parts: [], heat: [{ ref: 'U9', value: 'ABC', watts: 0.5, tMax: 125, state: 'unknown', why: 'Wärmewiderstand nicht bekannt' }], stress: [], notes: [], basis: { method: 'Knotenanalyse', inputs: [{ name: 'Durchlassspannung von D1', value: '0,7 V', trust: 'geschaetzt' }], limits: ['Nur typische Werte'] } },
  findings: [{ id: 'x', state: 'warn', area: 'Versorgung', title: 'Regler knapp', text: 'Kaum Reserve.', value: '0,2 V', limit: 'mindestens 1,1 V', from: 'Reglermodell', fixes: [{ label: 'Einspeisung VIN mit 9 V', change: { kind: 'source', net: 'VIN', to: 9 }, before: '3,1 V', after: '3,3 V', state: 'ok' }] }, { id: 'missing', state: 'unknown', area: 'Versorgung', title: 'Strom von U2 fehlt', text: 'Keine Angabe.' }], sources: [{ net: 'VIN', v: 12, how: 'vorgegeben', assumed: false }],
  parts: [{ ref: 'U2', value: 'XYZ', status: 'nicht simuliert', model: 'kein Modell' }],
  tried: [{ t: { id: '1', kind: 'value', ref: 'R1', from: '1k', to: '2k' }, effects: [{ what: '+3V3', unit: 'V', a: 3.3, b: 3.1, rank: 1 }] }],
  curves: [{ title: 'Einschalten </svg><script>', xLabel: 'Zeit', xUnit: 's', x: [0, 1e-3, 2e-3], series: [{ label: 'U(<i>)', unit: 'V', y: [0, 3, 3.3] }] }], spreads: [{ label: '+3V3', unit: 'V', nominal: 3.3, lo: 3.21, hi: 3.39, runs: 200, failed: 0 }],
  copper: [{ net: '+3V3', state: 'unknown', amps: 0.02, atLeast: ['U2'], w: 0.2, cap: 0.9, drop: { v: 0.001, bound: true, lo: 0.0004, hi: 0.0012 }, why: '' }]
}
const h = simReportHtml(base)
ok(!/<script>|<b>x<\/b>/.test(h) && /Netzteil &#60;b&#62;x/.test(h), 'fremde Namen sind maskiert')
ok(!/https?:|src=|<image/.test(h) && /<svg class="plot"/.test(h) && !/<i>\)/.test(h), 'Kurven als eingebettete Vektorgrafik, kein Verweis nach außen')
ok(/Volllast/.test(h) && /Umgebung<\/dt><dd>40 °C/.test(h) && /≥ 20 mA/.test(h), 'Lastfall, Umgebung und Mindestwert stehen darin')
ok((h.match(/nicht bekannt/g) ?? []).length >= 4 && !/NaN|undefined|Infinity/.test(h), 'Unbekanntes heißt „nicht bekannt“, keine rohen Zahlenreste')
ok(/kein Modell/.test(h) && /geschätzt/.test(h) && /Nur typische Werte/.test(h) && /1k<\/td><td>2k/.test(h) && /3,3 V → 3,1 V/.test(h), 'nicht simulierte Bauteile, Annahmen, Grenzen und Änderungen')
{
  const at = (t: string) => h.indexOf(`<h2>${t}</h2>`), bef = h.slice(at('Befunde'), at('Annahmen und offene Fragen')), not = h.slice(at('Nicht geprüft'), at('Alle Netze'))
  ok(/mindestens 1,1 V/.test(bef) && /Reglermodell/.test(bef) && /3,1 V → <b>3,3 V/.test(bef) && !/Strom von U2 fehlt/.test(bef) && /Strom von U2 fehlt/.test(not) && /Sicherheitsabstände/.test(not), 'Befund mit Wert, Grenze, Herkunft und Wirkung des Vorschlags; Offenes steht nur unter „Nicht geprüft“')
  ok(/3,21 bis 3,39 V/.test(h) && /0,4 bis 1,2 mV/.test(h), 'Ergebnisse mit Bereich')
}
console.log('=== Kurven und Rohdaten')
{
  // 10 000 Punkte mit einer einzelnen Spitze: sie muss im Bild bleiben. Achse 0 … 10 V mit 6 % Rand, Zeichenhöhe 206 → Spitze bei y = 10 + 206 · (1 − 10,6/11,2)
  const n = 10000, x = Float64Array.from({ length: n }, (_, i) => i / n), y = new Float64Array(n); y[5003] = 10
  const c: Curve = { title: 'Spitze', xLabel: 'Zeit', xUnit: 's', x, series: [{ label: 'U(A)', unit: 'V', y }] }, svg = curveSvg(c), want = (10 + 206 * (1 - 10.6 / 11.2)).toFixed(1)
  ok(new RegExp(` ${want}(?:L|")`).test(svg) && svg.length < 40000, `kurze Spitze bleibt sichtbar (y = ${want}), Bild klein (${svg.length} Zeichen)`)
  ok(!/NaN|Infinity/.test(curveSvg({ ...c, x: [1, 10, 100], log: true, series: [{ label: 'a', unit: 'dB', y: [0, NaN, -40] }, { label: 'b', unit: '°', y: [0, -45, -90] }] })), 'Lücken und logarithmische Achse ohne kaputte Zahlen')
  const csv = curvesCsv([{ title: '=1+1', xLabel: 'Zeit', xUnit: 's', x: [0, 0.5], series: [{ label: 'U(a;"b")', unit: 'V', y: [1.25, NaN] }] }]), l = csv.split('\r\n')
  ok(l[0] === "'=1+1" && l[1] === 'Zeit in s;"U(a;""b"") in V"' && l[2] === '0;1,25' && l[3] === '0,5;', 'CSV: Dezimalkomma, Lücke leer, Sonderzeichen in Anführungszeichen, keine Formel')
}
console.log('=== Zusatzrechnungen für den Bericht')
{
  // 10 V über 2 × 1 kΩ (±1 %): der Teiler streut höchstens 1 %, dazu die Einspeisung mit angenommenen 5 %: zusammen unter 6 % von 5 V
  const nl = { nodes: ['GND', 'VIN', 'OUT'], elems: [{ t: 'V' as const, ref: 'Quelle VIN', a: 1, b: 0, rs: 0, wave: { kind: 'dc' as const, v: 10 } }, { t: 'R' as const, ref: 'R1', a: 1, b: 2, r: 1000 }, { t: 'R' as const, ref: 'R2', a: 2, b: 0, r: 1000 }] }
  const e = reportStudies(nl, { R1: '1k 1%', R2: '1k 1%' }, ['OUT', 'FEHLT']), s = e.spreads.find(x => x.label === 'OUT')
  ok(!!s && Math.abs(s.nominal - 5) < 1e-3 && s.lo > 4.7 && s.lo < 4.99 && s.hi > 5.01 && s.hi < 5.3 && e.curves[0]?.title === 'Einschalten', `Streuung ${s?.lo.toFixed(3)} bis ${s?.hi.toFixed(3)} V, Einschalten gerechnet`)
  ok(e.notes.some(n => /FEHLT/.test(n)), 'was nicht ging, steht als Hinweis im Bericht')
}
console.log(failed ? `\n${failed} Tests fehlgeschlagen` : '\nAlle Tests bestanden'); process.exit(failed ? 1 : 0)
