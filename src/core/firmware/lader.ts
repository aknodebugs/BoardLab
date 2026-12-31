// Liest fertige Programme: Intel-HEX, ELF, UF2 und rohe Abbilder. Der Inhalt ist fremd: Jede Länge und jede Adresse wird geprüft, bevor
// etwas kopiert wird, und ausgeführt wird hier nichts. Was sich nicht rechnen lässt (ESP32, STM32 …), wird erkannt und beim Namen genannt.
//
// Quellen: Intel „Hexadecimal Object File Format Specification" (1988); „Tool Interface Standard (TIS) Executable and Linking Format";
// Microsoft „USB Flashing Format (UF2)"; Espressif, esptool-Dokumentation „Firmware Image Format".
import type { AvrChip } from './avrChips'

/** Fehler in der Datei, mit einem Satz für den Nutzer */
export class LadeFehler extends Error {}
export interface Stueck { adr: number; bytes: Uint8Array }
export type Familie = 'avr' | 'rp2040' | 'rp2350' | 'esp' | 'arm' | 'riscv' | 'andere'
export interface Abbild {
  art: 'hex' | 'elf' | 'uf2' | 'bin'
  stuecke: Stueck[]
  /** Controllerfamilie, soweit die Datei sie verrät */
  familie?: Familie
  /** genauer Chip aus der Datei, z. B. „atmega328p" oder „ESP32-S3" */
  chip?: string
  /** Einsprung laut ELF */
  start?: number
}

/** Größer ist kein Programm für einen Controller; ELF-Dateien enthalten dazu noch Angaben für die Fehlersuche */
export const DATEI_MAX = 64 * 2 ** 20
const INHALT_MAX = 16 * 2 ** 20, STUECKE_MAX = 200_000

const text = (b: Uint8Array, von: number, bis: number) => { let s = ''; for (let i = von; i < bis && i < b.length && b[i]; i++) s += String.fromCharCode(b[i]); return s }
/** Aneinandergrenzende Stücke zusammenlegen */
function sammle(l: Stueck[]): Stueck[] {
  const out: { adr: number; teile: Uint8Array[]; n: number }[] = []
  for (const s of [...l].sort((a, b) => a.adr - b.adr)) { const z = out.at(-1); if (z && z.adr + z.n === s.adr) { z.teile.push(s.bytes); z.n += s.bytes.length } else out.push({ adr: s.adr, teile: [s.bytes], n: s.bytes.length }) }
  return out.map(({ adr, teile, n }) => { const bytes = new Uint8Array(n); let o = 0; for (const t of teile) { bytes.set(t, o); o += t.length } return { adr, bytes } })
}

export function liesHex(roh: Uint8Array): Abbild {
  const zeilen = new TextDecoder('latin1').decode(roh).split(/\r\n|\r|\n/), stuecke: Stueck[] = []
  let basis = 0, ende = false, n = 0
  for (let k = 0; k < zeilen.length && !ende; k++) {
    const z = zeilen[k].trim(); if (!z) continue
    const nein = (warum: string) => new LadeFehler(`HEX-Datei, Zeile ${k + 1}: ${warum}`)
    if (!/^:(?:[0-9A-Fa-f]{2}){5,}$/.test(z)) throw nein('kein gültiger Eintrag. Ist die Datei vollständig?')
    const b = new Uint8Array((z.length - 1) / 2); let sum = 0
    for (let i = 0; i < b.length; i++) { b[i] = parseInt(z.slice(1 + 2 * i, 3 + 2 * i), 16); sum += b[i] }
    if (b.length !== b[0] + 5) throw nein('die Länge stimmt nicht.')
    if (sum & 255) throw nein('die Prüfsumme stimmt nicht, die Datei ist beschädigt.')
    const daten = b.subarray(4, 4 + b[0]), adr = b[1] << 8 | b[2]
    switch (b[3]) {
      case 0: if (daten.length) { stuecke.push({ adr: basis + adr, bytes: daten }); n += daten.length } if (n > INHALT_MAX || stuecke.length > STUECKE_MAX) throw new LadeFehler('Die HEX-Datei ist zu groß.'); break
      case 1: ende = true; break
      case 2: case 4: if (daten.length !== 2) throw nein('die Adressangabe ist falsch.'); basis = (daten[0] << 8 | daten[1]) * (b[3] === 2 ? 16 : 65536); break
      case 3: case 5: break // Startadresse: für AVR ohne Bedeutung
      default: throw nein(`unbekannte Satzart ${b[3]}.`)
    }
  }
  if (!ende) throw new LadeFehler('Der HEX-Datei fehlt der Schluss. Sie ist unvollständig.')
  if (!stuecke.length) throw new LadeFehler('Die HEX-Datei enthält kein Programm.')
  return { art: 'hex', stuecke: sammle(stuecke) }
}

