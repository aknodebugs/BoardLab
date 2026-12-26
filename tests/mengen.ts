// Mengen in Alltagssätzen: Was jemand zählt oder mit „je", „pro", „und" verteilt, muss als diese Zahl im Entwurf ankommen.
//   npx tsx tests/mengen.ts
// Teil D entstand vor der zweiten Reparatur, E stammt aus einer unabhängigen Prüfung, F und ASK prüfen das Sicherheitsnetz (doubts.ts).
// Teil A entstand, bevor der Code gelesen war, und wird nicht an das Ergebnis angepasst; Teil B entstand danach, Teil C mit Sätzen,
// die beim Ausprobieren der ersten Lösung noch falsch gelesen wurden.

import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board } from '../src/core/model'
import { builtFacts, countsInText, deviations, strayCount, wantsOf, wishDeviations } from '../src/core/design/built'
import { planDesign } from '../src/core/design/plan'
import { coverage, parseRequirements, type Requirements } from '../src/core/design/requirements'
import { STRIP_MAX } from '../src/core/design/pixels'
import { Session } from '../src/mcp/session'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')

/** Erwartete Mengen. load = geschaltete Ausgänge zusammen (Relais, Transistor), strips = Datenausgänge für adressierbare LEDs, leds = LEDs aller Streifen zusammen */
interface Want { load?: number; input?: number; button?: number; motor?: number; strips?: number; leds?: number; env?: boolean; led?: number }

const A: [string, Want][] = [
  ['SPS mit ESP32 und 24 V, 8 galvanisch getrennten 24-V-Eingängen, 4 Relais und RS485', { input: 8, load: 4 }],
  ['LED-Controller mit ESP32 und 5 V für WS2812B-Streifen, 2 Ausgänge mit je 100 LEDs', { strips: 2, leds: 200, load: 0, led: 0 }],
  ['LED-Controller mit ESP32-C3 für WS2812B Streifen, 5 V 10 A Netzteil, 2 Ausgänge, WLAN, Taster, Sicherung', { strips: 2, load: 0, button: 1 }],
  ['Steuerung für 3D-Drucker-Einhausung: ESP32, Temperatur und Luftfeuchte messen, 24 V Abluftlüfter mit PWM, 24V LED-Streifen dimmen, Türkontakt, Relais', { load: 3, env: true, input: 1 }],
  ['Ich brauch ne Platine mit ESP32 an 24 V, die vier Relais schaltet und sechs Taster hat', { load: 4, button: 6 }],
  ['Gewächshaus an 12 V: zwei Pumpen, ein Lüfter und drei Magnetventile schalten, ESP32', { load: 6 }],
  ['24 V, ESP32, 3 Relais, 2 Lüfter, 5 Eingänge', { load: 5, input: 5 }],
  ['Eingänge 6 Stück, Relais 2 Stück, 24 V, ESP32', { input: 6, load: 2 }],
  ['ESP32 mit 5 V, drei WS2812B-Streifen mit jeweils 60 LEDs', { strips: 3, leds: 180, load: 0 }],
  ['zwei Streifen WS2812B, pro Streifen 150 LEDs, 5 V Netzteil, ESP32', { strips: 2, leds: 300, load: 0 }],
  ['ESP32 mit einem WS2812B-Streifen mit 144 LEDs an 5 V und 2 Relais', { strips: 1, leds: 144, load: 2 }],
  ['4 Kanäle für WS2812B à 50 LEDs, ESP32, 5 V', { strips: 4, leds: 200, load: 0 }],
  ['Steuerung 24 V mit zwölf digitalen Eingängen und acht Relais, ESP32', { input: 12, load: 8 }],
  ['Rolladensteuerung mit ESP32 an 24 V: für 3 Fenster je 2 Relais und je 2 Taster', { load: 6, button: 6 }],
  ['An 12 V sollen ein Relais, ne Pumpe und n Lüfter hängen, dazu ein Taster, ESP32', { load: 3, button: 1 }],
  ['ESP32, 24 V, 2 Endschalter, 1 Relais, Temperatur und Luftfeuchtigkeit messen', { input: 2, load: 1, env: true }],
  ['Relais, Lüfter, Pumpe, jeweils 24 V, mit ESP32', { load: 3 }],
]
const B: [string, Want][] = [
  ['ESP32, 24 V: 4 Ventile, 8 potentialfreie Eingänge und zwei Taster', { load: 4, input: 8, button: 2 }],
  ['8 optisch entkoppelte Eingänge für 24 V, 2 Relais, ESP32, 24 V', { input: 8, load: 2 }],
  ['24 V, ESP32, 6 digitale 24V Eingänge plus 2 Relais plus 1 Pumpe', { input: 6, load: 3 }],
  ['Schaltkasten 24 V mit ESP32, 5 über Optokoppler getrennte Eingänge, 5 Relais', { input: 5, load: 5 }],
  ['fünf WS2812B Streifen mit je 30 LEDs, ESP32, 5 V 10 A Netzteil', { strips: 5, leds: 150, load: 0 }],
  ['ESP32 5 V, WS2812B: 3 Ausgänge à 80 LEDs und 1 Relais', { strips: 3, leds: 240, load: 1 }],
  ['2 Datenausgänge für WS2812B, 5 V, ESP32, insgesamt 120 LEDs', { strips: 2, leds: 120, load: 0 }],
  ['WS2812B Streifen mit 300 LEDs an 5 V, ESP32, dazu 2 Lüfter und eine Pumpe', { strips: 1, leds: 300, load: 3 }],
  ['60 WS2812B LEDs und 4 Relais an 5 V mit ESP32', { strips: 1, leds: 60, load: 4 }],
  ['ESP32 12 V: 2 Lüfter, Relais, 3 Taster', { load: 3, button: 3 }],
  ['ESP32 24 V, Pumpe, Heizung, Relais, Taster und Türkontakt', { load: 3, button: 1, input: 1 }],
  ['ESP32 24 V, 2 Relais für zwei Pumpen, 4 Eingänge', { load: 2, input: 4 }],
  ['ESP32 mit 12 V, Lüfter über ein Relais schalten, 2 Taster', { load: 1, button: 2 }],
  ['Pro Kanal ein Relais und ein Taster, 4 Kanäle, 24 V, ESP32', { load: 4, button: 4 }],
  ['4 Zonen mit je einem Ventil und je einem Taster, ESP32, 24 V', { load: 4, button: 4 }],
  ['Temperatur und Feuchtigkeit messen, damit zwei Lüfter schalten, ESP32, 12 V', { load: 2, env: true }],
  ['Raumklima erfassen: Luftfeuchtigkeit und Temperatur, ESP32 über USB-C', { env: true, load: 0 }],
  ['NTC 10k für die Temperatur, 1 Heizmatte schalten, ESP32, 12 V', { load: 1, env: false }],
  ['LED-Streifen 24 V einfarbig, 2 Kanäle je 3 A, ESP32', { load: 2, strips: 0 }],
  ['Je 2 Relais und Taster, 24 V, ESP32', { load: 2, button: 2 }]
]

