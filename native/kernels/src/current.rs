//! Gleichstrom im Kupfer – Gegenstück zum Löser von `simulateCurrent` (src/core/current/solver.ts): konjugierte
//! Gradienten mit Jacobi-Vorkonditionierung auf dem Zellennetz (Nachbar rechts/unten je Zelle, dazu Lagenverbindungen).
//!
//! Gleiche Rechenreihenfolge wie in TypeScript, also bitgenau dasselbe Ergebnis. Gewinn aus weniger Durchläufen über
//! den Speicher: Das Matrix-Vektor-Produkt, das Nullsetzen fester Knoten und das Skalarprodukt p·Ap laufen in einem
//! Durchgang. Das geht ohne andere Rundung, weil ein Knoten k Beiträge nur von Knoten ≤ k (oben, links, er selbst)
//! bekommt – sein Wert steht also fest, sobald k erreicht ist; die Lagenverbindungen kommen danach in Kantenreihenfolge.

use std::cell::RefCell;
use crate::simd::{F2, st};

#[derive(Default)]
struct Cg {
    n: usize,
    /// 0 gr, 1 gd, 2 diag, 3 b (je Knoten), 4 eg (je Kante), 5 x (Ergebnis)
    f: [Vec<f64>; 6],
    /// 0 nr, 1 nd (je Knoten), 2 ea, 3 eb (je Kante)
    i: [Vec<i32>; 4],
    active: Vec<u8>,
    r: Vec<f64>,
    z: Vec<f64>,
    p: Vec<f64>,
    ap: Vec<f64>,
    /// Kanten je Knoten (CSR, in Kantenreihenfolge): Kante·2 + (1, wenn der Knoten das Ende b ist)
    e_start: Vec<u32>,
    e_list: Vec<u32>,
    fe: Vec<f64>,
    /// Knoten hat einen oberen Nachbarn; dessen Beitrag zu Ap im letzten Durchgang
    has_up: Vec<u8>,
    up: Vec<f64>,
    /// Knoten mit Lagenverbindungen (aufsteigend)
    e_nodes: Vec<u32>,
    /// größter Abstand k → unterer Nachbar: so weit läuft das ausstehende p = z + beta·p voraus
    lag: usize,
    it: u32,
    rz: f64,
    res: f64,
    bnorm: f64,
    /// p = z + beta·p steht noch aus (wird im nächsten Matrix-Vektor-Durchgang vorauslaufend erledigt)
    pending: Option<f64>,
}
thread_local! { static CG: RefCell<Cg> = RefCell::new(Cg::default()); }