const MASCHINE: Record<number, Familie> = { 83: 'avr', 40: 'arm', 94: 'esp', 243: 'riscv' }
export function liesElf(b: Uint8Array): Abbild {
  const kaputt = () => new LadeFehler('Die ELF-Datei ist beschädigt oder unvollständig.')
  if (b.length < 52) throw kaputt()
  if (b[4] !== 1 || b[5] !== 1) throw new LadeFehler('Diese ELF-Datei ist kein Programm für einen Mikrocontroller (erwartet: 32 Bit, Little Endian).')
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), u16 = (o: number) => { if (o + 2 > b.length) throw kaputt(); return v.getUint16(o, true) }, u32 = (o: number) => { if (o + 4 > b.length) throw kaputt(); return v.getUint32(o, true) }
  const m = u16(18), familie = MASCHINE[m] ?? 'andere'
  if (u16(16) !== 2) throw new LadeFehler('Diese ELF-Datei ist kein fertiges Programm, sondern ein Zwischenergebnis (Objektdatei oder Bibliothek).')
  const phoff = u32(28), phn = u16(44), phs = u16(42), shoff = u32(32), shn = u16(48), shs = u16(46), stuecke: Stueck[] = []
  let n = 0
  for (let i = 0; i < phn; i++) {
    const o = phoff + i * phs; if (u32(o) !== 1) continue
    const off = u32(o + 4), adr = u32(o + 12), len = u32(o + 16)
    if (!len) continue
    if (off + len > b.length || (n += len) > INHALT_MAX) throw kaputt()
    stuecke.push({ adr, bytes: b.slice(off, off + len) })
  }
  if (!stuecke.length) throw new LadeFehler('Die ELF-Datei enthält kein Programm.')
  // Chip laut Übersetzer: Abschnitt „.note.gnu.avr.deviceinfo"
  let chip: string | undefined
  if (familie === 'avr' && shn && shn < 1000) {
    const names = shoff + u16(50) * shs, str = names + 40 <= b.length ? u32(names + 16) : 0
    for (let i = 0; i < shn; i++) {
      const o = shoff + i * shs; if (o + 40 > b.length) break
      if (text(b, str + u32(o), str + u32(o) + 64) !== '.note.gnu.avr.deviceinfo') continue
      const off = u32(o + 16), len = Math.min(u32(o + 20), 4096), t = /at(?:mega|tiny|xmega)\w+/.exec(new TextDecoder('latin1').decode(b.subarray(off, off + len))); chip = t?.[0]
    }
  }
  const rp = familie === 'arm' && stuecke.some(s => s.adr >= 0x10000000 && s.adr < 0x11000000) && stuecke.every(s => (s.adr >= 0x10000000 && s.adr < 0x11000000) || (s.adr >= 0x20000000 && s.adr < 0x20082000))
  return { art: 'elf', stuecke, familie: rp ? 'rp2040' : familie, ...(chip ? { chip } : {}), start: u32(24) }
}

/** UF2-Kennungen (Verzeichnis „uf2families.json" der Spezifikation) */
const UF2: Record<number, [Familie, string]> = { 0xe48bff56: ['rp2040', 'RP2040'], 0xe48bff59: ['rp2350', 'RP2350'], 0xe48bff5a: ['rp2350', 'RP2350 (RISC-V)'], 0x1c5f21b0: ['esp', 'ESP32'], 0xbfdd4eee: ['esp', 'ESP32-S2'], 0xc47e5767: ['esp', 'ESP32-S3'], 0xd42ba06c: ['esp', 'ESP32-C3'], 0x540ddf62: ['esp', 'ESP32-C6'], 0x68ed2b88: ['arm', 'SAMD21'], 0x55114460: ['arm', 'SAMD51'], 0xada52840: ['arm', 'nRF52840'], 0x5ee21072: ['arm', 'STM32F1'], 0x57755a57: ['arm', 'STM32F4'], 0x4c71240a: ['arm', 'STM32G4'] }
export function liesUf2(b: Uint8Array): Abbild {
  if (b.length < 512 || b.length % 512) throw new LadeFehler('Die UF2-Datei ist unvollständig.')
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), stuecke: Stueck[] = []
  let fam: number | undefined, n = 0
  for (let o = 0; o < b.length; o += 512) {
    if (v.getUint32(o, true) !== 0x0a324655 || v.getUint32(o + 4, true) !== 0x9e5d5157 || v.getUint32(o + 508, true) !== 0x0ab16f30) throw new LadeFehler(`UF2-Datei, Block ${o / 512 + 1}: beschädigt.`)
    const flags = v.getUint32(o + 8, true), len = v.getUint32(o + 16, true); if (flags & 1) continue // nicht für den Hauptspeicher
    if (len > 476) throw new LadeFehler(`UF2-Datei, Block ${o / 512 + 1}: beschädigt.`)
    const f = flags & 0x2000 ? v.getUint32(o + 28, true) : undefined
    fam ??= f; if (f !== undefined && f !== fam) continue // Datei für mehrere Controller: der erste gilt
    if ((n += len) > INHALT_MAX) throw new LadeFehler('Die UF2-Datei ist zu groß.')
    stuecke.push({ adr: v.getUint32(o + 12, true), bytes: b.slice(o + 32, o + 32 + len) })
  }
  if (!stuecke.length) throw new LadeFehler('Die UF2-Datei enthält kein Programm.')
  const k = fam !== undefined ? UF2[fam] : undefined
  return { art: 'uf2', stuecke: sammle(stuecke), familie: k?.[0] ?? 'andere', ...(k ? { chip: k[1] } : {}) }
}

