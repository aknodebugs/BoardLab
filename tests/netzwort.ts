// Netzspannung im Wunschtext: Im Zweifel sperren. Eine Spannung gilt nur dann als Nennwert eines Teils, wenn nichts anderes möglich ist (design/division.ts).
//   npx tsx tests/netzwort.ts [Anzahl] [Startwert]
import { highVolt } from '../src/core/design/division'
import { parseRequirements } from '../src/core/design/requirements'
import { zufall } from './fixtures/zufall'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
/** Hält der Wunsch an: als Netzspannung oder als Spannung über 60 V? */
const held = (t: string) => (parseRequirements(t).req.missing ?? []).some(m => /^Netzspannung|Kleinspannung bis 60 V/.test(m))
const wish = (t: string) => `Lüftersteuerung mit ESP32, 24 V. ${t}.`, wish2 = (t: string) => `Lüftersteuerung 24 V mit ${t}`

const LIVE = [
  'MOSFET 120 V Pumpe', 'MOSFET 110 V Lüfter', 'Schalte per MOSFET 120 V Ventilator', 'Dimmer mit MOSFET 400 V Leuchte', 'Transistor 250 V Verbraucher', 'IGBT 400 V Zwischenkreis', 'MOSFET 120 V 60 Hz', 'MOSFET, 250 V~',
  'MOSFET 120V~ Kompressor', 'Elko 400 V nach Gleichrichter am Netz', 'Diode 400 V Gleichrichter für den Netzeingang', 'MOSFET 400 V Drehzahlsteller', 'IGBTs 400 V Wechselrichter', 'MOSFET 120 V an der Pumpe', 'MOSFET 250 V AC', 'MOSFET 250V Wechselspannung',
  'Varistor 250 V am Eingang', 'Varistor 250 V', 'Phasenanschnitt mit Transistor 250 V', 'TVS 400 V Außenleiter', 'TVS 400 V Aussenleiter', 'MOSFET schaltet 120 V', 'Transistor, 110 V Gleichspannung kommt rein', 'Schaltet über MOSFET 110 V Heizlüfter',
  'ESD nach IEC, 250 V Versorgung', 'Isolation 250 V, Netzteil direkt drauf', 'Spannungsfestigkeit 250 V, Relais schaltet 230 V', 'MOSFETs für 250 V Lampen', 'MOSFET bis 250 V schalten', 'Mosfet 120V Glühbirne', 'Mosfet 120V Gluehbirne', 'MOSFET 250 V Magnetventil',
  'MOSFET 250 V Schütz', 'MOSFET 250 V Schuetz', 'MOSFET 400 V Phase', 'MOSFET 250 V a.c.', 'MOSFET 250 VAC', 'MOSFET 250VAC', 'MOSFET 250 V ac', 'MOSFET 250 V 2 A Pumpe', 'MOSFET 250 V, 50 Hz', 'MOSFET 110 bis 250 V', 'MOSFET 110/250 V', 'MOSFET 110-250 V',
  'MOSFET 230 V', 'Eingang 12 V und Versorgung MOSFET 250 V', 'liegt am Transistor 250 V', 'MOSFET 240 V', 'IGBT 325 V', 'Elko an 400 V', 'Kondensator für 250 V', 'X2-Kondensator 250 V', 'Eingang 250 V MOSFET', 'Versorgung am MOSFET 250 V', 'an den Transistor 110 V', 'Transistorverstärker mit 120 V', '120 V Transistorverstärker', 'MOSFET-Endstufe 120 V',
  '250 V MOSFET-Endstufe', 'MOSFET 250 V Haartrockner', 'MOSFET 250 V für den Haartrockner', 'MOSFET 100 V Pumpe', 'MOSFET 100 V AC', 'MOSFET 325 V Zwischenkreis', 'MOSFET 565 V', 'Elko 450 V nach dem Gleichrichter', 'MOSFET with 120 V mains', 'MOSFET 120 V load', 'transistor for 120 V lamp', 'MOSFET 250 V, switches the heater',
  'MOSFET 120 V outlet', 'capacitor 400 V DC link', 'MOSFET 250 volts AC', 'MOSFET 250 Volt Wechselstrom', 'MOSFET 250\u00a0V~', 'MOSFET 250 V und Pumpe', 'MOSFET 250 V L1', 'Isolation 250 V zur Phase', 'Kondensator 250 V Entstörung am Netz', 'MOSFET 400 V Umrichter', 'MOSFET 250 V Boiler',
  'MOSFET 250 V DC', 'Relais 250 V', 'Sicherung 250 V', '250 V', '120 Volt', '400/690 V', "1'000 V", '1.000,5 V', '1 050,5 V', 'Pumpe 2,5 kV', 'MOSFET 120 Vrms', '120 Veff', 'Relais 1,5 kV'
]
const RATED = [
  'MOSFET 250 V', 'Elko 400 V 100 µF', 'Diode 400 V 1 A', 'Isolationsspannung 250 V', 'MOSFET (250 V)', '250-V-Transistor', 'Kondensator 250V 1µF', 'Optokoppler mit Isolation 400 V', 'ESD 250 V', 'Kondensatoren mit 120 V', 'Schottkydiode 120 V', 'Elko 470 µF 400 V', 'Elko 100µF/400V',
  '400-V-MOSFET', 'IGBT mit max. 400 V', 'IGBT 400V 30A', 'MOSFET 250 V 20 A TO-220', 'MOSFET 100 V', 'MOSFET 150 V', 'N-Kanal MOSFET 100 V', 'Leistungstransistor 250 V', 'Keramikkondensator 250 V', 'Kondensator 2,2 nF 100 V', '100-V-MOSFET', 'MOSFET mit max. 100 V', 'Kondensatoren für bis 100 V', 'Isolation 2,5 kV',
  'Isolationspruefung 2,5 kV', 'ESD 8 kV', 'ESD nach IEC 61000-4-2, 8 kV', 'Spannungsfestigkeit 250 V', 'Elko 400 Volt', 'MOSFET 250 V und Elko 400 V', 'MOSFET 100V 10mΩ', 'capacitor 250 V', 'transistor rated 250 V', 'Diode 1000 V 1 A', 'MOSFET 650 V', 'ESD-TVS-Diode 100 V', 'zwei MOSFET 250 V', 'MOSFET 0,25 kV'
]
console.log('Netzspannung neben einem Bauteilwort')
for (const t of LIVE) { const a = highVolt(t), b = held(wish(t)), c = held(wish2(t)); if (!a || !b || !c) ok(false, `gesperrt: „${t}" (Stichwort ${a}, eigener Satz ${b}, im Satz ${c})`) }
ok(LIVE.length >= 80, `${LIVE.length} Sätze mit anliegender Spannung durchgegangen`)
console.log('Nennspannung eines Teils')
for (const t of RATED) { const a = highVolt(t), b = held(wish(t)), c = held(wish2(t)); if (a || b || c) ok(false, `keine Netzspannung: „${t}" (Stichwort ${a}, eigener Satz ${b}, im Satz ${c})`) }
ok(RATED.length >= 40, `${RATED.length} Sätze mit Nennspannungen durchgegangen`)

