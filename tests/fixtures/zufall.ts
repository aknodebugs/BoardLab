// Zufällige Laststromwege mit bekannter Wahrheit: Ein breiter Stamm speist über eine Bahn der Breite w ein Teil, dessen Dauerstrom hier feststeht.
// Die Ströme stammen aus den Datenblattangaben der Typen (Nennstrom), die Belastbarkeit aus der Formel der IPC-2221, beides nicht aus BoardLab. Gebraucht von tests/zufall.ts.
import type { Board } from '../../src/core/model'
import type { P } from './schaltung'

/** Gleichverteilte Zahlen aus einem festen Startwert (mulberry32), damit jeder Lauf dieselben Schaltungen prüft */
export const zufall = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

/** Dauerstrom einer Außenbahn bei 10 K Erwärmung nach IPC-2221: I = 0,048 · ΔT^0,44 · A^0,725 mit A in mil², hier 35 µm Kupfer */
const traegt = (mm: number) => 0.048 * 10 ** 0.44 * (mm / 0.0254 * 0.035 / 0.0254) ** 0.725

/** [Bezeichner, Wert, Footprint, Anschlüsse mit @ für das Netz des Stamms, Dauerstrom A] */
type T = [string[], string, string, string, number]
const D = 'D_SMA', K2 = '1/K:@ 2/A:X', A2 = '1/A:@ 2/K:X', TO = 'TO-220-3', SO = 'SOIC-8'
export const TEILE: T[] = [
  // Dioden
  ...([['1N4148', 'D_SOD-123', 0.3], ['BAT54', 'SOT-23', 0.2], ['BAS40-04', 'SOT-23', 0.12], ['BAT60A', 'D_SOD-323', 3], ['BAS3010A', 'D_SOD-323', 1], ['BAT165', 'D_SOD-323', 0.75], ['SS34', D, 3], ['SK1045', 'TO-277', 10], ['MBR2045CT', TO, 20], ['STTH15R06', 'TO-220-2', 15],
    ['RB160M-40', 'D_SOD-123', 1], ['RB050LAM-40', D, 3], ['RB411D', 'SOT-23', 0.5], ['RB491D', 'SOT-23', 1], ['SB560', 'D_DO-201AD', 5], ['1N5408', 'D_DO-201AD', 3], ['1N5822', 'D_DO-201AD', 3], ['P600M', 'D_P600', 6], ['HER308', 'D_DO-201AD', 3], ['UF4007', 'D_DO-41', 1], ['MUR460', 'D_DO-201AD', 4],
    ['BYV29-500', 'TO-220-2', 9], ['FR107', 'D_DO-41', 1], ['PMEG6030EP', 'SOD-128', 3], ['STPS10L60', 'TO-220-2', 10], ['V10P45', 'TO-277A', 10], ['SBR8U60P5', 'PowerDI5', 8], ['B340A', D, 3], ['SL22', D, 2], ['10A10', 'D_R-6', 10], ['MURF1560', 'TO-220-2', 15], ['Schottky 5A', 'D_SMC', 5], ['VS-15ETH06', 'TO-220-2', 15],
    ['1N5349B', 'D_DO-201', 0.4], ['Verpolschutz', 'D_SMC', 5]] as [string, string, number][]).map(([v, l, a]): T => [['D', 'CR', 'D1A'], v, l, K2, a]),
  // Leuchtdioden
  [['D', 'LED', 'LD'], 'rot', 'LED_SMD:LED_0603_1608Metric', A2, 0.02], [['D', 'LED'], 'LUXEON 3W', 'LED_SMD:LED_3535', A2, 1], [['D', 'LED'], 'COB 36V 3A', 'LED_COB', A2, 3], [['D', 'LED'], 'XHP50', 'LED_5050', A2, 3], [['LED'], 'weiss 350mA', 'LED_1206', A2, 0.35], [['LED', 'D'], 'LED-Modul', 'LED_Modul', A2, 2],
  // Widerstände
  ...([['10k', 'R_0603_1608Metric', 0.003], ['100R', 'R_0805_2012Metric', 0.035], ['4R7', 'R_1206', 0.23], ['2R2', 'R_Axial_Power_L50.0mm_W9.0mm', 2], ['10R 100W', 'R_TO-247', 3.1], ['2,2 Ohm', 'R_Axial_DIN0922_L20.0mm', 1.5], ['4R7/25W', 'R_Axial', 2.3], ['Heizung 24V 40W', 'R', 1.6], ['0R1', 'R_2512', 3], ['5m', 'R_2512', 14], ['R010', 'R_2512', 10], ['0', 'R_0805', 2],
    ['1R 3W', 'R_2512', 1.7], ['47R 5W', 'R_Axial', 0.32], ['NTC 5D-9', 'R_Disc', 3], ['15R', 'Widerstand_Kuehlkoerper_50W', 1.8]] as [string, string, number][]).map(([v, l, a]): T => [['R', 'RB', 'RS'], v, l, '1:@ 2:X', a]),
  // Transistoren
  ...([['IRFZ44N', TO, 40], ['AO3400A', 'SOT-23', 5.7], ['2N7002', 'SOT-23', 0.3], ['BSS138', 'SOT-23', 0.22], ['CSD18540', 'SON-5x6', 90]] as [string, string, number][]).map(([v, l, a]): T => [['Q', 'T', 'M'], v, l, '1/G:G9 2/D:@ 3/S:X', a]),
  ...([['MMBT3904', 'SOT-23', 0.2], ['BC847B', 'SOT-23', 0.1], ['BC817', 'SOT-23', 0.5], ['BD139', 'TO-126', 1.5], ['2N3055', 'TO-3', 15], ['TIP120', TO, 5], ['SS8050', 'SOT-23', 1.5], ['FZT851', 'SOT-223', 6], ['2N6284', 'TO-3', 20]] as [string, string, number][]).map(([v, l, a]): T => [['Q', 'T'], v, l, '1/B:G9 2/C:@ 3/E:X', a]),
  // Bausteine
  ...([['DRV8871', '1/VM:@ 2/OUT1:X 3/OUT2:Y 4/GND:GND', 3], ['A4988', '1/VBB:@ 2/1A:X 3/1B:Y 4/GND:GND 5/STEP:S1', 2], ['L298N', '1/VS:@ 2/OUT1:X 3/OUT2:Y 4/GND:GND', 4], ['BTS7960B', '1/VS:@ 2/OUT:X 3/GND:GND 4/IN:S1 5/IS:S2', 40], ['VNH5019A', '1/VCC:@ 2/OUTA:X 3/OUTB:Y 4/GND:GND 5/CP:S1', 12],
    ['TPS25982', '1/IN:@ 2/OUT:X 3/GND:GND', 15], ['LTC4217', '1/VDD:@ 2/OUT:X 3/GATE:S1 4/GND:GND 5/SENSE-:S2', 2], ['TPA3116D2', '1/PVCC:@ 2/OUTPL:X 3/OUTNL:Y 4/GND:GND', 5], ['OPA548', '1/IN+:S1 2/IN-:S2 3/V-:GND 5/V+:@ 6/OUT:X', 3], ['TMC2209', '1/VS:@ 2/OA1:X 3/OA2:Y 4/GND:GND 5/STEP:S1', 2],
    ['L6203', '1/VS:@ 2/OUT1:X 3/OUT2:Y 4/GND:GND', 4], ['LM2596S-ADJ', '1/VIN:@ 2/OUT:X 3/GND:GND 4/FB:S1', 2], ['XY123', '1/VCC:@ 2/OUT:X 3/GND:GND', 5], ['XY124', '1/P1:@ 2/P2:X 3/P3:GND', 5], ['LM3886', '1/V+:@ 2/OUT:X 3/V-:GND 4/IN+:S1', 4],
    ['24LC256', '8/VCC:@ 4/VSS:GND 5/SDA:S1', 0.005], ['LM358', '8/V+:@ 4/V-:GND 1/OUT:S1 3/IN+:S2', 0.04], ['STM32F103C8T6', '1/VDD:@ 2/VSS:GND 3/PA0:S1', 0.15], ['SN65HVD230', '1/VCC:@ 2/GND:GND 7/CANH:X', 0.07]] as [string, string, number][]).map(([v, pads, a]): T => [['U', 'IC'], v, SO, pads, a]),
  // Alles andere: Bezeichner und Werte, die nichts verraten
  ...([['MOD', 'Treibermodul X'], ['PS', 'ABC-24S05'], ['A', 'Endstufe'], ['N', 'XYZ1'], ['TR', 'ETD39'], ['BR', 'KBPC3510'], ['K', 'G5LE'], ['RLY', '12V 10A'], ['X', 'Klemme 2pol'], ['X', 'MSTB 5,08'], ['H', 'HDR-TH_2P-P5.08'], ['P', 'Ausgang'], ['KL', 'Schraubklemme'], ['CN', 'XT60'], ['BT', 'Akku'], ['SW', 'Hauptschalter'],
    ['S', 'Kippschalter 10A'], ['JP', 'Drahtbruecke'], ['F', '20A'], ['FU', 'T15A'], ['L', '10uH 15A'], ['FB', 'BLM31'], ['T', 'Transformator'], ['M', 'Motor'], ['VR', 'XC99'], ['Z', 'unbekannt'], ['W', 'Bruecke'], ['E', 'Elektrode'], ['G', 'Geber'], ['B', 'Block']] as [string, string][]).map(([k, v]): T => [[k], v, 'Bauform', '1:@ 2:X', 8])
]
export interface Fall { teile: P[]; netz: string; strom: number; breite: number; ref: string; /** Strom, der wirklich durch die Bahn fließen kann (A) */ wahr: number; /** Belastbarkeit der Bahn (A) */ cap: number; /** die geprüften Bahnen (Index in board.tracks) */ bahnen: number[]; text: string; bauen(b: Board): Board }

