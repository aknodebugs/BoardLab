// Strom & Wärme, Stufen Einfach und Fortgeschritten (renderer/plugPanel) und das Drumherum: Angaben an den Steckern überstehen Speichern,
// Umbenennen und den Wechsel mit EasyEDA; ein Mindeststrom gilt in der Übersicht nie als in Ordnung.
//   npx tsx tests/steckerzeilen.ts
import { registerHooks } from 'node:module'
import type { Board, Footprint } from '../src/core/model'
import type { Level } from '../src/renderer/src/plugPanel'
registerHooks({ load: (url, ctx, next) => url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx) })
;(globalThis as { window?: unknown }).window ??= {}
const { createElement } = await import('react'), { renderToStaticMarkup } = await import('react-dom/server')
const { PlugPanel } = await import('../src/renderer/src/plugPanel'), { emptyBoard } = await import('../src/core/schematic/toBoard'), { plugRows, setPlug } = await import('../src/core/current/plugs'), { confirmPlugs } = await import('../src/core/current/plugAsk'), { rulesOf } = await import('../src/core/rules'), { treeAmps } = await import('../src/core/current/treeUse')
const { renameMentions } = await import('../src/core/schematic/refs')
const { netElectrics } = await import('../src/core/current/overview'), { loadProject, saveProject } = await import('../src/core/edit/project'), { moveNetSettings } = await import('../src/core/schematic/netChange'), { inputsOf, keepOwn, withInputs } = await import('../src/core/easyeda/wechsel')

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }

