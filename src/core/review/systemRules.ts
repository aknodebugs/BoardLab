// Kommt man an den Controller heran, und erreicht das Funksignal die Antenne? Regeln, die ohne Simulation nur aus Pinnamen, Typ und Netzliste folgen:
// Programmierweg und Reset bekannter Controller, Dämpfungswiderstand am Quarz, HF-Weg getrennt für Senden und Empfangen, Versorgung der HF-Verstärker
// über Drosseln, Baugröße im Wert gegen den Footprint, Stützkapazität der Motortreiber. Was nicht sicher erkennbar ist, steht unter „nicht geprüft".
import { isPin, type Footprint, type Pad } from '../model'
import { espChip, ESP_RULES, espText, MCU_SPECS, mcuSpec, moduleTable, pinIs, srcText } from '../parts/mcuPins'
import { NOT_READ } from '../parts/origin'
import { ohmOf } from '../parts/resolve'
import { prefix, show, type LimitCtx } from './derating'
import { DEVBOARD, gpioOf } from './esp32'
import { pinNames } from './strapping'
import { cap, READY_MODULE, tools, type ValueCtx } from './valueRules'

// ---------------------------------------------------------------- Tabellen
/** Teile, an denen man eine Leitung erreicht oder schaltet: Stecker, Testpunkte, Taster, Brücken */
const REACH = /^(J|P|CN|CON|H|TP|USB|SW|S|BTN|KEY|TA|JP|SB|SJ|DBG|MP)$/
/** Serienwiderstand (Ω), hinter dem ein Taster oder Stecker noch zählt */
const SERIES = 1000
/** Anschlüsse, über die der eingebaute Bootloader der STM32 je nach Reihe spricht (USART1, USART2, USB). Quelle: ST AN2606, nicht nachgelesen */
const BOOT_LINES = [[/^PA9$/, /^PA10$/], [/^PA2$/, /^PA3$/], [/^PA14$/, /^PA15$/], [/^PB6$/, /^PB7$/], [/^PB10$/, /^PB11$/], [/^PC10$/, /^PC11$/], [/^PA11$/, /^PA12$/]]
/** ESP32-Chips mit eingebautem USB-Seriell-JTAG: programmieren und zurücksetzen über USB, ohne Taster */
const USB_JTAG = /^esp32(s3|c3|c6|h2|p4)$/
const ESP_SRC = `Espressif, ESP Hardware Design Guidelines, „Schematic Checklist" (UART, Strapping Pins, USB): ${NOT_READ}`

/** Reihenwiderstand in der Quarzleitung, den der Hersteller in seiner Referenzschaltung vorsieht */
const DAMP: { re: RegExp; pin: RegExp; ohm: number; src: string }[] = [
  { re: /RP2040/, pin: /^XOUT$/, ohm: 1000, src: srcText(MCU_SPECS.find(m => m.id === 'rp2040')!.crystal!.src) },
  { re: /RP235[04]/, pin: /^XOUT$/, ohm: 1000, src: `Raspberry Pi „Hardware design with RP2350", Quarzoszillator: ${NOT_READ}` }
]

