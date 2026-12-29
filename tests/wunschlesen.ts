// Wünsche und Antworten richtig lesen: Batterien, Mengen, Netzteile, bewusst Weggelassenes, unklare Aufträge.
// npx tsx tests/wunschlesen.ts            Sollwerte stehen bei den Fällen, alle Sätze sind erfunden.
import './fixtures/heim'
import { finishBoard } from '../src/core/design/finish'
import { approvesPlan } from '../src/assistant/entwurf'
import { applyAnswerEx, parseRequirements, withoutMissing } from '../src/core/design/requirements'
import { Session } from '../src/mcp/session'
import { unitDigits } from '../src/core/design/numberWords'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const head = (s: string) => console.log('\n' + s)
const read = (t: string) => parseRequirements(t).req
interface Plan { buildable: boolean; blocking: string[]; open_questions: { field: string; options: string[]; suggest?: string }[]; answers_not_understood?: { field: string }[]; assumptions?: { text: string }[]; warnings?: string[]; blocks?: { id: string }[]; coverage: { open: string[] }; requirements: ReturnType<typeof read> }
const plan = (text: string, answers: Record<string, string> = {}, more: object = {}) => new Session().planDesign({ text, answers, ...more } as never) as unknown as Plan
const ids = (p: Plan) => (p.blocks ?? []).map(b => b.id), asked = (p: Plan) => p.open_questions.map(q => q.field)

head('LiFePO4: nie an den Li-Ion-Lader')
{
  const T = 'ESP32-C3 Sensor mit einer LiFePO4-Zelle, BME280, WLAN', F = 'exit.fehlt.LiFePO4-Zelle', p = plan(T)
  ok(!p.buildable && p.blocking.some(b => b.startsWith('LiFePO4-Zelle')) && p.open_questions.some(q => q.field === F && q.options.length === 3), 'sperrt und nennt drei Auswege')
  const by = plan(T, { [F]: 'ohne LiFePO4-Zelle bauen, von Hand ergänzen' })
  ok(by.buildable && by.requirements.power.source === 'usb' && !ids(by).some(b => /lipo|bat_|j_bat/.test(b)), 'von Hand ergänzen: kein Lader, kein Akkuschutz, kein Akkustecker')
  ok(by.coverage.open.some(o => /^LiFePO4-Zelle/.test(o)), 'der Wunsch bleibt als offener Punkt stehen')
  const li = plan(T, { [F]: p.open_questions.find(q => q.field === F)!.options[0] }, { approval: 'decide' })
  ok(ids(li).includes('lipo') && !!li.warnings?.some(w => /^Akku: Im Wunsch steht LiFePO4.*4,2 V/.test(w)), 'Li-Ion statt LiFePO4: Lader, aber mit Warnung')
  const s = new Session(), args = { text: T, answers: { [F]: p.open_questions.find(q => q.field === F)!.options[0] }, approval: 'decide' }
  s.planDesign(args as never); s.buildDesign({ ...args, route: false } as never)
  const r = s.releaseCheck({}) as unknown as { verdict: string; open_points: string[] }
  ok(r.open_points.some(o => /LiFePO4/.test(o)), 'bleibt bis zur Einzelfreigabe ein offener Punkt der Freigabe')
  ok(finishBoard(s.need(), { date: '2026-01-01' }).board.texts.some(t => t.text === 'Li-Ion 4,2V' && /SilkS/.test(t.layer)), 'Zellenart steht neben dem Akkustecker')
  const lfp = read(T), out = withoutMissing(lfp, () => true)
  ok(out.power.source === 'usb' && !out.features.includes('lipo') && !out.missing, 'gemeinsame Funktion für App und Werkzeuge: Akkuteil fällt mit weg')
  ok(!!read('ESP32 mit Display und Akku').missing && withoutMissing(read('ESP32 mit Display und Akku'), () => true).power.source === 'battery', 'andere Punkte lassen den Akku stehen')
}

