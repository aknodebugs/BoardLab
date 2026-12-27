// Abgleich nach dem Bau: Was gewünscht war, wird auf der fertigen Platine gesucht – an Bauteilen und Netzen, nicht am Plan. Ein falsch
// gelesener Wunsch baut sonst eine saubere, aber falsche Platine. Gezählt wird nur, was wirklich verbunden ist: Ein Lastausgang zählt, wenn
// seine Klemme an einem Schalter hängt und dessen Steuerung beim Controller ankommt. Eine Abweichung ist eine Sperre (score.ts, release.ts).
import { isSettled, type Marks } from '../quality/settled'
import { RELAYS } from './relay'
import type { Board, Footprint } from '../model'
import { netCurrents } from '../current/ampacity'
import { GND_RE } from '../netNames'
import { controllerById } from './controllers'
import { isConnector as isPlug } from './place'
import { countOrder, readOrder } from './countOrder'
import { KIND, THINGS } from './spread'
import { PIXEL_KEY, stripOuts, withoutStripOuts } from './pixels'
import { motorsNamed, rotorsOf } from './esc'
import { IO_IDS, IO_NAMES, IO_NET, ioCount, withoutIo, type IoId } from './io'
import { fixTypos, type Requirements } from './requirements'
/** Relais gibt es im Plan nur, wenn ein Baustein eins mitbringt. Sonst steht der Kontakt schon vor dem Bau als offen da und ist keine Überraschung. */
export const relayPlanned = (blocks: readonly { block: { parts: readonly { key: string; symbol: string }[] } }[]): number => blocks.reduce((n, b) => n + b.block.parts.filter(p => /^Relay:/i.test(p.symbol)).length, 0)

export type WantKey = 'ambient' | 'load' | 'motor' | 'esc' | 'input' | 'button' | 'led' | 'can' | 'rs485' | 'i2c' | 'usbserial' | 'mcu' | 'rail' | 'vin' | 'loadAmps' | 'motorAmps' | 'railAmps' | 'high' | 'charger' | 'pixel' | 'env' | 'imu' | 'oled' | 'sd' | 'relay' | 'safeoff' | 'hbridge' | 'cellguard' | 'progheader' | 'term' | 'vsense' | 'protect' | 'signal' | 'busprotect' | 'radio' | 'usbin' | 'size' | 'isense' | 'rfid' | 'io' | 'named' | 'missing' | 'weaker' | 'risk'
/** Prüfbare Forderung: n = mindestens so viele, v = Wert (V oder A), rail = Schiene in V; quote = Stelle im Wunsch, wenn sie der Wortlaut verlangt */
export interface Want { key: WantKey; n?: number; v?: number; rail?: number; id?: string; quote?: string }
export interface Deviation { key: WantKey | 'blind'; text: string; /** genau diese Forderung: Eine Freigabe trifft keine zweite derselben Art */ id: string; /** wie weit daneben (größer = schlimmer) */ marks?: Marks }

const NAME: Partial<Record<WantKey, [string, string]>> = { load: ['Lastausgang', 'Lastausgänge'], motor: ['Motoranschluss', 'Motoranschlüsse'], esc: ['ESC-Anschluss', 'ESC-Anschlüsse'], input: ['Eingang', 'Eingänge'], button: ['Taster', 'Taster'], led: ['Status-LED', 'Status-LEDs'] }
const de = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
const id = (f: Footprint) => `${f.value} ${f.lib} ${f.props.FootprintId ?? ''}`
const MCU = /RF_Module:|RaspberryPi_Pico|ATmega|ATtiny|RP2040|STM32|ESP32|ESP-?12/i
const GUARD = /USBLC|PSM712|SM712|TVS|SMAJ|SMBJ|SMF\d|PESD|SRV05|PRTR|\bESD/i
const UART = /CH34\d|CP210\d|FT23\d|CH9102|PL2303/i
/** Steckmodule (Pico) gelten beim Anordnen als Stecker, hier sind sie der Controller */
const isConnector = (f: Footprint) => isPlug(f) && !MCU.test(id(f))
const isSupply = (n: string) => GND_RE.test(n) || /^(?:\+?\d+V\d*|V(?:IN|BUS|CC|DD|BAT|MOT|SYS|S)(?:_\w+)?|V_BAT\w*|3V3|LS_VDD\w*)$/i.test(n.replace(/^\/|^\+/g, ''))
const isTest = (f: Footprint) => f.role === 'test' || /TestPoint|MountingHole|Fiducial/i.test(id(f))

