// Ganze Entwürfe über die Werkzeuge, so wie Claude sie aufruft: Was eine richtige Platine zu Unrecht aufhielt und was eine falsche durchließ.
// npx tsx tests/entwurfsfunde.ts            Sollwerte stehen bei den Fällen.
import './fixtures/heim'
import { loadProject, saveProject } from '../src/core/edit/project'
import { netCurrents } from '../src/core/current/ampacity'
import { pinText } from '../src/core/design/finish'
import { misread } from '../src/core/design/labels'
import { checkLayout } from '../src/core/edit/copper'
import { detachForeign } from '../src/mcp/handPlace'
import { layoutQuality } from '../src/core/quality/quality'
import { netVoltages } from '../src/core/review/voltages'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type Reply = { content: { type: string; text?: string }[]; isError?: boolean }
export function desk(text?: string) {
  const s = new Session(), t = new Map<string, (a: unknown) => Promise<Reply>>()
  registerTools({ registerTool: (n: string, _: unknown, run: (a: unknown) => Promise<Reply>) => { t.set(n, run); return {} }, server: { setRequestHandler() { /* nicht nötig */ }, _requestHandlers: new Map() } } as never, s)
  if (text) s.board = loadProject(text)
  const call = async (n: string, a: Record<string, unknown> = {}) => { const r = await t.get(n)!(a), out = r.content.map(c => c.text ?? '').join('\n'); if (r.isError) throw new Error(`${n}: ${out.slice(0, 800)}`); return out }
  return { s, call, verdict: async () => JSON.parse(await call('release_check')) as { verdict: string; blockers: string[]; open_points: string[]; not_checked: string[]; layout: { score: number | null } } }
}
type Desk = ReturnType<typeof desk>
/** plan_design mit den ersten Vorschlägen beantworten, dann bauen */
async function bau(text: string, functions: Record<string, unknown>[], answers: Record<string, string> = {}): Promise<{ d: Desk; plan: Record<string, unknown> }> {
  const d = desk(), an = { ...answers }
  let p = JSON.parse(await d.call('plan_design', { text, functions, answers: an })) as { open_questions?: { field: string; options: string[] }[] } & Record<string, unknown>
  for (let i = 0; i < 4 && p.open_questions?.length; i++) { for (const q of p.open_questions) an[q.field] = q.options[0]; p = JSON.parse(await d.call('plan_design', { text, functions, answers: an })) }
  await d.call('build_design', { approval: 'confirmed' })
  return { d, plan: p }
}
const alles = (v: { blockers: string[]; open_points: string[] }) => [...v.blockers, ...v.open_points].join(' | ') || 'nichts offen'