head('Batterien')
{
  const range = (t: string) => { const p = read(t).power; return `${p.source} ${p.vMin}-${p.vMax}` }
  // Blei: 6 Zellen zu 1,75 V (leer) bis 2,45 V (Ladung); Mignon: 0,9 bis 1,6 V je Zelle
  const V: [string, string][] = [['ESP32 mit Autobatterie, 2 Relais', 'dc 10.5-14.7'], ['ESP32 an der Motorradbatterie, 1 LED', 'dc 10.5-14.7'], ['ESP32 mit Bleiakku und 2 Pumpen', 'dc 10.5-14.7'], ['ESP32 an der LKW-Batterie', 'dc 21-29.4'], ['ESP32 mit 3 AA, 1 LED', 'dc 2.7-4.8'], ['ESP32 mit 3x AAA, 1 LED', 'dc 2.7-4.8'], ['ESP32 mit AA x4, 1 LED', 'dc 3.6-6.4'], ['ESP32 mit 6 V Bleiakku', 'dc 5.3-7.4']]
  for (const [t, want] of V) ok(range(t) === want && !read(t).features.includes('lipo'), `${t}: ${range(t)}, soll ${want}, kein Lader`)
  ok(read('ESP32 an der Motorradbatterie, 1 LED').counts.motor === 0, 'Motorradbatterie ist kein Motor')
  ok(plan('ESP32 mit Autobatterie, 1 LED', {}, { approval: 'decide' }).assumptions?.some(a => /12 V Blei.*nicht genannt/.test(a.text)) === true, 'ohne Zahl gelesene 12 V stehen bei den Annahmen')
  for (const t of ['ESP32-C3 mit Batterien, 1 LED', 'ESP32-C3 batteriebetrieben, 1 LED', 'ESP32-C3, Alkaline Batterien, 1 LED']) ok(asked(plan(t)).includes('batterie.art') && !asked(plan(t)).includes('power'), `${t}: nach der Art gefragt`)
  ok(!asked(plan('ESP32-C3 mit 9V Blockbatterie, 1 LED')).some(f => /akku|batterie/.test(f)) && !asked(plan('ESP32-C3 mit Akku, 1 LED')).includes('batterie.art'), 'genannte Art und „Akku": keine Batteriefrage')
  const by = (a: Record<string, string>) => { const p = plan('ESP32-C3, 1 LED', a); return `${p.requirements.power.source} ${p.requirements.power.vMin}-${p.requirements.power.vMax}${p.answers_not_understood ? ' nicht verstanden' : ''}` }
  ok(by({ power: 'Autobatterie' }) === 'dc 10.5-14.7' && by({ power: '3x AA' }) === 'dc 2.7-4.8' && by({ power: 'Batterien' }).endsWith('nicht verstanden'), 'dasselbe als Antwort auf die Frage nach der Versorgung')
  ok(plan('ESP32-C3 batteriebetrieben, 1 LED', { 'batterie.art': '6 AA-Batterien in Reihe (5,4–9,6 V)' }).buildable && !!plan('ESP32-C3 batteriebetrieben, 1 LED', { 'batterie.art': 'blau' }).answers_not_understood, 'Antwort auf die Batteriefrage gilt, Unsinn wird neu gefragt')
  const few = plan('ESP32-C3 mit 3 AA, 1 LED')
  ok(!few.buildable && few.open_questions.some(q => q.field === 'exit.eingang' && /^6 AA/.test(q.options[0])) && !asked(few).includes('anzahl'), 'drei Zellen reichen dem Regler nicht: Auswege statt nur „ändern"')
}

