// PWM mit Phase: Zwei Ausgänge derselben Halbbrücke dürfen nur dann gleichzeitig eingeschaltet erscheinen, wenn sie es auf dem Chip sind.
// Und: Was das Programm anspricht, ohne dass es nachgebildet ist, muss in der Ausgabe stehen.
//   Start: npx tsx tests/firmwareRegister.ts
// Die Programme sind hier von Hand zusammengesetzt (Registerwerte schreiben, dann Endlosschleife), damit jede Einstellung einzeln prüfbar ist.
import { emptyConfig } from '../src/core/circuit/build'
import { nextEdge, waveAt, type Wave } from '../src/core/circuit/sim'
import { AvrKern } from '../src/core/firmware/avr'
import { AVR_CHIPS, avrNr, type AvrChip } from '../src/core/firmware/avrChips'
import { runBoard } from '../src/core/firmware/cosim'
import type { AvrProgramm, FwIO, Kern, Programm, RpProgramm } from '../src/core/firmware/kern'
import { baueKern } from '../src/core/firmware/kerne'
import { RpKern } from '../src/core/firmware/rp2040'
import { TARGETS, targetOf } from '../src/core/firmware/target'
import { classify } from '../src/core/packages'
import { Bau } from './golden/kit'

/* eslint-disable @typescript-eslint/no-explicit-any */
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }

// ---------- Handgemachte Programme ----------
/** AVR: Werte der Reihe nach in Register schreiben (LDI, STS), „warte" Takte dazwischen (NOP), am Ende stehen bleiben */
type Schritt = [adr: number, wert: number] | { warte: number } | { lies: number }
function avr(chip: AvrChip, l: Schritt[], takt = 16e6): AvrProgramm {
  const w: number[] = []
  for (const s of l) {
    if ('warte' in s) for (let i = 0; i < s.warte; i++) w.push(0)
    else if ('lies' in s) w.push(0x9100, s.lies) // LDS r16
    else w.push(0xe000 | (s[1] & 0xf0) << 4 | s[1] & 15, 0x9300, s[0])
  }
  w.push(0xcfff) // RJMP auf sich selbst
  return { art: 'avr', chip, takt, flash: new Uint8Array(Uint16Array.from(w).buffer) }
}
/** RP2040: Tabelle aus Adresse und Wert abarbeiten, Programm im Arbeitsspeicher */
function pico(l: [adr: number, wert: number][]): RpProgramm {
  // ldr r4,=Tabelle; 1: ldr r0,[r4]; cmp r0,#0; beq .; ldr r1,[r4,#4]; str r1,[r0]; adds r4,#8; b 1b
  const c = [0x4c03, 0x6820, 0x2800, 0xd0fe, 0x6861, 0x6001, 0x3408, 0xe7f8], b = new DataView(new ArrayBuffer(24 + 8 * l.length + 4)), adr = 0x20000000
  c.forEach((x, i) => b.setUint16(2 * i, x, true)); b.setUint32(16, adr + 24, true)
  l.forEach(([a, v], i) => { b.setUint32(24 + 8 * i, a, true); b.setUint32(28 + 8 * i, v, true) })
  return { art: 'rp2040', flash: new Uint8Array(), ram: [{ adr, bytes: new Uint8Array(b.buffer) }], start: adr }
}
interface Lauf { log: string[]; w: Map<number, Wave | null>; k: Kern }
function lauf(mk: (io: FwIO) => Kern, dauer = 2e-3, vio = 5, target = TARGETS.avr): Lauf {
  const log: string[] = [], w = new Map<number, Wave | null>(); let t = 0
  const k = mk({ vio, target, log: s => log.push(s), read: () => 0, drive: (p, x) => { w.set(p, x) } })
  for (let n = 0; !k.dead && t < dauer && n < 1e6; n++) { if (k.due <= t) k.resume(t); t = Math.max(t + 1e-9, Math.min(k.due, t + 5e-5)); k.poll(t) }
  return { log, w, k }
}
/** Eine Periode zweier Ausgänge nach dem Einschwingen: gemeinsame Zeit und die beiden Pausen dazwischen, in Takten */
function paar(l: Lauf, a: number, b: number, takt: number, takte: number): { beide: number; keiner: number; pausen: number[]; an: [number, number] } {
  const x = l.w.get(a), y = l.w.get(b), N = 32, v = l.k instanceof RpKern ? 1.65 : 2.5
  let beide = 0, keiner = 0; const an: [number, number] = [0, 0], reihe: number[] = []
  for (let i = 0; i < takte * N; i++) { const t = 1e-3 + (i + 0.5) / N / takt, p = !!x && waveAt(x, t) > v, q = !!y && waveAt(y, t) > v; if (p && q) beide++; if (!p && !q) keiner++; if (p) an[0]++; if (q) an[1]++; reihe.push(+p + 2 * +q) }
  // Pausen: zusammenhängende Stücke ohne Ausgang, über den Rand der Periode hinweg
  const ab = Math.max(0, reihe.findIndex(z => z)), rund = [...reihe.slice(ab), ...reihe.slice(0, ab)], pausen: number[] = []; let n = 0
  for (const z of [...rund, 1]) if (z) { if (n) pausen.push(n / N); n = 0 } else n++
  return { beide: beide / N, keiner: keiner / N, pausen, an: [an[0] / N, an[1] / N] }
}
const nah = (a: number, b: number, d = 0.3) => Math.abs(a - b) <= d, z = (n: number) => String(+n.toFixed(2)).replace('.', ',')