const NAMEN = ['BUS', 'VIN', '+24V', 'VBAT', '$1N5', 'PWR', '+12V', 'VMOT', 'NET_7', 'LASTPLUS'], BREITEN = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 1.2, 2], STROEME = [0.5, 1, 1.5, 2, 3, 5, 8, 10, 15, 20, 30, 50, 90]
export function fall(rnd: () => number, k = Math.floor(rnd() * TEILE.length)): Fall {
  const pick = <X,>(l: X[]) => l[Math.floor(rnd() * l.length)], [refs, value, lib, pads, a] = TEILE[k], netz = pick(NAMEN), strom = pick(STROEME), breite = pick(BREITEN), pre = pick(refs), ref = `${pre}${/\d/.test(pre) ? '' : 7}`
  // Stamm: Einspeisung und ein großer Verbraucher; dahinter das geprüfte Teil. Was an X hängt, begrenzt es nicht
  const hub = pick<P>([['Q91', 'IRFB4115', 'TO-220', `1/G:G1 2/D:${netz} 3/S:GND`], ['J92', 'Klemme', 'TB', `1:${netz} 2:GND`], ['U93', 'XYDRV', 'HSOP-8', `1/VM:${netz} 2/OUT:MA 3/GND:GND`]])
  const more = pick<P[]>([[], [['C94', '100nF 100V', 'C_0603', `1:${netz} 2:GND`]], [['R95', '10k', 'R_0603_1608Metric', `1:${netz} 2:S9`]], [['C94', '470uF 63V', 'CP_Radial_D12.5mm', `1:${netz} 2:GND`], ['D96', 'SMAJ30A', 'D_SMA', `1/K:${netz} 2/A:GND`]], [['R95', '470', 'R_0603_1608Metric', `1:${netz} 2:G98`], ['Q98', 'AO3401A', 'SOT-23', `1/G:G98 2/S:${netz} 3/D:Z9`]]])
  // Hinter dem Teil: eine Klemme oder eine geschaltete Versorgung, von der auch ein Gate abzweigt
  const last = pick<P[]>([[['J97', 'Klemme', 'TB', '1:X 2:Y']], [['U97', 'XYZ9', 'QFN', '1/VDD:X 2/GND:GND 3/OUT:Y'], ['C97', '10uF 50V', 'C_1210', '1:X 2:GND'], ['R97', '470', 'R_0603_1608Metric', '1:X 2:G97'], ['Q97', 'AO3400A', 'SOT-23', '1/G:G97 2/S:GND 3/D:Y']]])
  /** Die schmale Bahn liegt vor dem Verbraucher im Stamm oder am Abzweig zum geprüften Teil */
  const stamm = rnd() < 0.2
  const teile: P[] = [['J91', 'Klemme', 'TB', `1:${netz} 2:GND`], hub, [ref, value, lib, pads.replace(/@/g, netz)], ...last, ...more]
  const num = /(\S+?)(?:\/[^:\s]+)?:@/.exec(pads)![1], r = /^(\d+)(?:R(\d?)|,\d Ohm)/.exec(value), volt = /^\+(\d+)V/.exec(netz), wahr = stamm ? strom : Math.min(a, strom, pre[0] === 'R' && r && volt ? +volt[1] / +`${r[1]}.${r[2] || 0}` : Infinity), cap = traegt(breite)
  return { teile, netz, strom, breite, ref, wahr, cap, bahnen: [stamm ? 0 : 1], text: `${ref} „${value}" (${lib}) an ${netz} ${strom} A über ${breite} mm${stamm ? ' im Stamm' : ''}, Stamm zu ${hub[0]}, daneben ${more.map(t => t[0]).join(' ') || 'nichts'}, dahinter ${last[0][0]}`, bauen: b => {
    const n = b.nets.indexOf(netz), pad = (r: string, x?: string) => b.footprints.find(f => f.ref === r)!.pads.find(p => x ? p.num === x : p.net === n)!, move = (r: string, dx: number, dy: number) => { const f = b.footprints.find(q => q.ref === r)!; f.at = { x: f.at.x + dx, y: f.at.y + dy }; f.pads = f.pads.map(p => ({ ...p, at: { x: p.at.x + dx, y: p.at.y + dy } })) }
    move(hub[0], 60, 0); move(ref, 60, 60); const s = pad('J91').at, m = pad(hub[0]).at, e = pad(ref, num).at
    b.tracks.push({ layer: 'F.Cu', a: s, b: m, w: stamm ? breite : 30, net: n }, { layer: 'F.Cu', a: m, b: e, w: stamm ? 30 : breite, net: n })
    for (const [i, t] of more.entries()) { move(t[0], 100, -20 * i); b.tracks.push({ layer: 'F.Cu', a: m, b: pad(t[0]).at, w: 0.6 + i, net: n }) }
    return b
  } }
}

