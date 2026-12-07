// Firmware-Simulation prüfen:  npx tsx tests/firmware.ts [datei.PcbDoc]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { transpile } from '../src/core/firmware/transpile'
import { Firmware } from '../src/core/firmware/runtime'
import { CoSim, runBoard, stepLimit } from '../src/core/firmware/cosim'
import { buildCircuit, emptyConfig } from '../src/core/circuit/build'
import { importBoard } from '../src/core/importBoard'
import { classify } from '../src/core/packages'
import { nextEdge, type Wave } from '../src/core/circuit/sim'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }

/** Sketch ohne Schaltung laufen lassen und Pin-Zustände mitschreiben. */
function runBare(src: string, seconds: number, inputs: Record<number, number> = {}) {
  const tr = transpile(src)
  const log: string[] = [], pins = new Map<number, Wave | null>(), events: { t: number; pin: number; v: number }[] = []
  if (tr.errors.length) return { tr, log, pins, events, fw: undefined }
  let fw: Firmware
  fw = new Firmware(tr.js, { vio: 3.3, drive: (g, w) => { pins.set(g, w); events.push({ t: fw ? fw.time : 0, pin: g, v: w ? (w.kind === 'pwm' ? w.duty : w.v1 / 3.3) : -1 }) }, read: g => inputs[g] ?? 0, log: s => log.push(s) })
  let n = 0
  while (!fw.dead && fw.time < seconds && n++ < 1e6) fw.resume()
  return { tr, log, pins, events, fw }
}

// ---------- Übersetzer und Laufzeit ----------
{
  const r = runBare(`
    #define LED 2          // Kommentar
    const int ms = 100;
    void setup() { pinMode(LED, OUTPUT); Serial.begin(115200); Serial.println("start"); }
    void loop() { digitalWrite(LED, HIGH); delay(ms); digitalWrite(LED, LOW); delay(ms); }
  `, 1.0)
  const toggles = r.events.filter(e => e.pin === 2).length
  ok(r.tr.errors.length === 0 && r.log[0] === 'start', 'Blink: übersetzt, Serial-Ausgabe kommt an')
  ok(toggles >= 10 && toggles <= 12 && Math.abs(r.events[3].t - r.events[1].t - 0.2) < 0.002, `Blink: ${toggles} Pinwechsel in 1 s, Periode ${(r.events[3].t - r.events[1].t).toFixed(3)} s`)
}
{
  const r = runBare(`
    int a = 7 / 2;                 // Ganzzahl-Division
    uint8_t b = 250;
    float f = 7 / 2.0;
    int arr[] = {3, 1, 4};
    int grid[2][3];
    enum Mode { OFF, ON = 5, AUTO };
    int sum(int x, int y = 10) { return x + y; }
    long counter() { static int n = 0; n++; return n; }
    void setup() {
      b += 10;                     // 8-Bit-Überlauf → 4
      int s = 0;
      for (int i = 0; i < 3; i++) s += arr[i];
      grid[1][2] = 9;
      counter(); counter();
      unsigned long t0 = millis();
      while (millis() - t0 < 5) { }  // Warteschleife ohne delay
      Serial.printf("a=%d b=%d f=%.1f s=%d sum=%d auto=%d cnt=%d g=%d hex=%x\\n", a, b, f, s, sum(1), AUTO, counter(), grid[1][2], 255);
      Serial.print("x="); Serial.println(map(512, 0, 1023, 0, 255));
    }
    void loop() { delay(1000); }
  `, 0.5)
  console.log('   ', r.tr.errors.join(' | ') || r.log.join(' / '))
  ok(r.log[0] === 'a=3 b=4 f=3.5 s=8 sum=11 auto=6 cnt=3 g=9 hex=ff', 'C-Semantik: Ganzzahl-Division, 8-Bit-Überlauf, Arrays, enum, Standardparameter, static')
  ok(r.log[1] === 'x=127', 'map() und Serial.print/println')
}
{
  const r = runBare(`
    #include <WiFi.h>
    #include <WebServer.h>
    #include <Preferences.h>
    WebServer server(80);
    Preferences prefs;
    const char* ssid = "netz";
    void handleRoot() { server.send(200, "text/plain", "ok"); }
    void setup() {
      Serial.begin(115200);
      prefs.begin("cfg", false);
      int saved = prefs.getInt("level", 42);
      WiFi.mode(WIFI_STA); WiFi.begin(ssid, "geheim");
      while (WiFi.status() != WL_CONNECTED) { delay(250); Serial.print("."); }
      server.on("/", handleRoot); server.begin();
      Serial.println(saved);
      ledcAttach(5, 5000, 10); ledcWrite(5, 512);
    }
    void loop() { server.handleClient(); delay(10); }
  `, 0.2)
  console.log('   ', r.tr.warnings.join(' | '))
  const w = r.pins.get(5)
  ok(r.tr.errors.length === 0 && r.log.includes('42') && !!w && w.kind === 'pwm' && w.f === 5000 && Math.abs(w.duty - 512 / 1023) < 1e-6, 'WLAN/Webserver/Preferences laufen ins Leere, PWM 5 kHz mit 10 Bit kommt an')
}
{
  const r = runBare('struct Kanal { int pin; };\nvoid setup() {}\nvoid loop() {}', 0.1)
  ok(r.tr.errors.some(e => /Zeile 1.*struct/.test(e)), 'nicht unterstützte Sprachmittel werden mit Zeile gemeldet: ' + r.tr.errors[0])
  const e = runBare('void setup() { if (digitalRead(2) { } }\nvoid loop() {}', 0.1)
  ok(e.tr.errors.length === 1, 'Syntaxfehler wird gemeldet statt abzustürzen')
  const rt = runBare('int a[2];\nvoid setup() { a[5].x = 1; }\nvoid loop() { delay(10); }', 0.1)
  ok(!!rt.fw && rt.fw.dead && /Laufzeitfehler/.test(rt.fw.error), 'Laufzeitfehler im Sketch wird abgefangen: ' + rt.fw?.error)
}
{
  const w: Wave = { kind: 'pwm', v0: 0, v1: 3.3, f: 1000, duty: 0.3, tr: 1e-6 }
  ok(Math.abs(nextEdge(w, 0) - 1e-6) < 1e-12 && Math.abs(nextEdge(w, 2e-6) - 0.3e-3) < 1e-9 && Math.abs(nextEdge(w, 0.5e-3) - 1e-3) < 1e-9, 'PWM-Flanken werden exakt angesteuert')
}

