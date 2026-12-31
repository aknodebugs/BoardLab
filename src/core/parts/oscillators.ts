// Quarzoszillator der Controller: was er mindestens an Verstärkung mitbringt. Die Datenblätter nennen zwei verschiedene Größen, darum steht die Art bei jedem Wert:
//  'krit'  größte zulässige kritische Steilheit des Quarzes (Gm_crit_max): Die Sicherheit (Faktor 5 bei ST) ist schon eingerechnet
//  'gm'    Steilheit des Verstärkers selbst: Sie muss mindestens das Fünffache der kritischen Steilheit sein (ST AN2867)
import { gelesen, NOT_READ } from './origin'
import type { Footprint } from '../model'
import { catalogNote } from './catalog'
import { quantities } from '../export/partSpec'

export type GmKind = 'krit' | 'gm'
export interface OscRow {
  re: RegExp; /** Uhrenquarz 32,768 kHz (sonst der schnelle Oszillator) */ slow?: boolean; kind: GmKind
  /** A/V; mehrere Werte = Treiberstufen, die die Firmware einstellt, kleinste zuerst */ gm: number[]
  /** Name des Registers der Treiberstufe */ by?: string; src: string
}
/** Sicherheit zwischen Steilheit und kritischer Steilheit (ST AN2867, Kap. „Gain margin of the oscillator") */
export const MARGIN = 5
const st = (doc: string, place: string) => gelesen(`ST ${doc}`, place, '2026-12-31'), LSE4 = [0.5e-6, 0.75e-6, 1.7e-6, 2.7e-6]
export const OSC: OscRow[] = [
  { re: /STM32G431/, kind: 'krit', gm: [1.5e-3], src: st('DS12589 Rev 6', 'Tab. 40 „HSE oscillator characteristics", Gm') }, { re: /STM32G431/, slow: true, kind: 'krit', gm: LSE4, by: 'LSEDRV', src: st('DS12589 Rev 6', '„LSE oscillator characteristics", Gmcritmax') },
  { re: /STM32G031/, kind: 'krit', gm: [1.5e-3], src: st('DS12992 Rev 4', '„HSE oscillator characteristics", Gm') }, { re: /STM32G031/, slow: true, kind: 'krit', gm: LSE4, by: 'LSEDRV', src: st('DS12992 Rev 4', '„LSE oscillator characteristics", Gmcritmax') },
  { re: /STM32F103.[8B]/, kind: 'gm', gm: [25e-3], src: st('DS5319 Rev 20', 'Tab. 22 „HSE 4-16 MHz oscillator characteristics", gm') }, { re: /STM32F103.[8B]/, slow: true, kind: 'gm', gm: [5e-6], src: st('DS5319 Rev 20', '„LSE oscillator characteristics", gm') },
  { re: /STM32F030/, kind: 'gm', gm: [10e-3], src: st('DS9773 Rev 5', '„HSE oscillator characteristics", gm') }, { re: /STM32F030/, slow: true, kind: 'gm', gm: [5e-6, 8e-6, 15e-6, 25e-6], by: 'LSEDRV', src: st('DS9773 Rev 5', '„LSE oscillator characteristics", gm') },
  { re: /STM32F411/, kind: 'krit', gm: [1e-3], src: st('DS10314 Rev 8', '„HSE oscillator characteristics", Gm_crit_max') }, { re: /STM32F411/, slow: true, kind: 'krit', gm: [0.56e-6, 1.5e-6], by: 'LSEMOD', src: st('DS10314 Rev 8', '„LSE oscillator characteristics", Gm_crit_max') },
  { re: /STM32F40[57]/, kind: 'krit', gm: [1e-3], src: st('DS8626 Rev 12', 'Tab. 32 „HSE 4-26 MHz oscillator characteristics", Gmcritmax') }, { re: /STM32F40[57]/, slow: true, kind: 'krit', gm: [0.56e-6], src: st('DS8626 Rev 12', '„LSE oscillator characteristics", Gmcritmax') },
  { re: /STM32H74[23]/, kind: 'krit', gm: [1.5e-3], src: st('DS12110 Rev 11', '„4-48 MHz HSE oscillator characteristics", Gmcritmax') }, { re: /STM32H74[23]/, slow: true, kind: 'krit', gm: LSE4, by: 'LSEDRV', src: st('DS12110 Rev 11', '„Low-speed external user clock characteristics", Gmcritmax') },
  { re: /STM32L432/, slow: true, kind: 'krit', gm: LSE4, by: 'LSEDRV', src: st('DS11451 Rev 4', '„LSE oscillator characteristics", Gmcritmax') }
]
/** Anschlüsse und Frequenzbereich des schnellen und des langsamen Oszillators. hz: zulässige Quarzfrequenz (Hz); der Uhrenquarz hat überall 32,768 kHz */
export interface OscPins { re: RegExp; fast: string[]; slow: string[]; hz: [number, number]; src: string }
const LSE_PINS = ['PC14', 'PC15']
export const OSC_PINS: OscPins[] = [
  { re: /STM32G431/, fast: ['PF0', 'PF1'], slow: LSE_PINS, hz: [4e6, 48e6], src: st('DS12589 Rev 6', 'S. 45 und 100') }, { re: /STM32G031/, fast: ['PF0', 'PF1'], slow: LSE_PINS, hz: [4e6, 48e6], src: st('DS12992 Rev 4', 'S. 34, 36 und 61') },
  { re: /STM32F103.[8B]/, fast: ['PD0', 'PD1'], slow: LSE_PINS, hz: [4e6, 16e6], src: st('DS5319 Rev 20', 'S. 26, 28 und 52') }, { re: /STM32F030/, fast: ['PF0', 'PF1'], slow: LSE_PINS, hz: [4e6, 32e6], src: st('DS9773 Rev 5', 'S. 25, 28 und 53') },
  { re: /STM32F411/, fast: ['PH0', 'PH1'], slow: LSE_PINS, hz: [4e6, 26e6], src: st('DS10314 Rev 8', 'S. 35, 40 und 87') }, { re: /STM32F40[57]/, fast: ['PH0', 'PH1'], slow: LSE_PINS, hz: [4e6, 26e6], src: st('DS8626 Rev 12', 'S. 52 und 105') },
  { re: /STM32H74[23]/, fast: ['PH0', 'PH1'], slow: LSE_PINS, hz: [4e6, 48e6], src: st('DS12110 Rev 11', 'S. 55, 66 und 125') }, { re: /STM32L432/, fast: [], slow: LSE_PINS, hz: [4e6, 48e6], src: st('DS11451 Rev 4', 'S. 51') },
  { re: /RP2040/, fast: ['XIN', 'XOUT'], slow: [], hz: [1e6, 15e6], src: gelesen('Raspberry Pi RP2040 Datasheet', 'S. 211, „Crystal Oscillator (XOSC)"', '2026-12-31') }
]
/** Namensteile des Uhrenoszillators und des schnellen Oszillators, ohne Unterstriche. OSCI und OSCO allein sagen nichts: So heißen auch die Pins reiner Uhrenbausteine */
const SLOW_NAME = /^(E?XTAL|OSC|XIN|XOUT|X)32|^32K|^T?XTAL32|^TOSC\d?$|^XL[12]$|^(RTC|LS?F?)_?(E?XTAL|X\d?|XIN|XOUT|OSC)|^LSE|^SOSC/, FAST_NAME = /^OSC(IN|OUT)$|^E?XTAL([12INOP]|IN|OUT)?$|^X(IN|OUT|I|O|C1|C2)$|^HF?S?E?X(TAL|IN|OUT)|^HSE/
export type OscKind = 'fast' | 'slow' | 'both' | 'none'
/** Zu welchem Oszillator ein Anschluss gehört: aus der Tabelle des Bausteins und aus seinem Namen. Trägt er beide Namen (XTAL1/TOSC1), gilt er für beide; 'none' = hier sitzt sicher keiner */
export function oscPin(row: OscPins | undefined, pin: string): OscKind | undefined {
  const known = (t: string) => SLOW_NAME.test(t) || FAST_NAME.test(t) || !!row && [...row.fast, ...row.slow].includes(t)
  // „OSC32_IN" gehört zusammen, „PB6_XTAL1_TOSC1" sind drei Namen
  const l = pin.toUpperCase().split(/[^A-Z0-9_]+/).filter(Boolean).flatMap(t => known(t.replace(/_/g, '')) ? [t.replace(/_/g, '')] : t.split('_')), slow = l.some(t => SLOW_NAME.test(t) || row?.slow.includes(t)), fast = l.some(t => !SLOW_NAME.test(t) && FAST_NAME.test(t) || row?.fast.includes(t))
  return slow && fast ? 'both' : slow ? 'slow' : fast ? 'fast' : row && l.some(t => /^P[A-K]\d{1,2}$/.test(t)) ? 'none' : undefined
}
/** Bausteine, die die Lastkapazität selbst mitbringen und einstellen */
export const OWN_LOAD = /STM32W[BL]|NRF53|EFR32|CC13|CC26|ESP32|SI535|DS3231|PCF85[26]3/

