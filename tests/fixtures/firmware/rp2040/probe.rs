// Probeprogramme für den RP2040-Kern, ohne fremden Startcode und ohne Bibliothek. Übersetzt wird mit rustc für thumbv6m (../bauen-rp2040.mjs);
// --cfg wählt das Programm. Der erste Teil ersetzt, was sonst die Bibliothek „core" mitbringt.
#![no_core]
#![no_std]
#![no_main]
#![feature(no_core, lang_items, rustc_attrs, intrinsics, auto_traits)]
#![allow(internal_features, dead_code, static_mut_refs, unused_features, non_snake_case, unexpected_cfgs)]
#[lang = "pointee_sized"] pub trait PointeeSized {}
#[lang = "meta_sized"] pub trait MetaSized: PointeeSized {}
#[lang = "sized"] pub trait Sized: MetaSized {}
#[lang = "legacy_receiver"] pub trait LegacyReceiver {} impl<T: PointeeSized> LegacyReceiver for &T {}
#[lang = "copy"] pub trait Copy {}
impl Copy for u8 {} impl Copy for u32 {} impl Copy for i32 {} impl Copy for bool {} impl Copy for f32 {} impl Copy for f64 {} impl Copy for usize {} impl<T: PointeeSized> Copy for *mut T {} impl<T: PointeeSized> Copy for *const T {} impl<T: PointeeSized> Copy for &T {}
#[lang = "sync"] pub trait Sync {} impl Sync for u32 {} impl<const N: usize> Sync for [u32; N] {}
#[lang = "freeze"] unsafe auto trait Freeze {}
macro_rules! op { ($l:literal $T:ident $f:ident $o:tt $($t:ty)*) => { #[lang = $l] pub trait $T<R = Self> { type Output; fn $f(self, r: R) -> Self::Output; } $(impl $T for $t { type Output = $t; #[inline(always)] fn $f(self, r: $t) -> $t { self $o r } })* } }
op!("add" Add add + u32 i32 usize f32 f64); op!("sub" Sub sub - u32 i32 usize f32 f64); op!("mul" Mul mul * u32 i32 f32 f64); op!("div" Div div / f32 f64);
op!("bitand" BitAnd bitand & u32); op!("bitor" BitOr bitor | u32); op!("bitxor" BitXor bitxor ^ u32); op!("shl" Shl shl << u32); op!("shr" Shr shr >> u32);
#[lang = "drop_glue"] unsafe fn drop_glue<T: PointeeSized>(_x: *mut T) {}
#[lang = "not"] pub trait Not { type Output; fn not(self) -> Self::Output; } impl Not for u32 { type Output = u32; #[inline(always)] fn not(self) -> u32 { !self } } impl Not for bool { type Output = bool; #[inline(always)] fn not(self) -> bool { !self } }
#[lang = "neg"] pub trait Neg { type Output; fn neg(self) -> Self::Output; } impl Neg for f32 { type Output = f32; #[inline(always)] fn neg(self) -> f32 { -self } }
#[lang = "eq"] pub trait PartialEq<R: PointeeSized = Self>: PointeeSized { fn eq(&self, r: &R) -> bool; fn ne(&self, r: &R) -> bool; }
#[lang = "partial_ord"] pub trait PartialOrd<R: PointeeSized = Self>: PartialEq<R> { fn lt(&self, r: &R) -> bool; fn le(&self, r: &R) -> bool; fn gt(&self, r: &R) -> bool; fn ge(&self, r: &R) -> bool; }
macro_rules! cmp { ($($t:ty)*) => { $(impl PartialEq for $t { #[inline(always)] fn eq(&self, r: &$t) -> bool { *self == *r } #[inline(always)] fn ne(&self, r: &$t) -> bool { *self != *r } }
  impl PartialOrd for $t { #[inline(always)] fn lt(&self, r: &$t) -> bool { *self < *r } #[inline(always)] fn le(&self, r: &$t) -> bool { *self <= *r } #[inline(always)] fn gt(&self, r: &$t) -> bool { *self > *r } #[inline(always)] fn ge(&self, r: &$t) -> bool { *self >= *r } })* } }
cmp!(u8 u32 i32 bool);
#[rustc_intrinsic] pub unsafe fn volatile_load<T>(p: *const T) -> T;
#[rustc_intrinsic] pub unsafe fn volatile_store<T>(p: *mut T, v: T);
#[rustc_builtin_macro] macro_rules! global_asm { () => {} }

global_asm!(r#"
.syntax unified
.cpu cortex-m0plus
.section .vektoren,"a"
.word 0x20042000
.word anfang
.rept 9
.word haenger
.endr
.word haenger, haenger, haenger, haenger, haenger
.word uhr_irq
.rept 12
.word haenger
.endr
.word pin_irq
.rept 18
.word haenger
.endr
.text
.thumb_func
haenger: bkpt #1
.global warte
.thumb_func
warte: wfi
 bx lr
.global frei
.thumb_func
frei: cpsie i
 bx lr
@ Funktion im Bootrom über die beiden Buchstaben suchen, wie im Datenblatt beschrieben
.global rom_suche
.thumb_func
rom_suche:
 push {{r4, lr}}
 movs r2, #0
 mov r3, r0
 ldrh r0, [r2, r1]
 mov r1, r3
 ldrh r3, [r2, #0x18]
 blx r3
 pop {{r4, pc}}
@ Aufruf mit bis zu vier Werten; Ergebnis r0 bis r3 an die Adresse
.global ruf
.thumb_func
ruf:
 push {{r4, r5, lr}}
 mov r4, r0
 mov r5, r1
 ldm r1!, {{r0, r2, r3}}
 ldr r1, [r1]
 push {{r1}}
 mov r1, r2
 mov r2, r3
 pop {{r3}}
 blx r4
 stm r5!, {{r0, r1, r2, r3}}
 pop {{r4, r5, pc}}
@ Gleitkomma des Übersetzers über die Tabelle im Bootrom
.macro fliess name, ab
.global \name
.thumb_func
\name:
 push {{r3, r4}}
 ldr r3, =TAB_F
 ldr r3, [r3]
 ldr r3, [r3, #\ab]
 mov r12, r3
 pop {{r3, r4}}
 bx r12
.endm
fliess __aeabi_fadd, 0x00
fliess __aeabi_fsub, 0x04
fliess __aeabi_fmul, 0x08
fliess __aeabi_fdiv, 0x0c
fliess __aeabi_f2iz, 0x1c
fliess __aeabi_ui2f, 0x34
fliess __aeabi_i2f, 0x2c
.global __aeabi_unwind_cpp_pr0
__aeabi_unwind_cpp_pr0:
.pool
"#);
extern "C" { fn warte(); fn frei(); fn rom_suche(code: u32, tabelle: u32) -> u32; fn ruf(f: u32, r: *mut u32); fn __aeabi_f2iz(x: f32) -> i32; }
#[no_mangle] static mut TAB_F: u32 = 0;

#[inline(always)] fn r(a: u32) -> u32 { unsafe { volatile_load(a as *const u32) } }
#[inline(always)] fn w(a: u32, v: u32) { unsafe { volatile_store(a as *mut u32, v) } }

// ---------- Aufbau wie in üblichen Startdateien ----------
const SIO: u32 = 0xd000_0000; const IO: u32 = 0x4001_4000; const PAD: u32 = 0x4001_c000; const UHR: u32 = 0x4005_4000; const PWM: u32 = 0x4005_0000; const ADC: u32 = 0x4004_c000; const UART: u32 = 0x4003_4000;
fn takt() {
  w(0x4000_f000, 0x01ff_ffff); while r(0x4000_c008) & 0x01ff_ffff != 0x01ff_ffff {}   // alles aus dem Reset
  w(0x4002_4000, 0xfab_aa0); while r(0x4002_4004) >> 31 == 0 {}                         // Quarz
  w(0x4002_8000, 1); w(0x4002_8008, 125); w(0x4002_b004, 0x21); while r(0x4002_8000) >> 31 == 0 {} w(0x4002_800c, 6 << 16 | 2 << 12); w(0x4002_b004, 8) // 12 MHz · 125 / 6 / 2
  ; w(0x4000_8030, 2); w(0x4000_803c, 0); w(0x4000_803c, 1); while r(0x4000_8044) != 2 {}  // clk_ref = Quarz, clk_sys = PLL
  w(0x4000_8048, 1 << 11);                                                                 // clk_peri an
  w(0x4005_802c, 12 | 1 << 9);                                                             // 1 µs für den Zeitgeber
}
fn micros() -> u32 { r(UHR + 0x28) }
/// Durch 1000 mit dem Rechenwerk des SIO-Blocks
fn durch(a: u32, b: u32) -> u32 { w(SIO + 0x60, a); w(SIO + 0x64, b); while r(SIO + 0x78) & 1 == 0 {} r(SIO + 0x70) }
fn millis() -> u32 { durch(micros(), 1000) }
static mut GEWECKT: u32 = 0;
#[no_mangle] extern "C" fn uhr_irq() { w(UHR + 0x34, 1); unsafe { volatile_store(&raw mut GEWECKT, 1) } }
/// Schläft, bis Wecker 0 klingelt
fn delay(ms: u32) {
  unsafe { volatile_store(&raw mut GEWECKT, 0); w(UHR + 0x38, 1); w(0xe000_e100, 1); w(UHR + 0x10, micros() + ms * 1000); while volatile_load(&raw const GEWECKT) == 0 { warte() } }
}
fn funktion(p: u32, f: u32) { w(PAD + 4 + 4 * p, r(PAD + 4 + 4 * p) & !0x80 | 0x40); w(IO + 4 + 8 * p, f) }
fn ausgang(p: u32) { w(SIO + 0x18, 1 << p); w(SIO + 0x24, 1 << p); funktion(p, 5) }
fn eingang_hoch(p: u32) { w(SIO + 0x28, 1 << p); w(PAD + 4 + 4 * p, 0x4a); funktion(p, 5) }
fn setze(p: u32, an: bool) { if an { w(SIO + 0x14, 1 << p) } else { w(SIO + 0x18, 1 << p) } }
fn lies(p: u32) -> bool { r(SIO + 4) >> p & 1 != 0 }
fn seriell(baud: u32) { let t = durch(125_000_000 * 4, baud); w(UART + 0x24, t >> 6); w(UART + 0x28, t & 63); w(UART + 0x2c, 0x70); w(UART + 0x30, 0x301); funktion(0, 2); funktion(1, 2) }
fn zeichen(c: u32) { while r(UART + 0x18) & 0x20 != 0 {} w(UART, c) }
fn zahl(n: u32) { let mut t = 1_000_000_000; let mut da = false; let mut n = n; while t != 0 { let q = durch(n, t); if q != 0 || da || t == 1 { zeichen(48 + q); da = true } n = n - q * t; t = durch(t, 10) } }
fn zeile() { zeichen(13); zeichen(10) }
fn hex(n: u32) { let mut i = 32; while i != 0 { i = i - 4; let z = n >> i & 15; zeichen(if z < 10 { 48 + z } else { 87 + z }) } }

#[cfg(not(pinirq))] #[no_mangle] extern "C" fn pin_irq() {}
#[no_mangle] extern "C" fn anfang() -> ! { unsafe { TAB_F = rom_suche(0x4653, 0x16) } takt(); los(); loop {} }

// ---------- Dieselben Abläufe wie in sketche/ ----------
#[cfg(blinken)] fn los() {
  ausgang(5); ausgang(6); seriell(9600);
  let mut letzte = 0; let mut an = false;
  loop {
    setze(5, true); delay(10); setze(5, false); delay(15);
    if millis() - letzte >= 40 { letzte = millis(); an = !an; setze(6, an) }
  }
}
#[cfg(dimmer)] fn los() {
  seriell(115200);
  w(ADC, 1); while r(ADC) & 0x100 == 0 {} w(PAD + 4 + 4 * 26, 0x80); w(IO + 4 + 8 * 26, 31);
  loop {
    w(ADC, 5); while r(ADC) & 0x100 == 0 {}
    let tastgrad = durch((r(ADC + 4) >> 2) * 255, 1023);
    // Pin 9: Block 4, Kanal B; 125 MHz / 2 / 62500 = 1 kHz
    w(PWM + 0x50 + 4, 2 << 4); w(PWM + 0x50 + 0x10, 62499); w(PWM + 0x50 + 0xc, durch(tastgrad * 62500, 255) << 16); funktion(9, 4); w(PWM + 0x50, 1);
    zahl(tastgrad); zeile(); delay(5);
  }
}
#[cfg(taster)] fn los() {
  eingang_hoch(2); ausgang(7); ausgang(8);
  let mut ruhe = true; let mut stand = true; let mut seit = 0; let mut ein = false;
  loop {
    let jetzt = lies(2);
    setze(8, !jetzt);
    if jetzt != stand { stand = jetzt; seit = millis() }
    if stand != ruhe && millis() - seit > 5 { ruhe = stand; if !ruhe { ein = !ein; setze(7, ein) } }
  }
}
// ---------- Was nur dieser Controller hat ----------
/// Pin-Interrupt schaltet einen Ausgang ab, während der Prozessor schläft
#[cfg(pinirq)] #[no_mangle] extern "C" fn pin_irq() { w(SIO + 0x18, 1 << 7); w(IO + 0xf0, 0xf << 8) }
#[cfg(pinirq)] fn los() { eingang_hoch(2); ausgang(7); setze(7, true); w(IO + 0x100, 4 << 8); w(0xe000_e100, 1 << 13); loop { unsafe { warte() } } }
/// PIO: Rechteck an Pin 3 mit 10 von 40 Takten bei Teiler 12,5 (250 kHz, 25 %); dazu Werte über DMA an eine zweite Maschine
#[cfg(pio)] static BITS: [u32; 4] = [0xa5a5_a5a5, 0xffff_0000, 0x0f0f_0f0f, 0x1234_5678];
#[cfg(pio)] fn los() {
  let p = 0x5020_0000;
  w(p + 0x48, 0xe901); w(p + 0x4c, 0xe000 | 28 << 8); w(p + 0x50, 0);               // set pins,1 [9]; set pins,0 [28]; jmp 0
  w(p + 0x54, 0x6001 | 7 << 8);                                                       // out pins,1 [7]
  w(p + 0xc8, 12 << 16 | 128 << 8); w(p + 0xdc, 1 << 26 | 3 << 5); w(p + 0xcc, 2 << 12); w(p + 0xd8, 0xe081); // Maschine 0
  w(p + 0xe0, 125 << 16); w(p + 0xf4, 1 << 20 | 4); w(p + 0xe4, 3 << 12 | 3 << 7); w(p + 0xe8, 1 << 17); // Maschine 1: 1 MHz, 8 Takte je Bit
  w(p + 0xf4, 1 << 26 | 4 << 5); w(p + 0xf0, 0xe081); w(p + 0xf4, 1 << 20 | 4); w(p + 0xf0, 3);
  funktion(3, 6); funktion(4, 6);
  w(p, 3);
  w(0x5000_0000, &raw const BITS as *const u32 as u32); w(0x5000_0004, p + 0x14); w(0x5000_0008, 4); w(0x5000_000c, 1 | 2 << 2 | 1 << 4 | 0 << 11 | 1 << 15);
}
/// Watchdog: startet zweimal neu, zählt im Merker mit
#[cfg(hund)] fn los() { ausgang(5); let n = r(0x4005_800c); w(0x4005_800c, n + 1); seriell(115200); zahl(n); zeile(); if n < 2 { setze(5, true); w(0x4005_8004, 6000); w(0x4005_a000, 1 << 30) } loop { unsafe { warte() } } }
/// Bootrom: Funktionen aufrufen, die ersten beiden Ergebnisse als Hexzahlen ausgeben. Ein Eintrag: Art (0 Funktion, 1 einfach, 2 doppelt), Kennung oder Abstand, vier Werte
#[cfg(rom)] static mut REG: [u32; 4] = [0, 0, 0, 0];
#[cfg(rom)] static LISTE: [u32; 144] = [
  0, 0x3350, 0xf00f_0001, 0, 0, 0,   0, 0x3352, 0x8000_0002, 0, 0, 0,   0, 0x334c, 0x0001_0000, 0, 0, 0,   0, 0x334c, 0, 0, 0, 0,   0, 0x3354, 0x0001_0000, 0, 0, 0,   0, 0x3354, 0, 0, 0, 0,
  1, 0x00, 0x3f80_0000, 0x3380_0000, 0, 0,   1, 0x0c, 0x3f80_0000, 0x4040_0000, 0, 0,   1, 0x0c, 0, 0, 0, 0,   1, 0x18, 0xbf80_0000, 0, 0, 0,   1, 0x1c, 0xbfc0_0000, 0, 0, 0,   1, 0x1c, 0x5000_0000, 0, 0, 0,
  1, 0x20, 0x3f00_0000, 16, 0, 0,   1, 0x24, 0xbf80_0000, 0, 0, 0,   1, 0x30, 0xffff_8000, 16, 0, 0,   1, 0x48, 0x3f80_0000, 0, 0, 0,   1, 0x5c, 0x0000_0001, 0x0100_0001, 0, 0,   1, 0x7c, 0x3f00_0000, 0, 0, 0,
  2, 0x00, 0, 0x3ff0_0000, 0, 0x4000_0000,   2, 0x0c, 0, 0x3ff0_0000, 0, 0x4008_0000,   2, 0x20, 0, 0x3fe0_0000, 16, 0,   2, 0x5c, 0xffff_ffff, 0xffff_ffff, 0, 0,   2, 0x7c, 0, 0x3ff8_0000, 0, 0,   1, 0x00, 0x0000_0001, 0x0000_0001, 0, 0];
#[cfg(rom)] fn los() {
  seriell(921600);
  let l = &raw const LISTE as *const u32 as u32; let q = &raw mut REG as *mut u32 as u32; let mut i = 0;
  while i < 24 {
    let e = l + i * 24; let art = r(e); let k = r(e + 4);
    let f = unsafe { if art == 0 { rom_suche(k, 0x14) } else if art == 1 { r(rom_suche(0x4653, 0x16) + k) } else { r(rom_suche(0x4453, 0x16) + k) } };
    w(q, r(e + 8)); w(q + 4, r(e + 12)); w(q + 8, r(e + 16)); w(q + 12, r(e + 20));
    unsafe { ruf(f, q as *mut u32) }
    hex(r(q)); zeichen(32); hex(r(q + 4)); zeile(); i = i + 1;
  }
}
/// Gleitkomma aus dem Übersetzer: Sinusreihe, Ergebnis mal eine Million
#[cfg(fliess)] fn los() {
  seriell(921600);
  let mut k = 0;
  while k < 4 {
    let x = (k as f32) * 0.5; let q = x * x;
    let y = x * (1.0 - q / 6.0 * (1.0 - q / 20.0 * (1.0 - q / 42.0 * (1.0 - q / 72.0))));
    zahl(unsafe { __aeabi_f2iz(y * 1_000_000.0) } as u32); zeile(); k = k + 1;
  }
}
/// Fehler, an denen der echte Controller stehen bleibt
#[cfg(absturz)] fn los() { ausgang(5); setze(5, true); delay(2); w(0x3000_0000, 1); setze(5, false) }
#[cfg(kern2)] fn los() { w(SIO + 0x54, 0) }
