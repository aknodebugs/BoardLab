// Werkzeugliste für Claude: kurz, ohne Fähigkeiten zu verlieren. Was in der Liste fehlt, liefern tool_help und die Fehlermeldung,
// ersetzte Namen gehen weiter, und typische Sätze des Nutzers führen noch zum richtigen Werkzeug.
//   npx tsx tests/werkzeugliste.ts           -- --tabelle zeigt je Satz die besten drei
import './fixtures/heim'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { REPLACED } from '../src/mcp/handTools'
import { Session } from '../src/mcp/session'
import { briefModel } from '../src/mcp/simTools'
import { full, short } from '../src/mcp/toolList'
import { registerTools } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
type Tool = { name: string; description: string; inputSchema: object; annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean } }
const server = new McpServer({ name: 'p', version: '1' }), s = new Session(), c = new Client({ name: 'p', version: '1' }, { capabilities: { elicitation: { form: {} } } })
registerTools(server, s, { feedback: true, form: async () => undefined })
const [a, b] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(a), c.connect(b)])
const call = async (name: string, args: object = {}) => { const r = await c.callTool({ name, arguments: args as never }) as { isError?: boolean; content: { text?: string }[] }, text = r.content[0]?.text ?? ''; let json: any = null; try { json = JSON.parse(text) } catch { /* Meldung */ } return { error: !!r.isError, text, json } }
const tools = (await c.listTools()).tools as unknown as Tool[], names = new Set(tools.map(t => t.name)), list = JSON.stringify(tools), one = (n: string) => tools.find(t => t.name === n)!

console.log('Liste')
// Die Werkzeuge für EasyEDA stehen nur da, wo EasyEDA Pro installiert ist, und zählen eigens
const easy = JSON.stringify(tools.filter(t => t.name.startsWith('easyeda_'))).length
ok(list.length - easy < 46_800 && easy < 4_000, `${tools.length} Werkzeuge, ${list.length} Zeichen, davon ${easy} für EasyEDA (höchstens 46 800 und 4 000)`)
// Fassung im Fenster-Assistenten, dazu ein Programm ohne Formulare (ask_user ist dort aus)
const other = async (hooks: Parameters<typeof registerTools>[2], caps: object) => {
  const sv = new McpServer({ name: 'p', version: '1' }), cl = new Client({ name: 'p', version: '1' }, { capabilities: caps }), [x, y] = InMemoryTransport.createLinkedPair()
  registerTools(sv, new Session(), hooks); await Promise.all([sv.connect(x), cl.connect(y)])
  return { tools: (await cl.listTools()).tools as unknown as Tool[], help: async (tool: string) => { const r = await cl.callTool({ name: 'tool_help', arguments: { tool } }) as { isError?: boolean; content: { text?: string }[] }; return { error: !!r.isError, text: r.content[0]?.text ?? '' } } }
}
const live = await other({ live: true, ask: async () => '', knowledge: async () => [] }, {}), plain = await other({ feedback: true, form: async () => undefined }, {})
ok(JSON.stringify(live.tools).length < 47_800 && live.tools.length > 60, `im Fenster: ${live.tools.length} Werkzeuge, ${JSON.stringify(live.tools).length} Zeichen (höchstens 47 800)`)
ok(!list.includes('¦'), 'kein Trennzeichen in der Liste')
ok(tools.every(t => !t.name.startsWith('easyeda_') || t.annotations.openWorldHint === true) && !one('easyeda_push')?.annotations.readOnlyHint && ['easyeda_schematic', 'easyeda_board', 'easyeda_push'].every(n => !one(n) || one(n).annotations.destructiveHint === true) && one('release_check').annotations.openWorldHint === true && one('set_rules').annotations.openWorldHint === false, 'Hinweise für das KI-Programm: was nach draußen geht und dort löschen kann')
ok(short('Breite¦ in mm, Standard 80') === 'Breite' && full('Breite¦ in mm, Standard 80') === 'Breite in mm, Standard 80' && full('kurz¦¦ganz anders') === 'ganz anders' && short('¦nur Hilfe') === '', 'kurz und ausführlich aus einem Text')
const lost = tools.filter(t => /"(maximum|minimum|pattern|\$schema)"/.test(JSON.stringify(t)))
ok(!lost.length && JSON.stringify(one('set_layers').inputSchema).includes('möglich: 1, 2, 4, 6'), 'Grenzen stehen nicht in der Liste, feste Zahlen in der Beschreibung')
{
  // Gemini (Antigravity) weist die ganze Liste ab, wenn eine Angabe davon abweicht
  const odd: string[] = [], look = (s: unknown, at: string): void => {
    if (!s || typeof s !== 'object') return
    const o = s as Record<string, unknown>
    if (Array.isArray(o.enum) && o.enum.some(x => typeof x !== 'string')) odd.push(at + ' enum')
    if (Array.isArray(o.type)) odd.push(at + ' type')
    if (o.type === 'array' && !o.items) odd.push(at + ' items')
    for (const k of ['const', 'oneOf', 'allOf', '$ref', 'prefixItems']) if (k in o) odd.push(`${at} ${k}`)
    for (const [k, v] of Object.entries((o.properties ?? {}) as object)) look(v, `${at}.${k}`)
    look(o.items, at + '[]'); if (Array.isArray(o.anyOf)) o.anyOf.forEach((x, i) => look(x, `${at}|${i}`))
  }
  for (const x of [...tools, ...live.tools]) look(x.inputSchema, x.name)
  ok(!odd.length, `Angaben sind auch für Gemini lesbar${odd.length ? ': ' + odd.join(', ') : ''}`)
}

