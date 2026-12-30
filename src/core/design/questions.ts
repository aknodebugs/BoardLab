// Rückfragen zum Entwurf, passend zur Art des Geräts: Was ein guter Entwickler vor dem ersten Strich fragt – mit Vorschlag,
// Grund und Folge jeder Antwort. Die Grundfragen (Versorgung, Controller, Laststrom …) stehen in requirements.ts (openQuestions);
// hier kommen der Katalog je Geräteart, die Rahmenbedingungen und die Auswege aus Sperren dazu.
//   prio 1 = ohne Antwort wird nicht gebaut · prio 2 = es gilt der Vorschlag, der Nutzer gibt ihn mit den Annahmen frei
// Reine Funktionen: Welche Fragen offen sind, folgt nur aus Wunsch, Anforderungen und Antworten.
import { surgeVolts } from './extras'
import { IO_IDS, IO_MAX, IO_NAMES, ioCount, STEPPERS } from './io'
import { ARM_WIDTH, MOTOR_PLAY, motorSize } from './frame'
import { availableControllers, controllerById, controllerShort, controllerSpec, isAvailable, MCU_NONE } from './controllers'
import type { Want } from './built'
import { BUCK_WARM, buckTemp, fpArea, planDesign, type DesignPlan } from './plan'
import { NOT_POSSIBLE, highVolt } from './division'
import { parseRequirements, applyAnswerEx, blockQuestion, climateProbe, coverage, controllerInText, checkRequirements, LIMITS, RELAY_STD_A, sharedLoadLimit, missingLabel, normalizeRequirements, openQuestions, cellsAtTerminal, vagueCells, withoutMissing, PLUG_ONLY, plugAsked, sensorWishes, type Extra, type Feature, type Question, type Requirements } from './requirements'
import { mixedLoads } from './relay'
import { escCount, motorsNamed } from './esc'
import { DRV8871 } from './modules'
import { SENSE_MAX_A } from './sense'
import { PIXEL_MA } from './modules'
import { laterPart } from './countOrder'
import { answerDoubt, applyCounts, doubts, overCap, planned, type Doubt } from './doubts'
import { settledBy } from './built'
import { ledsFor, pixelByVolts, plainStripAmps, stripIn, stripOuts } from './pixels'
import { saidIn } from './said'
import { unheard } from './unheard'

export type Prio = 1 | 2
export interface DesignQuestion extends Question {
  prio: Prio
  /** warum die Antwort zählt */
  why: string
  /** Vorschlag: eine der Antworten ('' = kein Vorschlag, das muss der Nutzer wissen) */
  suggest: string
  /** Folge je Antwort, in der Reihenfolge von options ('' = selbsterklärend) */
  effects: string[]
  /** auch bei „entscheide selbst" nicht still zu beantworten (gewünschter Controller, Netzspannung) */
  must?: boolean
}
/** Eine Antwort des Katalogs und was sie bewirkt */
interface Opt {
  text: string
  effect?: string
  /** Wirkung auf die Anforderungen */
  set?: (r: Requirements) => Requirements
  /** bleibt mit dieser Antwort nicht umgesetzt: was und – ohne Sackgasse – wie es von Hand geht */
  open?: string
  hand?: string
  /** Nachweis: Was die Antwort über die Anforderungen (set) hinaus auf der Platine verlangt – nach dem Bau an Bauteilen und Netzen geprüft (built.ts) */
  want?: Want[]
  /** verlangt nichts auf der Platine (Angabe, Gebrauch, Umgebung) */
  info?: true
  /** „fehlt im Baukasten"-Punkt, der mit dieser Antwort bewusst weggelassen wird (Stichwort) */
  drop?: string
}
interface Q {
  field: string; prio: Prio; question: string; why: string; options: Opt[]
  /** Nummer des Vorschlags, wenn nötig nach dem Wunsch; weggelassen = kein Vorschlag */
  suggest?: number | ((t: string) => number)
  /** „fehlt im Baukasten"-Punkt, den diese Frage selbst auflöst – dafür keine zweite Frage */
  solves?: string
  /** nur fragen, wenn der Wunsch es offenlässt */
  when?: (t: string, r: Requirements) => boolean
  /** Muster für freie Antworten, je Option */
  match?: (RegExp | null)[]
  must?: boolean
}
export type DeviceId = 'drohne' | 'akkusensor' | 'relais' | 'motor' | 'led' | 'audio' | 'anzeige' | 'bus' | 'netzteil' | 'rfid' | 'allgemein'
interface Device { id: DeviceId; title: string; re: RegExp; power?: Partial<Pick<DesignQuestion, 'question' | 'options' | 'suggest' | 'why'>>; questions: Q[] }

// ---------- kleine Helfer für die Wirkung ----------
const withF = (...f: Feature[]) => (r: Requirements): Requirements => ({ ...r, features: [...new Set([...r.features, ...f])] })
const withX = (...x: Extra[]) => (r: Requirements): Requirements => ({ ...r, extras: [...new Set([...(r.extras ?? []), ...x])] })
/** Fühler als Modul am I²C-Stecker statt auf der Platine */
const atPlug = (r: Requirements): Requirements => { const o = withF('i2c')(r); return { ...o, extras: o.extras?.filter(e => e !== 'env'), sensorPlug: true } }
/** Anschlüsse für fertige Regler statt eigener Motorstufen */
const withEsc = (r: Requirements): Requirements => ({ ...dropMissing(noMotor(r), 'Bürstenlose Motoren'), esc: r.esc ?? escCount(r.summary, r.counts.motor) })
/** Antwort auf die Frage nach dem größten Strom (Anlaufen, Blockieren) */
const peakAmps = (a: number) => (r: Requirements): Requirements => { const { motorRun: _r, ...o } = r; return { ...o, motorCurrent: a, motorPeak: a } }
const noMotor = (r: Requirements): Requirements => { const { motorCurrent: _c, motorVoltage: _v, motorRun: _r, motorPeak: _p, ...o } = r; return { ...o, features: r.features.filter(f => f !== 'motor'), counts: { ...r.counts, motor: 0 } } }
/** n Relais auf der Platine; ohne genannten Strom für amps gebaut. Andere Lasten daneben bleiben Lastausgänge */
const relays = (n: number, amps: number) => (r: Requirements): Requirements => mixedLoads(r.summary) ? loads(n, 0.2)(r) : ({ ...loads(n, 0.2)(r), loadCurrent: 0.2, relayAmps: r.relayAmps ?? ((r.loadCurrent ?? 0) > 0.2 ? r.loadCurrent : amps) })
const loads = (n: number, amps?: number) => (r: Requirements): Requirements => ({ ...r, features: [...new Set<Feature>([...r.features, 'load'])], counts: { ...r.counts, load: Math.max(n, r.counts.load) }, ...(amps !== undefined && r.loadCurrent === undefined ? { loadCurrent: amps } : {}), ...(r.switchSide === undefined ? { switchSide: 'low' as const } : {}) })
const de = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')

const HAND_HEADER = 'Mit schematic_apply eine Stiftleiste ("Connector_Generic:Conn_01x04") anlegen und freie Controllerpins darauf führen, dann place_parts und route_all.'
/** Mehr Lagen als der Entwurf plant: 6 gehen nachträglich, mehr kann BoardLab nicht */
const layersWay = (label: string): string | undefined => { const n = Number(/^(\d+) Lagen?/.exec(label)?.[1]); return !n || n === 2 || n === 4 ? undefined : n === 3 ? 'Mit 4 Lagen bauen; ungerade Lagenzahlen fertigt niemand günstig.' : n <= 6 ? `Mit ${n === 1 ? 2 : 4} Lagen bauen, danach set_layers mit count ${n === 1 ? 1 : 6}${n === 5 ? ' (ungerade Lagenzahlen fertigt niemand günstig)' : ''} und route_all.` : `${NOT_POSSIBLE}: höchstens 6 Lagen. Mit 6 Lagen bauen oder das Projekt in einem anderen Programm anlegen und BoardLab nur zum Ansehen und Prüfen nehmen.` }
const HAND_PART = 'Teil suchen (search_library), mit schematic_apply setzen und nach Datenblatt verdrahten, dann place_parts und route_all.'
const HAND_APP = 'im BoardLab-Fenster ergänzen'

