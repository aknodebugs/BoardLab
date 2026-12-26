// Ganze Entwürfe über die Werkzeuge, so wie Claude sie aufruft: Was eine richtige Platine zu Unrecht aufhielt und was eine falsche durchließ.
// npx tsx tests/entwurfsfunde.ts            Sollwerte stehen bei den Fällen.
import './fixtures/heim'
import { loadProject, saveProject } from '../src/core/edit/project'
import { layoutQuality } from '../src/core/quality/quality'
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
//ENDE
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