/** Parallelkapazität C0 (F): üblicher Höchstwert im Gehäuse 3225 und HC-49, Untergrenze kleiner Bauformen; Uhrenquarz 0,8 bis 2 pF (Richtwerte) */
export const C0_GUIDE = { fast: [1e-12, 7e-12], slow: [0.8e-12, 2e-12] } as const, C0_SRC = `Parallelkapazität als Richtwert: ${NOT_READ}`
export interface CrystalData { hz?: number; esr?: number; cl?: number; c0?: number; src: string }
const fieldOf = (f: Footprint, re: RegExp) => Object.entries(f.props).find(([k, v]) => v && re.test(k.trim()))?.[1]
/** Kennwerte eines Quarzes aus Feldern, Wert und Katalogtext */
export function crystalData(f: Footprint): CrystalData {
  const n = catalogNote(f), d = n && /crystal/i.test(`${n.category} ${n.descr}`) ? (n.descr ?? '') : '', one = (u: string) => { const l = [...new Set(quantities(d, u).map(q => q.v).filter(v => v > 0))]; return l.length === 1 ? l[0] : undefined }
  const text = (s: string | undefined, u: string) => { const l = s ? quantities(s, u).map(q => q.v).filter(v => v > 0) : []; return l.length === 1 ? l[0] : undefined }, own = `${f.value} ${f.props.Comment ?? ''}`
  const hz = (s: string) => { const m = /(\d+(?:[.,]\d+)?)\s*([kM])Hz/i.exec(s); return m ? +m[1].replace(',', '.') * (m[2].toUpperCase() === 'M' ? 1e6 : 1e3) : undefined }
  const load = text(fieldOf(f, /^(cl|load.?cap\w*|lastkapazit.t)$/i), 'F') ?? text(own, 'F') ?? one('F'), esr = text(fieldOf(f, /^(esr|r1|rm|series.?resistance|serienwiderstand)$/i), 'Ω') ?? text(own, 'Ω') ?? one('Ω')
  return { hz: hz(own) ?? hz(d) ?? (/(?<!\d)32[.,]768(?!\d)/.test(own) ? 32768 : undefined), esr, cl: load !== undefined && load < 100e-12 ? load : undefined, c0: text(fieldOf(f, /^(c0|shunt.?cap\w*|parallelkapazit.t)$/i), 'F'), src: d ? `Katalogtext von ${n!.code}` : 'Angaben am Bauteil' }
}
