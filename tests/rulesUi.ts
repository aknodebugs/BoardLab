// Regel-Editor, Dateiliste und Bestellampel ohne Fenster:  npx tsx tests/rulesUi.ts
import { registerHooks } from 'node:module'
import type { Board } from '../src/core/model'
registerHooks({ load: (url, ctx, next) => url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx) })
;(globalThis as { window?: unknown }).window ??= {} // platform.ts fragt beim Laden nach der Desktop-Brücke
const { createElement } = await import('react'), { renderToStaticMarkup } = await import('react-dom/server')
const { importBoard } = await import('../src/core/importBoard'), { demoKicadPcb } = await import('../src/core/demo'), { rulesOf } = await import('../src/core/rules')
const { RulesEditor, missingProject, ruleOrigin } = await import('../src/renderer/src/rulesPanel')
const { FileList, sizeText } = await import('../src/renderer/src/fileList'), { PackageChecks, countChecks } = await import('../src/renderer/src/packageCheckPanel')
const { maskValue, sameForFab } = await import('../src/renderer/src/fabPanel'), { num } = await import('../src/renderer/src/fabComparePanel'), { AssemblyPreview, coverage, orderHead } = await import('../src/renderer/src/orderPanel')

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), plain: Board = { ...demo, source: 'kicad', rules: undefined }
const show = (b: Board) => renderToStaticMarkup(createElement(RulesEditor, { board: b, rules: rulesOf(b), onChange: () => undefined }))

