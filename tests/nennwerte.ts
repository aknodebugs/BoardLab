// Nennwerte des bestellten Teils: aus der Teilenummer des Herstellers und aus dem Katalogtext (Text hier frei erfunden, im Aufbau wie bei JLCPCB).
//   npx tsx tests/nennwerte.ts
import { capOf, coilOf, fuseOf } from '../src/core/export/partNumber'
import type { Board } from '../src/core/model'
import { catalogLimits, forgetCatalog, learnCatalog, readCatalog } from '../src/core/parts/catalog'
import { deratingChecks, orderedVolts, ratedVolts } from '../src/core/review/derating'
import { contactRating, fuseRating } from '../src/core/review/power'
import { limitCtx } from '../src/core/review/derating'
import { designReview } from '../src/core/review/review'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const with_ = (parts: P[], mpn: Record<string, string> = {}, lcsc: Record<string, string> = {}, amps: Record<string, number> = {}): Board => { const b = schaltung(parts, amps); for (const f of b.footprints) f.props = { ...(mpn[f.ref] ? { MPN: mpn[f.ref] } : {}), ...(lcsc[f.ref] ? { LCSC: lcsc[f.ref] } : {}) }; return b }
const of = (b: Board, rule: string, ref: string) => deratingChecks(b).find(x => x.rule === rule && x.ref === ref)
const at = (b: Board, ref: string) => b.footprints.find(f => f.ref === ref)!

console.log('Nennspannung aus der Teilenummer')
for (const [mpn, v] of Object.entries({ CL21A106KAYNNNE: 25, CC0603KRX7R9BB104: 50, CC1206KRX7RABB102: 200, GRM31CC72A475KE11L: 100, C3225X7R2A105KT0L0U: 100, TCC0402X7R224K250AT: 25, C1206N222K251T: 250, RVE470UF35V167RV084: 35, XT470UF16V90RV0085: 16, NXA63V1000M16X25: 63, '35YXJ2200M16X25': 35, EEHZS1H221P: 50, RVT1V101M0607: 35, C0805C151J2GACTU: 200 }))
  ok(capOf(mpn).volts === v, `${mpn}: ${v} V (${capOf(mpn).volts})`)
ok(capOf('ABC123').volts === undefined && capOf('LM317').volts === undefined, 'fremde Nummern: kein Wert')
ok(fuseOf('0452005.MRL')?.amps === 5 && fuseOf('0452.500MRL')?.amps === 0.5 && fuseOf('021506.3MXP')?.amps === 6.3 && fuseOf('0215002.MXEP')?.volts === 250 && !fuseOf('0467'), 'Sicherungen: 5 A, 0,5 A, 6,3 A, 250 V')