head('Unklarer Wunsch')
{
  for (const t of ['mach mir was für meinen Garten', 'Ersatz für defekte Platine in der Waschmaschine', 'Platine mit Netzteil 12 V']) { const p = plan(t); ok(!p.buildable && asked(p)[0] === 'zweck', `„${t}": erst nach der Aufgabe fragen`) }
  for (const t of ['ESP32 Board mit USB', 'ESP32, 12 V, 2 Relais', '5V 2A Netzteil aus 24V', 'Türöffner mit RFID']) ok(!asked(plan(t)).includes('zweck'), `„${t}": keine Zweckfrage`)
  ok(plan('mach mir was für meinen Garten', { zweck: 'zwei Pumpen mit 12 V schalten' }).requirements.counts.load === 2, 'Antwort in eigenen Worten wird geplant')
  const own = (z: string) => plan('mach mir was für meinen Garten', { zweck: z }).coverage.open.join(' | ')
  ok(!/Vorgabe|Pumpen/.test(own('zwei Pumpen mit 12 V schalten')) && /klatscht/.test(own('zwei Pumpen mit 12 V schalten, wenn jemand klatscht')), 'aus der Antwort bleibt nur offen, was nicht umsetzbar ist')
  ok(plan('mach mir was für meinen Garten', { zweck: 'weiß nicht' }).buildable === false, 'ohne brauchbare Antwort bleibt die Frage stehen')
}

head('Mengen')
{
  const M: [string, string][] = [['200 Relais 24V, ESP32', '200 Lastausgänge'], ['1.000 Relais 24V, ESP32', '1000 Lastausgänge'], ['hundert Relais 24V, ESP32', '100 Lastausgänge'], ['100 Taster, ESP32, 5V USB', '100 Taster'], ['150 Eingänge 24V, ESP32', '150 Eingänge'], ['Ausgänge 300, 24V, ESP32', '300 Lastausgänge'], ['120 LEDs ESP32 5V USB', '120 Status-LEDs'], ['ESP32, 24V, 200 Analogeingänge', '200 Analogeingänge'], ['ESP32, 12V, 500 Schrittmotoren', '500 Schrittmotortreiber']]
  for (const [t, want] of M) ok(!!read(t).missing?.some(m => m.startsWith(want + ':') && /höchstens/.test(m)), `${t}: gesperrt mit „${want}"`)
  ok(read('100 Motoren 6V 1A ESP32, 6V Netzteil').counts.motor === 100 && !plan('100 Motoren 6V 1A ESP32, 6V Netzteil').buildable, '100 Motoren: gelesen und gesperrt')
  const none: string[] = ['Drohne mit 8520 Motoren, 1S LiPo', 'ESP32 12V, LED-Streifen 5m 120 LEDs/m WS2812', 'ESP32 24V, WS 2812 LEDs, 12 Stück', 'ESP32, 24V, LED-Streifen 24V 5m mit 120 LEDs pro Meter dimmen']
  for (const t of none) ok(!read(t).missing?.some(m => /höchstens/.test(m)), `${t}: Typ oder Streifendaten, keine Menge`)
}

head('Zahlwörter in Antworten')
{
  const r = read('ESP32, 6 V Netzteil, Motoren 6 V 1 A')
  for (const [a, n] of [['drei', 3], ['einer', 1], ['zwei Stück', 2], ['3', 3], ['keine', 0]] as const) { const x = applyAnswerEx(r, 'counts.motor', a); ok(x.understood && x.req.counts.motor === n, `„${a}" → ${n} Motoren (${x.req.counts.motor})`) }
  ok(applyAnswerEx(r, 'counts.load', 'vier').req.counts.load === 4 && applyAnswerEx(r, 'counts.led', 'einer').req.counts.led === 1 && applyAnswerEx(r, 'counts.input', 'fünf').req.counts.input === 5, 'dasselbe für Lasten, LEDs und Eingänge')
  ok(!applyAnswerEx(r, 'counts.motor', 'ein paar halt').understood && !applyAnswerEx(r, 'counts.motor', 'keine Ahnung').understood, 'ohne Zahl: nicht verstanden, wird neu gefragt')
}

