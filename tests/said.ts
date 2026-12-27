// Was der Wunsch schon beantwortet: jede Frage und jede Antwort des Katalogs, dazu genannte Ströme, Spannungen, Typen und Bauteile.
//   npx tsx tests/said.ts
import { boardRelease } from '../src/core/quality/verdict'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Session } from '../src/mcp/session'
import { briefing, COMMON, DEVICES, wantsAuto } from '../src/core/design/questions'
import { parseRequirements } from '../src/core/design/requirements'
import { SAID, saidIn } from '../src/core/design/said'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')

/** Frage → je Antwort ein Satzteil; null = an keinem Wort zu erkennen (dann bleibt es beim Fragen oder beim Vorschlag) */
const SAY: Record<string, (string | null)[]> = {
  'drohne.motor': ['Drohne mit 4 kleinen Motoren', 'Drohne mit 4 Bürstenmotoren 8520', 'Drohne mit bürstenlosen Motoren'],
  'drohne.rahmen': ['Drohne, die Platine soll der Rahmen sein', 'Drohne mit Lochbild 25,5 mm', 'Drohne mit Lochbild 30,5 mm'],
  'esc.bec': [null, 'Drohne mit 4 ESC, versorgt vom BEC'],
  'esc.rahmen': [null, 'Drohne mit ESC und Lochbild 30,5 mm', 'Drohne mit ESC und Lochbild 25,5 mm', 'Drohne mit ESC, die Platine soll der Rahmen sein'],
  'eingang.art': ['ESP32 an 24 V mit 2 Endschaltern', 'ESP32 an 24 V, 2 Eingänge von der SPS'],
  'drohne.imu': ['Drohne mit Lagesensor auf der Platine', 'Drohne, Gyro als Modul'],
  'drohne.funk': ['Drohne, gesteuert mit dem Handy', 'Drohne mit RC-Fernsteuerung'],
  'drohne.akkustand': ['Drohne, Akkuspannung messen', 'Drohne ohne Akkumessung'],
  'rfid.aktion': ['RFID-Leser als Türöffner', 'RFID-Leser, soll nur melden'],
  'rfid.belegung': ['RFID-Leser, blaues Standardmodul', 'RFID-Leser von Joy-IT'],
  'rfid.lage': ['RFID, Leser abgesetzt am Kabel', 'RFID, Antenne direkt über der Platine'],
  'audio.quelle': ['Lautsprecher mit Bluetooth', 'Lautsprecher als Webradio', 'Lautsprecher mit Klinke'],
  'audio.leistung': ['Lautsprecher mit 3 W', 'Lautsprecher mit 20 W'],
  'audio.laufzeit': ['Lautsprecher mit Akku für 4 Stunden', 'Lautsprecher mit Akku für 10 Stunden'],
  'relais.aufgabe': ['Garagentor über den Tastereingang', 'Garagentor, den Motor direkt schalten'],
  'relais.last': ['Heizung mit einem Relais', 'Heizung mit vier Relais', 'Heizung nur messen'],
  'relais.endlage': ['Garagentor mit Endschaltern', 'Garagentor ohne Rückmeldung'],
  'relais.bedienung': ['Garagentor mit dem Handy bedienen', 'Garagentor nur mit Taster'],
  'relais.ort': ['2 externe Relais', '2 Relais auf der Platine'],
  'relais.kontakt': ['Relais, Kontakte schalten 24 V', 'Relais für 230 V'],
  'relais.ausfall': ['Relais nach Stromausfall aus', 'Relais, Zustand bleibt erhalten'],
  'relais.fuehler': ['Bewässerung mit I2C-Fühler', 'Bewässerung mit kapazitiven Fühlern'],
  'motor.servo': ['Servos mit eigenem 5-V-Netzteil', 'Servos aus der Platine versorgt'],
  'motor.richtung': ['Motor vor und zurück', 'Motor nur in eine Richtung'],
  'motor.endschalter': ['Motor ohne Endschalter', 'Motor mit Endschalter', 'Motor mit Drehgeber'],
  'led.art': ['LED-Streifen warmweiß', 'LED-Streifen RGB', 'LED-Streifen WS2812'],
  'led.summe': ['LED-Dimmer, alle Kanäle gleichzeitig', 'LED-Dimmer, nicht alle gleichzeitig'],
  'led.sicherung': ['LED-Dimmer, eine Sicherung genügt', 'LED-Dimmer mit Sicherung je Kanal'],
  'anzeige.typ': ['Anzeige OLED', 'Anzeige mit Farbdisplay', 'Anzeige nur im Browser'],
  'anzeige.fuehler': ['Wetterstation, Sensor auf der Platine', 'Wetterstation, Fühler abgesetzt'],
  'anzeige.uhrzeit': ['Uhr mit NTP', 'Uhr mit DS3231'],
  'anzeige.weckton': ['Wecker mit Summer', 'Wecker nur mit Licht'],
  'sensor.fuehler': ['Sensor für Luftfeuchte', 'Sensor am langen Kabel', 'I2C-Sensor'],
  'sensor.platz': ['Temperatursensor über I2C fest auf der Platine', 'Temperatursensor über I2C als Modul'],
  'sensor.intervall': ['Sensor misst jede Minute', 'Sensor sendet alle 15 Minuten', 'Sensor sendet stündlich'],
  'sensor.zelle': ['Sensor mit 18650', 'Sensor mit flachem LiPo'],
  'sensor.laden': ['Sensor, über USB laden', 'Sensor mit Wechselakku'],
  'sensor.schutz': ['Sensor, Schutzschaltung auf der Platine', 'Sensor, Akku mit eingebautem Schutz'],
  'bus.fahrzeug': ['CAN-Knoten fürs Labor', 'CAN-Knoten fürs Auto'],
  'bus.abschluss': ['CAN, Abschluss zuschaltbar', 'CAN am Ende der Leitung', 'CAN in der Mitte des Busses'],
  'bus.trennung': ['CAN, gemeinsame Masse', 'CAN galvanisch getrennt'],
  'lader.zellen': ['Ladegerät für eine Li-Ion-Zelle', 'Ladegerät für 3 Zellen', 'Ladegerät für LiFePO4'],
  'regler.waerme': ['12 V auf 5 V mit 2 A, offen aufgebaut', '12 V auf 5 V, 2 A nur kurzzeitig', '12 V auf 5 V mit 2 A im geschlossenen Gehäuse'],
  umgebung: ['fürs Wohnzimmer', 'für den Garten', 'für den Schaltschrank', 'fest im Auto verbaut'],
  'batterie.art': ['Sensor mit 6 AA-Batterien', 'Sensor an der Autobatterie', 'Sensor mit einer Li-Ion-Zelle statt Batterien'],
  'akku.art': ['Motor mit Akku, eine Li-Ion-Zelle', 'Motor mit 2S Akku', 'Motor mit 12 V Akku', 'Motor mit 24 V Akku'],
  'led.laenge': ['WS2812 mit 60 LEDs pro Meter, 1 m', 'WS2812 mit 60 LEDs pro Meter, 2 m', 'WS2812 mit 60 LEDs pro Meter, 5 m', 'WS2812 mit 60 LEDs pro Meter, 10 m'],
  'led.einspeisung': ['WS2812, 600 LEDs, Einspeisung alle 2 m', 'WS2812, 600 LEDs, Helligkeit begrenzen'],
  'usb.daten': ['ESP8266, über USB programmieren', 'ESP8266 mit externem Adapter'],
  befestigung: ['Platine zum Verschrauben', 'auf Hutschiene', 'ohne Löcher'],
  bestueckung: ['Bestückung vom Fertiger', 'von Hand löten']
}
/** Zahlen liest der Parser selbst; beim Budget gibt es nichts zu wählen, und nach dem Zweck wird nur gefragt, wenn der Wunsch keinen nennt */
const PARSED = ['zweck', 'motorCurrent', 'railCurrent', 'senseCurrent', 'motor.strom', 'budget']

