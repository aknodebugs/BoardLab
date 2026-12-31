// Was der AVR-Kern nicht nachbildet, muss sich melden, sobald ein Programm es benutzt: Eine Abschaltung über den Analogkomparator, die hier
// nie auslöst, sähe sonst aus wie eine geprüfte. Bekannte Lücken stehen mit ihrer Folge in Worten da, jedes andere Register ohne Modell
// mit seiner Adresse. Üblicher Startcode und das Abschalten unbenutzter Module bleiben still.
//
// Adressen: Datenblätter von Microchip, „Register Summary" (Quellen in avrChips.ts).
import { attinyTimer1Config, type CPU } from 'avr8js'
import type { AvrChipTab } from './avrChips'

type Pruef = (neu: number, alt: number) => boolean
const text = (was: string, folge: string) => `Nicht nachgebildet: ${was}. ${folge}`
const reihe = (von: number, bis: number) => Array.from({ length: bis - von + 1 }, (_, i) => von + i)

export function meldeLuecken(cpu: CPU, c: AvrChipTab, note: (s: string) => void): void {
  const tiny = c.id === 'attiny85', u4 = c.id === 'atmega32u4', hooks = cpu.writeHooks, d = cpu.data, erledigt = new Set<number>()
  const bei = (adr: number, wann: Pruef, t: string) => {
    const alt = hooks[adr]; erledigt.add(adr)
    hooks[adr] = (w, o, a, m) => { if (wann(w, o)) note(t); return alt ? alt(w, o, a, m) : false }
  }

  // ---------- Analogkomparator ----------
  const acsr = tiny ? 0x28 : 0x50, komp = text('Analogkomparator (ACSR)', 'Sein Ausgang bleibt hier 0 und sein Interrupt kommt nie. Was das Programm daran hängt, etwa eine Abschaltung bei Überstrom, ist damit nicht geprüft.')
  // Lesen allein genügt: Nach dem Reset ist er an. „ACSR |= …" liest aber auch, da entscheidet der geschriebene Wert (Bit 7 schaltet ihn ab)
  const gelesen = () => note(komp)
  cpu.readHooks[acsr] = a => { cpu.clearClockEvent(gelesen); cpu.addClockEvent(gelesen, 8); return d[a] }
  bei(acsr, w => { cpu.clearClockEvent(gelesen); return !(w & 0x80) }, komp)
  bei(c.adc.adcsrb, w => !!(w & 0x40), komp) // ACME: Komparator am Eingangsumschalter des Wandlers

  // ---------- Wandler, Timer ----------
  const ausloeser = text('Start des Analogwandlers durch einen Auslöser (ADCSRB)', 'Timer, Komparator oder Pin lösen hier keine Messung aus; es bleibt bei Messungen, die das Programm selbst startet, und beim Selbstlauf.')
  bei(c.adc.adcsra, w => (w & 0xa0) === 0xa0 && !!(d[c.adc.adcsrb] & 7), ausloeser)
  bei(c.adc.adcsrb, w => !!(w & 7) && (d[c.adc.adcsra] & 0xa0) === 0xa0, ausloeser)
  for (const t of c.timer) if (t.icr) {
    const s = text(`Input Capture von Timer ${t.n} (ICP${t.n})`, 'Flanken am Eingang hält der Timer nicht fest, und der Interrupt dazu kommt nie. Gemessene Zeiten und Drehzahlen bleiben 0.')
    bei(t.timsk, w => !!(w & 0x20), s); bei(t.b, w => !!(w & 0xc0), s); bei(t.tifr, w => w === 0x20, s)
  }
  if (!tiny) bei(0x43, w => w !== 0, text('gemeinsames Anhalten und Starten der Timer (GTCCR)', 'Jeder Timer läuft ab dem Befehl, der ihn einschaltet. Die Signale verschiedener Timer können deshalb anders zueinander liegen als auf dem Chip.'))
  else bei(0x4c, w => !!(w & 0x80), text('gemeinsames Anhalten der Timer (GTCCR)', 'Timer 0 läuft ab dem Befehl, der ihn einschaltet.'))
  if (c.timer.some(t => t.t2)) bei(0xb6, w => !!(w & 0x60), text('Timer 2 am eigenen Uhrenquarz (ASSR)', 'Er zählt hier mit dem Takt des Controllers, Zeiten daraus stimmen nicht.'))

  // ---------- Schnittstellen ----------
  if (c.spi) bei(0x4c, w => (w & 0x50) === 0x40, text('SPI als Slave (SPCR)', 'Der Controller bekommt hier nie Daten von einem Master.'))
  if (c.twi) bei(0xba, w => w > 1, text('I²C als Slave (TWAR)', 'Niemand spricht den Controller unter seiner Adresse an.'))
  for (const u of c.uart) bei(u.reg + 2, w => !!(w & 0xc0), text(`${u.name} mit Taktleitung oder als SPI`, 'Gerechnet wird, als liefe die Schnittstelle asynchron.'))

  // ---------- Takt, Speicher ----------
  bei(tiny ? 0x51 : 0x66, (w, o) => w !== o, text('Abgleich des internen Oszillators (OSCCAL)', 'Der Takt bleibt hier unverändert.'))
  bei(0x57, w => w !== 0, text('Schreiben in den Programmspeicher (SPMCSR)', 'Das Programm bleibt, wie es geladen ist.'))
  if (!tiny) bei(0x55, w => !!(w & 2), text('Interrupttabelle im Bootbereich (MCUCR, IVSEL)', 'Interrupts springen hier immer an den Anfang des Programmspeichers.'))
  if (c.id === 'atmega2560') bei(0x74, w => w !== 0, text('externer Arbeitsspeicher (XMCRA)', 'Zugriffe darauf gehen ins Leere.'))

  // ---------- Alles Übrige ----------
  const bekannt = new Set<number>([
    0x54, 0x55, 0x5d, 0x5e, 0x5f, c.smcr.adr, c.clkpr, c.wdt.csr, c.ee.eecr, c.ee.eedr, c.ee.eearl, c.ee.eearh, c.adc.mux, c.adc.adcl, c.adc.adcl + 1, c.adc.didr,
    ...Object.values(c.ports).flatMap(a => [a, a + 1, a + 2]), ...c.ext.flatMap(e => [e.eicr, e.eimsk, e.eifr]), ...c.pcint.flatMap(p => [p.pcicr, p.pcifr, p.pcmsk]),
    ...c.timer.flatMap(t => [t.a, t.b, t.tifr, t.timsk, ...[t.c, t.tcnt, t.ocra, t.ocrb, t.ocrc, t.icr].flatMap(a => a ? t.bits === 16 ? [a, a + 1] : [a] : [])]),
    ...c.uart.flatMap(u => reihe(u.reg, u.reg + 6)), ...(c.spi ? [0x4c, 0x4d, 0x4e] : []), ...(c.twi ? reihe(0xb8, 0xbd) : []), ...(c.pll ? [c.pll] : []),
    // Timer 1 des ATtiny85 mit Totzeit, USI; Timer 4 des ATmega32U4, sein Takt und USB (meldet sich selbst)
    ...(tiny ? [...Object.values(attinyTimer1Config).filter((a): a is number => typeof a === 'number' && a >= 0x4b), ...reihe(0x43, 0x45), ...reihe(0x2d, 0x30)] : []),
    ...(u4 ? [0x39, 0x52, 0x72, ...reihe(0xbe, 0xc4), ...reihe(0xcf, 0xd2), 0xd4, ...reihe(0xd7, 0xf4)] : []),
    // Ohne Folge für die Rechnung: Merkzellen (GPIOR), Module abschalten (PRR), Eingangspuffer abschalten (DIDR), Seitenregister (RAMPZ, EIND)
    ...(tiny ? [...reihe(0x31, 0x33), 0x40] : [0x3e, 0x4a, 0x4b, 0x64, 0x65, 0x7d, 0x7f, 0x5b, 0x5c])
  ])
  for (let a = 0x20; a < c.ramAb; a++) if (!bekannt.has(a) && !erledigt.has(a)) bei(a, w => w !== 0, text(`Register 0x${a.toString(16)} des ${c.name}`, 'Was das Programm damit bewirkt, fehlt in der Rechnung.'))
}