head('Bus, Netzteil, Ausgänge')
{
  const sep = (t: string) => plan(t).assumptions?.find(a => /galvanisch getrennt sein/.test(a.text))?.text ?? ''
  ok(/ja, getrennt.*aus dem Wunsch/.test(sep('RS485 Modbus Knoten ESP32, 24V, galvanisch getrennt')) && /ja, getrennt.*aus dem Wunsch/.test(sep('RS485 Knoten ESP32, 24V, isoliert')), 'galvanisch getrennt: aus dem Wunsch gelesen')
  ok(/nein, gemeinsame Masse/.test(sep('RS485 Modbus Knoten ESP32, 24V, ohne galvanische Trennung')) && /nein, gemeinsame Masse/.test(sep('RS485 Knoten ESP32 24V, 4 galvanisch getrennte Eingänge')), 'verneint oder nur die Eingänge: Bus bleibt ungetrennt')
  const m = (t: string) => (read(t).missing ?? []).map(x => x.split(':')[0]).join(', ')
  ok(m('12V 2A Netzteil aus 24V mit einstellbarer Spannung') === 'Einstellbare Ausgangsspannung, Ausgangsspannung 12 V', '12 V aus 24 V, einstellbar: beides als nicht umsetzbar genannt')
  ok(m('Netzteil 24V auf 12V 2A') === 'Ausgangsspannung 12 V' && !m('5V 2A Netzteil aus 24V') && read('5V 2A Netzteil aus 24V').power.vMax > 24, 'andere Schreibweise gleich, 5 V bleibt baubar')
  const two = read('12V auf 5V 3A und 3,3V 1A, zwei Ausgänge, keine Mikrocontroller')
  ok(two.rails.join() === '5,3.3' && two.counts.load === 0 && two.mcu === 'none', 'zwei Spannungen: keine geschalteten Lastausgänge, kein Controller')
  ok(read('ESP32, 24V auf 5V, 2 Ausgänge mit 1 A schalten').counts.load === 2, 'geschaltete Ausgänge bleiben Lasten')
}

head('Ströme und Stückzahl in Worten')
{
  const a = plan('ESP32 12V, Pumpe mit drei Ampere')
  ok(a.requirements.loadCurrent === 3 && !a.coverage.open.some(o => /drei|Ampere/i.test(o)), 'drei Ampere: gelesen und nicht noch einmal offen')
  ok(read('ESP32 12V, zwei Pumpen mit je anderthalb Ampere').loadCurrent === 1.5, 'anderthalb Ampere')
  ok(unitDigits('sechzehn Volt, vierzig Watt und eight amps, zwölf Volt') === '16 Volt, 40 Watt und 8 amps, 12 Volt', 'ausgeschriebene Zahlen vor Volt, Ampere und Watt')
  ok(unitDigits('12 volts, twelve volts, 2 amps, 3 watts, 500 milliamperes') === '12 volt, 12 volt, 2 amps, 3 watt, 500 milliampere', 'englische Mehrzahl hinter Volt, Ampere und Watt')
  for (const t of ['ESP32 mit einem halben Ampere LED 12V', 'ESP32 mit einer 0,5A LED 12V', 'ESP32, 12V, eine Power-LED mit einem halben Ampere']) { const r = read(t); ok(r.counts.load === 1 && r.counts.led === 0 && r.loadCurrent === 0.5, `${t}: Lastausgang mit 0,5 A`) }
  for (const [t, load, pixel] of [['ESP32, 12V, 8 WS2812 LEDs und eine Power-LED 3 W', 1, 8], ['ESP32, 12V, eine Power-LED mit 0,7 A und ein Neopixel-Ring mit 12 LEDs', 1, 12], ['ESP32, 12V, eine Power-LED 3 W. Dazu 8 WS2812 LEDs.', 1, 8], ['ESP32, 12V, 8 WS2812 LEDs + eine Power-LED 3 W', 1, 8], ['ESP32, 12V, eine Power-LED 3 W neben 8 WS2812 LEDs', 1, 8], ['ESP32, 5V, 60 WS2812 LEDs mit 3 A', 0, 60], ['ESP32, 5V, WS2812-Streifen mit 60 LEDs 3 A', 0, 60], ['ESP32, 5V, WS2812-Streifen, 60 LEDs mit 3 A', 0, 60], ['ESP32 5V adressierbare LEDs 2 A', 0, undefined]] as const) { const c = read(t).counts; ok(c.load === load && (pixel === undefined || c.pixel === pixel), `${t}: ${load} Lastausgang (${c.load}), adressierbare LEDs ${c.pixel}`) }
  { const r = read('ESP32, 12V, 8 WS2812 LEDs+eine Power-LED 3 W'); ok(r.counts.load === 1, `„+“ ohne Leerzeichen trennt genauso: ${r.counts.load} Lastausgang`) }
  for (const t of ['ESP32, adressierbare +5V LED mit 1 A', 'ESP32, WS2812 an +5V 2A LED']) ok(read(t).counts.load === 0, `${t}: „+5V“ trennt nicht`)
  ok(read('ESP32, 12V, eine Power-LED mit 0,7 A und ein Neopixel-Ring mit 12 LEDs').loadCurrent === 0.7, 'der Strom der Power-LED bleibt')
  ok(read('ESP32, LED mit 20 mA').counts.led === 1 && read('ESP32, 12V 2A Netzteil, LEDs zur Anzeige').counts.load === 0, 'Anzeige-LED und Netzteilstrom bleiben, was sie sind')
  const q = read('ESP32-C3, 5V USB, mit Taster, ich brauche 20 Stück')
  ok(q.qty === 20 && q.counts.button === 1 && !q.missing, '20 Stück ist die Auflage, nicht 20 Taster')
  ok(asked(plan('ESP32-C3, 24V, Relais auf der Platine, ich brauche 4 Stück')).includes('anzahl.load') && read('ESP32-C3, 24V, Relais, 4 Stück').counts.load === 4, 'kleine Zahl mit zwei Lesarten: gefragt; „Relais, 4 Stück" bleibt die Zahl der Relais')
}

