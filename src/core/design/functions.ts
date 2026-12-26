// Was die Platine können muss, als Liste statt als Satz. Der Assistent versteht den Wunsch besser als jede Wortliste und gibt die Funktionen
// strukturiert mit (plan_design, functions); BoardLab zählt sie am Plan nach. Dazu die Trennung von Haupt- und Nebensache: Fehlt eine
// Hauptfunktion, sperrt das die Platine, bis neu geplant ist oder der Nutzer es mit Begründung so will.
import type { DesignPlan } from './plan'
import type { FullCoverage } from './wish'
import { controllerById, controllerShort } from './controllers'
import { missingLabel, type Requirements } from './requirements'

export const FN_KINDS = ['motor', 'esc', 'stepper', 'servo', 'load', 'relay', 'fan4', 'led', 'led_strip', 'buzzer', 'button', 'input', 'estop', 'encoder', 'analog', 'loop420', 'ntc', 'climate', 'sensor', 'imu', 'display', 'sd', 'rfid', 'can', 'rs485', 'i2c', 'radio', 'lora', 'usb_data', 'battery', 'charger', 'solar', 'supply_in', 'supply_out', 'current_sense', 'voltage_sense', 'signal_in', 'other'] as const
export type FnKind = typeof FN_KINDS[number]
export interface Fn { kind: FnKind; name?: string; count?: number; volts?: number; amps?: number }
/** Fehlende Hauptfunktion: was, und wie es dazukommt */
export interface Gap { what: string; how: string }

