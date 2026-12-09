//! Wärmesimulation mit Feldern je Außenseite (und Innenlagen) – Gegenstück zu den Zeitschritten von `simulateLayers`
//! (src/core/thermal/solver.ts): Wärmeübergang an beiden Außenseiten, ADI-Zeitschritt (Peaceman-Rachford) in der Ebene,
//! in jedem Halbschritt mit der Kopplung zwischen den Feldern (z) implizit – längs jeder Linie ein Block-Thomas mit
//! M×M-Blöcken (M = 2 oder 3 Felder). Gleiche Rechenreihenfolge wie in TypeScript, also bitgenau dasselbe Ergebnis.
//!
//! Gewinn gegenüber TypeScript aus dem Speicherlayout: Je Halbschritt werden BL benachbarte Linien gemeinsam gelöst,
//! ihre Zwischenwerte liegen verschränkt – der y-Halbschritt läuft so Zeile für Zeile durch den Speicher, und die
//! voneinander unabhängigen Rekursionen überlappen sich im Prozessor. Jede Linie rechnet genau die Operationen der
//! TypeScript-Fassung (WebAssembly kennt kein verschmolzenes Multiplizieren-Addieren).

use std::cell::RefCell;

#[derive(Default)]
struct Ml {
    nx: usize,
    ny: usize,
    m: usize,
    /// 0 gx, 1 gy, 2 C, 3 Q, 4 Gx, 5 T (je m·n), 6 aSide (2·n), 7 gz ((m−1)·n)
    f: [Vec<f64>; 8],
    inside: Vec<u8>,
    tn: Vec<f64>,
    hh: Vec<f64>,
    prev: Vec<f64>,
    /// Block-Thomas: Matrizen E (je Position und Linie m·m) und Vektoren e (m)
    em: Vec<f64>,
    ev: Vec<f64>,
    ta: f64,
    tak: f64,
    l: f64,
    nat_c: f64,
    h_forced: f64,
    conv: f64,
    eps_sigma: f64,
    a: f64,
    forced: bool,
    h_sum: f64,
    h_cnt: f64,
    dt: f64,
}
thread_local! { static ML: RefCell<Ml> = RefCell::new(Ml::default()); }

/// Linien je Block (gerade, für f64x2)
const BL: usize = 4;

#[inline] fn jmax(a: f64, b: f64) -> f64 { if a > b { a } else { b } }
#[inline] fn jmin(a: f64, b: f64) -> f64 { if a < b { a } else { b } }

