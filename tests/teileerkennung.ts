// Teile, deren Name die Aufgabe nicht verrät: Akkuhalter, Messeingänge des ESP32, SPI3 am STM32G431.   npx tsx tests/teileerkennung.ts
import { gpioOfPart } from '../src/core/circuit/gpio'
import type { Board } from '../src/core/model'
import { cellText } from '../src/core/parts/battery'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { gpioOf } from '../src/core/review/esp32'
import { designReview } from '../src/core/review/review'
import { stressTest } from '../src/core/quality/stress'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric'

console.log('Akkuhalter ohne sprechenden Namen')
{
  const b = (ref: string, value: string, lib: string, plus = 'VBAT', minus = 'GND', props = {}) => { const x = schaltung([[ref, value, lib, `1:${plus} 2:${minus}`], ['U1', 'AMS1117-3.3', 'SOT-223', `1/GND:GND 2/VO:+3V3 3/VI:${plus}`], ['R1', '1k', R, `1:${plus} 2:GND`]]); x.footprints[0].props = { ...x.footprints[0].props, ...props }; return x }
  const cell = (x: Board) => cellText(x, x.footprints[0]) !== undefined, poled = (x: Board) => stressTest(x).probes.some(c => /vertauscht|Verpol/.test(JSON.stringify(c)) && JSON.stringify(c).includes(x.footprints[0].ref))
  ok(cell(b('BT1', '1043', 'X')) && cell(b('B1', '1043', 'HALTER', 'CELL_P', 'CELL_N')) && cell(b('J1', 'Halter', 'BATTERY-TH_X')), 'am Bezeichner, an Nummer und Netzen, am Gehäuse')
  ok(cell(b('J1', 'XB2', 'CONN-TH_2P', 'BAT+', 'BAT-')) && !cell(b('J1', 'XB2', 'CONN-TH_2P', '+12V', 'GND')) && !cell(b('J1', '1043', 'CONN-TH_2P', '+12V', 'GND')), 'zwei Pole mit Akkunamen zählen, eine Zahl allein nicht')
  ok(!cell(b('R9', '1043', R, 'CELL_P', 'CELL_N')) && !cell(b('U9', 'BQ24074 battery charger', 'QFN', 'BAT+', 'BAT-')), 'Widerstand und Ladebaustein sind kein Akku')
  learnCatalog([{ code: 'C900001', mpn: 'ZZ-1', descr: 'Battery holder 18650', category: 'Battery Connectors' }]); ok(cell(b('J1', 'ZZ-1', 'CONN-TH_2P', 'VIN', 'GND', { LCSC: 'C900001' })), 'Katalogtext nennt den Halter'); forgetCatalog()
  ok(poled(b('B1', '1043', 'HALTER', 'BAT+', 'BAT-')), 'Belastungsprobe prüft die Verpolung auch bei B1 mit Wert 1043')
}
console.log('GPIO36 und GPIO39 am ESP32')
{
  ok(['SENSOR_VP', 'VP', 'SVP', 'S_VP'].every(n => gpioOf(n, 'esp32') === 36) && ['SENSOR_VN', 'VN', 'SVN'].every(n => gpioOf(n, 'esp32') === 39), 'alle üblichen Schreibweisen'); ok(gpioOf('SENSOR_VP(IO36)', 'esp32') === 36 && gpioOf('VP', 'esp32s3') === undefined, 'Nummer in Klammern; am S3 gibt es den Namen nicht')
  const x = schaltung([['U1', 'ESP32-WROOM-32E', 'ESP32-WROOM', '1/GND:GND 2/3V3:+3V3 4/SENSOR_VP:A 5/SENSOR_VN:B 6/IO34:C']]), g = gpioOfPart(x, x.footprints[0]); ok(g.get('4') === 36 && g.get('5') === 39 && g.get('6') === 34, 'auch in Simulation und Firmware-Prüfung')
}
console.log('SPI am STM32G431')
{
  const is = (sck: string, miso: string, mosi: string, want: boolean, m: string) => { const b = schaltung([['U1', 'STM32G431CBU6', 'UFQFPN-48', `1/VDD:+3V3 2/VSS:GND 3/${sck}:SCK 4/${miso}:MISO 5/${mosi}:MOSI`], ['U2', 'MCP2515', 'SOIC-18', '1/SCK:SCK 2/SO:MISO 3/SI:MOSI 4/VSS:GND 5/VDD:+3V3']] as P[]); ok(designReview(b).some(f => f.rule === 'pin-function' && /SPI/.test(f.detail)) === want, m) }
  is('PC10', 'PC11', 'PB5', false, 'SPI3 an PC10, PC11, PB5'); is('PB3', 'PB4', 'PB5', false, 'SPI1 oder SPI3 an PB3 bis PB5'); is('PA5', 'PC11', 'PB5', true, 'SCK von SPI1, MISO von SPI3: gemeldet'); is('PC10', 'PC11', 'PC6', true, 'PC6 kann kein MOSI')
}
console.log(failed ? `\n${failed} FEHLER` : '\nTeileerkennung: alles in Ordnung'); process.exit(failed ? 1 : 0)