// ---------- Katalog je Geräteart ----------
// Zahlen in den Folgen sind Richtwerte und als solche genannt; Grenzen der Bausteine kommen aus LIMITS.
export const DEVICES: Device[] = [
  {
    id: 'drohne', title: 'Drohne', re: /drohne|\bdrone|quad(?:ro)?copter|multicopter|flugsteuerung|flight[- ]?controller|\bfpv\b/,
    power: { question: 'Welcher Akku soll die Drohne versorgen?', options: ['Akku 1S LiPo (3,7 V)', 'Akku 2S LiPo (7,4 V)', 'Akku 3S LiPo (11,1 V)'], suggest: 'Akku 1S LiPo (3,7 V)', why: 'Zellenzahl und Motoren gehören zusammen; sie bestimmt Regler und Strom.' },
    questions: [
      {
        field: 'drohne.motor', prio: 1, solves: 'Bürstenlose Motoren', question: 'Welche Motoren soll die Drohne haben?', why: 'Der Motorstrom entscheidet über die ganze Leistungsstufe.', suggest: 0,
        match: [/klein|bis 1[,.]?5?\s*a|winzig/, /8520|720|coreless|mehr als|größer/, /bldc|brushless|bürstenlos|\besc\b/],
        when: (_t, r) => r.motorCurrent === undefined,
        options: [
          { text: `4 kleine Bürstenmotoren, höchstens ${de(LIMITS.brushedA)} A je Motor`, effect: 'Je Motor ein Schalter mit Freilaufdiode auf der Platine, hinter dem Verpolschutz; nur für leichte Zimmerdrohnen. Reicht der Schub? Datenblatt der Motoren prüfen.', set: r => ({ ...withF('motor')(r), counts: { ...r.counts, motor: 4 }, motorCurrent: LIMITS.brushedA, motorDrive: 'single' }) },
          { text: 'Größere Bürstenmotoren (z. B. Baugröße 8520)', effect: `Brauchen im Anlauf mehr als ${de(LIMITS.brushedA)} A (Richtwert 2–3 A): je Motor ein größerer MOSFET mit Freilaufdiode – diese Stufe entsteht von Hand. Für den Blockierstrom gibt es nur Händlerangaben, und Verpolschutz und Sicherung des Akkus reichen auf der Platine für rund 2 A je Motor. Der Rahmen mit Haltern für diese Motoren entsteht trotzdem.`, set: noMotor, open: 'Motorstufe für 4 größere Bürstenmotoren', hand: 'place_block "lowside" viermal (N-MOSFET mit Freilaufdiode, bis 3 A), Steuersignale mit schematic_apply an PWM-fähige Controllerpins, Versorgung direkt vom Akku mit eigener Sicherung; Anlaufstrom vorher am Motor messen.' },
          { text: 'Bürstenlose Motoren mit fertigen Reglern (ESC)', effect: 'Je Regler ein Stecker mit Signal und Masse auf der Platine; die ESC hängen direkt am Akku, dessen Strom nicht über die Platine läuft.', set: withEsc }
        ]
      },
      {
        field: 'drohne.rahmen', prio: 1, question: 'Wird die Platine selbst der Rahmen oder kommt sie in einen vorhandenen?', why: 'Umriss, Löcher und Lage der Motoranschlüsse hängen daran.', suggest: 0,
        match: [/selbst|platine (?:ist|soll|als|wird)|eigener|(?:der|als) rahmen (?:sein|dienen)/, /25[,.]?5/, /30[,.]?5/], when: (t, r) => !r.esc && !(r.board.w && r.board.h) && !/rahmen|frame/.test(t),
        options: [
          { text: 'Platine ist der Rahmen, etwa 90 × 90 mm', effect: 'Mittelteil mit vier Armen, die Motoren stecken in Haltern an den Enden.', set: r => ({ ...r, board: { ...r.board, w: 90, h: 90, holes: { n: 0, d: 'M3' }, frame: { motor: motorSize(r.summary) ?? 7, ...(motorSize(r.summary) ? {} : { guessed: true }) } } }) },
          { text: 'Vorhandener Rahmen, Lochbild 25,5 × 25,5 mm', effect: 'Platine höchstens etwa 34 × 34 mm – eng für ein Funkmodul.', set: r => ({ ...r, board: { ...r.board, w: 34, h: 34, holes: { n: 4, d: 'M3', pitch: 25.5 } } }) },
          { text: 'Vorhandener Rahmen, Lochbild 30,5 × 30,5 mm', effect: 'Platine höchstens etwa 38 × 38 mm.', set: r => ({ ...r, board: { ...r.board, w: 38, h: 38, holes: { n: 4, d: 'M3', pitch: 30.5 } } }) }
        ]
      },
      { field: 'esc.bec', prio: 2, question: 'Woher bekommt die Platine ihren Strom, und was ist mit den 5 V an den ESC-Steckern?', why: 'Viele Regler geben am mittleren Pin 5 V aus (BEC). Mehrere davon dürfen nie verbunden sein.', suggest: 0, match: [/eigen|klemme|akku|nicht|offen/, /\bbec\b|\besc 1\b/], when: (_t, r) => !!r.esc, options: [{ text: 'eigene Versorgung der Platine, 5 V der ESC nicht verbunden', effect: 'mittlerer Pin offen', set: r => { const { escBec: _b, ...o } = r; return o } }, { text: 'BEC von ESC 1 (5 V) versorgt die Platine', effect: 'keine Versorgungsklemme; nur für Regler mit BEC, mindestens 1 A (Richtwert)', set: r => ({ ...r, escBec: true, power: { source: 'dc', vMin: 4.5, vMax: 5.5 } }) }] },
      { field: 'esc.rahmen', prio: 1, question: 'Wie wird die Steuerplatine befestigt?', why: 'Mit fertigen Reglern sitzt die Platine auf einem gekauften Rahmen; das Lochbild gibt ihre Größe vor.', suggest: 0, match: [/frei|egal|4 löcher/, /30[,.]?5/, /25[,.]?5/, /selbst|platine (?:ist|soll|als|wird)/], when: (_t, r) => !!r.esc && !(r.board.w && r.board.h), options: [{ text: 'freie Größe, 4 Löcher M3 in den Ecken', set: r => ({ ...r, board: { ...r.board, holes: r.board.holes?.pitch ? r.board.holes : { n: 4, d: 'M3' } } }) }, { text: 'Lochbild 30,5 × 30,5 mm', effect: 'Platine höchstens etwa 38 × 38 mm – eng für ein Funkmodul.', set: r => ({ ...r, board: { ...r.board, w: 38, h: 38, holes: { n: 4, d: 'M3', pitch: 30.5 } } }) }, { text: 'Lochbild 25,5 × 25,5 mm', effect: 'Platine höchstens etwa 34 × 34 mm – sehr eng für ein Funkmodul.', set: r => ({ ...r, board: { ...r.board, w: 34, h: 34, holes: { n: 4, d: 'M3', pitch: 25.5 } } }) }, { text: 'Die Platine soll selbst der Rahmen sein', open: 'Rahmen mit Armen für bürstenlose Motoren', hand: `${NOT_POSSIBLE}: Den Rahmen mit Armen baut BoardLab nur für kleine Bürstenmotoren mit Schaltern auf der Platine. Für bürstenlose Motoren einen gekauften Rahmen nehmen.` }] },
      { field: 'drohne.imu', prio: 2, question: 'Woher kommt die Lageregelung?', why: 'Ohne Lagesensor (Beschleunigung und Drehrate) fliegt sie nicht stabil.', suggest: 0, options: [{ text: 'Lagesensor direkt auf der Platine (LSM6DS3TR-C)', effect: 'sechs Achsen am I²C-Bus; mit I²C ist die Regelrate auf etwa 1 kHz begrenzt (Richtwert)', set: withX('imu') }, { text: 'Lagesensor als Modul am I²C-Stecker', effect: 'Modul fest und möglichst in der Mitte befestigen', set: withF('i2c') }] },
      { field: 'drohne.funk', prio: 2, question: 'Womit wird gesteuert?', why: 'Reichweite und Anschluss.', suggest: 0, options: [{ text: 'Handy über WLAN', effect: 'kurze Reichweite, kein weiteres Teil', set: withF('wifi') }, { text: 'Fernsteuerung mit Empfänger', open: 'Anschluss für den RC-Empfänger', hand: HAND_HEADER }] },
      { field: 'drohne.akkustand', prio: 2, question: 'Akkuspannung messen?', why: 'Damit sie rechtzeitig landet und der Akku nicht tiefentladen wird.', suggest: 0, options: [{ text: 'Ja, Akkuspannung messen', set: withX('vsense') }, { text: 'Nein, Akkustand nicht messen', info: true, effect: 'kein Schutz vor Tiefentladung' }] }
    ]
  },
  {
    id: 'rfid', title: 'RFID-/NFC-Leser', re: /\brfid\b|\bnfc\b|\brc522\b|\bpn532\b|transponder|zutritt/,
    questions: [
      { field: 'rfid.aktion', prio: 1, question: 'Was soll passieren, wenn eine Karte erkannt wird?', why: 'Davon hängt ab, welcher Ausgang auf die Platine kommt – und was bei Stromausfall geschieht.', suggest: 0, match: [/öffner|tür|schalt|ausgang/, /nur|melden|wlan|app/], when: (_t, r) => !r.features.includes('load'), options: [{ text: 'Türöffner oder Relais schalten (1 Ausgang, bis 1 A)', effect: 'Ein Lastausgang; ohne Strom bleibt die Tür zu – einen mechanischen Zugang behalten.', set: loads(1, 1) }, { text: 'Nur melden (WLAN)', set: withF('wifi') }] },
      { field: 'rfid.belegung', prio: 1, question: 'Welche Stiftfolge hat das RC522-Modul? Sie steht als Aufdruck neben den Stiften.', why: 'Es sind zwei Reihenfolgen im Umlauf. Gesteckt oder 1:1 verkabelt läuft das Modul nur mit der richtigen.', suggest: t => /joy-?\s?it/.test(t) ? 1 : 0, match: [/^(?!.*irq,\s*nss).*(?:sda|blau|verbreitet|üblich|irq,\s*gnd)/, /joy|irq,\s*nss/], when: (_t, r) => !!r.extras?.includes('rfid'), options: [{ text: 'SDA, SCK, MOSI, MISO, IRQ, GND, RST, 3,3 V (die verbreiteten blauen Module)', set: ({ rfidPins: _, ...r }) => r }, { text: 'IRQ, NSS, SCK, MOSI, MISO, GND, RST, VCC (Joy-IT SBC-RFID-RC522)', set: r => ({ ...r, rfidPins: 'irq1' }) }] },
      { field: 'rfid.lage', prio: 2, question: 'Wo sitzt das Lesemodul?', why: 'Metall und Masseflächen direkt an der Antenne kosten Reichweite.', suggest: 0, options: [{ text: 'abgesetzt am Kabel, nicht über der Platine', info: true }, { text: 'direkt über der Platine', open: 'Kupferfreie Zone unter der Leseantenne', hand: `Sperrfläche ${HAND_APP}.` }] }
    ]
  },
  {
    id: 'audio', title: 'Audiogerät', re: /lautsprecher|\bspeaker|\baudio|verstärker\b.*(?:w\b|watt|musik|box)|musikbox|\bboxen?\b(?!\s*gehäuse)|kopfhörer|radio\b/,
    questions: [
      { field: 'audio.quelle', prio: 1, question: 'Woher kommt der Ton?', why: 'Bluetooth-Musik vom Handy (A2DP) braucht Bluetooth Classic – das hat im Baukasten nur der ESP32 (WROOM-32), nicht S3 oder C3.', suggest: 0, match: [/bluetooth/, /wlan|netz|stream/, /klinke|aux|analog/], when: (_t, r) => r.mcu !== 'esp32wroom32', options: [{ text: 'Bluetooth vom Handy (ESP32 WROOM-32)', set: r => ({ ...withF('wifi')(r), mcu: 'esp32wroom32' }) }, { text: 'WLAN-Stream', set: withF('wifi') }, { text: 'Klinke oder Kabel', open: 'Analoger Audioeingang', hand: HAND_PART }] },
      { field: 'audio.leistung', prio: 1, solves: 'Audio', question: 'Welche Leistung je Kanal an welchem Lautsprecher (Ohm)?', why: 'Leistung und Impedanz bestimmen Verstärker, Versorgungsspannung und Akku.', suggest: t => /(?<![\d.,])[1-9]\d+\s*w/.test(t) ? 1 : 0, match: [/3\s*w|klein|mono/, /10|20|30|50|stereo|2\s*x/], options: [{ text: '3 W mono an 4 Ω', effect: 'läuft aus 5 V', set: r => dropMissing(r, 'Audio'), open: 'Verstärker 3 W (I²S)', hand: `Fertiges I²S-Verstärkermodul an eine Stiftleiste (5 V, GND und drei Signale) oder das IC setzen. ${HAND_PART}` }, { text: 'mehr als 10 W je Kanal', effect: 'braucht 12–24 V; ein einzelner Li-Ion-Akku reicht dafür nicht', set: r => dropMissing(r, 'Audio'), open: 'Verstärker über 10 W je Kanal', hand: 'Fertiges Class-D-Modul mit eigener Versorgung verwenden; die Platine liefert Ton (I²S) und Steuerung über eine Stiftleiste.' }] },
      { field: 'audio.laufzeit', prio: 2, question: 'Wie lange soll es mit einer Ladung spielen?', why: 'Bestimmt Akku und Ladezeit.', suggest: 0, when: t => /akku|batter|mobil/.test(t), options: [{ text: 'etwa 4 Stunden bei Zimmerlautstärke', open: 'Spielzeit (nicht nachgerechnet)', hand: 'Strom des Verstärkers bei der gewünschten Lautstärke messen und mit der Akkukapazität rechnen.', effect: 'Richtwert – mit dem echten Strom nachrechnen' }, { text: 'länger als 8 Stunden', open: 'Spielzeit (nicht nachgerechnet)', hand: 'Strom des Verstärkers bei der gewünschten Lautstärke messen und mit der Akkukapazität rechnen.', effect: 'größerer Akku' }] }
    ]
  },
  {
    id: 'relais', title: 'Schalt- und Haustechnik', re: /relais|relay|garage|(?<!mo|ni)tor(?:antrieb|steuerung|öffner)\b|roll?l?[aä]d|jalousie|markise|türöffner|haustechnik|hausautomat|schaltschrank|hutschiene|bewässer|ventil|pumpe|heizung|thermostat|steckdose|klingel|smart[- ]?home/,
    power: { suggest: 'Netzteil 24 V', why: 'Die Spannung liegt auch an den Lastklemmen; ein fertiges Netzteil hält 230 V von der Platine fern.' },
    questions: [
      {
        field: 'relais.aufgabe', prio: 1, question: 'Wie wird der Torantrieb angesteuert?', why: 'Ohne Ausgang tut die Platine nichts. Die meisten Antriebe haben einen Tastereingang, der potentialfrei überbrückt wird.', suggest: 0, match: [/impuls|taster|potential/, /motor|direkt/], when: (t, r) => /garage|\btor\b|toröffner|torantrieb/.test(t) && !r.features.includes('load'),
        options: [
          { text: 'Tastereingang des Antriebs: 1 Relais, potentialfreier Kontakt', want: [{ key: 'relay', n: 1 }], effect: 'Kleinrelais auf der Platine (Kontakt bis 1 A und 30 V) an einer Klemme; die Sicherheitstechnik des Antriebs bleibt in Kraft.', set: relays(1, 1) },
          { text: 'Motor direkt (2 Relais: auf und zu)', want: [{ key: 'relay', n: 2 }], effect: `Zwei Relais auf der Platine, je ein Wechsler bis ${RELAY_STD_A} A Motorstrom und 30 V Gleichspannung. Endschalter, Einklemmschutz und Verriegelung müssten außerhalb sicher gelöst sein – das leistet diese Platine nicht.`, set: relays(2, RELAY_STD_A), open: 'Sicherheitsfunktionen des Tors (Einklemmschutz, Not-Halt, Verriegelung)', hand: 'Geprüften Torantrieb verwenden und nur dessen Tastereingang ansteuern.' }
        ]
      },
      { field: 'relais.last', prio: 1, question: 'Was soll die Platine schalten?', why: 'Ohne Ausgang kann sie nichts steuern.', suggest: 0, match: [/^1|ein(?:en|e|s)?\b(?! nichts)/, /mehrere|4|vier/, /nichts|messen|melden/], when: (t, r) => !/garage|\btor\b|toröffner|torantrieb/.test(t) && DEVICES.find(d => d.id === 'relais')!.re.test(t.replace(/(?:schaltschr[aä]nk|hutschiene)\w*/g, '')) && !r.features.includes('load') && !r.features.includes('motor') && !/motor/.test(wanted(t)), options: [{ text: '1 externes Relais oder Schütz (Spule bis 0,2 A)', effect: 'geprüftes Schaltgerät im Gehäuse, die Platine führt nur Kleinspannung', set: loads(1, 0.2) }, { text: '4 externe Relais oder Schütze', set: loads(4, 0.2) }, { text: 'nichts, nur messen und melden', info: true }] },
      { field: 'relais.endlage', prio: 2, question: 'Soll die Platine wissen, ob das Tor offen oder zu ist?', why: 'Sonst weiß die App nie den Zustand.', suggest: 0, when: (t, r) => /garage|\btor\b/.test(t) && !r.extras?.includes('inputs'), options: [{ text: 'Ja, 2 Eingänge für Endlagen (auf, zu)', effect: 'für trockene Kontakte, aus der Platine gespeist', set: r => ({ ...withX('inputs')(r), inputKind: r.inputKind ?? 'dry', counts: { ...r.counts, input: 2 } }) }, { text: 'Nein, ohne Rückmeldung', info: true }] },
      { field: 'relais.bedienung', prio: 2, question: 'Womit wird bedient?', why: 'Bestimmt Funk und Taster.', suggest: 0, when: (t, r) => /garage|\btor\b|rolll?ad|jalousie/.test(t) && !r.features.includes('wifi'), options: [{ text: 'Handy über WLAN und 1 Taster auf der Platine', set: r => ({ ...withF('wifi')(withX('button')(r)), counts: { ...r.counts, button: r.counts.button ?? 1 } }) }, { text: 'Nur Taster', set: withX('button') }] },
      { field: 'relais.ort', prio: 1, question: 'Sollen die Relais auf der Platine sitzen oder extern an Klemmen?', why: 'Auf der Platine liegt sonst die Spannung der Last, mit allen Abständen dafür.', suggest: t => /ausg[aä]ng[^.;,]{0,40}(?:für|fuer|for)\s+[^.;,]{0,20}relais|ansteuer|extern|spule|schütz|klemme|230|netz/.test(t) || mixedLoads(t) ? 0 : 1, match: [/extern|klemme|sockel|außen/, /auf (?:der|die) platine|\bdrauf\b|onboard|bestück/], when: (t, r) => /relais|relay/.test(t) && r.features.includes('load') && r.relayAmps === undefined, options: [{ text: 'extern an Klemmen (Platine schaltet nur die Spulen)', info: true, effect: 'keine Netzspannung auf der Platine, Relais tauschbar' }, { text: 'auf der Platine', effect: 'je Relais eine Klemme NO/COM/NC, Kontakte nur für Kleinspannung bis 30 V', set: relays(1, RELAY_STD_A) }] },
      { field: 'relais.kontakt', prio: 1, question: 'Was schalten die Relaiskontakte: welche Spannung und welcher Strom?', why: 'Bei 230 V geht es um Berührungsschutz und Abstände, nicht nur um Strom.', suggest: 0, match: [/klein|bis 30|24|12/, /230|netz/], when: (t, r) => /relais|relay/.test(t) && r.features.includes('load') && !r.missing?.some(m => m.startsWith('Netzspannung')), options: [{ text: 'nur Kleinspannung bis 30 V', info: true }, { text: '230 V über externe, geprüfte Relais', effect: 'Die 230 V bleiben ganz außerhalb der Platine; Anschluss durch eine Elektrofachkraft.', set: r => ({ ...r, relayAmps: undefined }) }] },
      { field: 'relais.ausfall', prio: 2, question: 'Was soll bei Stromausfall oder Neustart gelten?', why: 'Ventil, Heizung oder Tor dürfen nicht unbemerkt anbleiben.', suggest: 0, options: [{ text: 'alle Ausgänge aus', want: [{ key: 'safeoff' }] }, { text: 'letzter Zustand bleibt', open: 'Zustand über Stromausfall halten', hand: 'Bistabile Relais außen verwenden oder den Zustand in der Firmware speichern.' }] },
      { field: 'relais.fuehler', prio: 1, question: 'Welche Bodenfeuchtefühler und wie viele?', why: 'Ohne Anschluss für die Fühler wässert die Platine blind.', suggest: 0, match: [/i2c|i²c/, /analog|kapazitiv/], when: (t, r) => /bodenfeucht|feuchte/.test(t) && /bewässer|ventil|garten|pflanz/.test(t) && !r.extras?.includes('ana_in'), options: [{ text: 'Fühler mit I²C an einem gemeinsamen Stecker', effect: 'kurze Leitungen (Richtwert unter 1 m), je Fühler eine eigene Adresse', set: withF('i2c') }, { text: 'Analoge Fühler (0–3 V)', effect: 'je Fühler ein Eingang mit Schutz und Filter, 3,3 V an der Klemme', set: r => ({ ...r, extras: [...new Set<Extra>([...(r.extras ?? []), 'ana_in'])], counts: { ...r.counts, ana_in: r.counts.ana_in ?? Math.min(IO_MAX.ana_in, Math.max(1, r.counts.load)) } }) }] }
    ]
  },
  {
    id: 'motor', title: 'Motorsteuerung', re: /motor|servo|antrieb|h-?brücke|roboter/,
    questions: [
      { field: 'motorCurrent', prio: 1, question: 'Wie viel Strom zieht ein Motor höchstens (beim Anlaufen oder Blockieren)?', why: 'Der Treiber muss den Blockierstrom aushalten, nicht nur den Leerlauf.', suggest: 0, when: (_t, r) => r.features.includes('motor') && r.motorCurrent === undefined, options: [{ text: `bis ${de(LIMITS.drv8833A)} A`, set: peakAmps(LIMITS.drv8833A) }, { text: 'bis 3 A', set: peakAmps(3) }, { text: 'mehr als 3 A', set: peakAmps(5) }] },
      { field: 'motor.strom', prio: 1, question: 'Fließt der genannte Motorstrom dauernd oder nur beim Anlaufen?', why: 'Dauernd heizt er den Treiber auf, beim Anlaufen nur für Sekundenbruchteile. Davon hängt der Baustein ab.', suggest: 0, match: [/dauer|nenn|laufend|betrieb/, /anl[aä]uf|blockier|spitze|kurz/], when: (_t, r) => r.features.includes('motor') && r.motorDrive !== 'single' && (r.motorCurrent ?? 0) > LIMITS.drv8833A && (r.motorCurrent ?? 0) <= DRV8871.peak && r.motorRun === undefined && r.motorPeak === undefined, options: [{ text: 'dauernd (Nennstrom)', effect: `über ${de(DRV8871.amps)} A kräftiger Treiber VNH5019A, nur für 12-V-Motoren`, set: r => ({ ...r, motorRun: r.motorCurrent }) }, { text: 'nur beim Anlaufen oder Blockieren', effect: `kleiner Treiber; dauernd dann höchstens ${de(DRV8871.amps)} A`, set: r => ({ ...r, motorPeak: r.motorCurrent }) }] },
      { field: 'motor.servo', prio: 1, question: 'Wie werden die Servos versorgt?', why: 'Mehrere Servos ziehen beim Anlaufen zusammen einige Ampere (Richtwert 0,5–1 A je kleinem Servo); das trägt weder USB noch der Controller.', suggest: 0, match: [/extern|eigen|netzteil/, /platine|regler/], when: t => /servo/.test(t), options: [{ text: 'eigenes 5-V-Netzteil an einer Klemme', effect: 'Masse gemeinsam mit der Platine', open: 'Servo-Anschlüsse (Signal, 5 V, GND)', hand: `Je Servo eine 3-polige Stiftleiste. ${HAND_HEADER}` }, { text: 'aus der Platine', effect: `Regler im Baukasten: höchstens ${de(LIMITS.railA)} A für alle zusammen`, set: r => ({ ...r, rails: [...new Set([...r.rails, 5])] }), open: 'Servo-Anschlüsse (Signal, 5 V, GND)', hand: `Je Servo eine 3-polige Stiftleiste. ${HAND_HEADER}` }] },
      { field: 'motor.richtung', prio: 2, question: 'Dreht der Motor in eine oder beide Richtungen?', why: 'Beide Richtungen brauchen eine H-Brücke.', suggest: 0, when: (_t, r) => r.features.includes('motor'), options: [{ text: 'beide Richtungen, mit Bremsen', want: [{ key: 'hbridge' }] }, { text: 'nur eine Richtung', info: true }] },
      { field: 'motor.endschalter', prio: 2, question: 'Endschalter oder Drehgeber?', why: 'Ohne Rückmeldung läuft der Motor gegen den Anschlag.', suggest: 0, when: (t, r) => r.features.includes('motor') && !r.extras?.includes('inputs') && !/drohne|drone|copter/.test(t), options: [{ text: 'keine', info: true }, { text: '2 Endschalter', set: r => ({ ...withX('inputs')(r), inputKind: r.inputKind ?? 'dry', counts: { ...r.counts, input: 2 } }) }, { text: 'Drehgeber', set: withX('signal') }] }
    ]
  },
  {
    id: 'led', title: 'Lichtsteuerung', re: /led[- ]?(?:streifen|strip|band|bänder|leiste|dimmer|strang|stränge)|dimm|\brgbw?\b|ws28|neopixel|lichtsteuer|beleuchtung|lampe/,
    power: { question: 'Welche Spannung hat der LED-Streifen – und damit das Netzteil?', options: ['Netzteil 24 V', 'Netzteil 12 V', 'Netzteil 5 V'], suggest: 'Netzteil 24 V', why: 'Der Streifen hängt direkt an der Eingangsspannung; bei 24 V fließt nur der halbe Strom von 12 V.' },
    questions: [
      { field: 'led.art', prio: 1, question: 'Was für LEDs sind es?', why: 'Einfache Streifen werden über den Strom geschaltet, adressierbare brauchen eine Datenleitung.', suggest: 0, match: [/einfarb|weiß|normal|einfach/, /rgb(?!.*digital)|bunt.*(?:4|vier)|(?:4|vier)\s*(?:kabel|dräht|adern|pol)/, /adress|digital|ws28|neopixel/], when: (t, r) => /streifen|strip|band|bänder|leiste/.test(t) && !r.extras?.includes('pixel') && !/ws28|sk68|neopixel|adressier|digital|einfarbig|\brgb/.test(t) && !r.missing?.some(m => m.startsWith('Adressierbare')), options: [{ text: 'einfarbig (2 Drähte)', info: true }, { text: 'RGB mit 4 Drähten (3 Kanäle)', set: loads(3) }, { text: 'adressierbar (z. B. WS2812), 5 V', effect: 'Datenausgang mit Pegelwandler, bis 2 A für die LEDs', set: r => { const o = withX('pixel')(r), { loadCurrent: _c, ...q } = o; return { ...q, features: o.features.filter(f => f !== 'load'), counts: { ...o.counts, load: 0 } } } }] },
      { field: 'led.summe', prio: 2, question: 'Laufen alle Kanäle gleichzeitig voll?', why: 'Die Summe bestimmt Netzteil, Klemme und Kupfer.', suggest: 0, when: (_t, r) => r.counts.load > 1, options: [{ text: 'ja, alle gleichzeitig', info: true }, { text: 'nein, höchstens die Hälfte', info: true, effect: 'gerechnet wird trotzdem mit allen' }] },
      { field: 'led.sicherung', prio: 2, question: 'Sicherung je Kanal?', why: 'Ein Kurzschluss im Streifen soll nicht die Platine treffen.', suggest: 0, options: [{ text: 'eine Sicherung in der Zuleitung (außen)', info: true }, { text: 'je Kanal eine Sicherung', open: 'Sicherung je Kanal', hand: HAND_PART }] }
    ]
  },
  {
    id: 'anzeige', title: 'Anzeige oder Wetterstation', re: /display|\boled\b|\blcd\b|\btft\b|e-?paper|e-?ink|(?:digital|ziffern|zahlen|temperatur)anzeige|wetterstation|\buhr\b|wecker/,
    questions: [
      { field: 'anzeige.typ', prio: 1, solves: 'Display', question: 'Welche Anzeige soll es sein?', why: 'Der Displaytyp bestimmt Stecker und Pins.', suggest: 0, match: [/oled|i2c|i²c/, /tft|spi|lcd|bunt|farb/, /ohne|kein|app|brauch.*nicht/], when: t => /display|anzeige|\buhr\b|wecker/.test(t) && !/\boled\b|\btft\b|\blcd\b|e-?paper|e-?ink|7-?segment|ohne display/.test(t), options: [{ text: 'kleines OLED mit I²C (z. B. 0,96 Zoll, 4 Pins)', effect: 'Buchsenleiste für das Modul kommt auf die Platine', set: r => dropMissing(withX('oled')(r), 'Display') }, { text: 'Farbdisplay mit SPI', open: 'Stecker für das SPI-Display', hand: HAND_HEADER, set: r => dropMissing(r, 'Display'), drop: 'Display' }, { text: 'keine Anzeige, nur Handy oder Browser', set: r => dropMissing(withF('wifi')(r), 'Display') }] },
      { field: 'anzeige.fuehler', prio: 2, question: 'Sitzt der Fühler auf der Platine oder abgesetzt?', why: 'Regler und Funkmodul erwärmen die Platine und verfälschen Temperatur und Feuchte.', suggest: 0, when: (t, r) => /wetter|temperatur|feucht|bm[ep]\d|sht|sensor/.test(t) && !/\bntc|thermistor|heißleiter|\bds18|\bpt-?1000?\b|bodenfeucht/.test(t) && !r.sensorPlug && !(['ntc_in', 'ana_in'] as Extra[]).some(x => r.extras?.includes(x)), options: [{ text: 'auf der Platine (BME280: Temperatur, Feuchte, Luftdruck)', effect: 'misst durch die Eigenerwärmung etwas zu warm', set: withX('env') }, { text: 'abgesetzt am I²C-Stecker', effect: 'genauer für die Raumluft', set: atPlug }] },
      { field: 'anzeige.uhrzeit', prio: 1, question: 'Woher kommt die Uhrzeit?', why: 'Ohne Quelle geht die Uhr nach jedem Stromausfall falsch.', suggest: 0, match: [/^(?!.*ohne).*(?:wlan|internet|ntp)/, /uhrenmodul|rtc|ds3231|ohne (?:wlan|internet|netz)|offline/], when: t => /\buhr\b|wecker/.test(t), options: [{ text: 'über WLAN aus dem Netz', set: withF('wifi') }, { text: 'Uhrenmodul mit Pufferbatterie am I²C-Stecker', set: withF('i2c') }] },
      { field: 'anzeige.weckton', prio: 2, question: 'Wie weckt der Wecker?', why: 'Ein Summer braucht einen Ausgang.', suggest: 0, when: (t, r) => /wecker/.test(t) && !r.features.includes('load'), options: [{ text: 'Summer an einem Lastausgang, dazu 2 Taster', set: r => { const o = loads(1, 0.1)(withX('button')(r)); return { ...o, counts: { ...o.counts, button: 2 } } } }, { text: 'nur Licht (LED)', set: withF('led') }] }
    ]
  },
  {
    id: 'akkusensor', title: 'Sensor oder Logger', re: /sensor(?!versorg)|fühler|logger|messgerät|thermometer|messen|überwach|melder|\bbm[ep]\d{3}|\bsht\d\d|\bds18b20|\bdht\d\d/,
    power: { suggest: 'Akku (Li-Ion)', why: 'Kabel oder Akku entscheidet über Regler, Funk und Laufzeit.' },
    questions: [
      { field: 'sensor.fuehler', prio: 1, question: 'Was wird gemessen und mit welchem Fühler?', why: 'Der Fühler bestimmt Anschluss und Genauigkeit.', suggest: 0, match: [/bme|auf der platine|^(?!.*(?:kabel|ds18|i2c|sht|wasser|außen)).*(?:feucht|temperatur)/, /ds18|kabel|1-?wire/, /i2c|i²c|sht/], when: (t, r) => !/\bntc\b|thermistor|\bbm[ep]\d{3}|\bsht\d\d|\bds18|\bdht|mpu-?\d|\bina\d|optokoppler|näherung|endschalter|bewegung|reed/.test(t) && !r.extras?.includes('inputs') && !r.features.includes('i2c') && !/bodenfeucht/.test(t), options: [{ text: 'Temperatur, Feuchte und Luftdruck auf der Platine (BME280)', effect: 'dazu ein I²C-Stecker für weitere Fühler; misst durch die Eigenerwärmung etwas zu warm', set: withX('env') }, { text: 'Temperatur am langen Kabel (DS18B20)', set: r => ({ ...r, extras: r.extras?.filter(e => e !== 'env') }), open: 'Eingang für DS18B20 (Datenleitung mit 4,7 kΩ Pull-up)', hand: `3-polige Klemme, 4,7 kΩ nach 3,3 V, Datenleitung an einen freien Pin. ${HAND_PART}` }, { text: 'Fühler mit I²C am Stecker (z. B. SHT31)', effect: 'wenige Zentimeter bis etwa 1 m Kabel (Richtwert)', set: atPlug }] },
      { field: 'sensor.intervall', prio: 1, question: 'Wie oft soll gemessen und gesendet werden?', why: 'Bei Akkubetrieb bestimmt das Senden die Laufzeit.', suggest: t => /jahr/.test(t) ? 2 : 1, match: [/minute(?!n)|minütlich|60\s*s|ständig|dauernd/, /\b(?:5|10|15|20|30)\b|zehn/, /stunde|stündlich/], when: (_t, r) => r.power.source === 'battery', options: [{ text: 'jede Minute', info: true, effect: 'kurze Laufzeit' }, { text: 'alle 10 Minuten', info: true, effect: 'Monate' }, { text: 'jede Stunde', info: true, effect: 'längste Laufzeit' }] },
      { field: 'sensor.zelle', prio: 1, question: 'Welcher Akku (Kapazität)?', why: 'Kapazität durch mittleren Strom ergibt die Laufzeit.', suggest: 0, match: [/18650|2[05]00|3000/, /1000|klein|flach/], when: (t, r) => r.power.source === 'battery' && !/\d\s*mah|\d\s*ah\b/.test(t), options: [{ text: '18650 mit etwa 2500 mAh', info: true }, { text: 'flacher LiPo mit etwa 1000 mAh', info: true }] },
      { field: 'sensor.laden', prio: 2, question: 'Akku im Gerät laden?', why: 'Der Laderegler ist im Baukasten.', suggest: 0, when: (_t, r) => r.power.source === 'battery', options: [{ text: 'ja, über USB-C', want: [{ key: 'charger' }] }, { text: 'nein, Akku wird getauscht', info: true, effect: 'der Laderegler wird trotzdem eingebaut' }] },
      { field: 'sensor.schutz', prio: 2, question: 'Hat die Zelle eine eigene Schutzschaltung?', why: 'Der Schutz auf der Platine (DW01A) trennt bei Tiefentladung und Kurzschluss, trägt aber nur rund 0,9 A.', suggest: 0, when: (t, r) => r.power.source === 'battery' && !/tiefentlad|schutzschalt|dw01/.test(t), options: [{ text: 'nein, der Schutz auf der Platine genügt', want: [{ key: 'cellguard' }] }, { text: 'ja, Zelle mit eingebautem Schutz verwenden', info: true }] }
    ]
  },
  {
    id: 'bus', title: 'Bus-Knoten', re: /\bcan\b(?=.*(?:bus|knoten|auto|kfz|fahrzeug|fd|mit|,|$))|can-?bus|rs-?485|modbus|busknoten|\bkfz\b|fahrzeug|(?<![\wäöüß-])auto\b|\bobd|\b[pl]kw\b|\btruck\b|wohnwagen|wohnmobil/,
    power: { suggest: 'Netzteil 12 V', why: 'Knoten werden meist aus der Busversorgung (12 oder 24 V) gespeist.' },
    questions: [
      { field: 'bus.fahrzeug', prio: 1, question: 'Kommt der Knoten in ein Fahrzeug?', why: 'Im Bordnetz treten beim Lastabwurf hohe Spannungsspitzen auf; dafür müssen Eingang und Regler ausgelegt sein.', suggest: t => /(?<![\wäöüß-])auto\b|\bkfz\b|fahrzeug|\bobd|\b[pl]kw\b|\btruck\b|wohnwagen|wohnmobil/.test(t) ? 1 : 0, match: [/^nein|industrie|haus|labor/, /^ja|fahrzeug|auto|kfz/], when: (t, r) => r.features.includes('can') && !/schaltschrank|hutschiene|industrie|haus/.test(t), options: [{ text: 'nein, Netzteil im Gebäude oder Labor', info: true }, { text: 'ja, am Bordnetz', effect: 'Überspannungsschutz kommt dazu; Lastabwurf ist damit nicht nachgewiesen.', set: withX('protect', 'busprotect'), open: 'Betrieb im Fahrzeug', hand: 'Eingang mit 40-V-festem Regler und stärkerer TVS (SMCJ) auslegen, Ruhestrom prüfen.' }] },
      { field: 'bus.abschluss', prio: 2, question: 'Sitzt der Knoten am Ende der Busleitung?', why: 'Genau die beiden Enden bekommen 120 Ω.', suggest: 0, when: (_t, r) => r.features.includes('can') || r.features.includes('rs485'), options: [{ text: 'unbekannt: Abschluss zuschaltbar, sofern der Baustein es vorsieht', want: [{ key: 'term' }] }, { text: 'ja, am Ende', open: 'Busabschluss einschalten', hand: 'Lötbrücke am 120-Ω-Widerstand (CAN_TERM oder RS485_TERM) nach dem Bestücken schließen.' }, { text: 'nein, in der Mitte', info: true, effect: 'Abschluss nicht bestücken' }] },
      { field: 'bus.trennung', prio: 2, question: 'Muss der Bus galvanisch getrennt sein?', why: 'Bei verschiedenen Netzteilen und langen Leitungen fließen sonst Ausgleichsströme.', suggest: 0, when: (_t, r) => r.features.includes('can') || r.features.includes('rs485'), options: [{ text: 'nein, gemeinsame Masse', info: true }, { text: 'ja, getrennt', open: 'Galvanische Trennung des Busses', hand: `Isolierten Transceiver mit eigenem Wandler setzen. ${HAND_PART}` }] }
    ]
  },
  {
    id: 'netzteil', title: 'Netzteil oder Lader', re: /ladegerät|\blader\b|laderegler|netzteil(?:platine|modul)|spannungsregler|step-?down|spannungswandler|\d\s*v(?:olt)?\s+(?:auf|zu|->|→)\s+\d|powerbank/,
    questions: [
      { field: 'railCurrent', prio: 1, question: 'Wie viel Strom muss der Ausgang dauerhaft liefern?', why: `Der Schaltregler im Baukasten schafft ${de(LIMITS.railA)} A.`, suggest: 1, when: (t, r) => r.railCurrent === undefined && r.mcu === MCU_NONE && !/ladegerät|\blader\b/.test(t) && r.rails.length > 0, options: [0.5, 1, LIMITS.railA].map(a => ({ text: `bis ${de(a)} A`, set: (r: Requirements) => ({ ...r, railCurrent: a }) })) },
      { field: 'lader.zellen', prio: 1, question: 'Was wird geladen?', why: 'Falsche Ladeschlussspannung ist bei Lithiumzellen brandgefährlich.', suggest: 0, must: true, match: [/^1|eine|parallel|4,2/, /mehrere|reihe|2s|3s/, /lifepo|3,6/], when: t => /ladegerät|\blader\b|laden\b|laderegler/.test(t) && !/\bbms\b/.test(t) && !/sensor|logger/.test(t), options: [{ text: 'eine Li-Ion-Zelle (3,7 V, Ladeschluss 4,2 V)', effect: 'Laderegler mit höchstens 0,5 A', set: r => ({ ...withF('lipo')(r) }) }, { text: 'mehrere Zellen einzeln oder in Reihe', effect: 'kein Laderegler auf der Platine', set: noLader, open: 'Lader für mehrere Zellen', hand: 'Je Zelle ein eigener Laderegler (place_block "lipo"); in Reihe nur mit Balancer – dafür ein fertiges, geprüftes Ladegerät nehmen.' }, { text: 'LiFePO4 (Ladeschluss 3,65 V)', effect: 'kein Laderegler auf der Platine', set: r => noLader(withoutMissing(r, m => missingLabel(m) === 'LiFePO4-Zelle')), open: 'Lader für LiFePO4', hand: 'Der Laderegler im Baukasten lädt bis 4,2 V und darf dafür nicht verwendet werden – ein IC mit 3,65 V setzen.' }] }
    ]
  }
]