for (const t of ['ESP32 mit 12 V Eingang und MOSFET 100 V', '24 V am Eingang, MOSFET 250 V', 'Versorgung mit 24 V und Elko 400 V', 'USB-C, 5 V, Kondensator 250 V 10 nF', 'Motorsteuerung 48 V mit MOSFET 100 V', '24 V, 2 Relais und eine Pumpe, MOSFET 100 V']) ok(!held(t), `Kleinspannung genannt, dazu ein Nennwert: „${t}" läuft durch`)
console.log('Netzhinweis an beliebiger Stelle')
{
  const HINT = ['AC', 'ac', 'a.c.', '~', '50 Hz', '60Hz', 'Wechselspannung', 'Wechselstrom', 'am Netz', 'Netz', 'netzseitig', 'Außenleiter', 'Aussenleiter', 'Neutralleiter', 'Gleichrichter', 'Zwischenkreis', 'Steckdose', 'Schuko', 'Triac', 'Drehstrom', 'mains', 'rectifier', 'outlet', 'DC link']
  const LOAD = ['Netzteil', 'Phase', 'Phasen', 'Dimmer', 'dimmbar', 'Leuchte', 'Lampe', 'Licht', 'Glühbirne', 'Gluehbirne', 'schalten', 'schaltet', 'geschaltet', 'Schalter', 'Pumpe', 'Magnetventil', 'Ventilator', 'Heizung', 'Kompressor', 'Motor', 'Schütz', 'Schuetz', 'Relais', 'Last', 'Verbraucher', 'Umrichter', 'Boiler', 'Trafo', 'load', 'heater', 'switch', 'lamp']
  const n = +(process.argv[2] ?? 6000), rnd = zufall(+(process.argv[3] ?? 17)), pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], miss: string[] = []
  /** Entladungen in kV und Werte unter 110 V sind keine Netzspannung: Dort sperren die eindeutigen Netzhinweise, nicht jede Last */
  const puls = (t: string) => /^ESD.*kV|(?<!\d)100[ -]?V/.test(t)
  for (let i = 0; i < n; i++) {
    const t = pick(RATED), h = pick(puls(t) ? HINT : [...HINT, ...LOAD]), w = t.split(/ (?!k?V)/), k = Math.floor(rnd() * (w.length + 1)), joint = pick([' ', ', ', ' – ', '; ', '. ']), at = rnd()
    // innerhalb des Satzes zwischen zwei Wörtern (nicht zwischen Zahl und Einheit), davor oder dahinter
    const said = at < 0.5 ? [...w.slice(0, k), h, ...w.slice(k)].join(' ') : at < 0.75 ? `${t}${joint}${h}` : `${h}${joint}${t}`
    if (!highVolt(said)) miss.push(`Stichwort: ${said}`); const s = pick([wish, wish2])(said); if (!held(s)) miss.push(`Wunsch: ${s}`)
  }
  ok(!miss.length, `${n} Sätze mit eingefügtem Hinweis, alle gesperrt${miss.length ? `; durchgelassen ${miss.length}: ${[...new Set(miss)].slice(0, 25).join(' | ')}` : ''}`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
