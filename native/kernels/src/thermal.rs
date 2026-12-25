//! Wärmesimulation der Platine – Gegenstück zu src/core/thermal/adi.ts: Zustand, Wärmeabgabe je Zelle (Konvektion und
//! Strahlung als Tabelle über der Übertemperatur, in film.ts gerechnet) und Restleistung. Der Zeitschritt selbst (ADI mit
//! Block-Thomas) steht in thermal_ml.rs, der Endzustand in thermal_mg.rs. Gleiche Rechenreihenfolge wie in TypeScript, also bitgenau dasselbe Ergebnis.

use crate::{thermal_mg, thermal_ml};
use std::cell::RefCell;

/// Höchstzahl der Ebenen (wie MAX_M in adi.ts)
pub const MAX_M: usize = 8;

#[derive(Default)]
struct Tm {
    nx: usize,
    ny: usize,
    m: usize,
    /// Einträge je Tabelle
    nt: usize,
    /// 0 gx, 1 gy, 2 C, 3 Q, 4 Gx, 5 T, 6 aEdge (je m·n), 7 gz ((m−1)·n), 8 aTop, 9 aBot (je n), 10 Tabellen (3·nt)
    f: [Vec<f64>; 11],
    inside: Vec<u8>,
    tn: Vec<f64>,
    hh: Vec<f64>,
    /// Block-Thomas: Matrizen E (je Position und Linie m·m) und Vektoren e (m)
    em: Vec<f64>,
    ev: Vec<f64>,
    ta: f64,
    inv: f64,
}
thread_local! { static TM: RefCell<Tm> = RefCell::new(Tm::default()); }

/// Puffer für m Ebenen mit nx·ny Zellen bereitstellen; 0 = Maße außerhalb des Erlaubten, nichts angelegt
#[unsafe(no_mangle)]
pub extern "C" fn tm_prep(nx: u32, ny: u32, m: u32, nt: u32) -> u32 {
    TM.with(|t| {
        let mut t = t.borrow_mut();
        let t = &mut *t;
        let (nx, ny, m, nt) = (nx as usize, ny as usize, m as usize, nt as usize);
        *t = Tm::default();
        if nx == 0 || ny == 0 || m == 0 || m > MAX_M || nt < 2 { return 0; }
        // Je Zelle und Ebene braucht die Rechnung rund 30 Zahlen zu 8 Byte – das muss in den 32-Bit-Speicher passen
        if nx as u64 * ny as u64 * m as u64 > (1 << 23) || nt > (1 << 20) { return 0; }
        let n = nx * ny;
        t.nx = nx; t.ny = ny; t.m = m; t.nt = nt;
        for k in 0..7 { t.f[k].resize(m * n, 0.0); }
        t.f[7].resize((m - 1) * n, 0.0);
        t.f[8].resize(n, 0.0); t.f[9].resize(n, 0.0);
        t.f[10].resize(3 * nt, 0.0);
        t.inside.resize(n, 0);
        t.tn.resize(m * n, 0.0); t.hh.resize(m * n, 0.0);
        let len = nx.max(ny);
        t.em.resize(len * thermal_ml::BL * m * m, 0.0);
        t.ev.resize(len * thermal_ml::BL * m, 0.0);
        1
    })
}
/// Zeiger: 0–10 f64 (siehe Tm::f), 11 inside (u8)
#[unsafe(no_mangle)]
pub extern "C" fn tm_ptr(k: u32) -> usize {
    TM.with(|t| {
        let mut t = t.borrow_mut();
        if k < 11 { t.f[k as usize].as_mut_ptr() as usize } else { t.inside.as_mut_ptr() as usize }
    })
}
/// Bezugsluft (°C) und Kehrwert der Tabellenschrittweite (1/K)
#[unsafe(no_mangle)]
pub extern "C" fn tm_set(ta: f64, inv: f64) {
    TM.with(|t| { let mut t = t.borrow_mut(); t.ta = ta; t.inv = inv; })
}
/// `count` Zeitschritte der Länge dt
#[unsafe(no_mangle)]
pub extern "C" fn tm_steps(count: u32, dt: f64) {
    if !(dt > 0.0) { return; }
    TM.with(|t| { let mut t = t.borrow_mut(); if t.m > 0 { for _ in 0..count { t.step(dt); } } })
}
/// Summe der Beträge der Restleistung aller Zellen in W
#[unsafe(no_mangle)]
pub extern "C" fn tm_residual() -> f64 {
    TM.with(|t| { let mut t = t.borrow_mut(); if t.m > 0 { t.residual() } else { 0.0 } })
}