// ---------- Kurvenform ----------
{
  const w: Wave = { kind: 'pwm', v0: 0, v1: 5, f: 1000, duty: 0.25, tr: 1e-6, t0: 0.4e-3 }
  ok(waveAt(w, 0.3e-3) === 0 && waveAt(w, 0.5e-3) === 5 && waveAt(w, 0.7e-3) === 0 && waveAt(w, 7.5e-3) === 5, 'Kurve mit Startzeit: High beginnt bei 0,4 ms und in jeder Periode wieder')
  const e: number[] = []; for (let t = 0; e.length < 5;) e.push(t = nextEdge(w, t))
  ok([0.4, 0.401, 0.65, 0.651, 1.4].every((x, i) => Math.abs(e[i] - x * 1e-3) < 1e-10), `Flanken liegen an den Knicken der Kurve (${e.map(x => z(x * 1e6)).join(', ')} µs)`)
  const { t0: _, ...ohne } = w; ok(waveAt(ohne, 0.1e-3) === 5 && waveAt(ohne, 0.3e-3) === 0, 'ohne Startzeit beginnt High wie bisher bei 0')
}

// ---------- AVR, Timer 1 als Halbbrücke ----------
const hoch = (adr: number, v: number): Schritt[] => [[adr + 1, v >> 8], [adr, v & 255]]
/** Timer 1 des ATmega328P: A normal, B invertiert (D9, D10). modus: 14 = schnell, 10 = phasenrichtig, 8 = phasen- und frequenzrichtig, ICR1 als Ende */
const bruecke = (modus: 8 | 10 | 14, ende: number, a: number, b: number): Schritt[] => [[0x24, 0x06], ...hoch(0x86, ende), ...hoch(0x88, a), ...hoch(0x8a, b), [0x80, 0xb0 | modus & 3], [0x81, (modus & 12) << 1 | 1]]
for (const modus of [10, 8] as const) for (const tot of [0, 16, 40]) {
  // 20 kHz: 800 Takte. A ist 2·OCR1A lang an, mittig um den Nullpunkt; B 2·OCR1B lang aus, mittig um denselben Punkt: je Seite OCR1B − OCR1A Pause
  const p = paar(lauf(io => new AvrKern(avr('atmega328p', bruecke(modus, 400, 150, 150 + tot)), io)), 9, 10, 16e6, 800)
  ok(p.beide < 0.3 && nah(p.an[0], 300) && nah(p.an[1], 800 - 300 - 2 * tot) && (tot ? p.pausen.length === 2 && p.pausen.every(x => nah(x, tot)) : p.keiner < 0.3), `Timer 1, Betriebsart ${modus}, Totzeit ${z(tot / 8)} %: gemeinsam an ${z(p.beide)} Takte, Pausen ${p.pausen.map(z).join(' und ') || 'keine'} (Soll je ${tot})`)
}
{
  const p = paar(lauf(io => new AvrKern(avr('atmega328p', bruecke(10, 400, 190, 150)), io)), 9, 10, 16e6, 800)
  ok(nah(p.beide, 80), `Timer 1, falsch eingestellt (OCR1A 190, OCR1B 150): beide gemeinsam an ${z(p.beide)} Takte (Soll 2 · 40)`)
  // Schnelle Betriebsart: A ab dem Nullpunkt OCR1A + 1 Takte an, B von OCR1B + 1 bis zum Ende. Die Pause liegt nur auf einer Seite
  const s = paar(lauf(io => new AvrKern(avr('atmega328p', bruecke(14, 799, 299, 339)), io)), 9, 10, 16e6, 800)
  ok(s.beide < 0.3 && nah(s.an[0], 300) && nah(s.an[1], 460) && s.pausen.length === 1 && nah(s.pausen[0], 40), `Timer 1, schnelle Betriebsart: gemeinsam an ${z(s.beide)} Takte, eine Pause von ${s.pausen.map(z).join(', ')} Takten, am Periodenende keine`)
  const f = paar(lauf(io => new AvrKern(avr('atmega328p', bruecke(14, 799, 339, 299)), io)), 9, 10, 16e6, 800)
  ok(nah(f.beide, 40), `Timer 1, schnelle Betriebsart mit vertauschten Werten: gemeinsam an ${z(f.beide)} Takte (Soll 40)`)
}
{ // Der Zähler läuft schon, wenn neue Werte kommen: Sie gelten wie auf dem Chip erst ab dem nächsten Umkehrpunkt, die Phase bleibt
  const l: Wave[][] = [[], []], prog = avr('atmega328p', [...bruecke(10, 400, 150, 166), { warte: 3000 }, ...hoch(0x88, 250), { warte: 30 }, ...hoch(0x8a, 266)])
  const k = lauf(io => new AvrKern(prog, { ...io, drive: (p, w) => { io.drive(p, w); if (w?.kind === 'pwm' && (p === 9 || p === 10)) l[p - 9].push(w) } })), p = paar(k, 9, 10, 16e6, 800)
  ok(p.beide < 0.3 && nah(p.an[0], 500) && p.pausen.every(x => nah(x, 16)), `neue Werte im Lauf: Pausen weiter ${p.pausen.map(z).join(' und ')} Takte`)
  const mitte = (w: Wave) => w.t0! * w.f + w.duty / 2, dreh = mitte(l[0].at(-1)!) - mitte(l[0][0])
  ok(l[0].length === 2 && l[1].length === 2 && Math.abs(dreh - Math.round(dreh)) < 1e-6, `Timer 1 meldet je Ausgang nur die eine Änderung (${l.map(x => x.length).join(' und ')} Kurven), die Mitte bleibt liegen`)
}
{ // Zwei Timer, beide mit 62,5 kHz, der zweite 400 Takte später gestartet
  const p = paar(lauf(io => new AvrKern(avr('atmega328p', [[0x2a, 0x40], [0x24, 0x08], [0x47, 63], [0xb3, 63], [0x44, 0x83], [0xb0, 0x83], [0x45, 1], { warte: 125 }, [0xb1, 1]]), io)), 6, 11, 16e6, 256)
  ok(nah(p.an[0], 64) && nah(p.an[1], 64) && p.beide < 0.3 && nah(p.pausen.reduce((a, b) => a + b, 0), 128), `Timer 0 und Timer 2 versetzt gestartet: gemeinsam an ${z(p.beide)} Takte, Pausen ${p.pausen.map(z).join(' und ')}`)
}
{ // Umschalten beim Vergleich (CTC): A bei 0, B bei der Hälfte der Periode → um ein Viertel versetzt
  const p = paar(lauf(io => new AvrKern(avr('atmega328p', [[0x24, 0x06], ...hoch(0x86, 799), ...hoch(0x88, 0), ...hoch(0x8a, 400), [0x80, 0x50], [0x81, 0x19]]), io)), 9, 10, 16e6, 1600)
  ok(nah(p.an[0], 800) && nah(p.an[1], 800) && (nah(p.beide, 400, 1) || nah(p.beide, 400, 1)), `Umschalten beim Vergleich, Versatz ein Viertel: gemeinsam an ${z(p.beide)} von 1600 Takten (Soll 400)`)
}

