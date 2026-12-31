// Wärme ohne Entwarnung bei Lücken: Bausteine ohne bekannte Verlustleistung stehen mit Namen da, und Linearregler werden auch ohne Pinnamen am Typ erkannt.
//   npx tsx tests/waermeLuecken.ts
// Sollwerte von Hand: (5 − 3,3) V · 0,25 A = 0,425 W
import { schaltung, type P } from './fixtures/schaltung'
import { stressTest } from '../src/core/quality/stress'
import { autoPowers } from '../src/core/thermal/autoPower'
import { classify } from '../src/core/packages'
import { regulatorOut } from '../src/core/review/voltages'
import { heatState } from '../src/renderer/src/thermalText'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const S5 = 'easyeda:SOT-23-5_L3.0-W1.7-P0.95-LS2.8-BR', S3 = 'easyeda:SOT-23-3_L2.9-W1.6-P1.90-LS2.8-BR'
const board = (parts: P[], amps: Record<string, number> = {}): Board => { const b = schaltung(parts, amps); b.outline = [[{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }]]; return b }
const base: P[] = [['J1', 'Klemme', 'TerminalBlock', '1:+5V 2:GND'], ['C1', '1uF', 'C_0402', '1:+5V 2:GND'], ['C2', '1uF', 'C_0402', '1:+3V3 2:GND']]
const ldo = (v: string, lib = S5, pads = '1:+5V 2:GND 3:+5V 4: 5:+3V3'): P => ['U1', v, lib, pads]
const power = (b: Board, ref = 'U1') => autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])) }).find(a => a.ref === ref)

console.log('Linearregler ohne Pinnamen')
for (const v of ['TPS7A2033PDBVR', 'RT9080-33GJ5', 'AP2112K-3.3TRG1', 'ME6211C33M5G-N', 'LP5907MFX-3.3', 'TLV75533PDBVR']) { const p = power(board([...base, ldo(v)], { '+3V3': 0.25 })); ok(p?.how === 'berechnet' && Math.abs(p.w! - 0.425) < 0.002, `${v}: ${p?.how} ${p?.w?.toFixed(3)} W`) }
{ const p = power(board([...base, ldo('XC6206P332MR', S3, '1:GND 2:+3V3 3:+5V')], { '+3V3': 0.1 })); ok(p?.how === 'berechnet' && Math.abs(p.w! - 0.17) < 0.002, 'XC6206 im SOT-23: 0,17 W bei 100 mA') }
{ const p = power(board([...base, ldo('TPS7A2033PDBVR')])); ok(p?.how === 'offen' && /je 100 mA 170 mW/.test(p.note), `ohne Stromangabe offen, aber mit Überschlag: ${p?.note.slice(-50)}`) }
{ const p = power(board([...base, ldo('XY-LDO33', S5, '1/VIN:+5V 2/GND:GND 3/EN:+5V 4/NC: 5/VOUT:+3V3')], { '+3V3': 0.25 })); ok(p?.how === 'berechnet', 'unbekannter Typ mit Pins VIN, VOUT, GND und bekannten Spannungen') }
ok(regulatorOut('TPS7A2033PDBVR') === 3.3 && regulatorOut('TPS7A2018PDBVR') === 1.8 && regulatorOut('RT9080-33GJ5') === 3.3, 'Ausgangsspannung aus dem Typ')
console.log('Keine Regler erfunden')
for (const [v, p] of [['MP2315GJ', ''], ['XYZ123', ''], ['SN74LVC1G125DBVR', ''], ['DC-DC Modul 3V3', '1/VIN:+5V 2/GND:GND 3/VOUT:+3V3'], ['TSR 1-2433', '1/VIN:+5V 2/GND:GND 3/VOUT:+3V3'], ['TPS82130SILR', '1/VIN:+5V 2/GND:GND 3/VOUT:+3V3'], ['LTC1754ES6-3.3', '1/VIN:+5V 2/GND:GND 3/VOUT:+3V3'], ['TPS22918DBVR', '1/VIN:+5V 2/GND:GND 3/ON:+5V 4/CT: 5/VOUT:+3V3']] as const) { const r = power(board([...base, ldo(v, S5, p || undefined)], { '+3V3': 0.25 })); ok(r?.how !== 'berechnet', `${v} bleibt ${r?.how}`) }