console.log('Nennwerte aus dem Katalogtext')
{
  const r = (category: string, descr: string) => readCatalog({ code: 'C1', category, descr })
  ok(r('Aluminum Electrolytic Capacitors - SMD', '-40℃~+105℃ 100uF 16V 5000hrs@105℃ 120mA@120Hz').volts === 16, 'Elko: 16 V, Temperatur und Rippelstrom stören nicht')
  ok(r('Multilayer Ceramic Capacitors', '1uF 25V 50V').volts === undefined, 'zwei verschiedene Spannungen: kein Wert')
  const m = r('MOSFETs', '-55℃~+150℃ 1 N-channel 1.4V 40mΩ@10V 9nC@10V 45V 6A ±20V SOT-23').part!; ok(m.vdsMax === 45 && m.idMax === 6 && m.channel === 'N', 'MOSFET: 45 V, 6 A, N-Kanal; Schwelle und Gate-Grenze bleiben draußen')
  const d = r('Schottky Diodes', '2A 60V 50A 500uA@60V 650mV@2A').part!; ok(d.vrrm === 60 && d.ifMax === 2, 'Schottky: 60 V, 2 A statt des Stoßstroms')
  const l = r('Voltage Regulators - Linear, Low Drop Out (LDO) Regulators', '1.25V~12V 800mA 18V Adjustable').part!; ok(l.vinMax === 18 && l.ioutMax === 0.8, 'Linearregler: Eingang bis 18 V, Bereich ist der Ausgang')
  const ldo = (t: string) => { const p = r('Voltage Regulators - Linear, Low Drop Out (LDO) Regulators', t).part; return `${p?.vinMin ?? ''}|${p?.vinMax ?? ''}|${p?.ioutMax ?? ''}` }
  ok(ldo('2.5V~16V 3.3V 500mA SOT-23-3') === '2.5|16|0.5', `Festspannungsregler: Der Bereich ist der Eingang, 3,3 V der Ausgang (${ldo('2.5V~16V 3.3V 500mA SOT-23-3')})`)
  ok(ldo('500mA Fixed 3.3V 250mV@(500mA) 6V SOT-23-5') === '|6|0.5', `zwei Einzelwerte: der größere ist der Eingang (${ldo('500mA Fixed 3.3V 250mV@(500mA) 6V SOT-23-5')})`); ok(ldo('3.3V 1A 1.3V @ 1A SOT-223') === '||1', `nur die Ausgangsspannung genannt: kein Grenzwert (${ldo('3.3V 1A 1.3V @ 1A SOT-223')})`)
  ok(ldo('1.2V~5V 2.2V~16V 300mA Adjustable') === '2.2|16|0.3' && ldo('1.2V~5V 300mA Adjustable') === '||0.3', 'Ausgangs- und Eingangsbereich: der Eingang; nur ein einstellbarer Ausgang: kein Grenzwert'); ok(ldo('3.23V~3.37V 1A 15V') === '|15|1', `Toleranz des Ausgangs ist kein Eingangsbereich (${ldo('3.23V~3.37V 1A 15V')})`)
  const s = r('DC-DC Converters', '4V~30V 800mV~24V 3A Buck').part!; ok(s.vinMin === 4 && s.vinMax === 30, 'Schaltregler: erster Bereich ist der Eingang')
  ok(r('Resettable Fuses', '16V 500mA 1A 40A 150ms').amps === 0.5, 'PTC: Haltestrom')
  ok(r('Comparators', '2V~36V 5nA 36V').part === undefined, 'übrige Bausteine: nichts gelesen')
}

console.log('Prüfung mit Teilenummer und Katalog')
{
  const E = 'Capacitor_SMD:CP_Elec_10x10', J: P = ['J1', 'Klemme', 'TB', '1:+24V 2:GND'], el = (mpn: string) => with_([J, ['C1', '470uF', E, '1:+24V 2:GND']], { C1: mpn })
  const x = of(el('XT470UF16V90RV0085'), 'derate-elko', 'C1'); ok(x?.state === 'error' && x.limit === 16 && x.inputs.some(i => /Teilenummer/.test(i.source ?? '')), 'Elko mit 16-V-Nummer an 24 V: Fehler, Herkunft genannt')
  ok(of(el('RVE470UF35V167RV084'), 'derate-elko', 'C1')?.state === 'ok', 'mit 35-V-Nummer: in Ordnung')
  ok(of(el('NEU-470'), 'derate-elko', 'C1')?.state === 'unknown', 'unbekannte Nummer: nicht geprüft')
  const S = 'Package_TO_SOT_SMD:SOT-23', fet = with_([J, ['Q1', 'XYZ123', S, '1/G:G 2/S:GND 3/D:OUT'], ['R1', '10k', 'Resistor_SMD:R_0603', '1:G 2:GND'], ['K1', 'Relais 24V', 'Relay', '1:+24V 2:OUT']], {}, { Q1: 'C900001' })
  forgetCatalog(); ok(of(fet, 'derate-vds', 'Q1')?.state === 'unknown', 'unbekannter MOSFET ohne Katalog: nicht geprüft')
  learnCatalog([{ componentCode: 'C900001', componentTypeEn: 'MOSFETs', describe: 'N-channel 20V 5A 1V 30mΩ@4.5V' }])
  const f = of(fet, 'derate-vds', 'Q1'); ok(f?.state === 'error' && f.limit === 20 && /Katalog/.test(f.source), `mit Katalog: 24 V an 20 V, Fehler (${f?.state}, ${f?.source.slice(0, 60)})`)
  learnCatalog([{ code: 'C900001', category: 'MOSFETs', descr: 'N-channel 60V 5A 1V 30mΩ@4.5V' }]); ok(of(fet, 'derate-vds', 'Q1')?.state === 'ok', 'derselbe mit 60 V: in Ordnung')
  learnCatalog([{ code: 'C900002', category: 'Power Inductors', descr: '10uH 1A 1.4A 90mΩ ±20%' }])
  const coil = (a: number) => of(with_([J, ['L1', '10uH', 'IND', '1:+24V 2:VF'], ['C1', '10uF 50V', E, '1:VF 2:GND']], {}, { L1: 'C900002' }, { '+24V': a, VF: a }), 'derate-current', 'L1')
  ok(coil(3)?.state === 'error' && coil(0.7)?.state === 'ok', 'Drossel 1 A: 3 A Fehler, 0,7 A in Ordnung')
  ok(fuseRating(at(with_([['F1', '0452005.MRL', 'FUSE', '1:A 2:B']]), 'F1')).amps === 5, 'Sicherung aus der Nummer im Wert')
  learnCatalog([{ code: 'C900003', category: 'Screw Terminal Blocks', descr: '2P 5.08mm 18A 300V' }])
  const t = with_([['J1', 'Klemme', 'TB', '1:A 2:B']], {}, { J1: 'C900003' }), r = contactRating(limitCtx(t), at(t, 'J1'), 'klemme'); ok(r.a === 18 && !r.guess, 'Klemme: 18 A aus dem Katalog statt Richtwert')
  learnCatalog([{ code: 'C900004', category: 'Chip Resistor - Surface Mount', descr: '100kΩ 250mW 500V ±1%' }])
  const hv = (c: string) => of(with_([['J1', '400V DC', 'TB', '1:+400V 2:GND'], ['R1', '100k', 'Resistor_SMD:R_1206_3216Metric', '1:+400V 2:GND']], {}, c ? { R1: c } : {}), 'derate-rvolt', 'R1')
  ok(hv('')?.state === 'error' && hv('C900004')?.limit === 500, 'Hochspannungswiderstand: 500 V aus dem Katalog statt 200 V der Baugröße')
}

