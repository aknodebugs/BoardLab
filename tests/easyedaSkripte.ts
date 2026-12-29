// Der Code, den BoardLab im Editor von EasyEDA Pro ausführt (mcp/easyeda/scripts.ts), gegen einen nachgebildeten Editor: was gelöscht
// wird und was stehen bleibt, und dass vor einem Fehler nichts verloren geht. Ohne EasyEDA.  Start: npx tsx tests/easyedaSkripte.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOARD, DRAW, PUSH, ROUTE, SCHEMATIC } from '../src/mcp/easyeda/scripts'
import { Easy } from '../src/mcp/easyeda/link'

let failed = 0
const ok = (c: unknown, t: string) => { if (c) console.log('  ok  ' + t); else { failed++; console.log('  FEHLER  ' + t) } }
type O = Record<string, unknown>
let seq = 0
/** Objekt mit getState_X() je Feld, wie der Editor sie herausgibt */
const item = (o: O) => { const x: O = { PrimitiveId: 'p' + ++seq, ...o }; return new Proxy(x, { get: (t, k) => typeof k === 'string' && k.startsWith('getState_') ? () => t[k.slice(9)] : typeof k === 'string' && k.startsWith('setState_') ? (v: unknown) => { t[k.slice(9)] = v } : k === 'done' ? async () => undefined : k === 'raw' ? t : (t as never)[k] }) as unknown as O & { raw: O } }
const id = (x: O) => (x as unknown as { getState_PrimitiveId(): string }).getState_PrimitiveId()
/** Vorrat einer Objektart; create baut aus den Argumenten ein Objekt */
const store = (first: ReturnType<typeof item>[], create: (...a: never[]) => O | null) => { const s = { list: first, log: [] as string[], getAll: async () => [...s.list], getAllPrimitiveId: async () => s.list.map(id), delete: async (i: string | string[]) => { s.log.push('delete'); s.list = s.list.filter(x => ![i].flat().includes(id(x))); return true }, create: async (...a: never[]) => { s.log.push('create'); const o = create(...a); if (!o) return undefined; const x = item(o); s.list.push(x); return x } }; return s }
const run = async (code: string, eda: O, args: O): Promise<O> => await (new (Object.getPrototypeOf(async () => undefined).constructor as FunctionConstructor)('eda', '__CLI__', 'EPCB_AutoRoutingOptimization', 'EPCB_AutoRoutingExistingPrimitiveMode', code) as unknown as (...a: unknown[]) => Promise<O>)(eda, { args }, { COMPLETION: 'gründlich' }, { KEEP: 'keep' })
const fail = async (p: Promise<unknown>) => { try { await p; return '' } catch (e) { return (e as Error).message } }