console.log('Platine nur mit Fertigmodul')
{
  const { d } = await bau('Raspberry Pi Pico mit 4 Tastern und 4 LEDs über USB', [{ kind: 'button', name: 'Taster', count: 4 }, { kind: 'led', name: 'LED', count: 4 }])
  const v = await d.verdict(); ok(v.layout.score !== null && v.verdict !== 'nicht fertig', `Pico mit Tastern und LEDs: Note ${v.layout.score}, ${v.verdict} (${alles(v).slice(0, 200)})`)
  const b = d.s.board!, leer = { ...b, tracks: [], vias: [], zones: [] }; ok(layoutQuality(leer).score === null, 'dieselbe Platine ohne Bahnen: nicht bewertbar')
  const halb = { ...b, tracks: b.tracks.slice(0, 6), vias: [], zones: [] }; ok(layoutQuality(halb).score === null, 'kaum verlegt: nicht bewertbar')
  const ic = { ...b, footprints: b.footprints.map(f => /^(A|U)\d/.test(f.ref) ? { ...f, value: 'STM32G031', lib: 'Package_QFP:LQFP-48' } : f) }; ok(layoutQuality(ic).notJudged.some(x => /Stützkondensatoren|Versorgung/.test(x)), 'mit einem echten Baustein bleibt die fehlende Messung genannt')
}
console.log('Änderung an der fertigen Platine')
{
  const { d } = await bau('ESP32-S3 mit zwei Pumpen 12 V je 1 A, Netzteil 12 V, Eingangsschutz', [{ kind: 'load', name: 'Pumpe', count: 2, volts: 12, amps: 1 }, { kind: 'supply_in', name: 'Netzteil', volts: 12 }])
  const fertig = saveProject(d.s.board!), v0 = await d.verdict(); ok(!v0.blockers.length && !v0.open_points.some(x => /Aufdruck|Freilauf|Zuleitung|eingetragen/.test(x)), `frisch gebaut: ${alles(v0).slice(0, 160)}`)
  const net = (b: Desk, n: string) => netCurrents(b.s.board!).get(b.s.board!.nets.indexOf(n))?.current ?? 0, j = d.s.board!.footprints.find(f => /^J/.test(f.ref) && f.pads.some(p => d.s.board!.nets[p.net] === 'LOAD1_N'))!.ref
  // Knotenregel: 4 A und 1 A hinter derselben Klemme sind mindestens 5 A
  const a = desk(fertig), r = await a.call('set_net_rules', { rules: [{ nets: ['LOAD1_N'], current: 4 }] }); ok(net(a, 'VIN') >= 5 && net(a, 'VIN_RAW') >= 5 && /Zuleitung angehoben/.test(r) && /VIN_RAW/.test(r), `Ausgang auf 4 A: Zuleitung ${net(a, 'VIN')} A, in der Antwort genannt`)
  const va = await a.verdict(); ok(va.verdict !== 'bestellfertig', `Urteil danach: ${va.verdict} (${alles(va).slice(0, 220)})`)
  const own = desk(fertig); await own.call('set_net_rules', { rules: [{ nets: ['LOAD1_N'], current: 4 }, { nets: ['VIN', 'VIN_RAW', 'VIN_EXT'].filter(n => own.s.board!.nets.includes(n)), current: 3 }] }); ok(net(own, 'VIN') === 3, 'selbst genannter Zuleitungsstrom bleibt stehen'); ok((await own.verdict()).open_points.some(x => /3 A eingetragen/.test(x)), 'und steht als offener Punkt da')
  // Pins einer Klemme getauscht: Aufdruck folgt, alte Bahnen gehen weg
  const w = (x: Desk, ref: string) => { const b = x.s.board!, f = b.footprints.find(q => q.ref === ref)!, v = netVoltages(b); return misread(b, n => pinText(b, n, v)).length === 0 && f.pads.every(p => { const t = b.texts.filter(q => q.auto && q.text === pinText(b, p.net, v)); return !p.net || t.some(q => Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) < 12) }) }
  const c = desk(fertig), jf = c.s.board!.footprints.find(f => f.ref === j)!, k = jf.pads.find(p => c.s.board!.nets[p.net] === 'LOAD1_N')!.num, o = jf.pads.find(p => p.num !== k)!, on = c.s.board!.nets[o.net]
  ok(w(c, j), `vorher richtig beschriftet (${j})`)
  const t = await c.call('schematic_apply', { disconnect: [`${j}.${k}`, `${j}.${o.num}`], nets: { LOAD1_N: [`${j}.${o.num}`], [on]: [`${j}.${k}`] } }); ok(w(c, j) && /Aufdruck angepasst/.test(t), 'Pins getauscht: Aufdruck folgt dem Netz')
  ok(!checkLayout(c.s.board!).clashes.some(x => x.short), 'keine alten Bahnen an umgehängten Pins')
  const q = desk(fertig), tx = q.s.board!.texts.find(x => x.auto && x.text === 'AUS1-')!; q.s.board = { ...q.s.board!, texts: q.s.board!.texts.map(x => x === tx ? { ...x, text: 'AUS7-' } : x) }; ok((await q.verdict()).open_points.some(x => /Aufdruck passt nicht/.test(x)), 'falscher Aufdruck: offener Punkt')
  const g = desk(fertig), b0 = g.s.board!, W = b0.bbox.maxX - b0.bbox.minX, H = b0.bbox.maxY - b0.bbox.minY, n0 = (b0.pours ?? []).filter(p => p.outline.length === 4).length; await g.call('set_board_size', { width: W + 10, height: H + 10 })
  ok(n0 > 0 && g.s.board!.pours!.filter(p => Math.max(...p.outline.map(z => z.x)) >= b0.bbox.maxX + 9.9).length >= 1, 'größere Platine: Massefläche wächst mit')
  // gefüllt ist sie sofort: beim Vergrößern bis zum neuen Rand, beim Verkleinern nicht darüber hinaus
  const far = (x: Desk) => Math.max(...x.s.board!.zones.filter(z => z.filled && x.s.board!.nets[z.net] === 'GND').flatMap(z => z.polys.flat().map(p => p.x)))
  ok(far(g) > b0.bbox.maxX + 9 && far(g) < b0.bbox.maxX + 10, `Füllung reicht bis ${far(g).toFixed(1)} mm von ${(b0.bbox.maxX + 10).toFixed(1)} mm`)
  const s = desk(fertig); await s.call('set_board_size', { width: W - 0.5, height: H - 0.5 }); ok(far(s) < b0.bbox.maxX - 0.5, `kleiner: Füllung endet bei ${far(s).toFixed(1)} mm vor der Kante`)
  // Eine Bahn, die quer über das Pad läuft statt dort zu enden
  const m = desk(fertig).s.board!, f0 = m.footprints.find(f => f.pads.some(p => p.net && p.type !== 'np_thru'))!, p0 = f0.pads.find(p => p.net && p.type !== 'np_thru')!, L = p0.layers.find(l => m.copperLayers.includes(l)) ?? 'F.Cu', alt = m.nets.findIndex((n, i) => i > 0 && i !== p0.net)
  const quer = { ...m.tracks[0], a: { x: p0.at.x - 8, y: p0.at.y }, b: { x: p0.at.x + 8, y: p0.at.y }, layer: L, net: alt, w: 0.3 }, weit = { ...quer, a: { x: p0.at.x - 8, y: p0.at.y + 30 }, b: { x: p0.at.x + 8, y: p0.at.y + 30 } }
  const cut = detachForeign({ ...m, tracks: [quer, weit], vias: [] }, [p0]).board.tracks; ok(!cut.includes(quer) && cut.some(z => z.a.y === weit.a.y), 'durchlaufende Bahn am umgehängten Pin entfernt, entfernte Bahn bleibt')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
