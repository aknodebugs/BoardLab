//! Transiente Wärmesimulation – Gegenstück zu den Zeitschritten von `simulateThermal` (src/core/thermal/solver.ts):
//! Wärmeübergang je Zelle (Konvektion + Strahlung) und ADI-Zeitschritt (Peaceman-Rachford) mit Thomas-Algorithmus je
//! Zeile bzw. Spalte. Gleiche Rechenreihenfolge wie in TypeScript, also bitgenau dasselbe Ergebnis.
//!
//! Gewinn gegenüber TypeScript aus Speicherlayout und SIMD, nicht aus anderer Rechnung:
//! - Je Halbschritt werden mehrere benachbarte Zeilen (x) bzw. Spalten (y) gemeinsam gelöst, ihre Zwischenwerte liegen
//!   verschränkt. Der y-Halbschritt läuft so Zeile für Zeile durch den Speicher statt mit Schrittweite nx, und die
//!   voneinander unabhängigen Rekursionen der Linien überlappen sich im Prozessor.
//! - Elimination und Rückwärtseinsetzen rechnen je zwei Linien in einem f64x2-Register; jede Spur führt genau die
//!   Operationen der TypeScript-Fassung aus (WebAssembly kennt kein verschmolzenes Multiplizieren-Addieren).
//! - (dT/L)^0,25 wird – auch in TypeScript – als doppelte Wurzel gerechnet: korrekt gerundet, damit bitgleich.

use std::cell::RefCell;