/** Funkbausteine: Sende- und Empfangsanschlüsse; beide gleich = ein Anschluss für beide Richtungen */
interface Radio { re: RegExp; tx?: RegExp; rx?: RegExp; /** Versorgungsausgang der Sendestufe, der über eine Drossel an den Sendeausgang gehört */ choke?: RegExp }
const RADIO: Radio[] = [
  { re: /SX126[128]|LLCC68/, tx: /^RFO$/, rx: /^RFI_?[NP]$/, choke: /^VR_?PA$/ }, { re: /SX127[2-9]/, tx: /^(RFO(_?[LH]F)?|PA_?BOOST)$/, rx: /^RFI(_?[LH]F)?$/ },
  { re: /STM32WL/, tx: /^RFO_?[LH]P$/, rx: /^RFI_?[NP]$/ }, { re: /SX128\d/, tx: /^RFIO$/, rx: /^RFIO$/ }, { re: /CC1101|CC1[23]\d\d|CC2[56]\d\d/, tx: /^RF_?[PN]$/, rx: /^RF_?[PN]$/ },
  { re: /NRF52|NRF24/, tx: /^ANT[12]?$/, rx: /^ANT[12]?$/ }, { re: /RFM\d\d|RA-0\d|E22-|E32-/, tx: /^ANT(ENNA)?$/, rx: /^ANT(ENNA)?$/ },
  { re: /GNSS|(?<![A-Z])GPS|(?<![A-Z])(MAX|NEO|ZED|ZOE)-?(M[678](?!\d)|M10|F\d[PTRH])|ATGM3|(?<![A-Z])L[78][06]\d?(?!\d)|UBX-?M/, rx: /^RF_?IN$/ }
]
const RADIO_SRC = 'Netzliste und Pinnamen; Verstärker leiten nur vom Eingang zum Ausgang'
/** Verstärker, die nur in eine Richtung arbeiten: genau ein Eingang, ein Ausgang und ein Name, der ihn verrät */
const AMP = /(?<![A-Z])LNA(?![A-Z])|LOW.?NOISE.?AMP|POWER.?AMP|RF.?AMP|(?<![A-Z0-9])(BG[AU]\d|MAX26\d\d|SPF5\d{3}|SKY6[57]\d{3}|PSA\d?-|PMA\d?-|GALI|ERA-\d|MAR-\d|TQP\d|QP[LA]\d{4}|RFPA\d|SB[AB]\d{4}|GRF\d{4}|MGA-?\d)/
const AMP_IN = /^(RF_?IN(PUT)?|IN(PUT)?|AI|RFI)$/, AMP_OUT = /^(RF_?OUT(PUT)?(\/V(CC|DD))?|OUT(PUT)?|AO|RFO)$/
const SWITCH = /PE4\d{3,4}|SKY13\d{3}|BGS1\d|AS1[678]\d-|RFSW|RTC66\d\d|UPG2\d{3}|MXD8\d{3}|HMC(190|349|544|849)|RF.?SWITCH|SPDT/, COMMON = /^(RF_?C(OM(MON)?)?|COM|ANT(ENNA)?|RF_?IN)$/
/** Frontend mit eigenen Anschlüssen für Senden, Empfangen und Antenne: beide Richtungen */
const FRONT = /SKY66\d{3}|RFX24\d\d|SE24\d\d|CC2592|CC1190|(?<![A-Z])FEM(?![A-Z])/
/** Steuer- und Versorgungspins an HF-Schaltern und Frontends */
const CONTROL = /^(V|V\d|VC\d?|VCTL\d?|VCTRL\d?|CTRL?\w*|CTL\d?|C?EN\w*|V(DD|CC|BAT)\d?|SEL\w*|MODE|CPS|CSD|CTX|[TR]XEN|LS|N?SHDN?)$/
const FILTER = /SAW|BAW|BALUN|FILTER|DIPLEX|DUPLEX|LFB\d|BFCN|LFCN|DEA\d|B39\d{3}|COUPLER/i
const ANTENNA = /(^|[^A-Z])ANT(ENNA|ENNE|\d|[^A-Z]|$)|ANTENNE|(?<![A-Z])SMA(?![A-Z])|U\.?FL|I-?PE?X|MMCX|MCX|BNC|HFL|COAX|KH-SMA/i

/** Vorsatz des Werts und Baugröße: Quarze nach Länge und Breite in Zehntelmillimetern, Chipteile nach Zoll */
const XTAL_SIZE = /(?<!\d)(1008|1210|1610|1612|2012|2016|2520|3215|3225|4025|5032|6035|7050|8045)(?!\d)/g, CHIP = /^(0201|0402|0603|0805|1206|1210|1812|2010|2512)$/, CHIP_FP = /(?<!\d)(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?!\d)/

/** Stützkapazität an der Motorversorgung (F): übliche Werte der Referenzschaltungen, Richtwerte */
const MOTOR: { re: RegExp; farad: number }[] = [{ re: /DRV8833|TB6612/, farad: 10e-6 }, { re: /DRV88(7\d|25)|DRV8[34]\d{2}|A4988|TMC2[12]\d\d|TMC5\d{3}|VNH\d|L298|BTS79\d\d/, farad: 47e-6 }]
const MOTOR_PIN = /^(VM[AB]?\d?|VMOT|VBB\d?|VS|PVDD\d?|VPWR)$/
/** Gemeldet wird erst unter diesem Anteil des üblichen Werts: Dann stimmt die Größenordnung nicht */
const MOTOR_MIN = 0.1

