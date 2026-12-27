// Die Funktionsliste des Assistenten (functions.ts) in Anforderungen übersetzen, damit ein Aufruf zum richtigen Plan führt.
// Rang: requirements und Antworten des Nutzers vor der Liste, die Liste vor dem, was der Stichwort-Parser nur vermutet hat.
// Steht im Satz ausdrücklich etwas anderes als in der Liste, wird gefragt und nichts still ersetzt.
import { controllerById } from './controllers'
import { stripsOf, type Fn, type FnKind } from './functions'
import { inText, near, ntcIn } from './fnValues'
import { STRIP_MAX } from './pixels'
import type { Assumption, DesignQuestion } from './questions'
import { applyAnswerEx, BUTTON_MAX, cellsAtTerminal, EXTRAS, INPUT_MAX, normalizeRequirements, wishesLfp, type Extra, type Feature, type Requirements } from './requirements'

const PIXEL = /ws28|sk68|neopixel|adress|digital/i
/** Art aus dem Namen berichtigen: „motor: Lüfter" ist eine Last, „sensor: Temperaturfühler" ein Klimasensor, ein 12-V-Streifen kein adressierbarer */
export function settleFns(fns: readonly Fn[], req: Requirements): Fn[] {
  const kind = (f: Fn): FnKind => {
    const s = (f.name ?? '').toLowerCase(), k = f.kind
    if (/not-?\s?(?:aus|halt|stop)/.test(s) && /^(?:input|button|other)$/.test(k)) return 'estop'
    if (/poti|potentiometer|drehknopf|schieberegler/.test(s) && /^(?:input|button|sensor|other)$/.test(k)) return 'analog'
    if (/drehgeber|encoder/.test(s) && /^(?:input|sensor|other)$/.test(k)) return 'encoder'
    if (/schrittmotor|stepper|nema/.test(s) && /^(?:motor|other)$/.test(k)) return 'stepper'
    if (/\bntc\b/.test(s) && /^(?:sensor|climate|analog|other)$/.test(k)) return 'ntc'
    if (/4\s?-?\s?(?:pol|pin)|vierpol|tacho/.test(s) && /^(?:load|motor)$/.test(k)) return 'fan4'
    if (k === 'motor' && /lüfter|ventilator|pumpe|ventil\b|magnet/.test(s) && !req.counts.motor) return 'load'
    if (k === 'load' && /motor/.test(s) && !/lüfter|pumpe/.test(s) && req.counts.motor > 0 && !req.counts.load) return 'motor'
    if (k === 'load' && /streifen|strip|band/.test(s) && (PIXEL.test(s) || req.extras?.includes('pixel') && !(f.volts! > 6))) return 'led_strip'
    if (k === 'led_strip' && !PIXEL.test(s) && !req.extras?.includes('pixel') && ((f.volts ?? 0) > 6 || req.counts.load > 0)) return 'load'
    if (k !== 'sensor') return k
    return /boden|druck|licht|0\s?-\s?10|analog/.test(s) ? 'analog' : /lage|beschleun|gyro|neigung/.test(s) ? 'imu' : /strom/.test(s) ? 'current_sense' : /spannung/.test(s) ? 'voltage_sense' : /temp|feucht|klima|luft|warm|bme|sht/.test(s) ? 'climate' : /drehzahl|durchfluss|zähl/.test(s) ? 'signal_in' : /schalter|kontakt|melder|schranke/.test(s) ? 'input' : 'other'
  }
  return fns.map(f => { const k = kind(f); return k === f.kind ? f : { ...f, kind: k, ...(k === 'other' && !f.name ? { name: 'Sensor' } : {}) } })
}

const de = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
export interface Fed { req: Requirements; known: string[]; /** Widersprüche zwischen Satz und Liste */ ask: DesignQuestion[]; assume: Assumption[]; notes: string[]; /** Fragen, die sich mit der Liste erübrigen */ skip: string[] }