const C: [string, Want][] = [
  ['Hühnerstall 12 V ESP32: 2 Motoren mit je 2 Endschaltern', { motor: 2, input: 4 }],
  ['ESP32 an 24 V, 6 Taster-Eingänge und 6 Relais', { load: 6, input: 6, button: 0 }],
  ['Treppenlicht mit 4 WS2812B-Strängen, jeweils 45 LEDs, 5V, ESP32', { strips: 4, leds: 180, load: 0, led: 0 }],
  ['ein Lüfter, eine Lampe, eine Heizung an 24V mit ESP32 und acht potentialfreien, entprellten Eingängen', { load: 3, input: 8 }],
  ['Jeder der 4 Räume bekommt 2 Relais, 24 V, ESP32', { load: 8 }],
  ['ESP32 24 V Relais 4x, Eingang 4x, Taster 2x', { load: 4, input: 4, button: 2 }],
  ['vier Heizkreise, je Heizkreis 1 Ventil und 1 Taster, 24 V ESP32', { load: 4, button: 4 }],
  ['WS2812B: 2 Ausgänge je 3 A, 5 V Netzteil, ESP32', { strips: 2, load: 0 }],
  ['zwei WS2812B Ringe mit je 16 LEDs, ESP32, USB-C', { strips: 2, leds: 32, load: 0 }],
  ['zwei Neopixel-Streifen, einer mit 60 LEDs und einer mit 144 LEDs, 5 V, ESP32', { strips: 2, leds: 204, led: 0 }],
  ['WS2812B Streifen mit 60 LEDs und 3 Status-LEDs, 5 V, ESP32', { strips: 1, leds: 60, led: 3 }],
  ['WS2812B-Streifen mit 100 LEDs und zusätzlich 2 Ausgänge für 5V-Lüfter, ESP32, 5 V', { strips: 1, leds: 100, load: 2 }],
  ['ESP32, 12V, Lüftersteuerung, Relais', { load: 1 }],
  ['ESP32 12 V, Türkontakt, Fensterkontakt, 2 Endschalter, Relais', { input: 4, load: 1 }],
  ['4 Eingänge und 4 Ausgänge 24 V, je Ausgang eine LED, ESP32', { input: 4, load: 4, led: 4 }],
  ['Alarmanlage 12 V ESP32: 3 Türkontakte und 2 Fensterkontakte, ein Relais', { input: 5, load: 1 }],
  ['Pumpe über Relais schalten, 12 V ESP32, Taster', { load: 1, button: 1 }]
]