const folded = tools.filter(t => JSON.stringify(t).includes('▸')), points = JSON.stringify(one('thermal_compare').inputSchema)
ok(!folded.length && /"points":\{"type":"array","items":\{"type":"object"\},"description":"je Messpunkt temp_c/.test(points), 'lange Unterlisten stehen zusammengefasst da, ihre Felder nennt der Kurztext')

{
  const pr = (n: string) => (one(n).inputSchema as { properties: Record<string, { type?: string; description?: string; properties?: object }> }).properties
  ok(/^\[\{refs: \[Text, …\].*side\?: left \| right \| top \| bottom/.test(pr('place_parts').items.description ?? '') && pr('view_board').area.description === 'Ausschnitt in mm: {x, y, width, height}' && !pr('view_board').area.properties, 'kleine Objekte stehen als eine Zeile da, mit Feldern, Auswahl und Freiwilligem')
  ok(pr('thermal_compare').powers.description === '{Name: Zahl}' && tools.some(t => t.annotations.readOnlyHint === true) && tools.every(t => t.annotations.readOnlyHint !== false), 'Zuordnungen Name → Wert ebenso, und was nach dem Protokoll ohnehin gilt, fehlt')
}

console.log('Was der Sicherheit dient, steht in der Liste')
const says: [string, RegExp][] = [
  ['accept_warning', /Nur freigeben, wenn der Nutzer.*hinnimmt; Fehler lassen sich nie freigeben/], ['accept_warning', /Begründung des Nutzers, Pflicht/], ['save_project', /nie überschrieben/], ['save_project', /nur, wenn der Nutzer es will/], ['export_fab', /nur, wenn der Nutzer das will/],
  ['export_fab', /Bestellt nichts; vorher release_check/], ['release_check', /nicht geprüft ist\. Ohne „bestellfertig" hier nie „fertig"/], ['sim_analyze', /unknown ist nicht geprüft und nie „in Ordnung"/], ['stress_test', /oder nicht geprüft/], ['list_capabilities', /nichts anbieten, was hier fehlt/],
  ['plan_design', /open_questions und assumptions dem Nutzer vorlegen, ready false = noch nicht bauen/], ['build_design', /nur nach Aussage des Nutzers/], ['build_design', /Lehnt ab, solange Pflichtfragen offen/], ['build_design', /Ersetzt das offene Projekt/], ['new_project', /ersetzt das offene Projekt/],
  ['auto_place', /Entfernt Leiterbahnen/], ['ask_user', /Abbruch ist keine Zustimmung/], ['datasheet_import', /automatisch gelesen – bitte prüfen/], ['calc_impedance', /offene Fragen dem Nutzer stellen/], ['price_compare', /Richtwert/], ['enclosure', /trotz Fehlern schreiben, nur wenn der Nutzer es will/], ['enclosure', /fremde Datei ersetzen, nur wenn der Nutzer es will/], ['sim_run', /Kein Ersatz für Messung/],
  ['add_track', /[Ww]eicht nichts aus, danach check_layout/], ['thermal_compare', /nicht die Sperrschicht/], ['thermal_compare', /ersetzt die bisherigen/], ['sim_run', /series_ohm.{0,60}geschätzt/], ['sim_analyze', /series_ohm.{0,60}geschätzt/], ['check_fab_package', /board_defects.{0,20}Mängel der Platine/],
  ...['schematic_apply', 'place_parts', 'set_outline', 'add_hole', 'set_net_rules', 'reroute_nets'].map((n): [string, RegExp] => [n, /"dry_run":\{[^}]*nichts ändern/])
]
const gone = says.filter(([n, re]) => !re.test(JSON.stringify(one(n)).replaceAll('\\"', '"'))).map(([n, re]) => `${n}: ${re.source}`)
ok(!gone.length, `${says.length - gone.length} von ${says.length} Hinweisen vorhanden${gone.length ? ', es fehlt ' + gone.join('; ') : ''}`)

console.log('Einzelheiten auf Nachfrage')
const h = await call('tool_help', { tool: 'new_project' })
ok(!h.error && h.json.arguments.some((x: string) => /^width \(Zahl ab 3 bis 1500\): Breite in mm, Standard 80$/.test(x)) && h.json.arguments.some((x: string) => /^layers \(1 \| 2 \| 4 \| 6\)/.test(x)), 'tool_help nennt Bedeutung, Standardwert und Grenzen')
const every = await Promise.all([...tools.map(t => t.name), ...Object.keys(REPLACED)].map(async n => ({ n, r: await call('tool_help', { tool: n }) })))
ok(every.every(x => !x.r.error && x.r.json.text.length > 20 && !x.r.text.includes('¦')), `… für alle ${every.length} Namen, auch die ersetzten`)
ok(every.filter(x => REPLACED[x.n]).every(x => x.r.json.use_instead === REPLACED[x.n]) && Object.values(REPLACED).every(n => names.has(n)), 'bei ersetzten steht der neue Name')
ok(['settings.wall (Zahl ab 0.4 bis 10)', 'texts[].size (Zahl ab 2 bis 60)', 'fan.dir (out | in)'].every(x => every.find(y => y.n === 'enclosure')!.r.json.arguments.some((z: string) => z.startsWith(x))), 'auch zusammengefasste Felder einzeln, mit Grenzen')
const off = await plain.help('ask_user')
ok(!plain.tools.some(t => t.name === 'ask_user') && off.error && /ask_user.*kann dieses Programm nicht.*im Chat fragen/.test(off.text) && !/ask_user/.test((await plain.help('quatsch')).text), 'ask_user ohne Formulare: tool_help sagt, warum es fehlt: ' + off.text.slice(0, 140))
const cc = JSON.stringify(every.find(x => x.n === 'connector_check')!.r.json.text), hl = JSON.stringify(every.find(x => x.n === 'hot_loop')!.r.json.text)
ok(!/Regler|determinable/.test(cc) && /je Pin Netz und Funktion/.test(cc) && /Je Regler/.test(hl) && /determinable/.test(hl), 'connector_check beschreibt Stecker, hot_loop Regler')
ok(/gibt es nicht\. Vorhanden: .*view_board/.test((await call('tool_help', { tool: 'quatsch' })).text), 'unbekannter Name: Liste der vorhandenen')
const w = await call('new_project', { name: 'x', width: 1 })
ok(w.error && /Nichts geändert/.test(w.text) && /Erwartet: width \(Zahl ab 3 bis 1500\): Breite in mm/.test(w.text) && /tool_help/.test(w.text), 'falsche Angabe: Meldung erklärt sie: ' + w.text.slice(0, 160))
await call('new_project', { name: 'Probe' })
const deep = await call('place_parts', { items: [{ refs: ['R1'], pitch: -1 }] })
ok(deep.error && /items\[0\]\.pitch \(Zahl über 0 bis 1500\): Mitte zu Mitte/.test(deep.text), 'auch tief in einer Liste')

console.log('Zusammengelegt')
await call('open_project', { path: 'demo' })
ok(['sim_montecarlo', 'sim_faults', 'sim_spice', 'datasheet_list', 'move_component'].every(n => !names.has(n)), 'ersetzte Namen stehen nicht in der Liste')
const src = { sources: [{ net: '+3V3', volts: 3.3 }], net: '+3V3' }, both = async (old: string, args: object, neu: string, more: object) => { const x = await call(old, args), y = await call(neu, { ...args, ...more, detail: true }); return !x.error && !y.error && JSON.stringify({ ...x.json, basis: 0 }) === JSON.stringify({ ...y.json, basis: 0 }) || (console.log('   ', x.text.slice(0, 200), '\n   ', y.text.slice(0, 200)), false) }
ok(await both('sim_montecarlo', { ...src, runs: 20 }, 'sim_analyze', { kind: 'montecarlo' }), 'sim_montecarlo = sim_analyze montecarlo')
ok(await both('sim_faults', { ...src, limit: 5 }, 'sim_analyze', { kind: 'faults' }), 'sim_faults = sim_analyze faults')
const idle = await call('sim_analyze', { kind: 'power', ...src, net: undefined, runs: 20 })
ok(idle.error && /power kennt runs nicht/.test(idle.text), 'Angabe, die bei dieser Art nichts bewirkt, wird abgelehnt')
ok(JSON.stringify((await call('datasheet_search')).json) === '{"datasheets":[]}' && !(await call('datasheet_list')).error, 'Datenblätter auflisten: datasheet_search ohne query')

console.log('Kurze Antworten mit Weg zu den Einzelheiten')
const small = await call('sim_analyze', { kind: 'findings', sources: src.sources }), big = await call('sim_analyze', { kind: 'findings', sources: src.sources, detail: true })
ok(small.text.length < big.text.length * 0.7 && JSON.stringify([small.json.findings, small.json.unknown, small.json.basis, small.json.model.not_simulated]) === JSON.stringify([big.json.findings, big.json.unknown, big.json.basis, big.json.model.not_simulated]), `Simulation ${big.text.length} → ${small.text.length} Zeichen, Befunde, Unbekanntes und Annahmen vollständig`)
const m = briefModel({ model: { simulated: Array.from({ length: 9 }, (_, i) => ({ ref: 'X' + i, model: i ? 'Widerstand' : 'Funktion nicht simuliert', ...(i === 3 ? { estimated: ['Richtwert'] } : {}) })) } }) as any
ok(m.model.simulated.length === 1 && m.model.simulated[0].ref === 'X0' && m.model.simulated_refs.length === 8 && m.model.with_estimated_values[0] === 'X3', 'Bauteile ohne simulierte Funktion und mit geschätzten Werten bleiben genannt')
const dr = await call('design_review'), dt = await call('design_review', { brief: true })
ok(dr.text.length < dt.text.length && JSON.stringify(dr.json.findings) === JSON.stringify(dt.json.findings) && /brief: true/.test(dr.json.more) && !!dt.json.circuit, `Schaltungsprüfung ${dt.text.length} → ${dr.text.length} Zeichen, alle Befunde dabei`)

console.log('Sätze des Nutzers')
/** Satz → Werkzeug. Gewertet wird allein mit Name, Beschreibung und Angaben der Liste, ohne KI: seltene Wörter zählen mehr */
const SAETZE: [string, string][] = [
  ['Öffne meine KiCad-Platine C:\\a\\b.kicad_pcb', 'open_project'], ['Speichere das Projekt', 'save_project'], ['Schau dir das Bauteil an, das ich im BoardLab-Fenster gewählt habe', 'open_boardlab'], ['Zeig mir die Platine als Bild von unten', 'view_board'],
  ['Gib mir eine Übersicht über das offene Projekt', 'project_summary'], ['Merk dir den Zwischenstand, bevor du das versuchst', 'snapshot'], ['Ich brauche eine neue Platine mit ESP32 und vier Ausgängen, plane den Entwurf', 'plan_design'], ['Passt so, jetzt den Entwurf bauen', 'build_design'],
  ['Welche Ergänzungen würdest du mir zum Wunsch noch vorschlagen, Schutz oder Messung?', 'suggest_design'], ['Welche Mikrocontroller kann der Baukasten?', 'list_capabilities'], ['Gibt es fertige Teilschaltungen für einen Spannungsregler?', 'list_blocks'], ['Setz die fertige Teilschaltung USB-C in den Schaltplan', 'place_block'],
  ['Such in der Bibliothek einen LDO mit 3,3 V', 'search_library'], ['Wie ist die Pinbelegung vom NE555?', 'get_symbol'], ['Verbinde im Schaltplan Pin 3 von U1 mit dem Netz SDA', 'schematic_apply'], ['Ändere den Wert von R5 im Schaltplan auf 10k', 'schematic_apply'], ['Übernimm den Schaltplan auf die Platine', 'sync_to_board'],
  ['Setz C3 direkt an den Pin von U1', 'place_parts'], ['Ordne alle Bauteile neu an', 'auto_place'], ['Mach die Platine rund mit 60 mm, der Umriss soll ein Kreis sein', 'set_outline'], ['Vier M3 Befestigungslöcher in die Ecken', 'add_hole'], ['Mach auf 4 Kupferlagen', 'set_layers'],
  ['Masse als Kupferfläche unten', 'add_pour'], ['Verleg alle offenen Verbindungen automatisch', 'route_all'], ['Verleg die Netze SDA und SCL neu, alles andere bleibt liegen', 'reroute_nets'], ['Auf dem Netz VIN fließen dauerhaft 5 A, stell die Breite ein', 'set_net_rules'], ['Lösch die Leiterbahnen vom Netz CLK', 'remove_tracks'],
  ['Setz einen Prüfpunkt an 3V3', 'add_test_point'], ['Prüf alles auf einen Blick, wie ist das Urteil?', 'run_checks'], ['Gibt es Kurzschlüsse oder verletzte Abstände in der Regelprüfung?', 'run_drc'], ['Prüf die Schaltung, fehlen I²C-Pull-ups?', 'design_review'], ['Zeig mir die Schwachstellen der Platine im Bild', 'critique_board'],
  ['Kann ich das so bestellen? Mach die Schlussprüfung', 'release_check'], ['Mach die Fertigungsdaten, Gerber für JLCPCB', 'export_fab'], ['Was kostet die Platine bei anderen Fertigern, Preise vergleichen', 'price_compare'], ['Die Warnung nehme ich hin, gib sie frei', 'accept_warning'], ['Wie breit muss die Leiterbahn für 3 A Dauerstrom sein?', 'calc_trace'],
  ['Welche Widerstände für einen Spannungsteiler von 12 V auf 3 V?', 'calc_resistors'], ['Welche Breite für 90 Ohm USB als Differenzpaar?', 'calc_impedance'], ['Was passiert bei Verpolung oder Kurzschluss, mach eine Belastungsprobe', 'stress_test'], ['Simulier den Zeitverlauf der Netzspannung', 'sim_run'], ['Wie groß ist die Streuung durch die Toleranzen?', 'sim_analyze'],
  ['Bau ein Gehäuse zum Drucken um die Platine', 'enclosure'], ['Mach die Öffnung im Deckel für den Stecker größer', 'enclosure'], ['Gib das Gehäuse als STL aus', 'enclosure'],
  ['Was steht im Datenblatt zum maximalen Strom, such die Seite', 'datasheet_search'], ['Trag bei R1 bis R4 die LCSC-Nummer in die Felder ein', 'set_part_fields'], ['Wie nehme ich die bestückte Platine in Betrieb?', 'bringup_checklist'], ['Ich habe mit der Wärmebildkamera 71 Grad gemessen', 'thermal_compare']
]
const SKIP = new Set('der die das den dem des ein eine einen einem einer und oder mit von vom zum zur auf aus für bei ist sind im in an ich du mir mich dir wie was wo so es alle alles auch nur nicht als zu bis durch werden wird soll muss kann mach machen'.split(' '))
const fold = (x: string) => x.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
const words = (t: string) => fold(t).split(/[^a-z0-9²]+/).filter(x => x.length > 2 && !SKIP.has(x)), near = (x: string, y: string) => x === y || Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x) || x.slice(0, 6) === y.slice(0, 6) && x.length >= 6 && y.length >= 6)
const texts = (o: unknown): string => o && typeof o === 'object' ? Object.entries(o).map(([k, v]) => k === 'description' ? v : k === 'enum' ? (v as unknown[]).join(' ') : k === 'required' || k === 'type' ? '' : (k === 'properties' ? '' : k) + ' ' + texts(v)).join(' ') : ''
const bag = tools.map(t => ({ name: t.name, head: [...new Set(words(t.name.replaceAll('_', ' ') + ' ' + t.description))], tail: [...new Set(words(texts(t.inputSchema)))] }))
function rank(text: string): string[] {
  const q = [...new Set(words(text))].map(x => { const n = bag.filter(t => t.head.some(y => near(x, y))).length; return { x, w: Math.log((bag.length + 1) / (n + 1)) } })
  return bag.map(t => ({ name: t.name, p: q.reduce((sum, { x, w }) => sum + (t.head.some(y => near(x, y)) ? w : t.tail.some(y => near(x, y)) ? w * 0.3 : 0), 0) / Math.sqrt(8 + t.head.length) })).sort((x, y) => y.p - x.p).map(t => t.name)
}
let first = 0; const far: string[] = []
for (const [text, want] of SAETZE) {
  const r = rank(text), at = r.indexOf(want) + 1
  if (at === 1) first++; else far.push(`„${text}" → ${want} auf Platz ${at || '–'} hinter ${r.slice(0, Math.min(3, at - 1)).join(', ')}`)
  if (process.argv.includes('--tabelle')) console.log(`    ${String(at).padStart(2)}  ${want.padEnd(18)} ${text}  [${r.slice(0, 3).join(', ')}]`)
}
for (const f of far) console.log('    ' + f)
ok(first >= SAETZE.length * 0.75 && SAETZE.every(([t, n]) => rank(t).indexOf(n) < 5), `${first} von ${SAETZE.length} Sätzen führen schon über die Wörter zum richtigen Werkzeug, alle übrigen unter die ersten fünf`)
await c.close()
console.log(failed ? `\n${failed} Fehler` : '\nWerkzeugliste: alles in Ordnung')
process.exit(failed ? 1 : 0)