/** Netze und Bauteile der Platine als Graph */
function graph(b: Board, all = false) {
  const name = (n: number) => (b.nets[n] ?? '').replace(/^\//, ''), at = new Map<number, Footprint[]>()
  // Nicht bestückt heißt nicht gebaut. Stecker bleiben: Sie werden oft selbst eingelötet (sound.ts fragt danach)
  const parts = b.footprints.filter(f => !isTest(f) && (all || !f.dnp || isConnector(f)))
  for (const f of parts) for (const n of new Set(f.pads.map(p => p.net))) if (n > 0) at.set(n, [...(at.get(n) ?? []), f])
  const nets = (f: Footprint) => [...new Set(f.pads.map(p => p.net).filter(n => n > 0))]
  /** Erreicht das Netz ein Bauteil, auf das goal zutrifft? Weiter geht es über alles außer Steckern, Controllern und Schutzdioden, nie über Versorgung oder Masse. */
  const reach = (from: number, goal: (f: Footprint) => boolean, via: (f: Footprint) => boolean = () => true): boolean => {
    const seen = new Set([from]), todo = [from]
    while (todo.length) for (const f of at.get(todo.pop()!) ?? []) {
      if (goal(f)) return true
      if (isConnector(f) || MCU.test(id(f)) || GUARD.test(id(f)) || !via(f)) continue
      for (const n of nets(f)) if (!seen.has(n) && !isSupply(name(n))) { seen.add(n); todo.push(n) }
    }
    return false
  }
  return { name, at, parts, nets, reach }
}

export interface Built { /** Relais auf der Platine, deren Kontakte frei von Versorgung und Masse an Klemmen liegen */ relay: number; safeoff: boolean; load: number; high: number; motor: number; /** Stecker für fertige Regler, deren Signal vom Controller kommt */ esc: number; input: number; button: number; led: number; /** Datenausgänge für LED-Streifen: Klemme, deren Datenleitung beim Controller ankommt */ pixel: number; can: boolean; rs485: boolean; i2c: boolean; usbserial: boolean; rails: number[]; blind: { net: string; ref: string }[] }
/** Was wirklich gebaut ist. Ohne Controller genügt es, wenn die Steuerung an einem Stecker ankommt. */
export function builtFacts(b: Board): Built {
  const g = graph(b), hasMcu = g.parts.some(f => MCU.test(id(f)))
  const ctl = (f: Footprint) => hasMcu ? MCU.test(id(f)) : isConnector(f)
  const nums = [...g.at.keys()], con = nums.filter(n => !isSupply(g.name(n)) && g.at.get(n)!.some(isConnector))
  const on = (n: number, re: RegExp) => g.at.get(n)?.some(f => re.test(id(f)) || re.test(f.ref)) ?? false
  /** Steuerung einer Schaltstufe: vom Gate oder der Basis aus, nicht über die geschaltete Leitung selbst */
  const driven = (n: number) => (g.at.get(n) ?? []).filter(f => /^(?:Q|U|K)\d/.test(f.ref) && !GUARD.test(id(f))).some(f => g.nets(f).some(m => m !== n && !isSupply(g.name(m)) && !(g.at.get(m) ?? []).some(isConnector) && g.reach(m, ctl, x => x !== f)))
  const isRelay = (f: Footprint) => /^K\d/.test(f.ref) || /Relay/i.test(f.lib)
  // Relais: Spule angesteuert, mindestens zwei Kontakte an Klemmen und keiner davon an Versorgung oder Masse
  const relays = g.parts.filter(f => isRelay(f) && g.nets(f).some(n => !isSupply(g.name(n)) && !g.at.get(n)!.some(isConnector) && g.reach(n, ctl, x => x !== f)))
  const free = (f: Footprint) => g.nets(f).filter(n => !isSupply(g.name(n)) && g.at.get(n)!.some(isConnector)).length >= 2
  const switched = con.filter(n => /^(?:M\d+_|FAN\d+_)/.test(g.name(n)) ? false : on(n, /^Q\d/) && !on(n, /^K\d/) && driven(n))
  const motors = new Set(con.filter(n => /^M\d+_/.test(g.name(n)) && driven(n)).map(n => /^M(\d+)/.exec(g.name(n))![1]))
  // High-Side: Der Schalter liegt mit einem Anschluss an der Versorgung, nicht an Masse
  const high = switched.filter(n => g.at.get(n)!.some(f => /^[QK]\d/.test(f.ref) && !g.nets(f).some(m => GND_RE.test(g.name(m)))))
  const opto = g.parts.filter(f => /LTV-?8|PC817|TLP\d|EL817|Optocoupler|SMDIP-4/i.test(id(f)) && f.pads.some(p => p.net > 0 && !isSupply(g.name(p.net)) && g.reach(p.net, isConnector, x => x !== f && !/^U\d/.test(x.ref))) && f.pads.some(p => p.net > 0 && !isSupply(g.name(p.net)) && g.reach(p.net, ctl, x => x !== f)))
  const button = g.parts.filter(f => /^SW\d/.test(f.ref) && f.pads.some(p => p.net > 0 && !isSupply(g.name(p.net)) && !/RST|RESET|BOOT|(?:^|_)(?:EN|RUN)$/i.test(g.name(p.net)) && g.reach(p.net, ctl, x => /^R\d/.test(x.ref)))).length
  const led = g.parts.filter(f => /\bLED_|LED_SMD|LED_THT/i.test(id(f)) && f.pads.some(p => p.net > 0 && !isSupply(g.name(p.net)) && g.reach(p.net, ctl, x => /^R\d/.test(x.ref)))).length
  const bus = (re: RegExp, a: RegExp, c: RegExp) => g.parts.some(f => re.test(id(f)) && [a, c].every(x => g.nets(f).some(n => x.test(g.name(n)) && g.at.get(n)!.some(isConnector))) && g.nets(f).filter(n => !isSupply(g.name(n)) && !g.at.get(n)!.some(isConnector) && g.reach(n, ctl, x => x !== f && /^R\d/.test(x.ref))).length >= 2)
  const line = (a: RegExp) => nums.some(n => a.test(g.name(n)) && g.at.get(n)!.some(ctl) && g.at.get(n)!.some(f => isConnector(f) || /BME|LSM|MPU|SHT/i.test(id(f))))
  // USB-Seriell: Datenleitungen der Buchse kommen am Controller oder an einem Wandler an, der mit dem Controller (oder einem Stecker) spricht
  const chip = g.parts.find(f => UART.test(id(f)))
  const dataAt = (re: RegExp) => nums.some(n => re.test(g.name(n)) && g.at.get(n)!.some(f => /USB/i.test(id(f)) && isConnector(f)) && g.at.get(n)!.some(f => MCU.test(id(f)) || UART.test(id(f))))
  const talks = !chip || g.nets(chip).filter(n => /RX|TX/i.test(g.name(n)) && (g.at.get(n) ?? []).some(f => f !== chip && (ctl(f) || isConnector(f)))).length >= 2
  const pico = g.parts.some(f => /RaspberryPi_Pico/i.test(id(f)))
  const rails = [5, 3.3].filter(v => nums.some(n => (v === 5 ? /^\+?5V$/ : /^\+?3V3$/).test(g.name(n)) && (g.at.get(n)?.length ?? 0) > 1))
  // Netz ohne Gegenstelle: Außer Schutzdioden und Prüfpunkten hängt nur ein einziges Bauteil daran
  // Nicht bestückte Teile sind hier Gegenstellen: Die Leitung ist da, wer sie von Hand bestückt, hat eine ganze Schaltung (sound.ts fragt danach)
  const w = graph(b, true), blind = [...w.at.keys()].filter(n => !isSupply(g.name(n)) && !/^unconnected|^NC(?:_|$)/i.test(g.name(n))).flatMap(n => {
    const real = w.at.get(n)!.filter(f => !GUARD.test(id(f)))
    return real.length === 1 && /^[A-Z]+\d/.test(real[0].ref) ? [{ net: g.name(n), ref: real[0].ref }] : []
  })
  // Aus beim Start: Vom Ausgang bis zum Controller zieht irgendwo ein Widerstand die Steuerung nach Masse
  const pulled = (n: number): boolean => {
    const seen = new Set([n]), todo = [n]
    while (todo.length) { const m = todo.pop()!; for (const f of g.at.get(m) ?? []) {
      if (m !== n && /^R\d/.test(f.ref) && g.nets(f).some(x => GND_RE.test(g.name(x)))) return true
      if (isConnector(f) || MCU.test(id(f)) || GUARD.test(id(f))) continue
      for (const x of g.nets(f)) if (!seen.has(x) && !isSupply(g.name(x))) { seen.add(x); todo.push(x) }
    } }
    return false
  }
  const relayPull = (f: Footprint) => g.nets(f).some(n => !isSupply(g.name(n)) && !g.at.get(n)!.some(isConnector) && pulled(n))
  return { relay: relays.filter(free).length, safeoff: switched.every(pulled) && relays.every(relayPull), load: switched.length + relays.length, high: high.length, motor: motors.size, esc: con.filter(n => /^ESC\d+$/.test(g.name(n)) && g.reach(n, ctl)).length, input: opto.length, button, led, pixel: con.filter(n => /LED_DATA|PIX/i.test(g.name(n)) && g.reach(n, ctl)).length, can: bus(/HVD23\d|TJA10|MCP25|ISO105|CAN/i, /CANH$/i, /CANL$/i), rs485: bus(/SP34|SP33|MAX\d*48|MAX3\d{3}|THVD|ADM2|SN65HVD[017]/i, /RS485_A$/i, /RS485_B$/i), i2c: line(/SDA/i) && line(/SCL/i), usbserial: pico || dataAt(/USB.*(?:DP|D\+)$/i) && dataAt(/USB.*(?:DM|DN|D-)$/i) && talks, rails, blind }
}

// ---------- Forderungen ----------
const WORDS: Record<string, number> = { ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, zwo: 2, beide: 2, beiden: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, zwölf: 12, zwoelf: 12, dutzend: 12, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8 }
const NOUNS: [WantKey, RegExp][] = [
  ['input', /^(?:[a-zäöü-]*eing[aä]ng(?:e|en|s)?|endschalter[n]?|endlagenschalter[n]?|optokoppler[n]?|inputs)$/],
  ['button', /^(?:taster[n]?|tasten|drucktaster[n]?|bedientaster[n]?|knöpfen?|buttons?)$/],
  ['led', /^(?:status-?|signal-?|kontroll-?|anzeige-?)?(?:leds|leuchtdioden)$/],
  ['motor', /^(?:dc-?|getriebe-?|gleichstrom-?|bürsten-?)?(?:motor|motoren|motors)$/],
  ['load', /^(?:[a-zäöü-]*(?:ausg[aä]ng(?:e|en)?|relais|ventilen?|pumpen|lüftern?|lampen|leuchten|strahlern?|schützen?|heizmatten|heizungen|steckdosen)|(?:led-?)?(?:streifen|stripes?|strips|leisten)|(?:pwm-?|dimm-?|schalt-?)?kan[aä]len?|kan[aä]l|verbrauchern?|lasten|relays|outputs|channels)$/]
]
/** Wörter, hinter denen die Zahl nicht mehr zum folgenden Hauptwort gehört */
const STOP = /^(?:und|oder|mit|für|fuer|von|vom|an|am|auf|aus|im|in|bei|nach|über|ueber|zum|zur|je|pro|per|sowie|plus|ohne|kein\w*|bis|and|with|for|at)$/
const UNIT = /^(?:-?(?:v|volt|a|ampere|amp|ma|mah|w|watt|mm|cm|m|meter|metern|lfm|khz|hz|mhz|k|kohm|ohm|lagen|lagig|layer|°c|grad|zoll|s|min|minuten|sekunden|stunden|stück|stueck|stk|x|s))$/

/** Anzahlen aus dem Wortlaut, unabhängig vom Parser gelesen: je Art die größte genannte Zahl. „je 2 A" und Spannungen zählen nicht. */
export function countsInText(text: string): Want[] {
  const out = new Map<WantKey, Want>()
  // „WS2812B, 2 Ausgänge": Das sind Datenausgänge, keine geschalteten
  if (new RegExp(PIXEL_KEY, 'i').test(text)) { const s = stripOuts(countOrder(text)); if (s) { out.set('pixel', { key: 'pixel', n: s.n, quote: countOrder(text).slice(...s.at[0]).trim() }); text = withoutStripOuts(countOrder(text)) } }
  // Satzteile einzeln; Komma in „1,5" trennt nicht
  for (const part of withoutIo(countOrder(text)).split(/[;:.!?()]\s|,(?!\d)|\n/)) {
    const t = part.split(/\s+/).map(x => x.replace(/^[„"'(]+|[.,"“”')]+$/g, '')).filter(Boolean)
    for (let i = 0; i < t.length; i++) {
      // „4x", „4-Kanal-Dimmer", „8fach"
      const glued = /^(\d{1,4})(?:x|-?fach|-?kanal)?(?:-(.+))?$/.exec(t[i]), n = WORDS[t[i]] ?? (glued ? Number(glued[1]) : NaN)
      if (!(n >= 2)) continue
      if (glued?.[2] && /^(?:v|a|w|ma|mm|volt)(?:-|$)/.test(glued[2])) continue
      const chan = /kanal/.test(t[i]) ? 'kanal' : undefined, rest = [...(chan ? [chan] : glued?.[2] ? [glued[2]] : []), ...t.slice(i + 1, i + 7)]
      if (rest[0] && UNIT.test(rest[0]) && !/^(?:x|stück|stueck|stk)$/.test(rest[0])) continue
      for (let k = 0; k < rest.length; k++) {
        const w = rest[k]
        if (STOP.test(w) || WORDS[w] !== undefined) break
        // eine Spannung dazwischen („4 24-V-Relais", „zwei 12 V Pumpen") gehört dazu, jede andere Zahl nicht
        if (/^\d/.test(w)) { const m = /^\d+(?:[.,]\d+)?-?v(?:olt)?-?(.*)$/.exec(w); if (!m && !/^v(?:olt)?$/.test(rest[k + 1] ?? '')) break; if (!m?.[1]) continue }
        const noun = w.replace(/^\d+(?:[.,]\d+)?-?v(?:olt)?-/, ''), hit = NOUNS.find(([, re]) => re.test(noun))
        if (!hit) continue
        // „144 LEDs" sind die eines Streifens, „8520 Motoren" eine Baugröße
        if (n > 32 && (hit[0] === 'led' || hit[0] === 'motor' && n >= 600)) break
        const quote = [t[i], ...t.slice(i + 1, i + 1 + k + (chan || glued?.[2] ? 0 : 1))].join(' '), was = out.get(hit[0])
        if (!/kanal$/.test(noun) || !/can|rs-?485|adc|bus/.test(part)) if (!was || n > was.n!) out.set(hit[0], { key: hit[0], n, quote })
        break
      }
    }
  }
  // Fluggerät: Die Bauart nennt die Zahl der Antriebe, auch ohne Ziffer. Unabhängig vom Plan gelesen, sonst bestätigte sich ein Lesefehler selbst.
  const rotors = rotorsOf(text)
  if (rotors !== undefined) { const n = motorsNamed(text) ?? rotors; out.set('esc', { key: 'esc', n }); if (!out.has('motor')) out.set('motor', { key: 'motor', n }) }
  return [...out.values()]
}

/** Zahl im Wortlaut, die größer ist als alles Geplante und keine Einheit trägt: wohl eine Anzahl, die niemand gelesen hat („5 Lichtschranken") */
export function strayCount(text: string, r: Requirements): { n: number; quote: string } | undefined {
  const f = new Set(r.features), x = new Set(r.extras ?? []), c = r.counts
  const max = Math.max(1, f.has('load') ? c.load : 0, f.has('motor') ? c.motor : 0, f.has('led') ? c.led : 0, x.has('button') ? c.button ?? 1 : 0, x.has('inputs') ? c.input ?? 0 : 0, x.has('pixel') ? c.strip ?? 1 : 0, ...IO_IDS.map(id => ioCount(r, id)))
  if (r.missing?.length) return undefined
  const read = readOrder(fixTypos(text).text), boxes = read.marks.map(m => (m.noun ?? '').toLowerCase()).filter(Boolean)
  // auch kleinere Zahlen, wenn sie in keiner geplanten Menge aufgehen („8 Relais und 5 Lichtschranken")
  const plan = new Set([c.load, c.motor, c.led, c.button, c.input, c.strip, ...IO_IDS.map(id => ioCount(r, id))])
  const t = read.text.split(/\s+/).map(w => w.replace(/^[„"'(]+|[.,;:!?"“”')]+$/g, ''))
  for (let i = 0; i < t.length; i++) {
    const n = WORDS[t[i].toLowerCase()] ?? (/^\d{1,2}x?$/.test(t[i]) ? parseInt(t[i], 10) : NaN), next = (t[i + 1] ?? '').toLowerCase(), prev = (t[i - 1] ?? '').toLowerCase()
    if (!(n > max && n <= 32) && !(n >= 2 && n <= max && !plan.has(n) && !new RegExp(KIND, 'i').test(next) && THINGS.test(next.replace(/[^a-zäöüß-]/g, ''))) || boxes.some(b => next.startsWith(b)) || n === c.pixel || n * (c.strip ?? 1) === c.pixel || n === r.esc || n === r.qty && /stück|stk|platinen|boards|exemplare|mal(?![a-z])/i.test(text) || n === r.board.layers && /lag(?:en|ig)|layer/i.test(text) || n === r.board.holes?.n && /loch|löch|bohr|schraub/i.test(text)) continue
    if (UNIT.test(next) || !/^[a-zäöüß]/.test(next) || STOP.test(next)) continue
    if (/^(?:v(?:dc|ac|\/)|bar(?![a-z]))|zellen?$|batterien?$|akkus?$|aaa?$|aaa?-|mignon|micro|alkali/.test(next)) continue
    // Maße, Zeiten, Versionen, Zellen, Adern und Typnummern sind keine Anzahl von Bauteilen
    if (/^(?:mal|pol|adr|adern?|bit|zell|phas|lagig|jahr|monat|woche|tag|stund|minut|sekund|prozent|euro|€|platinen|boards|stufen|polig|leiter|draht|personen|zimmer|etagen|zoll|grad|fach|port|kbit|mbit|baud|jahre|uhr|bohr|löch|loch|schraub|prüf|testpunkt|leds?\b)/.test(next) || /^(?:version|v|bis|typ|raspberry|pico|usb|esp|modell|nr|nummer|-|–|x|×)$/.test(prev) && !(prev === 'v' && /^\d/.test(t[i - 2] ?? ''))) continue
    return { n, quote: `${t[i]} ${t[i + 1]}` }
  }
  return undefined
}
/** Arten, deren Anzahl der Nutzer mit seinen Antworten festgelegt hat; für sie zählt der Wortlaut nicht mehr. */
export function settledBy(fields: Iterable<string>): Set<WantKey> {
  const out = new Set<WantKey>()
  for (const k of fields) {
    if (k === 'counts.strip' || /^exit\.fehlt.*Streifen/.test(k)) out.add('pixel')
    if (/^anzahl\.(?:pixel|strip)$/.test(k)) { out.add('pixel'); continue }
    if (/^anzahl\.(?:load|input|button|motor|led)$/.test(k)) { out.add(k.slice(7) as WantKey); continue }
    if (k === 'aendern' || /^anzahl(?:\.|$)/.test(k)) for (const x of ['load', 'motor', 'esc', 'led', 'button', 'input'] as const) out.add(x)
    else if (/^counts\./.test(k)) out.add(k.slice(7) as WantKey)
    else if (/^(?:relais\.(?:aufgabe|last)|exit\.last)/.test(k)) out.add('load')
    else if (/^(?:drohne\.motor|exit\.motor)/.test(k)) { out.add('motor'); out.add('load') }
    else if (/^exit\.fehlt/.test(k)) for (const [re, x] of [[/taster/i, 'button'], [/eing/i, 'input'], [/led/i, 'led'], [/last|ausg/i, 'load'], [/motor/i, 'motor']] as [RegExp, WantKey][]) if (re.test(k)) out.add(x)
    if (k.startsWith('exit.mcu')) for (const x of ['load', 'motor', 'led', 'button', 'input'] as const) out.add(x)
  }
  return out
}

/** Prüfbare Forderungen aus den freigegebenen Anforderungen. text: was der Wortlaut an Anzahlen verlangt (nur, wo der Nutzer nichts anderes geantwortet hat). */
export function wantsOf(r: Requirements, fromText: Want[] = [], fromAnswers: Want[] = []): Want[] {
  const f = new Set(r.features), x = new Set(r.extras ?? []), out: Want[] = [], add = (w: Want) => out.push(w)
  const c = controllerById(r.mcu), nom = (r.power.vMin + r.power.vMax) / 2
  if (c?.available) add({ key: 'mcu', id: c.id })
  if (f.has('load')) { add({ key: 'load', n: r.counts.load }); if (r.switchSide === 'high' && r.relayAmps === undefined) add({ key: 'high', n: r.counts.load }); if (r.loadCurrent && r.relayAmps === undefined) add({ key: 'loadAmps', v: r.loadCurrent }) }
  if (f.has('motor')) { add({ key: 'motor', n: r.counts.motor }); if (r.motorCurrent) add({ key: 'motorAmps', v: r.motorCurrent }) }
  if (r.esc) add({ key: 'esc', n: r.esc })
  if (f.has('led')) add({ key: 'led', n: r.counts.led })
  if (x.has('button')) add({ key: 'button', n: r.counts.button ?? 1 })
  if (x.has('inputs')) add({ key: 'input', n: r.counts.input ?? 4 })
  for (const [k, w] of [['can', 'can'], ['rs485', 'rs485'], ['i2c', 'i2c'], ['usb-serial', 'usbserial']] as const) if (f.has(k)) add({ key: w })
  if (f.has('lipo') || r.power.source === 'battery') add({ key: 'charger' })
  if (x.has('pixel')) add({ key: 'pixel', ...((r.counts.strip ?? 1) > 1 ? { n: r.counts.strip } : {}) })
  for (const k of ['env', 'imu', 'oled', 'sd'] as const) if (x.has(k)) add({ key: k })
  if (!c) for (const v of r.rails) if (v === 5 || !f.has('usb-serial') && v === 3.3) add({ key: 'rail', rail: v })
  if (r.railCurrent && !c) add({ key: 'railAmps', v: r.railCurrent, rail: r.rails.includes(5) ? 5 : 3.3 })
  if (f.has('load') && r.relayAmps !== undefined) add({ key: 'relay', n: r.counts.load, v: r.relayAmps })
  for (const k of ['vsense', 'protect', 'signal', 'isense', 'rfid'] as const) if (x.has(k)) add({ key: k })
  for (const k of IO_IDS) if (x.has(k)) add({ key: 'io', id: k, n: ioCount(r, k), ...(k === 'ntc_in' ? { v: r.ntcOhm ?? r.ntcR ?? 10000 } : {}) })
  if (x.has('busprotect') && (f.has('can') || f.has('rs485'))) add({ key: 'busprotect' })
  if (f.has('wifi') && c) add({ key: 'radio' })
  if (r.power.source !== 'dc') add({ key: 'usbin' })
  if (r.board.w && r.board.h) add({ key: 'size', n: r.board.w, v: r.board.h })
  if (r.power.source === 'dc') add({ key: 'vin', v: nom })
  if (r.ambient !== undefined) add({ key: 'ambient', v: r.ambient })
  for (const w of fromText) {
    if (w.key === 'led' && w.n === r.counts.pixel) continue
    // Regler und Motorstufen schließen sich aus; die Zahl nach Bauart (ohne Zitat) gilt nur, wo Motoren gebaut werden
    if (w.key === 'esc' ? !r.esc : w.key === 'motor' && (!!r.esc || !w.quote && !f.has('motor'))) continue
    const own = out.find(o => o.key === w.key); if (!own) add(w); else if ((own.n ?? 0) < w.n!) { own.n = w.n; own.quote = w.quote } }
  for (const w of fromAnswers) if (!out.some(o => o.key === w.key)) add(w)
  return out
}

/** Vergleich Wunsch gegen Platine. Leere Liste: alles Prüfbare gefunden. */
export function deviations(b: Board, wants: readonly Want[]): Deviation[] {
  if (!wants.length) return []
  const got = builtFacts(b), g = graph(b), out: Deviation[] = [], has = (re: RegExp) => g.parts.some(f => re.test(id(f)))
  const amps = netCurrents(b), ampsOn = (re: RegExp) => b.nets.flatMap((n, i) => re.test(n.replace(/^\//, '')) && amps.has(i) ? [amps.get(i)!.current] : [])
  const said = (w: Want) => w.quote ? ` („${w.quote}")` : ''
  for (const w of wants) {
    const same = w.key === 'named' || w.key === 'missing' || w.key === 'weaker' || w.key === 'risk'
    const no = (text: string, off?: number) => out.push({ key: w.key, text, id: same ? text.replace(/^(?:Es fehlt|Genannt, aber nicht erfüllt): /, '') : ['Forderung', w.key, w.id, w.rail, w.n, w.v].filter(x => x !== undefined).join(' '), ...(off !== undefined ? { marks: { off } } : {}) })
    switch (w.key) {
      case 'load': case 'motor': case 'esc': case 'input': case 'button': case 'led': {
        const k = got[w.key], n = w.n ?? 1, [one, many] = NAME[w.key]!
        if (k < n) no(`${n} ${n === 1 ? one : many} gewünscht${said(w)}, ${k} gebaut`, n - k)
        // mehr als bestellt: Anzeigen und Taster darf der Entwurf ergänzen, geschaltete Ausgänge nicht
        else if (k > n && (w.key === 'load' || w.key === 'motor' || w.key === 'esc')) no(`${n} ${n === 1 ? one : many} gewünscht${said(w)}, ${k} gebaut`, k - n)
        break
      }
      case 'high': if (got.high < (w.n ?? 1)) no(`Plus soll geschaltet werden, nur ${got.high} von ${w.n} Ausgängen schalten Plus`, w.n! - got.high); break
      case 'can': if (!got.can) no('CAN-Bus gewünscht, aber kein Transceiver zwischen Klemme und Controller'); break
      case 'rs485': if (!got.rs485) no('RS-485 gewünscht, aber kein Transceiver zwischen Klemme und Controller'); break
      case 'i2c': if (!got.i2c) no('I²C gewünscht, aber SDA oder SCL führt nicht vom Controller zu einem Anschluss oder Sensor'); break
      case 'usbserial': if (!got.usbserial) no('USB-Seriell gewünscht, aber die Datenleitungen der USB-Buchse kommen nicht beim Controller an'); break
      case 'mcu': { const c = controllerById(w.id), re = c && { esp32s3: /ESP32-S3/i, esp32c3: /ESP32-C3/i, esp32wroom32: /ESP32-WROOM-32/i, esp8266: /ESP-?12/i, atmega328: /ATmega328/i, stm32f103: /STM32F103/i, pico: /Pico/i, picow: /Pico/i }[c.id as string]; if (re && !has(re)) no(`${c!.short} gewünscht, nicht auf der Platine`); break }
      case 'named': no(`Genannt, aber nicht erfüllt: ${w.id}`); break   // beim Bau am Plan festgestellt; weg erst durch neuen Bau oder Freigabe
      case 'missing': no(`Es fehlt: ${w.id}`); break   // Hauptfunktion ohne Baustein (functions.ts), weg erst durch neuen Bau oder Freigabe
      case 'weaker': case 'risk': no(w.id ?? ''); break   // bewusst schwächer gewählt bzw. Gefahr aus dem Plan (hazards.ts): sperrt nicht, hält aber „bestellfertig" auf
      case 'ambient': break   // Umgebungstemperatur der Rechnungen (review/derating.ts), keine Forderung an ein Bauteil
      case 'size': break   // das Maß vergleicht wish.ts; hier merkt es sich die Platine, damit niemand sie kleiner vorschlägt
      case 'relay': if (got.relay < (w.n ?? 1)) no(`${w.n} Relais mit potentialfreiem Kontakt gewünscht, ${got.relay} auf der Platine`, w.n! - got.relay); else if (w.v) { const weak = g.parts.filter(f => /^K\d/.test(f.ref) && (RELAYS.find(t => t.coils.some(c => c.value === f.value))?.amps ?? Infinity) < w.v!); if (weak.length) no(`Kontakte bis ${de(w.v)} A gewünscht, ${weak.map(f => f.ref).join(', ')} schafft weniger`) } break
      case 'safeoff': if (!got.safeoff) no('Ausgänge sollen beim Start aus sein, an der Steuerleitung fehlt der Widerstand nach Masse'); break
      case 'hbridge': { const n = new Set(b.nets.map(x => /^\/?M(\d+)_OUT2$/.exec(x)?.[1]).filter(Boolean)).size; if (n < Math.max(1, got.motor)) no('Beide Drehrichtungen gewünscht, der Motor hängt aber nicht an einer H-Brücke'); break }
      case 'cellguard': if (!has(/DW01|AP9101|BQ297|S-8261|FS312/i)) no('Zellenschutz auf der Platine gewünscht, fehlt'); break
      case 'progheader': if (!g.parts.some(f => isConnector(f) && [/TX/i, /RX/i].every(x => g.nets(f).some(n => x.test(g.name(n)))))) no('Stiftleiste zum Programmieren gewünscht, fehlt'); break
      case 'term': if (!g.parts.some(f => /^JP\d/.test(f.ref) && g.nets(f).some(n => /TERM|CANH|CANL|RS485_[AB]/i.test(g.name(n))))) no('Zuschaltbarer Busabschluss gewünscht, fehlt'); break
      case 'vsense': if (![...g.at].some(([n, fs]) => /SENSE$/i.test(g.name(n)) && fs.some(f => MCU.test(id(f))) && fs.some(f => /^R\d/.test(f.ref)))) no('Spannungsmessung gewünscht, kein Teiler am Controller'); break
      case 'protect': if (!g.parts.some(f => /SMAJ|SMBJ|SMCJ|TVS|SMF\d/i.test(id(f)) && g.nets(f).some(n => isSupply(g.name(n)) && !GND_RE.test(g.name(n))))) no('Eingangsschutz gewünscht, keine Schutzdiode an der Versorgung'); break
      case 'isense': if (!g.parts.some(f => /^INA2\d\d/i.test(f.value) && g.nets(f).some(n => /SDA/i.test(g.name(n)) && g.at.get(n)!.some(x => MCU.test(id(x)))))) no('Strommessung gewünscht, kein Messbaustein am I²C-Bus des Controllers'); break
      case 'rfid': if (![...g.at.keys()].some(n => /^RFID_/i.test(g.name(n)) && g.at.get(n)!.some(isConnector) && g.at.get(n)!.some(f => MCU.test(id(f))))) no('Anschluss für das RFID-Lesemodul gewünscht, fehlt'); break
      case 'io': { const k = w.id as IoId, have = [...g.at.keys()].filter(n => IO_NET[k].test(g.name(n)) && g.at.get(n)!.some(f => MCU.test(id(f)))).length; if (have < (w.n ?? 1)) no(`${w.n ?? 1} ${IO_NAMES[k][(w.n ?? 1) === 1 ? 0 : 1]} gewünscht, ${have} gebaut`, (w.n ?? 1) - have); break }
      case 'signal': if (![...g.at.keys()].some(n => /FREQ_IN/i.test(g.name(n)) && g.at.get(n)!.some(f => MCU.test(id(f))))) no('Signaleingang gewünscht, fehlt'); break
      case 'busprotect': if (!g.parts.some(f => GUARD.test(id(f)) && g.nets(f).some(n => /CANH|RS485_A/i.test(g.name(n))))) no('Busschutz gewünscht, fehlt'); break
      case 'radio': if (!has(/ESP32|ESP-?12|Pico_?W/i)) no('Funk gewünscht, der Controller hat keinen'); break
      case 'usbin': if (!has(/RaspberryPi_Pico/i) && !g.parts.some(f => isConnector(f) && /USB/i.test(id(f)) && g.nets(f).some(n => /^VBUS/i.test(g.name(n))))) no('USB-Versorgung gewünscht, keine USB-Buchse mit VBUS'); break
      case 'charger': if (!has(/BQ24|MCP738|TP405/i)) no('Akkubetrieb gewünscht, aber kein Laderegler auf der Platine'); break
      case 'pixel': { const n = w.n ?? 1; if (got.pixel < n) no(n === 1 ? 'Anschluss für adressierbare LEDs fehlt' : `${n} Datenausgänge für LED-Streifen gewünscht${said(w)}, ${got.pixel} gebaut`, n - got.pixel); break }
      case 'env': if (!has(/BM[EP]\d|SHT\d/i)) no('Klimasensor fehlt'); break
      case 'imu': if (!has(/LSM6|MPU|ICM|QMI/i)) no('Lagesensor fehlt'); break
      case 'oled': if (!g.parts.some(f => isConnector(f) && [/SDA/i, /SCL/i].every(x => g.nets(f).some(n => x.test(g.name(n)))))) no('Anschluss für die Anzeige fehlt'); break
      case 'sd': if (!has(/microSD|SD_|Card/i)) no('Kartenhalter fehlt'); break
      case 'rail': if (!got.rails.includes(w.rail!)) no(`${de(w.rail!)}-V-Ausgang gewünscht, die Schiene fehlt`); break
      case 'vin': { const v = Object.entries(b.netVolts ?? {}).filter(([n]) => /VIN/.test(n)).map(([, x]) => x); if (v.length && !v.some(x => w.v! >= x.min - 0.3 && w.v! <= x.max + 0.3)) no(`Eingang ${de(w.v!)} V gewünscht, ausgelegt für ${de(v[0].min)}–${de(v[0].max)} V`, Math.max(v[0].min - w.v!, w.v! - v[0].max)); break }
      case 'loadAmps': case 'motorAmps': case 'railAmps': {
        const a = ampsOn(w.key === 'loadAmps' ? /^LOAD\d+_[NP]$/ : w.key === 'motorAmps' ? /^M\d+_(?:OUT\d|N)$/ : w.rail === 5 ? /^\+?5V$/ : /^\+?3V3$/)
        const what = w.key === 'loadAmps' ? 'je Lastausgang' : w.key === 'motorAmps' ? 'je Motor' : `an ${de(w.rail!)} V`
        if (a.length && Math.min(...a) < w.v! - 0.011) no(`${de(w.v!)} A ${what} gewünscht, ausgelegt für ${de(Math.min(...a))} A`, w.v! / Math.max(1e-3, Math.min(...a)))
        else if (!a.length && w.v! >= 0.5) no(`${de(w.v!)} A ${what} gewünscht, dafür ist kein Strom angesetzt`)
      }
    }
  }
  // Leitungen ohne Gegenstelle. Bei einer USB-Buchse, die nur Strom liefert, ist das Absicht – dann steht es als Annahme im Entwurf.
  const powerOnly = !wants.some(w => w.key === 'usbserial')
  const blind = got.blind.filter(x => !(powerOnly && /USB.*(?:D[PMN]|D[+-])$/i.test(x.net)))
  if (blind.length) out.push({ key: 'blind', id: 'blind', text: `Leitung ohne Gegenstelle: ${blind.slice(0, 6).map(x => `${x.net} (nur ${x.ref})`).join(', ')}` })
  return out
}
/** Abweichungen, die nicht sperren, sondern eine Entscheidung mit Begründung brauchen */
export const isSoft = (d: Pick<Deviation, 'key'>): boolean => d.key === 'weaker' || d.key === 'risk'
/** Abweichungen einer aus einem Wunsch gebauten Platine, ohne die mit Begründung freigegebenen; ohne hinterlegte Forderungen undefined (nicht geprüft) */
export const wishDeviations = (b: Board): Deviation[] | undefined => b.design?.want?.length ? deviations(b, b.design.want).filter(d => d.key === 'blind' || !isSettled(b.settled, d.id, d.marks)) : undefined
/** Datenleitungen einer Buchse, die am Schutzbaustein enden (für den Hinweis „liefert nur Strom") */
export const usbPowerOnly = (b: Board): boolean => builtFacts(b).blind.some(x => /USB.*(?:D[PMN]|D[+-])$/i.test(x.net))