const board = { name: 'Board1', pcb: { uuid: 'pcb' }, schematic: { uuid: 'sch' } }
const common = (): O => ({
  dmt_EditorControl: { openDocument: async () => 't', waitForDocumentReady: async () => true, activateDocument: async () => undefined }, dmt_Project: { waitForReady: async () => true }, dmt_Board: { getAllBoardsInfo: async () => [board] }
})
function pcb(o: { failVia?: boolean; failSync?: boolean; arcs?: O[] } = {}) {
  const line = (net: string, a: number[], more: O = {}) => item({ Net: net, Layer: 1, StartX: a[0], StartY: a[1], EndX: a[2], EndY: a[3], LineWidth: 10, ...more }), via = (net: string, x: number, more: O = {}) => item({ Net: net, X: x, Y: 0, ViaType: 0, ...more })
  const lines = store([line('A', [0, 0, 100, 0]), line('A', [0, 50, 100, 50], { PrimitiveLock: true })], (net: string, layer: number, a: number, b: number, c: number, d: number) => ({ Net: net, Layer: layer, StartX: a, StartY: b, EndX: c, EndY: d }))
  const vias = store([via('A', 10), via('A', 20, { PrimitiveLock: true }), via('A', 30, { ViaType: 1 }), via('A', 40, { PrimitiveId: 'abcdef0123456789e12' })], (net: string, x: number, y: number) => o.failVia ? null : { Net: net, X: x, Y: y })
  const pours = store([item({ Net: 'GND', Layer: 2, PourName: 'GND 2' }), item({ Net: 'GND', Layer: 2, PourName: 'Kühlfläche' })], (net: string, layer: number, _p: never, _f: never, _s: never, name: string) => ({ Net: net, Layer: layer, PourName: name }))
  const groups: string[] = [], none = store((o.arcs ?? []).map(a => item({ Net: 'A', Layer: 1, StartX: 0, StartY: 200, EndX: 100, EndY: 300, ArcAngle: 90, LineWidth: 10, ...a })), () => ({})); let back: (() => void) | null = null, saved = 0
  const keep = () => { const l = [...lines.list], v = [...vias.list], p = [...pours.list]; return () => { lines.list = l; vias.list = v; pours.list = p } }
  const eda = { ...common(), pcb_MathPolygon: { createPolygon: (x: unknown) => x }, pcb_Primitive: { getPrimitivesBBox: async () => null }, pcb_Layer: { getAllLayers: async () => [] }, pcb_PrimitiveComponent: { getAll: async () => [] }, pcb_PrimitiveLine: lines, pcb_PrimitiveArc: none, pcb_PrimitiveVia: vias, pcb_PrimitivePour: { ...pours, getAll: () => pours.getAll(), delete: (x: string[]) => pours.delete(x), rebuildAllCopperRegions: async () => [] }, pcb_PrimitivePolyline: none,
    pcb_Document: { getCanvasOrigin: async () => ({ offsetX: 0, offsetY: 0 }), beginCommandGroup: async () => { groups.push('auf'); back = keep(); return { groupId: 'g' } }, commitCommandGroup: async () => { groups.push('fest'); return true }, rollbackCommandGroup: async () => { groups.push('zurück'); back?.(); return true }, undoLastCommandGroup: async () => { groups.push('rückgängig'); back?.(); return true }, importChanges: async () => !o.failSync, save: async () => { saved++; return true } } }
  return { eda, lines, arcs: none, vias, pours, groups, saves: () => saved }
}
/** Schaltplan mit U1 (GND an 1, 40 und 41, dazu VCC und NC) und R1; Leitungen: U1.VCC an „ALT", R1.1 und R1.2 gemeinsam an „X" */
function sch(o: { noWire?: string; codes?: string[]; slow?: number } = {}) {
  const pin = (num: string, name: string, x: number, y: number, rot = 180) => item({ PinNumber: num, PinName: name, X: x, Y: y, Rotation: rot })
  const parts = new Map<string, { c: ReturnType<typeof item>; pins: ReturnType<typeof item>[]; box: number[] }>()
  const put = (ref: string, x: number, y: number, pins: ReturnType<typeof item>[], lcsc = 'C1') => { const c = item({ ComponentType: 'part', Designator: ref, SupplierId: lcsc, X: x, Y: y }); parts.set(id(c), { c, pins, box: [x - 30, y - 60, x + 30, y + 60] }); return c }
  put('U1', 500, 500, [pin('1', 'GND', 460, 540), pin('40', 'GND', 460, 520), pin('41', 'GND', 460, 500), pin('5', 'VCC', 460, 480), pin('9', 'NC', 460, 460)]); put('R1', 800, 500, [pin('1', '1', 760, 500), pin('2', '2', 760, 480)])
  const wires = store([item({ Net: 'ALT', Line: [460, 480, 440, 480] }), item({ Net: 'X', Line: [760, 500, 760, 480] })], (line: number[], net: string) => net === o.noWire ? null : { Net: net, Line: line })
  const eda = { ...common(), dmt_Schematic: { getAllSchematicPagesInfo: async () => [{ uuid: 'b1', parentSchematicUuid: 'sch' }], createSchematicPage: async () => null }, sch_Document: { save: async () => true }, sch_Drc: { check: async () => [] }, sch_PrimitiveWire: wires,
    lib_Device: { getByLcscIds: async (l: string[]) => l.filter(c => (o.codes ?? []).includes(c)).map(c => ({ uuid: c, libraryUuid: 'l', supplierId: c })) },
    sch_Primitive: { getPrimitivesBBox: async ([i]: string[]) => { const p = parts.get(i); return p ? { minX: p.box[0], minY: p.box[1], maxX: p.box[2], maxY: p.box[3] } : null } },
    sch_PrimitiveComponent: { getAll: async () => [...parts.values()].map(p => p.c), getAllPinsByPrimitiveId: async (i: string) => parts.get(i)!.pins, delete: async (i: string) => { parts.delete(i); return true }, modify: async (i: string, m: { designator?: string }) => { if (m.designator) parts.get(i)!.c.raw.Designator = m.designator; return true },
      create: async (d: { uuid: string }, x: number, y: number) => { if (o.slow && x > -2000) await new Promise(r => setTimeout(r, o.slow)); return put('?', x, y, [pin('1', 'A', x - 40, y), pin('2', 'B', x + 40, y, 0)], d.uuid) } } }
  const refs = () => [...parts.values()].map(p => p.c.raw.Designator as string).sort().join(), nets = () => wires.list.map(w => `${w.raw.Net} ${(w.raw.Line as number[]).slice(0, 2)}`).sort().join(' | ')
  return { eda, wires, refs, nets }
}

