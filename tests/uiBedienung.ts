// Bedienung des Fensters ohne Fenster: Zahlen eintippen, Dialoge, Texte, Umbruch:  npx tsx tests/uiBedienung.ts
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { CaseCheck } from '../src/core/case/checks'
import { releaseName, revOf } from '../src/core/export/bundle'
import type { Footprint } from '../src/core/model'
import { critiqueAdvice } from '../src/core/quality/critiqueText'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { AutoPower } from '../src/core/thermal/autoPower'
import { caseCounts, caseRows } from '../src/renderer/src/caseChecks'
import { tabTo } from '../src/renderer/src/dialogFocus'
import { partQuestions } from '../src/renderer/src/partAsk'
import { BOARD_MAX, BOARD_MIN, settled, stepped, typed } from '../src/renderer/src/numInput'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const src = (f: string) => readFileSync(fileURLToPath(new URL('../src/' + f, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')

console.log('Geteilte Ansicht')
{
  // Gleicher key bei zwei Geschwistern: React baut den Editor beim Wechsel des Schritts nicht ab, er bleibt mit dem alten Projekt stehen
  const app = src('renderer/src/App.tsx'), key = (name: string) => new RegExp(`<${name} [^\\n]*? key=\\{([^\\n]*?)\\} (?:dirty|netFocus)=`).exec(app)?.[1] ?? ''
  const l = key('LayoutEditor'), s = key('SchematicEditor')
  ok(!!l && !!s && l !== s && l.includes('proj') && s.includes('proj'), `Layout und Schaltplan haben verschiedene Kennungen (${l} / ${s})`)
  ok(/if \(docSeq\.current !== editDoc\)/.test(app), 'Eine Änderung aus einem früheren Projekt ersetzt das offene nicht')
}

console.log('Zahlen eintippen')
{
  // Ziffer für Ziffer, wie im Feld: Der Text bleibt stehen, übernommen wird nur, was schon gilt
  const type = (t: string, old: number, min: number, max: number) => { let v = old; for (let i = 1; i <= t.length; i++) v = typed(t.slice(0, i), min, max) ?? v; return settled(t, v, min, max).value }
  for (const [t, old, want] of [['100', 80, 100], ['25', 80, 25], ['160', 60, 160], ['42.5', 60, 42.5], ['42,5', 60, 42.5], ['120', 80, 120]] as const) ok(type(t, old, BOARD_MIN, BOARD_MAX) === want, `„${t}“ ergibt ${want} mm`)
  ok(typed('1', 5) === undefined && typed('', 5) === undefined && typed('-', 5) === undefined, 'Ein Zwischenstand unter der Grenze gilt noch nicht')
  const low = settled('2', 80, BOARD_MIN, BOARD_MAX), high = settled('8000', 80, BOARD_MIN, BOARD_MAX)
  ok(low.value === BOARD_MIN && low.over === 'min' && high.value === BOARD_MAX && high.over === 'max', `Beim Verlassen gilt die Grenze (${BOARD_MIN} bis ${BOARD_MAX} mm), und das Feld meldet sie`)
  ok(settled('', 80, 5).value === 80 && settled('abc', 80, 5).value === 80, 'Ein leeres Feld behält den alten Wert')
  ok(type('0.3', 0.2, 0.05, 9) === 0.3, '„0.3“ lässt sich auch bei einer Untergrenze von 0,05 eintippen')
}
{
  const f = src('renderer/src/numInput.tsx')
  ok(typed('1,5') === 1.5 && settled('1,5', 2).value === 1.5 && !/<input[^>]*type="number"/.test(f), 'Das Zahlenfeld nimmt das Komma, auch wenn Windows englisch eingestellt ist')
  ok(stepped(0.2, 0.05, 1) === 0.25 && stepped(0.1, 0.05, -1, 0.08) === 0.08 && stepped(200, 1, 1, 1, 200) === 200, 'Pfeiltasten: ein Schritt ohne Rundungsrest, Grenze gilt')
  ok(/e.key === 'Escape'[^\n]*!late && start.current !== value\) onCommit\(start.current\)/.test(f), 'Esc holt den Wert vor dem Tippen zurück, auch in Feldern, die schon beim Tippen übernehmen')
}

console.log('Gehäuse: Prüfliste')
{
  const c = (level: CaseCheck['level'], title: string): CaseCheck => ({ id: 'x', level, title, detail: '' })
  const hot = { checks: [{ level: 'error' as const, title: 'D1 zu heiß', detail: 'ca. 94 °C' }, { level: 'warn' as const, unknown: true, title: 'Bauteilgrenze nicht belegt', detail: '' }] }
  const l = caseRows([c('ok', 'Wand'), c('warn', 'Steg')], hot), n = caseCounts(l)
  ok(n.error === 1 && n.warn === 1 && n.unknown === 1 && l.some(x => x.title === 'D1 zu heiß'), 'Ein zu heißes Bauteil steht in der Prüfliste und zählt als Fehler')
  ok(caseCounts(caseRows([c('ok', 'Wand')], null)).unknown === 1 && caseCounts(caseRows([c('ok', 'Wand')], null, 'Abgebrochen')).unknown === 1, 'Ohne Wärmerechnung heißt es „nicht geprüft“, nie „alles ok“')
}

console.log('Fragen und Texte')
{
  const F = (ref: string) => ({ ref, value: 'X', pads: [], lib: '' }) as unknown as Footprint
  const auto = (ref: string, name: string, ask: string, amp?: object) => ({ ref, how: 'offen', note: '', ...(amp ? { amp } : {}), basis: { method: '', inputs: [{ name, ref, ask, value: '', trust: 'fehlt' }] } }) as unknown as AutoPower
  const q = (a: AutoPower) => partQuestions([F(a.ref)], [a], {})[0]
  ok(/Leistung.*Watt/.test(q(auto('D3', 'Strom durch D3', 'Welcher Strom fließt im Betrieb durch D3?')).input.ask!), 'Gibt es nur ein Feld in Watt, fragt BoardLab nach der Leistung')
  ok(/Strom/.test(q(auto('D3', 'Strom durch D3', 'Welcher Strom fließt im Betrieb durch D3?', { kind: 'vf', v: 0.4, what: '' })).input.ask!), 'Mit Feld in Ampere bleibt die Frage nach dem Strom')
  ok(/Ruhestrom/.test(q(auto('U1', 'Ruhestrom U1', 'Welcher Ruhestrom steht im Datenblatt?')).input.ask!), 'Ein Feld für den Ruhestrom behält seine Frage')
  ok(!/Strom nimmt \$\{me\}/.test(src('core/thermal/autoPower.ts')), 'Die Frage zur Leistung eines Bausteins nennt Watt')
  const advice = critiqueAdvice({ fix: [], note: /'(Kein Werkzeug: in der App „Bezeichner ordnen"\.)'/.exec(src('core/quality/critique.ts'))?.[1] }).join(' ')
  ok(/^Im Layout/.test(advice) && !/Werkzeug/.test(advice), `Kritik ohne internen Text: ${advice}`)
  ok(/>Bezeichner ordnen</.test(src('renderer/src/printPanel.tsx')) && /Bezeichner ordnen/.test(src('renderer/src/layout/panels/finish.tsx')), 'Dieselbe Funktion heißt in Ansicht und Layout gleich')
}

console.log('Dateinamen')
{
  const b = { ...emptyBoard('Demo Motortreiber', 20, 20) }
  ok(releaseName(b, revOf(b)) === 'Demo_Motortreiber_RevA' && revOf({ ...b, titleBlock: { rev: 'C' } }) === 'C', 'Einzeldateien heißen vorn wie das Fertigungspaket')
}

console.log('Fenster mit der Tastatur')
{
  ok(tabTo(3, 2, false) === 0 && tabTo(3, 0, true) === 2 && tabTo(3, 1, false) === -1 && tabTo(3, 1, true) === -1, 'Tab läuft im Fenster im Kreis')
  ok(tabTo(3, -1, false) === 0 && tabTo(3, -1, true) === 2 && tabTo(0, -1, false) === -1, 'Steht der Fokus nirgends, holt Tab ihn ins Fenster zurück')
  // Jedes Fenster geht durch dieselbe Behandlung; Ausnahmen haben eine eigene (Laden, Verlegen: gesperrt; Verbund: ganze Seite)
  const dir = fileURLToPath(new URL('../src/renderer/src', import.meta.url)), files = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.tsx'))
  const bare = files.filter(f => { const t = src('renderer/src/' + f); return /<div className="dlgback/.test(t) && !/useDialogFocus\(/.test(t) })
  ok(bare.sort().join() === 'layout/panels/autoRoute.tsx,systemView.tsx', `Fenster ohne gemeinsame Tastatur-Behandlung: ${bare.join(', ')}`)
}

console.log('Umbruch')
{
  const css = src('renderer/src/styles.css')
  ok(!/^\.jump\b/m.test(css) && /^nav\.jump \{[^}]*flex-wrap: wrap/m.test(css), 'Die Sprungleiste im Export bricht um und trifft die Karten der Befunde nicht')
  ok(!/\.sub \{[^}]*break-all/.test(css), 'Tabellen brechen nicht mitten in Zahlen um')
  ok(!/#e7eaf0/.test(src('renderer/src/layerDialog.tsx')), 'Lagennamen nehmen die Schriftfarbe des Designs')
}

console.log('Assistent in der Schrittleiste')
{
  const a = src('renderer/src/assistantPanel.tsx'), css = src('renderer/src/styles.css'), jsx = a.slice(a.indexOf("<section className={big ? 'assist wide'"))
  const head = jsx.slice(jsx.indexOf('className="ahead"'), jsx.indexOf('className="amsgs"'))
  ok(!/^\.ahead \{[^}]*flex-wrap: wrap/m.test(css) && !/className="amode"/.test(a) && !head.includes('<select') && jsx.indexOf('className="awho"') > jsx.indexOf('className="ainput"'), 'Kopf in einer Zeile, kein Umschalter, die Modellwahl steht unten')
  ok(jsx.indexOf('{card}') > 0 && jsx.indexOf('{card}') < jsx.indexOf('className="amsgs"') && !/Erst anmelden|Ohne Internet arbeiten/.test(a), 'Der nächste Schritt steht vor der Unterhaltung')
  ok(/\{chatApi && \(ready \|\| busy\) && <div className="ainput">\s*<div className="arow">\s*<textarea/.test(jsx) && /busy \? <button.{0,40}chatApi\?\.stop\(\)/.test(jsx), 'Eingabefeld nur, wenn gesendet werden kann; Anhalten bleibt')
  const card = a.slice(a.indexOf('const step = '), a.indexOf("<section className={big ? 'assist wide'"))
  ok(['onConnect', 'statusErr', 'mate.name', 'doingOf(mate.work)'].every(t => card.includes(t)), 'KI verbinden, Fehlertext, verbundenes Programm und was es tut stehen in der Karte')
  ok(!/Claude-Abo anmelden|chat:login|\blogin\(/.test(a + src('preload/index.ts') + src('main/assistant.ts')), 'BoardLab bietet keine Anmeldung mehr an')
  ok(/Dein Text ist gemerkt/.test(card), 'Ein schon getippter Auftrag gilt nicht als verloren')
  ok(/\.assist button\.primary:disabled \{[^}]*var\(--panel2\)/.test(css), 'Gesperrtes Senden ist grau')
}

console.log('Große Platinen im Hintergrund')
{
  const { isBig } = await import('../src/renderer/src/heavyJob'), { HEAVY } = await import('../src/renderer/src/heavyRun'), { importKicadPcb } = await import('../src/core/kicad/importPcb'), { demoKicadPcb } = await import('../src/core/demo')
  const { GAP_ASK, slip } = await import('../src/renderer/src/numInput'), { rulesOf } = await import('../src/core/rules'), { pointInBigPoly, pointInPoly } = await import('../src/core/geom')
  const demo = importKicadPcb(demoKicadPcb(), 'Demo'), many = { ...demo, tracks: Array.from({ length: 12 }, () => demo.tracks).flat() }
  ok(!isBig(demo) && isBig(many) && isBig({ ...demo, rules: { ...rulesOf(demo), clearance: 6 } }), 'kleine Platine sofort, viele Bahnen oder großer Abstand im Hintergrund')
  const base = { board: demo, pkgs: new Map(), lib: {}, powers: {}, extra: [], result: null, qty: 5 }
  // Ein- und Ausgang müssen den Weg zum Hintergrund-Thread und zurück unverändert überstehen
  for (const k of ['drc', 'checks', 'chips', 'order'] as const) {
    const run = HEAVY[k] as (i: unknown) => unknown, flat = (v: unknown) => JSON.stringify(v, (key, x) => key === 'ms' ? 0 : x instanceof Map || x instanceof Set ? [...x] : x), i = k === 'order' ? { ...base, extra: {} } : base
    ok(flat(structuredClone(run(structuredClone(i)))) === flat(run(i)), `${k}: im Hintergrund dasselbe Ergebnis wie im Fenster`)
  }
  {
    // Eine andere Platine verdrängt die Rechnung: Wer auf Knopfdruck wartet, erfährt es, sonst hinge das Nachladen für immer
    const { runHeavy } = await import('../src/renderer/src/heavyJob'), g = globalThis as { Worker?: unknown }, was = g.Worker; g.Worker = class { postMessage() { /* antwortet nie */ } terminate() { /* weg */ } }
    const got: string[] = [], late: string[] = []; runHeavy('points', base as never, (o, why) => got.push(`${o} ${why}`)); const stop = runHeavy('points', base as never, () => late.push('x')); stop(); runHeavy('points', { ...base, board: { ...demo, nets: [...demo.nets] } } as never, () => undefined); await new Promise(r => setTimeout(r, 10)); g.Worker = was
    ok(got.length === 1 && /^null .*verdrängt/.test(got[0]) && !late.length, 'verdrängte Rechnung meldet sich ab, eine abbestellte nicht')
    g.Worker = class { postMessage() { /* antwortet nie */ } terminate() { /* weg */ } }; const mid: string[] = []; for (const n of ['a', 'b', 'c']) runHeavy('points', base as never, (_o, why) => mid.push(n + ' ' + why)); await new Promise(r => setTimeout(r, 10)); g.Worker = was; ok(mid.length === 1 && /^b .*verdrängt/.test(mid[0]), 'auch ein Wartender, den ein jüngerer ersetzt')
  }
  ok(slip(12) === 0.12 && slip(1.5) === 0.15 && slip(20) === 0.2 && slip(8) === 0.08 && GAP_ASK === 2, 'verrutschtes Komma beim Kupferabstand: Vorschlag 0,12 mm')
  // Vieleck mit vielen Ecken: schneller Weg und einfacher Weg sagen überall dasselbe, auch genau auf Höhe einer Ecke
  const star = Array.from({ length: 400 }, (_, i) => { const a = i * Math.PI / 200, r = i % 2 ? 6 : 10; return { x: Math.round(r * Math.cos(a) * 100) / 100, y: Math.round(r * Math.sin(a) * 100) / 100 } }); let differ = 0
  for (let x = -11; x <= 11; x += 0.37) for (let y = -11; y <= 11; y += 0.25) if (pointInBigPoly(x, y, star) !== pointInPoly(x, y, star)) differ++
  for (const p of star) for (const dx of [-0.01, 0, 0.01]) if (pointInBigPoly(p.x + dx, p.y, star) !== pointInPoly(p.x + dx, p.y, star)) differ++
  ok(differ === 0, 'großes Vieleck: gleiche Antwort wie beim einfachen Rechenweg')
}

console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
