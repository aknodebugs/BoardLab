// Rückfragen und Abdeckung: Wünsche in Alltagssprache gegen Fragenkatalog, Auswege aus Sperren, Annahmen, Freigabe.
//   npx tsx tests/fragen.ts
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Session } from '../src/mcp/session'
import { parseRequirements } from '../src/core/design/requirements'
import { ASK_MAX, catalogAnswer, DEVICES, devicesOf, leavesOpen, optionFor, wantsAuto } from '../src/core/design/questions'
import { onBoard, wishItems } from '../src/core/design/wish'
import { afterStep, stageOf, type StageFacts } from '../src/mcp/stages'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')

type Q = { field: string; question: string; options: string[]; suggest: string | null; why?: string; effects?: Record<string, string> }
type Plan = { ready: boolean; buildable: boolean; blocking: string[]; open_questions: Q[]; more_questions?: number; device: string; next: string; assumptions?: { field: string; text: string }[]; answers_not_understood?: unknown[]; runtime?: string; requirements: { mcu: string; extras?: string[] }; coverage: { open: string[]; assumed: string[]; done: string[]; unassigned: { quote: string }[]; by_hand: { what: string; how: string }[]; total: number; complete: boolean; text: string } }
const plan = (s: Session, text: string, answers?: Record<string, string>) => s.planDesign({ text, ...(answers ? { answers } : {}) }) as unknown as Plan
const refused = (s: Session, a: Parameters<Session['buildDesign']>[0]) => { try { s.buildDesign({ route: false, ...a }); return '' } catch (e) { return (e as Error).message } }