/** Feste Quelle an der Klemme ohne Lader */
const dcOnly = (vMin: number, vMax: number) => (r: Requirements): Requirements => ({ ...r, features: r.features.filter(f => f !== 'lipo'), power: { source: 'dc', vMin, vMax } })
/** Eine Li-Ion-Zelle mit Laderegler auf der Platine */
function oneCell(r: Requirements): Requirements { return { ...withF('lipo')(r), power: { source: 'battery', vMin: LIMITS.cell[0], vMax: LIMITS.cell[1] } } }
/** Laderegler weglassen; eine einzelne Zelle als Quelle zöge ihn wieder nach sich, darum dann USB-C */
function noLader(r: Requirements): Requirements { return { ...r, features: r.features.filter(f => f !== 'lipo'), ...(r.power.source === 'battery' ? { power: { source: 'usb' as const, vMin: 4.5, vMax: 5.5 } } : {}) } }

const CAR = /(?<![a-zäöü])(?:auto|kfz|pkw|lkw)(?![a-zäöü])|bordnetz|fahrzeug|wohnmobil|camper|campingbus|motorrad|traktor|zündung/
const OUTSIDE = /garten|gewächshaus|wetterstation|teich|balkon|terrasse|hühnerstall|bienen|briefkasten|zisterne|hochbeet|rasen|weide|dachrinne|bewässer|carport|gartenhaus|boot(?![a-zäöü])|solar/
/** „Akku" oder „Batterie" ohne Art, Zellenzahl, Kapazität oder eigene Spannung */
const vagueBattery = (t: string): boolean => /akku|batterie|battery/.test(t) && !/li-?ion|li-?po|lipo|lifepo|18650|21700|blei|\bagm\b|\baaa?\b|mignon|knopfzell|zellen?\b|\d\s?s\b|\d\s*m?ah\b|bordnetz|(?:auto|starter)batterie|\d\s*-?\s*v(?:olt)?[\s-]{0,2}(?:akku|batterie)|(?:akku|batterie)\w*[\s,]{1,2}(?:mit\s+|von\s+)?\d+(?:[.,]\d+)?\s*-?\s*v/.test(t) && !cellsAtTerminal(t) && !/ohne\s+(?:akku|batterie)|kein\w*\s+(?:akku|batterie)/.test(t)
/** Strom (A), den die Platine an 5 V für einen Streifen durchreicht (plan.ts) */
const pixelCap = (r: Requirements): number => r.power.source === 'dc' ? r.power.vMax <= LIMITS.ldoDirectMax ? 10 : r.mcu.startsWith('pico') ? 2.5 : 3.5 : 2
/** Versorgt der kleine Schaltregler (bis 32 V beim Stoß, bis 2 A) die genannte Schiene und kommt dabei nah an seine Grenze? */
const hotRail = (r: Requirements): boolean => {
  const a = r.railCurrent, v = r.rails.includes(5) ? 5 : 3.3
  return !!a && a <= LIMITS.buckA && r.power.source === 'dc' && r.power.vMin >= LIMITS.buck5v[0] && surgeVolts(r.power.vMax) <= LIMITS.buck5v[1] && buckTemp(r.power.vMax, v, a, r.ambient) >= BUCK_WARM
}
/** Rahmenbedingungen, die jede Platine hat – als Vorschlag, den der Nutzer mit den Annahmen freigibt */
export const COMMON: Q[] = [
  // „mach mir was für meinen Garten": Ohne Aufgabe käme eine leere Controllerplatine heraus, die niemandem hilft
  { field: 'zweck', prio: 1, must: true, question: 'Was soll die Platine tun?', why: 'Im Wunsch steht keine Aufgabe, die BoardLab umsetzen kann. Eigene Worte sind am besten, zum Beispiel „zwei Pumpen mit 12 V nach Bodenfeuchte schalten".',
    when: (_t, r) => !r.features.some(f => f !== 'lipo') && !r.extras?.length && !r.missing?.length && !r.esc && !/\besp|pico|stm32|atmega|arduino|controller|\bmcu\b|rp2\d{3}/i.test(r.summary) && r.mcu !== MCU_NONE && r.acInput === undefined && r.loadVoltage === undefined && r.motorVoltage === undefined && devicesOf(r.summary)[0].id === 'allgemein',
    options: ['eine Pumpe, Lampe oder ein Ventil schalten', 'Temperatur und Feuchte messen, Werte per WLAN senden', 'einen LED-Streifen mit WS2812 steuern'].map(text => ({ text, set: (r: Requirements) => applyAnswerEx(r, 'zweck', text).req })) },
  // „Temperatursensor über I²C": Eine Stiftleiste allein misst nichts. Was gemeint ist, entscheidet der Nutzer, nicht die Abdeckung
  { field: 'sensor.platz', prio: 1, question: 'Soll der Sensor auf der Platine sitzen oder kommt er als Modul an einen Stecker?', why: 'Im Wunsch steht ein Sensor. Ein Stecker allein misst nichts, das Modul müsste extra gekauft werden.', suggest: 0, match: [/bme|auf der platine|^platine|bestückt|fest/, /modul|stecker|stift|kabel|abgesetzt|extern/],
    when: (t, r) => r.features.includes('i2c') && !r.sensorPlug && !(['env', 'imu', 'ntc_in', 'ana_in'] as Extra[]).some(x => r.extras?.includes(x)) && sensorWishes(t).bus && climateProbe(t) && !plugAsked(t) && !/\bds18|\bdht|1-?wire/.test(t),
    options: [{ text: 'auf der Platine (BME280: Temperatur, Feuchte, Luftdruck)', effect: 'misst durch die Eigenerwärmung etwas zu warm; der I²C-Stecker bleibt für weitere Module', set: withX('env') }, { text: 'nur der I²C-Stecker, Sensor als Modul anstecken', effect: 'der Sensor ist nicht auf der Platine und muss dazugekauft werden', set: atPlug }] },
  { field: 'batterie.art', prio: 1, question: 'Welche Batterien sollen es sein?', why: 'Der Wunsch nennt nur „Batterie". Davon hängen Spannung und Regler ab, und nicht aufladbare Zellen dürfen nie an einen Lader.', suggest: t => { const v = Math.max(0, ...[...t.matchAll(/(\d{1,2}(?:[.,]\d)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/g)].map(m => Number(m[1].replace(',', '.')))); return v >= 9 ? 1 : 0 }, match: [/6\s*(?:x|stück)?\s*aa\b|mignon|einweg|alkali/, /blei|auto|motorrad|12[\s-]*v/, /li-?ion|lipo|18650|aufladbar|akku/],
    when: t => vagueCells(t),
    options: [{ text: '6 AA-Batterien in Reihe (5,4–9,6 V)', effect: 'Halter an der Klemme, nicht aufladbar; kein Lader auf der Platine', set: dcOnly(5.4, 9.6) }, { text: '12-V-Bleiakku, zum Beispiel Autobatterie (10,5–14,7 V)', effect: 'an der Klemme, mit Sicherung an der Batterie; kein Lader auf der Platine', set: dcOnly(10.5, 14.7) }, { text: 'eine Li-Ion- oder LiPo-Zelle (3,0–4,2 V), geladen über USB-C', effect: 'aufladbar; nur eine Li-Ion- oder LiPo-Zelle anschließen, nie eine Einwegzelle', set: oneCell }] },
  { field: 'akku.art', prio: 1, question: 'Welcher Akku soll es sein?', why: 'Davon hängen Spannung an Motor und Lasten, Schutz und Laden ab. Der Wunsch nennt nur „Akku".', suggest: t => { const v = Math.max(0, ...[...t.matchAll(/(\d{1,2}(?:[.,]\d)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/g)].map(m => Number(m[1].replace(',', '.')))); return v >= 18 ? 3 : v >= 9 ? 2 : v >= 5.5 ? 1 : 0 }, match: [/zelle|18650|3,7|^1s|usb/, /2s|7,4|6 ?v/, /12|blei|3s|auto/, /24|6s/],
    when: (t, r) => vagueBattery(t) && !vagueCells(t) && (r.features.includes('motor') || r.features.includes('load') || /(?<![\d.,])(?:[6-9]|1\d|2\d)(?:[.,]\d)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/.test(t)),
    options: [{ text: 'eine Li-Ion- oder LiPo-Zelle (3,0–4,2 V), geladen über USB-C', effect: 'Motoren und Lasten bekommen nur 3,0–4,2 V', set: r => ({ ...withF('lipo')(r), power: { source: 'battery', vMin: LIMITS.cell[0], vMax: LIMITS.cell[1] } }) }, ...([['2S-Akku (6,0–8,4 V)', 6, 8.4], ['12-V-Akku, Blei oder 3S/4S Lithium (9,0–14,7 V)', 9, 14.7], ['24-V-Akku (18,0–29,4 V)', 18, 29.4]] as const).map(([text, vMin, vMax]): Opt => ({ text, effect: 'an der Klemme; kein Laderegler auf der Platine, Akku mit eigenem Schutz nehmen', set: r => ({ ...r, features: r.features.filter(f => f !== 'lipo'), power: { source: 'dc', vMin, vMax } }) }))] },
  { field: 'led.laenge', prio: 1, question: 'Wie lang ist der LED-Streifen insgesamt?', why: 'Der Wunsch nennt nur LEDs je Meter; erst mit der Länge stehen Zahl und Strom fest.', suggest: 2, match: [/\b1\b|ein/, /\b2\b|zwei/, /\b5\b|fünf|rolle/, /\b10\b|zehn/], when: (t, r) => !!r.extras?.includes('pixel') && !!stripIn(t) && !stripIn(t)!.total && !r.counts.pixel, options: [1, 2, 5, 10].map((m): Opt => ({ text: `${m} m${m === 5 ? ' (eine Rolle)' : ''}`, set: r => ({ ...r, counts: { ...r.counts, pixel: m * (stripIn(r.summary)?.per ?? 60) } }) })) },
  { field: 'led.einspeisung', prio: 1, question: 'Der LED-Streifen zieht mehr, als über die Platine fließen darf. Wie wird er versorgt?', why: 'Gerechnet mit 60 mA je LED bei vollem Weiß (Richtwert).', suggest: 0, match: [/netzteil|einspeis|mehrfach/, /helligkeit|begrenz|firmware/], when: (_t, r) => !!r.extras?.includes('pixel') && r.pixelCurrent === undefined && (r.counts.pixel ?? 0) * PIXEL_MA / 1000 > pixelCap(r), options: [{ text: 'Streifen selbst am 5-V-Netzteil einspeisen, alle paar Meter; über die Platine Daten und nur ein Teil des Stroms', effect: 'Netzteil nach dem vollen Strom wählen, je Einspeisung eine Sicherung; Masse von Netzteil und Platine verbinden', set: r => ({ ...r, pixelCurrent: pixelCap(r) }) }, { text: 'Helligkeit in der Firmware begrenzen, Streifen nur an der Platine', effect: 'bei voller Helligkeit löst sonst das Netzteil oder die Sicherung aus', set: r => ({ ...r, pixelCurrent: pixelCap(r) }) }] },
  { field: 'eingang.art', prio: 1, question: 'Was kommt an die Eingänge?', why: 'Ein trockener Kontakt braucht eine Speisung aus der Platine, ein fremdes 12-/24-V-Signal soll davon getrennt bleiben.', suggest: t => /\bsps\b|näherung|initiator|lichtschrank|optokoppler/.test(t) ? 1 : 0, match: [/trocken|schalter|reed|taster|kontakt/, /sps|fremd|signal|sensor|getrennt/], when: (_t, r) => !!r.extras?.includes('inputs') && !r.inputKind, options: [{ text: 'trockene Kontakte (Endschalter, Taster, Reed)', effect: 'Klemme mit Speisung: Der Kontakt liegt zwischen dem Plus-Pol der Klemme und seinem Eingang (nicht gegen Masse); keine galvanische Trennung', set: r => ({ ...r, inputKind: 'dry' }) }, { text: 'fremde 12-/24-V-Signale (SPS, Näherungsschalter mit eigener Versorgung)', effect: 'galvanisch getrennt, eigener Bezug COM', set: r => ({ ...r, inputKind: 'signal' }) }] },
  { field: 'senseCurrent', prio: 1, question: 'Welcher Strom fließt höchstens durch die Strommessung?', why: `Danach richten sich Klemmen, Verpolschutz und Kupfer; der Messwiderstand trägt dauerhaft ${SENSE_MAX_A} A.`, suggest: 1, when: (_t, r) => !!r.extras?.includes('isense') && r.power.source === 'dc' && r.senseCurrent === undefined && !r.features.includes('load') && !r.features.includes('motor'), options: [2, 5, SENSE_MAX_A].map(a => ({ text: `bis ${de(a)} A`, set: (r: Requirements) => ({ ...r, senseCurrent: a }) })) },
  // Der Regler liefert den Strom, wird dabei aber fast zu warm: Ob das reicht, hängt von Dauer und Umgebung ab
  { field: 'regler.waerme', prio: 1, question: 'Der Schaltregler wird bei diesem Dauerstrom sehr warm. Fließt der Strom dauernd, und wo?', why: 'Gerechnet bleiben bei 40 °C Umgebung (im Schaltschrank 55, im Fahrzeug 70 °C) weniger als 20 K bis zur Grenze 125 °C; die Rechnung streut um etwa 30 K.', suggest: t => CAR.test(t) || /schaltschrank/.test(t) ? 2 : 0, match: [/^(?!.*(?:gehäuse|warm|kurz)).*(?:raum|frei|offen|luft|dauer)/, /kurz|spitze|mittel|1,5/, /gehäuse|warm|schaltschrank/],
    when: (_t, r) => hotRail(r),
    options: [{ text: 'dauernd, frei an der Luft bei Raumtemperatur', info: true, effect: 'rund 15 K kühler als bei 40 °C; am Muster messen' }, { text: 'nur kurz, im Mittel höchstens 1,5 A', info: true, effect: 'dann bleibt der Regler unter etwa 100 °C' },
      { text: 'dauernd im Gehäuse oder in warmer Umgebung', open: 'Kühlung des Schaltreglers', hand: 'Platine größer (set_outline) und 4 Lagen (set_layers) mit durchgehender Massefläche unter dem Regler, Lüftungsschlitze im Gehäuse; danach stress_test und am Muster messen.' }] },
  { field: 'umgebung', prio: 2, question: 'Wo wird das Gerät betrieben?', why: 'Temperatur, Feuchte und Bauteilauswahl.', suggest: t => CAR.test(t) ? 3 : OUTSIDE.test(t) ? 1 : 0, match: [/innen|trocken|haus|wohn|büro/, /außen|draußen|feucht|garten|regen/, /schaltschrank|heiß|warm/, /auto|fahrzeug|kfz|bordnetz/], when: t => !/draußen|außenbereich|im freien/.test(t), options: [{ text: 'innen, trocken, 0 bis 40 °C', info: true }, { text: 'draußen oder feucht', open: 'Schutz gegen Feuchte', hand: 'Dichtes Gehäuse (IP65) und Schutzlack; Klemmen und Lüftung im Gehäuse lösen.' }, { text: 'Schaltschrank bis 55 °C', set: r => ({ ...r, ambient: 55 }), open: 'Nachweis bei 55 °C Umgebung', hand: 'stress_test und die Wärmerechnung im BoardLab-Fenster mit 55 °C Umgebung rechnen.', effect: 'weniger Reserve bei Reglern und Schaltern' }, { text: 'im Fahrzeug, −20 bis 70 °C, feucht', set: r => ({ ...r, ambient: 70 }), open: 'Nachweis für das Fahrzeug (Temperatur, Feuchte, Rütteln)', hand: 'Wärmerechnung mit 70 °C Umgebung, Schutzlack und dichtes Gehäuse, Stecker mit Verriegelung.' }] },
  { field: 'usb.daten', prio: 2, question: 'Wie kommt die Firmware auf den Controller?', why: 'Dieser Controller hat kein USB; ohne Wandler liefert die Buchse nur Strom.', suggest: 0, match: [/usb|wandler|ja/, /stift|adapter|nein/], when: (t, r) => r.power.source !== 'dc' && controllerSpec(r.mcu)?.prog === 'uart' && !r.features.includes('usb-serial') && !/ohne\s+(?:usb-?seriell|ch340|wandler)/.test(t), options: [{ text: 'über die USB-Buchse, mit USB-Seriell-Wandler auf der Platine', set: withF('usb-serial') }, { text: 'über eine Stiftleiste mit externem Adapter', want: [{ key: 'progheader' }], effect: 'die USB-Buchse liefert nur Strom' }] },
  { field: 'befestigung', prio: 2, question: 'Wie wird die Platine befestigt?', why: 'Löcher brauchen Platz.', suggest: 0, match: [/m3|loch|löcher|schraub/, /hutschiene/, /kein|ohne|klemm/], when: (t, r) => !r.board.frame && !/hutschiene|bohrung|befestigungsl|\bm[2345]\b|rahmen/.test(t), options: [{ text: '4 Löcher M3 in den Ecken', effect: 'der Bau setzt sie mit Platz für den Schraubenkopf', set: r => ({ ...r, board: { ...r.board, holes: r.board.holes?.pitch ? r.board.holes : { n: 4, d: 'M3' } } }) }, { text: 'Hutschiene', open: 'Hutschienenhalter', hand: 'Platinenmaß an ein Hutschienengehäuse anpassen (set_outline), Klemmen an die langen Kanten.' }, { text: 'keine Löcher', set: r => ({ ...r, board: { ...r.board, holes: { n: 0, d: 'M3' } } }) }] },
  { field: 'bestueckung', prio: 2, question: 'Wer bestückt?', why: 'Bestimmt Bauformen und Passermarken.', suggest: 0, match: [/fertiger|jlc|bestück(?:en|er)?\s*lassen/, /selbst|hand|lot/], options: [{ text: 'Fertiger bestückt SMD, Stecker selbst gelötet', info: true }, { text: 'alles von Hand gelötet', effect: 'Bauform 0603 und Fine-Pitch-Teile brauchen Übung', open: 'handlötfreundliche Bauformen', hand: 'Footprints mit set_part_fields auf 0805 ändern.' }] },
  { field: 'budget', prio: 2, question: 'Gibt es ein Budget je Platine?', why: 'Lagen, Größe und Bestückung treiben den Preis.', suggest: 0, options: [{ text: 'keine Vorgabe', info: true }] }
]

/** „fehlt im Baukasten"-Punkt herausnehmen – die Antwort sagt selbst, was dann offen bleibt */
const dropMissing = (r: Requirements, label: string): Requirements => withoutMissing(r, m => missingLabel(m) === label)

// ---------- Geräteart ----------
const low = (s: string) => s.toLowerCase()
/** Verneintes („keine Motoren", „ohne CAN") bestimmt die Geräteart nicht */
const wanted = (s: string) => low(s).replace(/(?<![\wäöüß])(?:kein\w*|ohne|weder|noch)\s+[\wäöüß-]+(?:\s+(?:oder|und\s+kein\w*|noch)\s+[\wäöüß-]+)*/g, ' ')
/** Gerätearten im Wunsch, die wichtigste zuerst; nichts erkannt = allgemein. Höchstens drei – mehr Fragen helfen niemandem. */
export function devicesOf(text: string, req?: Requirements): { id: DeviceId; title: string }[] {
  const t = wanted(text), hit = DEVICES.filter(d => d.re.test(t))
  const by = (id: DeviceId) => DEVICES.find(d => d.id === id)!
  if (req) for (const [f, id] of [['motor', 'motor'], ['can', 'bus'], ['rs485', 'bus']] as [Feature, DeviceId][]) if (req.features.includes(f) && !hit.some(d => d.id === id)) hit.push(by(id))
  // eine Drohne ist keine Motorsteuerung, ein Akku-Logger kein Lader
  const out = hit.filter(d => !(d.id === 'motor' && hit.some(x => x.id === 'drohne')) && !(d.id === 'akkusensor' && hit.some(x => x.id === 'drohne' || x.id === 'anzeige' || x.id === 'relais' || x.id === 'rfid')))
  return out.length ? out.slice(0, 3).map(d => ({ id: d.id, title: d.title })) : [{ id: 'allgemein', title: 'Allgemein' }]
}

/** Fragen der erkannten Gerätearten samt Rahmenbedingungen, die der Wunsch offenlässt (ohne Rücksicht auf Antworten) */
function catalog(text: string, req: Requirements): Q[] {
  const t = wanted(text), ids = devicesOf(text, req).map(d => d.id), seen = new Set<string>(), out: Q[] = []
  for (const q of [...ids.flatMap(id => DEVICES.find(d => d.id === id)?.questions ?? []), ...COMMON]) {
    if (seen.has(q.field) || (q.when && !q.when(t, req))) continue
    seen.add(q.field); out.push(q)
  }
  return out
}
const findQ = (field: string): Q | undefined => [...DEVICES.flatMap(d => d.questions), ...COMMON].find(q => q.field === field)
/** Der Nutzer hat den Entwurf beendet (bleibt bei etwas nicht Baubarem oder „So nicht bauen"): keine weiteren Fragen, kein Bau */
export const stopped = (kept: readonly string[], blocking: readonly string[]): boolean => kept.length > 0 && (blocking.length > 0 || kept.includes('offen'))
/** Frage aus dem Gerätekatalog (nicht Grundfrage oder Ausweg)? */
export const isDeviceQuestion = (field: string): boolean => !!findQ(field)
/** Vorschlag: was der Wunsch selbst sagt, geht vor; sonst der übliche */
const idea = (q: Q, text: string): Opt | undefined => {
  const usual = q.suggest === undefined ? undefined : typeof q.suggest === 'function' ? q.suggest(low(text)) : q.suggest, said = saidIn(q.field, text)
  return said.length && !said.some(s => s.option === usual) ? q.options[said[0].option] : usual === undefined ? undefined : q.options[usual]
}
const toQuestion = (q: Q, text: string): DesignQuestion => ({ field: q.field, question: q.question, options: q.options.map(o => o.text), prio: q.prio, why: q.why, suggest: idea(q, text)?.text ?? '', effects: q.options.map(o => o.effect ?? (o.open ? `nicht automatisch: ${o.open}` : '')), ...(q.must ? { must: true } : {}) })

// ---------- Auswege aus Sperren ----------
interface Exit { field: string; question: string; why: string; options: Opt[]; must?: boolean }
const STOP: Opt = { text: 'So nicht bauen, Entwurf beenden (nicht baubar)' }
/** Was statt eines fehlenden Bausteins geht: Stichwort → Auswege vor „ohne bauen" */
const INSTEAD: Record<string, Opt[]> = {
  'Bürstenlose Motoren': [{ text: 'fertige Regler (ESC) anschließen: Signal und Masse je Motor', effect: 'je Regler eine 3-polige Stiftleiste; der Motorstrom läuft nicht über die Platine', set: withEsc }],
  Display: [{ text: 'OLED mit I²C am I²C-Stecker (4 Pins)', effect: 'fertiges Modul, kein weiterer Baustein nötig', set: withF('i2c') }],
  'Timer- und Logikschaltungen': [{ text: 'Zeitablauf in der Firmware des Controllers', set: r => isAvailable(r.mcu) ? r : { ...r, mcu: 'esp32c3' } }],
  'LiFePO4-Zelle': [{ text: 'Li-Ion- oder LiPo-Zelle statt LiFePO4 nehmen (Ladeschluss 4,2 V)', effect: 'der Lader passt dann zur Zelle; eine LiFePO4-Zelle darf nie an diesen Anschluss', set: oneCell }],
  Netzspannung: [{ text: 'nur Kleinspannung auf der Platine, Netzseite mit fertigen geprüften Geräten', effect: 'Netzspannung und alles über 60 V kommt nicht auf die Platine: fertiges Netzteil, geprüftes Relais- oder Messmodul im Gehäuse, Anschluss durch eine Elektrofachkraft', drop: 'Netzspannung' }]
}
const HAND_MISSING: Record<string, string> = {
  'LiFePO4-Zelle': 'Laderegler mit 3,65 V Ladeschluss und Zellenschutz für LiFePO4 nach Datenblatt setzen oder ein fertiges, passendes Lademodul außen verwenden. Die Zelle nie an einen Li-Ion-Lader (4,2 V) anschließen.',
  Netzspannung: 'Nicht von Hand nachrüsten: fertiges, geprüftes Netzteil und Schaltgerät außerhalb der Platine verwenden.',
  Display: HAND_HEADER, Audio: 'Fertiges Verstärkermodul an eine Stiftleiste (I²S oder PWM) anschließen.',
  'Bürstenlose Motoren': 'Fertige ESC verwenden und nur die Steuersignale über eine Stiftleiste ausgeben.',
  Schrittmotoren: 'Fertiges Treibermodul (STEP, DIR, EN) an eine Stiftleiste anschließen oder das Treiber-IC setzen.',
  'Analoge Ein-/Ausgänge': 'Spannungsteiler bzw. Bürde (4–20 mA: 150 Ω ergeben bei 20 mA 3,0 V) und 100 nF an einen freien ADC-Pin, davor eine Schutzdiode.'
}
/** Weg von Hand für ein Stichwort aus „fehlt im Baukasten" */
export const handFor = (label: string): string => layersWay(label) ?? (highVolt(label) ? HAND_MISSING.Netzspannung : undefined) ?? Object.entries(HAND_MISSING).find(([k]) => label.startsWith(k))?.[1] ?? HAND_PART

const radioOf = (r: Requirements) => /bluetooth|\bble\b/i.test(r.summary)
function exitFor(req: Requirements, text: string): Exit | undefined {
  const label = req.missing?.includes(text) ? missingLabel(text) : ''
  if (label) {
    const cap = /höchstens (\d+) /.exec(text), ac = highVolt(label), key = ac ? 'Netzspannung' : Object.keys(INSTEAD).find(k => label.startsWith(k))
    const wrap = (o: Opt): Opt => ({ ...o, set: r => { const n = dropMissing(r, label); return o.set ? o.set(n) : n } })
    const own = key ? INSTEAD[key].map(wrap) : []
    return {
      field: 'exit.fehlt.' + label, must: ac,
      question: cap ? `${text.split(': ')[1] ?? text}` : `${label}: Dafür gibt es keinen fertigen Baustein. Wie weiter?`,
      why: ac ? 'Netzspannung und Spannungen über 60 V sind lebensgefährlich; der Entwurf baut nur Kleinspannung.' : text.slice(text.indexOf(':') + 1).trim().slice(0, 220),
      options: [...own, ...(ac ? [] : [wrap({ text: cap ? `mit ${cap[1]} bauen` : `ohne ${label} bauen, von Hand ergänzen`, effect: label === 'LiFePO4-Zelle' ? 'kein Lader und kein Akkuanschluss auf der Platine, Versorgung über USB-C; bleibt als „nicht umgesetzt" stehen' : 'bleibt als „nicht umgesetzt" stehen', drop: label })]), STOP]
    }
  }
  if (/^(?:Bluetooth|WLAN\/Bluetooth|CAN-Bus|RS-485):|frei vergebbare Pins|sichere GPIOs|^WLAN\/Bluetooth braucht/.test(text) && (isAvailable(req.mcu) || req.mcu === MCU_NONE)) {
    const drop: Feature[] = [/CAN-Bus/.test(text) && 'can', /RS-485/.test(text) && 'rs485', /Bluetooth|WLAN/.test(text) && 'wifi'].filter((x): x is Feature => !!x)
    return {
      field: 'exit.mcu', question: `${req.mcu === MCU_NONE ? 'Ohne Mikrocontroller' : `Mit dem ${controllerShort(req.mcu)}`} geht nicht alles zusammen. Was ist wichtiger?`, why: text.slice(0, 260),
      options: [
        ...availableControllers().filter(c => c.id !== req.mcu && (!radioOf(req) || /bluetooth/i.test(c.radio ?? ''))).map((c): Opt => ({ text: `alle Funktionen, dafür ${c.short}`, set: r => ({ ...r, mcu: c.id, ...(r.mcu !== MCU_NONE ? { mcuWish: r.mcuWish ?? r.mcu } : {}) }) })),
        ...(drop.length ? [{ text: `beim ${controllerShort(req.mcu)}, ohne ${drop.map(f => FEATURE_NAME[f] ?? f).join(' und ')}`, set: (r: Requirements) => ({ ...r, features: r.features.filter(f => !drop.includes(f)) }) } satisfies Opt] : []), STOP
      ]
    }
  }
  if (/^Schrittmotor: (?:Beim Stoß|Das Modul)/.test(text) && req.power.source === 'dc') {
    const d = STEPPERS.DRV8825, fits = (req.stepperType ?? 'DRV8825') !== 'DRV8825' && req.power.vMin >= d.vMin - 0.01 && surgeVolts(req.power.vMax) <= d.vAbs
    return {
      field: 'exit.stepper', question: 'Dieses Treibermodul passt nicht zur Versorgung. Wie weiter?', why: text.slice(0, 260),
      options: [
        ...(fits ? [{ text: 'Modul DRV8825 nehmen', effect: `bis ${de(d.amps)} A je Phase ohne Kühlung, lauter als ein TMC2209`, set: (r: Requirements) => ({ ...r, stepperType: 'DRV8825' as const }) } satisfies Opt] : []),
        { text: 'Netzteil 12 V nehmen', effect: 'der Motor erreicht weniger Drehzahl; alles andere an der Platine läuft dann auch mit 12 V', set: r => ({ ...r, power: { source: 'dc', vMin: 10.8, vMax: 13.2 } }) }, STOP
      ]
    }
  }
  if (/^Motor(?:spannung|strom|treiber)|^Die Motoren sollen|^\d+ Motoren/.test(text)) return {
    field: 'exit.motor', question: 'Den Motor schafft der Treiber im Baukasten nicht. Wie weiter?', why: text.slice(0, 260),
    options: [
      { text: 'fertiges Motortreiber-Modul außen anschließen', effect: 'Modul nach Blockierstrom und Motorspannung wählen; die Stiftleiste für die Steuersignale kommt von Hand dazu', set: noMotor },
      { text: `kleinere Motoren: 6 V, höchstens ${de(LIMITS.drv8833A)} A, bis 4 Stück`, set: r => ({ ...peakAmps(LIMITS.drv8833A)(r), motorVoltage: 6, counts: { ...r.counts, motor: Math.min(r.counts.motor, 4) } }) }, STOP
    ]
  }
  // alle Lasten zugleich laufen über den Verpolschutz: Auch das Minus-Schalten ist nur bis zu dessen Anteil je Ausgang baubar
  const lowMax = Math.min(LIMITS.lowsideA, sharedLoadLimit(req) || LIMITS.lowsideA)
  if (/^Laststrom |^Plus schalten|^Verpolschutz: .* parallel/.test(text) && req.features.includes('load')) return {
    field: 'exit.last', question: 'Diese Last schafft der Schalter im Baukasten so nicht. Wie weiter?', why: text.slice(0, 260),
    options: [
      { text: `Minus schalten, höchstens ${de(lowMax)} A je Ausgang`, effect: 'passt zu LED-Streifen mit gemeinsamem Plus', set: r => ({ ...r, switchSide: 'low', loadCurrent: Math.min(r.loadCurrent ?? lowMax, lowMax), ...((r.loadCurrent ?? 0) > lowMax ? { loadCurrentWish: r.loadCurrentWish ?? r.loadCurrent } : {}), ...(r.switchSide === 'high' ? { switchWish: 'high' as const } : {}) }) },
      { text: 'Plus schalten, nur ein und aus (nicht dimmen)', set: r => { const o: Requirements = { ...r, switchSide: 'high' }; delete o.pwm; return o } },
      { text: 'Lasten über externe Schütze oder Leistungsmodule, Platine schaltet nur deren Eingänge (0,2 A)', set: r => ({ ...r, switchSide: 'low', loadCurrent: 0.2, ...(r.loadCurrent ? { loadCurrentWish: r.loadCurrentWish ?? r.loadCurrent } : {}) }) }, STOP
    ]
  }
  if (/^5 V aus einer Li-Ion|^Für 5 V braucht/.test(text)) return {
    field: 'exit.5v', question: '5 V lassen sich aus dieser Versorgung nicht erzeugen. Wie weiter?', why: text.slice(0, 220),
    options: [{ text: 'Versorgung über USB-C (5 V)', set: r => ({ ...r, power: { source: 'usb', vMin: 4.5, vMax: 5.5 } }) }, { text: 'ohne 5 V, alles mit 3,3 V', set: r => ({ ...r, rails: r.rails.filter(v => v !== 5) }) }, STOP]
  }
  if (/^Der Laderegler/.test(text)) return {
    field: 'exit.lader', question: 'Der Laderegler braucht 5 V. Woher kommen sie?', why: text.slice(0, 220),
    options: [{ text: 'über USB-C (5 V)', set: r => ({ ...r, power: { source: 'usb', vMin: 4.5, vMax: 5.5 } }) }, { text: 'ohne Laderegler auf der Platine', set: r => ({ ...r, features: r.features.filter(f => f !== 'lipo') }) }, STOP]
  }
  if (/^Eingang |^AP63200: Eingang|^Eingangsspannung|^Die Eingangsspannung|^Der Verpolschutz|^USB liefert|^Eine Li-Ion/.test(text)) return {
    field: 'exit.eingang', question: 'Diese Eingangsspannung passt nicht zu den Reglern im Baukasten. Womit wird versorgt?', why: text.slice(0, 220),
    options: [...(req.power.source === 'dc' && req.power.vMin < LIMITS.buck5v[0] ? [{ text: '6 AA-Batterien in Reihe (5,4–9,6 V)', effect: 'weniger Zellen reichen dem Regler leer nicht; nicht aufladbar', set: dcOnly(5.4, 9.6) }, { text: 'eine Li-Ion- oder LiPo-Zelle (3,0–4,2 V), geladen über USB-C', effect: 'aufladbar; nie eine Einwegzelle an diesen Anschluss', set: oneCell }, { text: 'USB-C (5 V)', set: (r: Requirements): Requirements => ({ ...r, power: { source: 'usb', vMin: 4.5, vMax: 5.5 } }) }] : [{ text: 'fertiges Netzteil 24 V', set: vin(24) }, { text: 'fertiges Netzteil 12 V', set: vin(12) }, { text: 'USB-C (5 V)', set: (r: Requirements): Requirements => ({ ...r, power: { source: 'usb', vMin: 4.5, vMax: 5.5 } }) }]), STOP]
  }
  if (/^LED-Streifen: .* A bei 5 V/.test(text)) return {
    field: 'exit.led', question: 'So viel Strom bei 5 V geht nicht über den Regler der Platine. Wie weiter?', why: text.slice(0, 220),
    options: [{ text: 'Netzteil 5 V: der Strom geht direkt zum Streifen (bis 10 A)', set: vin(5) }, { text: 'höchstens 2 A, Helligkeit in der Firmware begrenzen', set: r => ({ ...r, pixelCurrent: 2 }) }, STOP]
  }
  if (/^Strommessung: Der Messwiderstand/.test(text)) return {
    field: 'exit.strommessung', question: 'Strom messen geht im Baukasten nur an einer Versorgung über die Klemme. Was ist wichtiger?', why: text.slice(0, 220),
    options: [{ text: 'Versorgung wie gewünscht, ohne Strommessung', set: without('isense') }, { text: 'mit Strommessung, Versorgung 12 V über die Klemme', set: vin(12) }, { text: 'mit Strommessung, Versorgung 24 V über die Klemme', set: vin(24) }, STOP]
  }
  if (/^Strommessung: Die Messeingänge/.test(text)) return {
    field: 'exit.strommessung', question: 'Diese Spannung verträgt der Messbaustein nicht. Wie weiter?', why: text.slice(0, 220),
    options: [{ text: 'Versorgung wie gewünscht, ohne Strommessung', set: without('isense') }, { text: 'mit Strommessung, Versorgung 24 V über die Klemme', set: vin(24) }, STOP]
  }
  if (/^RFID\/NFC: Am /.test(text)) return {
    field: 'exit.rfid', question: `Am ${controllerShort(req.mcu)} geht der RFID-/NFC-Anschluss nicht. Was ist wichtiger?`, why: text.slice(0, 220),
    options: [...availableControllers().filter(c => c.id !== req.mcu).map((c): Opt => ({ text: `mit RFID/NFC, dafür ${c.short}`, set: r => ({ ...r, mcu: c.id, ...(r.mcu !== MCU_NONE ? { mcuWish: r.mcuWish ?? r.mcu } : {}) }) })).slice(0, 3), { text: `beim ${controllerShort(req.mcu)}, ohne RFID/NFC`, set: without('rfid') }, STOP]
  }
  return undefined
}
const without = (x: Extra) => (r: Requirements): Requirements => ({ ...r, extras: r.extras?.filter(e => e !== x) })
const vin = (v: number) => (r: Requirements): Requirements => ({ ...r, power: { source: 'dc', vMin: Math.round(v * 9) / 10, vMax: Math.round(v * 11) / 10 } })
const FEATURE_NAME: Partial<Record<Feature, string>> = { can: 'CAN', rs485: 'RS-485', wifi: 'Bluetooth/WLAN' }

/** Was ein gewählter Ausweg offenlässt: Muster der Antwort → Punkt und Weg von Hand */
const EXIT_OPEN: [RegExp, string, string][] = [
  [/motortreiber-modul außen/, 'Steuersignale für das Motortreiber-Modul', `PWM und Richtung auf eine Stiftleiste führen. ${HAND_HEADER}`],
  [/^beim .*, ohne (.+)$/, '$1', 'Dafür einen Controller mit dieser Schnittstelle wählen (answers "exit.mcu").'],
  [/^versorgung wie gewünscht, ohne strommessung/, 'Strommessung', 'Fertiges INA219-Modul in die Plus-Leitung schleifen und an den I²C-Anschluss stecken (3,3 V).'],
  [/nur ein und aus/, 'Dimmen (PWM)', 'Dimmer außen verwenden oder Minus schalten.'],
  [/^ohne 5 v/, '5-V-Versorgung', `Aufwärtswandler setzen. ${HAND_PART}`],
  [/ohne laderegler/, 'Akku laden auf der Platine', 'Fertiges Ladegerät verwenden.'],
  [/^mit .*-regler beginnen/, 'stärkerer Regler', `Reglerbaustein durch einen stärkeren ersetzen. ${HAND_PART}`]
]
/** Nimmt die Antwort genau diese Sperre weg, ohne eine neue zu bringen? Nur solche Auswege werden angeboten. */
function helps(req: Requirements, o: Opt, text: string): boolean {
  if (o === STOP) return true
  if (!o.set) return false
  const was = planDesign(req).blocking, now = planDesign(normalizeRequirements(o.set(req))).blocking
  return !now.includes(text) && now.length < was.length
}

/** Rückfrage zu einer Sperre: die vorhandene (Controller, Laststrom …), sonst ein Ausweg aus dem Katalog; nie keine. */
export function exitQuestion(req: Requirements, text: string): DesignQuestion {
  const old = blockQuestion(req, text)
  if (old) return dress(old, req, req.summary)
  const e = exitFor(req, text), options = e ? e.options.filter(o => helps(req, o, text)).slice(0, 4) : []
  if (!e || options.length < 2) return { field: 'aendern', prio: 1, must: true, question: 'So lässt sich das nicht bauen. Was soll anders sein?', why: text.slice(0, 300), options: [STOP.text], suggest: '', effects: ['es wird nichts gebaut'] }
  return { field: e.field, prio: 1, question: e.question, why: e.why, options: options.map(o => o.text), suggest: options[0] === STOP ? '' : options[0].text, effects: options.map(o => o === STOP ? 'es wird nichts gebaut' : o.effect ?? ''), ...(e.must ? { must: true } : {}) }
}

// ---------- Grundfragen mit Vorschlag und Folge ----------
/** Grundfrage aus openQuestions um Vorschlag, Grund und Folge ergänzen; die Geräteart gibt die Versorgung vor */
function dress(q: Question, req: Requirements, text: string): DesignQuestion {
  const dev = devicesOf(text, req).map(d => DEVICES.find(x => x.id === d.id)).filter((d): d is Device => !!d)
  const mk = (why: string, suggest = '', effects: string[] = [], must?: boolean): DesignQuestion => ({ ...q, prio: 1, why, suggest: q.options.includes(suggest) ? suggest : '', effects: q.options.map((_, i) => effects[i] ?? ''), ...(must ? { must: true } : {}) })
  switch (q.field) {
    case 'power': {
      const p = /obere Grenze/.test(q.question) ? undefined : dev.find(d => d.power)?.power
      const m = { ...q, ...(p?.question ? { question: p.question } : {}), ...(p?.options ? { options: p.options } : {}) }
      const strip = !!req.extras?.includes('pixel') && m.options.includes('Netzteil 5 V')
      const why = strip ? 'Adressierbare Streifen laufen mit 5 V: Vom 5-V-Netzteil geht der Strom direkt durch (bis 10 A), ein Regler auf der Platine schafft dafür höchstens 3,5 A.' : p?.why ?? 'Bestimmt Regler, Stecker und Schutz.', u = req.motorVoltage ?? req.loadVoltage ?? 0
      // Nennt der Wunsch eine Spannung, die zur Auswahl steht, ist sie der Vorschlag – nicht der übliche Wert des Geräts
      const volts = [...low(wanted(text)).matchAll(/(?<![\d,.])(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?\b/g)].map(x => x[1].replace('.', ',')), named = m.options.filter(o => volts.some(v => new RegExp(`(?:^|[ (])${v} V`).test(o))), fits = named.find(o => /^Netzteil/.test(o)) ?? named[0]
      const suggest = /obere Grenze/.test(q.question) ? '' : fits ?? (strip ? 'Netzteil 5 V' : req.esc && m.options.includes('Akku 3S LiPo (11,1 V)') ? 'Akku 3S LiPo (11,1 V)' : u > 18 ? 'Netzteil 24 V' : u > 9 ? 'Netzteil 12 V' : p?.suggest ?? 'USB-C (5 V)')
      return { ...m, prio: 1, why: fits ? `${why} Im Wunsch ${named.length > 1 ? 'stehen mehrere Spannungen' : `steht ${volts.find(v => fits.includes(v + ' V'))} V`}.` : why, suggest: m.options.includes(suggest) ? suggest : '', effects: m.options.map(o => /USB/.test(o) ? 'höchstens 3 A, zugleich zum Programmieren' : /Akku/.test(o) && !/\dS/.test(o) ? 'mit Laderegler; Funk nur kurz einschalten' : /3S/.test(o) ? req.esc ? 'speist die Platine über die Klemme; die ESC hängen direkt am Akku' : 'zu viel Spannung für die kleinen Motortreiber' : /24/.test(o) ? 'üblich im Schaltschrank' : '') }
    }
    case 'mcu': {
      const want = !dev.length || dev.some(d => d.id === 'drohne' || d.id === 'motor') ? 'ESP32-S3' : dev.some(d => d.id === 'audio') ? 'ESP32 (WROOM-32)' : dev.some(d => d.id === 'netzteil') ? '' : dev.some(d => d.id === 'akkusensor') ? 'ESP32-C3' : 'ESP32-S3'
      const s = /\bpico\b/.test(low(text)) ? 'Ja, Raspberry Pi Pico' : want ? q.options.find(o => o === `Ja, ${want}`) ?? q.options.find(o => /^Ja/.test(o)) ?? '' : q.options.find(o => /^Nein/.test(o)) ?? ''
      return mk('Bestimmt Funk, Pinzahl und Programmierweg.', s, q.options.map(o => { const c = availableControllers().find(x => o === `Ja, ${x.short}`); return c ? c.radio || 'kein Funk' : /^Nein/.test(o) ? 'Steuersignale kommen von außen' : '' }))
    }
    case 'mcuAlt': return mk('Der gewünschte Controller wird nie still ersetzt; ein anderer braucht andere Firmware.', '', [], true)
    case 'loadCurrent': {
      // Streifen mit Dichte und Länge: der Strom lässt sich schätzen
      const s = stripIn(text), v = req.loadVoltage ?? req.power.vMax / 1.1, est = s && !/schafft/.test(q.question) ? plainStripAmps(s, v) : undefined
      const top = (o: string) => Number(/[\d.,]+/.exec(o)?.[0].replace(',', '.')), fit = est ? q.options.find(o => top(o) >= est * 0.98) ?? q.options.at(-1)! : undefined
      if (est && fit) return mk(`Geschätzt ${de(est)} A: ${Math.round(s!.per * s!.len!)} LEDs mit 0,08 W an ${de(v)} V (Richtwert, das Etikett des Streifens gilt).`, fit)
      return mk('Bestimmt Schalter, Leiterbahnen und Klemmen.', /schafft/.test(q.question) ? q.options[0] : q.options.find(o => /^bis 1 A/.test(o)) ?? q.options[0])
    }
    case 'switchSide': case 'switchSideAlt': return mk('Muss zur Verdrahtung der Last passen: gemeinsames Plus oder gemeinsame Masse.', q.options[0], ['Lasten hängen gemeinsam an Plus (übliche LED-Streifen, Relais, Ventile)', 'Lasten hängen an gemeinsamer Masse (z. B. Fahrzeug)'])
    case 'counts.led': case 'counts.load': case 'counts.motor': return mk('Die Zahl bestimmt Pins und Platz.', q.options[/gelesen: \d/.test(q.question) ? 0 : Math.min(1, q.options.length - 1)])
    case 'motorVoltage': return mk('Der Treiber arbeitet von 2,7 bis 10,8 V.', q.options.find(o => o.startsWith('6 V')) ?? q.options[0])
    case 'cells': return mk('In Reihe verdoppelt sich die Spannung – das entscheidet über Regler und Lader.', '', [], true)
    case 'acSupply': return mk('Auf die Platine kommt nur Gleichspannung.', q.options[0])
    case 'board': return mk('Die Platine muss kleiner sein als das Gehäuse.', 'Größe offen lassen')
    default: return mk('', q.options[0] ?? '')
  }
}

/** Vorschlag zu einer Grundfrage – für die Antwort „egal"; '' = das muss der Nutzer selbst sagen */
export function suggestionFor(req: Requirements, known: string[], field: string, text: string): string {
  const q = openQuestions(req, known).find(x => x.field === field) ?? planDesign(req).blocking.map(b => blockQuestion(req, b)).find(x => x?.field === field)
  return q ? dress(q, req, text).suggest : ''
}

// ---------- Größe ----------
/** Passt die gewünschte Größe überhaupt? Bauteilfläche mit Aufschlag und Maß des Funkmoduls gegen das Rechteck. */
function sizeQuestion(req: Requirements, plan: DesignPlan): DesignQuestion | undefined {
  const { w, h } = req.board
  if (!w || !h) return undefined
  const area = plan.blocks.flatMap(b => b.block.parts).reduce((s, p) => s + fpArea(p.footprint), 0), need = area * 1.3
  if (w * h >= need) return undefined
  const free = planDesign({ ...req, board: { ...req.board, w: undefined, h: undefined } }).board
  return {
    field: 'exit.groesse', prio: 1, question: `${de(w)} × ${de(h)} mm reichen für diese Funktionen nicht. Was ist wichtiger?`, why: `Die Bauteile belegen allein rund ${Math.round(area)} mm² (geschätzt), die Platine hat ${Math.round(w * h)} mm².`,
    options: [`größer werden lassen (etwa ${free.w} × ${free.h} mm)`, STOP.text], suggest: `größer werden lassen (etwa ${free.w} × ${free.h} mm)`, effects: ['alle Funktionen bleiben', 'es wird nichts gebaut']
  }
}
const railQuestion = (req: Requirements): DesignQuestion | undefined => (req.railCurrent ?? 0) > LIMITS.railA ? {
  field: 'exit.schiene', prio: 1, question: `${de(req.railCurrent!)} A dauerhaft schafft der Regler im Baukasten nicht (höchstens ${de(LIMITS.railA)} A). Wie weiter?`, why: 'Ein überlasteter Regler schaltet ab oder überhitzt.',
  options: [`${de(LIMITS.railA)} A reichen`, `mit ${de(LIMITS.railA)}-A-Regler beginnen, stärkeren von Hand einsetzen`, STOP.text], suggest: `${de(LIMITS.railA)} A reichen`, effects: ['', `${de(req.railCurrent!)} A bleiben bis dahin nicht umgesetzt`, 'es wird nichts gebaut']
} : undefined

// ---------- Antworten ----------
/** Felder, die nach einer Antwort feststehen: die Frage selbst und alles, was sie mitentscheidet (dann nicht noch einmal fragen) */
export function knownAfter(a: Requirements, b: Requirements, field: string): string[] {
  const at = (r: Requirements, k: 'loadCurrent' | 'switchSide' | 'motorVoltage' | 'motorCurrent' | 'railCurrent' | 'senseCurrent' | 'mcu' | 'power') => JSON.stringify(r[k] ?? null)
  return [field, ...(['loadCurrent', 'switchSide', 'motorVoltage', 'motorCurrent', 'railCurrent', 'senseCurrent', 'mcu', 'power'] as const).filter(k => field !== k && at(a, k) !== at(b, k) && b[k] !== undefined), ...(['led', 'load', 'motor'] as const).filter(k => a.counts[k] !== b.counts[k]).map(k => 'counts.' + k)]
}
export interface CatalogResult { req: Requirements; understood: boolean; note?: string; drop?: string }
const plain = (s: string) => low(s).replace(/[„"“.!]/g, '').replace(/\s+/g, ' ').trim()
/** „egal", „entscheide du": der Vorschlag gilt – als Annahme, nicht als Angabe des Nutzers */
export const leavesOpen = (a: string): boolean => /^(?:(?:mir|ist|is)\s+)*(?:egal|wurscht|wurst|schnuppe)\b|^(?:entscheid\w*|wähl\w*|mach|nimm)\s+(?:du|selbst|einfach|was)|^(?:weiß|weiss)\s+(?:ich\s+)?(?:nicht|net)|^keine?\s+(?:ahnung|angabe|präferenz|vorliebe)|^(?:vorschlag|standard|dein vorschlag|wie vorgeschlagen|passt so)\b|^du entscheidest/.test(plain(a))
/** Sagt der Nutzer ausdrücklich, dass BoardLab alles selbst entscheiden soll? */
export const wantsAuto = (text: string): boolean => /\bentscheide?\s+(?:du\s+|bitte\s+|das\s+|alles\s+)*(?:selbst|selber|du\b)|\bdu entscheidest\b|\bentscheide?\s+(?:du|einfach)\b|\bmach(?:e)?\s+(?:einfach\s+)?(?:wie|was)\s+du\s+(?:willst|denkst|meinst)|\bohne\s+(?:rück)?fragen\b|\bfrag(?:e)?\s+(?:mich\s+)?nicht(?:s)?\s+(?:nach|mehr)?/i.test(text)

function pick(q: Pick<Q, 'options' | 'match'>, answer: string): Opt | undefined {
  const a = plain(answer), exact = q.options.find(o => plain(o.text) === a)
  if (exact) return exact
  if (/^\d$/.test(a) && q.options[Number(a) - 1]) return q.options[Number(a) - 1]
  // Anfang einer Antwort („extern an Klemmen") – aber nur eindeutig
  const part = a.length >= 4 ? q.options.filter(o => plain(o.text).includes(a) || a.includes(plain(o.text))) : []
  if (part.length === 1) return part[0]
  const m = q.match ? q.options.filter((_, i) => q.match![i]?.test(a)) : []
  if (m.length === 1) return m[0]
  const yes = /^(?:ja|jo|yes|klar|gerne?)\b/.test(a), no = /^(?:nein|nö|nee|no|keine?)\b/.test(a)
  const by = yes || no ? q.options.filter(o => (yes ? /^ja\b/ : /^(?:nein|keine?)\b/).test(plain(o.text))) : []
  return by.length === 1 ? by[0] : undefined
}
const MOTOR_A = /(\d+(?:[.,]\d+)?)\s*(m?)(?:a|amp|ampere)\b/
const SAME = (r: Requirements) => normalizeRequirements(r)
/** Antwort auf eine Frage dieses Katalogs; undefined = keine Frage von hier (dann gilt applyAnswerEx) */
export function catalogAnswer(req: Requirements, field: string, answer: string): CatalogResult | undefined {
  const stop = plain(answer) === plain(STOP.text) || /nicht baubar/.test(low(answer))
  if (field === 'aendern') { if (stop) return { req, understood: true, note: 'Der Entwurf wird beendet, gebaut wird nichts.' }; const r = applyAnswerEx(req, 'aendern', answer); return { req: r.req, understood: r.understood, ...(r.note ? { note: r.note } : {}) } }
  if (field === 'anzahl') {
    const a = low(answer), k = COUNT_KINDS.find(([, re]) => re.test(a)), n = Number(/\d+/.exec(a)?.[0])
    if (/nichts|lassen|egal/.test(a)) return { req, understood: true }
    return k && n > 0 ? { req: normalizeRequirements(overCap(k[2](n)(req))), understood: true } : { req, understood: false, note: 'Bitte Zahl und Art nennen, zum Beispiel „4 Eingänge".' }
  }
  if (field.startsWith('anzahl.')) {
    const d = doubts(req.summary, req).find(x => x.field === field); if (!d) return { req, understood: true }   // schon geklärt
    if (leavesOpen(answer)) return { req: normalizeRequirements(applyCounts(req, d.options[0].set)), understood: true }
    const set = answerDoubt(d, answer)
    return set ? { req: normalizeRequirements(applyCounts(req, set)), understood: true } : { req, understood: false, note: `Bitte Zahl und Art nennen, zum Beispiel „${d.options[0].text}".` }
  }
  if (field === 'offen') {
    if (stop) return { req, understood: true, note: 'Der Entwurf wird beendet, gebaut wird nichts.' }
    if (leavesOpen(answer) || /^(?:ja\b|ohne\b|weg|lass)/.test(plain(answer))) return { req, understood: true }
    const r = applyAnswerEx(req, 'offen', answer)
    return r.understood ? { req: r.req, understood: true } : { req, understood: true, note: `„${answer.slice(0, 80)}" kann BoardLab nicht selbst umsetzen – bleibt als offener Punkt.` }
  }
  if (field.startsWith('exit.')) {
    if (stop) return { req, understood: true, note: 'Der Entwurf wird beendet, gebaut wird nichts.' }
    if (field === 'exit.groesse') { const o = applyAnswerEx(req, 'board', /größer|offen|egal/.test(low(answer)) ? 'offen' : answer); return { ...o, req: /größer|offen|egal/.test(low(answer)) ? { ...req, board: { ...(req.board.holes ? { holes: req.board.holes } : {}), ...(req.board.layers ? { layers: req.board.layers } : {}) } } : o.req } }
    if (field === 'exit.schiene') { const ok = /reich|von hand|2\s*a|begin/.test(low(answer)) || leavesOpen(answer); return ok ? { req: { ...req, railCurrent: LIMITS.railA }, understood: true } : { req, understood: false, note: 'Bitte eine der Antworten wählen.' } }
    for (const b of planDesign(req).blocking) {
      const e = exitFor(req, b)
      if (e?.field !== field) continue
      const opts = e.options.filter(o => helps(req, o, b)), o = leavesOpen(answer) && !e.must ? opts[0] : pick({ options: opts }, answer)
      if (!o?.set) return { req, understood: false, note: `„${answer.slice(0, 60)}" passt zu keinem Ausweg: ${opts.map(x => x.text).join(' / ')}.` }
      return { req: SAME(o.set(req)), understood: true, ...(o.drop ? { drop: b } : {}) }
    }
    return { req, understood: true }   // die Sperre gibt es nicht mehr
  }
  const q = findQ(field)
  if (!q) return undefined
  const o = leavesOpen(answer) && q.suggest !== undefined ? idea(q, req.summary) : pick(q, answer)
  if (field === 'umgebung') { const v = ambientAnswer(answer); if (v) return { req: SAME({ ...(o?.set ? o.set(req) : req), ambient: v }), understood: true, ...(o ? {} : { note: `Gerechnet wird mit ${v} °C Umgebung.` }) } }
  if ((field === 'motorCurrent' || field === 'railCurrent' || field === 'senseCurrent') && !(o && plain(o.text) === plain(answer))) {
    const m = MOTOR_A.exec(low(answer).replace(',', '.')), a = m ? parseFloat(m[1]) * (m[2] ? 1e-3 : 1) : NaN
    if (a > 0 && a <= 100) return { req: SAME({ ...req, [field]: a }), understood: true }
    if (!o) return { req, understood: false, note: `In „${answer.slice(0, 60)}" steht kein Strom.` }
  }
  if (o) return { req: SAME(o.set ? o.set(req) : req), understood: true, ...(o.drop ? { drop: o.drop } : {}) }
  // eigene Antwort: was der Parser sicher erkennt, wirkt; der Rest bleibt als Vorgabe stehen (offene Punkte)
  const free = applyAnswerEx(req, field, answer)
  if ((q.must || q.field === 'batterie.art') && !free.understood) return { req, understood: false, note: free.note ?? 'Das habe ich nicht verstanden.' }
  return { req: free.understood ? free.req : req, understood: true, note: `Eigene Vorgabe zu „${q.question}": „${answer.slice(0, 80)}" ${free.understood ? 'gelesen' : 'steht als offener Punkt im Ergebnis – BoardLab setzt sie nicht selbst um'}.` }
}
/** Pflichtfrage zu Wörtern des Wunsches, die zu keinem Baustein gehören */
/** Welche Bauteile meint eine Zahl, die niemand zuordnen konnte? */
const COUNT_KINDS: [string, RegExp, (n: number) => (r: Requirements) => Requirements][] = [
  ['Lastausgänge', /ausg|relais|last|ventil|pumpe|lampe/, n => r => ({ ...r, features: [...new Set<Feature>([...r.features, 'load'])], counts: { ...r.counts, load: n } })],
  ['Eingänge', /eing|schalter|kontakt/, n => r => ({ ...r, extras: [...new Set<Extra>([...(r.extras ?? []), 'inputs'])], counts: { ...r.counts, input: n } })],
  ['Status-LEDs', /led|leucht/, n => r => ({ ...r, features: [...new Set<Feature>([...r.features, 'led'])], counts: { ...r.counts, led: n } })],
  ['Taster', /taster|knopf|knöpf/, n => r => ({ ...r, extras: [...new Set<Extra>([...(r.extras ?? []), 'button'])], counts: { ...r.counts, button: n } })]
]
const NO_COUNT = 'nichts davon, so lassen'
export const countQuestion = (n: number, quote: string): DesignQuestion => ({
  field: 'anzahl', question: `Im Wunsch steht „${quote}", geplant ist davon weniger. Was soll ${n}-mal auf die Platine?`, options: [...COUNT_KINDS.map(([k]) => `${n} ${k}`), NO_COUNT], prio: 1,
  why: 'Sonst fehlt still ein Teil der Anschlüsse.', suggest: `${n} ${COUNT_KINDS.find(([, re]) => re.test(low(quote)))?.[0] ?? (/schranke|kontakt|melder|sensor|geber/.test(low(quote)) ? 'Eingänge' : 'Lastausgänge')}`, effects: [...COUNT_KINDS.map(() => ''), 'die Zahl bleibt unberücksichtigt']
})
export const unknownQuestion = (what: string[]): DesignQuestion => ({
  field: 'offen', prio: 1, question: `Das kann ich keinem Baustein zuordnen: ${what.slice(0, 5).join(', ')}. Wie weiter?`, why: 'Sonst fehlte es am Ende, ohne dass es jemand merkt.',
  options: ['ohne das bauen, von Hand ergänzen', STOP.text], suggest: 'ohne das bauen, von Hand ergänzen', effects: ['steht als „nicht umgesetzt" im Ergebnis, mit dem Weg von Hand', 'es wird nichts gebaut']
})
/** „fehlt im Baukasten"-Punkt, den die Antwort auf diese Frage klärt (Stichwort) */
/** Zahl oder Verteilung mit zwei Lesarten: Pflichtfrage mit Vorschlag */
export const doubtQuestion = (d: Doubt): DesignQuestion => ({ field: d.field, question: d.question, options: d.options.map(o => o.text), prio: 1, why: d.why, suggest: d.options[0].text, effects: d.options.map(() => '') })
export const solvedBy = (field: string): string | undefined => findQ(field)?.solves
/** Welche Auswahl eine Antwort in freien Worten trifft (für Tests); undefined = nicht eindeutig */
export const optionFor = (field: string, answer: string): string | undefined => { const q = findQ(field); return q && pick(q, answer)?.text }
/** Was die Antworten auf der Platine verlangen (über die Anforderungen hinaus) – je Forderung mit der Antwort als Beleg */
export function wantsFromAnswers(answers: ReadonlyMap<string, string>): Want[] {
  const out: Want[] = []
  for (const [field, a] of answers) {
    const q = findQ(field), o = q && (leavesOpen(a) && q.suggest !== undefined ? idea(q, '') : pick(q, a))
    for (const w of o?.want ?? []) if (!out.some(x => x.key === w.key)) out.push({ ...w, quote: o!.text })
  }
  return out
}
/** Was eine Antwort offenlässt (für die Abdeckung) */
export function openFromAnswers(answers: ReadonlyMap<string, string>): { field: string; what: string; hand: string }[] {
  const out: { field: string; what: string; hand: string }[] = []
  for (const [field, a] of answers) {
    if (field.startsWith('exit.')) { const e = EXIT_OPEN.find(([re]) => re.test(low(a))); if (e) out.push({ field, what: e[1] === '$1' ? /, ohne (.+)$/i.exec(a)![1] : e[1], hand: e[2] }) }
    const q = findQ(field)
    if (!q) continue
    const o = leavesOpen(a) && q.suggest !== undefined ? idea(q, '') : pick(q, a)
    // Aufgabe und Batterie in eigenen Worten sind geplant; offen bleibt nur, was darin niemand zuordnen kann
    if (!o && (field === 'zweck' || field === 'batterie.art')) {
      const p = parseRequirements(a).req
      for (const u of unheard(a, p, planDesign(p), new Map(), [], w => DEVICES.some(d => d.re.test(w))).open) out.push({ field, what: `„${u.quote}"`, hand: u.needs ? `Nötig: ${u.needs}.` : HAND_PART })
      continue
    }
    // selbst genannte Temperatur statt der üblichen des Einsatzorts
    const v = field === 'umgebung' ? ambientAnswer(a) : undefined, real = (t: string) => v ? t.replace(/\d+ °C/, `${v} °C`) : t
    if (o?.open) out.push({ field, what: real(o.open), hand: real(o.hand ?? HAND_PART) })
    else if (!o && field !== 'board' && !/Current$/.test(field) && !leavesOpen(a) && !(field === 'umgebung' && ambientAnswer(a))) out.push({ field, what: `Vorgabe „${a.slice(0, 80)}" (${q.question.replace(/\?$/, '')})`, hand: 'Von Hand prüfen und umsetzen; BoardLab wertet diese Angabe nicht aus.' })
  }
  return out
}

// ---------- Zusammenstellung ----------
/** So viele Fragen höchstens auf einmal; der Rest folgt in der nächsten Runde */
export const ASK_MAX = 4
export interface Assumption { field: string; text: string; /** andere Antworten */ options?: string[] }
export interface Briefing {
  devices: { id: DeviceId; title: string }[]
  /** Pflichtfragen dieser Runde, die wichtigste zuerst */
  questions: DesignQuestion[]
  /** weitere Pflichtfragen in der nächsten Runde */
  more: number
  /** was ohne Rückfrage angenommen wird – der Nutzer gibt die Liste einmal frei */
  assumptions: Assumption[]
  /** Anforderungen mit den Antworten, ohne die Vorschläge der prio 2 – gilt, solange Pflichtfragen offen sind */
  base: Requirements
  /** Anforderungen samt der angenommenen Vorschläge */
  req: Requirements
  /** alle wirksamen Antworten: die des Nutzers und die angenommenen (für die offenen Punkte) */
  effective: Map<string, string>
  dropped: string[]
}
/** Reihenfolge der Pflichtfragen: Sperren und Gerät vor Einzelheiten */
const RANK = ['zweck', 'mcuAlt', 'anzahl', 'exit', 'aendern', 'relais.aufgabe', 'drohne.motor', 'power', 'batterie', 'counts', 'cells', 'acSupply', 'lader', 'railCurrent', 'senseCurrent', 'motorCurrent', 'motor.strom', 'motorVoltage', 'relais', 'sensor.fuehler', 'sensor.platz', 'loadCurrent', 'led', 'switchSide']
const rank = (f: string) => { const i = RANK.findIndex(r => f === r || f.startsWith(r + '.')); return i < 0 ? RANK.length : i }

/**
 * Was ist noch zu klären? answers = Antworten des Nutzers (in req schon eingearbeitet), kept = bewusst beim nicht Baubaren
 * geblieben, auto = „entscheide selbst": Dann gelten die Vorschläge auch für Pflichtfragen (außer must) und stehen als Annahme da.
 */
/** Umgebungstemperatur über 40 °C, die jemand selbst nennt („Umgebung bis 60 °C", „auf dem Dachboden bis 55 °C"). Messbereiche und Solltemperaturen zählen nicht */
const DEG = '(\\d{2})\\s*(?:°\\s*c?|grad)(?![a-zäöüß]*\\s*(?:heiß|warm)es?\\s+wasser)', hot = (v?: string) => v && +v > 40 && +v <= 85 ? +v : undefined
export function ambientSaid(text: string): { v: number; quote: string; at: number } | undefined {
  for (const s of low(text).split(/[.;,!?\n]\s|[;\n]/)) {
    const m = new RegExp(`(?:umgebungs?|einsatz|betriebs)(?:temperatur\\w*|bedingung\\w*)?\\w*[^\\d]{0,24}(?:-?−?\\d+\\s*(?:°\\s*c?|grad)?\\s*(?:bis|…|-|–)\\s*)?${DEG}`).exec(s) ?? new RegExp(`${DEG}\\s*(?:celsius\\s*)?(?:umgebung|außentemperatur|lufttemperatur)`).exec(s)
      ?? (/mess|miss|überwach|regel|fühler|sensor|sollwert|kocht|anzeig|\bntc\b/.test(s) ? null : new RegExp(`(?:dachboden|dach|schaltschrank|schrank|motorraum|gehäuse|garage|wintergarten|gewächshaus|heizungskeller|heizraum|sauna|fahrzeug|auto|wohnmobil|halle|werkstatt)[^\\d]{0,30}(?:-?−?\\d+\\s*(?:°\\s*c?|grad)?\\s*(?:bis|…|-|–)\\s*)?${DEG}`).exec(s))
    const v = hot(m?.[1]); if (v) return { v, quote: m![0].trim(), at: low(text).indexOf(m![0].trim()) }
  }
  return undefined
}
/** höchste Temperatur in einer Antwort zum Einsatzort */
const ambientAnswer = (a: string): number | undefined => hot([...low(a).matchAll(/(\d{2})\s*(?:°\s*c?|grad)/g)].map(m => m[1]).pop())

export function briefing(req0: Requirements, known0: string[], text: string, answers: ReadonlyMap<string, string> = new Map(), o: { kept?: string[]; auto?: boolean; /** Widersprüche zwischen Satz und Funktionsliste */ ask?: readonly DesignQuestion[]; /** Fragen, die sich erübrigen */ skip?: readonly string[] } = {}): Briefing {
  const warm = answers.has('umgebung') ? undefined : ambientSaid(text), heat = (r: Requirements): Requirements => warm ? { ...r, ambient: warm.v } : r
  let req = heat(req0), own: Requirements | undefined
  const read = () => own ??= parseRequirements(text).req
  const cata = () => catalog(text, req).filter(q => !o.skip?.includes(q.field))
  const known = [...known0], effective = new Map(answers), assumptions: Assumption[] = [], dropped: string[] = []
  const asked = (f: string) => answers.has(f) || !!o.kept?.includes(f)
  const open = (): DesignQuestion[] => {
    if (stopped(o.kept ?? [], planDesign(req).blocking)) return []
    const plan = planDesign(req), out: DesignQuestion[] = [], add = (q: DesignQuestion | undefined) => { if (q && !out.some(x => x.field === q.field) && !o.kept?.includes(q.field)) out.push(q) }
    const cat = cata().filter(q => (q.prio === 1 || torn.has(q.field)) && !effective.has(q.field)
      // „piept, wenn die Truhe zu warm wird": Die Aufgabe steht da, nur fehlt ein Baustein. Das führt die Abdeckung als offenen Punkt
      && !(q.field === 'zweck' && unheard(text, req, plan, effective, [], w => DEVICES.some(d => d.re.test(w))).open.some(u => u.needs)))
    for (const q of o.ask ?? []) if (!effective.has(q.field)) add(q)
    // Grundfragen zuerst: Ihre Fassung hat mehr Antworten („Bei STM32 bleiben") als die zur Sperre
    for (const q of openQuestions(req, known)) add(dress(q, req, text))
    const settled = settledBy([...effective.keys()].filter(k => !k.startsWith('auto:')))
    // weicht eine Anzahl vom gelesenen Satz ab, hat sie schon jemand bewusst gesetzt
    const set = (d: Doubt) => d.options.some(o => (['load', 'input', 'button', 'motor', 'led'] as const).some(c => c in o.set && d.field !== 'anzahl.je' && planned(req, c) !== planned(read(), c)))
    for (const d of doubts(text, req)) if (!set(d) && !effective.has(d.field) && !(settled as Set<string>).has(d.field.slice(7)) && !effective.has('aendern') && !out.some(q => q.field === `counts.${d.field.slice(7)}`)) add(doubtQuestion(d))
    for (const b of plan.blocking) if (!cat.some(q => q.solves && req.missing?.includes(b) && missingLabel(b) === q.solves)) add(exitQuestion(req, b))
    add(railQuestion(req)); if (!plan.blocking.length) add(sizeQuestion(req, plan))
    // die Motorfragen der Drohne und ein schon gesperrter Motor: nicht doppelt fragen
    for (const q of cat) if (!(q.field === 'motorCurrent' && out.some(x => x.field === 'exit.motor'))) add(torn.has(q.field) ? { ...toQuestion(q, text), prio: 1, must: true, why: `Im Wunsch steht ${saidIn(q.field, text).map(s => `„${s.quote}"`).join(' und ')}. ${q.why}` } : toQuestion(q, text))
    // Welche Batterien? entscheidet auch über die Versorgung
    if (out.some(q => q.field === 'batterie.art')) { const i = out.findIndex(q => q.field === 'power'); if (i >= 0) out.splice(i, 1) }
    // erst klären, was die Zahl meint: Als Anlaufstrom ist der Motor vielleicht gar nicht gesperrt
    const left = out.some(q => q.field === 'motor.strom') && plan.blocking.some(b => /^Motorstrom/.test(b)) ? out.filter(q => q.field !== 'exit.motor' || plan.blocking.some(b => /^(?:Motorspannung|Motortreiber|Die Motoren sollen|\d+ Motoren)/.test(b))) : out
    return left.sort((a, b) => rank(a.field) - rank(b.field))
  }
  // „egal" steht für den Vorschlag zu diesem Wunsch: hier auflösen, damit Nachweis und offene Punkte dieselbe Antwort meinen
  for (const [k, a] of effective) { const q = findQ(k), s = q && leavesOpen(a) ? idea(q, text) : undefined; if (s) effective.set(k, s.text) }
  // Was der Wunsch schon beantwortet, wird weder gefragt noch durch den üblichen Vorschlag ersetzt; widersprechen sich zwei Stellen, muss der Nutzer entscheiden
  const torn = new Set<string>()
  for (let i = 0; i < 24; i++) {
    const hit = cata().filter(q => !asked(q.field) && !effective.has(q.field) && !torn.has(q.field)).map(q => ({ q, said: saidIn(q.field, text) })).find(x => x.said.length)
    if (!hit) break
    const { q, said } = hit, opt = q.options[said[0].option], next = opt.set ? normalizeRequirements(opt.set(req)) : req
    if (said.length > 1 || controllerInText(text) && next.mcu !== req.mcu) { torn.add(q.field); continue }
    known.push(...knownAfter(req, next, q.field)); req = next; if (opt.drop) dropped.push(opt.drop)
    effective.set(q.field, q.field === 'sensor.intervall' ? said[0].quote : opt.text)
    assumptions.push({ field: q.field, text: `${q.question} ${opt.text}${opt.effect ? ` (${opt.effect})` : ''} – aus dem Wunsch: „${said[0].quote}"`, options: q.options.filter(x => x !== opt).map(x => x.text) })
  }
  let qs = open()
  if (o.auto) for (let i = 0; i < 16; i++) {
    const q = qs.find(x => !x.must && x.suggest && !effective.has('auto:' + x.field))
    if (!q) break
    const res = catalogAnswer(req, q.field, q.suggest) ?? applyAnswerEx(req, q.field, q.suggest)
    effective.set('auto:' + q.field, q.suggest)
    if (res.understood) { known.push(...knownAfter(req, res.req, q.field)); req = res.req; effective.set(q.field, q.suggest); const drop = (res as CatalogResult).drop; if (drop) dropped.push(drop); assumptions.push({ field: q.field, text: `${q.question} ${q.suggest}${/^(?:akku\.art|led\.einspeisung)$/.test(q.field) && q.effects[q.options.indexOf(q.suggest)] ? ` – ${q.effects[q.options.indexOf(q.suggest)]}` : ''}${/^Geschätzt/.test(q.why) ? ` – ${q.why.replace(/^G/, 'g').replace(/\.$/, '')}` : ''} (von BoardLab gewählt)`, options: q.options.filter(x => x !== q.suggest).slice(0, 4) }) }
    qs = open()
  }
  for (const k of [...effective.keys()]) if (k.startsWith('auto:')) effective.delete(k)
  const base = req
  // Vorschläge der prio 2 gelten als Annahme – der Ablauf nimmt sie erst, wenn die Pflichtfragen durch sind (base)
  for (const q of cata()) if (q.prio === 2 && !asked(q.field) && !effective.has(q.field) && !torn.has(q.field) && q.suggest !== undefined) {
    const s = idea(q, text)!, next = s.set ? normalizeRequirements(s.set(req)) : req
    // ein Vorschlag darf nie selbst eine Sperre bringen (zu wenig Pins, falsche Versorgung)
    if (s.set && checkRequirements(next).filter(i => i.blocking).length > checkRequirements(req).filter(i => i.blocking).length) continue
    req = next; effective.set(q.field, s.text)
    assumptions.push({ field: q.field, text: `${q.question} ${s.text}${s.effect ? ` (${s.effect})` : ''}`, options: q.options.filter(x => x !== s).map(x => x.text) })
  }
  // Die selbst genannte Temperatur gilt vor der üblichen des Einsatzorts
  if (warm) {
    const own = (t: string) => /°C/.test(t) ? t.replace(/(?:[−-]?\d+ )?bis \d+ °C/, `bis ${warm.v} °C`) : `${t}, bis ${warm.v} °C`, a = assumptions.find(x => x.field === 'umgebung'), was = effective.get('umgebung')
    if (was) effective.set('umgebung', own(was))
    if (a) a.text = `${own(a.text)} – genannt: „${warm.quote}"`; else assumptions.push({ field: 'umgebung', text: `Umgebung bis ${warm.v} °C – genannt: „${warm.quote}"` })
  }
  return { devices: devicesOf(text, req), questions: qs.slice(0, ASK_MAX), more: Math.max(0, qs.length - ASK_MAX), assumptions, base: heat(base), req: heat(req), effective, dropped }
}

/** NTC mit einem Wert, den der Eingang nicht kennt („NTC 47k") */
const otherNtc = (text: string): string | undefined => { const m = /(?:ntcs?|thermistor\w*|heißleiter\w*)[^.;\d]{0,14}(\d+(?:[.,]\d+)?)[\s-]*k|(?<![\d.,])(\d+(?:[.,]\d+)?)[\s-]*k\s*(?:Ω|ohm)?[\s-]*(?:ntc|thermistor|heißleiter)/i.exec(text), v = m?.[1] ?? m?.[2]; return v && v !== '10' && v !== '100' ? v : undefined }
/** Feste Annahmen aus den Anforderungen, die sonst niemand sieht (Controller, Eingang, Stückzahl, Lagen) */
export function fixedAssumptions(req: Requirements, known: string[], plan: DesignPlan, effective: ReadonlyMap<string, string> = new Map()): Assumption[] {
  const k = new Set(known), out: Assumption[] = [], c = controllerById(req.mcu)
  if (c && !new RegExp(c.re, 'i').test(low(req.summary)) && !['mcu', 'mcuAlt', 'exit.mcu', 'audio.quelle'].some(f => effective.has(f))) out.push({ field: 'mcu', text: `Mikrocontroller: ${c.short} (${c.radio || 'ohne Funk'})` })
  if (req.features.includes('load') && req.relayAmps === undefined && !k.has('loadCurrent')) out.push({ field: 'loadCurrent', text: `Strom je Lastausgang: ${de(req.loadCurrent ?? 0.5)} A` })
  else if (/relais|relay/i.test(req.summary) && req.relayAmps === undefined && req.loadCurrent === 0.2) out.push({ field: 'loadCurrent', text: 'Relaisspulen: höchstens 0,2 A je Ausgang (Richtwert)' })
  for (const l of laterPart(req.summary)) out.push({ field: 'spaeter', text: `Nur der erste Ausbau ist geplant; „${l.trim()}" ist nicht vorbereitet` })
  const f = new Set(req.features), x = new Set(req.extras ?? []), many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
  const parts = [...(f.has('load') ? [req.relayAmps !== undefined ? `${req.counts.load} Relais auf der Platine (Kontakt bis ${de(req.relayAmps)} A)` : many(req.counts.load, 'Lastausgang', 'Lastausgänge')] : []), ...(f.has('motor') ? [many(req.counts.motor, 'Motor', 'Motoren')] : []), ...(req.esc ? [many(req.esc, 'ESC-Anschluss', 'ESC-Anschlüsse') + (req.esc > 1 && !motorsNamed(req.summary) ? ' (Zahl nach Bauart, nicht genannt)' : '')] : []), ...(x.has('inputs') ? [many(req.counts.input ?? 4, 'Eingang', 'Eingänge')] : []), ...(x.has('button') ? [many(req.counts.button ?? 1, 'Taster', 'Taster')] : []), ...(f.has('led') ? [many(req.counts.led, 'Status-LED', 'Status-LEDs')] : [])]
  for (const id of IO_IDS) if (x.has(id)) { const n = ioCount(req, id); parts.push(many(n, ...IO_NAMES[id]) + (id === 'estop' || k.has('counts.' + id) ? '' : ' (Zahl nicht genannt)')) }
  // immer zeigen: Hier fällt eine falsch gelesene Zahl auf, bevor gebaut wird
  if (parts.length) out.push({ field: 'anzahl', text: `Anzahl: ${parts.join(', ')}` })
  if (x.has('ana_in') && !k.has('anaRange')) out.push({ field: 'anaRange', text: `Analogeingänge: 0–${de(req.anaRange ?? 3.3)} V${(req.anaRange ?? 3.3) === 3.3 ? ', Poti oder Fühler wird von der Platine mit rund 3 V versorgt' : ''}` })
  if (x.has('ntc_in')) out.push({ field: 'ntc', text: `NTC-Fühler: ${(req.ntcR ?? 10000) / 1000} kΩ bei 25 °C${k.has('ntcR') ? '' : otherNtc(req.summary) ? ` (im Wunsch stehen ${otherNtc(req.summary)} kΩ) – damit stimmt die Temperatur nicht` : req.ntcR === 100000 ? ' (nicht genannt; bei 3D-Druckern und Heizbetten üblich)' : ' (nicht genannt) – mit einem anderen Fühler stimmt die Temperatur nicht'}` })
  if (x.has('stepper') && !(k.has('stepperType') && k.has('stepperCurrent'))) out.push({ field: 'stepperCurrent', text: `Schrittmotoren: gestecktes Treibermodul ${req.stepperType ?? 'DRV8825'}, ${de(req.stepperCurrent ?? STEPPERS[req.stepperType ?? 'DRV8825'].amps)} A je Phase` })
  if (x.has('estop')) out.push({ field: 'estop', text: 'Not-Aus: Öffner, einkanalig, keine zertifizierte Sicherheitsfunktion; nach dem Entriegeln muss die Firmware den Neustart verhindern' })
  if (x.has('pixel')) {
    const s = stripIn(req.summary), o = stripOuts(req.summary), a = ledsFor(req.counts) * PIXEL_MA / 1000
    out.push({ field: 'led.zahl', text: `${req.counts.strip ? `${req.counts.strip} LED-Streifen an eigenen Datenausgängen` : 'LED-Streifen'}: ${req.counts.pixel ? `${req.counts.pixel} LEDs${req.counts.strip ? ' zusammen' : ''}${o?.guessed ? ` (${o.per} je Streifen, „je" vermutet)` : ''}` : `Zahl nicht genannt, gerechnet mit 30 LEDs${req.counts.strip ? ' je Streifen' : ''}`}${s?.total ? ` (${s.lens ? s.lens.map(de).join(' + ') : `${s.strips > 1 ? `${s.strips} × ` : ''}${de(s.len!)}`} m mit ${s.per} je Meter${s.guessed ? ', „je Meter" vermutet' : ''}${s.eachGuessed ? ', Länge je Streifen vermutet' : ''})` : ''}, bei vollem Weiß rund ${de(a)} A an 5 V (${PIXEL_MA} mA je LED, Richtwert)${req.pixelCurrent !== undefined && a > req.pixelCurrent ? `; über die Platine höchstens ${de(req.pixelCurrent)} A` : ''}` })
  }
  if (x.has('pixel') && pixelByVolts(req.summary) && !/ws28|sk68|neopixel|adress|digital/i.test(req.summary)) out.push({ field: 'led.art', text: 'LED-Streifen: adressierbar (WS2812B oder gleich), weil 5 V und LEDs je Meter genannt sind; einfarbige Streifen haben meist 12 oder 24 V und brauchen einen Schaltausgang' })
  const probe = effective.has('sensor.fuehler') || effective.has('anzeige.fuehler') || effective.has('sensor.platz')
  if (x.has('env') && !probe && !/\bbme|klimasensor|auf der platine/i.test(req.summary)) out.push({ field: 'sensor.fuehler', text: 'Klimasensor: BME280 auf der Platine, misst Temperatur, Feuchte und Druck der Luft; durch die Eigenerwärmung etwas zu warm', options: ['Fühler mit I²C am Stecker (z. B. SHT31)', 'Temperatur am langen Kabel (DS18B20)'] })
  if (!probe && coverage(req, plan.blocks.map(b => b.block.id)).assumed?.includes(PLUG_ONLY)) out.push({ field: 'sensor.platz', text: PLUG_ONLY })
  if (req.power.source === 'battery' && !/li-?ion|li-?po|18650|21700|zelle/i.test(req.summary) && !effective.has('akku.art') && !effective.has('batterie.art') && !effective.has('sensor.zelle')) out.push({ field: 'power', text: `Akku: eine Li-Ion-Zelle (3,0–4,2 V)${f.has('motor') && req.motorVoltage === undefined ? '; der Motor läuft mit dieser Spannung' : ''}` })
  if (k.has('guess:lead') && req.power.source === 'dc') out.push({ field: 'power', text: `Batterie: ${req.power.vMax > 20 ? '24' : '12'} V Blei (${de(req.power.vMin)}–${de(req.power.vMax)} V), Spannung nicht genannt; im Fahrzeug bei laufendem Motor liegen höhere Spannungen an` })
  if (c?.id === 'stm32f103' && !/f103|blue/i.test(req.summary)) out.push({ field: 'mcu', text: 'Mikrocontroller: STM32F103C8T6 (im Wunsch steht nur „STM32")' })
  // Bauform, Speicher oder fertige Platine aus dem Wunsch, die der Baustein so nicht hat
  const said = low(req.summary)
  if (c?.id === 'stm32g431' && !/g431cb/.test(said)) out.push({ field: 'mcu', text: `Mikrocontroller: STM32G431CBT6, 48 Pins, 128 KB Flash${/g431[a-z]\w/.test(said) ? ' (im Wunsch steht eine andere Ausführung)' : ''}` })
  if (c?.id === 'esp32c6' && !/mini-?1/.test(said)) out.push({ field: 'mcu', text: `Mikrocontroller: Modul ESP32-C6-MINI-1 mit 4 MB Flash${/wroom/.test(said) ? ', nicht das größere WROOM-1' : ''}` })
  // Die Ausführungen mit Buchse (…-1U, …-02U, …-32UE) sind nicht im Baukasten: sagen, statt still die Antenne auf dem Modul zu nehmen
  // „ohne externe Antenne", „kein u.FL", „externe Antenne nicht nötig": Das ist gerade kein Wunsch danach
  const JACK = '(?:u\\.?fl|ipe?x|antennenbuchse|antennenstecker|extern\\w* antenne)(?:[- ]?(?:buchse|stecker|anschluss))?', saidJack = said.replace(new RegExp(`\\b(?:ohne|kein\\w*|nicht|without|no)\\s+(?:eine?\\w*\\s+|mit\\s+)?${JACK}(?:\\s*(?:und|oder|,)\\s*${JACK})*|${JACK}\\s+(?:(?:ist|sind|wird|werden|brauche ich|braucht es|bitte)\\s+)?(?:nicht|unnötig|überflüssig|entfällt|weglassen)`, 'g'), ' ')
  if (c?.radio && /^esp/.test(c.id) && /(?:mini|wroom)-?\s?(?:1|02|32)ue?(?![a-z0-9])|\bu\.?fl\b|\bipe?x\b|antennenbuchse|antennenstecker|extern\w* antenne|antenne extern/.test(saidJack)) out.push({ field: 'mcu.antenne', text: `Antenne: auf dem Modul ${c.name}, nicht die Ausführung mit Antennenbuchse aus dem Wunsch. Eine äußere Antenne lässt sich an diesem Modul nicht anschließen` })
  if (c?.id === 'rp2040') out.push({ field: 'mcu', text: `Mikrocontroller: RP2040 als einzelner Chip mit 16 MB Flash${/zero|xiao|feather|tiny|board|modul/.test(said) ? ', nicht als fertige Platine' : ''}` })
  if (!k.has('qty')) out.push({ field: 'qty', text: `Stückzahl: ${req.qty}` })
  out.push({ field: 'board', text: `Platine: ${req.board.w && req.board.h ? `${plan.board.w} × ${plan.board.h} mm wie gewünscht` : `etwa ${plan.board.w} × ${plan.board.h} mm (Schätzung, kein Gehäusemaß genannt)`}, ${plan.board.layers} Lagen` })
  if (req.board.frame) out.push({ field: 'rahmen', text: `Rahmen: Motoren mit ${de(req.board.frame.motor)} mm Durchmesser${req.board.frame.guessed ? ' (nicht genannt; üblich bei kleinen Glockenankermotoren 716/720)' : ''}, Loch im Halter ${de(req.board.frame.motor + MOTOR_PLAY)} mm, Arme ${ARM_WIDTH} mm breit (Richtwerte, am Muster prüfen); keine Befestigungslöcher` })
  return out
}
/** Übliches, das keine Platine unbrauchbar macht: steht gesammelt in einer Zeile */
const USUAL = new Set(['qty', 'board', 'befestigung', 'bestueckung', 'budget', 'led.sicherung', 'led.summe', 'sensor.intervall', 'sensor.laden', 'usb.daten'])
/** Felder, an denen eine falsche Annahme die Platine unbrauchbar macht – in dieser Reihenfolge */
const FIRST = ['batterie.art', 'akku.art', 'power', 'exit', 'anzahl', 'counts', 'led.zahl', 'led.einspeisung', 'led.laenge', 'motor', 'loadCurrent', 'loadVoltage', 'eingang.art', 'mcu', 'wunsch', 'sensor']
/** Annahmen nach Wichtigkeit: Entscheidendes zuerst und einzeln, Übliches in einer Sammelzeile am Ende. Die Felder bleiben über answers änderbar. */
export function orderAssumptions(list: readonly Assumption[]): Assumption[] {
  const usual = list.filter(a => USUAL.has(a.field) || a.field === 'umgebung' && /innen, trocken/.test(a.text) && !/genannt:/.test(a.text)), rest = list.filter(a => !usual.includes(a))
  const rank = (a: Assumption) => { const i = FIRST.findIndex(p => a.field === p || a.field.startsWith(p + '.') || a.field.startsWith(p) && /^(?:motor|exit)/.test(p)); return i < 0 ? FIRST.length : i }
  const short = (a: Assumption) => a.text.replace(/^[^?]*\?\s*/, '').replace(/ \(der Bau setzt sie[^)]*\)/, '')
  const seen = new Set<string>(), out = [...rest].sort((a, b) => rank(a) - rank(b)).filter(a => !seen.has(a.text) && !!seen.add(a.text))
  return usual.length ? [...out, { field: usual.map(a => a.field).join(', '), text: `Üblich: ${usual.map(short).join('; ')}` }] : out
}
/**
 * Laufzeit mit Akku, grob: Mittelwert aus Schlafstrom und Sendephasen. Alle Zahlen sind Richtwerte (Funkmodul 100 mA über
 * 3 s je Sendung, 0,1 mA Ruhestrom der ganzen Platine, 80 % nutzbare Kapazität) – ersetzt keine Messung am Muster.
 */
export function runtimeText(mAh: number, minutes: number, wish = ''): string {
  const avg = 0.1 + 100 * 3 / (minutes * 60), days = mAh * 0.8 / avg / 24
  const w = /(\d+|ein(?:e[ns]?)?|zwei|drei|halbes)\s+(jahr|monat|woche|tag)/i.exec(wish), n = w ? { halbes: 0.5, zwei: 2, drei: 3 }[low(w[1])] ?? (/^\d/.test(w[1]) ? Number(w[1]) : 1) : 0
  const want = w ? n * { jahr: 365, monat: 30, woche: 7, tag: 1 }[low(w[2]) as 'jahr'] : 0
  return `Laufzeit grob geschätzt: ${days >= 60 ? `rund ${Math.round(days / 30)} Monate` : `rund ${Math.round(days)} Tage`} mit ${mAh} mAh bei einer Sendung alle ${minutes} min (Richtwerte: 100 mA für 3 s je Sendung, 0,1 mA Ruhestrom).${want ? days >= want ? ` Das deckt die gewünschten ${w![0]} rechnerisch.` : ` Die gewünschten ${w![0]} werden damit NICHT erreicht: seltener senden oder größerer Akku.` : ''} Am Muster messen.`
}