console.log('Jede Frage, jede Antwort')
{
  const all = [...DEVICES.flatMap(d => d.questions), ...COMMON]
  const loose = all.filter(q => !PARSED.includes(q.field) && (SAID[q.field]?.length !== q.options.length || SAY[q.field]?.length !== q.options.length)).map(q => q.field)
  ok(!loose.length, `alle ${all.length} Fragen haben je Antwort ein Muster und einen Prüfsatz ${loose.join(', ')}`)
  const wrong = Object.entries(SAY).flatMap(([f, l]) => l.flatMap((t, i) => { const s = t === null ? [] : saidIn(f, t); return t === null || s.length === 1 && s[0].option === i ? [] : [`${f} „${t}": ${s.map(x => `${x.option} ${x.quote}`).join('; ') || 'nichts'} statt ${i}`] }))
  ok(!wrong.length, `${Object.values(SAY).flat().length} Sätze treffen genau ihre Antwort ${wrong.join(' | ')}`)
  // durch den ganzen Ablauf: Wo die Frage zum Wunsch gehört, gilt genau diese Antwort, mit und ohne „entscheide selbst"
  let seen = 0
  const off: string[] = []
  for (const [f, l] of Object.entries(SAY)) l.forEach((t, i) => { if (t !== null) for (const auto of [false, true]) {
    const p = parseRequirements(t), b = briefing(p.req, p.known, t, new Map(), { auto }), q = all.find(x => x.field === f)!, got = b.effective.get(f)
    if (got === undefined && !b.questions.some(x => x.field === f)) continue   // hat schon der Parser gelesen, oder die Frage passt nicht dazu
    seen++; if (got !== q.options[i].text && !(f === 'sensor.intervall' && got && t.toLowerCase().includes(got))) off.push(`${f} „${t}"${auto ? ' (selbst)' : ''}: ${got ?? 'gefragt'}`)
  } })
  ok(!off.length && seen > 90, `${seen} Durchläufe übernehmen die Antwort aus dem Wunsch ${off.join(' | ')}`)
}