/** Wunsch → Felder, von denen mindestens eines als Pflichtfrage kommen muss ('' = keine Pflichtfrage nötig) */
const WISHES: [string, string][] = [
  ['erstelle mir einen drohne, die fliegen kann', 'drohne.motor'],
  ['Kleine Drohne mit ESP32-S3, 4 Motoren, 1S LiPo, MPU6050', 'drohne.motor'],
  ['Akkubetriebener Temperatursensor mit WLAN, soll 1 Jahr laufen', 'sensor.intervall'],
  ['24-V-Relaisplatine mit CAN, 4 Relais, für den Schaltschrank', 'relais.ort'],
  ['Motortreiber für einen 24-V-DC-Motor mit 5 A, Drehzahl per Poti', 'exit.motor'],
  ['Bluetooth-Lautsprecher mit 2x20 W Verstärker und Akku', ''],   // Quelle und Leistung stehen im Satz
  ['LED-Dimmer 4 Kanäle 24 V 5 A pro Kanal, WLAN', 'loadCurrent'],
  ['LED-Dimmer 4 Kanäle 24 V 5 A pro Kanal, WLAN, Plus schalten', 'exit.last'],
  ['Wetterstation mit ESP32-C3, BME280, TFT-Display und USB-C', 'exit.fehlt.Display'],
  ['Wetterstation mit ESP32-C3, BME280, OLED-Display und USB-C', ''],
  ['ESP8266-Platine mit CAN-Bus, Bluetooth und USB-C, möglichst klein, 20x15 mm, 2 Lagen, 6 Relais', 'exit.mcu'],
  ['Bewässerung mit ESP32, 4 Magnetventile 12 V, Bodenfeuchtesensoren', 'relais.fuehler'],
  ['Smarte Steckdose mit ESP32, 230 V, Strommessung', 'exit.fehlt.Netzspannung'],
  ['Platine mit einem ESP32-C3 und einer LED', 'power'],
  ['Ich brauche eine Steuerung für mein Garagentor', 'relais.aufgabe'],
  // 3 A schafft seit dem TPS54360B (3,5 A) der Baukasten selbst, 5 A nicht
  ['12 V auf 5 V, 3 A', ''], ['12 V auf 5 V, 5 A', 'exit.schiene'],
  ['USB-Hub mit 4 Ports', 'offen'],
  ['6 Servos am Pico, 5 V', 'motor.servo'],
  ['CAN-Knoten fürs Auto mit ESP32', 'power'],
  ['STM32F4 Board mit USB-C, CAN und 2 LEDs', 'mcuAlt'],
  // den STM32F103 gibt es als Baustein, den F407 nicht
  ['mach mal was mit nem stm32f103 und nem display', 'anzeige.typ'], ['mach mal was mit nem stm32f407 und nem display', 'mcuAlt'],
  ['RFID Leser für die haustür', 'rfid.aktion'],
  ['will mein led streifen im wohnzimmer übers handy dimmen', 'led.art'],
  ['ladegerät für 18650 zellen', 'lader.zellen'],
  ['kannst du mir ne uhr mit wecker bauen', 'anzeige.uhrzeit'],
  ['Thermostat für die Fußbodenheizung mit ESP32, 24 V', 'loadCurrent'],
  ['mach mir was womit ich die rolläden vom sofa aus steuern kann', 'relais.last'],
  ['Schaltregler von 24 V auf 5 V für einen Raspberry', 'railCurrent'],
  ['Schrittmotorsteuerung für 2 NEMA17, 24 V', 'exit.fehlt.Schrittmotoren'],
  ['ESP32-C3 mit CAN mit Busschutz, 12 V', 'bus.fahrzeug'],
  ['ESP32-S3 mit RS485 mit TVS am Bus, 24 V', ''],
  ['ESP32-C3 mit USB-C, Befestigungslöcher M3 und Prüfpunkte', ''],
  ['ESP32-C3 mit USB-C, 4 Bohrungen M3, Beschriftung Version 1.0', ''],
  // Strommessung gibt es jetzt, aber nur an der Klemme: am USB-Eingang ist das eine Entscheidung
  ['ESP32-C3 mit USB-C und Strommessung INA219', 'exit.strommessung'], ['ESP32-C3 mit Strommessung INA219, 12 V', 'senseCurrent'], ['ATmega328P mit RFID-Leser, 12 V', 'exit.rfid'],
  ['ESP32-C3 mit LiPo 2000 mAh und Tiefentladeschutz', ''],
  ['Türsensor mit Reedkontakt und Knopfzelle, 3 Jahre Laufzeit', 'mcu'],
  ['ESP32 schaltet eine Pumpe 12 V mit 40 W, Kabel 5 m lang', 'switchSide'],
  ['Datenlogger -20 °C bis 60 °C, misst alle 5 Minuten, USB', 'sensor.fuehler'],
  ['ESP32-S3 mit GPS NEO-6M und SD-Karte, 5 V USB', 'exit.fehlt.GPS'],
  ['Roboter mit 2 Motoren 6 V je 1 A und ESP32, Akku 2S', ''],
  ['PWM-Lüftersteuerung 25 kHz für 3 Lüfter 12 V 0,3 A mit ESP32-C3', 'switchSide'],
  ['Heizmatte 12 V 3 A mit ESP8266 schalten, Temperatur über I2C', 'switchSide'],
  ['ESP32-C3 mit 5 V und 100 mA Sensorversorgung, 40 x 30 mm, USB-C', '']
]
console.log(`Wünsche (${WISHES.length})`)
{
  const NUMBER = /(?<![\wäöüß.,]|[a-z]-)(?:\d+x)?(\d+(?:[.,]\d+)?)\s*-?\s*(?:v|a|ma|mah|w|mm|m|°c|khz|jahre?|minuten?)(?![\wäöüß])/gi
  let noQ: string[] = [], built: string[] = [], tooMany: string[] = [], lostNumbers: string[] = [], noExit: string[] = [], badSuggest: string[] = [], deadEnd: string[] = [], noHand: string[] = [], rounds = 0, asks = 0
  for (const [text, want] of WISHES) {
    const s = new Session(), p = plan(s, text), fields = p.open_questions.map(q => q.field)
    if (want ? !fields.includes(want) : fields.length) noQ.push(`${text} → ${fields.join(',') || 'keine'} (erwartet ${want || 'keine'})`)
    const e = refused(s, {}); if (!/^Nicht gebaut/.test(e) || p.ready) built.push(text)
    if (p.open_questions.length > ASK_MAX) tooMany.push(text)
    for (const q of p.open_questions) { if (q.suggest && !q.options.includes(q.suggest)) badSuggest.push(q.field); if (!q.why) badSuggest.push(q.field + ' ohne Grund') }
    if (p.blocking.length && !p.open_questions.some(q => q.field.startsWith('exit.') || ['mcuAlt', 'loadCurrent', 'audio.leistung', 'anzeige.typ', 'drohne.motor', 'aendern'].includes(q.field))) noExit.push(text)
    const items = wishItems(text, parseRequirements(text).req, s.plan!)
    for (const m of text.matchAll(NUMBER)) if (!items.some(i => i.what.includes(m[1])) && !p.coverage.assumed.some(a => /^Laufzeit/.test(a)) && !/Jahr/.test(m[0])) lostNumbers.push(`${m[0]} in „${text}"`)
    // Vorschläge annehmen: höchstens drei Runden, dann baubar bis auf die Freigabe
    let x = p, n = 0
    for (; x.open_questions.length && n < 6; n++) { asks += x.open_questions.length; x = plan(s, text, Object.fromEntries(x.open_questions.map(q => [q.field, q.suggest ?? q.options[0]]))); if (x.answers_not_understood) deadEnd.push(`${text}: ${JSON.stringify(x.answers_not_understood)}`) }
    rounds = Math.max(rounds, n)
    if (x.blocking.length || x.open_questions.length || !x.assumptions?.length || x.ready) deadEnd.push(`${text}: ${x.blocking.join('|')} ${x.open_questions.map(q => q.field)}`)
    if (x.coverage.by_hand.length < x.coverage.open.length || x.coverage.by_hand.some(h => h.how.length < 15)) noHand.push(text + ': ' + x.coverage.open.join('; '))
  }
  ok(!noQ.length, 'passende Pflichtfrage zu jedem Wunsch' + noQ.map(x => '\n         ' + x).join(''))
  ok(!built.length, 'ohne Antworten und Freigabe wird nichts gebaut' + built.join(' | '))
  ok(!tooMany.length, `höchstens ${ASK_MAX} Fragen auf einmal` + tooMany.join(' | '))
  ok(!badSuggest.length, 'jede Frage mit Grund, jeder Vorschlag steht unter den Antworten ' + badSuggest.join(', '))
  ok(!lostNumbers.length, 'jede Zahl mit Einheit ist umgesetzt, angenommen oder offen' + lostNumbers.map(x => '\n         ' + x).join(''))
  ok(!noExit.length, 'keine Sperre ohne Frage ' + noExit.join(' | '))
  ok(!deadEnd.length, 'mit den Vorschlägen kommt jeder Wunsch bis zur Freigabe' + deadEnd.map(x => '\n         ' + x).join(''))
  ok(rounds <= 3, `höchstens ${rounds} Fragerunden, im Schnitt ${(asks / WISHES.length).toFixed(1)} Fragen je Wunsch`)
  ok(!noHand.length, 'jeder offene Punkt nennt den Weg von Hand' + noHand.map(x => '\n         ' + x).join(''))
}

