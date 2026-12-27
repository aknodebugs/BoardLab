// Jedes ausgefüllte Feld der Funktionsliste wirkt auf den Plan, wird verglichen oder als nicht verwendet genannt – für alle Arten und Felder.
// Dazu Kennwerte aus dem Namen, schwächer gewählte Antworten, Gefahren aus dem Plan und Belastungsproben im Urteil.
//   npx tsx tests/felder.ts
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FN_KINDS } from '../src/core/design/functions'
import { ntcIn } from '../src/core/design/fnValues'
import { hazards } from '../src/core/design/hazards'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import { acceptRisk, acceptWish, boardRelease } from '../src/core/quality/verdict'
import { loadProject, saveProject } from '../src/core/edit/project'
import { Session } from '../src/mcp/session'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
type R = { anaRange?: number; stepperCurrent?: number; stepperType?: string; ntcOhm?: number; ntcBeta?: number; motorCurrent?: number; loadCurrent?: number; counts: Record<string, number | undefined> }
type Plan = { main_missing?: { what: string }[]; weaker_than_wished?: string[]; notes?: string[]; coverage: { open: string[]; assumed: string[] }; requirements: R; open_questions: { field: string }[] }
const plan = (text: string, more: object = {}, s = new Session()) => s.planDesign({ text, approval: 'decide', detail: true, ...more } as never) as unknown as Plan
const lack = (p: Plan) => (p.main_missing ?? []).map(g => g.what).join(' | ')

console.log('1. Alle Arten mal Felder')
{
  // Werte, die nirgends von selbst passen: Verschwindet einer, steht sein Feld hier als Fehler
  const VAL = { count: 3, volts: 41, amps: 23 }, T = 'Steuerung mit ESP32, 12 V Netzteil', lost: string[] = []
  let n = 0
  for (const kind of FN_KINDS) for (const k of ['count', 'volts', 'amps'] as const) {
    n++
    const bare = plan(T, { functions: [{ kind, name: 'Ding' }] }), p = plan(T, { functions: [{ kind, name: 'Ding', [k]: VAL[k] }] })
    const said = `${lack(p)} ${(p.notes ?? []).join(' ')}`, val = new RegExp(`(?<!\\d)${VAL[k]}(?!\\d)`)
    const used = JSON.stringify(bare.requirements) !== JSON.stringify(p.requirements) || p.open_questions.length > bare.open_questions.length
    // ein fehlender Baustein ist als Ganzes gemeldet
    const none = (bare.main_missing ?? []).length > 0 && /Ding/.test(lack(p))
    if (!val.test(said) && !used && !none) lost.push(`${kind}.${k}`)
  }
  ok(!lost.length, `${n} Felder übernommen, verglichen oder genannt${lost.length ? ', verloren: ' + lost.join(', ') : ''}`)
}

console.log('2. Werte kommen im Plan an')
for (const [t, f, get, want] of [
  ['Datenlogger der zwei Signale 0-10V misst und auf SD Karte schreibt, ESP32, 24V Versorgung', [{ kind: 'analog', name: 'Signal 0–10 V', count: 2, volts: 10 }], r => r.anaRange, 10],
  ['ESP32 mit Analogeingang für ein SPS Signal bis 10V, 24V Versorgung', undefined, r => r.anaRange, 10],
  ['Messgerät mit ESP32, 24 V', [{ kind: 'analog', name: 'Signal 0–10 V' }], r => r.anaRange, 10],
  ['Messgerät mit ESP32, 24 V', [{ kind: 'analog', volts: 5 }], r => r.anaRange, 5],
  ['Schlitten mit ESP32, 12 V', [{ kind: 'stepper', name: 'Nema17 mit A4988', amps: 1.2 }], r => `${r.stepperType} ${r.stepperCurrent}`, 'A4988 1.2'],
  ['ESP32 mit Schrittmotor an 12V, A4988, 1,2A pro Phase', undefined, r => r.stepperCurrent, 1.2],
  ['Heizmatte 24 V 2 A mit ESP32, Temperatur mit NTC 100k', undefined, r => r.ntcOhm, 100000],
  ['Thermometer mit ESP32, 12 V', [{ kind: 'ntc', name: 'NTC 10k B3435' }], r => `${r.ntcOhm} ${r.ntcBeta}`, '10000 3435']
] as [string, object[] | undefined, (r: R) => unknown, unknown][]) { const got = get(plan(t, f ? { functions: f } : {}).requirements); ok(got === want, `${t.slice(0, 60)}: ${got}`) }
ok(/24 V gewünscht, ausgelegt für 10 V/.test(lack(plan('Messgerät mit ESP32, 24 V', { functions: [{ kind: 'analog', name: 'Signal', volts: 24 }] }))), '0–24 V geht nicht: gemeldet')
ok(ntcIn('zwei NTC Fühler 10k').ohm === 10000 && ntcIn('100 kΩ NTC').ohm === 100000 && ntcIn('NTC an 24 V').ohm === undefined && ntcIn('Widerstand 10k').ohm === undefined, 'Fühlerwert nur am NTC gelesen')
{ const p = planDesign(parseRequirements('NTC 47k mit ESP32, 12 V Netzteil').req); ok(planDesign(parseRequirements('NTC 100k mit ESP32, 12 V Netzteil').req).blocks.some(b => /100 kΩ/.test(b.block.title)) && !plan('NTC 100k mit ESP32, 12 V Netzteil').main_missing, 'NTC 100k wird gebaut'); ok(p.req.ntcOhm === 47000 && /47 kΩ gewünscht/.test(lack(plan('NTC 47k mit ESP32, 12 V Netzteil'))), 'NTC 47k: Abweichung gemeldet') }

