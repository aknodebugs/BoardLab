// Prüfstand, Teile ohne Oberfläche: Zahleneingabe, GPIO-Zuordnung aus Pinnamen, Beispiel-Sketch. Getestet in tests/findings.ts.
import { gpioOfPin } from '@core/circuit/gpio'
import type { Board } from '@core/model'
import type { BuiltCircuit } from '@core/circuit/build'
import { gpioLabel, gpioName, pinDa, targetOf, type Target } from '@core/firmware/target'
import { padRoles } from '@core/review/voltages'

const PRE: Record<string, number> = { n: 1e-9, µ: 1e-6, u: 1e-6, m: 1e-3, '': 1, k: 1e3, M: 1e6 }
/** „0,25“, „250 mA“, „4,7k“ → Zahl in der Grundeinheit; scale: Einheit des Feldes (0.001 = mA), wenn keine dabeisteht */
export function parseNum(text: string, unit: string, scale = 1): number | undefined {
  const m = /^\s*([-+]?\d+(?:[.,]\d+)?)\s*([nµumkM]?)\s*([A-Za-zΩ°]*)\s*$/.exec(text)
  if (!m) return undefined
  const u = unit.replace('°', ''), given = m[3].replace('°', '')
  if (given && given.toLowerCase() !== u.toLowerCase()) return undefined
  return parseFloat(m[1].replace(',', '.')) * (m[2] || given ? PRE[m[2]] : scale)
}

export { gpioOfPin }
/** Zuordnung aus den Pinnamen der Platine; bare = Controller-Chip, bei dem die Pad-Nummer nur die Gehäusenummer ist */
export function gpioFromBoard(board: Board, built: BuiltCircuit): { map: Record<string, number>; bare: Set<string> } {
  const map: Record<string, number> = {}, bare = new Set<string>()
  for (const p of built.pins) {
    const f = board.footprints.find(x => x.ref === p.ref), names = [f?.pads.find(q => q.num === p.pad)?.pin, f && padRoles(board, f).get(p.pad)].filter((x): x is string => !!x)
    const t = targetOf(f?.value ?? ''), g = names.map(n => gpioOfPin(n, t)).find(x => x !== undefined)
    if (g !== undefined) map[p.key] = g
    // Chip im IC-Gehäuse statt Modul: „24“ ist dort der 24. Anschluss, nicht GPIO24
    if (/^\d+$/.test(p.pad) && !/MODUL|DEVKIT|WROOM|WROVER|MINI|XIAO|NANO|PICO|D1|ESP-?\d\d/i.test(`${f?.value} ${f?.lib}`)) bare.add(p.key)
  }
  return { map, bare }
}

const PINNAME = /^(?:(?:GPIO|IO|GP)[ _]?\d{1,2}|P[A-Z]\d{1,2}|P\d[._]\d{1,2}|(?:U0?)?[TR]XD?0?|S(?:ENSOR)?_?V[PN]|V[PN]|TOUT|(?:A|ADC)\d{0,2})$/i
/** Eingabe in der GPIO-Tabelle: „12", „IO12" beim STM32 und SAMD „PB14", beim nRF52 „P0.13"; null = leer, undefined = nicht zu verstehen */
export function parseGpio(text: string, target: Target): number | null | undefined {
  const t = text.trim(); if (!t) return null
  if (/^\d{1,2}$/.test(t)) return pinDa(target, +t) ? +t : undefined
  // Nur ein ganzer Pinname. Auf der Platine darf er Zusätze tragen („IO7/ADC1_6"), hier wäre „IO7 oder 8" ein Versehen
  return PINNAME.test(t) ? gpioOfPin(t.replace(/ /g, ''), target) : undefined
}

/** Netze, die kein Beispiel treiben oder als Taster lesen darf: Programmieren, Quarz, Reset und Startart, Flash, USB */
const RESERVED = /SW_?(DIO|CLK|D|O)$|JT(AG|MS|CK|DI|DO)|OSC|XTAL|(^|_)X(IN|OUT|[NP])$|RESET|(^|_)N?RST|(^|_)(EN|CHIP_PU)$|BOOT|STRAP|QSPI|FLASH|USB|(^|_)D(\+|-|[PMN])$|^(ESP|RP|STM)_/i
/** Leitungen, an denen ein anderer Baustein treibt oder ein Protokoll läuft: nie als Ausgang wackeln */
const BUS = /(^|_)(TXD?|RXD?|SDA|SCL|SCK|CLK|MISO|MOSI|CS|NSS|SS|INT|IRQ|DE|RE|SDI|SDO|DIN|DOUT)\d*$|CAN|RS485|UART|I2C|SPI/i
/** Programmieranschluss, auch wenn sein Netz neutral heißt (STM32: PA13 und PA14) */
const held = (target: Target, gpio: number) => !!target.swd?.includes(gpioName(gpio, target))

