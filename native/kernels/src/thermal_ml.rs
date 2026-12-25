//! ADI-Zeitschritt (Peaceman-Rachford) der Wärmesimulation mit M Ebenen – Gegenstück zu step() in src/core/thermal/adi.ts:
//! in jedem Halbschritt mit der Kopplung zwischen den Ebenen (z) implizit, längs jeder Linie ein Block-Thomas mit
//! M×M-Blöcken. Gleiche Rechenreihenfolge wie in TypeScript, also bitgenau dasselbe Ergebnis.
//!
//! Gewinn gegenüber TypeScript aus dem Speicherlayout: Je Halbschritt werden BL benachbarte Linien gemeinsam gelöst,
//! ihre Zwischenwerte liegen verschränkt – der y-Halbschritt läuft so Zeile für Zeile durch den Speicher, und die
//! voneinander unabhängigen Rekursionen überlappen sich im Prozessor. Jede Linie rechnet genau die Operationen der
//! TypeScript-Fassung (WebAssembly kennt kein verschmolzenes Multiplizieren-Addieren).

/// Linien je Block (gerade, für f64x2)
pub const BL: usize = 4;

/// Eine Linienrichtung: längs `along` (len Zellen, Nachbar im Abstand sl), quer `across` (lines Linien im Abstand sb)
struct Dir<'a> { len: usize, lines: usize, sl: usize, sb: usize, along: &'a [f64], across: &'a [f64] }
/// Je Zelle: Wärmekapazität, Quelle, Umriss, Leitwert zur Luft, Leitwert zur nächsten Ebene; r = 2/dt
pub struct Cells<'a> { pub n: usize, pub r: f64, pub ta: f64, pub cap: &'a [f64], pub q: &'a [f64], pub inside: &'a [u8], pub hh: &'a [f64], pub gz: &'a [f64] }

macro_rules! g { ($s:expr, $i:expr) => {{ let i = $i; debug_assert!(i < $s.len()); unsafe { *$s.get_unchecked(i) } }} }

/// Ein Zeitschritt mit m Ebenen (1 … 8; andere Werte ändern nichts)
#[allow(clippy::too_many_arguments)]
pub fn adi(m: usize, nx: usize, ny: usize, gx: &[f64], gy: &[f64], k: &Cells, t: &mut [f64], tn: &mut [f64], em: &mut [f64], ev: &mut [f64]) {
    let dx = Dir { len: nx, lines: ny, sl: 1, sb: nx, along: gx, across: gy };
    let dy = Dir { len: ny, lines: nx, sl: nx, sb: 1, along: gy, across: gx };
    match m {
        1 => run::<1, 1>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        2 => run::<2, 4>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        3 => run::<3, 9>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        4 => run::<4, 16>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        5 => run::<5, 25>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        6 => run::<6, 36>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        7 => run::<7, 49>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        8 => run::<8, 64>(&dx, &dy, k, nx, ny, t, tn, em, ev),
        _ => {}
    }
}

#[allow(clippy::too_many_arguments)]
fn run<const M: usize, const MM: usize>(dx: &Dir, dy: &Dir, k: &Cells, nx: usize, ny: usize, t: &mut [f64], tn: &mut [f64], em: &mut [f64], ev: &mut [f64]) {
    // Halbschritt 1: x und z implizit (Zeilen), T → Tn
    let mut j0 = 0;
    while j0 + BL <= ny { sweep::<M, MM, BL>(dx, k, j0, t, tn, em, ev); j0 += BL; }
    while j0 < ny { sweep::<M, MM, 1>(dx, k, j0, t, tn, em, ev); j0 += 1; }
    // Halbschritt 2: y und z implizit (Spalten), Tn → T
    let mut i0 = 0;
    while i0 + BL <= nx { sweep::<M, MM, BL>(dy, k, i0, tn, t, em, ev); i0 += BL; }
    while i0 < nx { sweep::<M, MM, 1>(dy, k, i0, tn, t, em, ev); i0 += 1; }
}

/// Zahl je Spur: f64 (eine Linie) oder F2 (zwei Linien, jede Spur rechnet wie f64)
trait Lane: Copy + core::ops::Add<Output = Self> + core::ops::Sub<Output = Self> + core::ops::Mul<Output = Self> + core::ops::Div<Output = Self> {
    fn ld(s: &[f64], i: usize) -> Self;
    fn st(self, s: &mut [f64], i: usize);
    fn one() -> Self;
}
impl Lane for f64 {
    #[inline(always)] fn ld(s: &[f64], i: usize) -> f64 { g!(s, i) }
    #[inline(always)] fn st(self, s: &mut [f64], i: usize) { debug_assert!(i < s.len()); unsafe { *s.get_unchecked_mut(i) = self } }
    #[inline(always)] fn one() -> f64 { 1.0 }
}
impl Lane for F2 {
    #[inline(always)] fn ld(s: &[f64], i: usize) -> F2 { F2::ld(s, i) }
    #[inline(always)] fn st(self, s: &mut [f64], i: usize) { st(self, s, i) }
    #[inline(always)] fn one() -> F2 { F2::new(1.0, 1.0) }
}
use crate::simd::{F2, st};