console.log('Auswege: jede angebotene Antwort löst ihre Sperre')
for (const text of WISHES.map(w => w[0])) {
  const p = plan(new Session(), text)
  for (const q of p.open_questions.filter(q => q.field.startsWith('exit.') && !/groesse|schiene/.test(q.field))) for (const o of q.options) {
    if (/nicht baubar/.test(o)) continue
    const x = plan(new Session(), text, { [q.field]: o })
    if (x.blocking.length >= p.blocking.length || x.answers_not_understood) ok(false, `${text}: ${q.field} „${o}" hilft nicht (${x.blocking.map(b => b.slice(0, 50))})`)
  }
}
ok(true, 'durchgespielt')
{
  const s = new Session(), t = 'Smarte Steckdose mit ESP32, 230 V, USB-C'
  const p = plan(s, t, { 'exit.fehlt.Netzspannung': 'So nicht bauen, Entwurf beenden (nicht baubar)' })
  ok(!p.buildable && !p.open_questions.length && /Nicht noch einmal fragen/.test(p.next), 'So nicht bauen: ehrliches Ende, keine weitere Frage')
  const h = new Session(), q = plan(h, 'USB-Hub mit 4 Ports', { mcu: 'Nein, ohne Mikrocontroller', offen: 'So nicht bauen, Entwurf beenden (nicht baubar)' })
  ok(!q.ready && !q.open_questions.length && /Nicht gebaut/.test(refused(h, { approval: 'decide' })), 'auch ohne Sperre gilt „So nicht bauen", selbst mit approval "decide"')
}

