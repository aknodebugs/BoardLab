// Werkzeuge nehmen nichts Unsinniges still an: Bereiche von Bezeichnern, Via-Regeln, Arten der Regelprüfung, Koordinaten neben der Platine,
// Obergrenzen beim Planen, mehrstufig abgeleitete Symbole.        npx tsx tests/werkzeuggrenzen.ts
import './fixtures/heim'
import { baseOf, fillPins, joinChain, symFromRow, type LibSymbol, type SymRow } from '../src/core/library/kicadLib'
import { expandRefs } from '../src/mcp/hand'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type Reply = { content: { type: string; text?: string }[]; isError?: boolean }
function desk() {
  const s = new Session(), t = new Map<string, (a: unknown) => Promise<Reply>>()
  registerTools({ registerTool: (n: string, _: unknown, run: (a: unknown) => Promise<Reply>) => { t.set(n, run); return {} }, server: { setRequestHandler() { /* nicht nötig */ }, _requestHandlers: new Map() } } as never, s)
  return { s, call: async (n: string, a: Record<string, unknown> = {}) => { const r = await t.get(n)!(a), out = r.content.map(c => c.text ?? '').join('\n'); return { bad: !!r.isError, out } } }
}
const thrown = (f: () => unknown): string => { try { f(); return '' } catch (e) { return (e as Error).message } }

console.log('Bereiche von Bezeichnern')
{
  for (const x of ['R1-R4', 'R4-R1', 'R1–R4', 'R1..R4', 'R1…R4', 'R1 - R4', 'R1 bis R4', 'R1-4']) ok(expandRefs([x]).join() === 'R1,R2,R3,R4', `„${x}" → ${expandRefs([x]).join(' ')}`)
  ok(expandRefs(['R1, R3', 'C2']).join() === 'R1,R3,C2' && expandRefs(['X1-2'], r => r === 'X1-2').join() === 'X1-2', 'Aufzählung; ein vorhandener Name mit Bindestrich bleibt')
  ok(/verschiedenen Arten/.test(thrown(() => expandRefs(['R1-C4']))) && /höchstens 500/.test(thrown(() => expandRefs(['R1-R999999']))), 'R1-C4 und R1-R999999 werden abgelehnt')
  const { s, call } = desk(); await call('new_project', { name: 'k', width: 60, height: 40 })
  const odd = await call('schematic_apply', { parts: [{ refs: ['-', 'R1'], symbol: 'Device:R', value: '1k', footprint: '0603' }], nets: {} })
  ok(odd.bad && /geht nicht als Bezeichner/.test(odd.out) && !s.need().footprints.length, 'unsinniger Name: Fehlermeldung, nichts angelegt')
}

console.log('Regeln, Prüfung, Lage')
{
  const { s, call } = desk(); await call('new_project', { name: 'k', width: 60, height: 40 })
  await call('schematic_apply', { parts: [{ refs: ['R1-R6'], symbol: 'Device:R', value: '1k', footprint: '0603' }], nets: { GND: ['R1.1', 'R2.1'], A: ['R1.2', 'R2.2'] } })
  const rules = JSON.stringify(s.getRules().rules)
  const v1 = await call('set_rules', { via_drill: 0.6, via_diameter: 0.4 }), v2 = await call('set_rules', { via_drill: 0.6, via_diameter: 0.65 }), v3 = await call('set_net_rules', { rules: [{ nets: ['GND'], via_drill: 0.6, via_diameter: 0.4 }] })
  ok(v1.bad && /Bohrung \(0,6 mm\) muss kleiner als der Außendurchmesser \(0,4 mm\)/.test(v1.out) && v3.bad && /muss kleiner/.test(v3.out), 'Bohrung größer als das Via: abgelehnt, auch je Netz')
  ok(v2.bad && /0,025 mm.*mindestens 0,05 mm/.test(v2.out) && JSON.stringify(s.getRules().rules) === rules, 'Restring unter 0,05 mm (JLCPCB): abgelehnt, Regeln unverändert')
  ok(!(await call('set_rules', { via_drill: 0.3, via_diameter: 0.6 })).bad, '0,3 in 0,6 mm geht')
  const k = await call('run_drc', { kind: 'clearence' })
  ok(k.bad && /Art clearence gibt es nicht\. Vorhanden: short, open/.test(k.out) && !(await call('run_drc', { kind: 'clearance' })).bad, 'unbekannte Art der Regelprüfung wird genannt')
  ok(!/liegt neben/.test((await call('add_via', { net: 'GND', x: 10, y: 10 })).out), 'Via auf der Platine: kein Hinweis')
  const via = await call('add_via', { net: 'GND', x: -500, y: -500 }), tr = await call('add_track', { net: 'GND', layer: 'top', points: [{ x: -500, y: -500 }, { x: -490, y: -500 }] }), hole = await call('add_hole', { size: 'M3', at: [{ x: -100, y: 0 }] })
  ok([via, tr, hole].every(r => !r.bad && /liegt neben der Platine/.test(r.out)), 'Via, Bahn und Loch neben der Platine: sofort genannt')
  const lay = JSON.parse((await call('check_layout')).out) as { problems: { kind: string }[]; problems_total: number }
  ok(lay.problems.filter(p => p.kind === 'outside').length === 2 && lay.problems_total === 2, 'check_layout nennt beide Stellen')
  s.board = { ...s.need(), tracks: [], vias: [] }; await call('auto_place')
  const small = await call('set_outline', { shape: 'rect', width: 5, height: 5 })
  ok(/6 Bauteile liegen neben der Platine: R1, R2/.test(small.out), 'zu kleiner Umriss: Bauteile daneben genannt')
}