/** Runde 2: vor der Reparatur geschrieben, ohne den Code oder die Sätze der Gegenprüfung dazu anzusehen */
const D: [string, Want][] = [
  ['Rollosteuerung ESP32 24 V: 3 Rollos, pro Rollo 2 Relais, 2 Taster und 1 Endschalter', { load: 6, button: 6, input: 3 }],
  ['ESP32 12 V für 4 Gewächshausbeete, jedes Beet bekommt ein Ventil und einen Taster', { load: 4, button: 4 }],
  ['2 Garagentore an 24 V, ESP32, für jedes Tor zwei Relais und zwei Endschalter', { load: 4, input: 4 }],
  ['Es gibt drei Zimmer, in jedem Zimmer sollen 2 Lampen geschaltet werden, 24 V, ESP32', { load: 6 }],
  ['5 V ESP32 WS2812B: drei Regalböden, je Regalboden ein Streifen mit 40 LEDs', { strips: 3, leds: 120, load: 0 }],
  ['Neopixel an ESP32, 5 V Netzteil, 2 Stück, jeweils 72 LEDs', { strips: 2, leds: 144 }],
  ['WS2812B Streifen 2 Stück à 90 LEDs, 5 V, ESP32', { strips: 2, leds: 180 }],
  ['ESP32 5 V, WS2812B Streifen mit 50, 70 und 90 LEDs', { strips: 3, leds: 210 }],
  ['ESP32 mit 5 V, zwei WS2812B Streifen, einer 2 m und einer 3 m lang, 60 LEDs pro Meter', { strips: 2, leds: 300 }],
  ['drei Streifen WS2812B zu je 2 Metern mit 30 LEDs pro Meter, ESP32, 5 V', { strips: 3, leds: 180 }],
  ['4 x 1 m WS2812B mit 60 LEDs/m, 5 V 20 A, ESP32', { strips: 4, leds: 240 }],
  ['WS2812B 5 V ESP32, zwei Streifen mit insgesamt 100 LEDs', { strips: 2, leds: 100 }],
  ['ein WS2812B-Streifen mit 5 m und 60 LEDs/m, 5 V, ESP32', { strips: 1, leds: 300 }],
  ['ESP32 24 V, 4fach Relais und 6fach Eingang', { load: 4, input: 6 }],
  ['ESP32 24 V, vierfach-Relaismodul, zweifach-Taster', { load: 4, button: 2 }],
  ['6 mal Eingang, 3 mal Relais, 24 V, ESP32', { input: 6, load: 3 }],
  ['Eingänge: acht Stück, Ausgänge: vier Stück, 24 V, ESP32', { input: 8, load: 4 }],
  ['12 V ESP32, 3 Lüfter, Pumpe, Heizung', { load: 5 }],
  ['12 V ESP32, Pumpe, Lüfter, 2 Ventile und eine Lampe', { load: 5 }],
  ['24 V ESP32, 2 Relais und ein weiteres Relais als Reserve', { load: 3 }],
  ['24 V ESP32, 5 Ventile, dazu 2 Reserveausgänge', { load: 7 }],
  ['ESP32 24 V, 6 Eingänge plus 2 Reserve-Eingänge, 1 Relais', { input: 8, load: 1 }],
  ['3 DC-Motoren 6 V mit jeweils einem Endschalter, ESP32, USB-C', { motor: 3, input: 3 }],
  ['Zwei DC-Motoren 12 V, jeder Motor hat 2 Endschalter, ESP32', { motor: 2, input: 4 }],
  ['ESP32 24 V, 2 Pumpen, pro Pumpe ein Taster und eine Status-LED', { load: 2, button: 2, led: 2 }],
  ['ESP32 24 V, 4 Relais, zu jedem Relais ein Taster', { load: 4, button: 4 }],
  ['ESP32 24 V, 4 Ventile, jedes mit eigener LED', { load: 4, led: 4 }],
  ['12 V, ESP32: sechs Magnetventile, je Ventil 300 mA', { load: 6 }],
  ['12 V, ESP32, 4 Relais, je 2 davon für Licht und Heizung', { load: 4 }],
  ['24 V ESP32, 8 Eingänge, davon 4 für Endschalter', { input: 8 }],
  ['24 V ESP32, insgesamt 6 Relais, 4 für Licht und 2 für Lüfter', { load: 6 }],
  ['ESP32 24 V, zwei Gruppen mit je 3 Relais', { load: 6 }],
  ['ESP32 24 V, 2x4 Relais und 2x4 Eingänge', { load: 8, input: 8 }],
  ['ESP32 an 12 V, ein Dutzend Eingänge und ein halbes Dutzend Relais', { input: 12, load: 6 }],
  ['ESP32 an 12 V mit einem Paar Relais und drei Tastern', { load: 2, button: 3 }],
  ['ESP32 an 24 V, Relais (6 Stück), Taster (2 Stück)', { load: 6, button: 2 }],
  ['ESP32 24 V, beide Tore brauchen je 1 Relais und 2 Endschalter', { load: 2, input: 4 }],
  ['Aquarium 12 V ESP32: Pumpe, Heizung, Licht, je mit Taster', { load: 3, button: 3 }],
  ['24 V ESP32 Bewässerung mit sieben Ventilen und einer Pumpe', { load: 8 }],
  ['ESP32-C3 12 V, 2 Kanal Dimmer für LED-Streifen, pro Kanal ein Taster', { load: 2, button: 2 }],
  ['ESP32 24 V: 3 Förderbänder mit je 1 Relais, 2 Lichtschranken-Eingängen und 1 Taster', { load: 3, input: 6, button: 3 }],
  ['ESP32 24 V, vier Relais für vier Lampen', { load: 4 }],
  ['ESP32 12 V, 3 Pumpen mit 1 A und 2 Ventile mit 0,5 A', { load: 5 }],
  ['Ampel mit rot, gelb und grün, 24 V Lampen, ESP32, 3 Ausgänge', { load: 3 }],
  ['Terrarium ESP32 12 V: 2 Lampen, 1 Heizmatte, 1 Nebler, 2 Lüfter', { load: 6 }],
  ['ESP32 24 V, pro Etage 2 Relais, 3 Etagen', { load: 6 }]
]

/** Sätze einer unabhängigen Prüfung samt ihren Erwartungen */
const E: [string, Want][] = [
  ['brauch ne platine mit esp32 und 12v für 3 pumpen und 2 ventiele', { load: 5 }],
  ['ESP32 24V, hätte gern sechs Relays und 4 Tatser', { load: 6, button: 4 }],
  ['2 WS2812 Streifen, je 5 m mit 60 LEDs/m, 5V Netzteil, ESP32', { strips: 2, leds: 600, load: 0 }],
  ['3x ws2812b strip a 1m (60 leds pro meter) an esp32, 5v', { strips: 3, leds: 180, load: 0 }],
  ['ESP32 5V, 4 LED-Streifen WS2812B mit 30, 40, 50 und 60 LEDs', { strips: 4, leds: 180, load: 0 }],
  ['Ein Streifen WS2812B 2 Meter lang, 144 LEDs pro Meter, ESP32, 5 V Netzteil', { strips: 1, leds: 288, load: 0 }],
  ['24V ESP32: 2 Relais für Licht, 1 Relais für die Pumpe und 3 Taster', { load: 3, button: 3 }],
  ['Ich möchte 4 Rolläden steuern, je Rolladen 2 Relais und 2 Taster, ESP32, 24 V', { load: 8, button: 8 }],
  ['je 3 Relais und Eingänge, ESP32 an 24V', { load: 3, input: 3 }],
  ['ESP32, 12 V, ein paar Taster (4) und 2 Lüfter', { button: 4, load: 2 }],
  ['Aquariumsteuerung 12V mit ESP32: 1 Heizstab, 2 Pumpen, 1 Lüfter, 1 Taster, 2 Schwimmerschalter', { load: 4, button: 1, input: 2 }],
  ['8-Kanal Relaiskarte mit ESP32, 24 V', { load: 8 }],
  ['8fach Relais und 8fach Eingang, ESP32, 24V', { load: 8, input: 8 }],
  ['zwei dutzend Taster? nein, 6 Taster reichen, ESP32 USB-C', { button: 6 }],
  ['ESP32 mit 2 DC Motoren (12V, 1A) und pro Motor 2 Endschalter', { motor: 2, input: 4 }],
  ['24 V, ESP32, drei Magnetventile à 0,5 A, zwei Pumpen à 1 A', { load: 5 }],
  ['ESP32 mit 12 V: Lüfter 4 Stk, Taster 1 Stk', { load: 4, button: 1 }],
  ['ESP32-C3 5V, zwei Neopixel Stränge mit zusammen 200 LEDs', { strips: 2, leds: 200, load: 0 }],
  ['WS2812B-Streifen, 3 Stück, jeder 100 LEDs lang, ESP32, 5 V 10 A', { strips: 3, leds: 300, load: 0 }],
  ['Fußbodenheizung: 6 Heizkreise mit je einem Stellventil 24 V, ESP32', { load: 6 }],
  ['für 2 Tore je einen Motor (12 V, 1 A) und je zwei Endschalter, ESP32', { motor: 2, input: 4 }],
  ['ESP32 24V 4 Relais, davon 2 für Licht und 2 für Lüfter', { load: 4 }],
  ['ESP32, 24 V, mindestens 5 Eingänge und maximal 3 Relais', { input: 5, load: 3 }],
  ['einen Taster, einen Lüfter und nen WS2812B Streifen mit 50 LEDs, ESP32 an 5 V', { button: 1, load: 1, strips: 1, leds: 50 }],
  ['vier mal WS2812B mit je 1,5 m à 60 LED/m, 5V, ESP32', { strips: 4, leds: 360, load: 0 }],
  ['Hochbeet: 12V, ESP32, Pumpe, 2 Ventile und 3 Status LEDs', { load: 3, led: 3 }],
  ['ESP32 12 V, 2-Kanal-Relais plus Taster je Kanal', { load: 2, button: 2 }],
  ['Garagentor: 2 Endschalter, 1 Taster, 1 Relais, 24V, ESP32', { input: 2, button: 1, load: 1 }],
  ['ESP32 24V, 3 Pumpen und zusätzlich noch 1 Reserve-Ausgang', { load: 4 }],
  ['12 V, ESP32: zehn Eingänge, zwo Relais', { input: 10, load: 2 }],
  ['5V ESP32 WS2812B Matrix 8x32 und 2 Taster', { strips: 1, leds: 256, button: 2, load: 0 }],
  ['ESP32 an 24V mit 2x4 Relais', { load: 8 }],
  ['LED-Controller mit ESP32, 2 WS2812B Streifen mit 5 m und 60 LEDs/m, 5 V Netzteil', { strips: 2, leds: 600, load: 0 }],
  ['3 WS2812B Streifen, jeder mit 100 LEDs, ESP32, 5 V', { strips: 3, leds: 300, load: 0 }],
  ['4x WS2812B mit je 50 LEDs, ESP32, 5 V 20 A', { strips: 4, leds: 200, load: 0 }],
  ['2 DC Motoren mit je 2 Endschaltern, ESP32, 12 V', { motor: 2, input: 4 }]
]