console.log('3. Schwächer gewählt ist sichtbar, fehlend bleibt fehlend')
{
  const H = 'Heizbett 24V 15A schalten mit MOSFET und ESP32', F = [{ kind: 'load', name: 'Heizbett', count: 1, volts: 24, amps: 15 }], a = plan(H, { functions: F, answers: { loadCurrent: 'bis 6,5 A' } })
  ok(!a.main_missing && /15 A gewünscht, ausgelegt für 6,5 A/.test((a.weaker_than_wished ?? []).join()), `Heizbett: ${a.weaker_than_wished}`)
  ok(/15/.test((plan(H, { answers: { loadCurrent: 'bis 6,5 A' } }).weaker_than_wished ?? []).join()), 'auch ohne Funktionsliste')
  ok(/Motorausgang/.test(lack(plan('Motorsteuerung für einen Gleichstrommotor 24V 10A mit ESP32', { functions: [{ kind: 'motor', name: 'Motor', count: 1, volts: 24, amps: 10 }], answers: { 'exit.motor': 'fertiges Motortreiber-Modul außen anschließen' } }))), 'Motor ohne Ausgang: fehlt trotz Antwort')
  ok(/Steuersignale/.test(lack(plan('Motorsteuerung für einen Gleichstrommotor 24V 10A mit ESP32', { answers: { 'exit.motor': 'fertiges Motortreiber-Modul außen anschließen' } }))), 'auch ohne Funktionsliste')
  const s = new Session(); s.buildDesign({ text: H, functions: F, approval: 'decide', answers: { loadCurrent: 'bis 6,5 A' }, route: false } as never)
  const r = boardRelease(s.board!), x = acceptWish(s.board!, 'kleineres Heizbett'), r2 = boardRelease(x.board)
  ok(r.todo.some(t => /^Schwächer als gewünscht, vom Nutzer so gewählt: .*15 A/.test(t)) && !r.blockers.some(b => /Hauptfunktion|Wunsch/.test(b.title)), 'steht als offener Punkt, sperrt nicht')
  ok(!r2.todo.some(t => /15\s?A/.test(t)) && r2.task.state === 'erfüllt', 'mit Begründung freigegeben: weg')
  ok(r.points.some(p => p.way === 'risk' && /Thermosicherung/.test(p.text)), 'Heizung: Thermosicherung angemahnt')
}

console.log('4. Gefahren halten „bestellfertig" auf')
{
  const p = planDesign(parseRequirements('Schrittmotor Nema17 mit 24V ansteuern, TMC2209, ESP32, zwei Endschalter und ein Not-Aus Eingang').req), h = hazards(p)
  ok(p.blocking.some(t => /Stoß.*28 V/.test(t)) && h.some(t => /zertifiz/.test(t)) && h.some(t => /anlauf/.test(t)), `Modul ohne Stoßreserve abgesagt; Zertifikat und Wiederanlauf offen: ${h.length} Punkte`)
  ok(!hazards(planDesign(parseRequirements('ESP32 mit BME280, USB-C').req)).length, 'harmloser Entwurf: nichts')
  ok(hazards(planDesign(parseRequirements('Roboter mit zwei Getriebemotoren 6V 1A, ESP32-S3, läuft an 2S LiPo').req)).some(t => /6 V Nennspannung.*8,4 V.*%/.test(t)), '6-V-Motor an 2S: Tastverhältnis begrenzen')
  ok(hazards({ ...p, warnings: ['Neue Warnung, die niemand eingeordnet hat.'] }).some(t => /Neue Warnung/.test(t)), 'unbekannte Warnungen zählen als Gefahr')
  const s = new Session(); s.buildDesign({ text: 'ESP32-S3 mit WS2812 Streifen 30 LEDs, Strom über USB-C', approval: 'decide', route: false } as never)
  const r = boardRelease(s.board!), probe = r.todo.find(t => /^Belastungsprobe, Einschaltstrom an USB/.test(t))
  if (r.stress?.probes.some(q => /Einschaltstrom an USB/.test(q.title) && q.state === 'hält nicht')) {
    ok(!!probe && r.verdict !== 'bestellfertig', 'nicht bestandene Probe steht in den offenen Punkten')
    ok(!boardRelease(acceptRisk(s.board!, 'eigenes Netzteil am Tisch').board).todo.some(t => /Einschaltstrom/.test(t)), 'mit Begründung hingenommen: weg')
  } else ok(true, 'Einschaltstrom hält')
  const n = new Session(); n.buildDesign({ text: 'Förderband mit 24V Motor 1A, Start und Stopp Taster, Not-Aus Pilztaster, ESP32', approval: 'decide', route: false } as never)
  const before = boardRelease(n.board!).todo.filter(t => /^Not-Aus/.test(t)).length
  const back = loadProject(saveProject(n.board!)); ok(before >= 2 && boardRelease(back).todo.filter(t => /^Not-Aus/.test(t)).length === before, `Not-Aus: ${before} Punkte offen, auch nach Speichern und Laden`)
  let no = ''; try { n.acceptWarning({ action: 'accept', keys: ['risk'] }) } catch (e) { no = String(e) } ok(/Begründung/.test(no), 'ohne Begründung keine Freigabe')
  // Not-Aus ist Schutz und geht nur einzeln durch, nicht über die Sammelfreigabe
  for (const p of boardRelease(n.board!).decide.filter(p => /^Not-Aus/.test(p.key))) n.acceptWarning({ action: 'accept', keys: [p.key], reason: 'Sicherheitsrelais sitzt außen' })
  const done = loadProject(saveProject(n.board!)); ok(!boardRelease(done).todo.some(t => /^Not-Aus/.test(t)) && done.design!.assumptions.some(t => /Hingenommen: Not-Aus.*Sicherheitsrelais/.test(t)), 'über accept_warning hingenommen, Begründung steht bei den Annahmen')
}

