// Woher die Platine gespeist wird:  npx tsx tests/speisung.ts
// Labornetzteil nie an geschaltete Ausgänge, Verpolschutz richtig beurteilt, eingetragene Netzspannungen (Board.netVolts) vom Plan bis in
// Prüfungen, Checkliste, Simulation und Projektdatei, Klemmspannung der Schutzdiode gegen die Bauteile dahinter. Alle Schaltungen selbst gebaut.
import { bringupChecklist } from '../src/core/bringup/checklist'
import { nominalOf, planNetVolts, setNetVoltageTool } from '../src/core/design/netVolts'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board, Footprint, Pad } from '../src/core/model'
import { APPROVAL_STEPS, digest } from '../src/core/review/approvals'
import { clampCheck } from '../src/core/review/clamp'
import { deratingChecks, limitCtx, type LimitCheck } from '../src/core/review/derating'
import { reverseLoads, switchedNets } from '../src/core/review/feeds'
import { powerChecks } from '../src/core/review/power'
import { designReview } from '../src/core/review/review'
import { netVoltages, zenerVolts } from '../src/core/review/voltages'
import { moveNetSettings } from '../src/core/schematic/netChange'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { simulateBoard, emptyConfig } from '../src/core/circuit/build'
import { classify } from '../src/core/packages'
import { translateBoard } from '../src/core/sim/translate'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const fails = (f: () => unknown, re: RegExp, msg: string) => { try { f(); ok(false, msg) } catch (e) { ok(re.test((e as Error).message), `${msg}: ${(e as Error).message}`) } }
type Def = [ref: string, value: string, lib: string, pads: Record<string, string>]
function build(parts: Def[]): Board {
  const b = emptyBoard('t', 90, 70), nets = ['', ...new Set(parts.flatMap(p => Object.values(p[3]).map(s => s.split('=')[0])))]; b.nets = nets
  parts.forEach(([ref, value, lib, pads], k) => {
    const thru = /Terminal|JST|Screw/.test(lib)
    const ps: Pad[] = Object.entries(pads).map(([num, s], i) => { const [net, pin] = s.split('='), at = { x: 5 + (k % 6) * 14 + 2 * i, y: 5 + Math.floor(k / 6) * 9 }; return { num, type: thru ? 'thru' : 'smd', shape: 'rect', at, local: { x: 2 * i, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, ...(thru ? { drill: { d: 0.8 } } : {}), layers: thru ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : ['F.Cu', 'F.Mask'], net: nets.indexOf(net), ...(pin ? { pin } : {}) } as Pad })
    b.footprints.push({ ref, value, lib, at: ps[0].at, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: thru } as unknown as Footprint)
  })
  return b
}
const TB = 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', JST = 'Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical', SOT = 'Package_TO_SOT_SMD:SOT-23', SMA = 'Diode_SMD:D_SMA'
const N = (ref: string, g: string, s: string, d: string, value = 'AO3400A'): Def => [ref, value, SOT, { 1: `${g}=G`, 2: `${s}=S`, 3: `${d}=D` }]
const P = (ref: string, g: string, s: string, d: string): Def => N(ref, g, s, d, 'AO3401A')
const R = (ref: string, v: string, a: string, b: string): Def => [ref, v, 'Resistor_SMD:R_0603_1608Metric', { 1: a, 2: b }]
const D = (ref: string, v: string, k: string, a: string, lib = SMA): Def => [ref, v, lib, { 1: `${k}=K`, 2: `${a}=A` }]
const check = (b: Board, rule: string, ref: string): LimitCheck | undefined => powerChecks(b).find(x => x.rule === rule && x.ref === ref)
const psu = (b: Board) => bringupChecklist(b, { simulate: false }).sections.find(s => s.id === 'power')!
const feeds = (b: Board) => psu(b).steps.filter(s => s.id.startsWith('psu:') && s.id !== 'psu:none').map(s => s.id.slice(4))

// Klemme → Sicherung → Verpolschutz → Regler und Lastklemmen, zwei Lasten nach Masse geschaltet, eine nach Plus
const chain: Def[] = [
  ['J1', 'Eingang', TB, { 1: 'VIN_EXT', 2: 'GND' }], ['F1', 'PTC 2A', 'Fuse:Fuse_1812_4532Metric', { 1: 'VIN_EXT', 2: 'VIN_RAW' }],
  P('Q1', 'RP_G', 'VIN', 'VIN_RAW'), R('R1', '100k', 'RP_G', 'GND'), D('DZ1', 'BZT52C10', 'VIN', 'RP_G', 'Diode_SMD:D_SOD-123'),
  ['U1', 'AP63203WU', 'Package_TO_SOT_SMD:TSOT-23-6', { 1: 'FB=FB', 2: 'VIN=EN', 3: 'VIN=VIN', 4: 'GND=GND', 5: 'SW=SW', 6: 'BST=BST' }], ['L1', '4.7uH', 'Inductor_SMD:L_4x4', { 1: 'SW', 2: '+3V3' }], R('R9', '0', 'FB', '+3V3'),
  ['C1', '10uF 50V', 'Capacitor_SMD:C_0805_2012Metric', { 1: 'VIN', 2: 'GND' }], ['C2', '100nF', 'Capacitor_SMD:C_0603_1608Metric', { 1: 'BST', 2: 'SW' }], ['C3', '22uF 10V', 'Capacitor_SMD:C_0805_2012Metric', { 1: '+3V3', 2: 'GND' }],
  ...[1, 2].flatMap((k): Def[] => [N(`Q${k + 1}`, `G${k}`, 'GND', `LOAD${k}_N`), R(`R${k + 1}`, '10k', `G${k}`, 'GND'), D(`D${k}`, 'SS34', 'VIN', `LOAD${k}_N`), [`J${k + 1}`, 'Last', TB, { 1: 'VIN', 2: `LOAD${k}_N` }]]),
  P('Q4', 'HG', 'VIN', 'HEAT_P'), R('R5', '10k', 'HG', 'VIN'), N('Q5', 'G3', 'GND', 'HG', '2N7002'), ['J4', 'Heizung', TB, { 1: 'HEAT_P', 2: 'GND' }]
]

console.log('Labornetzteil: nur an die Wurzel, nie an einen geschalteten Ausgang')
{
  const b = build(chain), s = switchedNets(limitCtx(b)), name = (n: string) => s.get(b.nets.indexOf(n))
  ok(/Q2/.test(name('LOAD1_N') ?? '') && /Q3/.test(name('LOAD2_N') ?? '') && /Q4/.test(name('HEAT_P') ?? ''), `geschaltet: LOAD1_N (${name('LOAD1_N')}), HEAT_P (${name('HEAT_P')})`)
  ok(!name('VIN') && !name('VIN_RAW') && !name('VIN_EXT') && !name('+3V3'), 'Eingang, Verpolschutz und Schiene gelten nicht als geschaltet')
  ok(feeds(b).join() === 'VIN_EXT', `eine Einspeisung, die Klemme vor der Sicherung: ${feeds(b).join(', ')}`)
  ok(/Nie an geschalteten Ausgängen/.test(psu(b).intro ?? '') && ['LOAD1_N', 'LOAD2_N', 'HEAT_P'].every(n => psu(b).intro!.includes(n)), 'die Checkliste nennt die verbotenen Klemmen')
  // Halbbrücke mit Messwiderstand vor der Motorklemme, Ausgang eines Treibers
  const m = build([['J1', 'Akku', TB, { 1: 'VM', 2: 'GND' }], N('Q1', 'A', 'PHX', 'VM'), N('Q2', 'B', 'GND', 'PHX'), R('R1', '0.005', 'PHX', 'MX'), ['J2', 'Motor', TB, { 1: 'MX', 2: 'MY' }], ['U1', 'DRV8833', 'Package_SO:TSSOP-16', { 1: 'VM=VM', 2: 'GND=GND', 3: 'MY=OUT1' }]])
  ok(feeds(m).join() === 'VM' && ['PHX', 'MX', 'MY'].every(n => switchedNets(limitCtx(m)).has(m.nets.indexOf(n))), `Motorklemme an Halbbrücke und Treiber: nur ${feeds(m).join(', ')}`)
  // zwei echte Quellen bleiben zwei
  const two = build([['J1', 'USB_C_Receptacle', 'Connector_USB:USB_C_Receptacle', { A4: 'VBUS=VBUS', A1: 'GND=GND' }], D('D1', 'SS14', 'VSYS', 'VBUS'), ['BT1', 'LiPo 3.7V', 'Battery:BatteryHolder', { 1: 'VBAT', 2: 'GND' }], D('D2', 'SS14', 'VSYS', 'VBAT')])
  ok(feeds(two).sort().join() === 'VBAT,VBUS', `USB und Akku: ${feeds(two).join(', ')}`)
}

console.log('Verpolschutz')
// Akku am Stecker; ein P-MOSFET trennt nur das Systemnetz, vier Motorzweige hängen davor
const motor = (k: number): Def[] => [D(`D${k}`, 'SS14', 'VBAT', `M${k}`), N(`Q${k}`, `G${k}`, 'GND', `M${k}`), [`J1${k}`, 'Motor', JST, { 1: 'VBAT', 2: `M${k}` }]]
const flyer: Def[] = [['J2', 'AKKU 1S', JST, { 1: 'VBAT', 2: 'GND' }], P('Q9', 'VBUS', 'VSYS', 'VBAT'), R('R5', '100k', 'VBUS', 'GND'), ['U5', 'AP2112K-3.3', 'Package_TO_SOT_SMD:SOT-23-5', { 1: 'VSYS=VIN', 2: 'GND=GND', 3: 'VSYS=EN', 5: '+3V3=VOUT' }]]
{
  const all = check(build([...flyer, ...motor(1), ...motor(2)]), 'reverse-polarity', 'J2')
  ok(all?.state === 'warn' && /schützt nur VSYS/.test(all.title ?? '') && /GND → Body-Diode Q1 → M1 → D1 → VBAT/.test(all.detail), `Motorzweige vor dem Schutz: ${all?.title} – ${/GND → [^;]*/.exec(all?.detail ?? '')?.[0]}`)
  ok(check(build(flyer), 'reverse-polarity', 'J2')?.state === 'ok', 'alles hinter dem MOSFET: in Ordnung')
  const chg = check(build([...flyer, ['U4', 'MCP73831-2-OT', 'Package_TO_SOT_SMD:SOT-23-5', { 2: 'GND=VSS', 3: 'VBAT=VBAT', 4: 'VBUS=VDD' }]]), 'reverse-polarity', 'J2')
  ok(chg?.state === 'unknown' && /U4/.test(chg.detail) && /Stecker/.test(chg.missing ?? ''), 'nur ein Laderegler davor, Anschluss über Stecker: nicht geprüft, nie „in Ordnung"')
  const bare = check(build([['J2', 'AKKU 1S', JST, { 1: 'VBAT', 2: 'GND' }], ...motor(1)]), 'reverse-polarity', 'J2')
  ok(bare?.state === 'warn' && /kein Verpolschutz/.test(bare.title ?? ''), 'Akkustecker mit Kurzschlussweg und ohne Schutz: Warnung')
  const jp = check(build([['J1', 'Eingang', TB, { 1: 'VIN', 2: 'GND' }], ['JP1', 'Bruecke', 'Jumper:SolderJumper-2_P1.3mm_Bridged', { 1: 'VIN', 2: 'V2' }], ['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223', { 1: 'GND=GND', 2: '+3V3=VOUT', 3: 'VIN=VIN' }]]), 'reverse-polarity', 'J1')
  ok(jp?.state === 'warn', 'eine Lötbrücke („Bridged") ist kein Gleichrichter')
  const c = limitCtx(build([...flyer, ...motor(1)])), v = c.board.nets.indexOf('VBAT')
  ok(reverseLoads(c, [v], new Set()).filter(l => l.hard).length === 1, 'die Body-Diode des P-MOSFETs selbst sperrt bei falscher Polung')
  const dir = (l: Def[]) => designReview(build(l)).filter(f => f.rule === 'fet-direction').length
  ok(dir(chain) === 0, 'richtiger Schutz hinter einer Sicherung, Lastklemmen an der Schiene: keine Meldung')
  ok(dir(chain.map(p => p[0] === 'Q1' ? P('Q1', 'RP_G', 'VIN_RAW', 'VIN') : p)) === 1, 'Drain und Source getauscht: gemeldet, auch durch die Sicherung')
}

console.log('Z-Diode aus der Typbezeichnung')
{
  const z = (v: string) => zenerVolts({ value: v, lib: 'Diode_SMD:D_SOD-123', props: {} } as unknown as Footprint)
  ok(z('BZT52C10') === 10 && z('BZX84C5V1') === 5.1 && z('MMSZ5231B') === 5.1 && z('1N4733A') === 5.1 && z('5V1') === 5.1 && z('10V') === 10, 'BZT52C10, BZX84C5V1, MMSZ5231B, 1N4733A, 5V1, 10V')
  ok(z('SS14') === undefined && z('SMBJ15A') === undefined && z('1N4148W') === undefined, 'andere Dioden: keine Zenerspannung')
  const b = { ...build(chain), netVolts: { VIN_EXT: { min: 21.6, nom: 24, max: 26.4, source: 'plan' as const } } }, g = deratingChecks(b).find(x => x.rule === 'derate-vgs' && x.ref === 'Q1')
  ok(g?.state === 'ok' && g.value === 10, `Gate am Verpolschutz: ${g?.value} V statt 26,4 V`)
  const no = deratingChecks({ ...b, footprints: b.footprints.filter(f => f.ref !== 'DZ1') }).find(x => x.rule === 'derate-vgs' && x.ref === 'Q1')
  ok(no?.state === 'error', 'ohne Z-Diode: Fehler')
}

console.log('Eingetragene Netzspannungen')
{
  const supply = { source: '', lines: [], rails: [{ net: 'VIN_EXT', vMin: 21.6, vMax: 26.4, amps: 1, from: '', users: [], rails: [{ net: 'VIN_RAW', vMin: 21.6, vMax: 26.4, amps: 1, from: '', users: [], rails: [{ net: 'VIN', vMin: 21.6, vMax: 26.4, amps: 1, from: '', users: [], rails: [{ net: '+3V3', vMin: 3.3, vMax: 3.3, amps: 0.3, from: '', users: [], rails: [] }] }] }] }] }
  const b = planNetVolts(build(chain), supply), v = netVoltages(b), V = (n: string) => v.get(b.nets.indexOf(n))
  ok(Object.keys(b.netVolts ?? {}).join() === 'VIN_EXT' && b.netVolts!.VIN_EXT.nom === 24, 'aus dem Plan wird nur die Wurzel eingetragen, Nennwert 24 V')
  ok(V('VIN_RAW')?.v === 26.4 && V('VIN')?.v === 26.4 && V('VIN')?.nom === 24 && V('VIN')?.min === 21.6, `über Sicherung und Verpolschutz weitergereicht: ${V('VIN')?.how}`)
  ok(V('+3V3')?.v === 3.3, 'die benannte Schiene bleibt bei 3,3 V')
  ok(nominalOf(3, 4.2) === 3.7 && nominalOf(12, 24) === 24 && nominalOf(10.8, 13.2) === 12, 'Nennwert: Zelle 3,7 V, weiter Bereich der Höchstwert')
  const s = psu(b).steps.find(x => x.id === 'psu:VIN_EXT')
  ok(feeds(b).join() === 'VIN_EXT' && /Spannung 24 V \(21,6–26,4 V\) einstellen/.test(s?.text ?? '') && /Entwurfsplan/.test(s?.expect?.source ?? ''), `Checkliste: ${s?.text}`)
  ok(deratingChecks(b).some(x => x.rule === 'derate-vds' && x.ref === 'Q2' && x.state === 'warn' && x.value === 26.4), '30-V-MOSFET an 26,4 V: Reserve zu klein')
  const sim = simulateBoard(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, emptyConfig()), src = sim.built.ext.find(x => x.net === 'VIN_EXT')
  ok(src?.applied.role === 'source' && src.applied.value === 24 && sim.built.ext.filter(x => x.applied.role === 'source').length === 1, `Schaltungssimulation: ${src?.why}`)
  ok(translateBoard(b).sources.some(x => x.net === 'VIN_EXT' && x.v === 24), 'zweite Simulation speist mit 24 V')
  // LDO an einem Akku, dessen untere Grenze im Plan steht
  const ldo = planNetVolts(build([['J1', 'Akku', JST, { 1: 'BATT_IN', 2: 'GND' }], ['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223', { 1: 'GND=GND', 2: '+3V3=VOUT', 3: 'BATT_IN=VIN' }]]), { ...supply, rails: [{ net: 'BATT_IN', vMin: 3.4, vMax: 4.2, amps: 1, from: '', users: [], rails: [] }] })
  const head = powerChecks(ldo).find(x => x.rule === 'reg-headroom')
  ok(head?.state === 'error' && Math.abs((head.value ?? 0) - 0.1) < 0.02, `Reglerreserve mit der unteren Grenze gerechnet: ${head?.value?.toFixed(2)} V`)
  // Projektdatei
  const back = loadProject(saveProject(b))
  ok(JSON.stringify(back.netVolts) === JSON.stringify(b.netVolts), 'gespeichert und wieder geladen')
  const bad = loadProject(saveProject({ ...b, netVolts: { VIN_EXT: b.netVolts!.VIN_EXT, A: { min: 5, nom: 3, max: 1, source: 'plan' }, B: { min: 1, nom: 'x', max: 2, source: 'plan' }, C: { min: 1, nom: 1, max: 1, source: 'fremd' }, D: { min: -1, nom: 0, max: 1, source: 'nutzer' } } as unknown as Board['netVolts'] }))
  ok(Object.keys(bad.netVolts ?? {}).join() === 'VIN_EXT' && bad.warnings.some(w => /4 Einträge/.test(w)), 'unlesbare Einträge fallen weg und werden gezählt')
  ok(loadProject(saveProject({ ...b, netVolts: 'x' as unknown as Board['netVolts'] })).netVolts === undefined && loadProject(saveProject(build(chain))).netVolts === undefined, 'kaputtes Feld verschwindet, alte Projekte bleiben ohne')
  // Netz umbenannt: Der Eintrag zieht mit
  const ren = moveNetSettings(b, { ...b, nets: b.nets.map(n => n === 'VIN_EXT' ? 'EINGANG' : n) }, [{ from: 'VIN_EXT', to: 'EINGANG' }], 'name').board
  ok(ren.netVolts?.EINGANG?.nom === 24 && !ren.netVolts.VIN_EXT, 'beim Umbenennen des Netzes zieht die Spannung mit')
  ok(APPROVAL_STEPS.some(s => /Spannung an VIN_EXT/.test(JSON.stringify(digest(b, s.id)))), 'eine geänderte Spannung hebt die Freigabe der Regeln auf')
  // Werkzeug
  const r = setNetVoltageTool(build(chain), { net: 'vin_ext', volts: 12 }), out = r.out as { source: string; passed_on_to?: string[] }
  ok(r.board.netVolts?.VIN_EXT.max === 12 && out.source === 'nutzer' && !!out.passed_on_to?.includes('VIN_RAW'), `set_net_voltage: gilt auch für ${out.passed_on_to?.join(', ')}`)
  ok(setNetVoltageTool(r.board, { net: 'VIN_EXT' }).board.netVolts === undefined, 'ohne Wert wieder gelöscht')
  ok(netVoltages(setNetVoltageTool(build(chain), { net: '+3V3', volts: 5 }).board).get(build(chain).nets.indexOf('+3V3'))?.v === 5, 'die Angabe des Nutzers geht dem Netznamen vor')
  fails(() => setNetVoltageTool(b, { net: 'GND', volts: 5 }), /Masse/, 'Masse')
  fails(() => setNetVoltageTool(b, { net: 'GIBTS', volts: 5 }), /gibt es nicht/, 'unbekanntes Netz')
  fails(() => setNetVoltageTool(b, { net: 'VIN', volts: 5, min: 6 }), /min ≤ volts/, 'Bereich verkehrt')
}

console.log('Klemmspannung der Schutzdiode')
{
  const at = (tvs: string, volts: number, more: Def[] = []) => check({ ...build([...chain, D('D9', tvs, 'VIN_RAW', 'GND'), ...more]), netVolts: { VIN_EXT: { min: volts, nom: volts, max: volts, source: 'plan' } } }, 'tvs-clamp', 'J1')
  const a = at('SMAJ28CA', 26.4)
  ok(a?.state === 'warn' && /45,4 V/.test(a.title ?? '') && ['Q1', 'U1', 'Q2'].every(r => a.refs.includes(r)), `24 V mit SMAJ28CA: ${a?.title}`)
  ok(/Q1 \(AO3401A\) 30 V bei 71,8 V/.test(a?.detail ?? ''), 'Zweiwegdiode: Am Verpolschutz addiert sich beim negativen Stoß die Betriebsspannung')
  const o = at('SMAJ5.0A', 5)
  ok(o?.state === 'ok' && /9,2 V/.test(o.detail), `5 V mit SMAJ5.0A: ${o?.detail}`)
  const u = at('SMAJ5.0A', 5, [['U7', 'XY1234', 'Package_SO:SOIC-8', { 1: 'VIN=VCC', 2: 'GND=GND' }]])
  ok(u?.state === 'unknown' && /U7/.test(u.missing ?? ''), 'ein Baustein ohne bekannte Grenze: nicht geprüft')
  const c = limitCtx(build(chain)), x = clampCheck(c, [c.board.nets.indexOf('VIN')], [{ ref: 'RV1', value: 'Varistor', lib: '', props: {} } as unknown as Footprint], 24, 'J1')
  ok(!x.state && /Klemmspannung/.test(x.missing ?? ''), 'Varistor ohne Angabe: nicht geprüft')
}

if (failed) { console.log(`\n${failed} fehlgeschlagen`); process.exit(1) }
console.log('\nalles in Ordnung')
