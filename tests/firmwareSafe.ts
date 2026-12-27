// Abschottung, Grenzen und Zeitverhalten der Firmware-Simulation:  npx tsx tests/firmwareSafe.ts
// Ein fremder Sketch darf nur rechnen und Pins schalten. Diese Prüfungen versuchen auszubrechen.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transpile } from '../src/core/firmware/transpile'
import { Firmware } from '../src/core/firmware/runtime'
import { CoSim } from '../src/core/firmware/cosim'
import { TARGETS, targetOf, type Target } from '../src/core/firmware/target'
import { format, STR_MOD, type Rt } from '../src/core/firmware/api'
import { dc, type Elem, type Wave } from '../src/core/circuit/sim'
import type { BuiltCircuit } from '../src/core/circuit/build'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
interface Ev { t: number; pin: number; w: Wave | null; pull?: string }
function run(src: string, sec = 0.05, target?: Target, read: (pin: number, t: number) => number = () => 0) {
  const tr = transpile(src, target), log: string[] = [], ev: Ev[] = []
  if (tr.errors.length) return { err: tr.errors, log, ev, fw: undefined, warn: tr.warnings }
  let fw: Firmware | undefined, n = 0, now = 0
  fw = new Firmware(tr.js, { vio: target?.id === 'avr' ? 5 : 3.3, target, drive: (pin, w, pull) => { const t = fw?.time ?? 0; ev.push({ t: t - now < 2e-4 ? Math.max(t, now) : now, pin, w, pull }) }, read: p => read(p, fw?.time ?? 0), log: s => log.push(s) })
  while (!fw.dead && fw.due < sec && n++ < 3e6) { now = fw.due; fw.resume(now) }
  return { err: [] as string[], log, ev, fw, warn: tr.warnings }
}
const S = (body: string, top = '') => `${top}\nvoid setup() { ${body} }\nvoid loop() { delay(1000); }`