{ // Gegenprobe ohne Handrechnung: Das Paket schaltet die Pins bei jedem Vergleich selbst. Die Kurve muss in jeder Einstellung dort liegen, höchstens zwei Takte daneben
  let z0 = 7; const zufall = (n: number) => ((z0 = Math.imul(z0, 1103515245) + 12345 | 0) >>> 8) % n, schlecht: string[] = []; let geprueft = 0
  for (let n = 0; n < 240; n++) {
    const t1 = n % 3 > 0, modus = t1 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15][zufall(14)] : [1, 2, 3, 5, 7][zufall(5)], com = [zufall(4), zufall(4)], ende = 100 + zufall(400), a = zufall(ende), b = zufall(ende), oben = t1 && [4, 9, 11, 15].includes(modus) ? ende : a
    const l: Schritt[] = t1 ? [[0x24, 0x06], ...hoch(0x86, ende), ...hoch(0x88, oben), ...hoch(0x8a, b), [0x80, com[0] << 6 | com[1] << 4 | modus & 3], [0x81, (modus & 12) << 1 | 1]]
      : [[0x2a, 0x60], [0x47, 60 + a % 190], [0x48, b % 250], [0x44, com[0] << 6 | com[1] << 4 | modus & 3], [0x45, (modus & 4) << 1 | 1]]
    // Mal einen Vergleichswert, mal den Zählerstand im Lauf ändern
    if (n % 2) l.push({ warte: 1500 + zufall(900) }, ...(n % 4 === 1 ? t1 ? hoch(0x8a, zufall(ende)) : [[0x48, zufall(200)] as Schritt] : t1 ? hoch(0x84, zufall(60)) : [[0x46, zufall(60)] as Schritt]))
    const w = new Map<number, Wave | null>(), pins: [number, string, number][] = t1 ? [[9, 'B', 1], [10, 'B', 2]] : [[6, 'D', 6], [5, 'D', 5]], k = new AvrKern(avr('atmega328p', l), { vio: 5, target: TARGETS.avr, log: () => {}, read: () => 0, drive: (p, x) => { w.set(p, x) } }), i = k as any
    for (let t = 0; t < 0.4e-3; t += 1e-6) { if (k.due <= t) k.resume(t) }
    // Eine Aufnahme lang jeden Befehl mitschreiben
    const proben: [number, number[]][] = [], tick = i.cpu.tick.bind(i.cpu); i.cpu.tick = () => { tick(); if (proben.length < 4000) proben.push([i.now() / 1e9, pins.map(([, p, x]) => i.ports.get(p).lastValue >> x & 1)]) }
    for (let t = k.time; proben.length < 4000; t += 1e-4) k.resume(Math.max(t, k.due))
    pins.forEach(([nr], j) => {
      const x = w.get(nr); if (!x || x.kind !== 'pwm' || Math.min(x.duty, 1 - x.duty) / x.f * 16e6 < 4) return // kürzer, als ein Befehl dauert
      const falsch = proben.filter(([t, v]) => (waveAt(x, t) > 2.5) !== !!v[j] && [-2.6, -1.3, 1.3, 2.6].every(d => (waveAt(x, t + d / 16e6) > 2.5) !== !!v[j])).length; geprueft++
      if (falsch) schlecht.push(`${t1 ? 'Timer 1' : 'Timer 0'} Betriebsart ${modus} COM ${com[j]} Pin ${nr}: ${falsch}`)
    })
  }
  ok(geprueft > 180 && !schlecht.length, `${geprueft} zufällige Einstellungen gegen die Pins des Rechenkerns: ${schlecht.length} abweichend ${schlecht.slice(0, 6).join(' | ')}`)
}

