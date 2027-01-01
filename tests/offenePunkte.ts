// Jeder offene Punkt des Urteils hat einen Weg, der genannt wird und wirkt: bauen, bestätigen, einzeln freigeben oder mit Begründung hinnehmen –
// über accept_warning und mit denselben Funktionen im Fenster. Nur was an der Platine zu ändern ist, darf danach noch dastehen.
//   npx tsx tests/offenePunkte.ts
import { geprueft } from './fixtures/geprueft'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runDrc } from '../src/core/drc'
import { moveFootprint } from '../src/core/edit/edit'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { pointKey, releaseState, type PointWay } from '../src/core/quality/release'
import { windowText } from '../src/core/quality/critiqueText'
import { acceptRisk, boardRelease } from '../src/core/quality/verdict'
import { rulesOf } from '../src/core/rules'
import { Session } from '../src/mcp/session'
import { verdictView } from '../src/renderer/src/verdictJob'
import { muster } from './golden/boards'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
const WHY = 'vom Nutzer im Test so entschieden', seen = new Map<PointWay, Set<string>>()
const kind = (t: string) => /^Belastungsprobe.*knapp/.test(t) ? 'Probe knapp' : /^Belastungsprobe/.test(t) ? 'Probe hält nicht' : /^Schwächer/.test(t) ? 'schwächer gewählt' : /^Annahme/.test(t) ? 'Annahme' : /^Leiterbahn|^Vias/.test(t) ? 'Strom' : /ausgefallen/.test(t) ? 'Rechnung ausgefallen' : /überlapp/.test(t) ? 'Überlappung' : /nicht geprüft|nicht prüfbar/.test(t) ? 'nicht prüfbar' : /^Bestellung/.test(t) ? 'Bestellung' : /^Layout|zu schlecht/.test(t) ? 'Layout' : 'Auftrag oder Gefahr'

/** Alle Wege gehen, wie es der Assistent täte */
function walk(name: string, s: Session) {
  const r = s.releaseCheck({}) as unknown as { open_points: string[]; how_to_close?: Record<string, { how: string; points: string[] }>; verdict: string }, points = boardRelease(s.board!).points
  for (const p of points) seen.set(p.way, (seen.get(p.way) ?? new Set()).add(kind(p.text)))
  const named = Object.values(r.how_to_close ?? {}).reduce((n, w) => n + w.points.length, 0), rows = r.open_points.filter(t => !/^Auftrag nicht ganz/.test(t)).length
  ok(named >= rows && (!r.open_points.some(t => /^Auftrag nicht ganz/.test(t)) || named > rows) && Object.values(r.how_to_close ?? {}).every(w => w.how.length > 20), `${name}: ${rows} Punkte, ${named} mit genanntem Weg`)
  const list = s.acceptWarning({ action: 'list', limit: 1000 }) as unknown as { open_warnings: { key: string; title: string }[] }
  if (r.how_to_close?.warnung) { const k = list.open_warnings.map(w => w.key); s.acceptWarning({ action: 'accept', keys: k, reason: WHY }) }
  for (const w of ['annahmen', 'wish', 'risk']) if (r.how_to_close?.[w]) {
    // Spannung, Strom und Hauptfunktionen einzeln, der Rest zusammen
    const one = (r.how_to_close[w] as { only_single?: string[] }).only_single ?? []
    if (r.how_to_close[w].points.length > one.length) s.acceptWarning({ action: 'accept', keys: [w], reason: WHY })
    for (const k of one) s.acceptWarning({ action: 'accept', keys: [k], reason: WHY })
  }
  // Der Weg zur KI-Prüfung ist kein Freigeben, sondern die Prüfung selbst
  if (r.how_to_close?.ki) s.board = geprueft(s.board!)
  for (const [how, b] of [['sofort', s.board!], ['nach Speichern und Laden', loadProject(saveProject(s.board!))]] as [string, Board][]) {
    const left = boardRelease(b).points.filter(p => p.way !== 'bauen'); ok(!left.length, `${name}, ${how}: nichts bleibt hängen${left.length ? ': ' + left.map(p => `[${p.way}] ${p.text.slice(0, 120)}`).join(' | ') : ''}`)
  }
  const after = s.releaseCheck({}) as unknown as { open_points: string[]; verdict: string }, bad = after.open_points.filter(t => !/^(?:Layout|Bestellung)|zu schlecht/.test(t))
  ok(!bad.length, `${name}: danach nur noch Baubares offen (${after.verdict}) ${bad.join(' | ').slice(0, 200)}`)
}