/** Zweiter Satz eigener Sätze, geschrieben als das Netz schon stand, vor dem ersten Lauf damit */
const F: [string, Want][] = [
  ['ESP32 24 V: 5 Türen, pro Tür ein Magnetventil und ein Türkontakt', { load: 5, input: 5 }],
  ['Für jede der 3 Boxen brauche ich 2 Lüfter und einen Taster, 12 V, ESP32', { load: 6, button: 3 }],
  ['12 V ESP32, je 3 Pumpen und 3 Ventile', { load: 6 }],
  ['24 V ESP32, 2 Schaltschränke mit jeweils 3 Relais', { load: 6 }],
  ['ESP32 5 V, WS2812B: 4 Bahnen zu je 30 LEDs', { strips: 4, leds: 120 }],
  ['2 Lichterketten WS2812B mit 50 und 80 LEDs, 5 V, ESP32', { strips: 2, leds: 130 }],
  ['ESP32 12 V, Relais 2x, Taster 3x', { load: 2, button: 3 }],
  ['24 V, ESP32, sechs Eingänge, davon zwei für Endschalter, und vier Relais', { input: 6, load: 4 }],
  ['ESP32 24 V, vier Kanäle, jeder Kanal 2 A', { load: 4 }],
  ['WS2812B 3 x 100 LEDs, ESP32, 5 V', { strips: 3, leds: 300 }],
  ['ESP32 12 V, ein Lüfter pro Schrank, 3 Schränke', { load: 3 }],
  ['24 V ESP32 mit 7 Eingängen und 5 Lampen à 10 W', { input: 7, load: 5 }],
  ['12 V, ESP32: Pumpe 1, Pumpe 2, Pumpe 3 und ein Taster', { load: 3, button: 1 }],
  ['2 Etagen, 3 Ventile je Etage, 24 V, ESP32', { load: 6 }]
]
/** Dritter Satz eigener Sätze, nach dem Netz und vor dem ersten Lauf damit geschrieben: 12 von 20 lasen sich auf Anhieb richtig */
const G: [string, Want][] = [
  ['Hühnerstall 12 V mit ESP32: 2 Klappen, jede Klappe hat ein Relais und 2 Endschalter', { load: 2, input: 4 }],
  ['An jedem der 4 Tische zwei Lampen, 24 V, ESP32', { load: 8 }],
  ['ESP32 24 V, zwei Pumpen sowie je Pumpe ein Schwimmerschalter', { load: 2, input: 2 }],
  ['ESP32 5 V 20 A, 3 WS2812B-Streifen, insgesamt 6 m, 60 LEDs/m', { strips: 3, leds: 360 }],
  ['24 V, ESP32, 3 Zonen mit je 2 Ventilen plus eine Hauptpumpe', { load: 7 }],
  ['12 V ESP32: Lüfter (3 Stück), Pumpe (1 Stück), Taster (2 Stück)', { load: 4, button: 2 }],
  ['ESP32 24 V mit acht Eingängen und acht Ausgängen', { input: 8, load: 8 }],
  ['Pro Beet 1 Ventil, insgesamt 6 Beete, 12 V, ESP32', { load: 6 }],
  ['ESP32 24 V: 2 Motoren 1 A, je Motor ein Endschalter links und einer rechts', { motor: 2, input: 4 }],
  ['24 V ESP32: vier Relais und noch zwei Relais extra', { load: 6 }],
  ['ESP32 12 V, zwei Doppelrelais', { load: 4 }],
  ['ESP32 12 V, 3er-Taster und 2 Relais', { button: 3, load: 2 }],
  ['24 V ESP32, für 5 Heizkörper jeweils ein Stellventil, dazu 1 Pumpe', { load: 6 }],
  ['ESP32 USB-C mit 2 Tastern und je Taster einer LED', { button: 2, led: 2 }],
  ['ESP32 24 V, 10 Lampen in 2 Gruppen', { load: 10 }],
  ['12 V, ESP32, 2-mal 4 Relais', { load: 8 }],
  ['6 Ventile 24 V, jeweils 0,5 A, 6 Eingänge, ESP32', { load: 6, input: 6 }],
  ['ESP32 5 V, zwei Ringe WS2812B mit 24 LEDs', { strips: 2, leds: 48 }]
]
/** Vierter Satz, ebenso vor dem ersten Lauf geschrieben: 8 von 15 auf Anhieb richtig, 5 still falsch, danach repariert */
const H: [string, Want][] = [
  ['Schaltkasten 24 V mit ESP32: 2 Reihen à 4 Relais', { load: 8 }],
  ['ESP32 12 V, 3 Aquarien, jeweils Pumpe und Heizstab schalten', { load: 6 }],
  ['24 V, ESP32, Relais: 4, Taster: 3, Eingänge: 2', { load: 4, button: 3, input: 2 }],
  ['ESP32 5 V: 2 Regale, jedes Regal 1,5 m WS2812B mit 60 LEDs pro Meter', { strips: 2, leds: 180 }],
  ['ESP32 24 V, pro Ventil ein Endschalter, es sind 5 Ventile', { load: 5, input: 5 }],
  ['ESP32 24 V, 4 Eingänge zu je 24 V und 4 Relais zu je 2 A', { input: 4, load: 4 }],
  ['24 V ESP32, dreimal Relais, zweimal Taster', { load: 3, button: 2 }],
  ['ESP32 mit 12 V, 6 Lüfter à 0,2 A und pro Lüfter eine LED', { load: 6, led: 6 }],
  ['ESP32 24 V, 3 Pumpen, zu jeder Pumpe gehört ein Taster und ein Schwimmerschalter', { load: 3, button: 3, input: 3 }],
  ['ESP32 12 V für 2 Zelte: je Zelt 1 Lüfter, 1 Lampe und 1 Pumpe', { load: 6 }],
  ['24 V ESP32, 5 Ausgänge, 1 davon als Reserve', { load: 5 }],
]
/** Fünfter Satz: die ersten Fehler einer weiteren Blindprobe und 14 neue Sätze, davon 8 auf Anhieb richtig, 2 gefragt, 4 still falsch */
const I: [string, Want][] = [
  ['ESP32 24 V, Eingänge 4, Ausgänge 6', { input: 4, load: 6 }],
  ['5 V ESP32, WS2812B Streifen links 1 m und rechts 2 m, 60 LEDs/m', { strips: 2, leds: 180 }],
  ['ESP32 5 V, zwei gleiche WS2812B Streifen, jeweils 2,5 m, 30 LEDs pro Meter', { strips: 2, leds: 150 }],
  ['24 V, ESP32, Ventile (4) und Endschalter (4)', { load: 4, input: 4 }],
  ['ESP32 12 V, 4 Bienenstöcke mit jeweils einer Heizmatte und einem Lüfter', { load: 8 }],
  ['24 V ESP32: 3 Pumpen, 3 Taster, 3 Endschalter', { load: 3, button: 3, input: 3 }],
  ['Carport 12 V ESP32, zwei Lampen je Stellplatz, drei Stellplätze', { load: 6 }],
  ['5 V ESP32, WS2812B, 6 Buchstaben mit je 12 LEDs', { leds: 72 }],
  ['ESP32 24 V, ein Relais je Phase, 3 Phasen', { load: 3 }],
  ['ESP32 12 V, 5 Lüfter, einer davon als Reserve, 2 Taster', { load: 5, button: 2 }],
  ['ESP32 24 V, 3 Tore, pro Tor Relais und Endschalter', { load: 3, input: 3 }],
  ['ESP32 USB-C, 4 Tasten und 4 LEDs, dazu 2 Relais', { button: 4, led: 4, load: 2 }],
  ['5 V 10 A ESP32, drei WS2812B Streifen: 40, 60 und 80 LEDs', { strips: 3, leds: 180 }],
  ['ESP32 24 V, 2 Hebebühnen, jeweils 2 Relais, 3 Endschalter und 1 Taster', { load: 4, input: 6, button: 2 }]
]
/** Dritte Runde: Befunde der zweiten Gegenprüfung samt ihren Erwartungen */
const J: [string, Want][] = [
  ['Treppenlicht: ESP32-C3, 5 V Netzteil 4 A, ein WS2812B Streifen mit 60 LEDs, 2 Taster', { strips: 1, leds: 60, load: 0, button: 2 }],
  ['Treppenbeleuchtung mit ESP32, 5 V, WS2812B mit 80 LEDs', { leds: 80, load: 0 }],
  ['LED-Beleuchtung mit ESP32, 5 V, WS2812B, 60 LEDs', { leds: 60, load: 0 }],
  ['ESP32, Regalbeleuchtung aus 2 WS2812B Streifen mit je 30 LEDs, 5 V', { strips: 2, leds: 60, load: 0 }],
  ['ESP32 12 V, WS2812B Streifen mit 60 LEDs und eine Leuchte 12 V schalten', { leds: 60, load: 1 }],
  ['ESP32 12 V, WS2812B mit 30 LEDs, dazu 2 Lampen', { leds: 30, load: 2 }],
  ['Relaismodul: ESP32, 12 V, Relais K1 bis K6', { load: 6 }], ['STM32 mit 2x4 digitalen Eingängen 24 V', { input: 8 }], ['STM32, 24 V, 2 x 4 galvanisch getrennte Eingänge', { input: 8 }],
  ['ESP32 24 V, Ventile V1-V4 und 2 Taster', { load: 4, button: 2 }],
  ['Bitte erst mal nur 2 Relais, später sollen es 8 werden, ESP32 24V', { load: 2 }],
  ['ESP32 24 V, 3 Relais, 2 Taster, später 6 Relais', { load: 3, button: 2 }]
]
/** Blindprobe der dritten Runde, erster Lauf: 17 richtig, 1 gefragt, 2 still falsch; danach repariert */
const K: [string, Want][] = [
  ['Kellerlicht mit ESP32-C3, WS2812B Streifen 90 LEDs, 5 V Netzteil, ein Taster', { load: 0, leds: 90, button: 1 }],
  ['Schrankbeleuchtung: ESP32, 5 V, 2 WS2812B Streifen mit je 45 LEDs und Türkontakt', { load: 0, strips: 2, leds: 90, input: 1 }],
  ['Balkonlampe aus WS2812B mit 24 LEDs, ESP32, USB-C', { load: 0, leds: 24 }],
  ['ESP32 24 V, Pumpen P1 bis P3 und Taster T1 bis T2', { load: 3, button: 2 }],
  ['ESP32 24 V, Eingänge E1 bis E8, Ausgänge A1 bis A4', { input: 8, load: 4 }],
  ['Zuerst 1 Relais, irgendwann 4, ESP32 12 V', { load: 1 }],
  ['ESP32 12 V mit 2 Lüftern, später vielleicht noch 2 Pumpen', { load: 2 }],
  ['ESP32 12 V, 12-V-Flurlicht schalten und WS2812B Streifen mit 20 LEDs', { load: 1, leds: 20 }],
  ['5 V ESP32, 60er WS2812B Band, 3 m lang', { load: 0, leds: 180 }],
  ['ESP32 5 V, 2 Streifen 144er WS2812B, je 0,5 m', { load: 0, strips: 2, leds: 144 }],
  ['Modbus-Zähler mit ESP32 abfragen, 24 V, RS485, 1 Relais', { load: 1 }],
  ['24 V ESP32, Relais 1-4, Eingänge 1-6', { load: 4, input: 6 }],
  ['Weihnachtsbeleuchtung ESP32 5 V, WS2812B, 4 Stränge mit je 50 LEDs', { load: 0, strips: 4, leds: 200 }],
  ['Schreibtischlampe mit 30 WS2812B LEDs, ESP32-C3, 5 V, Drehgeber', { load: 0, leds: 30 }],
  ['ESP32 24 V: 2 Deckenlampen, 1 Wandlampe, 3 Taster', { load: 3, button: 3 }],
  ['Terrassenbeleuchtung 24 V, ESP32, 3 Lampen', { load: 3 }],
  ['ESP32 5 V 6 A, WS2812B Lichterkette 100 LEDs, 1 Taster', { load: 0, leds: 100, button: 1 }],
  ['Bühnenlicht: ESP32, 5 V, WS2812B 8x8 Matrix, 2 Taster', { load: 0, leds: 64, button: 2 }],
  ['ESP32 12 V, vorerst 3 Relais, in Zukunft 6 Relais, 2 Taster', { load: 3, button: 2 }]
]
/** Mehrdeutig oder unvollständig: Hier muss eine Mengenfrage kommen, nie still eine Zahl */
const ASK: string[] = [
  'ESP32 12 V, Ventil links, Ventil rechts, Pumpe',
  '24 V ESP32, je Zimmer 2 Relais und ein Taster',
  '12 V ESP32, für jede Pflanze eine Pumpe',
  '3 Fenster mit je 2 Relais, 2 Taster, ESP32, 24 V',
  'ESP32 5 V, 3 WS2812B-Streifen mit 30 und 60 LEDs',
  'ESP32 24 V, 6 Relais und 4 Lichtschranken',
  'ESP32 24 V, 8 Relais, je Relais 2 Dingsbums',
  '24 V ESP32, pro Maschine 1 Relais, 2 Eingänge',
  'ESP32 12 V, mehrere Relais und 2 Taster',
  'ESP32 12 V, 2 Pumpen, 3 Ventile, je 1 Taster',
  'ESP32 24 V, 3 Regale, an jedem Regal zwei Sprinkler',
  'ESP32 5 V, 5 WS2812B Streifen, zwei mit 30 LEDs, drei mit 60 LEDs',
  'ESP32 12 V, ein paar Relais und ein Taster',
  'ESP32 24 V, 4 Endschalter und 3 Eingänge'
]