/// Puffer für n Knoten und e Lagenverbindungen bereitstellen (alles mit 0 gefüllt)
#[unsafe(no_mangle)]
pub extern "C" fn cg_prep(n: u32, e: u32) {
    CG.with(|c| {
        let mut c = c.borrow_mut();
        let c = &mut *c;
        let (n, e) = (n as usize, e as usize);
        c.n = n;
        for k in 0..6 { let len = if k == 4 { e } else { n }; c.f[k].clear(); c.f[k].resize(len, 0.0); }
        for k in 0..4 { let len = if k < 2 { n } else { e }; c.i[k].clear(); c.i[k].resize(len, 0); }
        c.active.clear(); c.active.resize(n, 0);
        for v in [&mut c.r, &mut c.z, &mut c.p, &mut c.ap] { v.clear(); v.resize(n, 0.0); }
        c.fe.clear(); c.fe.resize(e, 0.0);
    })
}
/// Zeiger: 0–5 f64 (gr gd diag b eg x), 6–9 i32 (nr nd ea eb), 10 active (u8)
#[unsafe(no_mangle)]
pub extern "C" fn cg_ptr(k: u32) -> usize {
    CG.with(|c| {
        let mut c = c.borrow_mut();
        let c = &mut *c;
        match k { 0..=5 => c.f[k as usize].as_mut_ptr() as usize, 6..=9 => c.i[k as usize - 6].as_mut_ptr() as usize,
            _ => c.active.as_mut_ptr() as usize }
    })
}
/// Startwerte (r = b, z = r/diag, p = z) und Kantenliste je Knoten. Rückgabe 0, wenn die Nummerierung nicht der
/// erwarteten entspricht (rechter Nachbar ist immer k+1, unterer liegt dahinter, jeder Knoten hat höchstens einen oberen) –
/// dann rechnet TypeScript. Die Schleife in `run` liest ohne Grenzprüfung und verlässt sich auf diese Prüfung.
#[unsafe(no_mangle)]
pub extern "C" fn cg_init() -> u32 {
    CG.with(|c| {
        let mut c = c.borrow_mut();
        let c = &mut *c;
        let n = c.n; let e = c.i[2].len();
        c.has_up.clear(); c.has_up.resize(n, 0);
        for k in 0..n {
            let (r, d) = (c.i[0][k], c.i[1][k]);
            if r >= 0 && (r as usize != k + 1 || r as usize >= n) { return 0; }
            if d >= 0 {
                let d = d as usize;
                if d <= k || d >= n || c.has_up[d] != 0 { return 0; }
                c.has_up[d] = 1;
            }
        }
        for k in 0..e { let (a, b) = (c.i[2][k], c.i[3][k]); if a < 0 || b < 0 || a as usize >= n || b as usize >= n { return 0; } }
        // Kanten je Knoten, in Kantenreihenfolge
        let mut cnt = vec![0u32; n + 1];
        for k in 0..e { cnt[c.i[2][k] as usize + 1] += 1; cnt[c.i[3][k] as usize + 1] += 1; }
        for k in 0..n { cnt[k + 1] += cnt[k]; }
        let mut pos = cnt.clone();
        c.e_list.clear(); c.e_list.resize(2 * e, 0);
        for k in 0..e {
            let a = c.i[2][k] as usize; c.e_list[pos[a] as usize] = 2 * k as u32; pos[a] += 1;
            let b = c.i[3][k] as usize; c.e_list[pos[b] as usize] = 2 * k as u32 + 1; pos[b] += 1;
        }
        c.e_start = cnt;
        c.e_nodes = (0..n as u32).filter(|&k| c.e_start[k as usize + 1] > c.e_start[k as usize]).collect();
        c.lag = 1;
        for k in 0..n { let d = c.i[1][k]; if d >= 0 { c.lag = c.lag.max(d as usize - k); } }
        c.up.clear(); c.up.resize(n, 0.0);
        let (mut rz, mut bnorm) = (0.0f64, 0.0f64);
        let [_, _, diag, b, _, _] = &c.f;
        for k in 0..n {
            if c.active[k] == 0 { continue; }
            c.r[k] = b[k]; c.z[k] = c.r[k] / diag[k]; c.p[k] = c.z[k];
            rz += c.r[k] * c.z[k]; bnorm += b[k] * b[k];
        }
        let s = bnorm.sqrt();
        c.bnorm = if s != 0.0 && !s.is_nan() { s } else { 1.0 };
        c.rz = rz; c.it = 0; c.res = 1.0; c.pending = None;
        1
    })
}
/// Iterieren bis max_it bzw. Restfehler < tol. Rückgabe 1: Fortschrittspunkt (it % 25 = 0), danach erneut aufrufen;
/// 0: fertig (it und Restfehler über cg_it/cg_res, Lösung in Feld 5).
#[unsafe(no_mangle)]
pub extern "C" fn cg_run(max_it: u32, tol: f64) -> u32 {
    CG.with(|c| { let mut c = c.borrow_mut(); c.run(max_it, tol) })
}
#[unsafe(no_mangle)]
pub extern "C" fn cg_it() -> u32 { CG.with(|c| c.borrow().it) }
#[unsafe(no_mangle)]
pub extern "C" fn cg_res() -> f64 { CG.with(|c| c.borrow().res) }

/// Lesen ohne Grenzprüfung (Knoten- und Kantennummern stammen aus simulateCurrent und liegen im Bereich)
macro_rules! g { ($s:expr, $i:expr) => {{ let i = $i; debug_assert!(i < $s.len()); unsafe { *$s.get_unchecked(i) } }} }