console.log('1. Entwürfe aus Wünschen')
for (const [t, answers, functions] of [
  ['Lampe im Gartenhaus 230V per WLAN an und aus schalten, ESP32 mit Relais, Strom über USB-C', { 'exit.fehlt.Netzspannung': 'nur Kleinspannung auf der Platine, Netzseite mit fertigen geprüften Geräten' }],
  ['Schaltschrank-Lüfter: zwei 4-polige 12V Lüfter nach Temperatur regeln, zwei NTC Fühler 10k, ESP32-C3', {}],
  ['Heizbett 24V 15A schalten mit MOSFET und ESP32', { loadCurrent: 'bis 6,5 A' }],
  ['Heizbett Steuerung 24 V 15 A mit NTC 100k', {}, [{ kind: 'load', name: 'Heizbett', count: 1, volts: 24, amps: 15 }, { kind: 'ntc', count: 1 }]],
  ['Kleiner Roboter mit zwei Getriebemotoren 6V 1A, ESP32-S3, läuft an 2S LiPo', {}],
  ['Gerät fürs Auto am 12V Bordnetz: ESP32 liest CAN Bus mit und schaltet ein Relais', {}],
  ['Wetterstation mit Solarpanel 6V, ESP32 und LoRa Funkmodul, BME280', { 'exit.fehlt.Solar': 'ohne Solar bauen, von Hand ergänzen', 'exit.fehlt.LoRa': 'ohne LoRa bauen, von Hand ergänzen' }],
  ['Förderband mit 24V Motor 1A, Start und Stopp Taster, Not-Aus Pilztaster, ESP32, mit Blubberwanne', {}]
] as [string, Record<string, string>, object[]?][]) { const s = new Session(); s.buildDesign({ text: t, answers, ...(functions ? { functions } : {}), approval: 'decide', route: false } as never); walk(t.slice(0, 40), s) }

console.log('2. Platinen ohne Wunsch')
for (const n of ['led', 'buck', 'usbc', 'funk', 'motor', 'netz', 'pixel', 'lagen4']) for (const bare of n === 'buck' ? [false, true] : [false]) {
  const b = muster(n).board, s = new Session(); s.board = bare ? { ...b, schematic: undefined } : b
  walk(`${n}${bare ? ' ohne Schaltplan' : ''}`, s)
}

console.log('3. Arten')
{
  // Leiterbahn zu schmal, überlappende Teile, doppelter Bezeichner
  const b = muster('motor').board, n = b.nets.indexOf('+12V'), r = rulesOf(b), thin = new Session()
  thin.board = { ...b, rules: { ...r, classes: [...r.classes.filter(c => !c.nets.includes('+12V')), { name: 'Strom', nets: ['+12V'], current: 5 }] }, tracks: b.tracks.map(t => t.net === n ? { ...t, w: 0.3 } : t), zones: b.zones.filter(z => z.net !== n) }; walk('Versorgungsbahn zu schmal', thin)
  const o = muster('funk').board, [p, q] = o.footprints.filter(f => /^[CR]\d/.test(f.ref)), over = new Session()
  // nicht bestückt: Dann bleibt es bei der Warnung, ein echter Körper im anderen wäre ein Fehler
  over.board = moveFootprint({ ...o, footprints: o.footprints.map(f => f === q ? { ...f, dnp: true } : f) }, o.footprints.indexOf(q), { x: p.at.x - q.at.x + 0.3, y: p.at.y - q.at.y }); ok(runDrc(over.board).violations.some(v => v.kind === 'overlap' && v.severity === 'warn'), 'Überlappung nachgestellt'); walk('Teile übereinander', over)
  const twice = new Session(); twice.board = { ...o, footprints: o.footprints.map(f => f === q ? { ...f, ref: p.ref } : f) }; walk('Bezeichner doppelt', twice)
}
for (const [w, l] of seen) console.log(`       ${w}: ${[...l].join(', ')}`)
ok((['annahmen', 'wish', 'risk', 'bauen', 'warnung'] as PointWay[]).every(w => seen.has(w)), 'alle Wege kommen vor')