let fails = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { console.log(' FEHLER ' + m); fails++ } }
/** Mehr als baubar: Der Plan hält an und nennt die gewünschte Zahl. Auch dann ist sie richtig gelesen. */
const capped = (r: Requirements, re: RegExp): number | undefined => { for (const m of r.missing ?? []) { const x = /^(\d+) (\S+)/.exec(m); if (x && re.test(m)) return Number(x[1]) } return undefined }
function got(r: Requirements): Required<Want> {
  const f = new Set<string>(r.features), x = new Set<string>(r.extras ?? [])
  return {
    load: capped(r, /^\d+ Lastausg/) ?? (f.has('load') ? r.counts.load : 0), input: capped(r, /^\d+ Eingänge/) ?? (x.has('inputs') ? r.counts.input ?? 0 : 0), button: capped(r, /^\d+ Taster/) ?? (x.has('button') ? r.counts.button ?? 1 : 0),
    motor: f.has('motor') ? r.counts.motor : 0, led: f.has('led') ? r.counts.led : 0, strips: capped(r, /^\d+ LED-Streifen/) ?? (x.has('pixel') ? r.counts.strip ?? 1 : 0), leds: x.has('pixel') ? r.counts.pixel ?? 0 : 0, env: x.has('env')
  }
}
for (const [part, list] of [['A', A], ['B', B], ['C', C], ['D', D], ['E', E], ['F', F], ['G', G], ['H', H], ['I', I], ['J', J], ['K', K]] as const) for (const [text, want] of list) {
  const r = parseRequirements(text).req, g = got(r)
  const bad = (Object.keys(want) as (keyof Want)[]).filter(k => g[k] !== want[k]).map(k => `${k} ${g[k]} statt ${want[k]}`)
  ok(!bad.length, `${part}: „${text}": ${bad.join(', ')}`)
  // Was in den Plan geht, wird dort auch gebaut – oder der Plan hält an und sagt es
  const p = planDesign(r), n = (re: RegExp) => p.blocks.filter(b => re.test(b.block.id)).length
  if (!p.blocking.length) ok(n(/^(?:lowside|highside|relay)$/) === g.load && n(/^ledstrip/) === g.strips && n(/^input/) === g.input && n(/^button/) === g.button, `${part}: Plan weicht ab: „${text}"`)
}