/** [Name, höchstens so viele Teile, Strom je Teil (A), Teile je Nummer; das erste hängt am Netz des Stamms] */
type G = [string, number, number, (i: number) => P[]]
export const GRUPPEN: G[] = [
  ['LED-Ketten', 40, 0.02, i => [[`R${i}`, '150', 'R_0603_1608Metric', `1:+5V 2:K${i}`], [`LED${i}`, 'rot', 'LED_SMD:LED_0603_1608Metric', `1/A:K${i} 2/K:GND`]]],
  ['Heizwiderstände 120 Ω', 40, 0.041, i => [[`R${i}`, '120', 'R_1206', '1:+5V 2:GND']]],
  ['Schieberegister', 24, 0.07, i => [[`U${i}`, '74HC595', 'SOIC-16', `16/VCC:+5V 8/GND:GND 15/QA:O${i}`]]],
  ['Leitungstreiber', 20, 0.07, i => [[`U${i}`, 'SN74HC245', 'SOIC-20', `20/VCC:+5V 10/GND:GND 2/A1:I${i} 18/B1:O${i}`]]],
  ['Schalttransistoren', 12, 0.15, i => [[`Q${i}`, '2N7002', 'SOT-23', `1/G:G${i} 2/S:O${i} 3/D:+5V`]]],
  ['WS2812B', 40, 0.06, i => [[`LED${i}`, 'WS2812B', 'LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', `1/VDD:+5V 2/DOUT:O${i} 3/VSS:GND 4/DIN:O${i - 1}`]]],
  ['SK6812', 40, 0.06, i => [[`D${i}`, 'SK6812', 'LED_SMD:LED_SK6812_PLCC4_5.0x5.0mm_P3.2mm', `1/VDD:+5V 2/DOUT:O${i} 3/VSS:GND 4/DIN:O${i - 1}`]]],
  ['RGB-LED 5 mm', 30, 0.06, i => [[`D${i}`, 'LED RGB', 'LED_THT:LED_D5.0mm-4_RGB', `1/R:R${i} 2/A:+5V 3/G:G${i} 4/B:B${i}`]]]
]
/** Viele kleine Teile hinter einer gemeinsamen schmalen Bahn, die am Pad des großen Verbrauchers, mitten im Stamm oder in einer Fläche beginnt; auch mit Lagenwechsel */
export function gruppe(rnd: () => number, k = Math.floor(rnd() * GRUPPEN.length)): Fall {
  const pick = <X,>(l: X[]) => l[Math.floor(rnd() * l.length)], [name, most, a, make] = GRUPPEN[k], count = 5 + Math.floor(rnd() * (most - 4)), start = pick(['Pad', 'Stamm', 'Fläche']), breite = pick([0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.7]), strom = pick([3, 5, 8]), cuts = pick([[], [30], [1], [0.4, 12], [9]]), via = rnd() < 0.3, wahr = Math.min(strom, count * a)
  const groups = Array.from({ length: count }, (_, i) => make(i + 1)), teile: P[] = [['J91', 'Klemme', 'TB', '1:+5V 2:GND'], ['Q91', 'IRFB4115', 'TO-220', '1/G:G91 2/D:+5V 3/S:GND'], ...groups.flat()]
  // Bis hierher (mm) liegt die Bahn in breitem Kupfer, das den Strom selbst trägt: halber Stamm, Fläche oder auf der Rückseite der Ring des Vias
  const ys = [0, ...cuts, 60], first = start === 'Fläche' ? 0 : 1, wide = via ? 0.7 : start === 'Fläche' ? 8 : 4
  return { teile, netz: '+5V', strom, breite, ref: groups[0][0][0], wahr, cap: traegt(breite), bahnen: ys.slice(1).flatMap((y, i) => y > wide ? [first + i] : []), text: `${count} × ${name} an +5V ${strom} A über ${breite} mm ab ${start} in ${ys.length - 1} Stücken${via ? ' mit Lagenwechsel' : ''}`, bauen: b => {
    const n = b.nets.indexOf('+5V'), layer = via ? 'B.Cu' : 'F.Cu', x0 = start === 'Stamm' ? 20 : 40
    const move = (r: string, x: number, y: number) => { const f = b.footprints.find(q => q.ref === r)!, p = f.pads.find(q => q.net === n)!, dx = x - p.at.x, dy = y - p.at.y; f.at = { x: f.at.x + dx, y: f.at.y + dy }; f.pads = f.pads.map(q => ({ ...q, at: { x: q.at.x + dx, y: q.at.y + dy } })) }
    const track = (x: number, y: number, x2: number, y2: number, w: number, l = 'F.Cu') => b.tracks.push({ layer: l, a: { x, y }, b: { x: x2, y: y2 }, w, net: n })
    move('J91', 0, 0); move('Q91', 40, 0); groups.forEach((g, i) => move(g[0][0], x0 + i * 15, 80))
    if (start === 'Fläche') b.zones.push({ net: n, layer: 'F.Cu', filled: true, polys: [[{ x: -5, y: -8 }, { x: 45, y: -8 }, { x: 45, y: 8 }, { x: -5, y: 8 }]] } as never); else track(0, 0, 40, 0, 8)
    for (let i = 1; i < ys.length; i++) track(x0, ys[i - 1], x0, ys[i], breite, layer)
    if (via) for (const y of [0, 60]) b.vias.push({ at: { x: x0, y }, d: 1.4, drill: 1, layers: ['F.Cu', 'B.Cu'], net: n } as never)
    track(x0, 60, x0 + (count - 1) * 15 + 1, 60, 8); groups.forEach((_, i) => track(x0 + i * 15, 60, x0 + i * 15, 80, 3)); return b
  } }
}