console.log('4. Hingenommen heißt nicht geprüft')
{
  const b: Board = { ...muster('buck').board, schematic: undefined }, r = releaseState(b), a = releaseState(acceptRisk(b, WHY).board)
  ok(r.points.some(p => /Netzliste/.test(p.text)) && !a.points.some(p => /Netzliste/.test(p.text)) && a.notChecked.some(t => /Netzliste/.test(t)), 'fehlender Schaltplan steht danach unter „nicht geprüft"')
  ok(a.confirm.some(t => /hingenommene Punkte noch einmal ansehen/.test(t)), 'Hingenommenes bleibt bei „selbst bestätigen" stehen')
  ok(!r.taken.length && !/hingenommen/.test(r.text) && a.taken.length > 0 && a.taken.every(x => x.reason === WHY) && /hingenommen, nicht gelöst/.test(a.text), `neben dem Urteil steht: ${a.text}`)
  let no = ''; try { acceptRisk(b, ' ') } catch (e) { no = String(e) } ok(/Begründung/.test(no), 'ohne Begründung nichts')
  ok(pointKey('Schutz gegen Feuchte (laut Antwort gewünscht; nicht automatisch gebaut)') === pointKey('Schutz gegen Feuchte: Schutzlack') && pointKey('Nicht zugeordnet: „X" (nötig: Y)') === pointKey('„X": Den Nutzer fragen'), 'Sitzung und gespeichertes Projekt meinen denselben Punkt')
}

console.log('5. Fenster und Wortlaut')
{
  const T = 'Schaltschrank-Lüfter: zwei 4-polige 12V Lüfter nach Temperatur regeln, zwei NTC Fühler 10k, ESP32-C3', s = new Session(); s.buildDesign({ text: T, approval: 'decide', route: false } as never)
  const v = verdictView({ board: s.board!, order: { qty: 5 } }), p = v.points.filter(x => x.way === 'wish' || x.way === 'risk')
  ok(p.length > 0 && p.every(x => v.wish.includes(windowText(x.text)) || v.risks.includes(windowText(x.text))), `Karten im Fenster führen alle ${p.length} Punkte`)
  const cov = JSON.stringify(s.releaseCheck({}))
  ok(!/laut Antwort/.test(cov) && /Nachweis bei 55 °C[^"]*angenommen, nicht nachgefragt/.test(cov), 'nicht geantwortet: „angenommen, nicht nachgefragt"')
}

console.log('6. Alltagssprache im Fenster')
{
  const TOOLS = /\b(?:search_library|schematic_\w+|place_parts|place_block|route_all|set_\w+|accept_warning|plan_design|suggest_design|add_\w+|net_currents|wish_notes|new_project|calc_\w+)\b/
  // jeder Satz im Quelltext, der als Weg von Hand ins Projekt kommt
  const src = ['wish', 'questions', 'score'].flatMap(n => [...readFileSync(new URL(`../src/core/design/${n}.ts`, import.meta.url), 'utf8').matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map(m => m[1])).filter(t => TOOLS.test(t))
  const bad = src.filter(t => TOOLS.test(windowText(t)) || windowText(t).length < 8); ok(src.length > 8 && !bad.length, `${src.length} Texte übersetzt${bad.length ? ': ' + bad.join(' | ').slice(0, 300) : ''}`)
  const s = new Session(); s.buildDesign({ text: 'Heizbett Steuerung 24 V 15 A mit NTC 100k und Mikrofon', functions: [{ kind: 'load', name: 'Heizbett', count: 1, volts: 24, amps: 15 }, { kind: 'ntc', count: 1 }], approval: 'decide', route: false } as never)
  const v = verdictView({ board: s.board!, order: { qty: 5 } }), shown = JSON.stringify([v.text, v.blockers, v.wish, v.risks, v.todo, v.confirm, v.notChecked, s.board!.design!.open.map(windowText), s.board!.design!.assumptions.map(windowText)])
  ok(TOOLS.test(s.board!.design!.open.join()) && !TOOLS.test(shown), 'Fenster ohne Werkzeugnamen, im Projekt stehen sie weiter für den Assistenten'); console.log('       ' + s.board!.design!.open.map(windowText).join('\n       '))
  const r = boardRelease(s.board!); ok(r.blockers.some(b => /15 A/.test(b.detail)) && !r.todo.some(t => /15\s?A je Last/.test(t)), 'die 15 A stehen einmal da, als Sperre')
}
console.log(fails ? `${fails} Fehler` : 'offenePunkte: alles bestanden'); process.exit(fails ? 1 : 0)