{ // Vergleichsinterrupt am Ende der Periode: Auch wenn der Befehl davor zwei Takte dauert, darf keiner verloren gehen
  const fehlt: string[] = []
  for (let n = 90; n < 130; n++) for (const schnell of [0, 1]) {
    // 0x16 = Vektor 11 (Vergleich A von Timer 1) nach Wort 22: PIN-Register beschreiben schaltet D13 um
    const start = avr('atmega328p', [[0x5e, 8], [0x5d, 0xff], [0x24, 0x20], ...hoch(0x88, n), [0x80, schnell ? 3 : 0], [0x81, schnell ? 0x19 : 0x09], [0x6f, 2], [0x5f, 0x80]]), f = new Uint16Array(64 + start.flash.length / 2)
    f[0] = 0xc000 | 63; f.set([0xe200, 0xb903, 0x9518], 22); f.set(new Uint16Array(start.flash.buffer), 64) // rjmp 64; ldi r16,0x20; out PINB,r16; reti
    let um = 0; const k = new AvrKern({ ...start, flash: new Uint8Array(f.buffer) }, { vio: 5, target: TARGETS.avr, log: () => {}, read: () => 0, drive: p => { if (p === 13) um++ } })
    for (let t = 0; t < 1e-3; t = Math.max(t + 1e-9, k.due)) k.resume(t)
    const soll = 16000 / (n + 1); if (Math.abs(um - soll) > 4) fehlt.push(`${n}: ${um} statt ${soll.toFixed(0)}`)
  }
  ok(!fehlt.length, `Interrupt am Periodenende bei 80 Periodenlängen: ${fehlt.length} mit fehlenden ${fehlt.slice(0, 5).join(', ')}`)
}