// Herkunft je Wert
{
  const r0 = rulesOf(plain), file: Board = { ...plain, rules: { ...r0, clearance: 0.33, origin: 'aus der KiCad-Projektdatei' } }, own = { ...plain, rules: { ...file.rules!, trackWidth: 0.4, own: ['trackWidth'] } } as Board
  ok(ruleOrigin(plain, r0, 'clearance').tag === 'Vorgabe' && ruleOrigin(plain, r0, 'viaRing').tag === 'Fertiger', 'ohne eigene Regeln: Vorgabe bzw. Fertiger')
  ok(ruleOrigin(file, rulesOf(file), 'clearance').tag === 'Datei' && /Projektdatei/.test(ruleOrigin(file, rulesOf(file), 'clearance').why), 'abweichender Wert: aus der Datei')
  const e = ruleOrigin(file, rulesOf(file), 'edge'); ok(e.tag === 'Vorgabe' && /nicht festgehalten/.test(e.why), 'Wert gleich der Vorgabe: Herkunft wird nicht behauptet')
  ok(ruleOrigin(own, rulesOf(own), 'trackWidth').tag === 'eigen' && ruleOrigin(own, rulesOf(own), 'clearance').tag === 'Datei', 'von Hand gesetzter Wert: eigen, die übrigen bleiben aus der Datei')
  ok(missingProject(plain, r0) && !missingProject(file, rulesOf(file)) && !missingProject({ ...plain, source: 'altium' }, r0) && !missingProject(own, rulesOf(own)), 'Hinweis auf die Projektdatei nur bei KiCad ohne sie')
  ok(/\.kicad_pro/.test(show(plain)) && !/\.kicad_pro/.test(show(file)), 'Hinweis erscheint im Editor')
}
// unbekanntes Fertigungsprofil: kein Absturz, sondern ein Hinweis
{
  const html = show({ ...plain, rules: { ...rulesOf(plain), fab: 'werk-<unbekannt>' } })
  ok(/Fertigungsprofil unbekannt/.test(html) && !html.includes('<unbekannt>'), 'unbekannte Fertiger-Kennung: Hinweis statt Absturz, Text maskiert')
  ok(['Restring Via ab', 'Bohrung zu Bohrung', 'Kupfer zu Bohrung'].every(t => html.includes(t)), 'Felder für Restring, Bohrung zu Bohrung und Kupfer zu Bohrung')
}
// Zustände: nicht geprüft ist nie grün
{
  const checks = [{ area: 'Kupfer oben', state: 'ok' as const, count: 1, text: 'gleich' }, { area: 'Netze', state: 'unknown' as const, count: 1, text: 'keine Netzliste' }, { area: 'Offen', state: 'fail' as const, count: 1, text: 'Netz offen', layout: true as const }], n = countChecks(checks)
  ok(n.ok === 1 && n.fail === 0 && n.unknown === 1 && n.layout === 1, 'Mängel der Platine zählen nicht als Fehler der Dateien')
  const html = renderToStaticMarkup(createElement(PackageChecks, { checks, name: 'x.zip' }))
  ok(/nicht alles geprüft/.test(html) && !/stimmt mit der Platine überein/.test(html) && /Mängel der Platine selbst \(1\)/.test(html), 'nicht Geprüftes verhindert „stimmt überein“, Platinenmängel stehen für sich')
  const row = { id: 'bom', name: 'a.csv', purpose: 'p', group: 'assembly' as const, need: 'optional' as const, state: 'wrong' as const, reason: 'Zeile fehlt', out: ['a.csv'], preview: true, size: 1234 }
  const l = renderToStaticMarkup(createElement(FileList, { rows: [row], open: () => undefined, save: () => undefined })); ok(/passt nicht/.test(l) && /disabled=""[^>]*aria-label="Stückliste speichern"/.test(l), 'falsche Datei lässt sich nicht speichern')
  ok([0, 999, 1234, 132501, 2.5e6].map(sizeText).join('|') === '0 B|999 B|1,2 kB|133 kB|2,5 MB' && sizeText(undefined) === '', 'Größen mit Dezimalkomma')
  ok(orderHead('warn', [{ state: 'pass' }, { state: 'unknown' }]).startsWith('Noch nicht alles geprüft') && /noch nicht/.test(orderHead('stop', [{ state: 'unknown' }])) && orderHead('ok', [{ state: 'pass' }]) === 'Für die Fertigung sperrt nichts', 'Überschrift der Ampel nennt Ungeprüftes')
  const c = coverage([{ checked: 5, unchecked: 0 }, { checked: 2, unchecked: 3 }]); ok(c.checked === 7 && c.open === 3, 'Deckung zusammengezählt')
}
// Eingaben und Gültigkeit
{
  ok(maskValue('0,05') === 0.05 && maskValue('.1') === 0.1 && [' ', 'abc', '-0,1', '2', '0,05x', ''].every(t => maskValue(t) === undefined), 'Lötstopp-Aufweitung: Unsinn ergibt keinen Wert')
  ok(num('1,5') === 1.5 && num('0') === 0 && [' ', '-1', '3abc', 'x'].every(t => num(t) === undefined), 'Fertigervergleich: ungültige Eingaben werden verworfen')
  ok(sameForFab(demo, { ...demo, titleBlock: { rev: 'B' }, edited: true }) && !sameForFab(demo, { ...demo, thickness: 1 }) && !sameForFab(demo, { ...demo, tracks: [...demo.tracks] }), 'Ergebnis gilt nur für den Stand, aus dem es stammt')
  const fp = (p: object) => ({ ...demo, footprints: demo.footprints.map((f, i) => i ? f : { ...f, ...p }) })
  ok(sameForFab(demo, fp({ found: { path: 'x.step' }, body: undefined })) && !sameForFab(demo, fp({ value: 'neu' })) && !sameForFab(demo, fp({ rot: 45 })), 'nachgetragenes 3D-Modell macht die Dateien nicht ungültig, Wert und Drehung schon')
  // Ansicht „unten“ ohne Bauteile unten: Es bleibt die Oberseite
  ok(/Oberseite/.test(renderToStaticMarkup(createElement(AssemblyPreview, { board: { ...demo, footprints: demo.footprints.filter(f => f.side === 'top') } }))), 'Bestückungsvorschau ohne Teile unten zeigt die Oberseite')
}
console.log(failed ? `\n${failed} Fehler` : '\nalles ok')
process.exit(failed ? 1 : 0)