// ---------- Sicherheitsnetz: Zahlen und „je", die nicht aufgehen ----------
const ask = (text: string, more: object = {}, s = new Session()) => s.planDesign({ text, ...more } as never) as unknown as { open_questions: { field: string; question: string; suggest?: string; options: string[] }[]; more_questions?: number; requirements: Requirements; assumptions?: { field?: string; text: string }[] }
const countsAsked = (text: string) => ask(text).open_questions.filter(q => /^(?:anzahl|counts)(?:\.|$)/.test(q.field))
for (const t of ASK) { const q = countsAsked(t); ok(q.length > 0 && q.every(x => !!x.suggest), `gefragt mit Vorschlag: „${t}"`) }
// Gegenprobe: eindeutige Sätze bekommen keine Mengenfrage. Hier lässt der Satz wirklich zwei Lesarten zu, oder die Frage gab es schon vorher:
const MAY = /beide Tore/
for (const list of [A, B, C, D, E, F, G, H, I, J, K]) for (const [t] of list) if (!MAY.test(t)) { const q = countsAsked(t); ok(!q.some(x => x.field.startsWith('anzahl')), `keine überflüssige Mengenfrage: „${t}": ${q.map(x => x.question).join(' ')}`) }
{
  const t = '24 V ESP32, je Zimmer 2 Relais und ein Taster', by = (a: string) => got(ask(t, { answers: { 'anzahl.mal': a } }).requirements)
  for (const [a, load, button] of [['3-mal: 6 Lastausgänge, 3 Taster', 6, 3], ['5', 10, 5], ['4-mal', 8, 4], ['vier', 8, 4], ['6 Relais und 2 Taster', 6, 2]] as const) { const g = by(a); ok(g.load === load && g.button === button, `Antwort „${a}": ${g.load} Ausgänge, ${g.button} Taster`) }
  ok(!ask(t, { answers: { 'anzahl.mal': '3-mal' } }).open_questions.some(q => q.field.startsWith('anzahl')), 'beantwortet: nicht noch einmal gefragt')
  const some = ask('ESP32 12 V, 2 Relais und Pumpe').open_questions.find(q => q.field === 'counts.load')
  ok(!some || some.suggest === '3', `ungezählter Posten: Vorschlag ist die gelesene Zahl (${some?.suggest})`)
  ok(!countsAsked('12 V ESP32 fürs Wohnmobil: 5 Lampen, Wasserpumpe, Lüfter, 3 Taster').length, 'Einzelposten in der Aufzählung: gezählt ohne Frage')
  const w = '3 Fenster mit je 2 Relais, 2 Taster, ESP32, 24 V'
  ok(got(ask(w, { answers: { 'anzahl.button': '4' } }).requirements).button === 4 && got(ask(w, { answers: { 'anzahl.button': '2 Taster' } }).requirements).button === 2, 'eigene Zahl und Vorschlag wirken')
  const p = 'ESP32 5 V, 3 WS2812B-Streifen mit 30 und 60 LEDs'
  ok(got(ask(p, { answers: { 'anzahl.pixel': '150' } }).requirements).leds === 150, 'LED-Summe als Antwort')
  ok(ask('ESP32, 2 WS2812B Streifen mit 5 m und 60 LEDs/m, 5 V 30 A Netzteil', { approval: 'decide' }).assumptions!.some(x => /600 LEDs.*Länge je Streifen vermutet/.test(x.text)), 'Länge ohne „je": als Annahme sichtbar')
}
{
  const volts = ask('ESP32 5 V, WS2812B Streifen 60 LEDs').open_questions
  ok(!volts.some(q => q.field === 'power'), '5 V steht im Satz: Netzteil nicht noch einmal gefragt')
  ok(ask('ESP32 5 V, 144er WS2812B Streifen').open_questions.some(q => q.field === 'led.laenge'), '„144er" ist die Dichte: Länge gefragt')
  const p = ask('Bitte erst mal nur 2 Relais, später sollen es 8 werden, ESP32 24V', { approval: 'decide' }) as unknown as { assumptions: { text: string }[]; main_missing?: unknown[]; coverage: { open: string[] } }
  ok(p.assumptions.some(a => /später sollen es 8 werden/.test(a.text)) && !p.main_missing && !p.coverage.open.length, 'späterer Ausbau: als Annahme genannt, sonst nichts offen')
  const m = (t: string) => (ask(t) as unknown as { main_missing?: unknown[] }).main_missing
  ok(!m('Modbus Zähler-Gateway: ESP32-S3, RS-485, 24 V Versorgung, 2 Status-LEDs'), 'Modbus-Zähler: RS-485 genügt')
  ok(!!m('ESP32-S3 mit RS-485 und Zähler für Impulse, 24 V'), 'Impulszähler neben RS-485 bleibt offen')
}
{
  // „entscheide selbst": gebaut wird mit dem Vorschlag, „bestellfertig" bleibt gesperrt
  const lock = (text: string) => { const s = new Session(); s.buildDesign({ text, approval: 'decide', route: false } as never); return (wishDeviations((s as unknown as { board: Board }).board) ?? []).filter(d => /Menge nicht bestätigt/.test(d.text)) }
  ok(lock('24 V ESP32, je Zimmer 2 Relais und ein Taster').length === 1, 'entscheide selbst: unklare Menge sperrt nach dem Bau')
  ok(lock('ESP32 24 V, 6 Relais und 4 Lichtschranken').length === 1, 'entscheide selbst: nicht zugeordnete Zahl sperrt nach dem Bau')
  ok(!lock('ESP32 24 V, 2 Relais und 2 Taster').length, 'klare Menge sperrt nicht')
}