const COUNT_NAME: Record<string, string> = { load: 'Lastausgänge', motor: 'Motoren', led: 'Status-LEDs', button: 'Taster', input: 'Eingänge' }
/** decided: Felder, die der Nutzer beantwortet hat oder die in requirements stehen */
export function feedFns(req: Requirements, known0: readonly string[], fns: readonly Fn[], text: string, decided: ReadonlySet<string> = new Set()): Fed {
  let r: Requirements = { ...req, power: { ...req.power }, counts: { ...req.counts }, rails: [...req.rails], features: [...req.features], extras: [...(req.extras ?? [])] }
  const k = new Set(known0), ask: DesignQuestion[] = [], assume: Assumption[] = [], notes: string[] = [], t = text.toLowerCase(), of = (...ks: FnKind[]) => fns.filter(f => ks.includes(f.kind))
  const no = (f: Feature, what: string) => k.has('not:' + f) && !!notes.push(`Im Wunsch steht ausdrücklich „ohne": ${what} aus functions nicht übernommen.`)
  const feat = (f: Feature, what: string) => { if (!r.features.includes(f) && !no(f, what)) r.features.push(f) }
  const extra = (x: string) => { if ((EXTRAS as string[]).includes(x) && !r.extras!.includes(x as Extra)) { r.extras!.push(x as Extra); k.add('extras') } }
  const clash = (field: string, what: string, cur: string, val: string, listed: boolean) => ask.push({
    field, prio: 1, question: `${what}: Im Wunsch gelesen ${cur}, in der Funktionsliste ${val}. Was gilt?`, options: [cur, val], suggest: listed ? val : cur, why: 'Beides zugleich geht nicht; sonst wird still das Falsche gebaut.', effects: ['', '']
  })
  /** Wert übernehmen: Bestätigtes und Vermutetes ohne Frage, gegen eine ausdrückliche Angabe im Satz nur mit Frage */
  const take = (field: string, what: string, unit: string, cur: number | undefined, val: number | undefined, said: boolean, set: (v: number) => void) => {
    if (val === undefined || decided.has(field) || key8(field)) return
    if (said && cur !== undefined && !near(cur, val)) { clash(field, what, `${de(cur)}${unit}`, `${de(val)}${unit}`, inText(t, val, unit.trim().toLowerCase())); return }
    set(val); k.add(field)
  }
  /** „mit 4 bauen" auf die Frage nach 8 Tastern hat die Zahl schon entschieden */
  const key8 = (field: string) => field === 'counts.button' && [...decided].some(d => /^exit\.fehlt\.\d+ Taster/.test(d))
  const top = (list: Fn[], key: 'amps' | 'volts') => list.some(f => f[key]) ? Math.max(...list.map(f => f[key] ?? 0)) : undefined
  const count = (key: 'load' | 'motor' | 'led' | 'button' | 'input', list: Fn[]) => {
    if (!list.length) return false
    const cur = r.counts[key] || undefined, all = list.reduce((s, f) => s + (f.count ?? 1), 0), n = Math.min(all, key === 'button' ? BUTTON_MAX : key === 'input' ? INPUT_MAX : 40), sure = list.every(f => f.count)
    // ohne Zahl in der Liste gilt eine größere aus dem Satz
    if (!sure && (cur ?? 0) >= n) return true
    take('counts.' + key, COUNT_NAME[key], '', cur, n, sure ? k.has('counts.' + key) : false, v => { r.counts[key] = v })
    return true
  }
  const amps = /\d\s*-?\s*(?:m?a|ampere|w|watt)(?![a-zäöüß])/.test(t)

  // Lasten, Relais, Summer teilen sich die Lastausgänge
  const loads = of('load', 'relay', 'buzzer'), coil = of('load')
  if (loads.length && !no('load', 'Lastausgänge')) {
    count('load', loads); feat('load', 'Lastausgänge')
    const contact = of('relay').filter(f => (f.amps ?? 0) >= 0.5)
    if (contact.length && !coil.length && r.relayAmps === undefined && !decided.has('relayAmps')) r.relayAmps = top(contact, 'amps')
    else if (r.relayAmps === undefined) take('loadCurrent', 'Strom je Lastausgang', ' A', r.loadCurrent, top(coil, 'amps'), k.has('loadCurrent') && amps, v => { r.loadCurrent = v })
    // Relais auf der Platine gibt es im Baukasten nur ohne andere Lasten daneben: Das gehört zur Freigabe, sonst fehlen sie unbemerkt
    if (contact.length && coil.length && r.relayAmps === undefined) { const n = contact.reduce((s, f) => s + (f.count ?? 1), 0); assume.push({ field: 'relais.neben', text: `${n > 1 ? `${n} Relais` : 'Relais'} neben anderen Lasten: je ein Lastausgang für ein externes Relais, auf der Platine sitzt keines` }) }
    if (coil.some(f => /pwm|dimm|drehzahl|regel|stufenlos/i.test(f.name ?? ''))) { r.pwm = true; k.add('pwm') }
  }
  const motors = of('motor')
  if (motors.length && !no('motor', 'Motoren')) {
    count('motor', motors); feat('motor', 'Motoren')
    take('motorVoltage', 'Motorspannung', ' V', r.motorVoltage, top(motors, 'volts'), k.has('motorVoltage'), v => { r.motorVoltage = v })
    take('motorCurrent', 'Motorstrom', ' A', r.motorCurrent, top(motors, 'amps'), k.has('motorCurrent'), v => { r.motorCurrent = v })
  }
  if (of('led').length && !no('led', 'Status-LEDs')) { count('led', of('led')); feat('led', 'Status-LEDs') }
  if (of('button').length) { extra('button'); count('button', of('button')) }
  const inputs = of('input')
  if (inputs.length) {
    extra('inputs'); count('input', inputs)
    const s = inputs.map(f => f.name ?? '').join(' ').toLowerCase()
    if (!r.inputKind && !decided.has('inputKind') && s) { const kind = /sps|näherung|initiator|zündung|signal/.test(s) ? 'signal' : /schalter|taster|reed|schwimmer|kontakt/.test(s) ? 'dry' : undefined; if (kind) { r.inputKind = kind; k.add('inputKind') } }
  }
  const strips = of('led_strip')
  if (strips.length) {
    extra('pixel')
    // eine kleine Zahl meint Streifen, eine große die LEDs
    const n = strips.reduce((s, f) => s + (f.count && f.count >= 8 ? f.count : 0), 0), outs = strips.reduce((s, f) => s + stripsOf(f), 0)
    if (outs > 1 || k.has('counts.strip') && strips.some(f => f.count && f.count < 8)) take('counts.strip', 'Ausgänge für LED-Streifen', '', r.counts.strip, Math.min(outs, STRIP_MAX), k.has('counts.strip'), v => { r.counts.strip = v })
    if (n >= 8 && !r.counts.pixel) { r.counts.pixel = n; k.add('counts.pixel') }
    const a = top(strips, 'amps'); if (a && r.pixelCurrent === undefined && !decided.has('pixelCurrent') && !(r.counts.pixel! > 0)) { r.pixelCurrent = a; k.add('pixelCurrent') }
  }
  for (const [kind, f] of [['can', 'can'], ['rs485', 'rs485'], ['i2c', 'i2c'], ['radio', 'wifi']] as [FnKind, Feature][]) if (of(kind).length) feat(f, of(kind)[0].name ?? kind)
  if (of('usb_data').length && !controllerById(r.mcu)?.usb) feat('usb-serial', 'USB-Daten')
  for (const [kind, x] of [['imu', 'imu'], ['display', 'oled'], ['sd', 'sd'], ['rfid', 'rfid'], ['current_sense', 'isense'], ['voltage_sense', 'vsense'], ['signal_in', 'signal'], ['analog', 'ana_in'], ['ntc', 'ntc_in'], ['fan4', 'fan4'], ['encoder', 'encoder'], ['stepper', 'stepper'], ['loop420', 'loop420'], ['estop', 'estop'], ['lora', 'lora']] as [FnKind, string][]) {
    const list = of(kind); if (!list.length) continue
    // ein OLED als Modul am I²C-Stecker reicht
    if (kind === 'display' && /\btft\b|farb|\blcd\b/i.test(list.map(f => f.name ?? '').join(' '))) continue
    extra(x)
    const c = r.counts as unknown as Record<string, number | undefined>, n = list.reduce((s, f) => s + (f.count ?? 1), 0)
    if (/_in$|^(?:fan4|encoder|stepper|loop420)$/.test(x) && r.extras!.includes(x as Extra) && !k.has('counts.' + x)) c[x] = Math.max(n, c[x] ?? 0)
  }
  // Fühlerwert steht oft nur im Namen („NTC 100k")
  const ntcName = of('ntc').map(f => f.name ?? '').join(' '), ntcK = /(?<![\d.,])(100?)[\s-]*k/i.exec(ntcName)?.[1]
  if (ntcK && !k.has('ntcR') && !decided.has('ntc')) { r.ntcR = ntcK === '100' ? 100000 : 10000; k.add('ntcR') }
  if (of('current_sense').length && r.senseCurrent === undefined && !decided.has('senseCurrent')) { const a = top(of('current_sense'), 'amps'); if (a) { r.senseCurrent = a; k.add('senseCurrent') } }
  // Messbereich, Phasenstrom, Modul und Fühlerwert: Was der Satz nennt, steht schon in r
  const sig = top(of('analog'), 'volts')
  if (sig && !k.has('anaRange') && !decided.has('anaRange')) { r.anaRange = sig <= 3.4 ? 3.3 : sig <= 5.1 ? 5 : 10; k.add('anaRange') }
  const steps = of('stepper'), phase = top(steps, 'amps'), mod = /tmc\s?-?22\d\d|a4988|drv8825/i.exec(steps.map(f => f.name ?? '').join(' '))?.[0].toUpperCase().replace(/[\s-]/g, '')
  if (phase && !k.has('stepperCurrent') && !decided.has('stepperCurrent')) { r.stepperCurrent = phase; k.add('stepperCurrent') }
  if (mod && !k.has('stepperType') && !decided.has('stepperType')) { r.stepperType = mod.startsWith('TMC') ? 'TMC2209' : mod as 'A4988' | 'DRV8825'; k.add('stepperType'); if (mod.startsWith('TMC') && mod !== 'TMC2209') assume.push({ field: 'stepperType', text: `Schrittmotortreiber: ausgelegt und gerechnet für ein TMC2209-Modul, nicht für das genannte ${mod}. Stiftbelegung und Stromgrenze des ${mod} vor dem Stecken prüfen` }) }
  const probe = ntcIn(of('ntc').map(f => `NTC ${f.name ?? ''}`).join('; '))
  if (probe.ohm && r.ntcOhm === undefined && !decided.has('ntcOhm')) r.ntcOhm = probe.ohm
  if (probe.beta && r.ntcBeta === undefined && !decided.has('ntcBeta')) r.ntcBeta = probe.beta
  const air = of('climate')
  if (air.length && !r.features.includes('i2c') && !r.extras!.includes('env') && !r.extras!.includes('ntc_in' as Extra)) {
    const s = air.map(f => f.name ?? '').join(' ').toLowerCase()
    if (/kabel|extern|abgesetzt|modul/.test(s)) feat('i2c', 'Klimasensor')
    else if (!/ds18|pt100|thermoelement/.test(s)) { extra('env'); assume.push({ field: 'sensor.fuehler', text: `${air[0].name ?? 'Klimasensor'}: BME280 auf der Platine, misst dort Temperatur und Feuchte der Luft (Bauform nicht genannt)`, options: ['Fühler als Modul am I²C-Stecker mit Kabel'] }) }
  }
  // Versorgung: bei Akku speist der Akku, ein USB-Eingang daneben lädt ihn
  const cell = of('battery')[0], inp = of('supply_in').find(f => !/solar/i.test(f.name ?? '')), src = cell ?? inp
  if (!decided.has('power')) {
    const usb = !cell && /usb/i.test(inp?.name ?? '') && !((inp?.volts ?? 5) > 5.5), v = src?.volts, cellText = /\b1\s?s\b|zelle|18650|li-?ion|li-?po/i.test(cell?.name ?? '')
    // „LiFePO4", „Autobatterie", „6 AA": Der Name sagt mehr als eine Spannung und hält eine falsche Zelle vom Li-Ion-Lader fern
    const named = cell?.name && (wishesLfp(cell.name) || cellsAtTerminal(cell.name.toLowerCase())) ? `${cell.name}${v && !/\d\s*v/i.test(cell.name) ? ` ${de(v)} V` : ''}` : ''
    const want = named || (usb ? 'USB-C (5 V)' : cell ? v ? v <= 4.3 ? 'Akku (Li-Ion)' : `Akku ${de(v)} V` : cellText ? 'Akku (Li-Ion)' : '' : v ? `Netzteil ${de(v)} V` : '')
    if (named && wishesLfp(named) && r.power.source === 'battery' && !wishesLfp(text)) { const a = applyAnswerEx(r, 'power', named); if (a.understood) r = { ...a.req, extras: [...(a.req.extras ?? [])] } }
    if (k.has('power')) {
      const { source, vMin, vMax } = r.power, mid = source === 'dc' && Math.abs(vMin / 0.9 - vMax / 1.1) < 0.2 ? vMax / 1.1 : undefined
      if (v && want && (v < vMin * 0.97 || v > vMax * 1.03)) clash('power', 'Versorgung', source === 'usb' ? 'USB-C (5 V)' : source === 'battery' ? 'Akku (Li-Ion)' : mid ? `Netzteil ${de(Math.round(mid * 10) / 10)} V` : `${de(vMin)} bis ${de(vMax)} V`, want, inText(t, v, 'v'))
    } else {
      const us = [...new Set([...loads.filter(f => f.kind !== 'relay'), ...motors].map(f => f.volts).filter((x): x is number => !!x && x > 5.5))], lift = !want && !src && us.length === 1 ? `Netzteil ${de(us[0])} V` : ''
      const a = want || lift ? applyAnswerEx(r, 'power', want || lift) : undefined
      if (a?.understood) { r = { ...a.req, extras: [...(a.req.extras ?? [])] }; k.add('power'); if (lift) assume.push({ field: 'power', text: `Versorgung: ${lift}, weil ${loads.length ? 'die Lasten' : 'die Motoren'} diese Spannung brauchen (Netzteil nicht genannt)` }) }
    }
  }
  if (of('charger').length && r.power.source === 'battery') feat('lipo', 'Laderegler')
  for (const f of of('supply_out')) {
    const v = f.volts && (Math.abs(f.volts - 5) < 0.15 ? 5 : f.volts >= 3 && f.volts <= 3.6 ? 3.3 : 0)
    if (!v || decided.has('rails')) continue
    if (!r.rails.includes(v)) r.rails.push(v)
    k.add('rails')
    if (f.amps && r.railCurrent === undefined && !decided.has('railCurrent')) { r.railCurrent = f.amps; k.add('railCurrent') }
  }
  const lv = [...new Set(coil.map(f => f.volts).filter((x): x is number => !!x))]
  if (lv.length === 1 && r.loadVoltage === undefined && (lv[0] < r.power.vMin * 0.97 || lv[0] > r.power.vMax * 1.03)) { r.loadVoltage = lv[0]; k.add('loadVoltage') }
  if (!r.extras!.length) delete r.extras
  if (r.features.length) k.add('features')
  // „Drucksensor 0–10 V": Die Liste nennt die Fühler; die Frage nach einem Klimafühler oder einem weiteren Ausgang erübrigt sich
  const skip = [...(!air.length && of('analog', 'loop420', 'ntc', 'imu', 'signal_in', 'input', 'current_sense').length ? ['sensor.fuehler'] : []), ...(!loads.length && fns.some(f => !/^(?:supply|battery|charger|radio)/.test(f.kind)) ? ['relais.last'] : [])]
  return { req: normalizeRequirements(r), known: [...k], ask, assume, notes, skip }
}