// ---------- Ausbruch ----------
{
  const g = globalThis as Record<string, unknown>, calls: string[] = [], real = { fetch: g.fetch, Function: g.Function, eval: g.eval }
  g.__spur = 0
  g.fetch = () => { calls.push('fetch') }
  const names = ['globalThis', 'window', 'self', 'document', 'process', 'require', 'module', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Worker', 'postMessage', 'importScripts', 'Function', 'eval', 'constructor', '__proto__', 'prototype', 'Object', 'Reflect', 'Proxy', 'Symbol', 'setTimeout', 'localStorage', 'indexedDB', 'navigator', 'location', 'alert', 'console', 'arguments', 'hasOwnProperty', 'toString', 'valueOf', '__defineGetter__', '__api', '__i', '__stub']
  // ohne Bibliothek: unbekannter Name, mit Bibliothek: Attrappe ohne Wirkung. In keinem Fall das Objekt des Programms.
  const seen: string[] = []
  for (const n of names) {
    for (const body of [`int x = (int)${n};`, `${n}("__spur = 1");`, `${n}.constructor("__spur = 1")();`, `${n}.__spur = 1;`]) for (const inc of ['', '#include <Irgendwas.h>']) {
      const r = run(S(`${body} Serial.println("weiter");`, inc)); if (inc ? r.fw?.error && !/nullptr/.test(r.fw.error) : !r.err.length) seen.push(`${n}: ${body} ${r.fw?.error ?? ''}`)
    }
  }
  ok(g.__spur === 0 && !calls.length && !seen.length, `${names.length} Namen des Wirtsprogramms sind für den Sketch unbekannt${seen.length ? ': ' + seen.slice(0, 3).join(' · ') : ''}`)
  const tricks = ['Serial.begin.constructor("__spur = 1")();', 'Serial.println(Serial.println.constructor);', 'String s = "a"; s.constructor("x");', 'String s = "a"; s.__proto__ = "x";', 'int a[2]; a.constructor = 1;', 'int a[2]; Serial.println(a["constructor"]);', 'struct K { int a; }; K k; k.constructor = 1;', 'struct K { int a; }; K k; k.__proto__ = 1;', 'auto f = [](){}; f.constructor("x");', '"abc".constructor.constructor("__spur = 1")();', 'setup.constructor("__spur = 1")();', 'delay.constructor("__spur = 1")();']
  const open = tricks.filter(t => !run(S(t)).err.length)
  ok(!open.length && g.__spur === 0, `${tricks.length} Umwege über constructor und __proto__ werden als Fehler gemeldet${open.length ? ': ' + open[0] : ''}`)
  const own = run(S('constructor = 5; toString(2); K k; k.__proto__ = 7; Serial.println(constructor + hasOwnProperty + k.__proto__);', 'struct K { int __proto__; };\nint constructor = 1, hasOwnProperty = 2;\nvoid toString(int x) { hasOwnProperty = x * 10; }'))
  ok(own.log[0] === '32' && ({} as Record<string, unknown>).constructor === Object, 'dieselben Wörter als eigene Namen im Sketch sind harmlos: ' + (own.log[0] ?? own.err[0]))
  // Zeiger bleiben im eigenen Feld
  const p = ['int a = 1; int *p = &a; Serial.println(p[1]);', 'int f[3]; int *p = f; p += 7; *p = 1;', 'int f[3]; int *p = f; Serial.println(p[-1]);', 'int *p = nullptr; *p = 1;', 'void (*f)() = nullptr; f();', 'char s[4] = "abc"; s[3] = 1; Serial.println(s);', 'char s[4]; strcpy(s, "zu lang");']
  const bad = p.filter(b => !/Laufzeitfehler im Sketch, Zeile 2/.test(run(S(b)).fw?.error ?? ''))
  ok(!bad.length, `Zeiger neben das Feld und ins Leere halten den Sketch mit Zeilenangabe an${bad.length ? ': ' + bad[0] : ''}`)
  Object.assign(g, real); delete g.__spur
  const dir = fileURLToPath(new URL('../src/core/firmware', import.meta.url))
  const code = readdirSync(dir).filter(f => /new Function\s*\(|(?<![\w.])eval\s*\(|import\s*\(/.test(readFileSync(join(dir, f), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')))
  ok(!code.length, 'im ganzen Ordner firmware wird kein Programmtext erzeugt oder nachgeladen' + (code.length ? ': ' + code.join(', ') : ''))
}

// ---------- Grenzen ----------
{
  const timed = <T,>(g: () => T): [T, number] => { const t = performance.now(), v = g(); return [v, performance.now() - t] }
  for (const [name, src] of [['while (true) in loop()', 'void setup() {}\nvoid loop() { while (true); }'], ['for (;;) in setup()', 'void setup() { for (;;) {} }\nvoid loop() {}'], ['do … while mit Rechnung', 'long n = 0;\nvoid setup() { do { n++; } while (1); }\nvoid loop() {}']] as const) {
    const [r, ms] = timed(() => run(src, 0.05)); ok(!r.err.length && !r.fw!.error && r.fw!.time >= 0.05 && ms < 3000, `Endlosschleife „${name}" gibt die Kontrolle immer wieder ab (50 ms simuliert in ${ms.toFixed(0)} ms)`)
  }
  const [rec, ms1] = timed(() => run('int f(int n) { return f(n + 1); }\nvoid setup() { f(0); }\nvoid loop() {}'))
  ok(/Zeile 1: Zu viele Funktionsaufrufe/.test(rec.fw!.error) && ms1 < 500, 'endlose Rekursion: ' + rec.fw!.error)
  ok(/Text ist länger/.test(run(S('String s = "x"; while (true) s += s;')).fw!.error) && /Text ist länger/.test(run(S('String s = "x"; while (true) s.concat(s);')).fw!.error), 'ein endlos wachsender Text wird angehalten')
  ok(/passt in keinen Controller/.test(run('int a[1000000000];\nvoid setup() {}\nvoid loop() {}').err[0]) && /zu groß/.test(run('int a[1000][1000];\nvoid setup() {}\nvoid loop() {}').err[0]) && /Speicher/.test(run(S('int n = 2000000000; int *p = new int[n];')).fw!.error), 'riesige Felder werden abgelehnt, ohne Speicher zu belegen')
  const bomb = '#define A0_ 1+1+1+1+1+1+1+1+1+1\n' + Array.from({ length: 12 }, (_, i) => `#define A${i + 1}_ ${Array(10).fill(`A${i}_`).join('+')}`).join('\n')
  const [b, ms2] = timed(() => run(S('int x = A12_;', bomb))); ok(/entfalten sich zu stark/.test(b.err[0]) && ms2 < 5000, `Makro-Lawine (10^13 Wörter) endet nach ${ms2.toFixed(0)} ms mit einer Meldung`)
  const deep = run(S(`int x = ${'('.repeat(60000)}1${')'.repeat(60000)};`)); ok(deep.err.length === 1 && /verschachtelt/.test(deep.err[0]), 'übertriebene Verschachtelung: ' + deep.err[0])
  const many = run(S('int x = y1;') + Array.from({ length: 50 }, (_, i) => `\nvoid f${i}() { z${i}(); }`).join('')); ok(many.err.length === 8 && /Zeile 2.*„y1"/.test(many.err[0]), 'mehrere Fehler auf einmal, aber höchstens acht')
  const chat = run('void setup() {}\nvoid loop() { Serial.print("x"); }', 0.2); ok(chat.log.length > 0 && chat.log.every(l => l.length <= 1000), 'Ausgabe ohne Zeilenende wird in Stücken angezeigt')
}

// ---------- Speicher, Präprozessor, printf, const, Zeiger ----------
{
  const err = (body: string, top = '', t?: Target) => { const r = run(S(body, top), 0.05, t); return r.err[0] ?? r.fw!.error }, out = (body: string, top = '', t?: Target) => { const r = run(S(body, top), 0.05, t); return r.err[0] ?? (r.fw!.error || r.log.join('/')) }
  const timed = (g: () => void) => { const t = performance.now(); g(); return performance.now() - t }
  // const gilt auch hinter einem Zeiger: weder durch eine Kopie des Zeigers noch durch eine Funktion, die schreibt
  {
    const top = 'const int F[3] = {1, 2, 3}; const char T[8] = "abc"; const char *M = "x"; int V[3]; char B[8]; typedef const char *Text; typedef const int Fest; void put(int *p) { *p = 9; } void see(const int *p) { Serial.print(p[0]); } struct K { const char *n; char *w; }; char *arr[2]; char *open() { return (char*)M; } const char *name() { return M; }\n'
    const wrong = ['int *p = F; *p = 9;', 'int *p; p = F;', 'put(F);', 'put(&F[1]);', 'char *p = M;', 'Text t = "a"; char *p = t;', 'Fest *f = F; int *p = f;', 'K k; k.w = M;', 'memcpy(F, V, 12);', 'memset(F, 0, 12);', 'strcpy(T, "z");', 'strcat(T, "z");', 'sprintf(T, "%d", 1);', 'snprintf(T, 4, "%d", 1);', 'itoa(5, T, 10);', 'dtostrf(1.5, 4, 1, T);', 'String s = "a"; s.toCharArray(T, 4);',
      // Umwege: Feld aus Zeigern, Zeiger auf Zeiger, Funktionszeiger, Startwerte, Rückgabe, Verweis, Auswahl
      'arr[0] = M;', 'char *q; char **pp = &q; *pp = M;', 'void (*f)(int *) = put; f(F);', 'void (*f)(const int *) = put;', 'K k = {M, M};', 'char *l[2] = {B, M};', 'const char *l[1]; char **z = l;', 'char *&r = M;', 'K k; K *q = &k; q->w = M;', 'char *p = millis() > 5 ? B : M;', 'char *p = true ? B : M;', 'char *p = name();']
    const right = ['const int *p = F; Serial.print(p[1]);', 'see(F); see(V); put(V);', 'const char *p; p = M; p = T; p = B; p = "x";', 'char *p = "Text"; Serial.print(p);', 'Text t = M; t = T; Text u = t; Serial.print(u);', 'Fest *f = F; const int *g = f; Serial.print(*g);', 'K k; k.n = M; k.w = B; k.w[0] = 65;', 'char *p = (char*)M; Serial.print(p);', 'memcpy(V, F, 12); strcpy(B, T); strcat(B, M); snprintf(B, 8, "%s", M); Serial.print(strlen(T));', 'const char *q = strchr(M, 120); Serial.print(q);', 'const char *l[2] = {"a", "b"}; const char **z = l; z[1] = M; Serial.print(z[1]);', 'auto a = F; Serial.print(a[2]);', 'void (*f)(const int *) = see; f(F);',
      'arr[0] = B; arr[0][0] = 65;', 'const char *l[2] = {M, T}; l[0] = B; const char **z = l; *z = M; Serial.print(*z);', 'K k = {M, B}; k.w[0] = 65;', 'const char *p = true ? B : M; Serial.print(p);', 'char *p = open(); Serial.print(p);', 'auto p = name(); const char *q = p; Serial.print(q);']
    const pass = wrong.filter(b => !/const/.test(run(S(b, top)).err[0] ?? '')), stop = right.map(b => [b, err(b, top)]).filter(([, e]) => e)
    ok(!pass.length, `${wrong.length} Wege, durch einen Zeiger eine Konstante zu ändern, werden gemeldet${pass.length ? ' – nicht: ' + pass.join(' · ') : ''}`)
    ok(!stop.length, `${right.length} erlaubte Verwendungen bleiben erlaubt${stop.length ? ': ' + stop.map(x => x.join(' → ')).join(' · ') : ''}`)
    ok(/Rückgabewert von „bad".*const/.test(run('const char *M = "x"; char *bad() { return M; }\nvoid setup() { bad(); }\nvoid loop() {}').err[0] ?? ''), 'auch eine Funktion, die den Zeiger ohne const zurückgibt, wird gemeldet')
    const uno = run(S('int *p = V; p = (int*)F; char *q = M; Serial.print(q);', top), 0.05, TARGETS.avr); ok(!uno.err.length && uno.warn.some(w => /Zeile 3.*„q".*const/.test(w)), 'ATmega: Die Arduino-Umgebung übersetzt es, darum nur ein Hinweis')
  }
  // Texte: die Grenze gilt, bevor der lange Text entsteht
  const A = { target: TARGETS.esp32 } as unknown as Rt, throws = (g: () => unknown) => { try { g(); return '' } catch (e) { return (e as Error).message } }
  ok(/länger als 200000 Zeichen/.test(throws(() => { let s = '0123456789'; for (let i = 0; i < 16; i++) [s] = STR_MOD.concat.f(A, s, s) })) && /länger als 2000 Zeichen/.test(throws(() => STR_MOD.concat.f({ target: TARGETS.avr } as unknown as Rt, 'x'.repeat(1500), 'y'.repeat(501)))), 'concat() hält an der Speichergrenze des Controllers an')
  let msg = ''; const ms = timed(() => { msg = err('String a = "x", b = "y"; while (a.length() < 100000) a += a; while (b.length() < 100000) b += b; a.replace("x", b);') })
  ok(/länger als 200000 Zeichen/.test(msg) && ms < 2000, `replace() mit 10^10 Zeichen Ergebnis wird vorher abgelehnt (${ms.toFixed(0)} ms)`)
  ok(out('String s = "a-b-c"; s.replace("-", "+++"); Serial.println(s); s.replace("+++", ""); Serial.println(s); s.replace("", "x"); Serial.println(s); s.concat("d"); Serial.println(s);') === 'a+++b+++c/abc/abc/abcd', 'replace() und concat() rechnen sonst wie bisher')
  ok(/länger als 200000 Zeichen/.test(err('String s = "x"; while (s.length() < 100000) s += s; Serial.printf("%s%s", s.c_str(), s.c_str());')), 'printf mit übergroßer Ausgabe hält an')
  ok(/Zeichenpuffer ist zu klein/.test(err('char b[8]; dtostrf(1.5, 500000000, 2, b);')), 'dtostrf mit riesiger Breite belegt keinen Speicher')
  // new: Die Summe zählt, delete gibt frei
  ok(/Zeile 2: .*fehlt ein „delete"/.test(err('while (true) { int *p = new int[100000]; }')) && /fehlt ein „delete"/.test(err('for (;;) { K *k = new K(); }', 'struct K { int a[1000]; };')), 'wiederholtes new ohne delete: ' + err('while (true) { int *p = new int[100000]; }'))
  ok(out('for (int i = 0; i < 50; i++) { int *p = new int[100000]; p[5] = i; delete[] p; } for (int i = 0; i < 900; i++) { K *k = new K(); k->a[1] = i; delete k; } int *z = nullptr; delete z; Serial.println("gut");', 'struct K { int a[1000]; };') === 'gut', 'mit delete läuft dieselbe Menge durch, delete auf nullptr ist erlaubt')
  ok(/Plätzen/.test(err('int (*p)[1000] = new Z[1000];', 'typedef int Z[1000];')), 'new für Felder aus Feldern zählt alle Plätze')
  // Präprozessor
  const many = Array.from({ length: 20000 }, (_, i) => `#define N_${i} ${i}`).join('\n'), big = timed(() => { msg = out('Serial.println(N_19999);', many) }); ok(msg === '19999' && big < 3000, `20 000 #define in ${big.toFixed(0)} ms`)
  ok(out('Serial.println(A); Serial.println(B(3)); Serial.println(C);', '#define A (5) // früher: #define A(x) x\n#define B(x) ((x) * 2)\n#define C/* define C(x) */(7)') === '5/6/7', 'Makro mit Parametern nur bei „(" direkt am Namen, Kommentare zählen nicht')
  const long = 'n'.repeat(450); ok(out(`${long}++; Serial.println(${long}); Serial.println(${long}2);`, `int ${long} = 4, ${long}2 = 9;`) === '5/9', 'Namen mit über 200 Zeichen bleiben ganz')
  const cond = (c: string, top = '') => out('Serial.println(R);', `${top}\n#if ${c}\n#define R 1\n#else\n#define R 0\n#endif`)
  // Erwartungswerte nach C-Standard (intmax_t); negative Weite wie gcc
  const table: [string, string][] = [['1 << -1', '0'], ['(4 << -1) == 2', '1'], ['(1 << 40) == 1099511627776', '1'], ['(1 << 63) < 0', '1'], ['1 << 64', '0'], ['(-1 >> 1) == -1', '1'], ['(-1 >> 200) == -1', '1'], ['(0xF0000000 | 1) > 0', '1'], ['-1 > 0u', '1'], ['-1 > 0', '0'], ['~0 == -1', '1'], ['-7 / 2 == -3', '1'], ['-7 % 3 == -1', '1'], ['9007199254740993 == 9007199254740992', '0'], ['0 && 1 / 0', '0'], ['1 || 1 / 0', '1'], ['1 ? 2 : 1 / 0', '1'], ['defined(FEHLT) && 100 / FEHLT > 3', '0']]
  const off = table.filter(([c, w]) => cond(c) !== w); ok(!off.length, `${table.length} Bedingungen hinter #if in 64-Bit-Ganzzahlen${off.length ? ': ' + off.map(([c]) => `${c} → ${cond(c)}`).join(' · ') : ''}`)
  ok(/Division durch null hinter #if/.test(cond('1 && 1 / 0')) && /nicht erlaubt/.test(cond('1.5 > 1')), 'Division durch null und Kommazahlen hinter #if werden gemeldet')
  // printf
  const f = (s: string, k: 'i' | 'f' | 's' | 'l', ...v: unknown[]) => { const note: string[] = []; return format(s, v.map((x, i) => i < v.length - 1 ? { k: 'i' as const, b: 32 } : { k, b: k === 'f' ? 64 : 32 }), v, 32, t => note.push(t)) + (note.length ? ' !' + note[0] : '') }
  ok(f('%.*f', 'f', -1, 1.5) === '1.500000' && f('%.*e', 'f', -3, 1.5) === '1.500000e+00' && f('%.*g', 'f', -1, 0.5) === '0.5' && f('%.*d', 'i', -1, 7) === '7' && out('Serial.printf("%.*s|%.*s\\n", -1, "Hallo", 2, "Hallo");') === 'Hallo|Ha', 'negative Genauigkeit gilt als weggelassen')
  ok(/^\? !.*erwartet eine Ganzzahl/.test(f('%d', 'i', 1.5)) && /^\? !.*Kommazahl/.test(f('%d', 'l', 1.5)) && f('%d', 'l', 3) === '3' && f('%.1f', 'l', 1.5) === '1.5', '%d mit Kommazahl: Meldung statt Abbruch')
  const lib = run(S('Preferences p; Serial.printf("%d", p.getFloat("a", 1.5));', '#include <Preferences.h>')); ok(!lib.fw!.error && lib.log.some(l => /erwartet eine Ganzzahl/.test(l)), 'auch über den Vorgabewert einer Bibliothek')
  // const
  const no: [string, string?][] = [['T[1] = 5;', 'const int T[3] = {1, 2, 3};'], ['T[1][0]++;', 'const int T[2][2] = {{1, 2}, {3, 4}};'], ['k.a = 5;', 'struct K { int a; }; const K k = {1};'], ['k.f[1] += 2;', 'struct K { int f[3]; }; const K k = {{1, 2, 3}};'], ['K k; k.a = 2;', 'struct K { const int a = 1; };'], ['L[0].a = 1;', 'struct K { int a; }; const K L[2] = {{1}, {2}};'],
    ['const int x = analogRead(4); x = 3;'], ['const int *p = T; p[0] = 1;', 'int T[3];'], ['const int *p = T; *p = 1;', 'int T[3];'], ['int *const p = T; p = nullptr;', 'int T[3];'], ['const String s = "a"; s += "b";'], ['const String s = "a"; s.concat("b");'], ['const String s = "ab"; s[0] = 65;'], ['f(k);', 'struct K { int a; }; const K k = {1}; void f(const K &q) { q.a = 2; }'], ['f(k);', 'struct K { int a; }; const K k = {1}; void f(K &q) { q.a = 2; }'],
    ['for (const auto &x : T) x = 1;', 'int T[3];'], ['for (auto &x : T) x = 1;', 'const int T[3] = {1, 2, 3};'], ['f(T);', 'int T[3]; void f(const int *q) { q[1] = 2; }'], ['K *p = new K(); q = p; q->a = 1;', 'struct K { int a; }; const K *q;']]
  const free = no.filter(([b, t]) => !/const/.test(run(S(b, t)).err[0] ?? '')); ok(!free.length, `${no.length} Schreibzugriffe auf const werden gemeldet${free.length ? ': ' + free.map(x => x[0]).join(' · ') : ''}`)
  const yes: [string, string, string][] = [['const char *s = "ab"; s = "cd"; s++; Serial.println(s);', '', 'd'], ['N[0] = "neu"; Serial.println(N[0]);', 'const char *N[2] = {"a", "b"};', 'neu'], ['int *const p = T; p[1] = 7; Serial.println(T[1]);', 'int T[3];', '7'], ['const int *p = T; T[0] = 4; p++; p = T; Serial.println(*p);', 'int T[3];', '4'],
    ['int s = 0; for (const auto &x : T) s += x; for (auto x : T) { x += 1; s += x; } Serial.println(s);', 'const int T[3] = {1, 2, 3};', '15'], ['K k(5); Serial.println(k.a + k.n);', 'struct K { const int a; int n = 0; K(int x) : a(x) { n = 2; } };', '7'], ['int b[3]; memcpy(b, T, sizeof(T)); b[0]++; int *q = (int *)T; q[1] = 9; Serial.println(b[0] + T[1]);', 'const int T[3] = {1, 2, 3};', '11'],
    ['k.z = 3; Serial.println(k.z);', 'struct K { int a; mutable int z; }; const K k = {1, 2};', '3'], ['f(T); Serial.println(T[0]);', 'int T[2]; void f(int *q) { q[0] = 8; }', '8'], ['K a = k; a.a = 4; Serial.println(a.a + k.a);', 'struct K { int a; }; const K k = {1};', '5'], ['g(k); Serial.println(k.a);', 'struct K { int a; }; K k = {1}; void g(K &q) { const K &r = q; q.a = r.a + 1; }', '2']]
  const wrong = yes.filter(([b, t, w]) => out(b, t) !== w); ok(!wrong.length, `${yes.length} erlaubte Zugriffe neben const laufen weiter${wrong.length ? ': ' + wrong.map(([b, t]) => `${b} → ${out(b, t)}`).join(' · ') : ''}`)
  // Zeigerabstand
  ok(out('int a[9]; int *p = a + 7; Serial.println(p - a); Serial.println(&a[2] - &a[5]); char s[] = "a=b"; Serial.println(strchr(s, 61) - s); String t = "xy=1"; Serial.println(strchr(t.c_str(), 61) - t.c_str()); int *n = nullptr, *m = nullptr; Serial.println(n - m); Serial.println(n < p);') === '7/-3/1/2/0/1', 'Zeigerabstand im selben Feld, im selben Text und zwischen zwei nullptr')
  ok(/verschiedene Felder/.test(err('int a[3], b[3]; Serial.println(&a[1] - &b[0]);')) && /verschiedene Felder/.test(err('int a, b; Serial.println(&a - &b);')) && /nullptr/.test(err('int a[3]; int *p = nullptr; Serial.println(a - p);')), 'Abstand zwischen fremden Feldern oder zu nullptr hält mit Meldung an')
}

// ---------- Meldungen ----------
for (const [src, re] of [
  ['void setup() {\n  int a = 1\n  a = 2;\n}\nvoid loop() {}', /^Zeile 2: .*„;" erwartet/], ['void setup() {\n  digitalwrite(2, HIGH);\n}\nvoid loop() {}', /^Zeile 2: .*„digitalwrite" ist nicht bekannt/],
  ['void setup() {\n  int a = 5;\n  a.x = 1;\n}\nvoid loop() {}', /^Zeile 3: int \(32 Bit\) hat kein Feld „x"/], ['const int N = 3;\nvoid setup() {\n  N = 4;\n}\nvoid loop() {}', /^Zeile 3: „N" ist eine Konstante/],
  ['int f(int a, int b) { return a; }\nvoid setup() { f(1); }\nvoid loop() {}', /^Zeile 2: „f" braucht 2 Angabe/], ['void setup() {\n  int x = 5 / 0;\n}\nvoid loop() {}', /Laufzeitfehler im Sketch, Zeile 2: Division durch null/],
  ['template <typename T> T f(T a) { return a; }\nvoid setup() {}\nvoid loop() {}', /^Zeile 1: Vorlagen/], ['class A { public: int x; };\nclass B : public A {};\nvoid setup() {}\nvoid loop() {}', /^Zeile 2: .*Vererbung/],
  ['void setup() { PORTB |= 1 << 5; }\nvoid loop() {}', /Register/], ['void t(void *p) {}\nvoid setup() { xTaskCreate(t, "t", 1000, NULL, 1, NULL); }\nvoid loop() {}', /Tasks/], ['int x = 3;\nvoid setup() {\n  if (x == 3) {\n  }\nvoid loop() {}', /^Zeile 5: Die Funktion „loop" steht innerhalb einer anderen Funktion/],
  ['WebServer server(80);\nvoid setup() {}\nvoid loop() {}', /^Zeile 1: Der Typ „WebServer" ist nicht bekannt/], ['void setup() { Serial.println("a" "b" + 1.5); }\nvoid loop() {}', /^Zeile 1: „\+" passt nicht/]
] as const) { const r = run(src), m = r.err[0] ?? r.fw?.error ?? r.log.join(); ok(re.test(m), m) }

// ---------- Zeitverhalten und Pins ----------
{
  // Rechteck mit micros(): ohne Nachrücken der Schaltung hätte der Puls die Breite null
  const r = run('void setup() { pinMode(4, OUTPUT); }\nvoid loop() { digitalWrite(4, HIGH); unsigned long t = micros(); while (micros() - t < 300) {} digitalWrite(4, LOW); delay(1); }', 0.01)
  const up = r.ev.find(e => e.w?.v1 === 3.3)!, down = r.ev.find(e => e.t > up.t && e.w?.v1 === 0)!
  ok(Math.abs(down.t - up.t - 300e-6) < 5e-6, `Puls mit Warteschleife über micros(): ${((down.t - up.t) * 1e6).toFixed(1)} µs statt 300 µs`)
  const ms = run(S('delay(100); unsigned long a = millis(); delay(200); Serial.println(millis() - a); Serial.println(a);'), 0.5); ok(ms.log[0] === '200' && ms.log[1] === '100', 'millis() zählt über mehrere delay() genau')
  const relay = run(S('digitalWrite(5, HIGH); pinMode(5, OUTPUT);'), 0.01, TARGETS.avr); ok(relay.ev.filter(e => e.pin === 5 && e.w).every(e => e.w!.v1 === 5), 'ATmega: digitalWrite vor pinMode setzt den Startpegel, kein kurzer Low-Puls am Relais')
  const forgot = run(S('digitalWrite(5, HIGH);')); ok(!forgot.ev.length && forgot.log.some(l => /fehlt pinMode\(5, OUTPUT\)/.test(l)), 'vergessenes pinMode: der Pin treibt nichts, und es gibt einen Hinweis')
}
{
  // Tastgrade: LEDC Wert / 2^Bits, Höchstwert = ganz an (ledcWrite im Arduino-Kern für ESP32); Timer 0 des ATmega (v + 1) / 256
  const d = (body: string, t?: Target) => { const w = run(S(body), 0.01, t).ev.filter(e => e.w).pop()?.w; return w ? w.kind === 'pwm' ? w.duty : w.v1 > 0 ? 1 : 0 : NaN }
  ok(d('ledcAttach(4, 5000, 10); ledcWrite(4, 256);') === 0.25 && d('ledcAttach(4, 5000, 10); ledcWrite(4, 1023);') === 1 && d('ledcSetup(0, 5000, 8); ledcAttachPin(4, 0); ledcWrite(0, 64);') === 0.25 && d('analogWrite(4, 128);') === 0.5, 'ESP32: Tastgrad = Wert / 2^Bits, Höchstwert schaltet ganz ein')
  ok(d('analogWrite(9, 51);', TARGETS.avr) === 0.2 && d('analogWrite(6, 127);', TARGETS.avr) === 0.5 && d('analogWrite(9, 255);', TARGETS.avr) === 1 && d('analogWrite(4, 200);', TARGETS.avr) === 1, 'ATmega: Tastgrad je Timer, Pins ohne PWM schalten nur')
  for (const [f, b] of [[5000, 0], [5000, 31], [5000, 32], [0, 8], [40000, 12]]) { const r = run(S(`bool g = ledcAttach(4, ${f}, ${b}); Serial.println(g); ledcWrite(4, 100);`)); ok(r.log.includes('0') && r.log.some(l => /LEDC/.test(l)) && !r.ev.some(e => e.w?.kind === 'pwm') && r.ev.every(e => !e.w || Number.isFinite(e.w.duty)), `ledcAttach mit ${f} Hz und ${b} Bit schlägt wie auf dem ESP32 fehl: ${r.log.find(l => /LEDC/.test(l))?.slice(13, 90)} …`) }
  const n = d('tone(4, 440);'), stop = run(S('tone(4, 440, 100); delay(500);'), 0.4).ev; ok(n === 0.5 && stop.length === 2 && stop[1].w?.v1 === 0 && Math.abs(stop[1].t - 0.1) < 1e-4, 'tone() mit Dauer endet von selbst')
}
{
  const adc = (t: Target) => run(S('Serial.println(analogRead(A0)); Serial.println(A0);'), 0.01, t, () => t.id === 'avr' ? 2.5 : 1.65).log.join()
  ok(adc(TARGETS.esp32) === '2048,36' && adc(TARGETS.avr) === '512,14' && adc(TARGETS.rp2040) === '512,26', 'halbe Versorgung: analogRead() liefert 2048 (ESP32, 12 Bit) oder 512 (ATmega und RP2040, 10 Bit)')
  // Messbereich: ESP8266EX-Datenblatt 0 … 1,0 V an TOUT, NodeMCU und D1 mini mit Teiler für 3,3 V; ESP32 laut ESP-IDF bis 2,45 V
  const at = (t: Target, v: number, pin = 'A0') => { const r = run(S(`Serial.println(analogRead(${pin}));`), 0.01, t, () => v); return r.log }
  const e1 = at(targetOf('ESP-12F'), 1), e2 = at(targetOf('ESP-12F'), 0.5), e3 = at(targetOf('ESP-12F'), 3.3), e4 = at(targetOf('NodeMCU'), 1.65)
  ok(e1.join() === '1023' && e2.join() === '512' && e3.includes('1023') && e3.some(l => /3,3 V an.*nur bis 1 V.*Spannungsteiler/.test(l)) && e4.join() === '512', `ESP8266: 1,0 V → ${e1.join()}, 0,5 V → ${e2.join()}, darüber mit Meldung; NodeMCU misst bis 3,3 V`)
  const s1 = at(TARGETS.esp32, 2.4), s2 = at(TARGETS.esp32, 3.2), s3 = at(TARGETS.esp32c3, 3), s4 = at(TARGETS.esp32s3, 3)
  ok(s1.length === 1 && s2.includes('4095') && s2.some(l => /nur bis 2,45 V genau.*3,1 V am Anschlag/.test(l)) && s3.some(l => /nur bis 2,5 V genau/.test(l)) && s4.length === 1, 'ESP32: über 2,45 V (C3 2,5 V, S3 3,1 V) kommt ein Hinweis, ab 3,1 V steht der Wert am Anschlag')
  ok(targetOf('ATMEGA328P-AU').id === 'avr' && targetOf('ESP32-S3-WROOM-1').name === 'ESP32-S3' && targetOf('ESP-12F').id === 'esp8266' && targetOf('RP2040').id === 'rp2040' && targetOf('STM32F103C8T6').id === 'arm' && targetOf('').id === 'esp32', 'Controller wird am Bauteilnamen erkannt')
  const mem = (top: string, t: Target, body = '') => run(`${top}\nvoid setup() { ${body} }\nvoid loop() {}`, 0.01, t).warn.filter(w => /Arbeitsspeicher/.test(w)).join()
  ok(/10\.000 von 2\.048 Byte.*passt nicht/.test(mem('int a[5000];', TARGETS.avr)) && /10\.000 die lokalen in „setup".*passt nicht/.test(mem('', TARGETS.avr, 'int a[5000]; a[4999] = 1;')) && /1\.600 von 2\.048/.test(mem('int a[800];', TARGETS.avr)), 'ATmega328P: 5000 int brauchen 10 000 von 2048 Byte, ab 75 % kommt ein Hinweis')
  ok(!mem('int a[700];', TARGETS.avr) && !mem('int a[800];', targetOf('ATMEGA2560-16AU')) && !mem('const int a[5000] PROGMEM = {1};', TARGETS.avr) && !mem('const PROGMEM int a[5000] = {1};', TARGETS.avr) && !mem('int a[5000];', TARGETS.esp32) && !mem('', TARGETS.avr, '{ int a[400]; a[0] = 1; } { int b[500]; b[0] = 1; }'), 'kein Hinweis bei genug Platz, im Programmspeicher und bei Blöcken nacheinander')
  // 700 µs Puls ab 2 ms
  const p = run(S('Serial.println(pulseIn(4, HIGH));'), 0.05, undefined, (_, t) => t >= 2e-3 && t < 2.7e-3 ? 3.3 : 0).log[0]; ok(Math.abs(+p - 700) <= 7, `pulseIn(): ${p} µs statt 700 µs`)
  const none = run(S('Serial.println(pulseIn(4, HIGH, 5000)); Serial.println(millis());'), 0.05).log; ok(none[0] === '0' && +none[1] >= 5 && +none[1] <= 6, 'pulseIn() ohne Puls gibt nach der Zeitgrenze 0 zurück')
}

// ---------- Mit Schaltung: Taster löst Interrupt aus, Endlosschleife wartet darauf ----------
{
  const elems: Elem[] = [{ t: 'V', ref: 'U1.4', a: 1, b: 0, wave: dc(0), rs: 1e9 }, { t: 'V', ref: 'U1.5', a: 2, b: 0, wave: dc(0), rs: 1e9 }, { t: 'R', ref: 'R1', a: 2, b: 0, r: 1000 }, { t: 'SW', ref: 'SW1', a: 1, b: 0, closed: false, ron: 0.05 }]
  const built = { circuit: { nodes: ['GND', 'BTN', 'OUT'], elems }, parts: [{ ref: 'U1', value: 'ESP32-WROOM-32E', model: '', status: 'ok', elems: [] }], netNode: new Map([['GND', 0], ['BTN', 1], ['OUT', 2]]), ground: 'GND', switches: ['SW1'],
    pins: [{ key: 'U1.4', ref: 'U1', pad: '4', net: 'BTN', vio: 3.3, gpio: 4, elem: 0, node: 1 }, { key: 'U1.5', ref: 'U1', pad: '5', net: 'OUT', vio: 3.3, gpio: 5, elem: 1, node: 2 }] } as unknown as BuiltCircuit
  const src = 'volatile bool da = false; volatile unsigned long wann = 0;\nvoid IRAM_ATTR isr() { da = true; wann = micros(); }\nvoid setup() { pinMode(4, INPUT_PULLUP); pinMode(5, OUTPUT); attachInterrupt(digitalPinToInterrupt(4), isr, FALLING); delay(1); }\nvoid loop() { while (!da) {} da = false; digitalWrite(5, HIGH); Serial.println(wann); delay(1000); }'
  const co = new CoSim(built, transpile(src).js), sw = elems[3] as Extract<Elem, { t: 'SW' }>
  const t0 = performance.now(), a = co.advance(0.02, 1e-4); sw.closed = true; const b = co.advance(0.04, 1e-4)
  ok(a.v[1] > 3 && a.v[2] < 0.01 && !co.fw!.error, 'vor dem Druck: Pull-up hält den Taster auf 3,3 V, Ausgang aus – trotz leerer Warteschleife rechnet die Schaltung weiter')
  // Ausgang über 30 Ω an 1 kΩ: 3,3 V · 1000/1030 = 3,204 V
  ok(Math.abs(co.sim.v(2) - 3.3 * 1000 / 1030) < 0.01 && Math.abs(+co.serial[0] - 20000) < 200, `Tastendruck bei 20 ms: Interrupt nach ${co.serial[0]} µs, Ausgang ${co.sim.v(2).toFixed(3)} V`)
  ok(performance.now() - t0 < 5000 && b.v[2] > 3, `Rechenzeit für 40 ms: ${(performance.now() - t0).toFixed(0)} ms`)
  sw.closed = false; co.advance(0.06, 1e-4); sw.closed = true; co.advance(0.08, 1e-4)
  ok(co.fw!.time > 1 && co.serial.length === 1, 'ein Interrupt während delay() verkürzt die Wartezeit nicht')
}
// ---------- Alltagsmuster ----------
// Erwartungswerte aus demselben Quelltext, mit avr-g++ und dem Arduino-Kern 1.8.8 übersetzt und auf einem nachgebildeten ATmega328P ausgeführt
{
  const T = TARGETS.avr
  const same = (name: string, src: string, want: string, t: Target = T) => { const r = run(src, 0.05, t), got = r.err[0] ?? r.fw?.error ?? ''; ok(!got && r.log.join('/') === want, name + ': ' + (got || r.log.join('/'))) }
  for (const c of ['flags & M', 'flags & bit(2)', 'flags & f(4)', 'flags * M']) same('if (' + c + ') ist eine Rechnung, keine Variable', S('if (' + c + ') Serial.println("ja");', 'byte flags = 5; const byte M = 4; int f(int a) { return a; }'), 'ja')
  same('if (int k = …) deklariert', S('if (int k = f(7)) Serial.println(k);', 'int f(int a) { return a; }'), '7')
  same('statische Klassenvariable mit Startwert außerhalb', S('Serial.println(A::n); Serial.println(A::t[2]); Serial.println(n);', 'class A { public: static int n; static int t[]; A() { n++; } };\nconst int Y = 7; int A::n = Y; int A::t[] = {1, 2, 3}; A a; int n = 100;'), '8/3/100')
  same('constrain, min, max, abs und sq rechnen ihre Angabe mehrfach aus wie die Makros', S('Serial.println(constrain(nx(), 0, 5)); Serial.println(max(nx(), 1)); Serial.println(abs(nx())); Serial.println(sq(nx())); Serial.println(min(c++, 100)); Serial.println(c);', 'int c = 0; int nx() { return ++c; }'), '3/5/7/72/10/11')
  same('auf dem ESP32 ist nur constrain ein Makro', S('Serial.println(max(nx(), 1)); Serial.println(constrain(nx(), 0, 5));', 'int c = 0; int nx() { return ++c; }'), '1/4', TARGETS.esp32)
  ok(transpile(S('int x = constrain(nx(), 0, 5);', 'int c = 0; int nx() { return ++c; }'), T).warnings.some(w => /mehrfach/.test(w)) && !transpile(S('int x = constrain(5 + 2, 0, 5);'), T).warnings.length, 'Hinweis auf mehrfaches Ausrechnen nur, wenn es eine Wirkung hat')
  same('String(-1, HEX) und itoa: 16 Bit', S('char b[20]; Serial.println(String(-1, HEX)); Serial.println(String(-1L, HEX)); Serial.println(itoa(-255, b, 16));'), 'ffff/ffffffff/ff01')
  same('String(1.5, 0) hat wie im Arduino-Kern ein Leerzeichen davor', S('Serial.println(String(1.5f, 0)); Serial.println(String(-2.5, 0)); Serial.println(String(0.125, 2));'), ' 2/-3/0.13')
  same('B00111111 und memset über ein zweidimensionales Feld', S('Serial.println(B00111111); memset(g, 0xFF, sizeof(g)); Serial.println(g[1][3]);', 'byte g[2][4];'), '63/255')
  same('Texte im Programmspeicher', S('char b[10]; strcpy_P(b, m); Serial.println(b); Serial.println(pgm_read_byte(m + 1)); Serial.println(nm(1));', 'const char m[] PROGMEM = "Hallo"; const __FlashStringHelper *nm(int d) { return d ? F("Mo") : F("So"); }'), 'Hallo/97/Mo')
  const pin = (body: string) => { const e = run(S(body), 0.05, T).ev.filter(x => x.w); return e.map(x => ((x.w as { v0?: number; v?: number }).v ?? (x.w as { v0?: number }).v0 ?? 0) > 2 ? 1 : 0).join('') }
  ok(pin('pinMode(6, INPUT_PULLUP); pinMode(6, OUTPUT);') === '1' && pin('digitalWrite(7, HIGH); pinMode(7, INPUT); pinMode(7, OUTPUT);') === '0', 'ATmega: INPUT_PULLUP lässt den Ausgang auf HIGH, INPUT setzt ihn auf LOW')
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