// ---------- mehrere Streifen: gebaut, beschriftet, nachgezählt ----------
const two = A[1][0], r2 = parseRequirements(two).req, p2 = planDesign({ ...r2, power: { source: 'dc', vMin: 4.5, vMax: 5.5 } })
ok(p2.gpio.filter(g => /^PIXEL\d$/.test(g.signal)).length === 2 && new Set(p2.gpio.map(g => g.pin)).size === p2.gpio.length, 'zwei Streifen: zwei eigene Datenpins')
ok(p2.blocks.filter(b => /^j_pixel\d$/.test(b.block.id)).length === 2, 'zwei Streifen: zwei Klemmen')
ok(/2 Datenausgänge/.test(p2.decisions.find(d => d.topic === 'LED-Streifen')?.choice ?? '') && /200 LEDs/.test(p2.decisions.find(d => d.topic === 'LED-Streifen')?.why ?? ''), 'Strom für alle 200 LEDs gerechnet')
const cov2 = coverage(r2, p2.blocks.map(b => b.block.id)), cov1 = coverage(r2, ['ledstrip'])
ok(cov2.done.includes('2 Ausgänge für adressierbare LEDs') && cov1.open.some(o => /^2 Ausgänge für adressierbare LEDs \(1 im Plan\)/.test(o)), 'Abdeckung zählt die Streifen')
const five = parseRequirements(B[4][0]).req
ok(planDesign(five).blocking.some(b => new RegExp(`^5 LED-Streifen: .*höchstens ${STRIP_MAX}`).test(b)) && coverage(five, planDesign(five).blocks.map(b => b.block.id)).open.some(o => /^5 LED-Streifen/.test(o)), 'fünf Streifen: der Plan hält an und sagt es')
ok(!strayCount(two, r2) && countsInText(two).some(w => w.key === 'pixel' && w.n === 2) && !countsInText(two).some(w => w.key === 'load'), 'Wortlaut: zwei Datenausgänge, keine Lastausgänge')
{
  // Schaltplan und Netze ohne Anordnung: genügt zum Zählen
  const s = new Session(), x = s as unknown as { placeList: unknown }
  x.placeList = () => { throw new Error('bis hier') }
  try { s.buildDesign({ text: '', requirements: { ...r2, power: { source: 'dc', vMin: 4.5, vMax: 5.5 }, pixelCurrent: 10 } }) } catch (e) { if ((e as Error).message !== 'bis hier') throw e }
  const b = s.board!, wants = wantsOf(r2, countsInText(two)).filter(w => w.key === 'pixel' || w.key === 'load')
  ok(builtFacts(b).pixel === 2 && builtFacts(b).load === 0 && !deviations(b, wants).some(d => d.key !== 'blind'), `Nachzählung: ${builtFacts(b).pixel} Datenausgänge gebaut`)
  const net = b.nets.findIndex(n => /LED_DATA2$/.test(n)), cut: Board = { ...b, footprints: b.footprints.filter(f => !(/Terminal/i.test(f.props.FootprintId ?? f.lib) && f.pads.some(p => p.net === net))) }
  ok(deviations(cut, wants).some(d => /^2 Datenausgänge für LED-Streifen gewünscht.*, 1 gebaut$/.test(d.text)), 'Gegenprobe: fehlt eine Klemme, meldet es die Nachzählung')
}