// ---------- Gegenphasige Ausgänge mit eingebauter Totzeit ----------
{ // ATtiny85, Timer 1: OC1A und sein Gegenstück, Totzeit 4 und 6 Takte mit Vorteiler 2
  const n = (b: number) => avrNr('attiny85', 'B', b)!, l = (dt: number) => paar(lauf(io => new AvrKern(avr('attiny85', [[0x37, 0x03], [0x4d, 199], [0x4e, 80], [0x43, 1], [0x45, dt], [0x50, 0x51]], 8e6), io)), n(1), n(0), 8e6, 200)
  const p = l(0), q = l(0x46)
  ok(p.beide < 0.3 && p.keiner < 0.3 && nah(p.an[0], 80, 1), `ATtiny85, gegenphasig ohne Totzeit: gemeinsam an ${z(p.beide)}, beide aus ${z(p.keiner)} Takte`)
  ok(q.beide < 0.3 && q.pausen.length === 2 && [...q.pausen].sort((a, b) => a - b).every((x, i) => nah(x, [8, 12][i])), `ATtiny85 mit Totzeit 4 und 6, Vorteiler 2: Pausen ${q.pausen.map(z).join(' und ')} Takte (Soll 8 und 12)`)
}
{ // ATmega32U4, Timer 4: C7 und C6, Totzeit 5 und 5
  const c = AVR_CHIPS.atmega32u4, l = (dt: number, wgm: number) => paar(lauf(io => new AvrKern(avr('atmega32u4', [[c.ports.C + 1, 0xc0], [0xbf, 0], [0xd1, 199], [0xcf, 80], [0xd4, dt], [0xc3, wgm], [0xc0, 0x42], [0xc1, 1]]), io)), avrNr('atmega32u4', 'C', 7)!, avrNr('atmega32u4', 'C', 6)!, 16e6, wgm ? 398 : 200)
  const p = l(0, 1), q = l(0x55, 1), r = l(0x55, 0)
  ok(p.beide < 0.3 && p.keiner < 0.3, `ATmega32U4, Timer 4 gegenphasig: gemeinsam an ${z(p.beide)} Takte`)
  ok([q, r].every(x => x.beide < 0.3 && x.pausen.length === 2 && x.pausen.every(y => nah(y, 5))), `ATmega32U4, Timer 4 mit Totzeit 5: Pausen ${q.pausen.map(z).join(' und ')} Takte, schnelle Betriebsart ${r.pausen.map(z).join(' und ')}`)
}