console.log('Gewünschter Controller wird nie still ersetzt')
for (const t of ['STM32F4 mit USB-C', 'stm32 blackpill mit 2 leds usb', 'Platine mit STM32F407 und CAN, 12 V, entscheide selbst', 'mach was mit nem STM32G431, usb, mir egal was, entscheide du']) {
  const s = new Session(), p = plan(s, t), e = refused(s, { approval: 'decide' })
  ok(p.requirements.mcu === 'stm32' && p.open_questions.some(q => q.field === 'mcuAlt') && /Nicht gebaut/.test(e), `„${t}": bleibt STM32, fragt, baut nicht – auch nicht mit „entscheide selbst"`)
}
{
  const s = new Session(), t = 'STM32F4 mit USB-C'; plan(s, t)
  const x = plan(s, t, { mcuAlt: 'egal' })
  ok(x.requirements.mcu === 'stm32' && !x.ready, '„egal" zum Controller: kein stiller Ersatz')
  const y = plan(s, t, { mcuAlt: 'ESP32-C3 stattdessen' })
  ok(y.requirements.mcu === 'esp32c3' && y.coverage.open.some(o => /STM32/.test(o)), 'nach der Wahl des Nutzers steht der STM32 als nicht umgesetzt da')
}

console.log('„Entscheide selbst"')
{
  const t = 'Steuerung für mein Garagentor, entscheide selbst', s = new Session(), p = plan(s, t)
  ok(p.ready && !p.open_questions.length && !!p.assumptions?.some(a => /Torantrieb/.test(a.text) && /von BoardLab gewählt/.test(a.text)), `baubar, die Wahl steht unter den Annahmen (${p.assumptions?.length})`)
  const b = s.buildDesign({ route: false }) as unknown as { assumptions: string[]; coverage: { by_hand: unknown[] }; next: string }
  ok(b.assumptions.length === p.assumptions!.length && b.assumptions.some(a => /Torantrieb/.test(a)) && s.board!.design!.assumptions.length === b.assumptions.length, 'Annahmen stehen im Ergebnis und im Projekt')
  ok(!wantsAuto('Die Schaltung soll selbst entscheiden, wann sie einschaltet') && wantsAuto('entscheide selbst') && wantsAuto('entscheid du') && leavesOpen('mir egal') && leavesOpen('weiß nicht') && !leavesOpen('nicht egal, 12 V'), 'Wortlaut sicher erkannt')
}

