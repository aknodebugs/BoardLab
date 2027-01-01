// Das Gesamturteil kennt jeden Befund: Was eine einzelne Prüfung warnt, steht auch dort. Dazu die Stromdichte aus power_thermal, Befunde an Sketch
// und Gegenplatine, „Schaltung nicht beurteilt“ und die gebündelte Liste „nicht geprüft“.   npx tsx tests/urteilVollstaendig.ts
import { loadProject, saveProject } from '../src/core/edit/project'
import { inputsOf, withInputs } from '../src/core/easyeda/wechsel'
import { mergeMeasured, measuredState, noteTool, heatKey, tightJudge, type CopperNote } from '../src/core/current/measured'
import { copperKey } from '../src/core/quality/kelvin'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { orderCheck } from '../src/core/export/order'
import { setNetCurrentTool } from '../src/mcp/calc'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board, Track } from '../src/core/model'
import { valueCoverage } from '../src/core/quality/coverage'
import { gutachten } from '../src/core/quality/gutachten'
import { opinionLines } from '../src/core/quality/opinionLines'
import { rulesOf } from '../src/core/rules'
import { acceptPoints, boardRelease } from '../src/core/quality/verdict'
import { powerThermal } from '../src/mcp/layoutTools'
import { Session } from '../src/mcp/session'
import { verdictView } from '../src/renderer/src/verdictJob'
import { BAUER, muster } from './golden/boards'
import { befunde } from './golden/check'
import { FEHLER } from './golden/faults'
import type { Katalog } from './golden/kit'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }

console.log('Kein Befund, den nur eine einzelne Prüfung kennt')
{
  const lines = (b: Board, k: Katalog) => { const s = boardRelease(b, { order: orderCheck(b, k, 5) }); return [...s.blockers.map(g => `${g.title}: ${g.detail}`), ...s.todo, ...s.confirm].filter(t => !/^(Bestellnummer nicht geprüft|Drehung in der|Anschlussbelegung der)/.test(t)) }
  /** steht mit derselben Überschrift da, oder jedes genannte Teil und Netz kommt in einem anderen Punkt vor (derselbe Sachverhalt, anders benannt), oder die Zeile des Bereichs kürzt ab */
  const known = (l: string[], text: string, key: string) => {
    const [title, more = ''] = text.split(' – '), all = l.join('\n'); if (all.includes(title.slice(0, 40)) || more.length > 20 && all.includes(more.slice(0, 32))) return true
    const names = title.match(/\b(?:[A-Z]{1,3}\d+|[A-Z]+_[A-Z0-9_]+)\b|\+\d+V\d?/g) ?? /^([A-Z][A-Z0-9_]*):/.exec(title)?.slice(1) ?? []; if (names.length && names.every(n => all.includes(n))) return true
    return /^drc:/.test(key) ? /Regelprüfung|Verbindungen|Kurzschl|neben der Platine/.test(all) : /^vergleich:/.test(key) ? /Schaltplan und Platine|Netzliste|doppelt/.test(all) : l.some(t => /^Ansehen:.*weitere/.test(t))
  }
  const miss = new Map<string, string>(); let seen = 0
  for (const name of ['led', 'plan', 'buck', 'motor'].filter(n => BAUER[n])) {
    const m = muster(name), had = new Set(befunde(m.board, m.katalog).map(f => f.key + f.text)), l0 = lines(m.board, m.katalog)
    for (const f of befunde(m.board, m.katalog)) if (/:(warn|error|stop):/.test(f.key) && !known(l0, f.text, f.key)) miss.set(f.key, `${name}: ${f.text.slice(0, 140)}`)
    for (const [i, f] of FEHLER.filter(f => f.auf === name && f.tu).entries()) if (i % 2 === 0) {
      const k = structuredClone(m.katalog), b0 = structuredClone(m.board), b = f.tu!(b0, k) ?? b0, l = lines(b, k); seen++
      for (const x of befunde(b, k)) if (/:(warn|error|stop):/.test(x.key) && !had.has(x.key + x.text) && !known(l, x.text, x.key)) miss.set(x.key, `${name}, ${f.was}: ${x.text.slice(0, 140)}`)
    }
  }
  ok(!miss.size, `${seen} eingebaute Fehler, alle Warnungen stehen im Urteil${[...miss].map(([k, t]) => `\n          ${k}: ${t}`).join('')}`)
}