console.log('5. Keine falschen Sperren')
for (const [t, f] of [
  ['Kamera-Slider: ESP32 fährt einen Nema17 mit A4988 Treibermodul an 12V, 1,2A pro Phase, zwei Endschalter, Drehgeber zum Einstellen und ein kleines OLED', undefined],
  ['Schaltschrank-Lüfter: zwei 4-polige 12V Lüfter nach Temperatur regeln, zwei NTC Fühler 10k, ESP32-C3, Drehzahl per WLAN anzeigen', undefined],
  ['Lüftersteuerung mit atmega328, 12V PC-Lüfter 4-polig über PWM regeln, Temperatur mit NTC messen, 12V Netzteil', undefined],
  ['USB-C Netzteil Adapter: ESP32-S3 mit WS2812 Streifen 30 LEDs, zwei Taster zum Umschalten, Strom über USB-C 3A', [{ kind: 'led_strip', name: 'WS2812', count: 30, volts: 5, amps: 1.8 }]]
] as [string, object[] | undefined][]) { const p = plan(t, f ? { functions: f } : {}); ok(!p.main_missing && !p.coverage.open.some(o => /Kamera|1,2A|Temperatur"|Drehzahl|PWM|Lüftersteuerung|3A/.test(o)), `${t.slice(0, 40)}: ${lack(p) || p.coverage.open.join(' | ') || 'nichts offen'}`) }
ok(/Kamera/.test(JSON.stringify(plan('Türklingel mit Kamera und ESP32, 12 V'))), 'eine echte Kamera bleibt gemeldet')
ok(!new Session().planDesign({ text: 'ESP32 misst einen Drucksensor mit 0-10V Ausgang, 24V Versorgung' } as never).open_questions.some(q => q.field === 'loadCurrent'), 'Sensor mit Ausgang ist keine Last')
{
  const p = plan('Makro Tastatur mit RP2040, 8 Taster, OLED und Drehgeber', { approval: undefined, functions: [{ kind: 'button', name: 'Taste', count: 8 }], answers: { 'exit.fehlt.8 Taster': 'mit 4 bauen' } })
  ok(!p.open_questions.some(q => q.field === 'anzahl') && !/Tastatur/.test(lack(p)) && /8 gewünscht, 4 geplant/.test((p.weaker_than_wished ?? []).join()), `8 Taster, „mit 4 bauen": nicht noch einmal gefragt, als Abweichung sichtbar (${p.weaker_than_wished})`)
  ok(!p.main_missing?.some(g => /Tast/.test(g.what)), 'Tastatur aus Tastern ist kein fehlender Baustein')
}
{
  const T = 'Schrittmotor Nema17 mit 24V ansteuern, TMC2209, ESP32', p = plan(T, { approval: undefined, functions: [{ kind: 'stepper', name: 'Nema17 mit TMC2209', volts: 24 }], answers: { 'exit.stepper': 'Modul DRV8825 nehmen' } })
  ok(!plan(T, { approval: undefined }).open_questions.some(q => q.field === 'offen'), 'abgesagtes Modul wird nicht zusätzlich als unbekannt gefragt')
  ok(!p.main_missing && !p.open_questions.some(q => q.field === 'offen') && /TMC2209 gewünscht, geplant DRV8825/.test((p.weaker_than_wished ?? []).join()), 'anderes Treibermodul gewählt: sichtbar, sperrt nicht, keine zweite Frage')
}
console.log(fails ? `${fails} Fehler` : 'felder: alles bestanden'); process.exit(fails ? 1 : 0)