/// Vorwärtsschritt des Block-Thomas an Position p für die Spuren ab Linie h. Eingaben verschränkt (Index ·L + Linie):
/// co = [a(M) c(M) D(M·M) d(M)]; Ausgaben em[(p·MM + e)·L + b], ev[(p·M + l)·L + b].
#[inline(always)]
fn forward<T: Lane, const M: usize, const MM: usize, const L: usize>(p: usize, h: usize, co: &[f64], em: &mut [f64], ev: &mut [f64]) {
    let mm = MM;
    let at = |k: usize| k * L + h;
    let mut gm = [zf::<T>(); MM]; let mut rv = [zf::<T>(); M];
    for e in 0..mm { gm[e] = T::ld(co, at(2 * M + e)); }
    for l in 0..M { rv[l] = T::ld(co, at(2 * M + mm + l)); }
    if p > 0 {
        let qm = (p - 1) * mm; let qv = (p - 1) * M;
        for l in 0..M {
            let al = T::ld(co, at(l));
            for kk in 0..M { gm[l * M + kk] = gm[l * M + kk] - al * T::ld(em, (qm + l * M + kk) * L + h); }
            rv[l] = rv[l] - al * T::ld(ev, (qv + l) * L + h);
        }
    }
    let mut pv = [T::one(); M];
    for kk in 0..M {
        let ip = T::one() / gm[kk * M + kk]; pv[kk] = ip;
        for i in kk + 1..M { let f = gm[i * M + kk] * ip; gm[i * M + kk] = f; for j in kk + 1..M { gm[i * M + j] = gm[i * M + j] - f * gm[kk * M + j]; } }
    }
    for col in 0..=M {
        let mut y = [zf::<T>(); M];
        for i in 0..M { y[i] = if col < M { if i == col { T::ld(co, at(M + col)) } else { zf::<T>() } } else { rv[i] }; }
        for i in 1..M { for kk in 0..i { y[i] = y[i] - gm[i * M + kk] * y[kk]; } }
        for i in (0..M).rev() { for kk in i + 1..M { y[i] = y[i] - gm[i * M + kk] * y[kk]; } y[i] = y[i] * pv[i]; }
        if col < M { for i in 0..M { y[i].st(em, (p * mm + i * M + col) * L + h); } } else { for i in 0..M { y[i].st(ev, (p * M + i) * L + h); } }
    }
}
/// echte Null je Spur (+0.0)
#[inline(always)] fn zf<T: Lane>() -> T { T::ld(&[0.0, 0.0], 0) }

/// Löst die Linien q0 … q0+L−1 einer Richtung gemeinsam: Koeffizienten wie in TypeScript, dann Block-Thomas.
#[inline(always)]
fn sweep<const M: usize, const MM: usize, const L: usize>(d: &Dir, k: &Cells, q0: usize, src: &[f64], dst: &mut [f64], em: &mut [f64], ev: &mut [f64]) {
    let (len, sl, sb, n) = (d.len, d.sl, d.sb, k.n);
    let mm = MM;
    // Koeffizienten einer Position für alle L Linien, verschränkt: [a(M) c(M) D(M·M) d(M)] je ·L + b
    let mut co = [0.0f64; (8 + 8 + 64 + 8) * BL];
    for p in 0..len {
        for b in 0..L {
            let qq = q0 + b; let c = p * sl + qq * sb;
            let at = |e: usize| e * L + b;
            for e in 0..mm { co[at(2 * M + e)] = 0.0; }
            if g!(k.inside, c) == 0 {
                for l in 0..M { co[at(l)] = 0.0; co[at(M + l)] = 0.0; co[at(2 * M + l * M + l)] = 1.0; co[at(2 * M + mm + l)] = k.ta; }
                continue;
            }
            for f in 0..M {
                let fc = f * n + c;
                let gl = if p > 0 { g!(d.along, fc - sl) } else { 0.0 }; let gr = if p + 1 < len { g!(d.along, fc) } else { 0.0 };
                let gu = if qq > 0 { g!(d.across, fc - sb) } else { 0.0 }; let gd = if qq + 1 < d.lines { g!(d.across, fc) } else { 0.0 };
                let zu = if f > 0 { g!(k.gz, (f - 1) * n + c) } else { 0.0 };
                let zd = if f < M - 1 { g!(k.gz, f * n + c) } else { 0.0 };
                co[at(f)] = -gl; co[at(M + f)] = -gr;
                let cr = g!(k.cap, fc) * k.r;
                let mut bv = cr + gl + gr + g!(k.hh, fc);
                bv += zu; bv += zd;
                co[at(2 * M + f * M + f)] = bv;
                if f > 0 { co[at(2 * M + f * M + f - 1)] = -zu; }
                if f < M - 1 { co[at(2 * M + f * M + f + 1)] = -zd; }
                let tc = g!(src, fc);
                co[at(2 * M + mm + f)] = cr * tc + (if gu != 0.0 { gu * (g!(src, fc - sb) - tc) } else { 0.0 }) + (if gd != 0.0 { gd * (g!(src, fc + sb) - tc) } else { 0.0 })
                    + g!(k.q, fc) + g!(k.hh, fc) * k.ta;
            }
        }
        if L == 1 { forward::<f64, M, MM, L>(p, 0, &co, em, ev); }
        else { let mut h = 0; while h < L { forward::<F2, M, MM, L>(p, h, &co, em, ev); h += 2; } }
    }
    // Rückwärts
    for p in (0..len.saturating_sub(1)).rev() {
        let bm = p * mm; let bv = p * M; let nv = bv + M;
        if L == 1 {
            for l in 0..M { let mut v = g!(ev, bv + l); for kk in 0..M { v = v - g!(em, bm + l * M + kk) * g!(ev, nv + kk); } ev[bv + l] = v; }
        } else {
            let mut h = 0;
            while h < L {
                for l in 0..M {
                    let mut v = F2::ld(ev, (bv + l) * L + h);
                    for kk in 0..M { v = v - F2::ld(em, (bm + l * M + kk) * L + h) * F2::ld(ev, (nv + kk) * L + h); }
                    st(v, ev, (bv + l) * L + h);
                }
                h += 2;
            }
        }
    }
    for p in 0..len { for f in 0..M { for b in 0..L { dst[f * n + p * sl + (q0 + b) * sb] = ev[(p * M + f) * L + b]; } } }
}