console.log('Obergrenzen beim Planen')
{
  const { call } = desk(), T = 'ESP32-S3, 12 V'
  for (const f of [{ kind: 'load', amps: 1e7 }, { kind: 'load', volts: 1e6 }, { kind: 'button', count: 1e6 }]) { const r = await call('plan_design', { text: T, functions: [f] }); ok(r.bad && /nicht möglich, höchstens 1000/.test(r.out), `${JSON.stringify(f)}: abgelehnt`) }
  ok(!(await call('plan_design', { text: T, functions: [{ kind: 'load', amps: 2, volts: 12, count: 3 }] })).bad, 'übliche Werte gehen')
  ok(/möglich sind 20000/.test((await call('plan_design', { text: 'Relais schalten. '.repeat(3000) })).out) && /ohne Leerzeichen/.test((await call('plan_design', { text: 'x'.repeat(15000) })).out), 'zu langer Text und Zeichensalat: klare Meldung')
  const s = new Session(); s.deadline = Date.now() - 1
  ok(/dauert zu lange/.test(thrown(() => s.planDesign({ text: T } as never))), 'die Frist des Aufrufs gilt auch für die Wunschanalyse')
}

console.log('Abgeleitete Symbole, Suche')
{
  const many = JSON.parse((await desk().call('search_library', { kind: 'symbol', query: Array.from({ length: 23 }, (_, i) => `Teil${i}`).join('|') })).out) as { not_searched?: string[] }
  ok(many.not_searched?.join() === 'Teil20,Teil21,Teil22', 'über 20 Suchbegriffe: die übrigen werden genannt')
  const sym = (name: string, ext: string, pins = 0) => ({ name, extends: ext, props: { Value: name }, pins: Array.from({ length: pins }, (_, i) => ({ num: String(i + 1) })), shapes: [], units: 1, hideNames: false, hideNumbers: false }) as unknown as LibSymbol
  const lib = new Map([sym('C', 'B'), sym('B', 'A'), sym('A', '', 8), sym('X', 'Y'), sym('Y', 'X')].map(s => [s.name, s]))
  const full = (n: string) => { const chain = [lib.get(n)!]; for (let b = baseOf(chain, 'T'); b; b = baseOf(chain, 'T')) chain.push(lib.get(b)!); return joinChain(chain) }
  ok(full('C').pins.length === 8 && full('C').props.Value === 'C' && full('A').pins.length === 8, 'zwei Stufen: Pins vom Ursprung, Eigenschaften vom gewünschten Symbol')
  ok(/erbt im Kreis \(X → Y → X\)/.test(thrown(() => full('X'))), 'Kreis wird gemeldet')
  const rows = ([['T', 'C', '', '', '', '', 0, 'B', ''], ['T', 'B', '', '', '', '', 8, 'A', ''], ['T', 'A', '', '', '', '', 8, '', ''], ['T', 'X', '', '', '', '', 0, 'Y', ''], ['T', 'Y', '', '', '', '', 0, 'X', '']] as SymRow[]).map(symFromRow)
  ok(fillPins(rows).map(e => e.pins).join() === '8,8,8,0,0', 'Verzeichnis: fehlende Pinzahl aus der Kette, Kreis bleibt bei 0')
}
console.log(failed ? `\n${failed} FEHLER` : '\nwerkzeuggrenzen: alles bestanden')
process.exit(failed ? 1 : 0)