console.log('Platine: Löschen und Übertragen')
{
  const p = pcb(), r = await run(BOARD, p.eda, { clear: true }) as { cleared: number; kept: object }
  ok(r.cleared === 2 && JSON.stringify(r.kept) === '{"locked":2,"blind_vias":1,"part_vias":1}' && p.lines.list.length === 1 && p.vias.list.length === 3, 'Löschen: Gesperrtes, Vias zwischen Innenlagen und Vias eines Bauteils bleiben und werden genannt')
  ok(p.groups.join() === 'auf,fest' && p.saves() === 1, 'die Schritte sind ein einziger Rückgängig-Schritt')
  const q = pcb({ failSync: true }); ok(/nicht übernommen/.test(await fail(run(BOARD, q.eda, { clear: true, sync: true }))) && q.groups.at(-1) === 'rückgängig' && q.lines.list.length === 2 && q.saves() === 0, 'Schaltplan nicht übernommen: Das Gelöschte kommt zurück')
  const u = pcb(), lines = [['A', 1, 0, 0, 100, 0, 10], ['A', 1, 20, 50, 80, 50, 10]], vias = [['A', 10, 0, 24, 12], ['A', 20, 0, 24, 12]], s = await run(PUSH, u.eda, { copper: true, lines, vias }) as { created: number; kept: object }
  ok(s.created === 2 && u.lines.list.length === 2 && u.vias.list.length === 4 && !!s.kept, 'Übertragen: Was unter gesperrtem Kupfer liegt, entsteht nicht doppelt')
  const v = pcb({ failVia: true }); ok(/Via von A/.test(await fail(run(PUSH, v.eda, { copper: true, lines, vias }))) && v.groups.at(-1) === 'zurück' && v.lines.list.length === 2 && v.vias.list.length === 4 && v.saves() === 0, 'schlägt es mittendrin fehl, ist alles wie vorher')
  const f = pcb(); await run(BOARD, f.eda, { pours: [{ net: 'GND', layer: 2, poly: [0, 0, 'L', 10, 0, 10, 10, 0, 0] }] }); ok(f.pours.list.map(x => x.raw.PourName).join() === 'Kühlfläche,GND 2', 'eine eigene Fläche des Nutzers im selben Netz bleibt')
}

