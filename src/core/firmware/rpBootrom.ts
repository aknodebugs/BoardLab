// Ersatz für das Bootrom des RP2040. Das Original liegt BoardLab nicht bei: Teile davon (Gleitkomma) dürfen nur auf echten Controllern
// laufen. Nachgebildet ist hier allein die Schnittstelle, die das Datenblatt beschreibt (RP2040 Datasheet, Abschnitt 2.8.3, Tabellen 164
// bis 172): die Verzeichnisse an festen Adressen und das, was die Funktionen dahinter tun. Springt das Programm eine an, rechnet sie
// rp2040.ts hier aus und kehrt zurück. Was fehlt, hält das Programm mit einer klaren Meldung an.

/** Was eine Funktion vom Controller braucht */
export interface RomWelt {
  r: Uint32Array
  lies8(adr: number): number; schreib8(adr: number, v: number): void; lies16(adr: number): number; lies32(adr: number): number
  flash: Uint8Array
}
/** Rechenzeit in Takten, dazu Wartezeit in ns (Flash löschen und beschreiben) */
type Dauer = number | { takte: number; ns: number }
interface Rom { name: string; f(w: RomWelt): Dauer }

/** Hält das Programm an; der Text steht in der Oberfläche */
export class RomHalt extends Error {}

const FUNKTIONEN = 0x1000, ANZAHL = 256
const puffer = new DataView(new ArrayBuffer(8))
const flach = (x: number, klein: number) => Number.isNaN(x) ? Infinity : Math.abs(x) < klein ? Object.is(x, -0) || x < 0 ? -0 : 0 : x
// Laut Datenblatt (2.8.3.2.1): Denormale zählen als Null, NaN als Unendlich – am Eingang wie am Ausgang
const F_MIN = 2 ** -126, D_MIN = 2 ** -1022
const f32 = (u: number) => { puffer.setUint32(0, u); return flach(puffer.getFloat32(0), F_MIN) }
const f64 = (lo: number, hi: number) => { puffer.setUint32(0, hi); puffer.setUint32(4, lo); return flach(puffer.getFloat64(0), D_MIN) }
const zuF = (r: Uint32Array, x: number, i = 0) => { puffer.setFloat32(0, flach(Math.fround(x), F_MIN)); r[i] = puffer.getUint32(0) }
const zuD = (r: Uint32Array, x: number, i = 0) => { puffer.setFloat64(0, flach(x, D_MIN)); r[i + 1] = puffer.getUint32(0); r[i] = puffer.getUint32(4) }
const zu64 = (r: Uint32Array, x: bigint) => { r[0] = Number(BigInt.asUintN(32, x)); r[1] = Number(BigInt.asUintN(32, x >> 32n)) }
const i64 = (r: Uint32Array) => BigInt.asIntN(64, BigInt(r[1]) << 32n | BigInt(r[0])), u64 = (r: Uint32Array) => BigInt(r[1]) << 32n | BigInt(r[0])
/** Abrunden und auf den Bereich begrenzen */
const ganz = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(x)))
const ganz64 = (x: number, lo: bigint, hi: bigint) => { const f = Math.floor(x); if (f >= 2 ** 64) return hi; if (f <= -(2 ** 64)) return lo; const b = BigInt(f); return b < lo ? lo : b > hi ? hi : b }
/** 64-Bit-Zahl so auf 53 Bit kürzen, dass das spätere Runden auf einfache Genauigkeit stimmt: abgeschnittene Bits bleiben im letzten Bit sichtbar */
function fuerFloat(v: bigint): number {
  const a = v < 0n ? -v : v, k = a.toString(2).length - 53
  if (k <= 0) return Number(v)
  const m = a >> BigInt(k), rest = a & (1n << BigInt(k)) - 1n
  return (v < 0n ? -1 : 1) * Number(rest ? m | 1n : m) * 2 ** k
}
const I64 = [-(1n << 63n), (1n << 63n) - 1n] as const, U64 = [0n, (1n << 64n) - 1n] as const