#[derive(Default)]
struct Th {
    nx: usize,
    ny: usize,
    /// 0 gx, 1 gy, 2 C, 3 Q, 4 areaFactor, 5 Gx, 6 T (je Zelle)
    f: [Vec<f64>; 7],
    inside: Vec<u8>,
    tn: Vec<f64>,
    hh: Vec<f64>,
    prev: Vec<f64>,
    /// Arbeitsspeicher des Thomas-Algorithmus (verschränkt: Index Position·B + Linie)
    cs: Vec<f64>,
    bs: Vec<f64>,
    ds: Vec<f64>,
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
thread_local! { static TH: RefCell<Th> = RefCell::new(Th::default()); }

/// Linien je Block (gerade, für f64x2)
const B: usize = 8;

#[inline] fn jmax(a: f64, b: f64) -> f64 { if a > b { a } else { b } }
#[inline] fn jmin(a: f64, b: f64) -> f64 { if a < b { a } else { b } }

use crate::simd::{F2, st};
#[inline(always)] fn fmax2(a: F2, b: F2) -> F2 { F2::new(jmax(a.lo(), b.lo()), jmax(a.hi(), b.hi())) }

/// Puffer für ein Raster nx·ny bereitstellen
#[unsafe(no_mangle)]
pub extern "C" fn th_prep(nx: u32, ny: u32) {
    TH.with(|t| {
        let mut t = t.borrow_mut();
        let t = &mut *t;
        let (nx, ny) = (nx as usize, ny as usize);
        let n = nx * ny;
        t.nx = nx; t.ny = ny;
        for k in 0..7 { t.f[k].clear(); t.f[k].resize(n, 0.0); }
        t.inside.clear(); t.inside.resize(n, 0);
        for v in [&mut t.tn, &mut t.hh, &mut t.prev] { v.clear(); v.resize(n, 0.0); }
        let m = nx.max(ny) * B;
        for v in [&mut t.cs, &mut t.bs, &mut t.ds] { v.clear(); v.resize(m, 0.0); }
        t.h_sum = 0.0; t.h_cnt = 0.0; t.dt = 1.0;
    })
}
/// Zeiger: 0–6 f64 (gx gy C Q areaFactor Gx T), 7 inside (u8)
#[unsafe(no_mangle)]
pub extern "C" fn th_ptr(k: u32) -> usize {
    TH.with(|t| {
        let mut t = t.borrow_mut();
        if k < 7 { t.f[k as usize].as_mut_ptr() as usize } else { t.inside.as_mut_ptr() as usize }
    })
}
/// Kenngrößen: Umgebung (°C, K), Bezugslänge L, natürliche Konvektion natC, erzwungene hForced, Faktor convScale,
/// ε·σ, Zellfläche A, forced (0/1)
#[unsafe(no_mangle)]
pub extern "C" fn th_set(ta: f64, tak: f64, l: f64, nat_c: f64, h_forced: f64, conv: f64, eps_sigma: f64, a: f64, forced: u32) {
    TH.with(|t| {
        let mut t = t.borrow_mut();
        t.ta = ta; t.tak = tak; t.l = l; t.nat_c = nat_c; t.h_forced = h_forced; t.conv = conv; t.eps_sigma = eps_sigma; t.a = a;
        t.forced = forced != 0;
    })
}
/// `count` Zeitschritte der Länge dt
#[unsafe(no_mangle)]
pub extern "C" fn th_steps(count: u32, dt: f64) {
    TH.with(|t| { let mut t = t.borrow_mut(); for _ in 0..count { t.step(dt); } })
}
/// Stationärer Zustand ab Durchlauf `it` (bei 0 beginnt der Zeitschritt mit 1 s). Rückgabe: −1 = fertig, sonst
/// it+1 eines Durchlaufs mit it % 20 = 0 (dort meldet TypeScript den Fortschritt und ruft mit diesem Wert erneut auf).
#[unsafe(no_mangle)]
pub extern "C" fn th_steady(it0: u32) -> i32 {
    TH.with(|t| {
        let mut t = t.borrow_mut();
        let t = &mut *t;
        if it0 == 0 { t.dt = 1.0; }
        let mut it = it0;
        while it < 400 {
            t.prev.copy_from_slice(&t.f[6]);
            let dt = t.dt;
            t.step(dt);
            let mut d = 0.0f64;
            for (a, b) in t.f[6].iter().zip(t.prev.iter()) { let e = (a - b).abs(); if e > d { d = e; } }
            if t.dt >= 60.0 && d < 0.002 { return -1; }
            t.dt = jmin(t.dt * 1.25, 120.0);
            if it % 20 == 0 { return (it + 1) as i32; }
            it += 1;
        }
        -1
    })
}
/// Summe und Anzahl der Wärmeübergänge aus der letzten Auswertung (für hAvg)
#[unsafe(no_mangle)]
pub extern "C" fn th_hsum() -> f64 { TH.with(|t| t.borrow().h_sum) }
#[unsafe(no_mangle)]
pub extern "C" fn th_hcnt() -> f64 { TH.with(|t| t.borrow().h_cnt) }

/// Eine Linienrichtung des ADI-Schritts. Längs der Linie: Leitwerte `along`, Nachbar im Abstand `sl`; quer dazu
/// `across`, Abstand `sb`. x-Halbschritt: along = gx, sl = 1, across = gy, sb = nx; y-Halbschritt umgekehrt.
struct Dir<'a> { len: usize, lines: usize, sl: usize, sb: usize, along: &'a [f64], across: &'a [f64] }
struct Cells<'a> { r: f64, ta: f64, cap: &'a [f64], q: &'a [f64], inside: &'a [u8], hh: &'a [f64] }

impl Th {
    fn update_h(&mut self) {
        let mut h_sum = 0.0f64; let mut h_cnt = 0.0f64;
        let (ta, tak, l, nat_c, h_forced, conv, eps_sigma, a, forced) =
            (self.ta, self.tak, self.l, self.nat_c, self.h_forced, self.conv, self.eps_sigma, self.a, self.forced);
        let [_, _, _, _, af, gxx, t] = &self.f;
        let n = t.len();
        let (inside, hh) = (&self.inside[..n], &mut self.hh[..n]);
        // je zwei Zellen gemeinsam; Zellen außerhalb werden mitgerechnet und danach verworfen
        let (v_ta, v_tak, v_l, v_nat, v_hf, v_conv, v_es, v_a, half, abs0, two) = (F2::new(ta, ta), F2::new(tak, tak), F2::new(l, l),
            F2::new(nat_c, nat_c), F2::new(h_forced, h_forced), F2::new(conv, conv), F2::new(eps_sigma, eps_sigma), F2::new(a, a),
            F2::new(0.5, 0.5), F2::new(273.15, 273.15), 2.0f64);
        let mut i = 0;
        while i + 2 <= n {
            if inside[i] == 0 && inside[i + 1] == 0 { hh[i] = 0.0; hh[i + 1] = 0.0; i += 2; continue; }
            let tv = F2::ld(t, i);
            let d_t = fmax2(half, tv - v_ta);
            let nat = v_nat * (d_t / v_l).sqrt().sqrt();
            let hc = (if forced { fmax2(v_hf, nat) } else { nat }) * v_conv;
            let tk = tv + abs0;
            let hr = v_es * (tk * tk + v_tak * v_tak) * (tk + v_tak);
            let h = hc + hr;
            let hv = h * v_a * F2::ld(af, i) + F2::ld(gxx, i);
            if inside[i] != 0 { hh[i] = hv.lo(); h_sum += h.lo() * two; h_cnt += 1.0; } else { hh[i] = 0.0; }
            if inside[i + 1] != 0 { hh[i + 1] = hv.hi(); h_sum += h.hi() * two; h_cnt += 1.0; } else { hh[i + 1] = 0.0; }
            i += 2;
        }
        if i < n {
            if inside[i] == 0 { hh[i] = 0.0; } else {
                let d_t = jmax(0.5, t[i] - ta);
                let nat = nat_c * (d_t / l).sqrt().sqrt();
                let hc = (if forced { jmax(h_forced, nat) } else { nat }) * conv;
                let tk = t[i] + 273.15;
                let hr = eps_sigma * (tk * tk + tak * tak) * (tk + tak);
                let h = hc + hr;
                hh[i] = h * a * af[i] + gxx[i];
                h_sum += h * 2.0; h_cnt += 1.0;
            }
        }
        self.h_sum = h_sum; self.h_cnt = h_cnt;
    }

