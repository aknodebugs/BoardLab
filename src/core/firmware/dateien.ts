// Dateien, die jemand auf den Controller zieht oder öffnet: Quelltext einzeln, als Ordner oder Zip und fertige Programme. Je Auswahl
// kommt heraus, was sich rechnen lässt, und sonst ein Satz, warum nicht. Gelesen wird nur, ausgeführt nichts.
//
// Mehrere Quelldateien werden zu einem Text zusammengelegt, wie es die Arduino-Umgebung tut: zuerst der Hauptsketch, dann die übrigen
// .ino nach dem Alphabet, eigene .h an der Stelle ihres #include, .cpp und .c am Ende. Kommentarzeilen „// ===== config.h =====" nennen
// die Herkunft; Meldungen finden darüber Datei und Zeile wieder, auch wenn der Text danach von Hand geändert wurde.
import { Unzip, UnzipInflate } from 'fflate'
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { AVR_CHIPS, avrChipOf, type AvrChip } from './avrChips'
import type { Programm } from './kern'
import { avrSpeicher, chipAusTabelle, DATEI_MAX, LadeFehler, liesAbbild, type Abbild } from './lader'
import { startFehler } from './rpBootrom'
import type { Target } from './target'

/** name darf einen Ordner enthalten („blinken/config.h") */
export interface Datei { name: string; bytes: Uint8Array }
export interface Ziel {
  /** Wert des Bauteils, z. B. „ATmega328P-AU" */
  name: string
  target: Target
  takt: Takt
}
export interface Takt { hz: number; /** woher: „Quarz Y1", „Modul", … */ von: string; /** geschätzt, auf der Platine steht dazu nichts */ annahme?: boolean }
export type Eingabe =
  | { art: 'quelltext'; name: string; src: string; dateien: number; hinweise: string[] }
  | { art: 'programm'; name: string; programm: Exclude<Programm, string>; text: string; /** die Datei selbst */ bytes: Uint8Array; hinweise: string[] }
  | { art: 'nein'; name: string; grund: string }

const QUELLE = /\.(ino|pde|cpp|cc|cxx|c|h|hpp|hh)$/i, FERTIG = /\.(hex|ihx|elf|axf|uf2|bin)$/i, ZIP = /\.zip$/i
/** Endungen für den Öffnen-Dialog */
export const FIRMWARE_ENDUNGEN = ['ino', 'pde', 'cpp', 'cc', 'cxx', 'c', 'h', 'hpp', 'hh', 'txt', 'hex', 'ihx', 'elf', 'axf', 'uf2', 'bin', 'zip']
/** Dateien, die beim Fallenlassen eindeutig Firmware sind. .txt und .zip nicht: Das kann auch etwas anderes sein */
export const istFirmware = (name: string) => QUELLE.test(name) || FERTIG.test(name)
const QUELLE_MAX = 1e6, ZIP_MAX = 48 * 2 ** 20, ZIP_ANZAHL = 5000

