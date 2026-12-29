// Prüfstand, Teile ohne Oberfläche: Zahleneingabe, GPIO-Zuordnung aus Pinnamen, Beispiel-Sketch. Getestet in tests/findings.ts.
import { gpioOfPin } from '@core/circuit/gpio'
import { gpioLabel, gpioName } from '@core/firmware/target'
import type { Board } from '@core/model'
import type { BuiltCircuit } from '@core/circuit/build'
import { targetOf, type Target } from '@core/firmware/target'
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

/** Beispiel-Sketch passend zu den Pins der Platine: PWM-Ausgänge dimmen, Taster schaltet um. */
export function exampleSketch(built: BuiltCircuit, target: Target): string {
  const esp = target.id === 'esp32'
  const withGpio = built.pins.filter(p => p.gpio !== undefined)
  const btn = withGpio.find(p => /BTN|BUTTON|TAST|SW|KEY/i.test(p.net))
  const led = withGpio.find(p => /^(LED|STATUS)/i.test(p.net))
  let outs = withGpio.filter(p => /PWM|DIM|OUT|CH\d|LED\d|GATE/i.test(p.net) && p !== led && p !== btn)
  if (!outs.length) outs = withGpio.filter(p => p !== led && p !== btn).slice(0, 2)
  const n = Math.max(1, outs.length)
  return `// Beispiel für diese Platine (${target.name}): ${outs.map(p => `${gpioLabel(p.gpio!)} = ${p.net}`).join(', ')}${btn ? `, Taster an ${gpioLabel(btn.gpio!)}` : ''}
const int outPins[] = {${outs.map(p => gpioName(p.gpio!)).join(', ') || '2'}};
const int NUM = ${n};
${btn ? `const int BTN_PIN = ${gpioName(btn.gpio!)};\n` : ''}${led ? `const int LED_PIN = ${gpioName(led.gpio!)};\n` : ''}int mode = 1;            // 0 = aus, 1 = dimmen, 2 = voll an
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
