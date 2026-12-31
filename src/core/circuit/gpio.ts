// GPIO-Nummer eines Controller-Anschlusses. Eine reine Pad-Nummer ist bei Chips und Modulen die Nummer des Gehäuseanschlusses, nicht des
// GPIO (WROOM-32: Anschluss 24 = IO2) – ohne Pinnamen bleibt die Zuordnung darum leer, statt falsch zu sein.
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { avrNr } from '../firmware/avrChips'
import { steckplatine, targetOf, type Target } from '../firmware/target'
import { padRoles } from '../review/voltages'

/** STM32: Nummer hinter dem Namen PA0 … PG15; beim SAMD reicht ein Port bis 31, PA16 … PB31 liegen ab 512. Sie liegt über allen Arduino-Nummern: Eine bloße Zahl im Sketch meint je nach Platine einen anderen Pin und trifft darum keinen */
export const stmPin = (port: string, bit: number) => bit < 16 ? 128 + 16 * (port.charCodeAt(0) - 65) + bit : 512 + 32 * (port.charCodeAt(0) - 65) + bit
/** GPIO-Nummer aus dem Pinnamen eines Controllers: GPIO24, IO5, GP3 und beim ATmega die Arduino-Nummer (PD0–7 = 0–7, PB0–5 = 8–13, PC0–5 = 14–19) */
export function gpioOfPin(name: string, target: Pick<Target, 'id' | 'uart' | 'port'> & Partial<Pick<Target, 'chip' | 'analog'>>): number | undefined {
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
  const st = target.id === 'arm' && /(?:^|[^A-Z])P([A-G])(\d{1,2})(?!\d)/.exec(n)
  if (st && +st[2] < (target.port ?? 16)) return stmPin(st[1], +st[2])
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