console.log('Widerspruch zwischen Wert und bestelltem Teil')
{
  const b = (v: string, mpn: string, net = '+24V') => with_([['J1', 'Klemme', 'TB', `1:${net} 2:GND`], ['C1', v, 'Capacitor_SMD:CP_Elec_10x10', `1:${net} 2:GND`]], { C1: mpn }), cl = (x: Board) => designReview(x).find(f => f.rule === 'rating-clash')
  const a = b('470uF 35V', 'XT470UF16V90RV0085'); ok(ratedVolts(at(a, 'C1'))?.v === 16 && orderedVolts(at(a, 'C1'))?.v === 16, 'Wert 35 V, bestellt sind 16 V: Es zählt das bestellte Teil')
  { const x = of(a, 'derate-elko', 'C1'); ok(x?.state === 'error' && x.limit === 16, `bestelltes 16-V-Teil an 24 V: Fehler statt „in Ordnung" (${x?.state}, ${x?.limit} V)`); ok(of(b('470uF 16V', 'RVE470UF35V167RV084'), 'derate-elko', 'C1')?.limit === 16, 'bestelltes Teil besser als der Wert: Es zählt der Wert') }
  ok(cl(a)?.severity === 'info' && designReview(a).filter(f => /derate-elko/.test(f.rule) && f.severity === 'error').length === 1, 'reicht das bestellte Teil an 24 V nicht: ein Fehler, der Widerspruch steht als Hinweis dabei'); ok(cl(b('470uF 35V', 'XT470UF16V90RV0085', '+5V'))?.severity === 'info', 'reicht es an 5 V: Hinweis')
  ok(!cl(b('470uF 35V', 'RVE470UF35V167RV084')) && !cl(b('470uF 25V', 'RVE470UF35V167RV084')), 'gleich oder besser als der Wert: still')
}
ok(coilOf('SLF6025T-100M1R0-PF')?.amps === 1 && coilOf('VLCF4020T-100MR85')?.amps === 0.85 && !coilOf('SWPA8040S100MT') && !coilOf('SLF6025T-100M'), 'Nennstrom der Spule aus der Nummer: 1R0 = 1 A, R85 = 0,85 A, sonst nichts geraten')
forgetCatalog(); ok(catalogLimits({ props: { LCSC: 'C900001' } }) === undefined, 'ohne Katalog: nichts')
console.log(failed ? `\n${failed} FEHLER` : '\nNennwerte: alles in Ordnung'); process.exit(failed ? 1 : 0)