const n = (plan: DesignPlan, re: RegExp) => plan.blocks.filter(b => re.test(b.block.id)).length
const has = (r: Requirements, f: string) => (r.features as string[]).includes(f) || !!(r.extras as string[] | undefined)?.includes(f)
const MOTOR = /^motor(?:_1|_hv|_big|_ls)?$/, LOAD = /^(?:lowside|highside|relay)$/
interface Kind { name: string; count: (p: DesignPlan, r: Requirements) => number; how: string }
const KIND: Record<Exclude<FnKind, 'other'>, Kind> = {
  motor: { name: 'Motorausgang', count: (p, r) => n(p, MOTOR) ? r.counts.motor : r.esc ?? 0, how: 'requirements features motor, counts.motor, motorVoltage, motorCurrent' },
  esc: { name: 'ESC-Anschluss', count: p => n(p, /^j_esc\d/), how: 'requirements esc' },
  stepper: { name: 'Schrittmotortreiber', count: p => n(p, /^stepper/), how: 'requirements extras stepper, counts.stepper, stepperType, stepperCurrent' },
  servo: { name: 'Servo-Anschluss', count: p => n(p, /^servo/), how: 'dreipolige Stiftleiste mit eigener 5-V-Versorgung von Hand' },
  load: { name: 'Lastausgang', count: p => n(p, LOAD), how: 'requirements features load, counts.load, loadCurrent' },
  relay: { name: 'Relais', count: p => n(p, LOAD), how: 'requirements features load, counts.load, relayAmps für Relais auf der Platine' },
  fan4: { name: 'Anschluss für 4-poligen Lüfter (PWM und Tacho)', count: p => n(p, /^fan4/), how: 'requirements extras fan4, counts.fan4 (12-V-Netzteil)' },
  led: { name: 'LED', count: (p, r) => has(r, 'led') ? r.counts.led : n(p, /^pwrled/), how: 'requirements features led, counts.led' },
  led_strip: { name: 'Ausgang für adressierbare LEDs', count: p => n(p, /^ledstrip/), how: 'requirements extras pixel, counts.pixel' },
  buzzer: { name: 'Summerausgang', count: p => n(p, /^(?:lowside|highside|buzzer)$/), how: 'ein Lastausgang mehr (counts.load)' },
  button: { name: 'Taster', count: p => n(p, /^button/), how: 'requirements extras button, counts.button' },
  input: { name: 'Schalteingang', count: p => n(p, /^input/), how: 'requirements extras inputs, counts.input' },
  estop: { name: 'Not-Aus-Eingang', count: p => n(p, /^estop/), how: 'requirements extras estop (nicht zertifiziert)' },
  encoder: { name: 'Drehgeber', count: p => n(p, /^encoder/), how: 'requirements extras encoder, counts.encoder' },
  analog: { name: 'Analogeingang', count: p => n(p, /^(?:ana_in|loop420)/), how: 'requirements extras ana_in, counts.ana_in, anaRange 3.3|5|10' },
  loop420: { name: '4–20-mA-Eingang', count: p => n(p, /^loop420/), how: 'Bürde, Filter und Schutz am ADC-Pin von Hand' },
  ntc: { name: 'NTC-Eingang', count: p => n(p, /^ntc_in/), how: 'requirements extras ntc_in, counts.ntc_in, ntcR 10000|100000' },
  climate: { name: 'Temperatur- oder Klimasensor', count: p => n(p, /^(?:env|bme280|i2c|ntc_in)/), how: 'requirements extras env oder features i2c' },
  sensor: { name: 'Sensor', count: p => n(p, /^(?:env|bme280|i2c|ana_in|ntc_in|imu)/), how: 'Art genauer nennen: climate, analog, imu, input' },
  imu: { name: 'Lagesensor', count: p => n(p, /^imu/), how: 'requirements extras imu' },
  display: { name: 'Anzeige', count: p => n(p, /^(?:oled|j_oled)/), how: 'requirements extras oled' },
  sd: { name: 'SD-Kartenhalter', count: p => n(p, /^sd/), how: 'requirements extras sd' },
  rfid: { name: 'RFID-Anschluss', count: p => n(p, /^(?:rfid|j_rfid)/), how: 'requirements extras rfid' },
  can: { name: 'CAN-Bus', count: (_p, r) => +has(r, 'can'), how: 'requirements features can' },
  rs485: { name: 'RS-485', count: (_p, r) => +has(r, 'rs485'), how: 'requirements features rs485' },
  i2c: { name: 'I²C-Anschluss', count: (_p, r) => +has(r, 'i2c'), how: 'requirements features i2c' },
  radio: { name: 'WLAN oder Bluetooth', count: (_p, r) => +!!controllerById(r.mcu)?.radio, how: 'Controller mit Funk wählen (requirements mcu)' },
  lora: { name: 'LoRa-Funk', count: p => n(p, /^lora/), how: 'LoRa-Modul an SPI von Hand' },
  usb_data: { name: 'USB-Datenanschluss', count: (_p, r) => +(has(r, 'usb-serial') || !!controllerById(r.mcu)?.usb), how: 'requirements features usb-serial' },
  battery: { name: 'Akkuversorgung', count: (_p, r) => +(r.power.source === 'battery' || r.power.source === 'dc' && /akku|batter|lipo|\d\s?s\b|bordnetz/i.test(r.summary)), how: 'requirements power.source battery, mehrzellige Akkus als dc mit vMin und vMax' },
  charger: { name: 'Laderegler', count: p => n(p, /^lipo/), how: 'requirements features lipo' },
  solar: { name: 'Solar-Laderegler', count: p => n(p, /^solar/), how: 'fertiges Solarlademodul vor den Eingang' },
  supply_in: { name: 'Versorgungseingang', count: () => 1, how: 'requirements power' },
  supply_out: { name: 'geregelter Ausgang', count: (_p, r) => r.rails.length, how: 'requirements rails, railCurrent' },
  current_sense: { name: 'Strommessung', count: p => n(p, /^isense/), how: 'requirements extras isense' },
  voltage_sense: { name: 'Spannungsmessung', count: p => n(p, /^vsense/), how: 'requirements extras vsense' },
  signal_in: { name: 'Zähl- oder Frequenzeingang', count: p => n(p, /^signal/), how: 'requirements extras signal' }
}
/** Funktionsliste aus dem Werkzeugaufruf: nur brauchbare Einträge, der Rest wird genannt */
export function readFns(list: readonly unknown[] | undefined): { fns: Fn[]; bad: string[] } {
  const fns: Fn[] = [], bad: string[] = [], pos = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
  for (const x of list ?? []) {
    const f = x as Partial<Fn>
    if (!FN_KINDS.includes(f?.kind as FnKind) || f.kind === 'other' && !f.name?.trim()) { bad.push(`functions: ${JSON.stringify(x).slice(0, 80)} – kind fehlt oder ist unbekannt, bei other gehört name dazu.`); continue }
    fns.push({ kind: f.kind!, ...(f.name?.trim() ? { name: f.name.trim().slice(0, 80) } : {}), ...(pos(f.count) ? { count: Math.round(f.count!) } : {}), ...(pos(f.volts) ? { volts: f.volts } : {}), ...(pos(f.amps) ? { amps: f.amps } : {}) })
  }
  return { fns, bad }
}
const de = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
/** Liste gegen den Plan: was fehlt, zu wenige sind oder zu klein ausgelegt ist – und was zu viel gebaut würde. said: Felder, die der Nutzer selbst beantwortet hat; dort gilt seine Antwort */
export function checkFns(list: readonly Fn[], plan: DesignPlan, said: readonly string[] = []): Gap[] {
  const own = (re: RegExp) => said.some(f => re.test(f)), any = own(/^(?:aendern|anzahl)$/), out: Gap[] = [], r = plan.req, sum = new Map<FnKind, number>()
  const free: [RegExp, RegExp][] = [[/^(?:load|relay|buzzer)$/, /^(?:counts\.load|relais\.|exit\.last)/], [/^motor$/, /^(?:counts\.motor|exit\.motor|drohne\.motor)/], [/^led$/, /^counts\.led/], [/^button$/, /^counts\.button/], [/^input$/, /^counts\.input/], [/^(?:supply_in|battery)$/, /^(?:power|akku\.art|cells|acSupply)/]]
  const fns = list.filter(f => !free.some(([k, a]) => k.test(f.kind) && (any && !/^(?:supply_in|battery)$/.test(f.kind) || own(a)))).map(f => own(/^(?:loadCurrent|motorCurrent|motor\.strom|railCurrent)$/) ? { ...f, amps: undefined } : f)
  for (const f of fns) if (f.kind !== 'other') sum.set(f.kind, (sum.get(f.kind) ?? 0) + (f.count ?? 1))
  const pins = (k: FnKind) => sum.get(k) ?? 0
  for (const [k, want] of sum) {
    const d = KIND[k as Exclude<FnKind, 'other'>], who = fns.filter(f => f.kind === k).map(f => f.name).filter(Boolean).join(', ')
    let got = d.count(plan, r)
    // Lastausgänge teilen sich Lasten, Relais und Summer
    if (k === 'relay') got -= pins('load'); if (k === 'buzzer') got -= pins('load') + pins('relay')
    // eine Schiene oder ein Bus reicht für mehrere Teilnehmer
    const need = /^(?:can|rs485|i2c|radio|usb_data|battery|charger|supply_in|supply_out|climate|led|led_strip|current_sense|voltage_sense)$/.test(k) && k !== 'led' ? 1 : want
    if (got < need) out.push({ what: `${d.name}${who ? ` (${who})` : ''}${got > 0 || need > 1 ? `: ${need} gewünscht, ${Math.max(0, got)} geplant` : ''}`, how: d.how })
  }
  const loads = pins('load') + pins('relay') + pins('buzzer'), built = n(plan, LOAD)
  if (loads && built > loads && fns.every(f => !/^(?:load|relay|buzzer)$/.test(f.kind) || f.count)) out.push({ what: `zu viele Lastausgänge: ${loads} gewünscht, ${built} geplant`, how: `requirements counts.load ${loads}` })
  for (const f of fns) {
    const who = f.name ?? (f.kind === 'other' ? '' : KIND[f.kind].name), low = (have: number | undefined, unit: string, v: number | undefined, how: string) => { if (v !== undefined && (have ?? 0) < v * 0.98) out.push({ what: `${who}: ${de(v)} ${unit} gewünscht, ausgelegt für ${de(have ?? 0)} ${unit}`, how }) }
    if ((f.kind === 'load' || f.kind === 'relay' && r.relayAmps !== undefined) && n(plan, LOAD)) low(r.relayAmps ?? r.loadCurrent ?? 0.5, 'A', f.amps, 'requirements loadCurrent')
    if (f.kind === 'motor' && n(plan, MOTOR)) low(Math.max(r.motorCurrent ?? 0, r.motorRun ?? 0) || 1.5, 'A', f.amps, 'requirements motorCurrent')
    if (f.kind === 'supply_out') { low(r.railCurrent ?? (f.amps && f.amps <= 0.5 ? f.amps : 0.5), 'A', f.amps, 'requirements railCurrent'); if (f.volts && !r.rails.some(v => Math.abs(v - f.volts!) < 0.15)) out.push({ what: `${who}: ${de(f.volts)} V gewünscht, geplant ${r.rails.map(de).join(' und ') || 'keine Schiene'} V`, how: 'requirements rails' }) }
    if (f.kind === 'supply_in' && f.volts && (f.volts < r.power.vMin - 0.3 || f.volts > r.power.vMax + 0.3)) out.push({ what: `Versorgung: ${de(f.volts)} V gewünscht, geplant ${de(r.power.vMin)}–${de(r.power.vMax)} V`, how: 'requirements power' })
    if (f.kind === 'other' && !plan.blocks.some(b => `${b.block.id} ${b.block.title}`.toLowerCase().includes(f.name!.toLowerCase()))) out.push({ what: f.name!, how: 'dafür kennt BoardLab keinen Baustein; Weg von Hand mit search_library und schematic_apply' })
  }
  return out
}