console.log('Stromdichte aus power_thermal')
/** drei gleiche Phasen, Bahnbreite je Phase */
const phases = (w: number[]) => {
  const b = schaltung(w.flatMap((_, i): P[] => [[`J${2 * i + 1}`, 'Klemme', 'TB', `1:PH${i} 2:GND`], [`J${2 * i + 2}`, 'Klemme', 'TB', `1:PH${i} 2:GND`]])), at = (r: string) => b.footprints.find(f => f.ref === r)!.pads[0]
  w.forEach((x, i) => { const a = at(`J${2 * i + 1}`), c = at(`J${2 * i + 2}`); a.at = { x: 10, y: 10 + 15 * i }; c.at = { x: 60, y: 10 + 15 * i }; for (const p of [a, c]) p.size = { x: 6, y: 8 }; const l = (x0: number, x1: number, m: number): Track => ({ layer: 'F.Cu', a: { x: x0, y: 10 + 15 * i }, b: { x: x1, y: 10 + 15 * i }, w: m, net: b.nets.indexOf(`PH${i}`) }); b.tracks.push(l(10, 29, 8), l(29, 41, x), l(41, 60, 8)) })
  b.outline = [[{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }]]; b.bbox = { minX: 0, minY: 0, maxX: 80, maxY: 60 }; return b
}
{
  const s = new Session(), ask = { nets: [0, 1, 2].map(i => ({ net: `PH${i}`, from: [`J${2 * i + 1}.1`], to: [{ pads: [`J${2 * i + 2}.1`], amps: 15 }] })), powers: {} }, run = (w: number[]) => { s.board = phases(w); return powerThermal(s, ask) as { nets: { net: string; tightest: { state: string; a_per_mm2: number } }[] } }
  const bad = run([8, 8, 0.6]), t = bad.nets.find(n => n.net === 'PH2')!.tightest, g = () => boardRelease(s.board!).blockers.find(x => x.title === 'Kupfer trägt den Strom'); ok(t.state === 'zu hoch' && /PH2/.test(g()?.detail ?? '') && /fehlt vermutlich Kupfer/.test(g()?.detail ?? ''), `Hals an PH2: ${t.a_per_mm2} A/mm², sperrt: ${g()?.detail.slice(0, 160)}`)
  const texts = [JSON.stringify((s.runChecks({}) as { blockers?: string[] }).blockers), JSON.stringify((s.releaseCheck({}) as { blockers: string[] }).blockers), JSON.stringify(verdictView({ board: s.board!, order: { qty: 5 } }).blockers)]; ok(texts.every(x => /Kupfer trägt den Strom/.test(x ?? '')), 'dieselbe Sperre in run_checks, release_check und im Fenster')
  ok(/PH2/.test(measuredState(loadProject(saveProject(s.board!))).gates[0]?.detail ?? ''), 'bleibt nach Speichern und Öffnen'); const base = { ...s.board!, measured: undefined }; ok(/PH2/.test(measuredState(withInputs(base, inputsOf(s.board!, base)!).board).gates[0]?.detail ?? ''), 'und nach dem Abgleich mit EasyEDA')
  const wide: Board = { ...s.board!, tracks: s.board!.tracks.map(x => x.w === 0.6 ? { ...x, w: 8 } : x) }, st = measuredState(wide); ok(!st.gates.length && /nicht neu gerechnet: PH2/.test(st.risks[0]?.text ?? ''), `Kupfer geändert: ${st.risks[0]?.text}`)
  s.board = wide; powerThermal(s, ask); ok(!measuredState(s.board).gates.length && !measuredState(s.board).risks.length, 'neu gerechnet: erledigt'); run([8, 8, 8]); ok(!measuredState(s.board!).gates.length && !measuredState(s.board!).risks.length, 'gleiche Phasen: still')
  const less = setNetCurrentTool(setNetCurrentTool((run([8, 8, 0.6]), s.board!), { net: 'PH2', current: 1 }).board, { net: 'PH0', current: 1 }).board; ok(!measuredState(less).gates.length, 'eingetragen ist nur 1 A: Die Dichte zählt im Verhältnis')
  const note = (x: Partial<CopperNote>): CopperNote => ({ net: 'PH0', amps: 15, j: 222, layer: 'F.Cu', x: 1, y: 1, key: copperKey(s.board!, s.board!.nets.indexOf('PH0')), ...x }), of = (x: Partial<CopperNote>) => measuredState({ ...s.board!, measured: { copper: [note(x)], parts: [] } })
  ok(!of({ rise: 8 }).gates.length && !of({ rise: 8 }).risks.length && of({ rise: 8 }).confirm.length === 1, '222 A/mm² am Anschluss, örtlich 8 K: nur ansehen'); ok(of({ rise: 45 }).risks.length === 1 && !of({ rise: 45 }).gates.length, 'örtlich 45 K: offener Punkt'); ok(of({ j: 437 }).gates.length === 1, '437 A/mm²: sperrt')
  // Eine Schiene über dem Netz ist nicht mitgerechnet. Sie entlastet nur als Bauteil mit ausreichendem Querschnitt, nicht als Aufdruck
  const over = (part: boolean): Board => { const b = s.board!, n = b.nets.indexOf('PH0'), f = b.footprints[0]; return part ? { ...b, footprints: [...b.footprints, { ...f, ref: 'CU1', value: 'Stromschiene Cu 12 x 3', pads: [10, 60].map((x, i) => ({ ...f.pads[0], num: String(i + 1), net: n, at: { x, y: 10 } })) }] } : { ...b, texts: [...b.texts, { text: 'STROMSCHIENE PH0 Cu 12 x 3', at: { x: 30, y: 5 }, size: 1, rot: 0, layer: 'F.SilkS' } as never] } }
  const bar = (part: boolean) => measuredState({ ...over(part), measured: { copper: [note({ j: 437, key: copperKey(over(part), over(part).nets.indexOf('PH0')) })], parts: [] } }); ok(!bar(true).gates.length && bar(true).open.some(t => /CU1/.test(t)), 'mit Stromschiene als Bauteil: nicht geprüft'); ok(bar(false).gates.length === 1, 'Schiene nur im Aufdruck: sperrt weiter')
  ok(of({ j: 100, loose: true }).gates.length === 1, 'kein Endzustand: sperrt'); ok(tightJudge({ net: 'A', j: 200, amps: 5, rise: 8 }, []).state === 'prüfen' && tightJudge({ net: 'A', j: 200, amps: 5 }, []).state === 'zu hoch', 'ohne Temperatur bleibt es „zu hoch“')
  ok(mergeMeasured({ copper: [note({ net: 'X' }), note({})], parts: [] }, { copper: [note({ j: 1 })], parts: [] })!.copper.map(q => q.j).join() === '222,1', 'eine neue Rechnung ersetzt nur ihre Netze')
  const hot = (chip: number, up?: number) => measuredState({ ...s.board!, measured: { copper: [], parts: [{ ref: 'J1', w: 2, chip, ...(up ? { up } : {}), limit: 125, key: heatKey(s.board!, s.board!.footprints.find(f => f.ref === 'J1')!) }] } })
  ok(hot(117, 140).confirm.some(t => /Nahe an der Grenztemperatur/.test(t)) && !hot(117, 140).risks.length, '117 von 125 °C, ungünstig gerechnet darüber: am Muster messen'); ok(hot(140).risks.length === 1, '140 von 125 °C: offener Punkt')
  const all = (b: Board, big = 400) => measuredState({ ...b, measured: { copper: [], parts: b.footprints.map((f, i) => ({ ref: f.ref, w: 2, chip: /^Q/.test(f.ref) ? big : 140 + i, limit: 125, key: heatKey(b, f), ...(/^Q/.test(f.ref) ? { sink: true as const } : {}) })) } }), four = all({ ...s.board!, footprints: s.board!.footprints.slice(0, 4) })
  ok(four.risks.length === 1 && Object.keys(four.risks[0].marks ?? {}).length === 4, `vier zu heiße Teile: ein Punkt, ${four.risks[0]?.text}`)
  const row = schaltung([...[1, 2, 3, 4].map((i): P => [`Q${i}`, 'IRFB4110', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/G:G 2/D:VIN 3/S:GND']), ['U1', 'XYZ', 'SOIC-8', '1:VIN 2:GND']]); row.footprints.forEach((f, i) => { if (f.ref !== 'U1') for (const p of f.pads) p.type = 'thru'; f.at = f.ref === 'U1' ? { x: 40, y: 30 } : { x: 3, y: 10 + 12 * i } }); row.bbox = { minX: 0, minY: 0, maxX: 80, maxY: 60 }
  const warm = all(row), cool = all(row, 100); ok(!warm.risks.length && warm.open.some(t => /U1/.test(t) && /heizen die Platine/.test(t)), 'neben Leistungsteilen, die ohne ihren Kühlkörper gerechnet sind: nicht geprüft'); ok(cool.risks.length === 1, 'bleiben die Leistungsteile kühl, zählt die Temperatur')
}
console.log('Leistungsteile nach Rolle und Kupfer, nicht nach Gehäuseliste')
{
  const bridge = (lib: string, value: string, ref = 'Q', pin = '4/G:G 5/D:D 1/S:S') => valueCoverage(schaltung([['J1', 'Klemme', 'TB', '1:VM 2:GND'], ...['U', 'V', 'W'].flatMap((x, i): P[] => [[`${ref}${2 * i + 1}`, value, lib, pin.replace(':G', `:H${x}`).replace(':D', ':VM').replace(':S', `:${x}`)], [`${ref}${2 * i + 2}`, value, lib, pin.replace(':G', `:L${x}`).replace(':D', `:${x}`).replace(':S', ':GND')]])]))
  for (const [lib, value, ref, pin] of [['Package_SON:VSON-8_5x6mm', 'CSD18540Q5B'], ['Infineon:PG-TDSON-8-1', 'XYZ028N06'], ['TO-220-3', 'XQ55N10', 'M'], ['Eigen:Leistung_neu', 'ABC123'], ['Eigen:Leistung_neu', 'ABC123', 'Q', '1:G 2:D 3:S']] as [string, string, string?, string?][]) { const x = bridge(lib, value, ref, pin); ok(x.power.total >= 6 && !!x.unjudged?.length, `Drehstrombrücke mit ${value} (${lib}${pin ? ', Pins ohne Namen' : ''}): ${x.power.total} Leistungsteile, ${x.unjudged?.join(' und ') ?? 'kein Einwand'}`) }
  ok(!bridge('Package_TO_SOT_SMD:SOT-23', 'XYZ99').unjudged, 'sechs unbekannte Transistoren im SOT-23: kein Einwand')
  const t = valueCoverage(schaltung([1, 2, 3].map((i): P => [`T${i}`, 'ZMCT103C', 'Eigen:Stromwandler', `1:A${i} 2:B${i} 3:GND 4:S${i}`]))); ok(!t.power.total && !t.unjudged, 'drei Stromwandler mit Bezeichner T: keine Leistungsteile')
}
console.log('Zu heißes Teil nach einer Änderung')
{
  const l = schaltung([['Q1', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', '1/G:G 2/S:GND 3/D:OUT'], ['J1', 'Klemme', 'TB', '1:+12V 2:GND'], ['J2', 'Last', 'TB', '1:OUT 2:GND']]), q = l.footprints[0], z = new Session(); z.board = l
  for (const [x, y, net] of [[0, 0, 'GND'], [0, 6, 'OUT']] as const) l.zones.push({ net: l.nets.indexOf(net), layer: 'F.Cu', polys: [[{ x, y }, { x: x + 20, y }, { x: x + 20, y: y + 5 }, { x, y: y + 5 }]], filled: true } as never)
  if (!l.outline[0]?.length) l.outline = [[{ x: -5, y: -5 }, { x: 60, y: -5 }, { x: 60, y: 40 }, { x: -5, y: 40 }]]
  const heat = (powers?: Record<string, number>) => powerThermal(z, { ...(powers ? { powers } : {}) }), T = (b = z.board!) => { const m = measuredState(b), r = boardRelease(b); return { m, all: [...r.blockers.map(g => g.detail), ...r.todo], r } }, hot = (x: ReturnType<typeof T>) => x.all.some(t => /Zu heiß: Q1/.test(t)), stale = (x: ReturnType<typeof T>) => x.all.some(t => /nicht neu gerechnet: Q1 war zu heiß/.test(t)) && x.r.verdict !== 'bestellfertig'
  heat({ Q1: 0.9 }); const b0 = z.board!, was = T(); ok(hot(was) && !stale(was), `Ausgang: ${was.all.find(t => /Q1/.test(t))}`)
  const part = (f: Partial<Board['footprints'][number]>): Board => ({ ...b0, footprints: b0.footprints.map(x => x.ref === 'Q1' ? { ...x, ...f } : x) })
  const moved = T(part({ at: { x: q.at.x + 0.2, y: q.at.y }, pads: q.pads.map(p => ({ ...p, at: { x: p.at.x + 0.2, y: p.at.y } })) })); ok(stale(moved) && !hot(moved), `0,2 mm verschoben: ${moved.all.find(t => /Q1/.test(t))}`)
  ok(stale(T({ ...b0, zones: b0.zones.slice(1) })), 'Massefläche entfernt: nicht neu gerechnet'); ok(stale(T(part({ value: 'IRLML6344', props: { ...q.props, MPN: 'IRLML6344TRPBF' } }))), 'anderer Typ, andere Grenze: nicht neu gerechnet'); ok(hot(T(part({ props: { ...q.props, Kühlkörper: '20 K/W' } }))), 'Kühlkörper am SOT-23 eingetragen, passt dort nicht: bleibt zu heiß')
  ok(!stale(T(part({ dnp: true }))) && !hot(T(part({ dnp: true }))), 'nicht bestückt: erledigt'); ok(hot(T({ ...b0, name: 'anders', texts: [] })), 'nur der Aufdruck geändert: gilt weiter')
  heat({ J1: 0.1 }); ok(hot(T()), 'Leistung nur für ein anderes Teil genannt: bleibt zu heiß'); heat({ Q1: 0.02 }); ok(!hot(T()) && !stale(T()), 'mit kleiner Leistung neu gerechnet: erledigt')
  // Dasselbe über gespeicherte Projekte
  z.board = b0; const back = loadProject(saveProject(b0)); ok(hot(T((back as { board?: Board }).board ?? back as unknown as Board)), 'nach Speichern und Öffnen noch da')
}
console.log('Gutachten zu Anordnung und Verlegung')
{
  const b = phases([8, 8, 0.6]); b.rules = { ...rulesOf(b), netCurrent: { PH0: 15, PH1: 15, PH2: 15 } }; const has = (l: string[]) => opinionLines(b, l).points.some(p => /: strom$/.test(p.key))
  ok(has([]), `Wichtiges ist ein offener Punkt: ${opinionLines(b, []).points.map(p => p.text.slice(0, 90)).join(' | ')}`); ok(!has(['Leiterbahn zu schmal für den Strom: PH0, PH1, PH2']), 'steht das Netz schon als zu schmal da: nicht noch einmal'); ok(has(['Leiterbahn zu schmal für den Strom: PH0, PH1', 'Layoutnote 60 wegen PH2']), 'anderes Netz oder andere Sache: bleibt')
  const r = boardRelease(b), all = [...r.blockers.map(g => g.title + ': ' + g.detail), ...r.todo]; ok(all.filter(t => /PH2/.test(t) && /Strom|schmal/.test(t)).length >= 1 && !r.todo.some(t => /^Anordnung und Verlegung: PH2/.test(t)), `im Urteil einmal: ${all.filter(t => /PH2/.test(t)).map(t => t.slice(0, 70)).join(' | ')}`)
  // Befestigungsloch dicht neben einem Widerstand: Das meldet nur das Gutachten
  const h = phases([8]), hole = { ...h.footprints[0], ref: 'H1', value: 'Loch', lib: 'MountingHole:MountingHole_3.2mm_M3', at: { x: 35, y: 40 }, pads: [{ ...h.footprints[0].pads[0], num: '', net: 0, type: 'np_thru' as never, shape: 'circle' as never, at: { x: 35, y: 40 }, size: { x: 3.2, y: 3.2 }, drill: { d: 3.2 } as never }] }
  const near = schaltung([['R1', '10k', 'Resistor_SMD:R_0805_2012Metric', '1:PH0 2:GND']]).footprints[0], d = { x: 36.8 - near.at.x, y: 40 - near.at.y }; near.at = { x: 36.8, y: 40 }; for (const q of near.pads) { q.at = { x: q.at.x + d.x, y: q.at.y + d.y }; q.net = 0 } h.footprints.push(hole, near)
  const m = boardRelease(h).todo.filter(t => /Schraubenkopf/.test(t)); ok(gutachten(h).points.some(q => q.key === 'schraube') && m.length === 1, `Teil unter dem Schraubenkopf, Fertigung und Gutachten sehen es: ein Punkt, ${m[0]}`)
  const y = schaltung([['Y1', '16MHz', 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', '1:XI 2:GND 3:XO 4:GND'], ['U1', 'STM32G431CBU6', 'LQFP-48', '5/OSC_IN:XI 6/OSC_OUT:XO 8/VSS:GND 1/VDD:+3V3 9/VDDA:+3V3 10/VSSA:GND']]), far = [15, 55]; y.footprints.forEach((f, i) => { const v = { x: far[i] - f.at.x, y: 30 - f.at.y }; f.at = { x: far[i], y: 30 }; for (const q of f.pads) q.at = { x: q.at.x + v.x, y: q.at.y + v.y } }); y.outline = h.outline; y.bbox = h.bbox
  const long = boardRelease(y).todo.filter(t => /^Anordnung und Verlegung: .*Quarz/.test(t)), w = verdictView({ board: y, order: { qty: 5 } }), short = w.risks.filter(t => /^Anordnung und Verlegung: .*Quarz/.test(t)); ok(long.length === 1 && short.length === 1 && short[0].length < long[0].length, `im Fenster nur der Titel, Einzelheiten in der Karte: ${short[0]} / ${long[0]?.slice(0, 130)}`)
  const lost = gutachten(b).notJudged.filter(t => !/Strom nicht bekannt|^Wärme: Verlust/.test(t)); ok(!lost.length || r.notChecked.some(t => /^Anordnung und Verlegung: /.test(t) && t.includes(lost[0].slice(0, 30))), `Lücken des Gutachtens unter „nicht geprüft“: ${r.notChecked.find(t => /^Anordnung/.test(t))?.slice(0, 120) ?? 'keine'}`)
}
console.log('Befunde mit Sketch oder Gegenplatine')
{
  const b = phases([8]), x = noteTool(b, 'Stecker', 'J1', [{ text: 'Pin 1: +5V trifft auf GND', level: 'error' }]), r = boardRelease(x); ok(r.points.some(p => p.key === 'Stecker J1: Befund' && p.single), 'Spannungskonflikt am Stecker steht im Urteil'); ok(!noteTool(x, 'Stecker', 'J1', []).measured, 'ohne Befund verschwindet er')
  const y = { ...x, footprints: x.footprints.map(f => f.ref === 'J1' ? { ...f, value: 'andere' } : f) }; ok(measuredState(y).open.some(t => /Stecker J1: seit der Änderung/.test(t)) && !measuredState(y).risks.length, 'Stecker geändert: nicht neu geprüft')
}

console.log('Schaltung nicht beurteilt')
{
  const FET = 'Package_TO_SOT_SMD:SOT-23', T = 'TO-220', half = (n: number, t = 'IRF540N'): Board => schaltung([['J1', 'Klemme', 'TB', '1:VIN 2:GND'], ...Array.from({ length: n }, (_, i): P[] => [[`Q${2 * i + 1}`, t, T, `1/G:GH${i} 2/D:VIN 3/S:SW${i}`], [`Q${2 * i + 2}`, t, T, `1/G:GL${i} 2/D:SW${i} 3/S:GND`]]).flat()])
  const big = half(3), c = valueCoverage(big), given = [0, 1, 2].reduce((b, i) => setNetCurrentTool(b, { net: `SW${i}`, current: 10 }).board, setNetCurrentTool(setNetVoltageTool(big, { net: 'VIN', volts: 24 }).board, { net: 'VIN', current: 10 }).board)
  ok(c.unjudged?.some(t => /Strom auf VIN/.test(t)) && c.unjudged.join().match(/VIN|SW\d/g)!.length <= 5, `sechs Leistungs-MOSFETs ohne Angaben: ${c.unjudged?.join(' und ')}`); ok(!valueCoverage(given).unjudged, 'mit Strom und Spannung: beurteilt')
  ok(valueCoverage(half(1)).unjudged?.length, 'schon zwei Leistungsteile für 100 V ohne Angaben: nicht beurteilt'); learnCatalog([{ code: 'C900600', category: 'MOSFETs', descr: 'N-channel 600V 10A 4V 750mΩ@10V' }])
  const mains = schaltung([['J1', 'Klemme', 'TB', '1:DC 2:GND'], ['Q1', 'XYZ10N60', T, '1/G:G 2/D:SW 3/S:GND'], ['L1', '1mH', 'L', '1:DC 2:SW']]); mains.footprints[1].props.LCSC = 'C900600'; const hv = valueCoverage(mains), sw = valueCoverage(setNetVoltageTool(setNetVoltageTool(mains, { net: 'SW', volts: 400 }).board, { net: 'DC', volts: 400 }).board); forgetCatalog()
  ok(hv.unjudged?.some(t => /Spannung an/.test(t)), `ein 600-V-Schalter ohne Netzspannung: ${hv.unjudged?.join(' und ')}`); ok(!sw.unjudged, 'mit 400 V eingetragen: beurteilt')
  const small = schaltung([['J1', 'Klemme', 'TB', '1:+12V 2:GND'], ...[1, 2, 3, 4].flatMap((i): P[] => [[`Q${i}`, 'AO3400A', FET, `1/G:G${i} 2/S:GND 3/D:OUT${i}`], [`K${i}`, 'Relais 12V', 'Relay', `1:+12V 2:OUT${i}`]])]), v = [1, 2, 3, 4].reduce((b, i) => setNetVoltageTool(b, { net: `OUT${i}`, volts: 12 }).board, small); ok(!valueCoverage(v).unjudged || valueCoverage(v).share < 0.45, 'vier Relaistreiber mit geprüfter Sperrspannung: beurteilt, solange der Rest überwiegend geprüft ist')
  // Urteil ohne Sperre: Layout und Bestellung sind hier nicht der Punkt
  const rel = (b: Board) => boardRelease(b, { order: { ...orderCheck(b), level: 'ok', items: [], areas: orderCheck(b).areas.map(a => ({ ...a, state: 'pass' as const })) } })
  const r = rel(big); ok(r.verdict !== 'fast fertig' && r.verdict !== 'bestellfertig', `Urteil ohne Angaben: ${r.verdict}`); ok(r.points.some(p => p.key === 'Leistungsteile nicht geprüft' && p.single), 'als Punkt, den der Nutzer einzeln hinnehmen kann')
  const m = muster('led'), clean = boardRelease(m.board, { order: orderCheck(m.board, m.katalog, 5) })
  ok(clean.verdict !== 'nicht beurteilt', `kleine Platine ohne Leistungsteile: ${clean.verdict}`); const taken = acceptPoints(big, r.points.filter(p => p.key === 'Leistungsteile nicht geprüft'), 'am Muster gemessen').board; ok(!rel(taken).points.some(p => p.key === 'Leistungsteile nicht geprüft'), 'hingenommen: kein offener Punkt mehr')
}

console.log('„Nicht geprüft“ gebündelt')
{
  const many = schaltung([['J1', 'Klemme', 'TB', '1:VIN 2:GND'], ...Array.from({ length: 60 }, (_, i): P[] => [[`R${i + 1}`, '10k', 'Resistor_SMD:R_0805_2012Metric', `1:N${i} 2:N${i + 1}`], [`C${i + 1}`, '1uF', 'Capacitor_SMD:C_0805_2012Metric', `1:N${i} 2:GND`]]).flat(), ...Array.from({ length: 8 }, (_, i): P => [`Q${i + 1}`, 'IRFB3206', 'TO-220', `1/G:N${i} 2/D:VIN 3/S:N${i + 20}`])])
  const c = valueCoverage(many), n = c.topics.reduce((s, t) => s + t.points, 0), r = boardRelease(many); ok(n > 150 && r.notChecked.length <= 11, `${n} Einzelpunkte in ${r.notChecked.length} Zeilen`); ok(c.topics[0].power > 0 && /Leistungsteil/.test(c.topics[0].text), `oben die Leistungsteile: ${c.topics[0].text}`); ok(r.notChecked.every(t => t.length < 900), `keine Zeile über 900 Zeichen (${Math.max(...r.notChecked.map(t => t.length))})`)
  const s = new Session(); s.board = many; const d = s.designReview({ open: true }) as { open_points?: { checks: { parts: string[] }[] }[] }; ok(d.open_points!.flatMap(t => t.checks).some(x => x.parts.length === 60), 'Einzelheiten auf Abruf: alle 60 Teile')
}
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