// ---------- Ersatz gilt nie still als erledigt ----------
type Plan = { open_questions: { field: string; options: string[] }[]; assumptions?: { field: string; text: string }[]; requirements: Requirements; coverage: { done: string[]; open: string[]; assumed: string[] } }
const plan = (text: string, answers?: Record<string, string>, functions?: object[]) => new Session().planDesign({ text, detail: true, ...(answers ? { answers } : {}), ...(functions ? { functions } : {}) } as never) as unknown as Plan
for (const text of ['ESP32 mit Temperatursensor über I²C, USB-C', 'ESP32-C3 mit I2C-Temperatursensor und 2 Relais, 12 V', 'Feuchtesensor per I2C an ESP32, Netzteil 12 V, ein Lüfter 1 A']) {
  const p = plan(text), q = p.open_questions.find(x => x.field === 'sensor.platz')
  ok(!!q && /BME280/.test(q.options[0]) && !p.coverage.done.some(d => /sensor/i.test(d)), `Sensor nur als Stecker wird gefragt: „${text}"`)
  const yes = plan(text, { 'sensor.platz': q?.options[0] ?? '' }), no = plan(text, { 'sensor.platz': q?.options[1] ?? '' })
  ok(!!yes.requirements.extras?.includes('env') && yes.coverage.done.some(d => /Klimasensor/.test(d)), `Antwort „auf der Platine": BME280 im Plan („${text}")`)
  ok(!no.requirements.extras?.includes('env') && !no.coverage.done.some(d => /sensor/i.test(d)) && no.coverage.assumed.some(d => /^Sensor als Modul/.test(d)) && !no.open_questions.some(x => x.field === 'sensor.platz'), `Antwort „Stecker": steht als Annahme, nicht als umgesetzt („${text}")`)
}
{
  const p = plan('ESP32 mit Lichtsensor über I²C, USB-C')
  ok(!p.coverage.done.some(d => /sensor/i.test(d)) && p.coverage.assumed.some(d => /^Sensor als Modul/.test(d)) && !p.open_questions.some(q => q.field === 'sensor.platz'), 'anderer Sensor: nur der Anschluss, als Annahme genannt')
  const plug = plan('ESP32 mit Stecker für einen Temperatursensor über I²C, USB-C')
  ok(plug.coverage.done.some(d => /^Sensor über den I²C-Stecker/.test(d)) && !plug.open_questions.some(q => q.field === 'sensor.platz'), 'ausdrücklich ein Stecker gewünscht: umgesetzt, keine Frage')
  const air = plan('Raumklima erfassen: Luftfeuchtigkeit und Temperatur, ESP32 über USB-C')
  ok((air.assumptions ?? []).some(a => /BME280/.test(a.text)), 'BME280 steht bei den Annahmen')
  const wire = plan('Datenlogger für Temperatur und Luftfeuchte messen, ESP32, USB-C', { 'sensor.fuehler': 'Fühler mit I²C am Stecker (z. B. SHT31)' })
  ok(!wire.requirements.extras?.includes('env'), 'Antwort „am Stecker" nimmt den BME280 wieder heraus')
}
// ---------- Funktionsliste des Assistenten ----------
{
  const f = plan('LED-Controller mit ESP32 für WS2812B, 5 V Netzteil', undefined, [{ kind: 'led_strip', name: 'Streifen 1', count: 100 }, { kind: 'led_strip', name: 'Streifen 2', count: 60 }]).requirements
  ok(f.counts.strip === 2 && f.counts.pixel === 160, `zwei Einträge led_strip: ${f.counts.strip} Streifen, ${f.counts.pixel} LEDs`)
  const c = plan('LED-Controller mit ESP32, 5 V Netzteil, 3 WS2812B-Streifen mit je 20 LEDs', undefined, [{ kind: 'led_strip', count: 2 }])
  ok(c.open_questions.some(q => q.field === 'counts.strip'), 'Liste und Satz nennen verschiedene Zahlen: Rückfrage')
}

console.log(fails ? `\n${fails} von ${checks} FEHLER` : `\nMengen: ${checks} Prüfungen in Ordnung (${[A, B, C, D, E, F, G, H, I, J, K].flat().length} Sätze)`)
process.exit(fails ? 1 : 0)