/** Pfad mit „/", ohne „." und aufgelöstem „.." */
const glatt = (n: string) => { const l: string[] = []; for (const t of n.replace(/\\/g, '/').split('/')) if (t === '..' && l.length && l.at(-1) !== '..') l.pop(); else if (t && t !== '.') l.push(t); return l.join('/') }
/** Kleinste und größte Zahl; Math.min(...liste) scheitert an sehr langen Listen */
const kleinste = (l: number[]) => l.reduce((a, b) => Math.min(a, b), Infinity), groesste = (l: number[]) => l.reduce((a, b) => Math.max(a, b), -Infinity)
const basis = (n: string) => n.replace(/\\/g, '/').split('/').pop()!, ordner = (n: string) => { const l = n.replace(/\\/g, '/').split('/'); l.pop(); return l.join('/') }
const kb = (n: number) => n < 10240 ? `${(n / 1024).toFixed(1).replace('.', ',')} KB` : `${Math.round(n / 1024)} KB`
/** Text einer Quelldatei; ältere Dateien aus Windows sind oft kein UTF-8 */
function alsText(b: Uint8Array): string { let s: string; try { s = new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { s = new TextDecoder('windows-1252').decode(b) } return s.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n') }

/** Zip auspacken: nur Firmwaredateien, mit Grenze für die wirklich ausgepackte Menge (die Angabe im Archiv kann falsch sein) */
export function entpacke(name: string, b: Uint8Array): Datei[] {
  // Punkt-Ordner (.git, .pio) sind Beiwerk, außer das ganze Archiv liegt in einem
  const out: Datei[] = [], versteckt: Datei[] = []; let summe = 0, anzahl = 0, fehler = ''
  const u = new Unzip(f => {
    if (++anzahl > ZIP_ANZAHL) { fehler ||= 'enthält zu viele Dateien'; return }
    const pfad = glatt(f.name)
    if (/[\\/]$/.test(f.name) || /(^|\/)(__MACOSX\/|\.[^/]*$)/.test(pfad) || !(QUELLE.test(pfad) || FERTIG.test(pfad))) return
    const ziel = /(^|\/)\./.test(pfad) ? versteckt : out
    const teile: Uint8Array[] = []; let n = 0
    f.ondata = (e, d, ende) => {
      if (e) { fehler ||= 'ist beschädigt'; return }
      if (fehler) return
      n += d.length; if ((summe += d.length) > ZIP_MAX) { fehler = 'wird ausgepackt zu groß'; f.terminate(); return }
      teile.push(d.slice())
      if (ende) { const bytes = new Uint8Array(n); let o = 0; for (const t of teile) { bytes.set(t, o); o += t.length } ziel.push({ name: pfad, bytes }) }
    }
    f.start()
  })
  u.register(UnzipInflate)
  try { for (let o = 0; o < b.length && !fehler; o += 65536) u.push(b.subarray(o, o + 65536), o + 65536 >= b.length) } catch { fehler ||= 'ist beschädigt' }
  if (fehler) throw new LadeFehler(`„${name}" ${fehler}.`)
  return out.length ? out : versteckt
}

// ---------- Quelltext ----------
const marke = (name: string, ab: number) => `// ===== ${name}${ab > 1 ? ` (weiter ab Zeile ${ab})` : ''} =====`
const MARKE = /^\/\/ ===== (.+?)(?: \(weiter ab Zeile (\d+)\))? =====$/
/** Datei und Zeile zu einer Zeile des zusammengelegten Textes; undefined, wenn er nur aus einer Datei besteht */
export function ortVon(src: string, zeile: number): { datei: string; zeile: number } | undefined {
  const l = src.split('\n')
  for (let k = Math.min(zeile, l.length) - 1; k >= 0; k--) { const m = MARKE.exec(l[k]); if (m) return { datei: m[1], zeile: zeile - k - 2 + (m[2] ? +m[2] : 1) } }
  return undefined
}
/** „Zeile 120: …" → „config.h, Zeile 3: …" */
export const mitOrt = (text: string, src: string): string => text.replace(/Zeile (\d+)/g, (g, n: string) => { const o = ortVon(src, +n); return o ? `${o.datei}, Zeile ${o.zeile}` : g })

/** Kopfdateien von Übersetzer und Controller-Kern, die manche mit Anführungszeichen einbinden: Sie fehlen nicht */
const SYSTEM = /^(avr|util|compat|driver|esp\w*|freertos|soc|hal|rom|nvs\w*|lwip|hardware|pico|sys|std\w+|string|math|time|assert|limits|inttypes|ctype|pins_arduino|user_interface)(\/|\.h)/i
const EINBINDEN = /^\s*#\s*include\s*"([^"]+)"/
/** Eigene Kopfdatei des Sketches? Bibliotheken schreiben sich üblicherweise groß (Wire.h) und werden beim Übersetzen genannt */
const eigen = (n: string) => !SYSTEM.test(n) && (n.includes('/') || /^[a-z]/.test(n))
const fehlende = (n: string, wo: string) => `„${n}", eingebunden in ${wo}, liegt nicht in der Auswahl. Was darin steht, fehlt in der Rechnung. Den ganzen Ordner des Sketches wählen.`
/** So tief dürfen Kopfdateien einander einbinden */
const TIEFE = 200

/** Quelldateien eines Sketches zu einem Text zusammenlegen */
export function zusammenlegen(dateien: Datei[]): { name: string; src: string; dateien: number; hinweise: string[] } {
  const hinweise: string[] = [], alle = dateien.map(d => ({ name: glatt(d.name), src: alsText(d.bytes) }))
  const fehlt = (n: string, wo: string) => { const t = fehlende(n, wo); if (eigen(n) && !hinweise.includes(t) && hinweise.length < 8) hinweise.push(t) }
  if (alle.length === 1) { for (const z of alle[0].src.split('\n')) { const m = EINBINDEN.exec(z); if (m) fehlt(m[1], basis(alle[0].name)) } return { name: basis(alle[0].name), src: alle[0].src, dateien: 1, hinweise } }
  // Mehrere Sketche in der Auswahl (z. B. eine Bibliothek mit Beispielen): der am weitesten oben
  const inos = alle.filter(d => /\.(ino|pde)$/i.test(d.name)), tiefe = (n: string) => n.split('/').length, oben = [...new Set(inos.map(d => ordner(d.name)))].sort((a, b) => tiefe(a) - tiefe(b) || a.localeCompare(b))
  const ort = oben[0]; if (oben.length > 1) hinweise.push(`Die Auswahl enthält ${oben.length} Sketche. Gerechnet wird „${ort || 'der oberste Ordner'}".`)
  const dabei = ort === undefined ? alle : alle.filter(d => ordner(d.name) === ort || d.name.startsWith(ort ? ort + '/src/' : 'src/'))
  const teile = dabei.filter(d => /\.(ino|pde)$/i.test(d.name)), setup = (d: { src: string }) => /\bvoid\s+setup\s*\(/.test(d.src)
  const haupt = teile.find(d => ort && basis(d.name).replace(/\.\w+$/, '') === basis(ort)) ?? teile.find(setup) ?? teile[0]
  // Kopfdateien dürfen überall unter dem Sketch liegen, nicht nur daneben und in src/
  const unter = ort === undefined ? alle : alle.filter(d => !ort || d.name.startsWith(ort + '/')), nachName = new Map(unter.map(d => [d.name, d])), drin = new Set<string>()
  const kopf = unter.filter(d => /\.(h|hpp|hh)$/i.test(d.name)).sort((a, b) => tiefe(a.name) - tiefe(b.name) || a.name.localeCompare(b.name))
  const finde = (von: string, n: string) => { for (const o of [ordner(von), ort ?? '', ...['src', 'include'].map(x => ort ? `${ort}/${x}` : x)]) { const d = nachName.get(glatt(`${o}/${n}`)); if (d && d.name !== von) return d } const e = '/' + glatt(n); return kopf.find(d => ('/' + d.name).endsWith(e)) ?? kopf.find(d => basis(d.name) === basis(n)) }
  const quellen = [...(haupt ? [haupt] : []), ...teile.filter(d => d !== haupt).sort((a, b) => a.name.localeCompare(b.name)), ...dabei.filter(d => /\.(cpp|cc|cxx|c)$/i.test(d.name)).sort((a, b) => a.name.localeCompare(b.name))]
  const aus: string[] = [], kurz = (n: string) => ort && n.startsWith(ort + '/') ? n.slice(ort.length + 1) : n
  const lege = (d: { name: string; src: string }, tief: number) => {
    aus.push(marke(kurz(d.name), 1))
    d.src.split('\n').forEach((z, i) => {
      const m = EINBINDEN.exec(z), h = m ? finde(d.name, m[1]) : undefined
      if (!h) { if (m) fehlt(m[1], kurz(d.name)); aus.push(z); return }
      // Eigene Kopfdatei: einmal einsetzen, danach nur noch auskommentieren
      if (drin.has(h.name) || h === haupt) { aus.push(`// ${z.trim()}`); return }
      if (tief > TIEFE) { const t = `Mehr als ${TIEFE} Kopfdateien binden einander ein. Ab „${kurz(h.name)}" fehlt der Rest in der Rechnung.`; if (!hinweise.includes(t)) hinweise.push(t); aus.push(`// ${z.trim()}`); return }
      // Zu einer Kopfdatei aus einem Unterordner gehört die gleichnamige Quelldatei daneben
      const paar = unter.find(x => /\.(cpp|cc|cxx|c)$/i.test(x.name) && x.name.replace(/\.\w+$/, '') === h.name.replace(/\.\w+$/, '')); if (paar && !quellen.includes(paar)) quellen.push(paar)
      drin.add(h.name); lege(h, tief + 1); aus.push(marke(kurz(d.name), i + 2))
    })
  }
  for (const q of quellen) lege(q, 0)
  if (!quellen.length) for (const h of kopf) if (!drin.has(h.name)) { drin.add(h.name); lege(h, 0) }
  return { name: haupt ? basis(haupt.name) : basis(dabei[0]?.name ?? 'Quelltext'), src: aus.join('\n'), dateien: quellen.length + drin.size, hinweise }
}

// ---------- Fertige Programme ----------
const nur = 'Rechnen lässt sich der Quelltext: den Sketch (.ino) einfügen, öffnen oder hineinziehen.'
/** Passt das Abbild zum Controller der Platine? Dann das Programm, sonst der Grund */
export function programmAus(name: string, bytes: Uint8Array, z: Ziel): Eingabe {
  const a: Abbild = liesAbbild(name, bytes)
  const nein = (grund: string): Eingabe => ({ art: 'nein', name, grund }), n = a.stuecke.reduce((s, x) => s + x.bytes.length, 0), adr = kleinste(a.stuecke.map(s => s.adr)), hier = z.target.chip ? AVR_CHIPS[z.target.chip].name : z.name || z.target.name
  let fam = a.familie
  if (!fam && a.art === 'hex') fam = adr >= 0x10000000 && adr < 0x11000000 ? 'rp2040' : adr >= 0x08000000 && adr < 0x09000000 ? 'arm' : adr < 0x40000 && !adr ? 'avr' : 'andere'
  // Ein rohes Abbild verrät nichts über sich: Es muss zum Controller der Platine passen
  if (!fam && a.art === 'bin') fam = z.target.id === 'rp2040' ? 'rp2040' : z.target.id === 'avr' ? 'avr' : 'andere'
  if (fam === 'esp') return nein(`„${name}" ist ein fertiges Programm für den ${a.chip ?? 'ESP32'} (${kb(n)}). ESP-Programme kann BoardLab nicht ausführen.${/^esp/.test(z.target.id) ? '' : ` Der gewählte Controller ist ${hier}.`} ${nur}`)
  if (fam === 'rp2350') return nein(`„${name}" ist für den ${a.chip ?? 'RP2350'} übersetzt. Ihn kann BoardLab nicht ausführen. ${nur}`)
  if (fam === 'arm' || fam === 'riscv' || fam === 'andere') return nein(`„${name}" ist ein fertiges Programm${a.chip ? ` für ${a.chip}` : fam === 'arm' ? ' für einen ARM-Controller' : fam === 'riscv' ? ' für einen RISC-V-Controller' : ''} (${kb(n)}). Ausführen kann BoardLab fertige Programme nur für ATmega328P, ATmega2560, ATmega32U4, ATtiny85 und RP2040. ${nur}`)
  if (fam === 'rp2040') return rpProgramm(name, a, z, bytes, hier)
  if (z.target.id !== 'avr') return nein(`„${name}" ist für einen AVR-Controller übersetzt, der gewählte Controller ist ${hier}.`)
  const chip = z.target.chip; if (!chip) return nein(`Für ${z.name || 'diesen AVR'} hat BoardLab keinen Rechenkern. Fertige Programme laufen für ATmega328P, ATmega2560, ATmega32U4 und ATtiny85. ${nur}`)
  // Jedes AVR-Programm beginnt mit einem Sprung (JMP oder RJMP)
  const w0 = a.stuecke[0].bytes[0] | a.stuecke[0].bytes[1] << 8
  if (a.art === 'bin' && w0 !== 0x940c && (w0 & 0xf000) !== 0xc000) return nein(`„${name}" ist kein Programm für einen AVR-Controller.`)
  const c = AVR_CHIPS[chip], laut: AvrChip | undefined = a.chip ? avrChipOf(a.chip) : undefined
  if (a.chip && laut !== chip) return nein(`„${name}" ist für den ${a.chip} übersetzt, der gewählte Controller ist ein ${c.name}. In der Arduino-Umgebung das passende Board wählen und neu übersetzen.`)
  const sp = avrSpeicher(a, c.flash, c.eeprom), tab = a.chip ? undefined : chipAusTabelle(sp.flash), hinweise: string[] = []
  if (tab && tab !== chip) hinweise.push(`Der Aufbau der Datei passt zum ${AVR_CHIPS[tab].name}, der gewählte Controller ist ein ${c.name}. Ist es das richtige Programm?`)
  if (z.takt.annahme) hinweise.push(`Der Takt steht nicht auf der Platine (${z.takt.von}). Er muss zu dem passen, für den das Programm übersetzt ist, sonst stimmen alle Zeiten nicht.`)
  return { art: 'programm', name, programm: { art: 'avr', chip, takt: z.takt.hz, ...sp }, text: `${c.name}, ${kb(sp.flash.length)} von ${kb(c.flash)}`, bytes, hinweise }
}
function rpProgramm(name: string, a: Abbild, z: Ziel, bytes: Uint8Array, hier: string): Eingabe {
  const nein = (grund: string): Eingabe => ({ art: 'nein', name, grund })
  if (z.target.id !== 'rp2040') return nein(`„${name}" ist für den RP2040 übersetzt, der gewählte Controller ist ${hier}.`)
  // Ein rohes Abbild trägt keine Adressen: Es beginnt am Anfang des Flash-Speichers
  const l = a.art === 'bin' ? a.stuecke.map(s => ({ ...s, adr: s.adr + 0x10000000 })) : a.stuecke, imFlash = l.filter(s => s.adr >= 0x10000000 && s.adr < 0x11000000), ram = l.filter(s => s.adr >= 0x20000000 && s.adr < 0x20042000)
  const hinweise = z.takt.von.startsWith('Quarz') && Math.abs(z.takt.hz - 12e6) > 1e3 ? [`${z.takt.von} hat ${+(z.takt.hz / 1e6).toFixed(3)} MHz. Der RP2040 braucht für USB und den Bootmodus 12 MHz, und die üblichen Programme rechnen damit. Gerechnet wird mit 12 MHz.`] : []
  if (!imFlash.length) {
    if (!ram.length) return nein(`„${name}" enthält nichts, was in den Speicher des RP2040 gehört.`)
    const n = ram.reduce((s, x) => s + x.bytes.length, 0)
    return { art: 'programm', name, programm: { art: 'rp2040', flash: new Uint8Array(), ram, ...(a.start ? { start: a.start } : {}) }, text: `RP2040, ${kb(n)} im Arbeitsspeicher`, bytes, hinweise }
  }
  const ende = groesste(imFlash.map(s => s.adr + s.bytes.length)) - 0x10000000, flash = new Uint8Array(ende).fill(0xff)
  for (const s of imFlash) flash.set(s.bytes, s.adr - 0x10000000)
  const f = startFehler(flash); if (f) return nein(`„${name}": ${f} Ist die Datei für den RP2040 und vollständig? Programme für den RP2350 laufen hier nicht.`)
  return { art: 'programm', name, programm: { art: 'rp2040', flash }, text: `RP2040, ${kb(ende)} im Flash`, bytes, hinweise }
}

/** Auswahl einordnen: ein Sketch oder ein fertiges Programm. Ein Sketch geht vor, daneben liegende Übersetzungen (build/) sind Beiwerk */
export function nimm(dateien: Datei[], z: Ziel): Eingabe {
  const erster = basis(dateien[0]?.name ?? 'Auswahl')
  try {
    if (dateien.reduce((s, d) => s + d.bytes.length, 0) > 2 * DATEI_MAX) throw new LadeFehler('Die Auswahl ist zu groß.')
    const l = dateien.flatMap(d => ZIP.test(d.name) ? entpacke(basis(d.name), d.bytes) : [d])
    let quellen = l.filter(d => QUELLE.test(d.name)); const fertig = l.filter(d => FERTIG.test(d.name))
    if (!quellen.length && !fertig.length && l.length === 1 && l[0].bytes.length < QUELLE_MAX && !l[0].bytes.includes(0)) quellen = l // Text mit anderer Endung
    const sketch = quellen.some(d => /\.(ino|pde)$/i.test(d.name)) || !fertig.length
    if (quellen.length && sketch) {
      if (quellen.reduce((s, d) => s + d.bytes.length, 0) > 8 * QUELLE_MAX) throw new LadeFehler('Der Ordner enthält zu viel Quelltext. Nur den Ordner des Sketches wählen.')
      const s = zusammenlegen(quellen)
      if (!s.src.trim()) throw new LadeFehler(`„${s.name}" ist leer.`)
      if (s.src.length > QUELLE_MAX) throw new LadeFehler(`„${s.name}" ist mit ${kb(s.src.length)} zu groß für die Simulation.`)
      return { art: 'quelltext', ...s }
    }
    if (!fertig.length) throw new LadeFehler(l.length ? `Mit „${erster}" kann BoardLab nichts anfangen. Gebraucht wird ein Sketch (.ino, .cpp, .h) oder ein fertiges Programm (.hex, .elf, .uf2).` : `In „${erster}" liegt weder ein Sketch noch ein fertiges Programm.`)
    // ELF nennt den Chip und bringt den EEPROM-Inhalt mit; die Fassung mit Startprogramm braucht es nicht
    const rang = (n: string) => (/bootloader|partitions|boot_app|merged/i.test(n) ? 10 : 0) + (/\.elf$/i.test(n) ? 0 : /\.uf2$/i.test(n) ? 1 : /\.hex$/i.test(n) ? 2 : 3), d = [...fertig].sort((x, y) => rang(x.name) - rang(y.name))[0]
    return programmAus(basis(d.name), d.bytes, z)
  } catch (e) { if (e instanceof LadeFehler) return { art: 'nein', name: erster, grund: e.message }; throw e }
}

// ---------- Takt ----------
/** Takt des Controllers: Quarz oder Resonator an seinen Anschlüssen, sonst was für das Modul oder den nackten Chip üblich ist */
export function taktVon(board: Board, f: Footprint, target: Target): Takt {
  const text = (x: Footprint) => `${x.value} ${x.lib} ${Object.values(x.props ?? {}).join(' ')}`, mhz = (s: string) => { const m = /(\d{1,2}(?:[.,]\d{1,6})?)\s*MHz/i.exec(s); return m ? +m[1].replace(',', '.') * 1e6 : undefined }
  const netze = new Set(f.pads.filter(isPin).map(p => p.net).filter(Boolean))
  for (const q of board.footprints) if (q !== f && /^(Y|X|XTAL|QZ|Q|U)\d/i.test(q.ref) && q.pads.filter(p => p.net && netze.has(p.net) && !/^(GND|VSS|V|\+)/i.test(board.nets[p.net])).length >= 1 && /crystal|quarz|resonator|xtal|oszill|oscill|MHz/i.test(text(q))) {
    const hz = mhz(q.value) ?? mhz(text(q)); if (hz && hz <= 30e6) return { hz, von: `Quarz ${q.ref}` }
  }
  const eigen = mhz(f.value); if (eigen) return { hz: eigen, von: 'Angabe am Bauteil' }
  if (/UNO|NANO|MEGA(?!\d)|LEONARDO|MICRO(?!CHIP)|MODUL|BOARD/i.test(`${f.value} ${f.lib}`) || (target.chip === 'atmega2560' && /ARDUINO/i.test(f.value))) return { hz: 16e6, von: 'üblich für dieses Modul' }
  if (target.id === 'avr') return { hz: target.chip ? AVR_CHIPS[target.chip].intern : 8e6, von: 'kein Quarz gefunden, angenommen sind 8 MHz vom internen Oszillator; ab Werk teilt der Chip sie auf 1 MHz', annahme: true }
  return { hz: +(target.defines.F_CPU ?? '0').replace(/\D/g, '') || 0, von: 'üblich für diesen Controller' }
}
