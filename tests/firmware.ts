// Firmware-Simulation prüfen:  npx tsx tests/firmware.ts [datei.PcbDoc]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { transpile } from '../src/core/firmware/transpile'
import { Firmware } from '../src/core/firmware/runtime'
import { TARGETS, type Target } from '../src/core/firmware/target'
import { CoSim, runBoard, stepLimit } from '../src/core/firmware/cosim'
import { buildCircuit, emptyConfig } from '../src/core/circuit/build'
import { importBoard } from '../src/core/importBoard'
import { classify } from '../src/core/packages'
import { nextEdge, type Wave } from '../src/core/circuit/sim'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }

/** Sketch ohne Schaltung laufen lassen und Pin-Zustände mitschreiben. */
function runBare(src: string, seconds: number, inputs: Record<number, number> = {}, target?: Target) {
  const tr = transpile(src, target)
  const log: string[] = [], pins = new Map<number, Wave | null>(), events: { t: number; pin: number; v: number }[] = []
  if (tr.errors.length) return { tr, log, pins, events, fw: undefined }
  let fw: Firmware
  fw = new Firmware(tr.js, { vio: 3.3, target, drive: (g, w) => { pins.set(g, w); events.push({ t: fw ? fw.time : 0, pin: g, v: w ? (w.kind === 'pwm' ? w.duty : w.v1 / 3.3) : -1 }) }, read: g => inputs[g] ?? 0, log: s => log.push(s) })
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
  // Tastgrad der LEDC-Einheit = Wert / 2^Auflösung (ESP-IDF, LEDC „Change PWM Signal“): 512 / 1024 = 50 %
  console.log('   ', r.tr.warnings.join(' | '))
  const w = r.pins.get(5)
  ok(r.tr.errors.length === 0 && r.log.includes('42') && !!w && w.kind === 'pwm' && w.f === 5000 && Math.abs(w.duty - 0.5) < 1e-6, 'WLAN/Webserver/Preferences laufen ins Leere, PWM 5 kHz mit 10 Bit kommt an')
}
{
  const r = runBare('union Kanal { int pin; };\nvoid setup() {}\nvoid loop() {}', 0.1)
  ok(r.tr.errors.some(e => /Zeile 1.*union/.test(e)), 'nicht unterstützte Sprachmittel werden mit Zeile gemeldet: ' + r.tr.errors[0])
  const e = runBare('void setup() { if (digitalRead(2) { } }\nvoid loop() {}', 0.1)
  ok(e.tr.errors.length === 1, 'Syntaxfehler wird gemeldet statt abzustürzen')
  const rt = runBare('int a[2]; int k = 5;\nvoid setup() { a[k] = 1; }\nvoid loop() { delay(10); }', 0.1)
  ok(!!rt.fw && rt.fw.dead && /Laufzeitfehler im Sketch, Zeile 2: .*Platz 5/.test(rt.fw.error), 'Laufzeitfehler im Sketch wird abgefangen: ' + rt.fw?.error)
}
{
  const w: Wave = { kind: 'pwm', v0: 0, v1: 3.3, f: 1000, duty: 0.3, tr: 1e-6 }
  ok(Math.abs(nextEdge(w, 0) - 1e-6) < 1e-12 && Math.abs(nextEdge(w, 2e-6) - 0.3e-3) < 1e-9 && Math.abs(nextEdge(w, 0.5e-3) - 1e-3) < 1e-9, 'PWM-Flanken werden exakt angesteuert')
}