console.log('Platine: einzelne Bahnen und Vias')
{
  const p = pcb(), none = { lines: [], vias: [] }, r = await run(DRAW, p.eda, { cut: { lines: [['A', 1, 100, 0, 0, 0, 10]], vias: [['A', 10, 0, 24, 12]] }, lines: [['A', 1, 0, 9, 50, 9, 10]], vias: [['A', 60, 0, 24, 12]] }) as { cut: number; made: number }
  ok(r.cut === 2 && r.made === 2 && p.lines.list.length === 2 && p.vias.list.length === 4 && p.groups.join() === 'auf,fest' && p.saves() === 1, 'die genannte Bahn (auch verkehrt herum) und das Via weg, Neues da, ein Rückgängig-Schritt')
  const q = pcb(); ok(/gesperrt/.test(await fail(run(DRAW, q.eda, { cut: { lines: [['A', 1, 0, 0, 100, 0, 10], ['A', 1, 0, 50, 100, 50, 10]], vias: [] }, lines: [], vias: [] }))) && q.lines.list.length === 2 && q.saves() === 0, 'Gesperrtes: nichts geändert, auch das Freie nicht')
  const h = pcb(), hr = await run(DRAW, h.eda, { skip: true, cut: { lines: [['A', 1, 0, 0, 100, 0, 10], ['A', 1, 0, 50, 100, 50, 10]], vias: [] }, lines: [['A', 1, 0, 9, 50, 9, 10]], vias: [] }) as { locked?: string[] }
  ok(hr.locked?.join() === 'A' && h.lines.list.length === 2 && h.saves() === 0, 'mit skip nennt er die Netze mit Gesperrtem und ändert nichts')
  const arcs = [['A', 1, 100, 300, 0, 200]], one = pcb({ arcs: [{}] }), ar = await run(DRAW, one.eda, { cut: { lines: [], vias: [], arcs }, lines: [], vias: [] }) as { cut: number }
  ok(ar.cut === 1 && !one.arcs.list.length, 'ein Bogen wird als Bogen gefunden und entfernt, auch verkehrt herum')
  const ring = pcb({ arcs: [{}, { ArcAngle: -90 }] }); ok(/dieselben Enden/.test(await fail(run(DRAW, ring.eda, { cut: { lines: [], vias: [], arcs }, lines: [], vias: [] }))) && ring.arcs.list.length === 2, 'zwei Bögen mit denselben Enden: keiner wird auf Verdacht entfernt')
  const two = pcb({ arcs: [{ PrimitiveLock: true }] }); ok(/gesperrt/.test(await fail(run(DRAW, two.eda, { cut: { lines: [], vias: [], arcs }, lines: [], vias: [] }))) && two.arcs.list.length === 1, 'ein gesperrter Bogen bleibt')
  const gone = pcb(), want = { cut: { lines: [['A', 1, 0, 0, 100, 0, 10], ['A', 1, 0, 77, 100, 77, 10]], vias: [] }, lines: [['A', 1, 0, 9, 50, 9, 10]], vias: [] }
  ok(/nicht mehr so da/.test(await fail(run(DRAW, gone.eda, want))) && gone.lines.list.length === 2 && (await run(DRAW, gone.eda, { ...want, skip: true }) as { missing: string[] }).missing.join() === 'A' && gone.saves() === 0, 'was in EasyEDA nicht mehr daliegt, wird genannt statt übergangen')
  const v = pcb({ failVia: true }); ok(/Via von A/.test(await fail(run(DRAW, v.eda, { cut: none, lines: [['A', 1, 0, 9, 50, 9, 10]], vias: [['A', 60, 0, 24, 12]] }))) && v.lines.list.length === 2 && v.saves() === 0, 'schlägt es mittendrin fehl, ist alles wie vorher')
}