// ---------- RP2040 ----------
const RESETS = 0x4000c000, IO = 0x40014000, PWM = 0x40050000
const funktion = (pins: number[]): [number, number][] => [[RESETS, 0], ...pins.map((p): [number, number] => [IO + 8 * p + 4, 4])]
/** PWM-Block einstellen, ohne ihn zu starten */
const block = (nr: number, csr: number, top: number, a: number, b: number): [number, number][] => [[PWM + 20 * nr, csr], [PWM + 20 * nr + 4, 16], [PWM + 20 * nr + 12, b << 16 | a], [PWM + 20 * nr + 16, top]]
const rp = (l: [number, number][], a: number, b: number, takte: number) => paar(lauf(io => new RpKern(pico(l), io), 2e-3, 3.3, TARGETS.rp2040), a, b, 125e6, takte)
for (const tot of [0, 20, 50]) {
  // Block 1: A (GP2) normal, B (GP3) invertiert, phasenrichtig. Periode 2 · 500 Takte, je Seite CCB − CCA Pause
  const p = rp([...funktion([2, 3]), ...block(1, 0x0a, 499, 150, 150 + tot), [PWM + 20, 0x0b]], 2, 3, 1000)
  ok(p.beide < 0.7 && nah(p.an[0], 300, 0.7) && (tot ? p.pausen.length === 2 && p.pausen.every(x => nah(x, tot, 0.7)) : p.keiner < 0.7), `RP2040, Ausgänge A und B eines Blocks, Totzeit ${z(tot / 10)} %: gemeinsam an ${z(p.beide)} Takte, Pausen ${p.pausen.map(z).join(' und ') || 'keine'}`)
}
{
  const f = rp([...funktion([2, 3]), ...block(1, 0x0a, 499, 180, 150), [PWM + 20, 0x0b]], 2, 3, 1000); ok(nah(f.beide, 60, 0.7), `RP2040, falsch eingestellt: gemeinsam an ${z(f.beide)} Takte (Soll 2 · 30)`)
  // Zwei Blöcke zugleich gestartet, der zweite mit halbem Zählerstand voraus
  const zwei = (ctr: number) => rp([...funktion([0, 2]), ...block(0, 0, 999, 300, 0), ...block(1, 0, 999, 300, 0), [PWM + 28, ctr], [PWM + 0xa0, 3]], 0, 2, 1000)
  const g = zwei(0), v = zwei(500), t = zwei(900)
  ok(nah(g.beide, 300, 1), `RP2040, zwei Blöcke zugleich gestartet: gemeinsam an ${z(g.beide)} Takte (Soll 300)`)
  ok(v.beide < 1 && nah(t.beide, 200, 1), `RP2040, zweiter Block um 500 bzw. 900 Takte voraus: gemeinsam an ${z(v.beide)} und ${z(t.beide)} Takte (Soll 0 und 200)`)
}

// ---------- ESP32: Arduino-Quelltext ----------
{
  const l = (src: string) => lauf(io => baueKern(src, io), 2e-3, 3.3, TARGETS.esp32)
  const sk = (b: number) => `void setup(){ ledcAttach(4, 20000, 10); ledcAttach(5, 20000, 10); ledcOutputInvert(5, true); ledcWrite(4, 400); ledcWrite(5, ${b}); }\nvoid loop(){ delay(10); }`
  const g = l(sk(440)), p = paar(g, 4, 5, 1024 * 20e3, 1024), f = paar(l(sk(360)), 4, 5, 1024 * 20e3, 1024)
  ok(!g.k.error && p.beide < 1.5 && nah(p.an[0], 400, 1.5) && nah(p.an[1], 584, 1.5) && nah(p.keiner, 40, 1.5), `ESP32, zweiter Kanal invertiert: gemeinsam an ${z(p.beide)}, beide aus ${z(p.keiner)} von 1024 Schritten (Soll 0 und 40)${g.k.error}`)
  ok(nah(f.beide, 40, 1.5), `ESP32, falsch eingestellt: gemeinsam an ${z(f.beide)} Schritte (Soll 40)`)
}