/** Offene Punkte, ohne die die Platine ihre Aufgabe trotzdem erfüllt: Umgebung, Mechanik, Nachweise, Beschriftung, Angaben für die Firmware */
const SIDE = /^(?:Platinenmaß|Befestigungsl|Prüfpunkte|Beschriftung|Schutz gegen Feuchte|Einsatz draußen|Betrieb im Fahrzeug|Temperaturbereich|Nachweis|Hutschiene|Laufzeit|Flugfähigkeit|Tiefentladung|Kurzschlussschutz|handlötfreundliche|Sicherung je|Busschutz|Pico\b|Mikrocontroller|Drehzahl|Eingangsschutz|Akkuleitung|„)|Leitungslänge|Temperaturbereich wird|Maß nicht|Zeitangabe|Leistung ist nirgends|Widerstandswert|\((?:sek|min|std|stund|tag)/i
/** genannte Ströme und Spannungen sperren schon als eigene Forderung (unmet) */
const NUMBER = /^-?\d+(?:[.,]\d+)?\s*-?\s*(?:m?a|v|volt|ampere|mm|cm|m|meter|grad|°c|hz|khz|mhz|ohm|s|sek\w*|min\w*|h|stunden?|tagen?|tage|wochen?|jahre?)\b/i
/** Satzteile, deren Fehlen die Platine nicht unbrauchbar macht */
const SOFT_NEED = /^(?:Melde-LED|Controller für|Meldeweg|PWM|Bauform|Anzeige|Speicher|SD-Karte|Relais oder Eingang|geschalteter Ausgang)/
/** offener Punkt aus dem Satz → Art in der Liste: Dieselbe Lücke soll nicht zweimal dastehen */
const SAME: [RegExp, RegExp][] = [[/schrittmotor/i, /^Schrittmotor/], [/potentiometer|analog|bodenfeucht/i, /^(?:Analogeingang|4–20-mA|NTC)/], [/4-polig/i, /^Anschluss für 4-pol/], [/^\d+ Taster/, /^Taster/], [/motortreiber/i, /^Motorausgang/], [/drehgeber/i, /^Drehgeber/], [/NTC/, /^NTC/], [/solar/i, /^Solar/], [/lora/i, /^LoRa/], [/not-?aus/i, /^Not-Aus/]]
/** Hauptfunktionen, die fehlen. decided: Punkte, die der Nutzer ausdrücklich so entschieden hat */
export function mainGaps(cov: Pick<FullCoverage, 'open' | 'by_hand' | 'unassigned'>, fns: readonly Fn[], plan: DesignPlan, decided: readonly string[] = [], said: readonly string[] = []): Gap[] {
  const label = (o: string) => o.replace(/\s*\((?!mehr).*$/, '').trim(), done = decided.map(d => missingLabel(d).toLowerCase())
  const out: Gap[] = checkFns(fns, plan, said)
  for (const o of cov.open) {
    const l = label(o)
    if (/^Nicht zugeordnet/.test(o)) continue
    if (SIDE.test(o) || NUMBER.test(l) || done.some(d => d.length > 2 && (l.toLowerCase().includes(d) || d.includes(l.toLowerCase())))) continue
    if (SAME.some(([a, g]) => a.test(l) && out.some(x => g.test(x.what)))) continue
    if (!out.some(x => x.what.toLowerCase().includes(l.toLowerCase()))) out.push({ what: /gebaut ist|geplant|bis/.test(o) ? o : l, how: cov.by_hand.find(h => o.startsWith(h.what))?.how ?? '' })
  }
  for (const u of cov.unassigned) if (u.needs && !SOFT_NEED.test(u.needs)) out.push({ what: `„${u.quote}"`, how: `nötig: ${u.needs}` })
  // „Sensor" sagt nichts mehr, wenn der Fühler schon beim Namen genannt ist
  const named = out.filter(g => !/^Sensor \(/.test(g.what))
  return (named.some(g => /fühler|eingang|eingänge|analog|NTC/i.test(g.what)) ? named : out).slice(0, 12)
}
/** Forderung ohne Liste: Bitte an den Assistenten */
export const fnsText = (given: boolean, gaps: readonly Gap[]): string => (given ? '' : 'functions fehlt: Den Wunsch selbst in Funktionen zerlegen (jede Last, jeder Motor, Sensor, Eingang, Anschluss, jede Versorgung mit kind, name, count, volts, amps) und plan_design damit noch einmal aufrufen; BoardLab übernimmt Zahl, Spannung und Strom daraus und prüft den Plan dagegen. ')
  + (gaps.length ? `Hauptfunktion fehlt oder ist zu klein (main_missing): ${gaps.map(g => g.what).join('; ')}. Erst ergänzen, soweit how einen Weg nennt; was nicht geht, dem Nutzer vor dem Bau klar sagen – so gebaut heißt das Urteil „nicht fertig". ` : '')
export const noFirmware = (r: Requirements): string => `Ohne Programmieren gewünscht: ${controllerShort(r.mcu)} tut ohne eigene Firmware nichts`