/// Temperaturen bei den Wärmeübergängen aus dem letzten tm_residual lösen, Fehler auf den Bruchteil cut; Rückgabe Schritte
#[unsafe(no_mangle)]
pub extern "C" fn tm_relax(cut: f64) -> u32 {
    TM.with(|t| {
        let mut t = t.borrow_mut();
        let t = &mut *t;
        if t.m == 0 { return 0; }
        let [gx, gy, _, q, _, temp, _, gz, _, _, _] = &mut t.f;
        thermal_mg::relax(t.nx, t.ny, t.m, &t.inside, gx, gy, gz, q, &t.hh, t.ta, temp, cut)
    })
}

/// Wärmeübergang aus einer Tabelle bei der Übertemperatur d (wie film() in adi.ts)
#[inline(always)]
fn film(tab: &[f64], inv: f64, d: f64) -> f64 {
    let mut x = d * inv;
    if !(x > 0.0) { x = 0.0; }
    let top = tab.len() as f64 - 1.001;
    if x > top { x = top; }
    let i = x as usize;
    tab[i] + (tab[i + 1] - tab[i]) * (x - i as f64)
}

impl Tm {
    fn update_h(&mut self) {
        let (n, m, nt, ta, inv) = (self.nx * self.ny, self.m, self.nt, self.ta, self.inv);
        let last = (m - 1) * n;
        let [_, _, _, _, gxx, t, a_edge, _, a_top, a_bot, tab] = &self.f;
        let (top, rest) = tab.split_at(nt);
        let (bot, edge) = rest.split_at(nt);
        let (inside, hh) = (&self.inside[..n], &mut self.hh[..m * n]);
        for c in 0..n {
            if inside[c] == 0 { for f in 0..m { hh[f * n + c] = 0.0; } continue; }
            for f in 0..m {
                let fc = f * n + c;
                let mut h = gxx[fc];
                if a_edge[fc] > 0.0 { h += film(edge, inv, t[fc] - ta) * a_edge[fc]; }
                hh[fc] = h;
            }
            hh[c] += film(top, inv, t[c] - ta) * a_top[c];
            hh[last + c] += film(bot, inv, t[last + c] - ta) * a_bot[c];
        }
    }

    fn residual(&mut self) -> f64 {
        self.update_h();
        let (nx, m, ta) = (self.nx, self.m, self.ta);
        let n = nx * self.ny;
        let [gx, gy, _, q, _, t, _, gz, _, _, _] = &self.f;
        let mut sum = 0.0f64;
        for c in 0..n {
            if self.inside[c] == 0 { continue; }
            let i = c % nx;
            for f in 0..m {
                let fc = f * n + c; let tc = t[fc];
                let mut r = q[fc] - self.hh[fc] * (tc - ta);
                if i > 0 { let g = gx[fc - 1]; if g != 0.0 { r += g * (t[fc - 1] - tc); } }
                if i + 1 < nx { let g = gx[fc]; if g != 0.0 { r += g * (t[fc + 1] - tc); } }
                if c >= nx { let g = gy[fc - nx]; if g != 0.0 { r += g * (t[fc - nx] - tc); } }
                if c + nx < n { let g = gy[fc]; if g != 0.0 { r += g * (t[fc + nx] - tc); } }
                if f > 0 { r += gz[(f - 1) * n + c] * (t[fc - n] - tc); }
                if f < m - 1 { r += gz[f * n + c] * (t[fc + n] - tc); }
                sum += r.abs();
            }
        }
        sum
    }

    fn step(&mut self, dt: f64) {
        self.update_h();
        let (nx, ny, m) = (self.nx, self.ny, self.m);
        let [gx, gy, cap, q, _, t, _, gz, _, _, _] = &mut self.f;
        let cells = thermal_ml::Cells { n: nx * ny, r: 2.0 / dt, ta: self.ta, cap: &cap[..], q: &q[..], inside: &self.inside[..], hh: &self.hh[..], gz: &gz[..] };
        thermal_ml::adi(m, nx, ny, &gx[..], &gy[..], &cells, &mut t[..], &mut self.tn[..], &mut self.em[..], &mut self.ev[..]);
    }
}