/** Gleitkomma-Tabelle: Abstand in der Tabelle → Name, Takte (Mittel laut Datenblatt), einfache und doppelte Genauigkeit in einem */
function gleitkomma(d: boolean): Map<number, Rom> {
  const m = new Map<number, Rom>(), c = d ? 2 : 1, a = (r: Uint32Array) => d ? f64(r[0], r[1]) : f32(r[0]), b = (r: Uint32Array) => d ? f64(r[2], r[3]) : f32(r[1]), n = (r: Uint32Array) => r[c] | 0
  const aus = (r: Uint32Array, x: number) => d ? zuD(r, x) : zuF(r, x)
  const f = (ab: number, name: string, takte: number, g: (r: Uint32Array) => void) => m.set(ab, { name: (d ? '_d' : '_f') + name, f: w => { g(w.r); return takte } })
  f(0x00, 'add', d ? 91 : 71, r => aus(r, a(r) + b(r))); f(0x04, 'sub', d ? 95 : 74, r => aus(r, a(r) - b(r)))
  f(0x08, 'mul', d ? 155 : 58, r => aus(r, a(r) * b(r))); f(0x0c, 'div', d ? 183 : 71, r => aus(r, a(r) / b(r)))
  f(0x18, 'sqrt', d ? 169 : 63, r => { const x = a(r); aus(r, x < 0 ? -Infinity : Math.sqrt(x)) })
  f(0x1c, '2int', d ? 75 : 40, r => { r[0] = ganz(a(r), -0x80000000, 0x7fffffff) }); f(0x20, '2fix', d ? 74 : 39, r => { r[0] = ganz(a(r) * 2 ** n(r), -0x80000000, 0x7fffffff) })
  f(0x24, '2uint', d ? 63 : 39, r => { r[0] = ganz(a(r), 0, 0xffffffff) }); f(0x28, '2ufix', d ? 62 : 38, r => { r[0] = ganz(a(r) * 2 ** n(r), 0, 0xffffffff) })
  f(0x2c, 'aus_int', d ? 69 : 55, r => aus(r, r[0] | 0)); f(0x30, 'aus_fix', d ? 68 : 53, r => aus(r, (r[0] | 0) * 2 ** -(r[1] | 0)))
  f(0x34, 'aus_uint', d ? 64 : 54, r => aus(r, r[0])); f(0x38, 'aus_ufix', d ? 62 : 52, r => aus(r, r[0] * 2 ** -(r[1] | 0)))
  f(0x3c, 'cos', d ? 1617 : 587, r => aus(r, Math.cos(a(r)))); f(0x40, 'sin', d ? 1618 : 577, r => aus(r, Math.sin(a(r)))); f(0x44, 'tan', d ? 1891 : 653, r => aus(r, Math.tan(a(r))))
  f(0x48, 'sincos', d ? 1718 : 577, r => { const x = a(r); aus(r, Math.sin(x)); if (d) zuD(r, Math.cos(x), 2); else zuF(r, Math.cos(x), 1) })
  f(0x4c, 'exp', d ? 804 : 524, r => aus(r, Math.exp(a(r)))); f(0x50, 'ln', d ? 428 : 789, r => { const x = a(r); aus(r, x <= 0 ? -Infinity : Math.log(x)) })
  f(0x54, 'cmp', d ? 39 : 25, r => { const x = a(r), y = b(r); r[0] = x < y ? -1 : x > y ? 1 : 0 }); f(0x58, 'atan2', d ? 2168 : 667, r => aus(r, Math.atan2(a(r), b(r))))
  const rund = (v: bigint) => d ? Number(v) : fuerFloat(v)
  f(0x5c, 'aus_int64', d ? 55 : 62, r => aus(r, rund(i64(r)))); f(0x60, 'aus_fix64', d ? 56 : 60, r => aus(r, rund(i64(r)) * 2 ** -(r[2] | 0)))
  f(0x64, 'aus_uint64', d ? 50 : 58, r => aus(r, rund(u64(r)))); f(0x68, 'aus_ufix64', d ? 49 : 57, r => aus(r, rund(u64(r)) * 2 ** -(r[2] | 0)))
  f(0x6c, '2int64', d ? 64 : 54, r => zu64(r, ganz64(a(r), ...I64))); f(0x70, '2fix64', d ? 63 : 53, r => zu64(r, ganz64(a(r) * 2 ** n(r), ...I64)))
  f(0x74, '2uint64', d ? 53 : 42, r => zu64(r, ganz64(a(r), ...U64))); f(0x78, '2ufix64', d ? 52 : 41, r => zu64(r, ganz64(a(r) * 2 ** n(r), ...U64)))
  f(0x7c, d ? '2float' : '2double', d ? 23 : 15, r => { const x = a(r); if (d) zuF(r, x); else zuD(r, x) })
  return m
}

