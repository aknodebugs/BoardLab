// Gemerkte Rechnungen: Nach jeder Änderung an Platine, Angaben oder Wissen über die Teile muss das Urteil dasselbe sein wie an einer frischen Kopie
// ohne jeden Merker. Die Änderungen sind zufällig und bauen aufeinander auf, wie beim Arbeiten.
//   npx tsx tests/gemerkteUrteile.ts [Schritte] [Startwert]
import { trackLoads } from '../src/core/current/ampacity'
import { learnSheets, forgetSheets, type SheetFacts } from '../src/core/datasheet/facts'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { newKnowledge } from '../src/core/memo'
import type { Board } from '../src/core/model'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { valueCoverage } from '../src/core/quality/coverage'
import { boardRelease } from '../src/core/quality/verdict'
import { rulesOf } from '../src/core/rules'
import { zufall } from './fixtures/zufall'
import { muster } from './golden/boards'

const steps = +(process.argv[2] ?? 16), rnd = zufall(+(process.argv[3] ?? 7)), pick = <T,>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)]
interface State { b: Board; notes: { code: string; descr: string; category: string }[]; sheet: boolean }
const sheet = { key: 'XYZ', mpn: 'XYZ', sha: 'x', source: 'hand', at: '1', match: { level: 'genau', found: 'XYZ', page: 1 }, values: [] } as unknown as SheetFacts
const know = (s: State) => { forgetCatalog(); learnCatalog(s.notes); forgetSheets(); if (s.sheet) learnSheets([sheet]) }
type Change = [string, (s: State) => State]
const board = (what: string, f: (b: Board) => Partial<Board>): Change => [what, s => ({ ...s, b: { ...s.b, ...f(s.b) } })], live = (b: Board) => b.nets.filter((n, i) => n && !/GND/i.test(n) && b.tracks.some(t => t.net === i))
const change = (s0: State): Change => {
  const b = s0.b, net = pick(live(b)), i = b.nets.indexOf(net), f = pick(b.footprints.filter(f => f.pads.length > 1)), um = pick([12, 18, 35, 70, 105]), k = pick([0.4, 0.7, 1.5, 3]), v = pick([3.3, 5, 12, 24, 48]), a = pick([0.05, 0.3, 1, 2, 4, 8])
  return pick<Change>([
    board(`Kupfer ${um} µm`, b => ({ copperThickness: Object.fromEntries(b.copperLayers.map(l => [l, um / 1000])) })),
    board(`Platte ${k} mm`, () => ({ thickness: k })),
    board(`Bahnen ${net} × ${k}`, b => ({ tracks: b.tracks.map(t => t.net === i ? { ...t, w: t.w * k } : t) })),
    board(`Vias ${net} weg`, b => ({ vias: b.vias.filter(x => x.net !== i) })),
    board('Flächen weg', b => ({ zones: b.zones.slice(1) })),
    board(`${f.ref} nicht bestückt`, b => ({ footprints: b.footprints.map(x => x === f ? { ...x, dnp: !x.dnp } : x) })),
    board(`${f.ref} verschoben`, b => ({ footprints: b.footprints.map(x => x === f ? { ...x, at: { x: x.at.x + k, y: x.at.y }, pads: x.pads.map(p => ({ ...p, at: { x: p.at.x + k, y: p.at.y } })) } : x) })),
    board(`${f.ref} anderer Wert`, b => ({ footprints: b.footprints.map(x => x === f ? { ...x, value: /^C/.test(x.ref) ? '1uF 6.3V' : /^R/.test(x.ref) ? '1' : 'AO3400A' } : x) })),
    board(`${f.ref} mit Kühlkörper`, b => ({ footprints: b.footprints.map(x => x === f ? { ...x, props: { ...x.props, Kühlkörper: '5 K/W' } } : x) })),
    [`${net} ${v} V`, s => ({ ...s, b: setNetVoltageTool(s.b, { net, volts: v }).board })],
    board(`${net} ${a} A`, b => ({ rules: { ...rulesOf(b), netCurrent: { ...rulesOf(b).netCurrent, [net]: a } } })),
    board('Mindestabstand', b => ({ rules: { ...rulesOf(b), clearance: 0.1 + k / 10 } })),
    board(`Umgebung ${pick([25, 60, 80])} °C`, b => ({ design: { wish: '', assumptions: [], open: [], ...b.design, want: [{ key: 'ambient', v: pick([25, 60, 80]) }] } as Board['design'] })),
    [`Katalogtext zu ${f.ref}`, s => ({ ...s, b: { ...s.b, footprints: s.b.footprints.map(x => x === f ? { ...x, props: { ...x.props, 'LCSC Part': 'C991' } } : x) }, notes: s.notes.length ? [] : [{ code: 'C991', descr: '20V 2A 250mW 60mΩ@4.5V N Channel SOT-23 MOSFETs', category: 'MOSFETs' }] })],
    ['Datenblatt dazu oder weg', s => ({ ...s, sheet: !s.sheet })]
  ])
}
const say = (b: Board): string[] => {
  const r = boardRelease(b), c = valueCoverage(b)
  return [r.verdict, ...r.blockers.map(g => `sperrt ${g.title}: ${g.detail}`), ...r.points.map(p => `Punkt ${p.key}: ${p.text}`), ...r.confirm.map(t => `ansehen ${t}`), ...r.notChecked.map(t => `offen ${t}`), `Werte ${c.text}`,
    ...trackLoads(b).map(l => `Strom ${l.name} ${l.level} ${l.weak.join()} Vias ${l.weakVias} ${l.viaMax?.amps.toFixed(4)}/${l.viaMax?.cap.toFixed(4)}`)]
}
let bad = 0, moved = 0, n = 0
for (const [name, amps] of [['motor', { VM: 3 }], ['buck', { '+12V': 2, '+5V': 3 }], ['lagen4', { '+5V': 1.5, '+3V3': 1 }], ['pixel', { '+5V': 4 }]] as [string, Record<string, number>][]) {
  const b0 = muster(name).board, given = Object.fromEntries(Object.entries(amps).filter(([k]) => b0.nets.includes(k)))
  let s: State = { b: { ...b0, rules: { ...rulesOf(b0), netCurrent: given } }, notes: [], sheet: false }; const back = [s], run: { what: string; s: State; got: string[] }[] = []
  know(s); run.push({ what: 'Ausgang', s, got: say(s.b) })
  for (let i = 0; i < steps; i++) {
    // Jeder vierte Schritt nimmt etwas zurück: Dann liegt ein altes Ergebnis zum selben Kupfer bereit
    const undo = i % 4 === 3 && back.length > 1, [what, f] = undo ? ['zurück', () => back[Math.max(0, back.length - 3)]] as Change : change(s), prev = s
    s = f(s); back.push(s); if (s.notes !== prev.notes || s.sheet !== prev.sheet) know(s)
    run.push({ what, s, got: say(s.b) })
  }
  for (const [i, x] of run.entries()) {
    know(x.s); newKnowledge(); const want = say(structuredClone(x.s.b)), miss = want.filter(t => !x.got.includes(t)), extra = x.got.filter(t => !want.includes(t)); n++
    if (i && want.join('\n') !== run[i - 1].got.join('\n')) moved++
    if (miss.length || extra.length) { bad++; if (bad <= 8) console.log(`  FEHLER  ${name}, Schritt ${i} (${x.what}): ${[...miss.slice(0, 2).map(t => 'frisch: ' + t.slice(0, 200)), ...extra.slice(0, 2).map(t => 'gemerkt: ' + t.slice(0, 200))].join('\n          ')}`) }
  }
}
console.log(`${n} Stände, ${moved} Änderungen mit Wirkung, ${bad} gemerkte Urteile weichen ab`)
if (bad || moved < n / 3) { console.error('nicht bestanden'); process.exit(1) }
console.log('alle Prüfungen bestanden')