console.log('Platine: Autorouter')
{
  const setup = (states: (string | undefined)[], have: object[] = []) => {
    const p = pcb(), seen: O[] = [], made: string[] = [], away: string[] = []; let stopped = 0, tries = 0
    Object.assign(p.eda.pcb_Document, { startAutoRouting: async (o: O) => { seen.push(o); if (!tries++) throw new Error('noch nicht'); return { jobId: 'j' } }, getAutoJobStatus: async () => { const state = states.length > 1 ? states.shift() : states[0]; return state && { state, progress: 40 } }, cancelAutoJob: async () => { stopped++ } })
    Object.assign(p.eda, { pcb_Drc: { getAllDifferentialPairs: async () => have, createDifferentialPair: async (n: string) => { made.push(n); return true }, deleteDifferentialPair: async (n: string) => { away.push(n); return true } } }); return { p, seen, made, away, stopped: () => stopped }
  }
  const a = setup(['running', 'completed']), r = await run(ROUTE, a.p.eda, { start: { ignore: ['GND'], pairs: [['P', 'N']] }, wait: 5000 }) as { state: string; job: string }
  ok(r.state === 'completed' && r.job === 'j' && a.seen.length === 2 && a.seen[1].optimization === 'gründlich' && a.seen[1].existingPrimitiveMode === 'keep' && (a.seen[1].ignoreNets as string[]).join() === 'GND' && a.p.saves() === 1, 'gründliche Stufe, Fläche ausgenommen, zweiter Anlauf nach einer Ablehnung, gespeichert')
  ok(a.made.join() === 'P_N', 'Paar vorher angemeldet')
  const k = setup(['completed'], [{ positiveNet: 'P', negativeNet: 'N' }]); await run(ROUTE, k.p.eda, { start: { ignore: [], pairs: [['P', 'N']] }, wait: 500 }); ok(!k.made.length && !('ignoreNets' in k.seen[1]), 'schon angemeldetes Paar bleibt')
  const d = setup(['completed'], [{ name: 'P_N', positiveNet: 'P', negativeNet: 'N' }, { name: 'USB', positiveNet: 'DP', negativeNet: 'DM' }]), dr = await run(ROUTE, d.p.eda, { start: { ignore: [], pairs: [['DP', 'X']], drop: [['P', 'N'], ['DP', 'DM']], own: ['P_N'] }, wait: 500 }) as { mine: string[]; gone: string[] }; ok(dr.gone.join() === 'P_N', 'aufgelöste Paare werden gemeldet')
  ok(d.away.join() === 'P_N' && !d.made.length && dr.mine.length === 2 && /DP\/X.*USB/.test(dr.mine[0]) && /DP\/DM.*USB/.test(dr.mine[1]), 'eigene Paare aufgelöst, das Paar des Nutzers bleibt und wird genannt')
  const d2 = setup(['completed'], [{ name: 'P_N', positiveNet: 'P', negativeNet: 'N' }]), r2 = await run(ROUTE, d2.p.eda, { start: { ignore: [], pairs: [['A', 'B']], drop: [['P', 'N']] }, wait: 500 }) as { mine: string[]; made: string[] }
  ok(!d2.away.length && /P\/N/.test(r2.mine[0]) && r2.made.join() === 'A_B', 'gleicher Name beweist nichts: Nur selbst angemeldete Paare löst BoardLab auf')
  const l = setup(['running']), x = await run(ROUTE, l.p.eda, { job: 'j', wait: 500 }) as { state: string; progress: number }; ok(x.state === 'läuft' && x.progress === 40 && !l.stopped() && l.p.saves() === 0, 'dauert es länger: läuft weiter, nichts abgebrochen')
  const u = setup([undefined]); ok((await run(ROUTE, u.p.eda, { job: 'weg', wait: 500 }) as { state: string }).state === 'unbekannt', 'EasyEDA kennt den Auftrag nicht mehr: gesagt statt gewartet')
  const c = setup(['running']); ok((await run(ROUTE, c.p.eda, { job: 'j', stop: true }) as { state: string }).state === 'abgebrochen' && c.stopped() === 1, 'auf Wunsch abgebrochen')
}

console.log('Schaltplan: erst prüfen, dann löschen')
{
  let s = sch({ codes: ['C7'] }); ok(/C99.*Nichts geändert/.test(await fail(run(SCHEMATIC, s.eda, { remove: ['R1'], parts: [{ ref: 'R2', lcsc: 'C99' }] }))) && s.refs() === 'R1,U1' && s.wires.log.length === 0, 'unbekannte Teilenummer: Auch das Entfernen findet nicht statt')
  s = sch({ noWire: 'NEU' }); let r = await run(SCHEMATIC, s.eda, { nets: { NEU: ['U1.VCC'] } }) as { problems: string[]; connected: number; open_pins: string[] }
  ok(r.connected === 0 && /wiederhergestellt/.test(r.problems[0]) && /ALT 460,480/.test(s.nets()), 'EasyEDA legt die neue Leitung nicht an: Die alte steht wieder da')
  s = sch(); r = await run(SCHEMATIC, s.eda, { nets: { Y: ['R1.1'] } }) as never; ok(/hängt mit anderen Pins/.test(r.problems[0]) && !s.wires.log.includes('delete'), 'Leitung mit zwei Pins: nichts gelöscht')
  s = sch(); r = await run(SCHEMATIC, s.eda, { nets: { NEU: ['U1.VCC'] } }) as never; ok(r.connected === 1 && !/ALT/.test(s.nets()) && /NEU 460,480/.test(s.nets()), 'sonst wechselt der Pin das Netz')
}

