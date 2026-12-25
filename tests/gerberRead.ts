// Leser für Gerber und Excellon: Formate, Blenden, Makros, Bögen – mit selbst geschriebenen Dateien
//   npx tsx tests/gerberRead.ts
import { macroValue, readDrill, readExcellon, readGerber, renderGerber } from '../src/core/export/gerberRead'
import { Raster } from '../src/core/raster'
import { readFileSync } from 'node:fs'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= tol
const HEAD = '%FSLAX36Y36*%\n%MOMM*%\n'
/** Bild einer Datei; der Punkt (0, 0) der Datei liegt in der Mitte eines Rasters von 40 × 40 mm. at: Koordinaten wie in der Datei (y nach oben) */
const draw = (body: string, head = HEAD) => {
  const r = new Raster(1600, 1600, -20, -20, 40), st = renderGerber(head + body + '\nM02*\n', r)
  let n = 0; for (const v of r.data) n += v
  return { mm2: n / 1600, on: (x: number, y: number) => !!r.data[Math.floor((-y + 20) * 40) * 1600 + Math.floor((x + 20) * 40)], st }
}
const flash = (def: string, macro = '', more = '') => draw(`${macro}%ADD10${def}*%\n${more}D10*\nX0Y0D03*`)
const pi = Math.PI