const MB = 2 ** 20
const menge = (n: number, was: string) => { if (n > 16 * MB) throw new RomHalt(`Das Programm will auf einmal ${n} Byte ${was}. So viel Speicher hat der RP2040 nicht; meist ist ein Zeiger oder eine Länge falsch.`); return n }
const setze: Rom['f'] = w => { const [p, c, n] = w.r; menge(n, 'füllen'); for (let i = 0; i < n; i++) w.schreib8(p + i, c & 0xff); return 14 + n / 2 }
const kopiere: Rom['f'] = w => { const [z, q, n] = w.r; menge(n, 'kopieren'); for (let i = 0; i < n; i++) w.schreib8(z + i, w.lies8(q + i)); return 14 + n / 2 }
const nichts: Rom['f'] = () => 100
const halt = (text: string): Rom['f'] => () => { throw new RomHalt(text) }
const bereich = (w: RomWelt, a: number, n: number, raster: number, was: string) => { if (a % raster || n % raster || a + n > w.flash.length) throw new RomHalt(`Das Programm will den Flash-Speicher ${was} (Adresse 0x${a.toString(16)}, ${n} Byte). Beides muss ein Vielfaches von ${raster} sein und in den Speicher passen.`) }

/** Verzeichnis der Funktionen: zwei Buchstaben → Nachbildung */
const FN: Record<string, Rom> = {
  P3: { name: '_popcount32', f: ({ r }) => { let x = r[0], n = 0; while (x) { x &= x - 1; n++ } r[0] = n; return 20 } },
  R3: { name: '_reverse32', f: ({ r }) => { let x = r[0], y = 0; for (let i = 0; i < 32; i++) { y = y << 1 | x & 1; x >>>= 1 } r[0] = y; return 22 } },
  L3: { name: '_clz32', f: ({ r }) => { r[0] = Math.clz32(r[0]); return 10 } },
  T3: { name: '_ctz32', f: ({ r }) => { const x = r[0]; r[0] = x ? 31 - Math.clz32(x & -x) : 32; return 11 } },
  MS: { name: '_memset', f: setze }, S4: { name: '_memset4', f: setze }, MC: { name: '_memcpy', f: kopiere }, C4: { name: '_memcpy44', f: kopiere },
  IF: { name: '_connect_internal_flash', f: nichts }, EX: { name: '_flash_exit_xip', f: nichts }, FC: { name: '_flash_flush_cache', f: nichts }, CX: { name: '_flash_enter_cmd_xip', f: nichts },
  // Dauer: Richtwerte für übliche 2-MB-Bausteine, 45 ms je 4-KB-Sektor und 0,4 ms je 256-Byte-Seite
  RE: { name: '_flash_range_erase', f: w => { const [a, n] = w.r; bereich(w, a, n, 4096, 'löschen'); w.flash.fill(0xff, a, a + n); return { takte: 200, ns: n / 4096 * 45e6 } } },
  RP: { name: '_flash_range_program', f: w => { const [a, q, n] = w.r; bereich(w, a, n, 256, 'beschreiben'); for (let i = 0; i < n; i++) w.flash[a + i] &= w.lies8(q + i); return { takte: 200, ns: n / 256 * 0.4e6 } } },
  UB: { name: '_reset_to_usb_boot', f: halt('Das Programm startet den Controller im USB-Bootmodus neu. Danach läuft es nicht weiter, bis ein Rechner neue Firmware überträgt.') },
  WV: { name: '_wait_for_vector', f: halt('Das Programm wartet wie der zweite Kern auf seinen Start. Den zweiten Kern bildet BoardLab nicht nach.') },
  DT: { name: '_debug_trampoline', f: halt('Das Programm ruft eine Hilfsfunktion für Debugger auf. Sie ist nicht nachgebildet.') },
  DE: { name: '_debug_trampoline_end', f: halt('Das Programm ruft eine Hilfsfunktion für Debugger auf. Sie ist nicht nachgebildet.') }
}
const code = (s: string) => s.charCodeAt(1) << 8 | s.charCodeAt(0)