head('Freigabe des Plans')
{
  const yes = ['nichts ändern', 'keine Änderungen', 'nein, alles gut', 'nein passt schon', 'nee, bau es so', 'ok lass es so', 'passt so'], no = ['ok lass es', 'lass gut sein', 'ok, lass mal', 'nein danke', 'nein, nichts bauen', 'alles gut, aber kleiner']
  ok(yes.every(a => approvesPlan(a)), `gilt als Ja: ${yes.filter(a => !approvesPlan(a)).join(', ') || 'alle'}`)
  ok(!no.some(a => approvesPlan(a)), `gilt nicht als Ja: ${no.filter(a => approvesPlan(a)).join(', ') || 'keine'}`)
}
head('Funktionsliste und Typen')
{
  const fn = (text: string, functions: object[]) => new Session().planDesign({ text, functions } as never) as unknown as Plan & { main_missing?: { what: string }[] }
  const l = fn('ESP32 mit Zelle und Lader, BME280', [{ kind: 'battery', name: 'LiFePO4-Zelle' }, { kind: 'charger' }])
  ok(!l.buildable && l.blocking.some(b => b.startsWith('LiFePO4-Zelle')), 'LiFePO4 nur in der Funktionsliste: ebenso gesperrt')
  const a = fn('ESP32 Sensor mit BME280', [{ kind: 'battery', name: 'Autobatterie' }])
  ok(a.requirements.power.vMin === 10.5 && !a.requirements.features.includes('lipo') && !a.main_missing?.some(g => /Akku/.test(g.what)), 'Autobatterie nur in der Funktionsliste: 12 V Blei an der Klemme')
  const cov = (t: string) => (plan(t, {}, { approval: 'decide' }).coverage as unknown as { assumed: string[] }).assumed.join()
  ok(/BME680/.test(cov('esp32, 12 v, bme680 und mpu6050')) && /BME680/.test(cov('ESP32, 12 V, BME680 und MPU6050')), 'Typ klein geschrieben: genauso in der Abdeckung')
  ok(plan('ESP32, 24V, 2 NTC 47k', {}, { approval: 'decide' }).assumptions?.some(x => /10 kΩ.*im Wunsch stehen 47 kΩ/.test(x.text)) === true, 'NTC mit anderem Wert: steht so bei den Annahmen')
}
console.log(failed ? `\n${failed} FEHLER` : '\nwunschlesen: alles bestanden')
process.exit(failed ? 1 : 0)
