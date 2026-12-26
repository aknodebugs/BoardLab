// Was der Wunsch verlangt, muss auf der Platine sein – sonst heißt das Urteil „nicht fertig": Funktionsliste des Assistenten,
// Hauptfunktionen, LED-Streifen nach Metern, Steckerarten, Akkuart, doppelt benannte Lasten, Reihenfolge der Annahmen.
//   npx tsx tests/soll.ts
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripIn } from '../src/core/design/pixels'
import { parseRequirements } from '../src/core/design/requirements'
import { acceptPoints, boardRelease } from '../src/core/quality/verdict'
import { Session } from '../src/mcp/session'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
type Plan = { main_missing?: { what: string; how: string }[]; next: string; notes?: string[]; coverage: { open: string[]; complete: boolean }; assumptions?: { field: string; text: string }[]; open_questions: { field: string; suggest: string | null }[]; requirements: { mcu: string; power: { source: string; vMin: number; vMax: number }; counts: { load: number; led?: number; button?: number; pixel?: number; input?: number }; features: string[]; extras?: string[]; pixelCurrent?: number; loadCurrent?: number; pwm?: boolean } }
const plan = (text: string, more: object = {}, s = new Session()) => s.planDesign({ text, approval: 'decide', detail: true, ...more } as never) as unknown as Plan
const lack = (text: string, more: object = {}) => (plan(text, more).main_missing ?? []).map(g => g.what).join(' | ')