/** Inhalt des Bootroms (16 KB) und die Nachbildung je Adresse */
export function baueBootrom(): { bild: Uint32Array; rom: Map<number, Rom> } {
  const b = new DataView(new ArrayBuffer(0x4000)), rom = new Map<number, Rom>()
  let naechste = FUNKTIONEN, frei = 0x100
  const lege = (r: Rom) => { const a = naechste; naechste += 4; rom.set(a, r); return a | 1 }
  // Startadresse und Fehlerbehandlung: Wer hierher springt, ist entgleist
  b.setUint32(0, 0x20042000, true)
  for (const [k, was] of [[1, 'springt zurück an den Anfang des Bootroms (Neustart von Hand)'], [2, 'löst eine nicht maskierbare Unterbrechung aus, für die es keine Behandlung hat'], [3, 'ist auf einen Hardware-Fehler gelaufen (HardFault), bevor es eine eigene Fehlerbehandlung eingerichtet hat']] as const) b.setUint32(4 * k, lege({ name: 'Start', f: halt(`Das Programm ${was}.`) }), true)
  // Kennung und Stand 3 (Chip-Fassung B2)
  b.setUint8(0x10, 0x4d); b.setUint8(0x11, 0x75); b.setUint8(0x12, 1); b.setUint8(0x13, 3)
  b.setUint16(0x18, lege({ name: 'rom_table_lookup', f: w => { let a = w.r[0]; const c = w.r[1] & 0xffff; for (let i = 0; i < 64; i++, a += 4) { const x = w.lies16(a); if (!x) break; if (x === c) { w.r[0] = w.lies16(a + 2); return 12 + 6 * i } } w.r[0] = 0; return 100 } }), true)
  const verzeichnis = (e: [string, number][]) => { const a = frei; for (const [s, p] of e) { b.setUint16(frei, code(s), true); b.setUint16(frei + 2, p, true); frei += 4 } b.setUint16(frei, 0, true); frei += 4; return a }
  const tabelle = (d: boolean) => {
    const a = frei, g = gleitkomma(d); frei += 0x80
    for (let k = 0; k < 0x80; k += 4) b.setUint32(a + k, lege(g.get(k) ?? { name: 'Gleitkomma', f: halt(`Das Programm ruft eine Gleitkomma-Funktion des Bootroms auf, die das Datenblatt als veraltet nennt (Tabelle ${d ? 171 : 170}, 0x${k.toString(16)}). Sie ist nicht nachgebildet.`) }), true)
    return a
  }
  const sf = tabelle(false), sd = tabelle(true), text = frei
  frei += 4 // leerer Text statt des Urheberhinweises, Kennung 0 für den Stand der Quellen
  b.setUint16(0x14, verzeichnis(Object.entries(FN).map(([s, r]) => [s, lege(r)])), true)
  b.setUint16(0x16, verzeichnis([['CR', text], ['GR', text], ['FS', FUNKTIONEN], ['FE', FUNKTIONEN], ['SF', sf], ['SD', sd]]), true)
  if (naechste > FUNKTIONEN + 4 * ANZAHL || frei > FUNKTIONEN) throw new Error('Bootrom-Ersatz: Platz reicht nicht')
  return { bild: new Uint32Array(b.buffer), rom }
}

/** Prüfsumme der zweiten Startstufe: CRC-32 ohne Spiegelung (Datenblatt 2.8.1.3.1) */
export function crcStartstufe(b: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < 252; i++) { c ^= b[i] << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? c << 1 ^ 0x04c11db7 : c << 1 }
  return c >>> 0
}
/** Startet der echte Controller dieses Programm? Leer = ja, sonst der Grund */
export function startFehler(flash: Uint8Array): string {
  if (flash.length < 0x108) return 'Das Programm ist zu kurz für den RP2040.'
  const d = new DataView(flash.buffer, flash.byteOffset, flash.length)
  if (d.getUint32(252, true) !== crcStartstufe(flash)) return 'Am Anfang des Flash-Speichers fehlt die Startstufe, oder ihre Prüfsumme stimmt nicht. Ein echter RP2040 startet das Programm nicht, er bleibt im USB-Bootmodus.'
  const sp = d.getUint32(0x100, true), pc = d.getUint32(0x104, true)
  if (sp < 0x20000000 || sp > 0x20042000 || !(pc & 1) || !(pc >= 0x10000100 && pc < 0x11000000 || pc >= 0x20000000 && pc < 0x20042000)) return 'Hinter der Startstufe steht kein Programm für den RP2040.'
  return ''
}