console.log('Rechnen in Makros')
{
  const v = new Map([[1, 2], [2, 0.5]]), e = (s: string) => macroValue(s, v)
  ok(e('1+2x3') === 7 && e('(1+2)x3') === 9 && e('8/2/2') === 2 && e('10-2-3') === 5 && e('-3x-2') === 6 && e('2X.5') === 1, 'Punkt vor Strich, Klammern, Reihenfolge, Vorzeichen')
  ok(e('$1x$2+$3') === 1 && e('-($1-$2)') === -1.5 && e(' 1 + 1 ') === 2, 'Variablen; nicht gesetzte sind 0')
  ok(['', '1+', '(1', 'x', '1 2', '$', 'process.exit(1)', 'constructor', '1;2', '1**2'].every(s => Number.isNaN(e(s))), 'alles andere ist kein Ausdruck')
  // im ausgelieferten Leser darf nichts mehr als Programm ausgeführt werden
  ok(!/new Function|\beval\(/.test(readFileSync(new URL('../src/core/export/gerberRead.ts', import.meta.url), 'utf8')), 'kein ausgeführter Text im Leser')
}

console.log('Blenden')
ok(near(flash('C,2').mm2, pi) && near(flash('C,2X1').mm2, pi * 0.75) && !flash('C,2X1').on(0, 0), 'Kreis, auch mit Loch')
ok(near(flash('R,3X1').mm2, 3) && near(flash('R,2').mm2, 4) && near(flash('R,3X2X1').mm2, 6 - pi / 4), 'Rechteck, Quadrat, mit Loch')
ok(near(flash('O,3X1').mm2, 2 + pi / 4) && near(flash('O,1X3').mm2, 2 + pi / 4) && flash('O,1X3').on(0, 1.4) && !flash('O,1X3').on(0.45, 1.4), 'Langloch-Form in beiden Richtungen')
ok(near(flash('P,2X6').mm2, 1.5 * Math.sqrt(3)) && flash('P,2X4X45').on(0.69, 0.69) && !flash('P,2X4').on(0.69, 0.69), 'Vieleck, auch gedreht')
{
  // Loch einer Blende löscht nichts, was darunter liegt
  const d = draw('%ADD10C,6*%\n%ADD11C,2X1*%\nD10*\nX0Y0D03*\nD11*\nX0Y0D03*')
  ok(near(d.mm2, pi * 9) && d.on(0, 0), 'Loch in der Blende ist durchsichtig')
}
{
  const M = (body: string, p = '') => flash('MAK' + p, `%AMMAK*${body}%\n`)
  ok(near(M('1,1,2,1,0*').mm2, pi) && M('1,1,2,1,0*').on(1.5, 0) && M('1,1,1,2,0,90*').on(0, 2), 'Makro: Kreis, um den Nullpunkt gedreht')
  ok(near(M('20,1,1,-2,0,2,0,0*').mm2, 4) && near(M('2,1,1,-2,0,2,0,0*').mm2, 4) && M('20,1,1,-2,0,2,0,90*').on(0, 1.8), 'Makro: Strich')
  ok(near(M('21,1,4,1,0,0,0*').mm2, 4) && M('21,1,4,1,0,0,45*').on(1.2, 1.2) && M('22,1,2,1,1,1,0*').on(2.9, 1.9) && !M('22,1,2,1,1,1,0*').on(0.9, 1.5), 'Makro: Rechteck um die Mitte und ab der Ecke')
  ok(near(M('4,1,3,0,0,4,0,0,3,0,0,0*').mm2, 6) && M('4,1,3,0,0,4,0,0,3,0,0,90*').on(-1, 1), 'Makro: Umriss aus Punkten')
  ok(near(M('5,1,6,0,0,2,0*').mm2, 1.5 * Math.sqrt(3)), 'Makro: regelmäßiges Vieleck')
  const th = M('7,0,0,4,2,1,0*')
  ok(!th.on(1.5, 0) && !th.on(0, 1.5) && th.on(1.06, 1.06) && !th.on(0, 0) && near(th.mm2, 5.34, 0.05), `Makro: Wärmefalle (${th.mm2.toFixed(2)} mm²)`)
  const mo = M('6,0,0,6,0.5,0.5,2,0.2,8,0*')
  ok(mo.on(2.7, 0.5) && !mo.on(2.2, 0.5) && mo.on(3.9, 0) && mo.on(0, 3.9), 'Makro: Zielmarke')
  ok(near(M('0 Kommentar, 1*$3=$1x2*1,1,$3+$2/2,$2-1,0*', ',1X2').mm2, pi * 2.25), 'Makro: Kommentar, eigene Variable, Rechnung')
  // ausgespartes Teil wirkt nur im Makro selbst
  const d = draw('%AMRING*1,1,4,0,0*1,0,2,0,0*%\n%ADD10RING*%\n%ADD11C,1*%\nD11*\nX0Y0D03*\nD10*\nX0Y0D03*')
  ok(d.on(0, 0) && !d.on(0.8, 0) && d.on(1.5, 0) && near(d.mm2, pi * 3 + pi / 4), 'Makro mit Aussparung löscht nicht, was darunter liegt')
  const bad = M('99,1,2*')
  ok(bad.mm2 === 0 && bad.st.unknown.some(u => /MAK/.test(u)), 'unbekannte Grundform: nichts gezeichnet, aber gemeldet')
}

console.log('Striche, Bögen, Flächen')
{
  ok(near(draw('%ADD10C,1*%\nD10*\nX0Y0D02*\nX5000000Y0D01*\nX5000000Y5000000D01*').mm2, 10 + pi / 4 - 0, 0.25), 'Linienzug mit runder Blende')
  ok(near(draw('%ADD10R,1X2*%\nD10*\nX0Y0D02*\nX5000000Y0D01*').mm2, 12) && near(draw('%ADD10R,1X1*%\nD10*\nX0Y0D02*\nX4000000Y4000000D01*').mm2, 1 + 8, 0.12), 'eckige Blende überstreicht ihre volle Form, auch schräg')
  ok(near(draw('%ADD10C,1*%\nD10*\nX0Y0D02*\nX3000000D01*\nX6000000*\nX6000000Y3000000*').mm2, 9 + pi / 4, 0.25), 'ohne D-Code gilt der letzte weiter, fehlende Koordinaten bleiben')
  const arc = (g: string, body: string) => draw(`%ADD10C,0.4*%\nD10*\n${g}\n${body}`)
  const q = pi / 2 * 5 * 0.4 + pi * 0.04
  ok(near(arc('G75*', 'X5000000Y0D02*\nG03X0Y5000000I-5000000J0D01*').mm2, q, 0.05) && arc('G75*', 'X5000000Y0D02*\nG03X0Y5000000I-5000000J0D01*').on(5 * Math.SQRT1_2, 5 * Math.SQRT1_2), 'Viertelbogen gegen den Uhrzeigersinn')
  ok(near(arc('G75*', 'X5000000Y0D02*\nG02X0Y5000000I-5000000J0D01*').mm2, 3 * q - 2 * pi * 0.04, 0.1) && near(arc('G75*', 'X5000000Y0D02*\nG02X5000000Y0I-5000000J0D01*').mm2, 2 * pi * 5 * 0.4, 0.1), 'im Uhrzeigersinn der lange Weg; gleicher Anfang und Ende: voller Kreis')
  // G74: Beträge ohne Vorzeichen, höchstens 90°, in allen vier Vierteln und beiden Richtungen
  let good = 0
  for (const [a, b] of [[0, 90], [90, 180], [180, 270], [270, 360]]) for (const cw of [false, true]) {
    const [s, e] = cw ? [b, a] : [a, b], pt = (t: number) => `X${Math.round(5e6 * Math.cos(t * pi / 180))}Y${Math.round(5e6 * Math.sin(t * pi / 180))}`, i = Math.abs(Math.round(5e6 * Math.cos(s * pi / 180))), j = Math.abs(Math.round(5e6 * Math.sin(s * pi / 180)))
    const d = arc('G74*', `${pt(s)}D02*\nG0${cw ? 2 : 3}${pt(e)}I${i}J${j}D01*`), m = (a + b) / 2 * pi / 180
    if (near(d.mm2, q, 0.05) && d.on(5 * Math.cos(m), 5 * Math.sin(m))) good++
  }
  ok(good === 8, `Bögen nach G74 (alte Dateien): ${good} von 8 richtig`)
  ok(near(arc('G74*', 'X4000000Y3000000D02*\nG03X3000000Y4000000I4000000J3000000D01*').mm2, (Math.atan2(4, 3) - Math.atan2(3, 4)) * 5 * 0.4 + pi * 0.04, 0.05), 'kurzer Bogen nach G74 mitten im Viertel')
  const reg = draw('G36*\nX0Y0D02*\nX4000000D01*\nY4000000D01*\nX0D01*\nY0D01*\nX6000000Y0D02*\nX8000000D01*\nY2000000D01*\nX6000000Y0D01*\nG37*')
  ok(near(reg.mm2, 18, 0.05) && reg.st.regions === 2, 'Fläche mit zwei Konturen')
  ok(near(draw('X0Y0D02*\nG36*\nX4000000D01*\nY4000000D01*\nX0Y0D01*\nG37*').mm2, 8, 0.06), 'Kontur ohne eigenen Anfangspunkt beginnt am letzten Punkt')
  ok(near(draw('G75*\nG36*\nX5000000Y0D02*\nG03X5000000Y0I-5000000J0D01*\nG01*\nG37*').mm2, 25 * pi, 0.1), 'Kreisfläche aus einem Bogen')
  const lpc = draw('%ADD10R,6X6*%\n%ADD11C,2*%\nD10*\nX0Y0D03*\n%LPC*%\nD11*\nX0Y0D03*\n%LPD*%\nD11*\nX0Y1000000D03*')
  ok(near(lpc.mm2, 36 - pi + 1.228 * 1, 0.05) && lpc.on(0, 0.8) && !lpc.on(0, -0.5), 'helle Polarität löscht, was vorher da war, nicht was danach kommt')
}

console.log('Zahlenformate')
{
  const H = (fs: string, mo = 'MM') => `%FS${fs}*%\n%MO${mo}*%\n`, b = (x: string) => `%ADD10C,1*%\nD10*\nX${x}Y0D03*`
  ok(draw(b('5000'), H('LAX23Y23')).on(5, 0) && draw(b('-5000'), H('LAX23Y23')).on(-5, 0), 'führende Nullen weggelassen')
  ok(draw(b('05'), H('TAX23Y23')).on(5, 0) && draw(b('1'), H('TAX23Y23')).on(10, 0) && draw(b('-005'), H('TAX23Y23')).on(-0.5, 0) && draw(b('12345'), H('TAX23Y23')).on(12.345, 0), 'nachfolgende Nullen weggelassen')
  ok(draw('%ADD10C,0.04*%\nD10*\nX2000Y0D03*', H('LAX24Y24', 'IN')).on(5.08, 0) && near(draw('%ADD10C,0.1*%\nD10*\nX0Y0D03*', H('LAX24Y24', 'IN')).mm2, pi * 1.27 * 1.27), 'Zoll: Koordinaten und Blenden')
  ok(near(draw('%AMQ*21,1,0.1,0.1,0,0,0*%\n%ADD10Q*%\nD10*\nX0Y0D03*', H('LAX24Y24', 'IN')).mm2, 6.45, 0.12), 'Zoll: Makro')
  const inc = draw('%ADD10C,1*%\nD10*\nX5000Y0D03*\nX5000Y0D03*\nX0Y3000D03*', H('LIX23Y23'))
  ok(inc.on(5, 0) && inc.on(10, 0) && inc.on(10, 3), 'Schritte statt fester Koordinaten')
  ok(draw(b('1.5'), H('LAX23Y23')).on(1.5, 0), 'Dezimalpunkt')
}

console.log('Wiederholung, Blöcke, gedrehte Blenden')
{
  const sr = draw('%ADD10C,1*%\n%SRX3Y2I4J5*%\nD10*\nX0Y0D03*\n%SR*%\nX-5000000Y0D03*')
  ok(near(sr.mm2, 7 * pi / 4, 0.05) && sr.on(8, 5) && sr.on(4, 0) && sr.on(-5, 0) && !sr.on(-5, 5), 'Muster 3 × 2, danach wieder einzeln')
  const box = (s: string) => { const g = readGerber(HEAD + '%ADD10C,1*%\n' + s + '\nM02*'); return [g.minX, g.minY, g.maxX, g.maxY].map(v => +v.toFixed(6)).join() + (g.unknown.length ? ' ' + g.unknown.join() : '') }
  ok(box('D10*\nX-5000000Y0D03*\n%SRX3Y2I4J5*%\nX1000000Y0D03*\n%SR*%\nX2000000Y1000000D03*') === '-5,-5,9,0', 'Ausdehnung zählt die Wiederholungen mit, Einzelnes davor und danach nur einmal')
  ok(box('%SRX3Y1I-4J0*%\nD10*\nX0Y0D03*') === '-8,0,0,0' && box('%SRX2Y3I4J5*%\n%SR*%\nD10*\nX1000000Y0D03*') === '1,0,1,0' && / %SRX2$/.test(box('%SRX2*%\nD10*\nX0Y0D03*')), 'Schritt nach links, leeres Muster, unvollständige Angabe gemeldet')
  const ab = draw('%ADD10C,1*%\n%ABD12*%\nD10*\nX0Y0D03*\nX2000000Y0D03*\n%AB*%\nD12*\nX5000000Y5000000D03*\nX-5000000Y0D03*')
  ok(near(ab.mm2, pi, 0.05) && ab.on(7, 5) && ab.on(-3, 0) && !ab.on(0, 0), 'Blendenblock wird zweimal gesetzt, nicht dort gezeichnet, wo er steht')
  const t = (cmd: string) => draw(`%AML*21,1,4,1,1,0,0*%\n%ADD10L*%\n%${cmd}*%\nD10*\nX0Y0D03*`)
  ok(t('LMX').on(-2.8, 0) && !t('LMX').on(2.8, 0) && t('LR90').on(0, 2.8) && t('LS2').on(5.8, 0) && near(t('LS0.5').mm2, 1), 'Blende gespiegelt, gedreht, vergrößert')
  const off = readGerber(HEAD + '%ADD10C,1*%\n%ABD12*%\nD10*\nX1000000Y0D03*\n%AB*%\nD12*\nX5000000Y5000000D03*\nM02*', { x: 100, y: 50 })
  ok(near(off.objects[0].line![0].x, 106, 1e-9) && near(off.objects[0].line![0].y, 45, 1e-9), 'Versatz wirkt auch bei Blöcken nur einmal')
}

console.log('Was der Leser nicht versteht, sagt er')
{
  const g = readGerber('%TF.FileFunction,Copper,L1,Top*%\n%TF.FilePolarity,Positive*%\n' + HEAD + '%TA.AperFunction,Conductor*%\n%ADD10C,1*%\n%TD*%\nG04 50% fertig*\nD10*\nX0Y0D03*\nM02*\n')
  ok(!g.unknown.length && g.end && g.attrs['.FileFunction'] === 'Copper,L1,Top' && g.objects.length === 1, 'Attribute und Kommentare stören nicht')
  const u = (s: string) => readGerber(HEAD + s).unknown
  ok(u('%IPNEG*%M02*').length === 1 && u('D44*X0Y0D03*M02*').some(x => /D44/.test(x)) && u('%ADD10C,1*%D10*X0Y0Z5D03*M02*').length === 1 && u('G99*M02*').length === 1, 'negatives Bild, fehlende Blende, unbekannte Blöcke und G-Befehle')
  ok(!readGerber(HEAD + '%ADD10C,1*%\nD10*\nX0Y0D03*\n').end && readGerber(HEAD + 'M02*').end, 'abgeschnittene Datei ist am fehlenden Ende zu erkennen')
}

console.log('Bohrdateien')
{
  const h = (s: string) => readExcellon(s).map(q => `${+q.x.toFixed(4)},${+(-q.y).toFixed(4)}:${+q.d.toFixed(4)}${q.slot ? `>${+q.slot.x.toFixed(4)},${+(-q.slot.y).toFixed(4)}` : ''}`).join(' ')
  ok(h('M48\nMETRIC\nT1C0.300\nT2C1.000\n%\nG90\nG05\nT1\nX1.5Y-2.25\nX3.0\nT2\nX4.0Y5.0\nT0\nM30\n') === '1.5,-2.25:0.3 3,-2.25:0.3 4,5:1', 'Dezimalzahlen, fehlende Koordinate bleibt')
  ok(h('M48\nMETRIC,LZ,000.000\nT01C0.3\n%\nT01\nX0015Y002\nM30') === '1.5,2:0.3' && h('M48\nMETRIC,TZ,000.000\nT01C0.3\n%\nT01\nX1500Y2000\nM30') === '1.5,2:0.3', 'führende bzw. nachfolgende Nullen')
  ok(h('M48\nINCH,TZ\nT01C0.0118\n%\nT01\nX010000Y005000\nM30') === '25.4,12.7:0.2997' && h('M48\nINCH,LZ,00.0000\nT01C0.0100\n%\nT01\nX01Y005\nM30') === '25.4,12.7:0.254', 'Zoll')
  ok(h('M48\nMETRIC\nT1C0.6\n%\nT1\nX1.0Y1.0G85X3.0Y1.0\nM30') === '1,1:0.6>3,1' && h('M48\nMETRIC\nT1C0.6\n%\nT1\nG00X1.0Y1.0\nM15\nG01X3.0Y1.0\nG01X3.0Y4.0\nM16\nG05\nX9.0Y9.0\nM30') === '1,1:0.6>3,1 3,1:0.6>3,4 9,9:0.6', 'Langloch mit G85 und als Fräsweg, auch über Eck')
  ok(h('M48\nMETRIC\nT1C0.3\n%\nT1\nX1.0Y1.0\nR3X2.0\nM30') === '1,1:0.3 3,1:0.3 5,1:0.3 7,1:0.3' && h('M48\nMETRIC\nT1C0.3\n%\nG91\nT1\nX1.0Y1.0\nX1.0\nM30') === '1,1:0.3 2,1:0.3', 'Wiederholung und Schritte')
  const d = readDrill('M48\n; #@! TF.FileFunction,Plated,1,2,PTH\nMETRIC\nT1C0.3\n%\nT1\nX1.0Y1.0\nT7\nX2.0Y2.0\nG03X1.0Y1.0A5.0\n')
  ok(d.attrs['.FileFunction'] === 'Plated,1,2,PTH' && !d.end && d.unknown.length === 2 && d.holes.length === 1, 'Attribute, fehlendes Ende, unbekanntes Werkzeug und Fräsbogen werden genannt: ' + d.unknown.join(' | '))
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nLeser: alles in Ordnung')
process.exit(failed ? 1 : 0)