console.log('1. Nichts Sicherheitskritisches verschwindet')
for (const [t, re] of [
  ['LED Streifen 12V 3A dimmen mit Drehknopf, ohne Programmieren', /ohne Programmieren/], ['Raspberry Pi Pico mit USB-C Buchse und OLED Display', /USB-C-Buchse \(gebaut ist Micro-USB/],
  ['ESP32 Platine mit Hohlstecker 12V und zwei Relais', /Hohlbuchse/]
] as [string, RegExp][]) ok(re.test(lack(t)), `${t}: ${lack(t)}`)
// seit es dafür Bausteine gibt (io.ts): nicht mehr „fehlt“, sondern im Plan
for (const [t, x] of [
  ['ESP32 mit zwei Endschaltern und einem Not-Aus Eingang, 24V Versorgung', 'estop'], ['Motor 12 V 1 A mit Notaus', 'estop'], ['Förderband 24 V 1 A mit Not-Halt', 'estop'],
  ['LED Streifen 12V 3A dimmen mit Drehknopf', 'ana_in'], ['Lüfter 12 V 4-polig regeln, ESP32', 'fan4'], ['Heizmatte 12 V 2 A, Temperatur mit NTC, ESP32', 'ntc_in']
] as [string, string][]) ok(!lack(t) && !!plan(t).requirements.extras?.includes(x), `${t}: ${x} geplant ${lack(t)}`)
ok(plan('Motor 12 V 1 A mit ESP32, ohne Akku, kein Display').assumptions!.some(a => /Weggelassen wie gewünscht: „ohne Akku", „kein Display"/.test(a.text)), 'eingehaltene Verneinungen stehen bei den Annahmen')

console.log('2. LED-Streifen nach Metern')
for (const [t, n] of [['10 Meter WS2812 LED Streifen mit 60 LEDs pro Meter, 5V, ESP32', 600], ['WS2812 Streifen 5m lang mit 60 LEDs/m, 5V Netzteil', 300], ['WS2812, 60 pro m, 2 m, 5 V', 120], ['WS2812 5m mit 30, 5 V Netzteil', 150], ['zwei WS2812-Streifen je 3 m, 60 LEDs/m, 5 V', 360], ['WS2812B mit 24 LEDs, USB-C', 24], ['WS2812 mit 100 LEDs, Leitung 5 m lang, 5 V', 100]] as [string, number][]) ok(parseRequirements(t).req.counts.pixel === n, `${t}: ${parseRequirements(t).req.counts.pixel} LEDs, soll ${n}`)
ok(stripIn('WS2812 mit 60 LEDs pro Meter')?.total === undefined && !!new Session().planDesign({ text: 'WS2812 mit 60 LEDs pro Meter, ESP32, 5 V Netzteil' } as never).open_questions.some(q => q.field === 'led.laenge'), 'Dichte ohne Länge: gefragt')
{
  const p = plan('10 Meter WS2812 LED Streifen mit 60 LEDs pro Meter, 5V, ESP32')
  ok(!p.main_missing && p.coverage.complete, 'Länge und Dichte sind verbraucht, nichts bleibt offen')
  ok(p.requirements.pixelCurrent === 10 && /600 LEDs \(10 m mit 60 je Meter\).*36 A/.test(p.assumptions![0].text), `Strom daraus steht ganz oben: ${p.assumptions![0].text.slice(0, 110)}`)
}

console.log('3. Akku ohne Art')
{
  const q = new Session().planDesign({ text: 'Ich brauche eine Platine mit Akku und Motor' } as never) as unknown as Plan
  ok(q.open_questions.some(x => x.field === 'akku.art'), 'Akku und Motor: gefragt, welcher Akku')
  const p = plan('Akku und Motor 12V, Platine mit ESP32'), e = plan('Ich brauche eine Platine mit Akku und Motor')
  ok(p.requirements.power.source === 'dc' && p.requirements.power.vMax > 12 && /12-V-Akku/.test(p.assumptions![0].text), `Motor 12 V: keine einzelne Zelle (${p.requirements.power.vMin}–${p.requirements.power.vMax} V)`)
  ok(/Akku.*3,0–4,2 V.*Motoren und Lasten bekommen nur/.test(e.assumptions![0].text), 'eine Zelle: Folge für den Motor steht als erste Annahme da')
  ok(!new Session().planDesign({ text: 'Motor 6 V an 2S LiPo, ESP32' } as never).open_questions.some(x => x.field === 'akku.art'), 'Akkuart genannt: keine Frage')
}

console.log('4. Eine Last, zwei Namen')
for (const [t, n] of [['Werkstattlampe: LED Streifen 12V 3A dimmen', 1], ['Lampe 12 V 1 A per WLAN schalten, ESP32 mit Relais', 1], ['Lüftersteuerung mit ESP32, 12V PC-Lüfter regeln', 1], ['Bilgepumpe und Ankerlicht schalten, 12 V', 2], ['Heizmatte 12V 2A, Lichtband 12V 1A, ESP32', 2], ['Heizbett 24V 5A schalten, dazu ein Lüfter 24V', 2], ['Frontlicht und Rücklicht schalten, 12 V', 2]] as [string, number][]) ok(parseRequirements(t).req.counts.load === n, `${t}: ${parseRequirements(t).req.counts.load}, soll ${n}`)
ok(!plan('Gleichstrommotor 12V 1A, Drehzahl mit Poti, ESP32').requirements.extras?.includes('signal') && !!plan('Gleichstrommotor 12V 1A, Drehzahl mit Poti, ESP32').requirements.extras?.includes('ana_in'), 'Drehzahl mit Poti ist kein Zähleingang, sondern ein Analogeingang')
ok(!!plan('Drehzahl eines Motors messen mit ESP32, 12 V').requirements.extras?.includes('signal'), 'Drehzahl messen bleibt ein Zähleingang')
ok(plan('Gerät fürs Auto: ESP32, CAN, Zündung erkennen').requirements.counts.input === 1, 'Zündung: ein Schalteingang')
ok(parseRequirements('Sensorknoten mit STM32, 24 V').req.mcu === 'stm32f103' && parseRequirements('STM32F407 mit CAN').req.mcu === 'stm32' && plan('RS485 mit STM32, 24 V').assumptions!.some(a => /STM32F103C8T6/.test(a.text)), 'STM32 ohne Zusatz: vorhandener STM32F103, als Annahme genannt')

console.log('5. Funktionsliste des Assistenten')
{
  const T = 'Zwei Pumpen 12 V 2 A per Handy, dazu ein Taster', s = new Session()
  ok(/^functions fehlt/.test(plan(T, {}, s).next), 'ohne Liste: plan_design fordert sie an')
  const good = plan(T, { functions: [{ kind: 'load', name: 'Pumpe', count: 2, volts: 12, amps: 2 }, { kind: 'button', count: 1 }, { kind: 'radio' }, { kind: 'supply_in', volts: 12 }] }, s)
  ok(!good.main_missing && !/functions fehlt/.test(good.next), 'Liste passt zum Plan: nichts zu melden')
  const bad = plan(T, { functions: [{ kind: 'load', count: 3, amps: 4 }, { kind: 'stepper' }, { kind: 'lora' }, { kind: 'button', count: 2 }, { kind: 'supply_in', volts: 24 }, { kind: 'other', name: 'Nebelmaschine' }, { kind: 'quatsch' }] }, s), w = (bad.main_missing ?? []).map(g => g.what).join(' | ')
  ok(/Lastausgang: 3 gewünscht, 2 geplant/.test(w) && !/Schrittmotor/.test(w) && JSON.stringify(bad.requirements).includes('stepper') && /LoRa/i.test(w) && bad.requirements.counts.button === 2 && /24 V gewünscht/.test(w) && /4 A gewünscht, ausgelegt für 2 A/.test(w) && /Nebelmaschine/.test(w), `Abweichungen: ${w}`)
  ok(!!bad.notes?.some(n => /quatsch/.test(n)) && bad.main_missing!.every(g => g.how.length > 5), 'unbrauchbarer Eintrag genannt, jede Lücke mit Weg')
  ok(/zu viele Lastausgänge/.test(lack(T, { functions: [{ kind: 'load', count: 1 }] })), 'mehr gebaut als gewünscht fällt auf')
  ok(!!(s.planDesign({ answers: { qty: '10' }, approval: 'decide' } as never) as unknown as Plan).main_missing, 'die Liste gilt für diesen Wunsch weiter')
}

console.log('5b. Funktionsliste speist den Plan')
{
  const fan = plan('Lüftersteuerung für meinen Serverschrank, soll leiser werden wenn es kühl ist, 12V', { functions: [{ kind: 'sensor', name: 'Temperaturfühler', count: 1 }, { kind: 'load', name: 'Lüfter mit PWM', count: 2, volts: 12, amps: 0.3 }] }), r = fan.requirements
  ok(r.counts.load === 2 && r.loadCurrent === 0.3 && !!r.pwm && !!r.extras?.includes('env') && !fan.main_missing, `Lüfter: ein Aufruf, ${r.counts.load} Ausgänge mit ${r.loadCurrent} A, PWM und Fühler`)
  ok(!fan.assumptions!.some(a => /Strom je Lastausgang|Wie viel Strom/.test(a.text)) && fan.assumptions!.some(a => /BME280 auf der Platine/.test(a.text)), 'Strom nicht mehr angenommen, Bauform des Fühlers steht bei den Annahmen')
  const F = [{ kind: 'load', name: 'Magnetventil', count: 4, volts: 24, amps: 0.4 }, { kind: 'radio' }, { kind: 'input', name: 'Schwimmerschalter', count: 1 }, { kind: 'led', count: 2 }], g = plan('Gießsteuerung per App', { functions: F })
  ok(g.requirements.counts.load === 4 && g.requirements.counts.input === 1 && g.requirements.counts.led === 2 && g.requirements.power.vMax > 24 && g.assumptions!.some(a => /24 V, weil die Lasten/.test(a.text)) && !g.main_missing, 'knapper Satz: Zahlen, Eingang und Versorgung kommen aus der Liste')
  const T = 'Zwei Pumpen 12 V 2 A per Handy', L = [{ kind: 'load', count: 3, volts: 12, amps: 2 }], ask = (more: object) => (new Session().planDesign({ text: T, functions: L, ...more } as never) as unknown as Plan).open_questions.find(q => q.field === 'counts.load')
  ok(ask({})?.suggest === '2', 'Satz nennt zwei, Liste drei: gefragt, Vorschlag ist die Zahl aus dem Satz')
  const an = plan(T, { functions: L, answers: { 'counts.load': '3' } })
  ok(an.requirements.counts.load === 3 && !an.main_missing, 'die Antwort des Nutzers gilt')
  ok(!plan(T, { functions: L, answers: { 'counts.load': '2' } }).main_missing, 'auch gegen die Liste')
  ok(plan(T, { functions: L, requirements: { counts: { load: 1 } } }).requirements.counts.load === 1 && !ask({ requirements: { counts: { load: 1 } } }), 'ausdrückliche requirements gehen vor')
  ok(!plan('Lüfter 12 V 1 A schalten, ESP32, ohne WLAN', { functions: [{ kind: 'load', count: 1 }, { kind: 'radio' }] }).requirements.features.includes('wifi'), 'was der Satz ausschließt, kommt über die Liste nicht zurück')
  ok(plan('Fünf Ausgänge 24 V 1 A mit ESP32', { functions: [{ kind: 'load', name: 'Ausgänge' }] }).requirements.counts.load === 5, 'Eintrag ohne Zahl verkleinert nichts')
  ok(!plan('Zwei Rollladenmotoren 24V 2A hoch und runter, ESP32 mit WLAN').requirements.counts.load, 'Motoren am äußeren Treiber: kein überflüssiger Lastausgang')
}

console.log('5c. LED-Streifen: Reihenfolge und Schreibweise egal')
{
  const P = [['10m', '10 m', '10 meter'], ['led streifen', 'ledstreifen', 'LED-Streifen'], ['60 pro meter', '60/m', '60 leds pro m', '60leds/m'], ['mit handy steuern', 'per handy'], ['netzteil 5v', '5v netzteil', '5 V']], bad: string[] = []
  let i = 0
  for (const o of [[0, 1, 2, 3, 4], [4, 2, 0, 1, 3], [1, 0, 2, 4, 3], [2, 1, 0, 4, 3], [3, 4, 1, 2, 0], [2, 0, 4, 3, 1], [4, 1, 3, 0, 2], [0, 4, 2, 3, 1]]) for (const sep of [' ', ', ', ',']) {
    const t = o.map(x => P[x][i++ % P[x].length]).join(sep), p = plan(t), r = p.requirements
    if (r.counts.pixel !== 600 || r.counts.load || p.main_missing || p.coverage.open.length || r.power.vMax > 5.6) bad.push(t)
  }
  ok(!bad.length, `24 Schreibweisen ergeben 600 LEDs an 5 V ${bad.join(' | ')}`)
  const w = plan('12v led streifen 5m 60 pro meter mit handy dimmen')
  ok(!w.requirements.extras?.includes('pixel') && w.requirements.loadCurrent === 2 && !w.main_missing && w.assumptions!.some(a => /geschätzt 2 A: 300 LEDs/.test(a.text)), 'an 12 V: einfarbig, Strom aus Länge und Dichte geschätzt')
  ok(!plan('led streifen warmweiß 5v 60 pro meter 2m schalten, esp32').requirements.extras?.includes('pixel'), 'einfarbig genannt: bleibt ein Schaltausgang')
}

console.log('6. Annahmen nach Wichtigkeit')
{
  const a = plan('ESP32 mit CAN und zwei Relais, 24 V').assumptions!
  ok(/^Üblich: Stückzahl/.test(a.at(-1)!.text) && a.filter(x => /Stückzahl|Budget|bestückt|M3/.test(x.text)).length === 1, `Übliches in einer Zeile am Ende (${a.length} Zeilen)`)
  const env = (t: string) => plan(t).assumptions!.map(x => x.text).join(' ')
  ok(!/innen, trocken/.test(env('Gerät fürs Auto am 12 V Bordnetz mit ESP32 und Relais')) && !/innen, trocken/.test(env('Wetterstation mit ESP32 und BME280, USB-C')) && /innen, trocken/.test(env('ESP32 mit einer LED, USB-C')), 'Auto und Wetterstation nicht „innen, trocken"')
  ok(/zwischen dem Plus-Pol der Klemme und seinem Eingang \(nicht gegen Masse\)/.test(env('ESP32 mit zwei Endschaltern, 24 V')), 'Anschluss der Eingänge richtig beschrieben')
}

console.log('7. Urteil')
{
  const s = new Session(); s.buildDesign({ text: 'ESP32 mit zwei Endschaltern und einem Servo, 24V Versorgung', approval: 'decide', route: false } as never)
  const r = s.releaseCheck({}) as unknown as { verdict: string; summary: string }
  ok(r.verdict === 'nicht fertig' && /^Nicht fertig – auf der Platine fehlt: Servo/.test(r.summary), r.summary?.slice(0, 120))
  const a = acceptPoints(s.board!, boardRelease(s.board!).decide.filter(p => p.single && /Servo/.test(p.text)), 'Servo hängt an einer eigenen Platine')
  ok(a.accepted.some(x => /Servo/.test(x)) && !boardRelease(a.board).blockers.some(b => /Servo/.test(b.detail)) && a.board.design!.want!.some(w => w.key === 'missing'), 'Freigabe mit Begründung nimmt die Sperre weg, die Forderung bleibt gespeichert')
  const f = new Session(); f.buildDesign({ text: 'Spannungswandler von 24V auf 5V 1A mit Schraubklemmen und Sicherung', approval: 'decide', route: false } as never)
  ok(!/Sicherung/.test(JSON.stringify((f.releaseCheck({}) as unknown as { blockers: unknown[] }).blockers)), 'PTC-Sicherung sperrt sich nicht selbst')
}
{
  // USB-C mit 2 A: Zwischen die Buchsenkontakte passt die 10-K-Breite nicht
  const u = new Session(), b = u.buildDesign({ text: 'USB-C Lüfter 5V 2A mit ESP32 schalten', approval: 'decide' } as never) as unknown as { routing?: { open_after: number }; slim_tracks?: string }
  ok(b.routing?.open_after === 0 && (!b.slim_tracks || /VBUS.*20 K statt 10 K/.test(b.slim_tracks)), `USB-C mit 2 A vollständig verlegt; ${b.slim_tracks ?? 'ohne schmalere Bahnen'}`)
}
console.log(fails ? `${fails} Fehler` : 'soll: alles bestanden'); process.exit(fails ? 1 : 0)