/** Zielchip eines ESP-Abbilds: Feld „Chip ID" im erweiterten Kopf */
const ESP: Record<number, string> = { 0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6', 16: 'ESP32-H2' }
/** Art der Datei am Inhalt erkennen, die Endung hilft nur bei rohen Abbildern */
export function liesAbbild(name: string, b: Uint8Array): Abbild {
  if (b.length > DATEI_MAX) throw new LadeFehler(`„${name}" ist mit ${Math.round(b.length / 2 ** 20)} MB zu groß für ein Controller-Programm.`)
  if (!b.length) throw new LadeFehler(`„${name}" ist leer.`)
  if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) return liesElf(b)
  if (b[0] === 0x55 && b[1] === 0x46 && b[2] === 0x32 && b[3] === 0x0a) return liesUf2(b)
  if (/\.(hex|ihx|eep)$/i.test(name) || (b[0] === 0x3a && /^:[0-9A-Fa-f]{10}/.test(text(b, 0, 11)))) return liesHex(b)
  const endung = /\.(elf|axf|uf2)$/i.exec(name)?.[1]; if (endung) throw new LadeFehler(`„${name}" ist keine ${endung.toUpperCase()}-Datei oder beschädigt.`)
  if (b.length > INHALT_MAX) throw new LadeFehler(`„${name}" ist zu groß.`)
  if (b[0] === 0xe9 && b.length > 24 && b[1] > 0 && b[1] <= 16) {
    // Der erweiterte Kopf endet mit einem Merker 0 oder 1; ohne ihn ist es ein ESP8266
    const id = b[12] | b[13] << 8, neu = ESP[id] !== undefined && b[23] <= 1 && b[14] < 100
    return { art: 'bin', stuecke: [{ adr: 0, bytes: b.slice() }], familie: 'esp', chip: neu ? ESP[id] : 'ESP8266' }
  }
  return { art: 'bin', stuecke: [{ adr: 0, bytes: b.slice() }] }
}

/** Chip am Aufbau der Interrupttabelle erkennen: So viele Sprünge stehen am Anfang. undefined = nicht eindeutig */
export function chipAusTabelle(flash: Uint8Array): AvrChip | undefined {
  const w = (i: number) => flash[2 * i] | flash[2 * i + 1] << 8
  let lang = 0; while (lang < 80 && (w(2 * lang) & 0xfe0e) === 0x940c) lang++
  // Beim ATmega2560 folgen auf die Tabelle weitere Sprünge (Sprungbretter in den oberen Speicher)
  if (lang) return lang >= 57 ? 'atmega2560' : ({ 26: 'atmega328p', 43: 'atmega32u4' } as Record<number, AvrChip>)[lang]
  let kurz = 0; while (kurz < 40 && (w(kurz) & 0xf000) === 0xc000) kurz++
  return kurz === 15 ? 'attiny85' : undefined
}
/** Flash und EEPROM eines AVR aus dem Abbild. In ELF-Dateien liegen EEPROM, Sicherungen und Kennung bei 0x810000 und darüber */
export function avrSpeicher(a: Abbild, flash: number, eeprom: number): { flash: Uint8Array; eeprom?: Uint8Array } {
  const f = new Uint8Array(flash).fill(0xff); let e: Uint8Array | undefined, hoch = 0
  for (const s of a.stuecke) {
    if (s.adr >= 0x810000 && s.adr < 0x820000) { e ??= new Uint8Array(eeprom).fill(0xff); if (s.adr - 0x810000 + s.bytes.length <= eeprom) e.set(s.bytes, s.adr - 0x810000); continue }
    if (s.adr >= 0x800000) continue
    if (s.adr + s.bytes.length > flash) throw new LadeFehler(`Das Programm reicht bis Adresse 0x${(s.adr + s.bytes.length - 1).toString(16)}, der Controller hat aber nur ${flash / 1024} KB Programmspeicher. Die Datei ist für einen anderen Controller übersetzt.`)
    f.set(s.bytes, s.adr); hoch = Math.max(hoch, s.adr + s.bytes.length)
  }
  if (!hoch) throw new LadeFehler('Die Datei enthält kein Programm für den Programmspeicher.')
  return { flash: f.slice(0, hoch), ...(e ? { eeprom: e } : {}) }
}