export function systemRules(x: ValueCtx): void {
  const { limits: c, add, open, isEsd } = x, T = tools(c), { text, role, isR, isC, isConn, isQ, at, resAt, capsAt, reach, rail } = T
  /** Pinname zum Anzeigen, wie er in der Datei steht; role() ist ohne Unterstriche */
  const label = (f: Footprint, p: Pad) => p.pin || role(f, p)
  const pads = (f: Footprint, name: (p: Pad) => string, re: RegExp) => f.pads.filter(p => isPin(p) && pinIs(name(p), re))
  const isXtal = (f: Footprint) => /^crystal/.test(c.pk(f).kind) || /^(Y|XTAL)$/.test(prefix(f)) || /crystal|quarz/i.test(f.lib)
  /** Netze an nicht bestückten Steckern und Testpunkten: Ihre Lötflächen sind trotzdem da */
  const bare = new Set(c.board.footprints.filter(f => f.dnp && (REACH.test(prefix(f)) || isConn(f) && !isXtal(f)) && !/^(SW|S|BTN|KEY|TA)$/.test(prefix(f))).flatMap(f => f.pads.filter(isPin).map(p => p.net)))
  /** Leitung an Stecker, Testpunkt oder Taster, auch hinter Serienwiderstand, Drossel oder Schutzbaustein; act = ein anderer Baustein oder Transistor zählt auch */
  const touch = (f: Footprint, n: number, act = false): boolean => {
    if (!n) return false
    const nets = [n], done = new Set<Footprint>()
    for (const m of nets) if (bare.has(m)) return true; else for (const g of at(m)) {
      if (g === f || done.has(g)) continue
      done.add(g)
      if (REACH.test(prefix(g)) || isConn(g) && !isXtal(g)) return true
      if (act && (isQ(g) || c.isIC(g) && !isEsd(g))) return true
      if (isR(g) && (ohmOf(g) ?? 0) <= SERIES || /^(L|FB|FL|T|D)$/.test(prefix(g)) || isEsd(g)) for (const k of c.far(g, m)) if (!c.gnd(k) && c.v(k) === undefined && !nets.includes(k)) nets.push(k)
    }
    return false
  }

  access()
  damping()
  radio()
  sizes()
  motors()

  // ---------------------------------------------------------------- Zugang zum Controller
  function access() {
    for (const f of c.parts) {
      if (REACH.test(prefix(f)) || c.pk(f).kind === 'module' && f.pads.some(p => p.type === 'thru') || DEVBOARD.test(espText(f)) || READY_MODULE.test(`${f.value} ${f.lib.split(':').pop()}`)) continue
      const chip = espChip(f), m = chip ? undefined : mcuSpec(f); if (!chip && !(m && /^(rp2|stm32|nrf52)/.test(m.id)) || c.nets(f).length < 4) continue
      const what = 'Programmierweg des Controllers', tell = (title: string, detail: string, src: string) => add('warn', 'mcu-access', `${f.ref} (${f.value}): ${title}`, `${detail} Ein Testpunkt je Leitung genügt. Wird der Chip vor dem Bestücken programmiert und nie wieder, den Punkt mit Begründung freigeben.`, src, [f.ref], f.at)
      const reset = (p: Pad | undefined, name: string, src: string) => { if (p && !touch(f, p.net, true)) add('info', 'mcu-access', `${f.ref}: ${name} ist von außen nicht erreichbar`, `An ${name} (Pin ${p.num}) hängt weder Taster noch Testpunkt, Stecker oder ein anderer Baustein. Neu starten lässt sich der Controller nur durch Aus- und Einschalten.`, src, [f.ref], p.at) }
      if (chip) {
        const R = ESP_RULES[chip], tab = c.roles(f).size ? undefined : moduleTable(f), name = (p: Pad) => role(f, p) || tab?.[+p.num - 1] || '', gpio = (g: number | 'EN') => f.pads.find(p => isPin(p) && gpioOf(name(p), chip) === g), ok = (g: number, act = false) => { const p = gpio(g); return !!p && touch(f, p.net, act) }
        if (!gpio('EN')) { open.push({ what, why: 'Pinnamen fehlen', ref: f.ref }); continue }
        const jtag = USB_JTAG.test(chip) && !!R.usb && R.usb.every(g => ok(g)); if (jtag) continue
        const boot = R.strap[0] ? 0 : R.strap[9] ? 9 : 35, uart = R.uart.every(g => ok(g, true)), otg = chip === 'esp32s2' && R.usb!.every(g => ok(g)), key = ok(boot, true)
        if (!key || !uart && !otg) tell(!key && !uart && !otg ? 'kein Weg zum Programmieren' : key ? 'keine Leitung zum Programmieren' : `Boot-Pin IO${boot} nicht erreichbar`, `${key ? '' : `IO${boot} muss beim Einschalten Low sein, damit der ${R.name} neue Software annimmt; daran hängt kein Taster, Testpunkt oder Stecker. `}${uart || otg ? '' : `TXD (IO${R.uart[0]}) und RXD (IO${R.uart[1]})${R.usb ? ' oder USB' : ''} führen zu keinem Stecker, Testpunkt oder USB-Wandler. `}${USB_JTAG.test(chip) ? `Alternativ genügt der eingebaute USB-Anschluss (IO${R.usb![0]}, IO${R.usb![1]}).` : ''}`, ESP_SRC)
        reset(gpio('EN'), 'EN', ESP_SRC)
        continue
      }
      const nm = pinNames(c, f, m!); if (typeof nm === 'string') { open.push({ what, why: nm, ref: f.ref }); continue }
      const name = (p: Pad) => nm.names.get(p.num) ?? '', one = (re: RegExp) => pads(f, name, re)[0], src = srcText(m!.prog.src), swd = m!.prog.pins.map(one); if (swd.some(p => !p)) { open.push({ what, why: 'Debug-Pins nicht gefunden', ref: f.ref }); continue }
      const debug = swd.every(p => touch(f, p!.net)), chipOn = swd.every(p => touch(f, p!.net, true)), pins = swd.map(p => name(p!)).join(' und '), rp = /^rp2/.test(m!.id), boot = rp ? one(/^QSPI_?(SS|CS)(_?N)?$/) : /^stm32/.test(m!.id) ? one(m!.start[0]?.pin ?? /^BOOT0$/) : undefined, key = !!boot && touch(f, boot.net, !rp)
      const usb = !rp || pads(f, name, /^USB_?D[PM+-]$/).length > 1 && pads(f, name, /^USB_?D[PM+-]$/).every(p => touch(f, p.net, true))
      // Ein anderer Baustein an beiden Debug-Leitungen kann der Programmierer sein; sicher ist das nicht
      if (!debug && !(key && usb) && chipOn) open.push({ what, why: `${pins} führen nur zu einem anderen Baustein`, ref: f.ref })
      else if (!debug && key && !rp && !BOOT_LINES.some(l => { const q = l.map(one); return q.every(p => p && touch(f, p.net, true)) })) open.push({ what, why: 'BOOT0 ist erreichbar, eine Leitung für den eingebauten Bootloader nicht gefunden', ref: f.ref })
      else if (!debug && !(key && usb)) tell(`${pins} auf keinem Stecker oder Testpunkt`, rp ? `Auch der Weg über USB ist versperrt: ${key ? 'Die USB-Leitungen führen zu keinem Stecker.' : 'An QSPI_SS hängt kein BOOTSEL-Taster. Mit leerem Flash startet der USB-Bootloader von selbst, nach dem ersten Programm aber nicht mehr.'} Ein fehlerhaftes Programm lässt sich dann nicht mehr ersetzen.` : boot ? 'Auch BOOT0 lässt sich nicht umschalten, der eingebaute Bootloader ist damit nicht erreichbar. Der Chip lässt sich auf der Platine weder programmieren noch untersuchen.' : 'Ohne diese beiden Leitungen lässt sich der Chip auf der Platine weder zum ersten Mal programmieren noch untersuchen.', src)
      if (rp || m!.reset && /^stm32/.test(m!.id)) reset(one(rp ? /^RUN$/ : m!.reset!.pin), rp ? 'RUN' : m!.reset!.name, src)
    }
  }

  // ---------------------------------------------------------------- Dämpfungswiderstand am Quarz
  function damping() {
    for (const f of c.parts) {
      const d = DAMP.find(k => k.re.test(text(f))); if (!d || !c.isIC(f) || READY_MODULE.test(`${f.value} ${f.lib.split(':').pop()}`)) continue
      const xtal = (n: number) => at(n).find(q => q !== f && isXtal(q)), p = f.pads.find(q => isPin(q) && q.net && d.pin.test(role(f, q)))
      if (!p) { if (!f.pads.some(q => d.pin.test(role(f, q))) && c.nets(f).some(n => xtal(n) || resAt(n).some(r => xtal(r.to)))) open.push({ what: 'Dämpfungswiderstand am Quarz', why: 'Pinnamen fehlen', ref: f.ref }); continue }
      const far = resAt(p.net).filter(r => !c.gnd(r.to) && xtal(r.to)), q = xtal(p.net) ?? far.filter(r => r.ohm !== undefined && r.ohm < 1).map(r => xtal(r.to))[0]
      if (!q) {
        const blind = far.find(r => r.ohm === undefined), low = far.filter(r => r.ohm! < d.ohm / 10).sort((a, b) => a.ohm! - b.ohm!)[0]
        if (blind) open.push({ what: 'Dämpfungswiderstand am Quarz', why: `Wert von ${blind.f.ref} nicht lesbar`, ref: f.ref })
        else if (low) { const y = xtal(low.to)!; add('info', 'xtal-damping', `${y.ref}: Dämpfungswiderstand ${low.f.ref} mit ${show(low.ohm!, 'Ω')} statt ${show(d.ohm, 'Ω')}`, `Die Referenzschaltung des ${f.value} setzt ${show(d.ohm, 'Ω')} zwischen Quarz und ${label(f, p)}. Gemeldet wird unter einem Zehntel davon (Richtwert). Ob der Wert zum Quarz passt, zeigt die zulässige Leistung in seinem Datenblatt.`, d.src, [low.f.ref, y.ref], low.f.at) }
        continue
      }
      add('warn', 'xtal-damping', `${q.ref}: kein Dämpfungswiderstand zwischen Quarz und ${label(f, p)} von ${f.ref}`, `Die Referenzschaltung des ${f.value} setzt ${show(d.ohm, 'Ω')} in diese Leitung. Er begrenzt die Leistung im Quarz; ohne ihn wird ein kleiner Quarz übersteuert, altert schneller oder schwingt unsauber an. Nennt das Quarz-Datenblatt genug Reserve, den Punkt mit Begründung freigeben.`, d.src, [f.ref, q.ref], q.at)
    }
  }

  // ---------------------------------------------------------------- HF-Weg
  function radio() {
    const name = (f: Footprint) => `${text(f)} ${f.props.Description ?? ''}`.toUpperCase(), antenna = (f: Footprint) => /^(ANT|AE|AN)$/.test(prefix(f)) || !c.isIC(f) && c.pk(f).kind !== 'module' && /ANTENN|CHIP.?ANT/i.test(`${f.value} ${f.lib}`) || isConn(f) && ANTENNA.test(`${f.value} ${f.lib} ${f.ref}`)
    // Ein HF-Ausgang neben RF_IN: Verstärker oder Filter für GNSS, nicht der Empfänger
    const own = c.parts.flatMap(f => { const k = (c.isIC(f) || c.pk(f).kind === 'module') && !espChip(f) ? RADIO.find(r => r.re.test(name(f)) && (r.tx || !f.pads.some(p => AMP_OUT.test(role(f, p))))) : undefined; return k ? [{ f, k }] : [] }); if (!own.length) return
    const ampOf = (f: Footprint) => { if (!c.isIC(f) || FRONT.test(name(f)) || SWITCH.test(name(f))) return undefined; const i = [...new Set(f.pads.filter(p => p.net && AMP_IN.test(role(f, p))).map(p => p.net))], o = [...new Set(f.pads.filter(p => p.net && AMP_OUT.test(role(f, p))).map(p => p.net))]; return AMP.test(name(f)) && i.length === 1 && o.length === 1 && i[0] !== o[0] ? { i: i[0], o: o[0] } : undefined }
    interface Way { ant: boolean; nets: number[]; blocked: Footprint[]; dark: Footprint[]; amps: Footprint[] }
    /** Weg vom Funkbaustein zur Antenne. dir: 1 = Signal läuft mit, −1 = dem Signal entgegen, 0 = Richtung der Verstärker egal */
    const walk = (from: Footprint, start: number[], dir: 1 | -1 | 0): Way => {
      const w: Way = { ant: false, nets: [...start], blocked: [], dark: [], amps: [] }, go = (l: number[]) => { for (const k of l) if (k && !c.gnd(k) && rail(k) === undefined && !w.nets.includes(k)) w.nets.push(k) }
      for (const n of w.nets) for (const g of at(n)) {
        if (g === from) continue
        const p = prefix(g), t = name(g), others = c.far(g, n)
        if (antenna(g)) { w.ant = true; continue }
        if (isR(g) || isC(g) || /^(L|FB|JP|SJ|NT)$/.test(p) && c.nets(g).length === 2) { go(others); continue }
        if (/^(D|TP|Y|TVS)$/.test(p) || isEsd(g) || own.some(o => o.f === g)) continue
        const a = ampOf(g)
        if (a) { if (!w.amps.includes(g)) w.amps.push(g); if (dir !== 1 && n === a.o || dir !== -1 && n === a.i) go([n === a.o ? a.i : a.o]); else if (n === a.o || n === a.i) w.blocked.push(g); continue }
        if (SWITCH.test(t) || FRONT.test(t)) {
          const rf = g.pads.filter(q => q.net && role(g, q) && !CONTROL.test(role(g, q))), com = [...new Set(rf.filter(q => COMMON.test(role(g, q))).map(q => q.net))]; if (!rf.length) { w.dark.push(g); continue }
          if (!rf.some(q => q.net === n)) continue
          // Ein Umschalter verbindet den gemeinsamen Anschluss mit einem der anderen, nie die beiden anderen miteinander
          go(com.length === 1 && n !== com[0] ? com : rf.map(q => q.net)); continue
        }
        if (FILTER.test(t) || /^(FL|T|BAL)$/.test(p)) { go(others); continue }
        w.dark.push(g)
      }
      return w
    }
    const told = new Set<string>(), seen = new Set<number>(), amps = new Set<Footprint>()
    for (const { f, k } of own) {
      const pins = (re?: RegExp) => re ? f.pads.filter(p => isPin(p) && re.test(role(f, p))) : [], tx = pins(k.tx), rx = pins(k.rx), both = k.tx?.source === k.rx?.source, live = (l: Pad[]) => [...new Set(l.filter(p => p.net && at(p.net).some(g => g !== f)).map(p => p.net))]
      if (!tx.length && !rx.length) { if (!/NRF52|STM32|CC[12]\d\d\d/.test(text(f))) open.push({ what: 'HF-Weg zur Antenne', why: 'HF-Anschlüsse nicht gefunden (Pinnamen)', ref: f.ref }); continue }
      if (![...tx, ...rx].some(p => live([p]).length)) continue   // gar keine Antenne vorgesehen, z. B. nRF52 ohne Funk
      if (!c.parts.some(antenna)) { open.push({ what: 'HF-Weg zur Antenne', why: 'keine Antenne und keine Antennenbuchse erkannt', ref: f.ref }); continue }
      for (const [kind, l, dir] of [['Senden', tx, 1], ['Empfangen', rx, -1]] as const) {
        if (!l.length) continue
        const nets = live(l), send = kind === 'Senden', who = [...new Set(l.map(p => label(f, p)))].join('/')
        if (!nets.length) { add('warn', 'rf-path', `${f.ref} (${f.value}): ${who} ist nicht angeschlossen, ${send ? 'die Platine sendet nicht' : 'die Platine empfängt nicht'}`, `Der ${send ? 'Sendeausgang' : 'Empfangseingang'} führt zu keinem Bauteil. Ist nur die andere Richtung gewollt, den Punkt mit Begründung freigeben.`, RADIO_SRC, [f.ref], l[0].at); continue }
        const w = walk(f, nets, dir), all = walk(f, nets, 0); all.nets.forEach(n => seen.add(n)); [...all.amps].forEach(a => amps.add(a))
        if (w.ant) continue
        if (all.ant && w.blocked.length) {
          const b = [...new Set(w.blocked)], a = ampOf(b[0])!, soft = both || b.some(g => g.pads.some(p => /BYP/.test(role(g, p)))), key = `${b[0].ref}|${kind}`; if (told.has(key)) continue; told.add(key)
          add(soft ? 'warn' : 'error', 'rf-path', `${f.ref}: kein ${send ? 'Sendeweg' : 'Empfangsweg'} zur Antenne, ${b.map(g => g.ref).join(' und ')} ${b.length === 1 ? 'arbeitet' : 'arbeiten'} nur in die andere Richtung`, `${b[0].ref} (${b[0].value}) verstärkt von ${c.name(a.i)} nach ${c.name(a.o)}. ${send ? 'Beim Senden' : 'Beim Empfangen'} müsste das Signal rückwärts hindurch, es kommt nicht an. ${both || w.nets.some(n => at(n).some(g => SWITCH.test(name(g)))) ? 'Der Umschalter gehört zwischen Verstärker und Antenne, ' : 'Um den Verstärker herum muss ein zweiter Weg führen, '}damit jede Richtung ihren eigenen Zweig hat.${soft ? ` ${both ? `Soll die Platine nur ${send ? 'empfangen' : 'senden'}` : 'Hat der Verstärker eine Umgehung für diese Richtung'}, den Punkt mit Begründung freigeben.` : ''}`, RADIO_SRC, [f.ref, ...b.map(g => g.ref)], b[0].at)
        } else if (w.dark.length || all.dark.length) open.push({ what: `HF-Weg zur Antenne (${kind})`, why: `führt durch ${[...new Set([...w.dark, ...all.dark])].slice(0, 3).map(g => g.ref).join(', ')}, Funktion nicht erkannt`, ref: f.ref })
        else if (!both || send) add('warn', 'rf-path', `${f.ref} (${f.value}): ${who} führt zu keiner Antenne`, `Von ${nets.map(c.name).join(', ')} aus ist über Kondensatoren, Spulen, Filter, Umschalter und Verstärker keine Antenne und keine Antennenbuchse zu erreichen. ${both ? 'Senden und Empfangen gehen' : send ? 'Senden geht' : 'Empfangen geht'} so nicht.`, RADIO_SRC, [f.ref], l[0].at)
      }
      // Versorgung der Sendestufe
      const vr = k.choke && pins(k.choke).find(p => p.net), out = tx.find(p => p.net)
      if (vr && out && live([out]).length && !at(vr.net).some(g => /^(L|FB)$/.test(prefix(g)) && c.nets(g).includes(out.net))) add('warn', 'rf-supply', `${f.ref} (${f.value}): keine Drossel zwischen ${label(f, vr)} und ${label(f, out)}`, `Die Sendestufe bekommt ihren Strom über eine Drossel von ${label(f, vr)} zum Ausgang ${label(f, out)}. Ohne sie sendet der Baustein nicht.`, `Semtech SX1261/2, Referenzschaltung: ${NOT_READ}`, [f.ref], vr.at)
    }
    /** Speisung eines HF-Netzes: Teile, die es mit einer Versorgung verbinden */
    const goes = (g: Footprint, n: number) => c.far(g, n).every(m => c.gnd(m) || rail(m) !== undefined)
    /** Kalte Seite einer Drossel: Dort hängt nichts, das weiter in die HF-Leitung führt. Sonst ist die Spule Teil der Anpassung */
    const cold = (n: number, g: Footprint) => at(n).every(o => o === g || c.nets(o).length === 2 && goes(o, n) && !antenna(o) || isEsd(o) || /^TP$/.test(prefix(o)))
    const feeds = (n: number) => at(n).filter(g => c.nets(g).length === 2 && (/^(L|FB)$/.test(prefix(g)) || isR(g))).map(g => ({ g, to: c.far(g, n)[0] })).filter(q => !c.gnd(q.to) && (rail(q.to) !== undefined || cold(q.to, q.g) && (resAt(q.to).some(r => r.f !== q.g && rail(r.to) !== undefined) || at(q.to).some(o => o !== q.g && /^(L|FB)$/.test(prefix(o)) && c.far(o, q.to).some(m => rail(m) !== undefined)))))
    /** Gleichstromweg von einem Netz über Spulen, Ferrite und Widerstände zu einer Versorgung */
    const fed = (n: number) => { const l = [n]; for (const m of l) for (const g of at(m)) if (c.nets(g).length === 2 && (/^(L|FB)$/.test(prefix(g)) || isR(g))) { const k = c.far(g, m)[0]; if (rail(k) !== undefined) return true; if (!c.gnd(k) && !l.includes(k)) l.push(k) } return false }
    // Verstärker ohne eigenen Versorgungspin bekommt seinen Strom über den Ausgang
    for (const a of amps) {
      const p = ampOf(a)!, sup = a.pads.some(q => q.net && q.net !== p.o && (/^V|BIAS/.test(role(a, q)) || rail(q.net) !== undefined)); if (fed(p.o)) continue
      if (!sup) add('warn', 'rf-supply', `${a.ref} (${a.value}): Verstärker ohne Versorgung`, `Der Baustein hat keinen Versorgungspin, er bekommt seinen Strom über eine Drossel oder einen Widerstand am Ausgang ${c.name(p.o)}. Dort führt nichts zu einer Versorgung.`, 'Netzliste; Verstärker mit Eingang, Ausgang und Masse werden über den Ausgang gespeist', [a.ref], a.at)
      else if (/POWER.?AMP|(?<![A-Z])PA(?![A-Z])|RFPA|QPA/.test(name(a))) open.push({ what: 'Versorgungsdrossel am Leistungsverstärker', why: 'keine am Ausgang; ob der Typ eine braucht, steht im Datenblatt', ref: a.ref })
    }
    // Einspeisung in die HF-Leitung (aktive Antenne, Verstärker): Die kalte Seite der Drossel braucht einen Kondensator nach Masse
    for (const n of seen) for (const { g, to } of feeds(n)) if (/^(L|FB)$/.test(prefix(g)) && !capsAt(to, c.gnd).length && !told.has(g.ref)) { told.add(g.ref); add('warn', 'rf-supply', `${g.ref}: Einspeisung in ${c.name(n)} ohne Abblockkondensator`, `An ${c.name(to)}, der Versorgungsseite von ${g.ref}, hängt kein Kondensator nach Masse. Das Funksignal läuft dann über die Drossel in die Versorgung, und Störungen von dort gelangen in die Antennenleitung. Üblich sind 100 pF und 100 nF dicht an der Drossel (Richtwerte).`, 'Aufbau einer Einspeiseweiche (Bias-Tee): Drossel zur Versorgung, dahinter Kondensator nach Masse', [g.ref], g.at) }
  }

  // ---------------------------------------------------------------- Baugröße im Wert gegen den Footprint
  function sizes() {
    for (const f of c.parts) {
      const p = prefix(f), lib = `${f.lib.split(':').pop() ?? ''} ${String(f.props.FootprintId ?? '').split(':').pop()}`
      let want: string[] = [], have: string[] = []
      if (/^(Y|XTAL|X|OSC)$/.test(p) && !isConnLike(lib) || /crystal|quarz|oscillator/i.test(lib)) {
        const lw = [...lib.matchAll(/L(\d+(?:\.\d+)?)-W(\d+(?:\.\d+)?)|(\d\.\d)x(\d\.\d)/gi)].map(m => [+(m[1] ?? m[3]) * 10, +(m[2] ?? m[4]) * 10])
        // Maße im Footprintnamen sind gemessen, nicht genormt: bis 0,3 mm daneben ist dieselbe Baugröße
        const near = (w: string) => lw.some(([a, b]) => Math.abs(a - +w.slice(0, 2)) <= 3.01 && Math.abs(b - +w.slice(2)) <= 3.01)
        want = f.value.match(XTAL_SIZE) ?? []; have = [...lib.match(XTAL_SIZE) ?? [], ...want.filter(near)]; if (!have.length) have = lw.map(([a, b]) => `${Math.round(a)}${String(Math.round(b)).padStart(2, '0')}`)
      } else if (/^(R|C|L|FB|LED|RN)$/.test(p)) {
        const words = f.value.split(/[\s/,;_()|]+/).filter(Boolean); // „1210 1%" ist ein Widerstandscode, „0603 metrisch" meint das andere Maß
        if (words.some(w => p !== 'R' && p !== 'RN' ? !CHIP.test(w) : /\d/.test(w) && !CHIP.test(w) && !/%$|^\d+(\.\d+)?(V|W|PPM)$/i.test(w)) && !/metri/i.test(f.value)) want = words.filter(w => CHIP.test(w))
        have = CHIP_FP.exec(lib)?.slice(1, 2) ?? []
      }
      if (!want.length || !have.length || want.some(w => have.includes(w))) continue
      add('warn', 'part-size', `${f.ref}: „${f.value}" nennt Baugröße ${want[0]}, der Footprint ist ${have[0]}`, `Footprint ${f.lib.split(':').pop()}. Wer nach dem Wert bestellt, bekommt ein Teil, das nicht auf die Lötflächen passt. Wert oder Footprint berichtigen und die Bestellnummer prüfen.`, 'Baugröße im Wert gegen Footprint-Namen', [f.ref], f.at)
    }
  }

  // ---------------------------------------------------------------- Stützkapazität der Motortreiber
  function motors() {
    for (const f of c.parts) {
      const m = MOTOR.find(k => k.re.test(text(f))); if (!m || REACH.test(prefix(f))) continue
      const nets = [...new Set(f.pads.filter(p => p.net && MOTOR_PIN.test(role(f, p))).map(p => p.net))].filter(n => !c.gnd(n)); if (!nets.length) { open.push({ what: 'Stützkapazität des Motortreibers', why: 'Motorversorgung nicht erkannt (Pinnamen)', ref: f.ref }); continue }
      for (const n of nets) {
        const l = [...new Map(reach(n, 1).flatMap(k => capsAt(k, c.gnd)).map(q => [q.f, q])).values()], sum = l.reduce((s, q) => s + (q.farad ?? 0), 0); if (sum >= m.farad * MOTOR_MIN) continue
        if (l.some(q => q.farad === undefined)) { open.push({ what: 'Stützkapazität des Motortreibers', why: 'Kondensatorwert nicht lesbar', ref: f.ref }); continue }
        add('warn', 'motor-bulk', `${f.ref} (${f.value}): ${l.length ? `nur ${cap(sum)}` : 'kein Kondensator'} an der Motorversorgung ${c.name(n)}, üblich sind ${show(m.farad, 'F')}`, `${l.length ? `${l.map(q => q.f.ref).slice(0, 6).join(', ')}: Gemeldet wird unter einem Zehntel des üblichen Werts, die Größenordnung stimmt also nicht. ` : ''}Der Motor nimmt seinen Strom in Pulsen und speist beim Bremsen zurück. Ohne genug Kapazität am Treiber entstehen Spannungsspitzen, die ihn zerstören, und die Versorgung der übrigen Bausteine bricht ein.`, `Referenzschaltungen der Hersteller, Richtwert: ${NOT_READ}`, [f.ref, ...l.slice(0, 6).map(q => q.f.ref)], f.at)
      }
    }
  }
}
const isConnLike = (lib: string) => /USB|conn|header|jack|socket|hdr/i.test(lib)

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const SYSTEM_INFO: Record<string, [checked: string, limit: string]> = {
  'mcu-access': ['Programmierweg und Reset von RP2040, RP2350, STM32, nRF52 und ESP32', 'Debug-Leitungen oder Bootloader über Stecker, Testpunkt oder Taster erreichbar'],
  'xtal-damping': ['Dämpfungswiderstand am Quarz von RP2040 und RP2350', '1 kΩ in der Leitung XOUT, wie in der Referenzschaltung; Hinweis unter einem Zehntel davon (Richtwert)'],
  'rf-path': ['HF-Weg zwischen Funkbaustein und Antenne, getrennt für Senden und Empfangen', 'durchgehend; Verstärker nur in ihrer Richtung'],
  'rf-supply': ['Versorgung der HF-Verstärker und Einspeisung in die Antennenleitung', 'Drossel zur Versorgung, dahinter ein Kondensator nach Masse'],
  'part-size': ['Baugröße im Wert von Quarzen, Widerständen, Kondensatoren und Spulen gegen den Footprint', 'dieselbe Baugröße'],
  'motor-bulk': ['Kapazität an der Motorversorgung bekannter Treiber', 'mindestens ein Zehntel des üblichen Werts (10 oder 47 µF, Richtwerte)']
}