// 12-V-Eingang, Regler auf 3,3 V mit Klemme, Vollbrücke mit Motor
const NETS = ['', 'GND', 'VIN', '3V3', 'MA', 'MB', 'G1', 'G2', 'G3', 'G4', 'TX']
const part = (ref: string, value: string, lib: string, k: number, pads: Record<string, string>): Footprint => ({ ref, value, lib, at: { x: 10 + k * 8, y: 20 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, attr: [], dnp: false,
  pads: Object.entries(pads).map(([pin, n], i) => ({ num: String(i + 1), pin, type: 'smd', shape: 'rect', at: { x: 10 + k * 8 + i * 2, y: 20 }, local: { x: i * 2, y: 0 }, rot: 0, lrot: 0, size: { x: 1, y: 1 }, w: 1, h: 1, rratio: 0, layers: ['F.Cu'], net: NETS.indexOf(n) })) }) as unknown as Footprint
const K = 'TerminalBlock:TerminalBlock_bornier-2_P5.08mm', Q = 'Package_TO_SOT_THT:TO-220-3_Vertical', C = 'Capacitor_SMD:C_1206_3216Metric'
const base: Board = { ...emptyBoard('t'), nets: NETS, bbox: { minX: 0, minY: 0, maxX: 120, maxY: 40 }, outline: [[{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 40 }, { x: 0, y: 40 }]], thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  footprints: [part('J1', 'Klemme', K, 0, { 1: 'VIN', 2: 'GND' }), part('C1', '100uF', C, 1, { 1: 'VIN', 2: 'GND' }), part('U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', 2, { GND: 'GND', VOUT: '3V3', VIN: 'VIN' }), part('C2', '10uF', C, 3, { 1: '3V3', 2: 'GND' }),
    part('J2', 'Stecker', 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', 4, { 1: '3V3', 2: 'GND', 3: 'TX' }), part('J3', 'Motor', K, 5, { 1: 'MA', 2: 'MB' }),
    part('Q1', 'IRFB4115', Q, 6, { G: 'G1', D: 'VIN', S: 'MA' }), part('Q2', 'IRFB4115', Q, 7, { G: 'G2', D: 'MA', S: 'GND' }), part('Q3', 'IRFB4115', Q, 8, { G: 'G3', D: 'VIN', S: 'MB' }), part('Q4', 'IRFB4115', Q, 9, { G: 'G4', D: 'MB', S: 'GND' })] }
const show = (board: Board, level: Level = 'einfach') => renderToStaticMarkup(createElement(PlugPanel, { board, level, onView: () => undefined, onPick: () => undefined, setDuration: () => undefined, env: null, asks: 0 }))
const fields = (h: string) => [...h.replace(/<details[\s\S]*?<\/details>/g, '').matchAll(/<input[^>]*aria-label="([^"]+)"/g)].map(m => m[1])
const v12 = { VIN: { min: 12, nom: 12, max: 12, source: 'nutzer' as const } }

console.log('Einfach')
{
  const h = show(base), f = fields(h)
  ok(f.length === 3 && /^Spannung J1/.test(f[0]) && /^Höchststrom J1/.test(f[1]) && /^Last J3/.test(f[2]), `gefragt werden nur Spannung, Höchststrom und Last (${f.join(' | ')})`)
  ok(/Es fehlt noch: Spannung an J1, Last an J3/.test(h) && !/Leistungsbaum/.test(h), 'was fehlt, steht darunter; ohne Spannung kein Baum')
  ok(/Weitere Ausgänge <small>1 von 1 ohne Angabe/.test(h) && /Übrige Anschlüsse/.test(h) && /TX/.test(h), 'die 3,3-V-Klemme und die Signale stehen aufklappbar dabei')
  const b = setPlug({ ...base, netVolts: v12 }, 'MA', { amps: 5 }), g = show(b)
  ok(/Leistungsbaum/.test(g) && /Vollbrücke/.test(g) && /mind\./.test(g) && !/Es fehlt noch/.test(g), 'mit 12 V und 5 A erscheint der Baum; wegen der offenen Klemme als Mindestwert')
  ok(!/mind\./.test(show(setPlug(b, '3V3', { amps: 0 }))), 'mit „nichts" an der Klemme ist der Eingangsstrom vollständig')
  ok(!/Betriebsfälle|Strom je Schiene/.test(g) && /Betriebsfälle/.test(show(b, 'fortgeschritten')) && /Strom je Schiene/.test(show(setPlug(b, '=3V3', { amps: 0.2 }), 'fortgeschritten')), 'Betriebsfälle und Schienenströme gibt es erst in der zweiten Stufe')
  const bad = setPlug(b, 'TX', { role: 'quelle' }); ok(/eigene Wahl/.test(show(bad)) && fields(show(bad)).some(x => /Spannung J2 TX/.test(x)), 'der Vorschlag lässt sich ändern')
}
{
  const known = { ...base, netVolts: v12 }, h = show(known), b = confirmPlugs(known)
  ok(/So übernehmen/.test(h) && treeAmps({ ...known, plugs: {} }).size === 0, 'ohne Eintrag zeigt der Baum nur, was er weiß; gerechnet wird erst nach „So übernehmen"')
  ok(b.plugs?.VIN?.role === 'quelle' && treeAmps(b).size > 0 && !/So übernehmen/.test(show(b)), 'danach rechnen Ströme und Wärme aus dem Baum')
  ok(plugRows(setPlug(b, 'VIN', undefined)).length > 0 && treeAmps(setPlug(b, 'VIN', undefined)).size === 0, 'das Löschen der letzten Angabe stellt den Stand davor wieder her')
  const two: Board = { ...base, netVolts: v12, footprints: [...base.footprints, part('J4', 'Heizung', K, 10, { 1: 'VIN', 2: 'GND' })] }, w = setPlug(setPlug(two, 'MA', { amps: 5 }), '3V3', { amps: 0 })
  ok(/Weitere Klemme an VIN/.test(show(w)) && /Last an J4/.test(show(w)) && /mind\./.test(show(w)), 'eine zweite Klemme an der Versorgung hat eine eigene Zeile und wird erfragt')
  const f = setPlug(w, '#J4', { amps: 8 }); ok(!/mind\./.test(show(f)) && !/Leistung an J4/.test(show(f)) && (treeAmps(f).get('VIN')?.a ?? 0) > 13, 'ihre 8 A stehen in der Zeile und im Eingangsstrom')
  const c = { ...f, rules: { ...rulesOf(f), classes: [{ ...rulesOf(f).classes[0], name: 'Leistung', nets: ['VIN'], current: 40 }] } } as Board; ok(/VIN: in der Netzklasse 40 A/.test(show(c)), 'weicht die Netzklasse ab, steht der Widerspruch da')
  ok(/Einschaltstrom/.test(show(f)), 'der nicht gerechnete Einschaltstrom wird genannt')
}
console.log('Übersicht je Netz')
{
  const b = setPlug({ ...base, netVolts: v12, tracks: [{ a: { x: 10, y: 20 }, b: { x: 58, y: 20 }, w: 20, layer: 'F.Cu', net: 2 }] } as unknown as Board, 'MA', { amps: 0.5 }), net = (x: Board) => netElectrics(x, { tree: treeAmps(x) }).nets.find(n => n.name === 'VIN')!
  const least = net(b), full = net(setPlug(b, '3V3', { amps: 0 })), none = netElectrics(b).nets.find(n => n.name === 'VIN')!
  ok(least.current.from === 'tree' && least.current.trust === 'geschaetzt' && none.current.from === 'unknown', `Strom hergeleitet und als Schätzung gekennzeichnet (${least.current.amps})`)
  ok(least.state !== 'ok' && /Mindestwert/.test(JSON.stringify(least)) && !/Mindestwert/.test(JSON.stringify(full)), 'ein Mindestwert ergibt nie „in Ordnung"')
}
console.log('Speichern, Umbenennen, Wechsel mit EasyEDA')
{
  const b: Board = { ...setPlug(setPlug({ ...base, netVolts: v12 }, 'MA', { amps: 5 }), '=3V3', { amps: 0.2 }), loadCases: [{ name: 'Anlauf', load: 150, duty: 1, minutes: 1, on: true }] }, back = loadProject(saveProject(b))
  ok(JSON.stringify(back.plugs) === JSON.stringify(b.plugs) && JSON.stringify(back.loadCases) === JSON.stringify(b.loadCases), 'Speichern und Öffnen behält Angaben und Betriebsfälle')
  ok(loadProject(saveProject(base)).plugs === undefined, 'ein Projekt ohne Angaben bleibt ohne')
  const named = { ...b, nets: NETS.map(n => n === 'MA' ? 'MOTOR_A' : n === '3V3' ? 'VCC3' : n) }, moved = moveNetSettings(b, named, [{ from: 'MA', to: 'MOTOR_A' }, { from: '3V3', to: 'VCC3' }], 'name').board
  ok(moved.plugs?.MOTOR_A?.amps === 5 && moved.plugs?.['=VCC3']?.amps === 0.2 && !moved.plugs?.MA, `Angaben wandern mit dem Netznamen (${JSON.stringify(moved.plugs)})`)
  const i = inputsOf(b, base), fresh = withInputs(named === b ? base : { ...base, nets: named.nets }, i)
  ok(fresh.board.plugs?.MOTOR_A?.amps === 5 && fresh.board.loadCases?.length === 1 && fresh.said.some(s => /Stecker/.test(s)), `nach dem Neuladen aus EasyEDA wieder da, auch am umbenannten Netz (${fresh.said.join(', ')})`)
  ok(keepOwn(b, base).plugs?.MA?.amps === 5, 'und beim Ersetzen des Stands')
  const more = { ...b, plugs: { ...b.plugs, '>MA': { amps: 2 }, '=MA': { amps: 3 }, '#U1': { watts: 1 } } }, late = withInputs({ ...base, nets: named.nets }, inputsOf(more, base)).board.plugs
  ok(late?.['>MOTOR_A']?.amps === 2 && late['=MOTOR_A']?.amps === 3 && late['#U1']?.watts === 1, 'Ladestrom, Schiene und Teil wandern ebenfalls mit')
  const gone = withInputs({ ...base, nets: base.nets.map(() => ''), footprints: [] }, inputsOf(more, base)), again = withInputs({ ...base, nets: named.nets }, { waiting: gone.waiting })
  ok(!gone.board.plugs?.MA && !!gone.waiting?.plugs?.MA && gone.lost.some(x => /MA/.test(x)) && again.board.plugs?.MOTOR_A?.amps === 5, `verschwindet das Netz, bleibt die Angabe zurückgelegt und kommt mit ihm wieder (${gone.lost.join(', ')})`)
  const ref = renameMentions(more, { refs: new Map([['U1', 'U7']]), nets: new Map() }); ok(ref.plugs?.['#U7']?.watts === 1 && !ref.plugs?.['#U1'], 'neu nummeriert: Die Angabe bleibt beim selben Teil')
}
console.log(fails ? `\n${fails} Fehler` : '\nalles in Ordnung'); process.exit(fails ? 1 : 0)