// ---------- In der Schaltung: Halbbrücke an 12 V ----------
{
  // D9 schaltet über Q2 den oberen P-Kanal, D10 den unteren N-Kanal. Kleine Gatewiderstände, damit die Totzeit den Schaltzeiten der Transistoren genügt
  const m = new Bau('Bruecke', 90, 60)
  m.put('MCU', 'U1', 25, 20, '- - GND +5V GND +5V X1 X2 - - - - HI LO - - - +5V - +5V GND - - - - - - - - - - -')
    .put('QUARZ=16MHz', 'Y1', 25, 32, 'X1 GND X2 GND').put('NMOS=2N7002', 'Q2', 45, 10, 'HI GND PG').put('R=100', 'R1', 45, 20, '+12V PG').put('NMOS=AO3401A', 'Q1', 55, 10, 'PG +12V OUT').put('NMOS=AO3400A', 'Q3', 55, 20, 'LO GND OUT').put('R1206=1k', 'R2', 65, 20, 'OUT GND')
    .put('KL', 'J1', 50, 45, '+5V GND').put('KL', 'J2', 70, 45, '+12V GND')
  const b = m.fertig(), pk = new Map(b.footprints.map(f => [f.ref, classify(f)] as const)), u = b.footprints[0]
  const rechne = (programm: Programm) => { const r = runBoard(b, pk, {}, emptyConfig(), 0.6e-3, programm), n = r.built.netNode.get('OUT')!, v = r.result.v[n].slice(-600); return { r, out: v.reduce((a, x) => a + x, 0) / 600, q: (r.power.Q1 ?? 0) + (r.power.Q3 ?? 0) } }
  const gut = rechne(avr('atmega328p', bruecke(10, 400, 150, 190))), schlecht = rechne(avr('atmega328p', bruecke(10, 400, 190, 150)))
  ok(targetOf(u.value).id === 'avr' && !gut.r.fwError && gut.q < 0.5, `Halbbrücke mit 5 % Totzeit: ${z(gut.q * 1000)} mW in beiden Transistoren, Ausgang im Mittel ${z(gut.out)} V`)
  ok(gut.out > 12 * 0.35 && gut.out < 12 * 0.5, 'der Ausgang folgt dem Tastgrad (37,5 % von 12 V, dazu die Totzeit)')
  ok(schlecht.q > 10 && schlecht.q > 50 * gut.q, `falsch eingestellte Halbbrücke (10 % Überlappung): ${z(schlecht.q)} W, der Querstrom bleibt sichtbar`)
}