/**
 * Beispiel-Sketch passend zu den Pins der Platine: PWM-Ausgänge dimmen, Taster schaltet um. Programmier-, Quarz- und Busleitungen fasst er
 * nicht an; bleibt kein Ausgang übrig, dimmt er die Status-LED. board: findet Quarze und Taster auch hinter neutralen Netznamen.
 */
export function exampleSketch(built: BuiltCircuit, target: Target, board?: Board): string {
  const esp = target.id === 'esp32'
  const at = (net: string, re: RegExp) => { const n = board?.nets.indexOf(net) ?? -1; return n > 0 && !!board!.footprints.some(f => re.test(f.ref) && f.pads.some(q => q.net === n)) }
  const withGpio = built.pins.filter(p => p.gpio !== undefined && !RESERVED.test(p.net) && !held(target, p.gpio) && !at(p.net, /^(Y|X|XTAL)\d/i))
  const btn = withGpio.find(p => /BTN|BUTTON|TAST|KEY|SWITCH|SCHALT|(^|_)SW\d*$/i.test(p.net))
  let led = withGpio.find(p => /^(LED|STATUS)/i.test(p.net) && !BUS.test(p.net) && p !== btn)
  let outs = withGpio.filter(p => /PWM|DIM|OUT|CH\d|LED\d|GATE/i.test(p.net) && !BUS.test(p.net) && p !== led && p !== btn)
  if (!outs.length && led) { outs = [led]; led = undefined }
  if (!outs.length) outs = withGpio.filter(p => !BUS.test(p.net) && p !== btn && !at(p.net, /^(SW|S|BTN|KEY)\d/i)).slice(0, 2)
  const n = Math.max(1, outs.length), pn = (g: number) => gpioName(g, target), pl = (g: number) => gpioLabel(g, target)
  return `// Beispiel für diese Platine (${target.name}): ${outs.map(p => `${pl(p.gpio!)} = ${p.net}`).join(', ') || 'kein freier Ausgang erkannt, die Pin-Nummer unten selbst eintragen'}${btn ? `, Taster an ${pl(btn.gpio!)}` : ''}
const int outPins[] = {${outs.map(p => pn(p.gpio!)).join(', ') || (target.ports?.A ? 'PA1' : '2')}};
const int NUM = ${n};
${btn ? `const int BTN_PIN = ${pn(btn.gpio!)};\n` : ''}${led ? `const int LED_PIN = ${pn(led.gpio!)};\n` : ''}int mode = 1;            // 0 = aus, 1 = dimmen, 2 = voll an
bool lastBtn = HIGH;
int phase = 0;

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < NUM; i++) ${esp ? 'ledcAttach(outPins[i], 1000, 8);   // 1 kHz, 8 Bit' : 'pinMode(outPins[i], OUTPUT);'}
${btn ? '  pinMode(BTN_PIN, INPUT_PULLUP);\n' : ''}${led ? '  pinMode(LED_PIN, OUTPUT);\n' : ''}  Serial.println("bereit");
}

void loop() {
${btn ? `  bool btn = digitalRead(BTN_PIN);
  if (btn == LOW && lastBtn == HIGH) {
    mode = (mode + 1) % 3;
    ${target.id === 'avr' ? 'Serial.print("Modus "); Serial.println(mode);' : 'Serial.printf("Modus %d\\n", mode);'}
  }
  lastBtn = btn;
` : ''}  phase = (phase + 2) % 512;
  for (int i = 0; i < NUM; i++) {
    int p = (phase + i * 512 / NUM) % 512;
    int ramp = p < 256 ? p : 511 - p;        // Dreieck 0..255
    int duty = mode == 0 ? 0 : mode == 2 ? 255 : ramp;
    ${esp ? 'ledcWrite' : 'analogWrite'}(outPins[i], duty);
  }
${led ? '  digitalWrite(LED_PIN, mode > 0);\n' : ''}  delay(2);
}
`
}