console.log('Schaltplan: ein Anschluss mit mehreren Nummern')
{
  type R = { problems: string[]; connected: number; open_pins: string[]; unchanged: number }
  for (const key of ['U1.41,40,1', 'U1.41,40,1 GND', 'U1.GND']) { const s = sch(), r = await run(SCHEMATIC, s.eda, { nets: { GND: [key] } }) as R; ok(r.connected === 3 && !r.problems.length && !r.open_pins.length, `„${key}": alle drei verbunden`) }
  let r = await run(SCHEMATIC, sch().eda, { nets: { GND: ['U1.41'] } }) as R; ok(r.connected === 1 && /GND an Pin 1, 40 ist offen, Pin 41 hängt an GND/.test(r.open_pins[0]) && r.open_pins.length === 1, 'nur eine Nummer verbunden: Die offenen gleichen Namens stehen da')
  r = await run(SCHEMATIC, sch().eda, { nets: { GND: ['U1.41,77'] } }) as R; ok(r.connected === 1 && r.problems.join() === 'U1.77: diesen Pin gibt es nicht', 'gibt es eine Nummer nicht, wird sie genannt')
  r = await run(SCHEMATIC, sch().eda, { nets: { GND: ['U1.41 VCC'] } }) as R; ok(r.connected === 0 && r.problems.length === 1, 'Nummer und Name widersprechen sich: nicht geraten')
}

console.log('Großer Schaltplan in mehreren Aufrufen')
{
  const s = sch({ codes: ['C7'], slow: 30 }), a = { parts: [1, 2, 3, 4].map(i => ({ ref: 'C' + i, lcsc: 'C7' })), nets: { GND: ['C1.1', 'C4.1'] }, budget: 45 }
  type R = { placed: string[]; already: string[]; left_parts: string[]; connected: number; erc: unknown; problems: string[] }
  const one = await run(SCHEMATIC, s.eda, a) as R; ok(one.placed.length >= 1 && one.left_parts.length >= 1 && one.connected === 0 && one.erc === null && !one.problems.length, `Zeit um: ${one.placed.length} gesetzt, ${one.left_parts.length} offen, noch keine Netze, nicht als geprüft gemeldet`)
  const two = await run(SCHEMATIC, s.eda, { ...a, budget: 0 }) as R; ok(two.already.length === one.placed.length && !two.left_parts.length && two.connected === 2 && s.refs() === 'C1,C2,C3,C4,R1,U1' && !two.problems.length, 'derselbe Aufruf noch einmal: macht weiter, nichts doppelt')
  const other = await run(SCHEMATIC, s.eda, { parts: [{ ref: 'U1', lcsc: 'C7' }] }) as R; ok(/U1: gibt es schon \(C1\)/.test(other.problems[0]), 'dasselbe Kürzel mit anderem Teil fällt weiter auf')
}

console.log('Leitung zu EasyEDA')
{
  const dir = mkdtempSync(join(tmpdir(), 'leitung-')), fake = (body: string) => { const f = join(dir, `e${++seq}.cjs`); writeFileSync(f, `require('readline').createInterface({ input: process.stdin }).on('line', l => { const m = JSON.parse(l); if (m.method === 'initialize') return console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} })); if (m.id === undefined) return; ${body} })`); return { ...process.env, BOARDLAB_EASYEDA: f } }
  try {
    const big = await Easy.connect(fake("process.stdout.write('x'.repeat(3e6))"), 1e6); ok(/unerwartet groß/.test(await fail(big.call('x'))), 'endlose Antwort: bei der Grenze ist Schluss')
    const dead = await Easy.connect(fake("console.error('Lizenz abgelaufen'); process.exitCode = 3; process.stdin.destroy(); setTimeout(() => process.exit(3), 20)")); ok(/Code 3.*Lizenz abgelaufen/.test(await fail(dead.call('x'))), 'bricht EasyEDA ab, steht sein Grund in der Meldung')
    const fine = await Easy.connect(fake("const t = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: 'ä'.repeat(2e5) }) }] } }) + '\\n'; process.stdout.write(t)")); ok((await fine.call<string>('x')).length === 2e5, 'große Antwort in vielen Stücken kommt heil an'); fine.close()
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