impl Cg {
    fn run(&mut self, max_it: u32, tol: f64) -> u32 {
        let n = self.n;
        let [gr, gd, diag, _, eg, x] = &mut self.f;
        let [nr, nd, ea, eb] = &self.i;
        let (gr, gd, diag, eg) = (&gr[..n], &gd[..n], &diag[..n], &eg[..]);
        let (nr, nd) = (&nr[..n], &nd[..n]);
        let x = &mut x[..n];
        let active = &self.active[..n];
        let (r, z, p, ap) = (&mut self.r[..n], &mut self.z[..n], &mut self.p[..n], &mut self.ap[..n]);
        let (e_start, e_list, fe) = (&self.e_start[..], &self.e_list[..], &mut self.fe[..]);
        let (has_up, up) = (&self.has_up[..n], &mut self.up[..n]);
        while self.it < max_it {
            // --- Ap = A·p (fest/unerreichbar → 0) und p·Ap in einem Durchgang. Das ausstehende p = z + beta·p des
            // letzten Schritts läuft dem Durchgang voraus (Knoten bis zum unteren Nachbarn), gleiche Rechnung wie getrennt.
            let beta = self.pending.take();
            let pv = |p: &[f64], m: usize| match beta { Some(bt) if active[m] != 0 => z[m] + bt * p[m], _ => p[m] };
            for (k, f) in fe.iter_mut().enumerate() { *f = eg[k] * (pv(p, ea[k] as usize) - pv(p, eb[k] as usize)); }
            let (upd, bt) = (beta.is_some(), beta.unwrap_or(0.0));
            let lag = self.lag;
            if upd { for m in 0..lag.min(n) { if g!(active, m) != 0 { p[m] = g!(z, m) + bt * g!(p, m); } } }
            let mut p_ap = 0.0f64;
            // Beitrag des linken Nachbarn (immer k−1) im Register, der des oberen über `up` (je Knoten genau einer):
            // so steht kein Speicher-Umweg in der Abhängigkeitskette, und Ap muss nicht genullt werden.
            let (mut left, mut has_left) = (0.0f64, false);
            let e_nodes = &self.e_nodes[..];
            let mut ei = 0;
            let mut next_e = if e_nodes.is_empty() { usize::MAX } else { e_nodes[0] as usize };
            for k in 0..n {
                if upd { let m = k + lag; if m < n && g!(active, m) != 0 { p[m] = g!(z, m) + bt * g!(p, m); } }
                let vk = g!(p, k);
                // wie TypeScript: Ap[k] = 0, dann −oben, −links, +rechts, +unten, Lagenverbindungen
                let mut acc = 0.0f64;
                if g!(has_up, k) != 0 { acc -= g!(up, k); }
                if has_left { acc -= left; has_left = false; }
                let m = g!(nr, k);
                if m >= 0 { let f = g!(gr, k) * (vk - g!(p, m as usize)); acc += f; left = f; has_left = true; } // m = k + 1 (von cg_init geprüft)
                let m = g!(nd, k); if m >= 0 { let f = g!(gd, k) * (vk - g!(p, m as usize)); acc += f; up[m as usize] = f; }
                if k == next_e {
                    for &q in &e_list[g!(e_start, k) as usize..g!(e_start, k + 1) as usize] {
                        let f = fe[(q >> 1) as usize];
                        if q & 1 == 0 { acc += f } else { acc -= f }
                    }
                    ei += 1;
                    next_e = if ei < e_nodes.len() { e_nodes[ei] as usize } else { usize::MAX };
                }
                if g!(active, k) == 0 { acc = 0.0; }
                ap[k] = acc;
                p_ap += vk * acc;
            }
            if !(p_ap > 0.0) { return 0; }
            let alpha = self.rz / p_ap;
            let (mut rr, mut rz_new) = (0.0f64, 0.0f64);
            // x, r, z je zwei Knoten im f64x2-Register; die Summen bleiben in Knotenreihenfolge
            let va = F2::new(alpha, alpha);
            let mut k = 0;
            while k + 2 <= n {
                if g!(active, k) != 0 && g!(active, k + 1) != 0 {
                    st(F2::ld(x, k) + va * F2::ld(p, k), x, k);
                    let rv = F2::ld(r, k) - va * F2::ld(ap, k); st(rv, r, k);
                    let zv = rv / F2::ld(diag, k); st(zv, z, k);
                    let (q, s) = (rv * zv, rv * rv);
                    rz_new += q.lo(); rr += s.lo(); rz_new += q.hi(); rr += s.hi();
                } else {
                    for k in k..k + 2 {
                        if g!(active, k) == 0 { continue; }
                        let xk = g!(x, k) + alpha * g!(p, k); x[k] = xk;
                        let rk = g!(r, k) - alpha * g!(ap, k); r[k] = rk;
                        let zk = rk / g!(diag, k); z[k] = zk;
                        rz_new += rk * zk; rr += rk * rk;
                    }
                }
                k += 2;
            }
            if k < n && g!(active, k) != 0 {
                let xk = g!(x, k) + alpha * g!(p, k); x[k] = xk;
                let rk = g!(r, k) - alpha * g!(ap, k); r[k] = rk;
                let zk = rk / g!(diag, k); z[k] = zk;
                rz_new += rk * zk; rr += rk * rk;
            }
            self.res = rr.sqrt() / self.bnorm;
            if self.res < tol { self.it += 1; return 0; }
            let beta = rz_new / self.rz; self.rz = rz_new;
            self.pending = Some(beta);
            let progress = self.it % 25 == 0;
            self.it += 1;
            if progress { return 1; }
        }
        0
    }
}