console.log('Mehrdeutig, verneint, nichts gesagt')
{
  const t = 'Drohne mit ESP32-S3, 4 kleine Motoren oder bürstenlose mit ESC, 1S LiPo, entscheide selbst', p = parseRequirements(t), b = briefing(p.req, p.known, t, new Map(), { auto: wantsAuto(t) }), q = b.questions.find(x => x.field === 'drohne.motor')
  ok(!!q && /klein.* und .*(?:bürstenlos|esc)/i.test(q.why) && !b.effective.has('drohne.motor'), `zwei Antworten im Satz: gefragt, auch bei „entscheide selbst" (${q?.why})`)
  ok(!saidIn('drohne.motor', 'Drohne ohne bürstenlose Motoren').length && !saidIn('relais.ort', 'Relais nicht auf der Platine').some(x => x.option === 1), 'Verneintes zählt nicht')
  ok(!saidIn('drohne.motor', 'erstelle mir eine drohne, die fliegen kann').length, 'nichts gesagt: Es bleibt beim Fragen')
  const s = new Session(), r = s.planDesign({ text: 'Drohne mit ESP32-S3, 4 größere Bürstenmotoren 8520, 1S LiPo', approval: 'decide', detail: true } as never) as unknown as { blocks: { id: string }[]; coverage: { open: string[] }; assumptions: { text: string }[] }
  ok(!r.blocks.some(x => /^motor/.test(x.id)) && r.coverage.open.some(o => /größere Bürstenmotoren/.test(o)) && r.assumptions.some(a => /aus dem Wunsch: „(?:8520|größere)/.test(a.text)), '8520: keine zu kleine Motorstufe, offener Punkt, Beleg aus dem Satz')
}

console.log('Genannte Werte, Typen und Bauteile')
{
  type Cov = { open: string[]; unmet?: { unit: string; text: string }[] }
  const plan = (text: string) => new Session().planDesign({ text, approval: 'decide', detail: true } as never) as unknown as { coverage: Cov; open_questions: { field: string }[]; assumptions?: { text: string }[] }
  const led = plan('LED-Streifen-Steuerung WS2812B 5 V mit ESP32, 5 A und Mikrofon')
  ok(led.coverage.open.some(o => /^Mikrofon/.test(o)), 'Mikrofon steht bei den offenen Punkten')
  const ask = new Session().planDesign({ text: 'LED-Streifen-Steuerung WS2812B 5 V mit ESP32' }) as unknown as { open_questions: { field: string }[]; requirements: { power: { vMin: number; vMax: number } } }, pw = ask.open_questions.find(q => q.field === 'power')
  ok(!pw && ask.requirements.power.vMin < 5 && ask.requirements.power.vMax < 6, '5 V im Wunsch: gilt für das Netzteil, keine Rückfrage')
  ok(plan('Strommessung bis 2 A bei 12 V mit INA226 und ESP32').coverage.open.some(o => /^INA226 \(gebaut wird INA219/.test(o)) && !plan('Strommessung bis 2 A bei 12 V mit INA219 und ESP32').coverage.open.some(o => /^INA/.test(o)), 'INA226 gewünscht, INA219 gebaut: genannt; INA219: nichts zu melden')
  // Freigabe an der gebauten Platine
  const build = (text: string) => { const s = new Session(), x = s as unknown as { placeList: (...a: unknown[]) => unknown[] }, real = x.placeList; x.placeList = function (...a) { return real.apply(this, a).slice(0, 1) }; s.buildDesign({ text, approval: 'decide', route: false } as never); return s }
  const s = build('ESP32 an 24 V mit 2 Ausgängen je 1 A, eine Leitung mit 9 A'), gate = () => (s.scoreDesign({}) as unknown as { gates: { title: string; ok: boolean; detail: string }[] }).gates.find(g => g.title === 'Platine entspricht dem Wunsch')!
  ok(!gate().ok && /Genannt, aber nicht erfüllt: 9 A/.test(gate().detail), `genannter Strom ohne Abnehmer sperrt (${gate().detail})`)
  s.acceptWarning({ action: 'accept', keys: [boardRelease(s.board!).decide.find(p => p.single)!.key], reason: 'Leitung läuft außen vorbei' } as never); ok(gate().ok, 'mit Begründung freigegeben')
  const fine = build('ESP32 an 24 V mit 2 Ausgängen je 1 A'); ok(!fine.board!.design!.want!.some(w => w.key === 'named'), 'erfüllte Werte sperren nicht')
}

console.log(fails ? `\n${fails} FEHLER` : '\nAussagen im Wunsch: alles in Ordnung')
process.exit(fails ? 1 : 0)