console.log('Annahmen und Freigabe')
{
  const t = 'ESP32-C3 mit einer LED, USB-C', s = new Session(), p = plan(s, t)
  ok(!p.ready && !p.open_questions.length && p.assumptions!.length >= 2 && /Üblich: Stückzahl: 5; Platine/.test(p.assumptions!.at(-1)!.text) && /build_design mit approval "confirmed"/.test(p.next), 'einfacher Wunsch: keine Frage, nur die Annahmen zur Freigabe')
  const e = refused(s, {})
  ok(/Annahmen sind noch nicht freigegeben/.test(e) && /im Chat/.test(e) && !/ask_user/.test(e), 'build_design ohne Freigabe: lehnt ab, nennt die Annahmen und fragt im Chat')
  ok(refused(s, { approval: 'confirmed' }) === '', 'nach der Freigabe wird gebaut')
  const holes = onBoard(s.board!).holes, cov = s.scoreDesign({}).coverage ?? ''
  ok(holes >= 2 || /Befestigungslöcher \(freigegeben/.test(cov), `freigegebene Löcher: vorhanden oder als offen genannt (${cov})`)
  const s2 = new Session(); plan(s2, t); s2.approve(s2.openForms())
  ok(plan(s2, t).ready && !plan(s2, t, { umgebung: 'draußen' }).ready && plan(s2, t).coverage.open.some(o => /Feuchte/.test(o)), 'geänderte Annahme: neue Freigabe nötig; was die Antwort offenlässt, steht da')
  const own = plan(new Session(), t, { umgebung: 'im Backofen bei 200 Grad' })
  ok(own.coverage.open.some(o => /Backofen/.test(o)), 'eigene Antwort, die niemand auswertet: steht als offener Punkt da')
  const run = plan(new Session(), 'Akkubetriebener Temperatursensor mit WLAN, soll 1 Jahr laufen', { 'sensor.fuehler': '1', 'sensor.intervall': 'jede Minute', 'sensor.zelle': 'flacher LiPo mit etwa 1000 mAh' })
  ok(/NICHT erreicht/.test(run.runtime ?? '') && /geschätzt/.test(run.runtime ?? ''), `Laufzeit gegen den Wunsch gerechnet: ${run.runtime?.slice(0, 90)} …`)
}

console.log('Abdeckung: was fehlt, steht als fehlend da')
for (const [t, re] of [['ESP32-C3 mit USB-C, Befestigungslöcher M3 und Prüfpunkte', /Befestigungslöcher.*Prüfpunkte/], ['ESP32-C3 mit USB-C, 4 Bohrungen M3, Beschriftung Version 1.0', /Befestigungslöcher.*Beschriftung/], ['ESP32-C3 mit USB-C und Strommessung INA219', /Strommessung/], ['ESP32-C3 mit USB-C und TPS61088', /TPS61088/], ['ESP32 mit USB-C und Poti', /Potentiometer/]] as [string, RegExp][])
  ok(re.test(plan(new Session(), t).coverage.open.join(' ')), t)
{ // seit 0.9 ein Baustein
  const c = plan(new Session(), 'ESP32-C3 mit LiPo mit Tiefentladeschutz').coverage as unknown as { done: string[]; open: string[] }
  ok(c.done.some(x => /Tiefentladeschutz/.test(x)) && !c.open.length, 'ESP32-C3 mit LiPo: Tiefentladeschutz wird gebaut')
}
{
  const a = plan(new Session(), 'ESP32-C3 mit CAN mit Busschutz, 12 V').requirements, b = plan(new Session(), 'ESP32-S3 mit RS485 mit TVS am Bus, 24 V').requirements
  ok(!!a.extras?.includes('busprotect') && !!b.extras?.includes('busprotect') && !b.extras?.includes('protect'), 'Busschutz und „TVS am Bus" werden gebaut, nicht mit dem Eingangsschutz verwechselt')
  const w = plan(new Session(), 'ESP32-C3 mit USB-C und einem Flusskompensator')
  ok(w.coverage.unassigned.some(u => u.quote === 'Flusskompensator') && /Flusskompensator/.test(w.next), 'unbekanntes Wort: als nicht zugeordnet genannt')
  const n = plan(new Session(), 'ESP32-C3 mit USB-C, ohne Display, kein Poti, keine Motoren')
  ok(n.device === 'Allgemein' && !n.coverage.open.length && !n.open_questions.length, 'Verneintes wird weder gefragt noch als fehlend gemeldet')
}

console.log('Katalog')
{
  const bad: string[] = [], req = parseRequirements('Test').req
  for (const d of DEVICES) for (const q of d.questions) {
    if (!q.why || q.options.length < 2) bad.push(q.field)
    for (const o of q.options) { const r = catalogAnswer(req, q.field, o.text); if (!r?.understood) bad.push(`${q.field}: ${o.text}`); if (o.open && !o.hand) bad.push(`${q.field}: ${o.text} ohne Weg von Hand`) }
  }
  ok(!bad.length, `${DEVICES.length} Gerätearten, ${DEVICES.reduce((n, d) => n + d.questions.length, 0)} Fragen, jede Antwort wird verstanden ${bad.join(', ')}`)
  const kinds: [string, string][] = [['quadcopter', 'drohne'], ['Akku-Logger', 'akkusensor'], ['Hutschienen-Relais', 'relais'], ['Motorsteuerung', 'motor'], ['RGB-Dimmer', 'led'], ['Musikbox', 'audio'], ['Wetterstation', 'anzeige'], ['Modbus-Knoten', 'bus'], ['Ladegerät', 'netzteil'], ['NFC-Leser', 'rfid'], ['Platine', 'allgemein']]
  ok(kinds.every(([t, id]) => devicesOf(t)[0].id === id), 'Geräteart erkannt: ' + kinds.map(([t]) => `${t} → ${devicesOf(t)[0].id}`).join(', '))
}

console.log('Zehn Stufen')
{
  const f: StageFacts = { project: '', planned: false, blocking: 0, questions: 0, approved: false, schParts: 0, schErrors: 0, parts: 0, unplaced: 0, overlaps: 0, tracks: 0, open: 0, ruleErrors: 0, reviewErrors: 0, seen: false, rounds: 0, released: false, exported: false }
  const none = () => false, st = (x: Partial<StageFacts>, has: (t: string) => boolean = none) => stageOf({ ...f, ...x }, has, 'chat'), B = { project: 'x', schParts: 9, parts: 9 }
  const got = [st({}), st({ planned: true, questions: 2 }), st({ planned: true }), st({ planned: true, approved: true }), st({ ...B, reviewErrors: 1 }), st({ ...B, overlaps: 2 }), st({ ...B, open: 3 }), st(B), st({ ...B, seen: true, score: 60 }), st({ ...B, seen: true, score: 90 })]
  ok(got.map(g => g.stage).join() === '1,2,3,4,5,6,7,8,9,10' && got.every(g => g.next.tool && g.next.why), 'jede Bedingung führt in ihre Stufe, immer genau ein nächster Schritt')
  ok(got.every(g => !/ask_user|critique_board|release_check/.test(JSON.stringify(g))), 'nicht angemeldete Werkzeuge werden nicht genannt')
  ok(st(B, t => t === 'critique_board').next.tool === 'critique_board' && st({ ...B, seen: true, score: 90 }, t => t === 'release_check').next.tool === 'release_check', 'critique_board und release_check, sobald es sie gibt')
  ok(st({ ...B, seen: true, score: 60, rounds: 4 }).stage === 10, 'nach vier Runden ist Schluss mit Nachbessern')
  const p = st({ ...B, seen: true, score: 90, pending: ['Relais fehlt'] }); ok(p.stage === 10 && p.next.tool !== 'release_check' && /Nutzer/.test(p.next.why), 'geprüft, aber offen: fragen statt noch einmal prüfen')
}

ok(/Noch 3 offen/.test(afterStep('route_all', { open_after: 3 }) ?? '') && /view_board/.test(afterStep('route_all', { open_after: 0 }) ?? '') && !!afterStep('move_component', { ref: 'R1' }) && !!afterStep('add_track', {}) && !!afterStep('auto_place', {}) && afterStep('route_all', { next: 'x' }) === undefined && afterStep('list_nets', []) === undefined, 'nach jedem Handgriff steht der nächste Schritt da')

console.log('Antworten in freien Worten')
{
  const said: [string, string, string][] = [
    ['drohne.motor','die kleinen','4 kleine'],['drohne.motor','so winzige aus der spielzeugdrohne','4 kleine'],['drohne.motor','brushless mit esc','Bürstenlose'],['drohne.motor','8520er','Größere'],
    ['drohne.rahmen','die platine soll der rahmen sein','Platine ist'],['drohne.rahmen','platine als rahmen','Platine ist'],['drohne.rahmen','hab schon einen mit 30.5','Vorhandener Rahmen, Lochbild 30,5'],
    ['rfid.aktion','tür aufmachen','Türöffner'],['rfid.aktion','soll mir nur ne nachricht schicken','Nur melden'],
    ['audio.quelle','vom handy per bluetooth','Bluetooth'],['audio.quelle','über aux','Klinke'],['audio.leistung','2x 20 watt','mehr als'],['audio.leistung','klein reicht','3 W'],
    ['relais.aufgabe','der hat so einen tasteranschluss','Tastereingang'],['relais.aufgabe','wie der wandtaster','Tastereingang'],['relais.aufgabe','den motor direkt','Motor direkt'],
    ['relais.last','eins','1 externes'],['relais.last','4 stück','4 externe'],['relais.last','nur messen','nichts'],
    ['relais.ort','sollen drauf sein','auf der Platine'],['relais.ort','direkt drauf','auf der Platine'],['relais.ort','extern','extern'],
    ['relais.kontakt','230v lampen','230 V'],['relais.kontakt','nur 12 volt sachen','nur Klein'],
    ['relais.fuehler','so kapazitive aus china','Analoge'],
    ['motor.servo','eigenes netzteil','eigenes'],['motor.servo','von der platine','aus der'],
    ['led.art','so digitale','adress'],['led.art','bunte mit 4 kabeln','RGB'],['led.art','warmweiß','einfarbig'],
    ['anzeige.typ','so ein kleines oled','kleines OLED'],['anzeige.typ','ein farbiges','Farb'],['anzeige.typ','brauch ich nicht','keine'],
    ['anzeige.uhrzeit','aus dem internet','über WLAN'],['anzeige.uhrzeit','soll auch ohne wlan gehen','Uhrenmodul'],
    ['sensor.fuehler','temperatur und luftfeuchte','Temperatur, Feuchte'],['sensor.fuehler','wassertemperatur mit kabel','Temperatur am langen'],
    ['sensor.intervall','alle 15 minuten','alle 10'],['sensor.intervall','einmal die stunde','jede Stunde'],['sensor.intervall','jede minute','jede Minute'],
    ['sensor.zelle','18650er','18650'],['sensor.zelle','so ein flacher','flacher'],['bus.fahrzeug','ja ins auto','ja'],['bus.fahrzeug','nein','nein'],
    ['lader.zellen','eine 18650','eine'],['lader.zellen','zwei in reihe','mehrere'],
    ['befestigung','schrauben','4 Löcher'],['usb.daten','einfach usb','über die USB'],['umgebung','im garten','draußen'],['bestueckung','löte ich selbst','alles von Hand']
  ]
  const wrong = said.filter(([f, a, w]) => !optionFor(f, a)?.toLowerCase().startsWith(w.toLowerCase())).map(([f, a, w]) => `${f} „${a}": ${optionFor(f, a)} statt ${w}`)
  ok(!wrong.length, `${said.length} lockere Antworten treffen die richtige Auswahl ${wrong.join('; ')}`)
  ok(optionFor('anzeige.typ', 'e-paper') === undefined, 'E-Paper ist nicht „keine Anzeige", es bleibt als Vorgabe stehen')
  const amp = catalogAnswer(parseRequirements('Motorsteuerung 12 V').req, 'motorCurrent', '2 Ampere'); ok(amp?.req.motorCurrent === 2, '„2 Ampere" ist ein Strom')
  const s = new Session(), open = s.planDesign({ text: 'erstelle mir eine drohne' }) as unknown as Record<string, unknown>
  ok(!('blocks' in open) && !('supply' in open) && !('suggestions' in open) && !(open.coverage as { done?: string[] }).done && /erst nach den Antworten/.test(String(open.note)), 'mit offenen Pflichtfragen steht kein halber Plan da')
  const full = s.planDesign({ text: 'erstelle mir eine drohne', detail: true } as never) as unknown as Record<string, unknown>; ok('blocks' in full, 'detail zeigt den vorläufigen Plan')
}

console.log(fails ? `\n${fails} FEHLER` : '\nRückfragen: alles in Ordnung')
process.exit(fails ? 1 : 0)