/// Puffer für ein Raster nx·ny mit m Feldern (2 oder 3) bereitstellen
#[unsafe(no_mangle)]
pub extern "C" fn tl_prep(nx: u32, ny: u32, m: u32) {
    ML.with(|t| {
        let mut t = t.borrow_mut();
        let t = &mut *t;
        let (nx, ny, m) = (nx as usize, ny as usize, m as usize);
        let n = nx * ny;
        t.nx = nx; t.ny = ny; t.m = m;
        for k in 0..6 { t.f[k].clear(); t.f[k].resize(m * n, 0.0); }
        t.f[6].clear(); t.f[6].resize(2 * n, 0.0);
        t.f[7].clear(); t.f[7].resize((m - 1).max(1) * n, 0.0);
        t.inside.clear(); t.inside.resize(n, 0);
        for v in [&mut t.tn, &mut t.hh, &mut t.prev] { v.clear(); v.resize(m * n, 0.0); }
        let len = nx.max(ny);
        t.em.clear(); t.em.resize(len * BL * m * m, 0.0);
        t.ev.clear(); t.ev.resize(len * BL * m, 0.0);
        t.h_sum = 0.0; t.h_cnt = 0.0; t.dt = 1.0;
    })
}
/// Zeiger: 0–7 f64 (gx gy C Q Gx T aSide gz), 8 inside (u8)
#[unsafe(no_mangle)]
pub extern "C" fn tl_ptr(k: u32) -> usize {
    ML.with(|t| {
        let mut t = t.borrow_mut();
        if k < 8 { t.f[k as usize].as_mut_ptr() as usize } else { t.inside.as_mut_ptr() as usize }
    })
}
/// Kenngrößen wie th_set
#[unsafe(no_mangle)]
pub extern "C" fn tl_set(ta: f64, tak: f64, l: f64, nat_c: f64, h_forced: f64, conv: f64, eps_sigma: f64, a: f64, forced: u32) {
    ML.with(|t| {
        let mut t = t.borrow_mut();
        t.ta = ta; t.tak = tak; t.l = l; t.nat_c = nat_c; t.h_forced = h_forced; t.conv = conv; t.eps_sigma = eps_sigma; t.a = a;
        t.forced = forced != 0;
    })
}
/// `count` Zeitschritte der Länge dt
#[unsafe(no_mangle)]
pub extern "C" fn tl_steps(count: u32, dt: f64) {
    ML.with(|t| { let mut t = t.borrow_mut(); for _ in 0..count { t.step(dt); } })
}
/// Stationärer Zustand wie th_steady
#[unsafe(no_mangle)]
pub extern "C" fn tl_steady(it0: u32) -> i32 {
    ML.with(|t| {
        let mut t = t.borrow_mut();
        let t = &mut *t;
        if it0 == 0 { t.dt = 1.0; }
        let mut it = it0;
        while it < 400 {
            t.prev.copy_from_slice(&t.f[5]);
            let dt = t.dt;
            t.step(dt);
            let mut d = 0.0f64;
            for (a, b) in t.f[5].iter().zip(t.prev.iter()) { let e = (a - b).abs(); if e > d { d = e; } }
            if t.dt >= 60.0 && d < 0.002 { return -1; }
            t.dt = jmin(t.dt * 1.25, 120.0);
            if it % 20 == 0 { return (it + 1) as i32; }
            it += 1;
        }
        -1
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn tl_hsum() -> f64 { ML.with(|t| t.borrow().h_sum) }
#[unsafe(no_mangle)]
pub extern "C" fn tl_hcnt() -> f64 { ML.with(|t| t.borrow().h_cnt) }

/// Eine Linienrichtung: längs `along` (Nachbar im Abstand sl), quer `across` (Abstand sb)
struct Dir<'a> { len: usize, sl: usize, sb: usize, along: &'a [f64], across: &'a [f64] }
struct Cells<'a> { n: usize, r: f64, ta: f64, cap: &'a [f64], q: &'a [f64], inside: &'a [u8], hh: &'a [f64], gz: &'a [f64] }

macro_rules! g { ($s:expr, $i:expr) => {{ let i = $i; debug_assert!(i < $s.len()); unsafe { *$s.get_unchecked(i) } }} }

impl Ml {
    fn update_h(&mut self) {
        let (ta, tak, l, nat_c, h_forced, conv, eps_sigma, a, forced) =
            (self.ta, self.tak, self.l, self.nat_c, self.h_forced, self.conv, self.eps_sigma, self.a, self.forced);
        let n = self.nx * self.ny;
        let m = self.m;
        let last = (m - 1) * n;
        let [_, _, _, _, gxx, t, a_side, _] = &self.f;
        let (inside, hh) = (&self.inside[..n], &mut self.hh[..m * n]);
        let mut h_sum = 0.0f64; let mut h_cnt = 0.0f64;
        for c in 0..n {
            if inside[c] == 0 { for f in 0..m { hh[f * n + c] = 0.0; } continue; }
            let mut h_top = 0.0f64; let mut h_bot = 0.0f64;
            for sd in 0..2 {
                let tv = t[if sd == 1 { last + c } else { c }];
                let d_t = jmax(0.5, tv - ta);
                let nt = nat_c * (d_t / l).sqrt().sqrt();
                let hc = (if forced { jmax(h_forced, nt) } else { nt }) * conv;
                let tk = tv + 273.15;
                let hr = eps_sigma * (tk * tk + tak * tak) * (tk + tak);
                if sd == 1 { h_bot = hc + hr; } else { h_top = hc + hr; }
            }
            for f in 1..m - 1 { hh[f * n + c] = gxx[f * n + c]; }
            hh[c] = h_top * a * a_side[c] + gxx[c];
            hh[last + c] = h_bot * a * a_side[n + c] + gxx[last + c];
            h_sum += h_top + h_bot; h_cnt += 1.0;
        }
        self.h_sum = h_sum; self.h_cnt = h_cnt;
    }

    fn step(&mut self, dt: f64) {
        let r = 2.0 / dt;
        self.update_h();
        let (nx, ny, m) = (self.nx, self.ny, self.m);
        let n = nx * ny;
        let [gx, gy, cap, q, _, t, _, gz] = &mut self.f;
        let cells = Cells { n, r, ta: self.ta, cap: &cap[..], q: &q[..], inside: &self.inside[..], hh: &self.hh[..], gz: &gz[..] };
        let tn = &mut self.tn[..];
        let (em, ev) = (&mut self.em[..], &mut self.ev[..]);
        let dx = Dir { len: nx, sl: 1, sb: nx, along: &gx[..], across: &gy[..] };
        let dy = Dir { len: ny, sl: nx, sb: 1, along: &gy[..], across: &gx[..] };
        if m == 3 { run::<3>(&dx, &dy, &cells, nx, ny, t, tn, em, ev); } else { run::<2>(&dx, &dy, &cells, nx, ny, t, tn, em, ev); }
    }
}

#[allow(clippy::too_many_arguments)]
fn run<const M: usize>(dx: &Dir, dy: &Dir, k: &Cells, nx: usize, ny: usize, t: &mut [f64], tn: &mut [f64], em: &mut [f64], ev: &mut [f64]) {
    // Halbschritt 1: x und z implizit (Zeilen), T → Tn
    let mut j0 = 0;
    while j0 + BL <= ny { sweep::<M, BL>(dx, k, j0, t, tn, em, ev); j0 += BL; }
    while j0 < ny { sweep::<M, 1>(dx, k, j0, t, tn, em, ev); j0 += 1; }
    // Halbschritt 2: y und z implizit (Spalten), Tn → T
    let mut i0 = 0;
    while i0 + BL <= nx { sweep::<M, BL>(dy, k, i0, tn, t, em, ev); i0 += BL; }
    while i0 < nx { sweep::<M, 1>(dy, k, i0, tn, t, em, ev); i0 += 1; }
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
fn forward<T: Lane, const M: usize, const L: usize>(p: usize, h: usize, co: &[f64], em: &mut [f64], ev: &mut [f64]) {
    let mm = M * M;
    let at = |k: usize| k * L + h;
    let mut gm = [zf::<T>(); 9]; let mut rv = [zf::<T>(); 3];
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
    let mut pv = [T::one(); 3];
    for kk in 0..M {
        let ip = T::one() / gm[kk * M + kk]; pv[kk] = ip;
        for i in kk + 1..M { let f = gm[i * M + kk] * ip; gm[i * M + kk] = f; for j in kk + 1..M { gm[i * M + j] = gm[i * M + j] - f * gm[kk * M + j]; } }
    }
    for col in 0..=M {
        let mut y = [zf::<T>(); 3];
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
fn sweep<const M: usize, const L: usize>(d: &Dir, k: &Cells, q0: usize, src: &[f64], dst: &mut [f64], em: &mut [f64], ev: &mut [f64]) {
    let (len, sl, sb, n) = (d.len, d.sl, d.sb, k.n);
    let mm = M * M;
    // Koeffizienten einer Position für alle L Linien, verschränkt: [a(M) c(M) D(M·M) d(M)] je ·L + b
    let mut co = [0.0f64; (3 + 3 + 9 + 3) * BL];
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
                let gl = if p > 0 { g!(d.along, fc - sl) } else { 0.0 }; let gr = g!(d.along, fc);
                let gu = if qq > 0 { g!(d.across, fc - sb) } else { 0.0 }; let gd = g!(d.across, fc);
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
        if L == 1 { forward::<f64, M, L>(p, 0, &co, em, ev); }
        else { let mut h = 0; while h < L { forward::<F2, M, L>(p, h, &co, em, ev); h += 2; } }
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