console.log('Belastungsprobe')
{
  const chip = (r: string): P => [r, 'QX77', 'QFN-24', '1:+3V3 2:GND 3:SIG_A 4:SIG_B'], heat = (b: Board) => stressTest(b, { ambient: 25 }).probes.filter(p => /Temperatur/.test(p.title))
  const lit: P[] = [['D1', 'LED rot', 'LED_0603', '1/K:GND 2/A:LA'], ['R1', '1k', 'R_0603', '1:LA 2:+3V3']]
  const a = heat(board([...base, ...lit, ldo('TPS7A2033PDBVR'), chip('U3'), chip('U4')], { '+3V3': 0.02 }))
  const all = a.find(p => /insgesamt/.test(p.title))
  ok(!a.some(p => p.state === 'hält') && all?.state === 'nicht geprüft' && /^Temperatur der Platine insgesamt: 2 Bauteile/.test(all.title) && all.missing === 'Verlustleistung von U3, U4', `mit zwei unbekannten Bausteinen keine Entwarnung, beide genannt: ${all?.title}, ${all?.missing}`)
  ok(/am heißesten/.test(all?.how ?? ''), 'was gerechnet ist, steht dabei')
  const b = heat(board([...base, ...lit, ldo('TPS7A2033PDBVR')], { '+3V3': 0.02 }))
  ok(b.length === 1 && b[0].state === 'hält', 'ist alles bekannt, bleibt es bei „hält"')
  const c = heat(board([...base, ldo('TPS7A2033PDBVR')], { '+3V3': 0.25 }))[0]
  ok(c.state !== 'hält' && /TPS7A2033.*425 mW/.test(c.how) && /Wärmewiderstand des Gehäuses geschätzt/.test(c.how), `Regler mit 0,425 W im SOT-23-5 fällt auf, Schätzung genannt: ${c.state}, ${Math.round(c.value!)} °C`)
}
{ const d = (v: string, a: string, k: string): Board => board([...base, ['D1', 'LED rot', 'LED_0603', '1/K:GND 2/A:LA'], ['R1', '1k', 'R_0603', '1:LA 2:+3V3'], ldo('TPS7A2033PDBVR'), ['D4', v, 'D_SMA', `1/K:${k} 2/A:${a}`], ['J3', 'Klemme', 'TerminalBlock', `1:${k} 2:${a}`]], { '+3V3': 0.02 }), t = (b: Board) => stressTest(b, { ambient: 25 }).probes.filter(p => /Temperatur/.test(p.title))
  ok(t(d('SS34', '+12V', '+11V5')).some(p => p.state === 'nicht geprüft' && p.refs.includes('D4')), 'Leistungsdiode zwischen zwei Schienen ohne bekannten Strom: keine Entwarnung')
  const inside = board([...base, ['D1', 'LED rot', 'LED_0603', '1/K:GND 2/A:LA'], ['R1', '1k', 'R_0603', '1:LA 2:+3V3'], ldo('TPS7A2033PDBVR'), ['R8', '10k', 'R_0603', '1:+3V3 2:SIG_A'], ['D4', '1N4148W', 'D_SOD-123', '1/K:SIG_B 2/A:SIG_A'], ['R9', '10k', 'R_0603', '1:SIG_B 2:GND']], { '+3V3': 0.02 })
  ok(!t(inside).some(p => p.refs.includes('D4')), 'Signaldiode hinter 10 kΩ zählt nicht')
  // Zwischen zwei Klemmen bestimmt der Anschluss den Strom: offen, nie „hält"
  ok(t(d('1N4148W', 'SIG_A', 'SIG_B')).filter(p => p.refs.includes('D4')).every(p => p.state === 'nicht geprüft'), 'Signaldiode direkt zwischen zwei Klemmen: höchstens offen') }
console.log('Schritt „Strom & Wärme"')
ok(heatState(0, 0, []).k === 'ok' && heatState(0, 0, ['U3', 'R1']).k === 'open' && /^2 Bauteile nicht geprüft.*U3, R1/.test(heatState(0, 0, ['R1', 'U3']).t), 'fehlt eine Leistung: nicht geprüft, mit Namen')
ok(heatState(0, 1, ['U3']).k === 'warn' && /grenzwertig; 1 Bauteil nicht geprüft/.test(heatState(0, 1, ['U3']).t), 'auch neben einer Warnung genannt')
console.log(failed ? `\n${failed} Fehler` : '\nWärme mit Lücken: alles in Ordnung')
process.exit(failed ? 1 : 0)
