//! f64x2-Hilfstyp für die Löser: jede Spur rechnet genau wie eine einzelne f64-Operation (kein verschmolzenes
//! Multiplizieren-Addieren), so bleiben die Ergebnisse bitgleich mit TypeScript.

/// Zwei f64 in einem Register; ohne WebAssembly (Rechnen auf dem Entwicklungsrechner) zwei Einzelwerte.
#[cfg(target_arch = "wasm32")]
mod f2 {
    use core::arch::wasm32::*;
    #[derive(Clone, Copy)]
    pub struct F2(v128);
    impl F2 {
        #[inline(always)] pub fn new(a: f64, b: f64) -> F2 { F2(f64x2(a, b)) }
        #[inline(always)] pub fn ld(s: &[f64], i: usize) -> F2 { F2(f64x2(s[i], s[i + 1])) }
        #[inline(always)] pub fn lo(self) -> f64 { f64x2_extract_lane::<0>(self.0) }
        #[inline(always)] pub fn hi(self) -> f64 { f64x2_extract_lane::<1>(self.0) }
        #[inline(always)] pub fn sqrt(self) -> F2 { F2(f64x2_sqrt(self.0)) }
        #[inline(always)] pub fn ceil(self) -> F2 { F2(f64x2_ceil(self.0)) }
        #[inline(always)] pub fn floor(self) -> F2 { F2(f64x2_floor(self.0)) }
    }
    impl core::ops::Add for F2 { type Output = F2; #[inline(always)] fn add(self, o: F2) -> F2 { F2(f64x2_add(self.0, o.0)) } }
    impl core::ops::Sub for F2 { type Output = F2; #[inline(always)] fn sub(self, o: F2) -> F2 { F2(f64x2_sub(self.0, o.0)) } }
    impl core::ops::Mul for F2 { type Output = F2; #[inline(always)] fn mul(self, o: F2) -> F2 { F2(f64x2_mul(self.0, o.0)) } }
    impl core::ops::Div for F2 { type Output = F2; #[inline(always)] fn div(self, o: F2) -> F2 { F2(f64x2_div(self.0, o.0)) } }
}
#[cfg(not(target_arch = "wasm32"))]
mod f2 {
    #[derive(Clone, Copy)]
    pub struct F2(f64, f64);
    impl F2 {
        #[inline(always)] pub fn new(a: f64, b: f64) -> F2 { F2(a, b) }
        #[inline(always)] pub fn ld(s: &[f64], i: usize) -> F2 { F2(s[i], s[i + 1]) }
        #[inline(always)] pub fn lo(self) -> f64 { self.0 }
        #[inline(always)] pub fn hi(self) -> f64 { self.1 }
        #[inline(always)] pub fn sqrt(self) -> F2 { F2(self.0.sqrt(), self.1.sqrt()) }
        #[inline(always)] pub fn ceil(self) -> F2 { F2(self.0.ceil(), self.1.ceil()) }
        #[inline(always)] pub fn floor(self) -> F2 { F2(self.0.floor(), self.1.floor()) }
    }
    impl core::ops::Add for F2 { type Output = F2; fn add(self, o: F2) -> F2 { F2(self.0 + o.0, self.1 + o.1) } }
    impl core::ops::Sub for F2 { type Output = F2; fn sub(self, o: F2) -> F2 { F2(self.0 - o.0, self.1 - o.1) } }
    impl core::ops::Mul for F2 { type Output = F2; fn mul(self, o: F2) -> F2 { F2(self.0 * o.0, self.1 * o.1) } }
    impl core::ops::Div for F2 { type Output = F2; fn div(self, o: F2) -> F2 { F2(self.0 / o.0, self.1 / o.1) } }
}
pub use f2::F2;
/// Beide Spuren nach s[i], s[i+1] schreiben
#[inline(always)] pub fn st(v: F2, s: &mut [f64], i: usize) { s[i] = v.lo(); s[i + 1] = v.hi(); }