// ---------- Nicht nachgebildetes meldet sich ----------
{
  const meldet = (l: Lauf) => l.log.filter(s => /nicht nachgebildet/i.test(s)), m = (chip: AvrChip, ...s: Schritt[]) => meldet(lauf(io => new AvrKern(avr(chip, s), io), 1e-4))
  const soll = (was: string, chip: AvrChip, re: RegExp, ...s: Schritt[]) => { const x = m(chip, ...s); ok(x.length === 1 && re.test(x[0]), `${AVR_CHIPS[chip].name}, ${was}: ${x.join(' | ') || 'keine Meldung'}`) }
  for (const c of ['atmega328p', 'atmega2560', 'atmega32u4'] as const) {
    soll('Analogkomparator mit Interrupt', c, /Analogkomparator \(ACSR\)/, [0x50, 0x0b])
    soll('Input Capture mit Interrupt', c, /Input Capture von Timer 1/, [0x81, 0x42], [0x6f, 0x20])
    soll('Wandler mit Auslöser, erst Quelle', c, /Auslöser/, [0x7b, 6], [0x7a, 0xaf])
    soll('Wandler mit Auslöser, erst Freigabe', c, /Auslöser/, [0x7a, 0xaf], [0x7b, 6])
    soll('Timer gemeinsam anhalten', c, /GTCCR/, [0x43, 0x81])
  }
  soll('Komparator nur gelesen', 'atmega328p', /Analogkomparator \(ACSR\)/, { lies: 0x50 })
  soll('Komparator', 'attiny85', /Analogkomparator \(ACSR\)/, [0x28, 0x0b])
  soll('Input Capture von Timer 4', 'atmega2560', /Input Capture von Timer 4/, [0x72, 0x20])
  soll('Timer 2 am Uhrenquarz', 'atmega328p', /ASSR/, [0xb6, 0x20])
  soll('Oszillator verstimmt', 'atmega328p', /OSCCAL/, [0x66, 0x70])
  soll('externer Speicher', 'atmega2560', /XMCRA/, [0x74, 0x80])
  soll('unbekannte Adresse', 'atmega328p', /0xd3/i, [0xd3, 5])
  soll('SPI als Slave', 'atmega328p', /SPI/, [0x4c, 0x40])
  { // Funktion, die sich selbst aufruft (RCALL auf die eigene Adresse): Der Hinweis kommt beim Überlauf, bevor überschriebene Register das Programm entgleisen lassen
    const l = lauf(io => new AvrKern({ art: 'avr', chip: 'atmega328p', takt: 16e6, flash: new Uint8Array(Uint16Array.of(0xef0f, 0xbf0d, 0xe008, 0xbf0e, 0xdfff).buffer) }, io), 5e-3); ok(l.log.length === 1 && /Stapel ist aus dem Arbeitsspeicher/.test(l.log[0]), `endlose Rekursion: ${l.log.join(' | ')}`)
  }
  // Üblicher Startcode und Stromsparen: keine Meldung
  const still: [string, AvrChip, Schritt[]][] = [
    ['Komparator und Module aus, Eingangspuffer aus', 'atmega328p', [[0x50, 0x80], [0x64, 0xef], [0x7e, 0x3f], [0x7f, 3], [0x7a, 0]]],
    ['Startcode der Arduino-Umgebung', 'atmega328p', [[0x5f, 0], [0x5e, 8], [0x5d, 0xff], [0x44, 3], [0x45, 3], [0x6e, 1], [0x81, 0], [0x81, 3], [0x80, 1], [0xb1, 4], [0xb0, 1], [0x7a, 0x87], [0xc1, 0], [0x7b, 0]]],
    ['alle Timer ohne Besonderheit', 'atmega2560', [[0x91, 3], [0xa1, 3], [0x121, 3], [0x70, 1], [0x6f, 7], [0x36, 0x2f], [0x3e, 1], [0x5b, 0], [0x5c, 0], [0x10b, 1]]],
    ['Timer 4 mit Totzeit', 'atmega32u4', [[0xbf, 0], [0xbe, 0], [0xc0, 0x42], [0xc1, 0x40], [0xc2, 0], [0xc4, 0], [0xd4, 0x55], [0x52, 4], [0x49, 2]]],
    ['USI, Timer und Watchdog', 'attiny85', [[0x2d, 0], [0x2e, 0x40], [0x41, 0x10], [0x41, 0], [0x55, 0], [0x5b, 0], [0x35, 0], [0x28, 0x80], [0x40, 3], [0x4c, 0], [0x43, 0], [0x31, 1]]]
  ]
  for (const [was, c, s] of still) { const x = m(c, ...s); ok(!x.length, `${AVR_CHIPS[c].name}, ${was}: keine Meldung ${x.join(' | ')}`) }
}
{
  const m = (...l: [number, number][]) => lauf(io => new RpKern(pico([[RESETS, 0], ...l]), io), 1e-4, 3.3, TARGETS.rp2040), meldet = (l: Lauf) => l.log.filter(s => /nicht nachgebildet/i.test(s))
  const soll = (was: string, re: RegExp, ...l: [number, number][]) => { const r = m(...l), x = meldet(r); ok(x.length === 1 && re.test(x[0]), `RP2040, ${was}: ${x.join(' | ') || 'keine Meldung'} ${r.k.error}`) }
  soll('Kernspannung ändern', /Spannungsregler/, [0x40064000, 0xf1])
  soll('Ringoszillator verstellen', /Ringoszillator/, [0x40060004, 0x96960000])
  const x = m([0x40064000, 0xb1], [0x40060000, 0xd1eaa0], [0x4001800c, 5]); ok(!meldet(x).length, `RP2040, übliche Werte von Spannungsregler und Ringoszillator: keine Meldung ${meldet(x).join(' | ')}`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nPhase und Lücken der Firmware: alles in Ordnung')
if (failed) process.exitCode = 1