// ---------- Firmware + Schaltung am echten Board ----------
const SKETCH = `
#include <WiFi.h>
#define LED_PIN 4
#define BTN_PIN 3
const int pwmPins[] = {5, 6, 7, 10};
const int NUM = 4;
int level[4];
int mode = 0;
bool lastBtn = HIGH;

void setLevel(int ch, int value) {
  level[ch] = constrain(value, 0, 255);
  ledcWrite(pwmPins[ch], level[ch]);
}
void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  pinMode(BTN_PIN, INPUT_PULLUP);
  for (int i = 0; i < NUM; i++) { ledcAttach(pwmPins[i], 1000, 8); setLevel(i, 0); }
  WiFi.begin("ssid", "pw");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println("bereit");
}
void loop() {
  bool btn = digitalRead(BTN_PIN);
  if (btn == LOW && lastBtn == HIGH) { mode = (mode + 1) % 3; Serial.printf("Modus %d\\n", mode); }
  lastBtn = btn;
  static uint8_t phase = 0;
  phase += 4;
  for (int i = 0; i < NUM; i++) {
    int target = mode == 0 ? 0 : mode == 1 ? 255 : (phase + i * 64) % 256;
    setLevel(i, target * 3 / 4);
  }
  digitalWrite(LED_PIN, mode > 0);
  delay(10);
}`
const file = process.argv[2]
if (file) {
  const board = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)]))
  const tr = transpile(SKETCH)
  ok(tr.errors.length === 0, 'Sternenhimmel-Sketch übersetzt: ' + (tr.errors.join(' | ') || tr.warnings.join(' | ')))
  const cfg = emptyConfig(); cfg.ext['OUT1'] = { role: 'load', value: 6 }
  const built = buildCircuit(board, pkgs, {}, cfg, true)
  console.log('    GPIO-Zuordnung:', built.pins.map(p => `GPIO${p.gpio}→${p.net}`).join(' '))
  const co = new CoSim(built, tr.js)
  const out1 = built.netNode.get('OUT1')!, ledN = built.netNode.get('LED')!, btnN = built.netNode.get('BTN')!
  const sw = built.circuit.elems.find(e => e.t === 'SW') as Extract<typeof built.circuit.elems[number], { t: 'SW' }>
  const t0 = Date.now()
  const phase = (until: number) => { const s = co.advance(until, stepLimit(0.2)); return { out: s.v[out1], led: s.v[ledN], btn: s.v[btnN] } }
  const a = phase(0.2)
  sw.closed = true; phase(0.25); sw.closed = false
  const b = phase(0.45)
  console.log(`    Modus 0: OUT1 ${a.out.toFixed(2)} V, LED-Pin ${a.led.toFixed(2)} V, Taster-Pin ${a.btn.toFixed(2)} V · nach Tastendruck: OUT1 im Mittel ${b.out.toFixed(2)} V (soll 12 V × 191/255 ≈ 8,9), LED-Pin ${b.led.toFixed(2)} V · ${Date.now() - t0} ms für 0,45 s`)
  console.log('    Serial:', co.serial.join(' / '))
  ok(a.out < 0.2 && a.btn > 3.0, 'vor dem Tastendruck: Ausgang aus, Pull-up hält den Taster-Pin auf 3,3 V')
  ok(co.serial.includes('bereit') && co.serial.includes('Modus 1'), 'Tastendruck auf der Platine kommt in der Firmware an')
  ok(Math.abs(b.out - 11.76 * 191 / 255) < 0.4 && b.led > 2.5, 'nach dem Tastendruck: PWM 75 % am Ausgang, Status-LED an')
  ok(co.sim.failed === 0 && !co.fw!.error, 'keine Rechen- oder Laufzeitfehler')
  sw.closed = true; phase(0.5); sw.closed = false
  const run = runBoard(board, pkgs, {}, cfg, 0.3, tr.js)
  ok(run.result.failed === 0 && run.usedPins.length === 6, `Momentaufnahme mit Firmware: ${run.result.ms} ms, genutzte GPIOs ${run.usedPins.sort((x, y) => x - y).join(', ')}`)
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
