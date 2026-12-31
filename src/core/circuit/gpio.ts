// GPIO-Nummer eines Controller-Anschlusses. Eine reine Pad-Nummer ist bei Chips und Modulen die Nummer des Gehäuseanschlusses, nicht des
// GPIO (WROOM-32: Anschluss 24 = IO2) – ohne Pinnamen bleibt die Zuordnung darum leer, statt falsch zu sein.
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { avrNr } from '../firmware/avrChips'
import { pinDa, portPin, steckplatine, TARGETS, targetOf, type Target } from '../firmware/target'
import { padRoles } from '../review/voltages'

/** Nummer eines STM32-Pins */
export const stmPin = (port: string, bit: number) => portPin(TARGETS.arm, port, bit)!
/** GPIO-Nummer aus dem Pinnamen eines Controllers: GPIO24, IO5, GP3 und beim ATmega die Arduino-Nummer (PD0–7 = 0–7, PB0–5 = 8–13, PC0–5 = 14–19) */
export function gpioOfPin(name: string, target: Pick<Target, 'id' | 'uart' | 'ports'> & Partial<Pick<Target, 'chip' | 'analog'>>): number | undefined {
  const n = name.toUpperCase(), g = /(?:^|[^A-Z])(?:GPIO|IO|GP)_?(\d{1,2})(?!\d)/.exec(n)
  if (g) return +g[1]
  const u = target.uart && /^(?:U0?)?(TX|RX)D?0?$/.exec(n); if (u) return target.uart![u[1] === 'TX' ? 0 : 1]
  // Messeingänge des ESP32 mit eigenem Namen (ESP32 Datasheet, Tab. „Pin Description“: SENSOR_VP = GPIO36, SENSOR_VN = GPIO39)
  const s = target.id === 'esp32' && /^S(?:ENSOR)?_?V([PN])$|^V([PN])$/.exec(n); if (s) return (s[1] ?? s[2]) === 'P' ? 36 : 39
  if (target.id === 'esp8266' && /(?:^|[^A-Z])(?:TOUT|ADC0?|A0)(?![A-Z\d])/.test(n)) return 17 // A0
  if (target.id === 'avr' && target.chip) {
    const p = /(?:^|[^A-Z])P([A-HJ-L])([0-7])(?!\d)/.exec(n); if (p) return avrNr(target.chip, p[1], +p[2])
    const k = /^(?:A|ADC)(\d{1,2})$/.exec(n); return k ? target.analog?.[+k[1]] : undefined
  }
  const a = target.id === 'avr' && /(?:^|[^A-Z])P([BCD])([0-7])(?!\d)/.exec(n)
  const st = target.ports && (/(?:^|[^A-Z])P([A-Z])(\d{1,2})(?!\d)/.exec(n) ?? /(?:^|[^A-Z\d])P(\d)[._](\d{1,2})(?!\d)/.exec(n)), nr = st ? portPin(target, st[1], +st[2]) : undefined
  if (nr !== undefined) return nr
  if (a) { const k = +a[2]; return a[1] === 'D' ? k : a[1] === 'B' ? k < 6 ? 8 + k : undefined : k < 6 ? 14 + k : undefined }
  return undefined
}
/** GPIO-Nummern aller Anschlüsse eines Controllers (Pad-Nummer → GPIO): Pinname der Platine oder des Schaltplans, dann die Pad-Bezeichnung */
/** Aufgesteckte Controllerplatine: Name und mindestens acht erkannte GPIO müssen passen, „Pico" heißen auch Sicherungen und Stecker */
export const brettOf = (board: Board, f: Footprint) => { const b = steckplatine(`${f.value} ${f.lib}`); return b && gpioOfPart(board, f).size >= 8 ? b : undefined }
export function gpioOfPart(board: Board, f: Footprint): Map<string, number> {
  const t = targetOf(f.value), roles = padRoles(board, f), out = new Map<string, number>(), pins = f.pads.filter(p => isPin(p) && p.num)
  // Pads „0“, „1“ … neben „5V“ und „GND“ sind mit der GPIO-Nummer beschriftet; durchnummerierte Pads nicht
  const lettered = pins.some(p => /^(5V|3V3|3\.3V|G|GND|VIN|VCC|VDD)$/i.test(p.num))
  for (const p of pins) {
    const name = [p.pin, roles.get(p.num)].filter((x): x is string => !!x).map(n => gpioOfPin(n, t)).find(x => x !== undefined)
    const own = /^(?:IO|GPIO|GP|D|G|P)(\d{1,2})$/i.exec(p.num) ?? (lettered ? /^(\d{1,2})$/.exec(p.num) : null), g = name ?? (own ? +own[1] : undefined)
    if (g !== undefined) out.set(p.num, g)
  }
  return out
}

// ---------- Von Hand eingetragene Nummern ----------
type GpioCfg = { gpio: Record<string, number>; gpioNr?: 2 }
/** Nummern eintragen (null löscht). Vermerkt die Zählweise, damit sie beim Laden niemand für alte hält */
export function setzeGpio<C extends GpioCfg>(cfg: C, neu: Record<string, number | null>): C {
  const gpio = { ...cfg.gpio }; for (const [k, n] of Object.entries(neu)) if (n === null) delete gpio[k]; else gpio[k] = n
  return { ...cfg, gpio, gpioNr: 2 }
}
/**
 * Gespeicherte Nummern früherer Versionen auf die heutigen umrechnen. Bis 0.21 zählten alle ARM-Controller gleich: Port A bis G zu je 16 ab 128, beim SAMD Pin 16 bis 31
 * eines Ports ab 512. Heute liegt dort, wo früher PE0 stand, beim SAMD PA16. Ohne Vermerk der Zählweise gilt darum die alte. Was der Controller nicht hat oder was
 * keine Nummer war, fällt weg und steht in weg: Es darf nie still auf einen anderen Pin zeigen.
 */
export function alteNummern<C extends object>(board: Pick<Board, 'footprints'>, cfg: C): { cfg: C; weg: string[] } {
  const c = cfg as C & Partial<GpioCfg>, weg: string[] = []
  if (c.gpioNr === 2 || !c.gpio || typeof c.gpio !== 'object' || Array.isArray(c.gpio) || !Object.keys(c.gpio).length) return { cfg, weg }
  const gpio: Record<string, number> = {}
  for (const [key, n] of Object.entries(c.gpio)) {
    const f = board.footprints.find(x => key.startsWith(x.ref + '.') && x.pads.some(p => p.num === key.slice(x.ref.length + 1))) ?? board.footprints.find(x => x.ref === key.slice(0, key.lastIndexOf('.'))), t = f && targetOf(f.value)
    if (!Number.isInteger(n) || n < 0) { weg.push(key); continue }
    if (t && !pinDa(t, n) && n < 128) { weg.push(`${key} (P${n >> 5}.${String(n & 31).padStart(2, '0')})`); continue }
    if (n < 128 || (t && t.id !== 'arm')) { gpio[key] = n; continue }
    const oben = n >= 512, port = oben ? n - 512 >> 5 : n - 128 >> 4, bit = oben ? n - 512 & 31 : n - 128 & 15, name = port < 7 && (!oben || bit > 15) ? `P${String.fromCharCode(65 + port)}${bit}` : undefined
    const nr = t && name ? portPin(t, name[1], bit) : undefined
    if (nr === undefined) weg.push(name ? `${key} (${name})` : key); else gpio[key] = nr
  }
  return { cfg: { ...cfg, gpio, gpioNr: 2, ...(weg.length ? { gpioWeg: weg } : {}) }, weg }
}