    fn step(&mut self, dt: f64) {
        let r = 2.0 / dt;
        self.update_h();
        let (nx, ny) = (self.nx, self.ny);
        let [gx, gy, cap, q, _, _, t] = &mut self.f;
        let cells = Cells { r, ta: self.ta, cap: &cap[..], q: &q[..], inside: &self.inside[..], hh: &self.hh[..] };
        let tn = &mut self.tn[..];
        let (cs, bs, ds) = (&mut self.cs[..], &mut self.bs[..], &mut self.ds[..]);
        // Halbschritt 1: x implizit (Zeilen), T → Tn
        let dx = Dir { len: nx, lines: ny, sl: 1, sb: nx, along: &gx[..], across: &gy[..] };
        let mut j0 = 0;
        while j0 + B <= ny { sweep::<B>(&dx, &cells, j0, t, tn, cs, bs, ds); j0 += B; }
        while j0 < ny { sweep::<1>(&dx, &cells, j0, t, tn, cs, bs, ds); j0 += 1; }
        // Halbschritt 2: y implizit (Spalten), Tn → T
        let dy = Dir { len: ny, lines: nx, sl: nx, sb: 1, along: &gy[..], across: &gx[..] };
        let mut i0 = 0;
        while i0 + B <= nx { sweep::<B>(&dy, &cells, i0, tn, t, cs, bs, ds); i0 += B; }
        while i0 < nx { sweep::<1>(&dy, &cells, i0, tn, t, cs, bs, ds); i0 += 1; }
    }
}

/// Lesen ohne Grenzprüfung: alle Indizes liegen im Raster (Nachbarn nur, wenn der Leitwert dorthin ≠ 0 ist bzw. p, q > 0)
macro_rules! g { ($s:expr, $i:expr) => {{ let i = $i; debug_assert!(i < $s.len()); unsafe { *$s.get_unchecked(i) } }} }

/// Löst die Linien q0 … q0+L−1 einer Richtung gemeinsam: Koeffizienten wie in TypeScript, dann Thomas-Algorithmus.
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn sweep<const L: usize>(d: &Dir, k: &Cells, q0: usize, src: &[f64], dst: &mut [f64], cs: &mut [f64], bs: &mut [f64], ds: &mut [f64]) {
    let (len, sl, sb) = (d.len, d.sl, d.sb);
    let _ = d.lines;
    for p in 0..len {
        let mut av = [0.0f64; L]; let mut bv = [0.0f64; L]; let mut cv = [0.0f64; L]; let mut dv = [0.0f64; L];
        for b in 0..L {
            let qq = q0 + b; let c = p * sl + qq * sb;
            if g!(k.inside, c) == 0 { av[b] = 0.0; cv[b] = 0.0; bv[b] = 1.0; dv[b] = k.ta; continue; }
            let gl = if p > 0 { g!(d.along, c - sl) } else { 0.0 }; let gr = g!(d.along, c);
            let gu = if qq > 0 { g!(d.across, c - sb) } else { 0.0 }; let gd = g!(d.across, c);
            av[b] = -gl; cv[b] = -gr;
            let cr = g!(k.cap, c) * k.r;
            bv[b] = cr + gl + gr + g!(k.hh, c);
            let tc = g!(src, c);
            dv[b] = cr * tc + (if gu != 0.0 { gu * (g!(src, c - sb) - tc) } else { 0.0 }) + (if gd != 0.0 { gd * (g!(src, c + sb) - tc) } else { 0.0 })
                + g!(k.q, c) + g!(k.hh, c) * k.ta;
        }
        let s = p * L;
        if p == 0 {
            cs[s..s + L].copy_from_slice(&cv); bs[s..s + L].copy_from_slice(&bv); ds[s..s + L].copy_from_slice(&dv);
        } else if L == 1 {
            let w = av[0] / bs[s - 1];
            bs[s] = bv[0] - w * cs[s - 1]; ds[s] = dv[0] - w * ds[s - 1]; cs[s] = cv[0];
        } else {
            let mut h = 0;
            while h < L {
                let w = F2::new(av[h], av[h + 1]) / F2::ld(bs, s - L + h);
                st(F2::new(bv[h], bv[h + 1]) - w * F2::ld(cs, s - L + h), bs, s + h);
                st(F2::new(dv[h], dv[h + 1]) - w * F2::ld(ds, s - L + h), ds, s + h);
                cs[s + h] = cv[h]; cs[s + h + 1] = cv[h + 1];
                h += 2;
            }
        }
    }
    // Rückwärtseinsetzen
    let last = (len - 1) * L;
    for p in (0..len).rev() {
        let s = p * L;
        if L == 1 {
            ds[s] = if p == len - 1 { ds[s] / bs[s] } else { (ds[s] - cs[s] * ds[s + 1]) / bs[s] };
        } else {
            let mut h = 0;
            while h < L {
                let v = if s == last { F2::ld(ds, s + h) / F2::ld(bs, s + h) }
                    else { (F2::ld(ds, s + h) - F2::ld(cs, s + h) * F2::ld(ds, s + L + h)) / F2::ld(bs, s + h) };
                st(v, ds, s + h);
                h += 2;
            }
        }
        for b in 0..L { dst[p * sl + (q0 + b) * sb] = ds[s + b]; }
    }
}