// ---------- Sprachumfang: gleicher Quelltext, einmal hier und einmal mit einem C++-Übersetzer ----------
// Sollwerte: Ausgabe desselben Programms, mit MSVC 19 übersetzt (int und long 32 Bit, char ohne Vorzeichen wie beim ESP32) und
// einer Nachbildung von Print::print nach den Regeln der Arduino-Kerne. Die Werte stammen nicht aus dieser Simulation.
const SPRACHE = String.raw`#define ZEILE(name, fmt, ...) Serial.printf(name ": " fmt "\n", ##__VA_ARGS__)
#define QUAD(x) ((x) * (x))
#define MITTE(a, b) \
  (((a) + \
    (b)) / 2)
typedef uint8_t Pegel;
enum class Modus : uint8_t { AUS, AN = 4, BLINK };
enum { ROT = 1, GRUEN, BLAU = 10, WEISS };
struct Kanal { int pin; Pegel wert; float faktor; char name[8]; };
struct Punkt { int x = 3, y = 4; int summe() const { return x + y; } void schiebe(int dx, int dy = 1) { x += dx; this->y += dy; } };
class Entprellt {
  int _pin; unsigned long _t; int zaehler;
public:
  Entprellt(int pin, unsigned long t = 50) : _pin(pin), _t(t), zaehler(0) {}
  bool stufe(bool roh) { if (roh) zaehler++; else zaehler = 0; return zaehler >= 3; }
  int pin() { return _pin; }
  unsigned long zeit();
};
unsigned long Entprellt::zeit() { return _t * 2; }
Kanal kanaele[] = { {5, 200, 0.5f, "rot"}, {6, 100, 1.25f, "gruen"} };
const int ANZAHL = sizeof(kanaele) / sizeof(kanaele[0]);
int matrix[2][3] = { {1, 2, 3}, {4, 5, 6} };
Entprellt taster(7), schalter(8, 20);
void tausche(int &a, int &b) { int t = a; a = b; b = t; }
int fak(int n) { return n <= 1 ? 1 : n * fak(n - 1); }
int fib(int n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }
void fuelle(int *p, int n) { for (int i = 0; i < n; i++) *p++ = i * i; }
int art(int) { return 1; }
int art(float) { return 2; }
int art(const char *) { return 3; }
int plus1(int x) { return x + 1; }
int mal2(int x) { return x * 2; }
int zweimal(int (*f)(int), int x) { return f(f(x)); }
int zaehl() { static int n = 10; return ++n; }
int spur = 0;
bool ja(int v) { spur = spur * 10 + v; return true; }
bool nein(int v) { spur = spur * 10 + v; return false; }
Kanal neu(int pin) { Kanal k = kanaele[1]; k.pin = pin; return k; }
void setup() {
  int a = 7, b = 9; tausche(a, b);
  ZEILE("tausch", "%d %d", a, b);
  ZEILE("makro", "%d %d", QUAD(a + 1), MITTE(3, 8));
  ZEILE("rekursion", "%d %d", fak(10), fib(15));
  int feld[6]; fuelle(feld, 6); int s = 0; for (int x : feld) s += x;
  ZEILE("zeiger", "%d %d %d", s, *(feld + 3), (int)(&feld[5] - feld));
  ZEILE("groesse", "%d %d %d", (int)sizeof(Kanal), ANZAHL, (int)sizeof(matrix));
  Kanal k = kanaele[0]; k.wert += 100; k.faktor *= 3; kanaele[1].name[0] = 'G';
  ZEILE("struct", "%d %d %.2f %s %s %d", k.wert, kanaele[0].wert, k.faktor, kanaele[1].name, neu(9).name, neu(9).pin);
  Punkt p; Punkt *q = &p; q->schiebe(2); p.schiebe(1, 5);
  ZEILE("klasse", "%d %d %d", p.x, p.y, q->summe());
  bool r1 = taster.stufe(true), r2 = taster.stufe(true), r3 = taster.stufe(true);
  ZEILE("konstruktor", "%d %d%d%d %lu %lu", taster.pin(), r1, r2, r3, taster.zeit(), schalter.zeit());
  int w = 0;
  for (int i = 0; i < 8; i++) { switch (i) { case 0: w += 1; case 1: w += 10; break; case 3: case 4: continue; case 5: { int z = 1000; w += z; break; } default: w += 100; } w++; }
  ZEILE("switch", "%d", w);
  int d = 0; do { d += 3; if (d == 9) continue; if (d > 14) break; } while (d < 100);
  ZEILE("do", "%d", d);
  bool l1 = ja(1) && nein(2) && ja(3), l2 = nein(4) || ja(5) || ja(6); int l3 = ja(7) ? plus1(1) : mal2(50);
  ZEILE("kurzschluss", "%d %d %d %d", l1, l2, l3, spur);
  ZEILE("ueberladen", "%d%d%d", art(5), art(5.0f), art("x"));
  int (*tab[])(int) = { plus1, mal2 }; ZEILE("funktionszeiger", "%d %d %d", zweimal(plus1, 5), zweimal(tab[1], 5), tab[0](1));
  zaehl(); zaehl(); ZEILE("static", "%d", zaehl());
  ZEILE("enum", "%d %d %d %d", (int)Modus::BLINK, GRUEN, WEISS, (int)Modus::AN);
  uint8_t u8 = 250; u8 += 10; int8_t i8 = 127; i8++; uint16_t u16 = 0; u16--; uint32_t u32 = 5; u32 -= 6; int i32 = -7;
  ZEILE("ueberlauf", "%u %d %u %u %d %d %d %d", u8, i8, u16, u32, i32 / 2, i32 % 3, i32 >> 1, -i32 / 2);
  ZEILE("gemischt", "%d %d %u", -1 < 1u, u8 - 10 < 0, (unsigned)-1 / 2);
  int64_t gr = 4000000000LL * 3; uint64_t h = 1469598103934665603ULL; for (const char *c = "BoardLab"; *c; c++) { h ^= (uint8_t)*c; h *= 1099511628211ULL; }
  ZEILE("64bit", "%lld %llu %d", gr, h, (int)(h >> 60));
  char t[24]; strcpy(t, "Wert"); strcat(t, "="); snprintf(t + strlen(t), sizeof(t) - strlen(t), "%05.1f|", 3.14159); t[0] ^= 0x20;
  ZEILE("text", "%s %d %d %c %d", t, (int)strlen(t), strcmp("abc", "abd") < 0, t[1] + 1, 'a' + 1);
  ZEILE("printf", "[%5d][%-5d][%05d][%+d][%x][%X][%#x][%o][%c][%%][%8.3f][%-8.1f|][%.0f][%e][%g][%g][%5s][%-5s][%.2s][%*d]", 42, 42, -42, 42, 48879, 48879, 255, 8, 65, 3.14159, 2.55, 2.5, 12345.678, 0.0001, 1e10, "ab", "ab", "abcdef", 6, 7);
  ZEILE("float", "%.4f %.6f %d %d", 0.1f + 0.2f, 1.0f / 3, 0.1f + 0.2f == 0.3f, (int)(2.9f * 100));
  Serial.println(3.14159, 4); Serial.println(1.005); Serial.println(-0.5, 0); Serial.println(2.0f / 3, 8); Serial.println(1e10); Serial.println(123456.789); Serial.println(-1.999, 2);
  Serial.println(255, HEX); Serial.println(-1, HEX); Serial.println(10, BIN); Serial.println(64, OCT); Serial.println('A'); Serial.println((int)'A'); Serial.println(u8); Serial.println(true); Serial.println(4000000000UL);
  for (int i = 3, j = 0; i > 0; i--, j += 2) { Serial.print(i * j); Serial.print(i > 1 ? "," : "\n"); }
  kanaele[0] = kanaele[1]; kanaele[1].pin = 77; memset(matrix, 0, sizeof(matrix)); memcpy(feld + 1, feld + 3, 2 * sizeof(int));
  ZEILE("kopie", "%d %s %d %d %d %d", kanaele[0].pin, kanaele[0].name, matrix[1][2], feld[1], feld[2], feld[3]);
  int neg = -5; unsigned sh = 1u << 31; ZEILE("bits", "%d %u %d %d %d", neg & 0xFF, sh, ~5, (0xF0 | 0x0C) ^ 0x3C, !neg);
}
void loop() { delay(1000); }`
const SPRACHE_SOLL = String.raw`tausch: 9 7
makro: 100 5
rekursion: 3628800 610
zeiger: 55 9 5
groesse: 20 2 24
struct: 44 200 1.50 Gruen Gruen 9
klasse: 6 10 16
konstruktor: 7 001 100 40
switch: 1327
do: 15
kurzschluss: 0 1 2 12457
ueberladen: 123
funktionszeiger: 7 20 2
static: 13
enum: 5 2 11 4
ueberlauf: 4 -128 65535 4294967295 -3 -1 -4 3
gemischt: 0 1 2147483647
64bit: 12000000000 11327152180712397368 9
text: wert=003.1| 11 1 f 98
printf: [   42][42   ][-0042][+42][beef][BEEF][0xff][10][A][%][   3.142][2.5     |][2][1.234568e+04][0.0001][1e+10][   ab][ab   ][ab][     7]
float: 0.3000 0.333333 1 290
3.1416
1.00
-1
0.66666669
ovf
123456.79
-2.00
FF
FFFFFFFF
1010
100
A
65
4
1
4000000000
0,4,4
kopie: 6 Gruen 0 9 16 9
bits: 251 2147483648 -6 192 0`.split('\n')
{
  const r = runBare(SPRACHE, 0.5)
  const bad = SPRACHE_SOLL.map((s, i) => [s, r.log[i]]).filter(([a, b]) => a !== b)
  for (const [a, b] of bad.slice(0, 5)) console.log(`    soll ${a}\n    ist  ${b}`)
  ok(!r.tr.errors.length && !bad.length && r.log.length === SPRACHE_SOLL.length, `Sprachumfang: ${SPRACHE_SOLL.length} Zeilen wie der C++-Übersetzer (struct, Klassen, Verweise, Zeiger, 64 Bit, printf …)${r.tr.errors.length ? ': ' + r.tr.errors[0] : ''}`)
}
const out = (body: string, top = '', target?: Target, sec = 0.2) => { const r = runBare(`${top}\nvoid setup() {\n${body}\n}\nvoid loop() { delay(1000); }`, sec, {}, target); return r.tr.errors.length ? r.tr.errors : r.fw?.error ? [...r.log, r.fw.error] : r.log }
const eq = (got: string[], want: string[], m: string) => ok(got.join('|') === want.join('|'), m + (got.join('|') === want.join('|') ? '' : `: ${got.join('|')} statt ${want.join('|')}`))
{
  // Präprozessor
  eq(out('#if FOO == 1\nSerial.println("ja");\n#else\nSerial.println("nein");\n#endif', '#define FOO 0'), ['nein'], '#if rechnet mit dem Wert des Makros')
  eq(out('#if 0\nSerial.println("a");\n#elif FOO > 2 && defined(FOO)\nSerial.println("b");\n#elif 1\nSerial.println("c");\n#else\nSerial.println("d");\n#endif', '#define FOO 3'), ['b'], '#elif: genau der erste passende Zweig')
  eq(out('Serial.println(f()); Serial.println(g()); Serial.println(f());', 'int f() { static int c = 0; return ++c; }\nint g() { static int c = 10; return ++c; }'), ['1', '11', '2'], 'gleichnamige static-Variablen in zwei Funktionen')
  eq(out('Serial.println(M(3));', '#define M(a) (((a) + \\\n  1) * \\\n  2)'), ['8'], 'Makro über drei Zeilen')
  eq(out('int n = 0; for (uint8_t i = 0; i < 300; i++) { if (++n > 700) break; } Serial.println(n);'), ['701'], 'uint8_t als Schleifenzähler läuft über und erreicht 300 nie')
  eq(out('Serial.println(VERBINDE(wert, 1)); Serial.println(TEXT(a + b));', '#define VERBINDE(a, b) a##b\n#define TEXT(x) #x\nint wert1 = 42;'), ['42', 'a + b'], '## und # in Makros')
}
{
  // Serial und Zufall
  eq(out('Serial.println(3.14159, 4); Serial.println(2.0, 0); Serial.println(255, HEX); Serial.println(-1, BIN);'), ['3.1416', '2', 'FF', '1'.repeat(32)], 'Serial.print: zweite Angabe ist bei Kommazahlen die Stellenzahl, sonst die Basis')
  eq(out('Serial.printf("%X %c %04d %s|%5s|%-5s|%05.1f\\n", 255, 65, -5, "ab", "ab", "ab", 2.25);'), ['FF A -005 ab|   ab|ab   |002.2'], 'printf: %X groß, %c als Zeichen, %04d mit Vorzeichen')
  const r = out('int g = 0, n[10] = {0}; for (int i = 0; i < 10000; i++) { long v = random(10); n[v]++; g += random(2); } int lo = n[0], hi = n[0]; for (int x : n) { lo = min(lo, x); hi = max(hi, x); } Serial.println(lo); Serial.println(hi); Serial.println(g); Serial.println(random(5, 5)); long a = random(-5, 6); Serial.println(a >= -5 && a <= 5);').map(Number)
  // 10000 Züge aus 10 Werten: Erwartung 1000, Streuung √(10000·0,1·0,9) = 30; ± 5 Streuungen
  ok(r[0] > 850 && r[1] < 1150 && Math.abs(r[2] - 5000) < 250 && r[3] === 5 && r[4] === 1, `random(): gleich verteilt (${r[0]} bis ${r[1]} statt 1000 je Wert), auch das unterste Bit (${r[2]} von 10000)`)
  ok(out('Serial.printf("%d %s\\n", 1.5, 7);').some(s => s === '? ?') && out('Serial.printf("%d\\n", 1.5);').some(s => /Kommazahl/.test(s)), 'printf mit falscher Angabe zeigt „?“ und sagt, warum')
}
{
  // 16-Bit-Controller: Werte aus den C-Regeln für 16-Bit-int (1000·60 = 60000 − 65536)
  eq(out('int a = 1000, b = 60; long s = a * b; long t = 1000L * 60; Serial.println(s); Serial.println(t); Serial.println(sizeof(int)); Serial.println(1 << 15); char c = -1; Serial.println(c < 0); unsigned int u = 0; u--; Serial.println(u); Serial.println(40000 + 1); Serial.println(round(2.5));', '', TARGETS.avr), ['-5536', '60000', '2', '-32768', '1', '65535', '40001', '3'], 'ATmega: int ist 16 Bit breit und läuft über, char hat ein Vorzeichen')
  eq(out('int a = 1000, b = 60; Serial.println(a * b); char c = -1; Serial.println(c < 0); Serial.println(sizeof(int));'), ['60000', '0', '4'], 'ESP32: int 32 Bit, char ohne Vorzeichen')
}
{
  // String
  eq(out('String s = " Hallo Welt "; s.trim(); Serial.println(s); s.replace("Welt", "Platine"); Serial.println(s + "!" + 5 + String(1.5, 1)); Serial.println(s.indexOf("lo")); Serial.println(s.substring(6)); Serial.println(s.length()); s[0] = \'h\'; s += \'x\'; Serial.println(s); Serial.println(s == "hallo Platinex"); Serial.println(String("42abc").toInt() + 1); String t = s; t.toUpperCase(); Serial.println(t); Serial.println(s.startsWith("hal")); Serial.println("ä".length());'.replace(' Serial.println("ä".length());', ' Serial.println(String("ä").length()); Serial.println("ä");')),
    ['Hallo Welt', 'Hallo Platine!51.5', '3', 'Platine', '13', 'hallo Platinex', '1', '43', 'HALLO PLATINEX', '1', '2', 'ä'], 'String: übliche Funktionen, Umlaute zählen zwei Byte')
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
