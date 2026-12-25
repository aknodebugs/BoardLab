//! Schaltungslöser – Gegenstück zu src/core/sim/engine.ts (Referenzfassung in TypeScript).
//!
//! Modifizierte Knotenanalyse, dichte LU mit Spaltenpivotisierung, Newton mit Dämpfung und Sperrschichtbegrenzung,
//! Arbeitspunkt (direkt → Quellenfahren → Gmin-Fahren), transiente Analyse (Backward-Euler/Trapez, Haltepunkte an
//! Quellflanken, Sprungschritt nach jeder Knickstelle, Schrittweitensteuerung über den Vorhersagefehler). Gleiche Rechenreihenfolge wie in TypeScript, nur
//! mit +, −, ·, /, √ und floor (die „Mathe“-Funktionen unten sind Zeile für Zeile die aus src/core/sim/math.ts) –
//! das Ergebnis ist bitgleich. Änderungen immer in beiden Fassungen.

use std::cell::RefCell;

const PW: usize = 16;
const TY_R: i32 = 0;
const TY_C: i32 = 1;
const TY_L: i32 = 2;
const TY_V: i32 = 3;
const TY_I: i32 = 4;
const TY_D: i32 = 5;
const TY_SW: i32 = 6;
const TY_REG: i32 = 7;
const TY_M: i32 = 8;
const TY_Q: i32 = 9;
const TY_G: i32 = 10;
const TY_OP: i32 = 11;
const TY_OC: i32 = 12;
const GDEV: f64 = 1e-12;
const SQRT2: f64 = 1.4142135623730951;
const RMIN: f64 = 1e-6;
const GSHUNT: f64 = 1000.0;
/// Leitwert eines abgeschalteten Reglers am Eingang (0,1 µA bei 5 V)
const GOFF: f64 = 2e-8;
const SIN_PTS: f64 = 40.0;
const PWM_PTS: f64 = 20.0;
const MAX_STEPS: f64 = 1e7;
const MAX_ITER: f64 = 1e5;
const OPT_N: usize = 16;
const STAT_N: usize = 10;

// ------------------------------------------------------------------ Mathe (wie math.ts)
const LN2: f64 = 0.6931471805599453;
const TWO_PI: f64 = 6.283185307179586;

fn expd(mut x: f64) -> f64 {
    if x < -100.0 { x = -100.0; }
    if x > 80.0 { x = 80.0; }
    let k = (x / LN2 + 0.5).floor();
    let r = x - k * LN2;
    let mut s = 1.0 / 20922789888000.0;
    s = s * r + 1.0 / 1307674368000.0;
    s = s * r + 1.0 / 87178291200.0;
    s = s * r + 1.0 / 6227020800.0;
    s = s * r + 1.0 / 479001600.0;
    s = s * r + 1.0 / 39916800.0;
    s = s * r + 1.0 / 3628800.0;
    s = s * r + 1.0 / 362880.0;
    s = s * r + 1.0 / 40320.0;
    s = s * r + 1.0 / 5040.0;
    s = s * r + 1.0 / 720.0;
    s = s * r + 1.0 / 120.0;
    s = s * r + 1.0 / 24.0;
    s = s * r + 1.0 / 6.0;
    s = s * r + 0.5;
    s = s * r + 1.0;
    s = s * r + 1.0;
    let mut n = k as i64;
    while n > 0 { s *= 2.0; n -= 1; }
    while n < 0 { s *= 0.5; n += 1; }
    s
}
fn expl(x: f64) -> f64 { if x > 80.0 { expd(80.0) * (1.0 + x - 80.0) } else { expd(x) } }

fn lnd(mut x: f64) -> f64 {
    if !(x > 0.0) { return -745.0; }
    if x > 1.7976931348623157e308 { return 709.782712893384; }
    let mut k: i64 = 0;
    while x >= 2.0 { x *= 0.5; k += 1; }
    while x < 1.0 { x *= 2.0; k -= 1; }
    if x > 1.4142135623730951 { x *= 0.5; k += 1; }
    let s = (x - 1.0) / (x + 1.0);
    let s2 = s * s;
    let mut p = 1.0 / 25.0;
    p = p * s2 + 1.0 / 23.0;
    p = p * s2 + 1.0 / 21.0;
    p = p * s2 + 1.0 / 19.0;
    p = p * s2 + 1.0 / 17.0;
    p = p * s2 + 1.0 / 15.0;
    p = p * s2 + 1.0 / 13.0;
    p = p * s2 + 1.0 / 11.0;
    p = p * s2 + 1.0 / 9.0;
    p = p * s2 + 1.0 / 7.0;
    p = p * s2 + 1.0 / 5.0;
    p = p * s2 + 1.0 / 3.0;
    p = p * s2 + 1.0;
    2.0 * s * p + (k as f64) * LN2
}

fn frac(u: f64) -> f64 { u - u.floor() }

fn sin_turn(mut ph: f64) -> f64 {
    let mut sign = 1.0;
    if ph >= 0.5 { ph -= 0.5; sign = -1.0; }
    if ph > 0.25 { ph = 0.5 - ph; }
    let x = TWO_PI * ph;
    let x2 = x * x;
    let mut s = -1.0 / 25852016738884976640000.0;
    s = s * x2 + 1.0 / 51090942171709440000.0;
    s = s * x2 - 1.0 / 121645100408832000.0;
    s = s * x2 + 1.0 / 355687428096000.0;
    s = s * x2 - 1.0 / 1307674368000.0;
    s = s * x2 + 1.0 / 6227020800.0;
    s = s * x2 - 1.0 / 39916800.0;
    s = s * x2 + 1.0 / 362880.0;
    s = s * x2 - 1.0 / 5040.0;
    s = s * x2 + 1.0 / 120.0;
    s = s * x2 - 1.0 / 6.0;
    s = s * x2 + 1.0;
    sign * (x * s)
}

// ------------------------------------------------------------------ Bauteilfunktionen ohne Zustand
fn cap_at(c: f64, u0: f64, n: f64, v: f64) -> f64 { let x = v.abs() / u0; if x < 1e-9 { c } else { c / (1.0 + expl(n * lnd(x))) } }
fn tanhd(x: f64) -> f64 { if x > 40.0 { return 1.0; } if x < -40.0 { return -1.0; } let ex = expl(2.0 * x); (ex - 1.0) / (ex + 1.0) }

// ------------------------------------------------------------------ Eingaben prüfen
/// größerer Wert wie Math.max für endliche Zahlen
fn max2(a: f64, b: f64) -> f64 { if a > b { a } else { b } }

fn par_ok(ty: i32, p: &[f64]) -> bool {
    for j in 0..PW { if !p[j].is_finite() { return false; } }
    match ty {
        TY_R => p[0] >= 0.0,
        TY_C => p[0] >= 0.0 && p[1] >= 0.0 && p[2] >= 0.0 && p[3] >= 0.0,
        TY_L => p[0] >= 0.0 && p[1] >= 0.0 && p[2] >= 0.0,
        TY_V | TY_I => {
            if ty == TY_V && !(p[8] >= 0.0) { return false; }
            p[0] == 0.0 || (p[0] == 1.0 && p[4] > 0.0 && p[5] > 0.0 && p[6] >= 0.0 && p[7] >= 0.0) || (p[0] == 2.0 && p[3] >= 0.0)
        }
        TY_D => p[0] > 0.0 && p[1] * p[2] > 0.0 && p[3] >= 0.0 && p[4] >= 0.0 && (p[4] == 0.0 || (p[5] > 0.0 && p[6] > 0.0)),
        TY_M => p[0] > 0.0 && p[2] >= 0.0 && p[3] > 0.0 && (p[4] == 1.0 || p[4] == -1.0),
        TY_Q => p[0] > 0.0 && p[1] > 0.0 && p[2] > 0.0 && p[3] >= 0.0 && p[4] >= 0.0 && (p[5] == 1.0 || p[5] == -1.0) && p[6] > 0.0,
        TY_G => p[0] > 0.0 && p[1] > 0.0,
        TY_OP => p[1] > 0.0 && p[2] > 0.0 && p[3] > 0.0 && p[4] >= 0.0 && p[5] >= 0.0 && p[6] >= 0.0 && p[7] > 0.0 && p[8] > 0.0 && (p[9] == 0.0 || (p[9] == 1.0 && p[10] > 0.0)) && p[11] >= 0.0 && (p[11] == 0.0 || p[12] >= 0.0 && p[13] > 0.0),
        TY_OC => p[0] > 0.0 && p[1] * p[2] > 0.0 && p[3] >= 0.0 && p[4] > 0.0,
        TY_SW => p[8] >= 0.0 && p[0] >= 0.0 && p[1] > 0.0 && (p[3] == 0.0 || p[3] == 1.0 || p[3] == 2.0 || (p[3] == 3.0 && p[4] > 0.0 && p[5] >= 0.0 && p[5] <= 1.0)),
        TY_REG => p[0] >= 0.0 && p[1] >= 0.0 && p[3] > 0.0 && p[5] >= 0.0 && (p[6] == 0.0 || p[6] == 1.0 || p[6] == 2.0) && p[4] >= 0.0 && p[7] >= 0.0 && p[8] >= 0.0 && p[9] >= 0.0 && p[10] >= 0.0 && p[11] >= 0.0 && p[15] >= 0.0 && (p[15] == 0.0 || (p[7] > p[15] && p[0] > 0.0)),
        _ => false,
    }
}
fn par_nodes_ok(ty: i32, p: &[f64], nn: usize) -> bool {
    let good = |v: f64| v >= 0.0 && v < nn as f64 && v == v.floor();
    if ty == TY_REG { return good(p[12]) && (p[13] == -1.0 || good(p[13])); }
    if ty == TY_OP { return good(p[0]); }
    true
}
fn input_ok(sm: &Sim) -> bool {
    let (ne, nn) = (sm.ne, sm.nn);
    if nn < 1 || sm.ty.len() < ne || sm.nd.len() < ne * 4 || sm.par.len() < ne * PW { return false; }
    for i in 0..ne { let p = &sm.par[i * PW..(i + 1) * PW]; if !par_ok(sm.ty[i], p) || !par_nodes_ok(sm.ty[i], p, nn) { return false; } }
    for i in 0..ne * 4 { if sm.nd[i] < 0 || sm.nd[i] as usize >= nn { return false; } }
    for &p in sm.probes.iter() { if p < 0 || p as usize >= nn + ne { return false; } }
    let f = &sm.opts;
    for i in 0..OPT_N { if !f[i].is_finite() { return false; } }
    if f[0] < 0.0 || !(f[4] == 1.0 || f[4] == 2.0) || !(f[5] > 0.0) || !(f[6] > 0.0) || !(f[7] > 0.0) || !(f[8] >= 1.0) || f[8] > MAX_STEPS
        || !(f[9] >= 1.0) || f[9] > MAX_ITER || !(f[11] > 0.0) || !(f[12] > 0.0) || !(f[13] > 0.0) { return false; }
    !(f[0] > 0.0) || (f[1] >= 0.0 && f[2] > 0.0 && f[3] >= f[2])
}

// ------------------------------------------------------------------ Löser
struct Eng {
    ne: usize,
    nn: usize,
    n1: usize,
    size: usize,
    ty: Vec<i32>,
    nd: Vec<i32>,
    par: Vec<f64>,
    branch: Vec<i32>,
    lte_mask: Vec<u8>,
    a: Vec<f64>,
    z: Vec<f64>,
    x: Vec<f64>,
    prev_v: Vec<f64>,
    prev_i: Vec<f64>,
    prev_vl: Vec<f64>,
    ic: Vec<f64>,
    junc: Vec<f64>,
    sws: Vec<u8>,
    on: Vec<u8>,
    cur: Vec<f64>,
    junc2: Vec<f64>,
    run: Vec<u8>, rs: Vec<f64>,
    ton: Vec<f64>,
    kink: bool,
    q0: f64,
    q1: f64,
    q2: f64,
    q3: f64,
    q4: f64,
    q5: f64,
    limited: bool, d_old: Vec<f64>,
    osc: bool,
    sing: bool,
    vlim: f64,
    has_nonlin: bool,
    has_vsw: bool,
    gmin: f64,
    reltol: f64,
    vntol: f64,
    abstol: f64,
    iters: f64,
    sw_osc: f64,
}

impl Eng {
    fn v(&self, n: i32) -> f64 { if n > 0 { self.x[(n - 1) as usize] } else { 0.0 } }

    fn new(ne: usize, nn: usize, ty: &[i32], nd: &[i32], par: &[f64], o: &[f64]) -> Eng {
        let mut branch = vec![-1i32; ne];
        let mut k = nn - 1;
        let mut has_nonlin = false;
        let mut has_vsw = false;
        let mut vmax = 0.0;
        for i in 0..ne {
            let t = ty[i];
            let o = i * PW;
            if t == TY_V {
                let v = if par[o] == 0.0 { par[o + 1].abs() } else if par[o] == 1.0 { max2(par[o + 1].abs(), par[o + 2].abs()) } else { par[o + 1].abs() + par[o + 2].abs() };
                if v > vmax { vmax = v; }
            }
            if t == TY_V || t == TY_L || t == TY_REG || t == TY_OP { branch[i] = k as i32; k += 1; }
            if t >= TY_M || t == TY_D || t == TY_REG || ((t == TY_C || t == TY_L) && par[i * PW + 2] > 0.0) { has_nonlin = true; }
            if t == TY_SW && par[i * PW + 3] == 0.0 { has_vsw = true; }
        }
        let mut lte_mask = vec![0u8; k];
        for i in 0..nn - 1 { lte_mask[i] = 1; }
        for i in 0..ne { if ty[i] == TY_L { lte_mask[branch[i] as usize] = 1; } }
        Eng {
            ne, nn, n1: nn - 1, size: k, ty: ty.to_vec(), nd: nd.to_vec(), par: par.to_vec(), branch, lte_mask,
            a: vec![0.0; k * k], z: vec![0.0; k], x: vec![0.0; k],
            prev_v: vec![0.0; nn], prev_i: vec![0.0; ne], prev_vl: vec![0.0; ne], ic: vec![0.0; ne],
            junc: vec![0.0; ne], sws: vec![0u8; ne], on: vec![0u8; ne], cur: vec![0.0; ne],
            junc2: vec![0.0; ne], run: vec![0u8; ne], rs: vec![0.0; k], ton: vec![0.0; ne], kink: false, q0: 0.0, q1: 0.0, q2: 0.0, q3: 0.0, q4: 0.0, q5: 0.0,
            limited: false, d_old: vec![0.0; k], osc: false, sing: false, vlim: if vmax * 0.1 > 5.0 { vmax * 0.1 } else { 5.0 }, has_nonlin, has_vsw, gmin: o[11], reltol: o[5], vntol: o[6], abstol: o[7], iters: 0.0, sw_osc: 0.0,
        }
    }

    fn wave_at(&self, o: usize, t: f64) -> f64 {
        let par = &self.par;
        let kind = par[o];
        if kind == 0.0 { return par[o + 1]; }
        if kind == 2.0 {
            let vo = par[o + 1]; let va = par[o + 2]; let f = par[o + 3]; let td = par[o + 4];
            if t < td { return vo; }
            return vo + va * sin_turn(frac((t - td) * f));
        }
        let v1 = par[o + 1]; let v2 = par[o + 2]; let td = par[o + 3]; let tr = par[o + 4]; let tf = par[o + 5]; let pw = par[o + 6]; let per = par[o + 7];
        if t < td { return v1; }
        let mut tt = t - td;
        if per > 0.0 { tt = tt - (tt / per).floor() * per; }
        if tt < tr { return v1 + (v2 - v1) * tt / tr; }
        if tt < tr + pw { return v2; }
        if tt < tr + pw + tf { return v2 + (v1 - v2) * (tt - tr - pw) / tf; }
        v1
    }

    fn next_break(&self, t: f64, eps: f64) -> f64 {
        let mut best = f64::INFINITY;
        let par = &self.par;
        for i in 0..self.ne {
            let o = i * PW;
            let ty = self.ty[i];
            if ty == TY_V || ty == TY_I {
                let kind = par[o];
                if kind == 1.0 {
                    let td = par[o + 3]; let tr = par[o + 4]; let tf = par[o + 5]; let pw = par[o + 6]; let per = par[o + 7];
                    let mut k0 = 0.0;
                    let mut near = f64::INFINITY;
                    if per > 0.0 && t > td { k0 = ((t - td) / per).floor(); }
                    let nk = if per > 0.0 { 2 } else { 1 };
                    for j in 0..nk {
                        let b = td + (k0 + j as f64) * per;
                        let mut c = b; if c > t + eps && c < near { near = c; }
                        c = b + tr; if c > t + eps && c < near { near = c; }
                        c = b + tr + pw; if c > t + eps && c < near { near = c; }
                        c = b + tr + pw + tf; if c > t + eps && c < near { near = c; }
                    }
                    if per > 0.0 && near == f64::INFINITY { near = t + 2.0 * eps; }
                    if near < best { best = near; }
                } else if kind == 2.0 {
                    let td = par[o + 4]; if td > t + eps && td < best { best = td; }
                }
            } else if ty == TY_SW && par[o + 3] == 3.0 {
                let f = par[o + 4]; let duty = par[o + 5]; let delay = par[o + 6];
                let tp = 1.0 / f;
                let mut k0 = 0.0;
                let mut near = f64::INFINITY;
                if t > delay { k0 = ((t - delay) / tp).floor(); }
                for j in 0..2 {
                    let b = delay + (k0 + j as f64) * tp;
                    let mut c = b; if c > t + eps && c < near { near = c; }
                    c = b + duty * tp; if c > t + eps && c < near { near = c; }
                }
                if near == f64::INFINITY { near = t + 2.0 * eps; }
                if near < best { best = near; }
            } else if ty == TY_REG && par[o + 8] > 0.0 && self.run[i] != 0 { let c = self.ton[i] + par[o + 8]; if c > t + eps && c < best { best = c; } }
        }
        best
    }

    fn limit_j(&mut self, vnew: f64, vold: f64, nvt: f64, vcrit: f64) -> f64 {
        if vnew > 0.0 && vnew > vcrit && (vnew - vold).abs() > 2.0 * nvt {
            self.limited = true;
            if vold > 0.0 { let arg = 1.0 + (vnew - vold) / nvt; return if arg > 0.0 { vold + nvt * lnd(arg) } else { vcrit }; }
            return nvt * lnd(vnew / nvt);
        }
        vnew
    }

    fn ctrl_closed(&self, i: usize) -> bool {
        let o = i * PW; let q = i * 4;
        self.par[o + 7] * (self.v(self.nd[q + 2]) - self.v(self.nd[q + 3])) > self.par[o + 2] - (if self.sws[i] != 0 { self.par[o + 8] } else { 0.0 })
    }
    fn set_switches(&mut self, tmid: f64) {
        for i in 0..self.ne {
            if self.ty[i] != TY_SW { continue; }
            let o = i * PW; let mode = self.par[o + 3];
            if mode == 1.0 { self.sws[i] = 1; }
            else if mode == 2.0 { self.sws[i] = 0; }
            else if mode == 3.0 {
                let f = self.par[o + 4]; let duty = self.par[o + 5]; let delay = self.par[o + 6];
                self.sws[i] = if tmid >= delay && frac((tmid - delay) * f) < duty { 1 } else { 0 };
            } else { self.sws[i] = if self.ctrl_closed(i) { 1 } else { 0 }; }
        }
    }
    fn update_vswitches(&mut self) -> bool {
        let mut changed = false;
        for i in 0..self.ne {
            if self.ty[i] != TY_SW || self.par[i * PW + 3] != 0.0 { continue; }
            let s = if self.ctrl_closed(i) { 1 } else { 0 };
            if s != self.sws[i] { self.sws[i] = s; changed = true; }
        }
        changed
    }

    fn stamp_g(&mut self, a: i32, b: i32, g: f64) {
        let size = self.size;
        if a > 0 { let i = (a - 1) as usize; self.a[i * size + i] += g; }
        if b > 0 { let i = (b - 1) as usize; self.a[i * size + i] += g; }
        if a > 0 && b > 0 { let (i, j) = ((a - 1) as usize, (b - 1) as usize); self.a[i * size + j] -= g; self.a[j * size + i] -= g; }
    }
    fn stamp_shunt(&mut self, a: i32, b: i32, g: f64, dc: bool) {
        let size = self.size;
        if a > 0 { let i = (a - 1) as usize; self.a[i * size + i] += g; if !dc { self.z[i] += g * self.prev_v[a as usize]; } }
        if b > 0 { let i = (b - 1) as usize; self.a[i * size + i] += g; if !dc { self.z[i] += g * self.prev_v[b as usize]; } }
    }
    fn stamp_i(&mut self, a: i32, b: i32, i: f64) {
        if a > 0 { self.z[(a - 1) as usize] -= i; }
        if b > 0 { self.z[(b - 1) as usize] += i; }
    }
    fn add_a(&mut self, row: usize, col: usize, v: f64) { let s = self.size; self.a[row * s + col] += v; }
    fn dep(&mut self, n: i32, m: i32, g: f64) { if n > 0 && m > 0 { let s = self.size; self.a[(n - 1) as usize * s + (m - 1) as usize] += g; } }

    fn cap_ext(&mut self, ei: usize, u: f64, dt: f64, alpha: f64, upd: bool) {
        let o = ei * PW;
        let c = self.par[o]; let esr = self.par[o + 1]; let u0 = self.par[o + 2]; let n = self.par[o + 3]; let v0 = self.prev_i[ei]; let h = alpha / dt;
        if u0 == 0.0 {
            let g = h * c; let d = 1.0 + g * esr;
            self.q0 = (g * (u - v0) - (alpha - 1.0) * self.ic[ei]) / d; self.q1 = g / d; self.q2 = u - esr * self.q0;
            return;
        }
        let mut v = self.junc[ei]; let mut ik = 0.0; let mut gk = 0.0;
        for p in 0..2 {
            let m = 0.5 * (v + v0); let w = 0.5 * (v - v0);
            let dq = w * (0.5688888888888889 * cap_at(c, u0, n, m) + 0.47862867049936647 * (cap_at(c, u0, n, m - 0.5384693101056831 * w) + cap_at(c, u0, n, m + 0.5384693101056831 * w)) + 0.23692688505618908 * (cap_at(c, u0, n, m - 0.906179845938664 * w) + cap_at(c, u0, n, m + 0.906179845938664 * w)));
            ik = h * dq - (alpha - 1.0) * self.ic[ei]; gk = h * cap_at(c, u0, n, v);
            if p == 1 || !upd { break; }
            v = u - esr * (ik + gk * (u - v)) / (1.0 + gk * esr);
        }
        if upd { self.junc[ei] = v; }
        let d = 1.0 + gk * esr;
        self.q0 = (ik + gk * (u - v)) / d; self.q1 = gk / d; self.q2 = u - esr * self.q0;
    }
    fn ind_at(&mut self, o: usize, i: f64) {
        let l = self.par[o]; let x = i / self.par[o + 2]; let r = 1.0 + x * x; let s = r.sqrt();
        self.q0 = l * (0.99 * i / s + 0.01 * i); self.q1 = l * (0.99 / (r * s) + 0.01);
    }
    fn dio_at(&mut self, o: usize, v: f64) {
        let is = self.par[o]; let nvt = self.par[o + 1] * self.par[o + 2]; let bv = self.par[o + 4];
        let ex = expl(v / nvt);
        self.q0 = is * (ex - 1.0); self.q1 = is * ex / nvt;
        if bv > 0.0 { let nz = self.par[o + 5]; let iz = self.par[o + 6]; let eb = expl(-(v + bv) / nz); self.q0 -= iz * (eb - expl(-bv / nz)); self.q1 += iz * eb / nz; }
    }
    fn dio_inner(&mut self, ei: usize, u: f64) -> f64 {
        let rs = self.par[ei * PW + 3];
        if rs == 0.0 { return u; }
        let v = self.junc[ei];
        self.dio_at(ei * PW, v);
        u - rs * (self.q0 + self.q1 * (u - v)) / (1.0 + self.q1 * rs)
    }
    fn mos_at(&mut self, ei: usize) {
        let o = ei * PW; let q = ei * 4;
        let k = self.par[o]; let vt0 = self.par[o + 1]; let la = self.par[o + 2]; let nv = self.par[o + 3]; let pol = self.par[o + 4];
        let vd = pol * self.v(self.nd[q]); let vs = pol * self.v(self.nd[q + 1]); let vg = pol * self.v(self.nd[q + 2]);
        let rev = vd < vs; let vds = if rev { vs - vd } else { vd - vs }; let x = (vg - (if rev { vd } else { vs }) - vt0) / (2.0 * nv);
        let vgt; let mut sg = 1.0;
        if x > 40.0 { vgt = 2.0 * nv * x; } else { let ex = expl(x); vgt = 2.0 * nv * lnd(1.0 + ex); sg = ex / (1.0 + ex); }
        let m = 1.0 + la * vds;
        let i; let gm; let gd;
        if vds < vgt { let f = k * (vgt - 0.5 * vds) * vds; i = f * m; gm = k * vds * m * sg; gd = k * (vgt - vds) * m + f * la; }
        else { let f = 0.5 * k * vgt * vgt; i = f * m; gm = k * vgt * m * sg; gd = f * la; }
        if rev { self.q0 = -pol * i; self.q1 = -gm; self.q2 = gm + gd; self.q3 = -gd; } else { self.q0 = pol * i; self.q1 = gm; self.q2 = gd; self.q3 = -gm - gd; }
    }
    fn bjt_at(&mut self, o: usize, be: f64, bc: f64) {
        let is = self.par[o]; let bf = self.par[o + 1]; let br = self.par[o + 2]; let vaf = self.par[o + 3]; let ikf = self.par[o + 4]; let vt = self.par[o + 6];
        let eb = expl(be / vt); let ec = expl(bc / vt);
        let ibe = is * (eb - 1.0); let ibc = is * (ec - 1.0); let gbe = is * eb / vt; let gbc = is * ec / vt;
        let kq = if vaf > 0.0 { 1.0 - bc / vaf } else { 1.0 }; let sq = if ikf > 0.0 { (1.0 + 4.0 * ibe / ikf).sqrt() } else { 1.0 }; let f = 2.0 / (1.0 + sq); let di = ibe - ibc;
        self.q0 = di * kq * f - ibc / br; self.q1 = ibe / bf + ibc / br;
        self.q2 = gbe * kq * f - (if ikf > 0.0 { di * kq * f / (1.0 + sq) * 2.0 * gbe / (ikf * sq) } else { 0.0 });
        self.q3 = -gbc * kq * f - (if vaf > 0.0 { di * f / vaf } else { 0.0 }) - gbc / br;
        self.q4 = gbe / bf; self.q5 = gbc / br;
    }
    fn op_at(&mut self, ei: usize, vd: f64, dt: f64, alpha: f64) {
        let o = ei * PW; let a0 = self.par[o + 1]; let w = self.par[o + 2]; let sr = self.par[o + 3]; let comp = self.par[o + 9] == 1.0; let yr = if comp { 0.5 } else { 0.0 };
        let t = tanhd(w * vd / sr);
        let up = if comp { 1.0 } else { self.v(self.par[o] as i32) - self.v(self.nd[ei * 4 + 1]) - self.par[o + 5] }; let lo = if comp { 0.0 } else { self.par[o + 6] };
        let y; let dy;
        if dt > 0.0 { let den = alpha / dt + w / a0; y = yr + (sr * t + alpha * (self.prev_i[ei] - yr) / dt + (alpha - 1.0) * self.prev_vl[ei]) / den; dy = w * (1.0 - t * t) / den; }
        else { y = yr + a0 * sr / w * t; dy = a0 * (1.0 - t * t); }
        self.q3 = sr * t - (y - yr) * w / a0;
        if y > up { self.q0 = up; self.q1 = 0.0; self.q2 = 1.0; self.q3 = 0.0; } else if y < lo { self.q0 = lo; self.q1 = 0.0; self.q2 = 2.0; self.q3 = 0.0; } else { self.q0 = y; self.q1 = dy; self.q2 = 0.0; }
    }
    fn op_powered(&self, ei: usize) -> bool { let o = ei * PW; self.v(self.par[o] as i32) - self.v(self.nd[ei * 4 + 1]) > (if self.par[o + 9] == 1.0 { 1.0 } else { self.par[o + 5] + self.par[o + 6] + 0.1 }) }
    fn op_state(&mut self, i: usize, dt: f64, alpha: f64) {
        if !self.op_powered(i) { self.prev_i[i] = if self.par[i * PW + 9] == 1.0 { 1.0 } else { self.par[i * PW + 6] }; self.prev_vl[i] = 0.0; return; }
        let vd = self.v(self.nd[i * 4 + 2]) - self.v(self.nd[i * 4 + 3]);
        self.op_at(i, vd, dt, alpha);
        self.prev_i[i] = self.q0; self.prev_vl[i] = if dt > 0.0 { self.q3 } else { 0.0 };
    }
    fn reg_enabled(&self, ei: usize) -> bool {
        let o = ei * PW; let q = ei * 4; let g = self.v(self.nd[q + 2]); let en = self.par[o + 13];
        if !(self.v(self.nd[q]) - g > self.par[o + 9] - (if self.run[ei] != 0 { self.par[o + 10] } else { 0.0 })) { return false; }
        en < 0.0 || self.v(en as i32) - g > self.par[o + 14]
    }

    fn assemble(&mut self, t: f64, dt: f64, alpha: f64, scale: f64, gmin: f64) {
        let size = self.size;
        let n1 = self.n1;
        for v in self.a.iter_mut() { *v = 0.0; }
        for v in self.z.iter_mut() { *v = 0.0; }
        self.limited = false;
        for i in 0..n1 { self.a[i * size + i] += gmin; }
        for ei in 0..self.ne {
            let o = ei * PW; let q = ei * 4;
            let a = self.nd[q]; let b = self.nd[q + 1];
            match self.ty[ei] {
                TY_R => { let g = 1.0 / max2(self.par[o], RMIN); self.stamp_g(a, b, g); if g > GSHUNT { self.stamp_shunt(a, b, g * 1e-14, true); } }
                TY_C => {
                    if dt > 0.0 && self.par[o + 1] + self.par[o + 2] > 0.0 {
                        let u = self.v(a) - self.v(b);
                        self.cap_ext(ei, u, dt, alpha, true);
                        let (i, g) = (self.q0, self.q1);
                        self.stamp_g(a, b, g); self.stamp_shunt(a, b, g * 1e-10, false); self.stamp_i(a, b, i - g * u);
                    } else if dt > 0.0 {
                        let g = alpha * self.par[o] / dt;
                        self.stamp_g(a, b, g);
                        self.stamp_shunt(a, b, g * 1e-10, false);
                        let i0 = -g * (self.prev_v[a as usize] - self.prev_v[b as usize]) - (alpha - 1.0) * self.ic[ei];
                        self.stamp_i(a, b, i0);
                    }
                }
                TY_L => {
                    let k = self.branch[ei] as usize; let rs = self.par[o + 1];
                    if a > 0 { self.add_a((a - 1) as usize, k, 1.0); self.add_a(k, (a - 1) as usize, 1.0); }
                    if b > 0 { self.add_a((b - 1) as usize, k, -1.0); self.add_a(k, (b - 1) as usize, -1.0); }
                    if dt > 0.0 && self.par[o + 2] > 0.0 {
                        let i = self.x[k];
                        let i0 = self.prev_i[ei];
                        self.ind_at(o, i0); let f0 = self.q0;
                        self.ind_at(o, i); let gl = alpha * self.q1 / dt;
                        self.a[k * size + k] -= gl + rs;
                        self.z[k] = alpha * (self.q0 - f0) / dt - gl * i - (alpha - 1.0) * self.prev_vl[ei];
                    } else if dt > 0.0 {
                        let gl = alpha * self.par[o] / dt;
                        self.a[k * size + k] -= gl + rs;
                        self.z[k] = -gl * self.prev_i[ei] - (alpha - 1.0) * self.prev_vl[ei];
                    } else { self.a[k * size + k] -= rs; self.z[k] = 0.0; }
                }
                TY_V => {
                    let k = self.branch[ei] as usize;
                    if a > 0 { self.add_a((a - 1) as usize, k, 1.0); self.add_a(k, (a - 1) as usize, 1.0); }
                    if b > 0 { self.add_a((b - 1) as usize, k, -1.0); self.add_a(k, (b - 1) as usize, -1.0); }
                    self.a[k * size + k] -= self.par[o + 8];
                    self.z[k] = self.wave_at(o, t) * scale;
                }
                TY_I => { let w = self.wave_at(o, t) * scale; self.stamp_i(a, b, w); }
                TY_D => {
                    let is = self.par[o]; let nvt = self.par[o + 1] * self.par[o + 2]; let u = self.v(a) - self.v(b); let rs = self.par[o + 3]; let bv = self.par[o + 4];
                    let vcrit = nvt * lnd(nvt / (SQRT2 * is));
                    let mut v = self.dio_inner(ei, u);
                    let jo = self.junc[ei];
                    v = self.limit_j(v, jo, nvt, vcrit);
                    if bv > 0.0 && v < -bv { let nz = self.par[o + 5]; let iz = self.par[o + 6]; v = -bv - self.limit_j(-(v + bv), -(jo + bv), nz, nz * lnd(nz / (SQRT2 * iz))); }
                    self.junc[ei] = v;
                    self.dio_at(o, v);
                    let d = 1.0 + self.q1 * rs; let g = self.q1 / d + GDEV;
                    let i0 = (self.q0 - self.q1 * v) / d;
                    self.stamp_g(a, b, g); self.stamp_i(a, b, i0);
                }
                TY_M => {
                    let g = self.nd[q + 2];
                    self.mos_at(ei);
                    let (i, d1, d2, d3) = (self.q0, self.q1, self.q2, self.q3);
                    let ie = i - d1 * self.v(g) - d2 * self.v(a) - d3 * self.v(b);
                    self.dep(a, g, d1); self.dep(a, a, d2); self.dep(a, b, d3);
                    self.dep(b, g, -d1); self.dep(b, a, -d2); self.dep(b, b, -d3);
                    self.stamp_i(a, b, ie); self.stamp_g(a, b, GDEV);
                }
                TY_Q => {
                    let n = self.nd[q + 2]; let pol = self.par[o + 5]; let vt = self.par[o + 6]; let vcrit = vt * lnd(vt / (SQRT2 * self.par[o]));
                    let (j1, j2) = (self.junc[ei], self.junc2[ei]);
                    let ube = pol * (self.v(n) - self.v(b)); let ubc = pol * (self.v(n) - self.v(a));
                    let be = self.limit_j(ube, j1, vt, vcrit); let bc = self.limit_j(ubc, j2, vt, vcrit);
                    self.junc[ei] = be; self.junc2[ei] = bc;
                    self.bjt_at(o, be, bc);
                    let (d0, d1, d2, d3, d4, d5) = (self.q0, self.q1, self.q2, self.q3, self.q4, self.q5);
                    let ic = pol * (d0 - d2 * be - d3 * bc); let ib = pol * (d1 - d4 * be - d5 * bc);
                    self.dep(a, n, d2 + d3); self.dep(a, b, -d2); self.dep(a, a, -d3);
                    self.dep(n, n, d4 + d5); self.dep(n, b, -d4); self.dep(n, a, -d5);
                    self.dep(b, n, -(d2 + d3 + d4 + d5)); self.dep(b, b, d2 + d4); self.dep(b, a, d3 + d5);
                    self.stamp_i(a, b, ic); self.stamp_i(n, b, ib); self.stamp_g(n, b, GDEV); self.stamp_g(n, a, GDEV);
                }
                TY_G => {
                    let c = self.nd[q + 2]; let d = self.nd[q + 3]; let v = self.v(c) - self.v(d); let gm = self.par[o]; let li = self.par[o + 1];
                    let t1 = tanhd(gm * v / li); let g = gm * (1.0 - t1 * t1);
                    self.dep(a, c, g); self.dep(a, d, -g); self.dep(b, c, -g); self.dep(b, d, g);
                    self.stamp_i(a, b, li * t1 - g * v);
                }
                TY_OC => {
                    let c = self.nd[q + 2]; let d = self.nd[q + 3]; let is = self.par[o]; let nvt = self.par[o + 1] * self.par[o + 2]; let ctr = self.par[o + 3]; let v0 = self.par[o + 4];
                    let ul = self.v(c) - self.v(d); let jo = self.junc[ei];
                    let v = self.limit_j(ul, jo, nvt, nvt * lnd(nvt / (SQRT2 * is))); self.junc[ei] = v;
                    let ex = expl(v / nvt); let il = is * (ex - 1.0); let gl = is * ex / nvt;
                    self.stamp_g(c, d, gl + GDEV); self.stamp_i(c, d, il - gl * v);
                    let ce = self.v(a) - self.v(b); let t1 = if ce > 0.0 { tanhd(ce / v0) } else { 0.0 };
                    let g1 = ctr * gl * t1; let g2 = if ce > 0.0 && il > 0.0 { ctr * il * (1.0 - t1 * t1) / v0 } else { 0.0 };
                    self.dep(a, c, g1); self.dep(a, d, -g1); self.dep(b, c, -g1); self.dep(b, d, g1);
                    self.stamp_g(a, b, g2 + GDEV); self.stamp_i(a, b, ctr * il * t1 - g1 * v - g2 * ce);
                }
                TY_OP => {
                    let k = self.branch[ei] as usize; let c = self.nd[q + 2]; let d = self.nd[q + 3]; let vcc = self.par[o] as i32; let comp = self.par[o + 9] == 1.0;
                    if (if dt > 0.0 { self.run[ei] == 0 } else { !self.op_powered(ei) }) { self.add_a(k, k, 1.0); continue; }
                    let mut vd = self.v(c) - self.v(d);
                    self.op_at(ei, vd, dt, alpha);
                    let mut reg = self.q2 as u8; let mut y = self.q0; let mut dy = self.q1;
                    let old = self.on[ei] % 4; let up = if comp { 1.0 } else { self.v(vcc) - self.v(b) - self.par[o + 5] }; let lo = if comp { 0.0 } else { self.par[o + 6] };
                    if (old == 1 && reg == 2) || (old == 2 && reg == 1) {
                        reg = 0; self.limited = true;
                        self.op_at(ei, 0.0, dt, alpha);
                        let s = if dt > 0.0 { self.par[o + 2] / (alpha / dt + self.par[o + 2] / self.par[o + 1]) } else { self.par[o + 1] };
                        let y0 = if self.q2 == 0.0 { self.q0 } else if self.q2 == 1.0 { up } else { lo };
                        y = 0.5 * (up + lo); dy = s; vd = (y - y0) / s;
                    }
                    if comp {
                        self.on[ei] = reg;
                        self.add_a(k, k, 1.0);
                        let vo = self.v(a) - self.v(b); let v0 = self.par[o + 10]; let t1 = tanhd(vo / v0); let is = self.par[o + 8]; let g1 = -dy * is * t1; let g2 = (1.0 - y) * is * (1.0 - t1 * t1) / v0;
                        self.dep(a, c, g1); self.dep(a, d, -g1); self.dep(b, c, -g1); self.dep(b, d, g1);
                        self.stamp_g(a, b, g2 + GDEV); self.stamp_i(a, b, (1.0 - y) * is * t1 - g1 * vd - g2 * vo);
                        continue;
                    }
                    let x = self.x[k]; let ol = (self.on[ei] - old) / 4; let vo = self.v(a) - self.v(b);
                    let mut lim = ol;
                    let isl = self.par[o + 11]; let vk = self.par[o + 12]; let gs = self.par[o + 13]; let low = if vo > vk { isl + gs * (vo - vk) } else { isl };
                    if ol == 0 { lim = if -x > self.par[o + 7] { 1 } else if x > self.par[o + 8] { 2 } else if isl > 0.0 && x > low { 3 } else { 0 }; }
                    else if if ol == 1 { vo > y } else { vo < y } { lim = 0; }
                    else if ol == 2 && isl > 0.0 && low < self.par[o + 8] { lim = 3; }
                    else if ol == 3 && x > self.par[o + 8] { lim = 2; }
                    if lim != ol { self.limited = true; }
                    self.on[ei] = reg + 4 * lim;
                    let ret = if x < 0.0 { vcc } else { b };
                    if a > 0 { self.add_a((a - 1) as usize, k, 1.0); }
                    if ret > 0 { self.add_a((ret - 1) as usize, k, -1.0); }
                    if lim == 3 {
                        let gl = if vo > vk { gs } else { 0.0 };
                        self.add_a(k, k, 1.0); self.z[k] = isl - gl * vk;
                        if a > 0 { self.add_a(k, (a - 1) as usize, -gl); }
                        if b > 0 { self.add_a(k, (b - 1) as usize, gl); }
                        continue;
                    }
                    if lim != 0 { self.add_a(k, k, 1.0); self.z[k] = if lim == 1 { -self.par[o + 7] } else { self.par[o + 8] }; continue; }
                    if a > 0 { self.add_a(k, (a - 1) as usize, 1.0); }
                    if b > 0 { self.add_a(k, (b - 1) as usize, -1.0); }
                    let rout = self.par[o + 4]; self.add_a(k, k, -rout);
                    if reg == 1 { if vcc > 0 { self.add_a(k, (vcc - 1) as usize, -1.0); } if b > 0 { self.add_a(k, (b - 1) as usize, 1.0); } self.z[k] = -self.par[o + 5]; }
                    else { if c > 0 { self.add_a(k, (c - 1) as usize, -dy); } if d > 0 { self.add_a(k, (d - 1) as usize, dy); } self.z[k] = y - dy * vd; }
                }
                TY_SW => {
                    let r = if self.sws[ei] != 0 { self.par[o] } else { self.par[o + 1] };
                    let g = 1.0 / max2(r, RMIN);
                    self.stamp_g(a, b, g);
                    if g > GSHUNT { self.stamp_shunt(a, b, g * 1e-14, true); }
                }
                TY_REG => {
                    let k = self.branch[ei] as usize; let inn = a; let out = b; let gnd = self.nd[q + 2];
                    let vset = self.par[o]; let drop = self.par[o + 1]; let iq = self.par[o + 2]; let eff = self.par[o + 3]; let rdrop = self.par[o + 4]; let rout = self.par[o + 5]; let kind = self.par[o + 6]; let ilim = self.par[o + 7]; let vref = self.par[o + 11]; let fb = self.par[o + 12] as i32;
                    let g0 = self.v(gnd); let vin = self.v(inn) - g0; let vo = self.v(out) - g0;
                    let enabled = if dt > 0.0 { self.run[ei] != 0 && vin > 0.05 } else { self.reg_enabled(ei) };
                    let mut ss = scale;
                    if dt > 0.0 && self.par[o + 8] > 0.0 { ss = if self.run[ei] != 0 { (t - self.ton[ei]) / self.par[o + 8] } else { 0.0 }; if ss > 1.0 { ss = 1.0; } }
                    let tgt = (if vref > 0.0 { vref } else { vset }) * ss; let sn = if vref > 0.0 { self.v(fb) - g0 } else { vo }; let rr = if vref > 0.0 { rout * vref / vset } else { rout };
                    let io = -self.x[k]; let rd = rout + rdrop;
                    let old = self.on[ei];
                    let mut st = 0u8;
                    if enabled {
                        let lack = tgt - sn - rr * io; let room = if kind == 2.0 { 1.0 } else { vin - drop - rd * io - vo };
                        if old == 0 { st = if lack > 0.0 && room > 0.0 { if kind == 2.0 && dt > 0.0 && ilim > 0.0 && lack > rr * ilim { 3 } else if kind != 2.0 && vin - drop < vset * scale && vref == 0.0 { 2 } else { 1 } } else { 0 }; }
                        else if old == 3 { st = if lack < 0.0 || (dt == 0.0 && self.par[o + 15] > 0.0 && vo < -1e-9) { 1 } else if room < 0.0 { 2 } else { 3 }; }
                        else if io < -self.abstol { st = 0; }
                        else if ilim > 0.0 && io > ilim { st = 3; }
                        else if old == 1 { st = if room < -1e-9 { 2 } else { 1 }; }
                        else { st = if lack < -1e-9 { 1 } else { 2 }; }
                    }
                    if st != old { self.on[ei] = st; self.limited = true; }
                    if out > 0 { self.add_a((out - 1) as usize, k, 1.0); }
                    if gnd > 0 { self.add_a((gnd - 1) as usize, k, -1.0); }
                    if st == 0 { self.a[k * size + k] += 1.0; self.z[k] = 0.0; }
                    else {
                        if st == 3 {
                            let isc = self.par[o + 15]; let sl = if isc > 0.0 && vo > 0.0 && vo < vset { (ilim - isc) / vset } else { 0.0 };
                            self.a[k * size + k] += 1.0; self.z[k] = if isc > 0.0 && vo < vset { -isc } else { -ilim };
                            if sl > 0.0 { if out > 0 { self.add_a(k, (out - 1) as usize, sl); } if gnd > 0 { self.add_a(k, (gnd - 1) as usize, -sl); } }
                        }
                        else if st == 1 && vref > 0.0 {
                            if fb > 0 { self.add_a(k, (fb - 1) as usize, 1.0); }
                            if gnd > 0 { self.add_a(k, (gnd - 1) as usize, -1.0); }
                            self.a[k * size + k] -= rr; self.z[k] = tgt;
                        } else {
                            if out > 0 { self.add_a(k, (out - 1) as usize, 1.0); }
                            if gnd > 0 { self.add_a(k, (gnd - 1) as usize, -1.0); }
                            if st == 1 { self.a[k * size + k] -= rout; self.z[k] = tgt; }
                            else {
                                self.a[k * size + k] -= rd;
                                if inn > 0 { self.add_a(k, (inn - 1) as usize, -1.0); }
                                if gnd > 0 { self.add_a(k, (gnd - 1) as usize, 1.0); }
                                self.z[k] = -drop;
                            }
                        }
                        if kind == 0.0 { if inn > 0 { self.add_a((inn - 1) as usize, k, -1.0); } if gnd > 0 { self.add_a((gnd - 1) as usize, k, 1.0); } }
                        else {
                            let pe = (vo + rout * io) * io; let iin = pe / (eff * vin); let gi = (vo + 2.0 * rout * io) / (eff * vin); let go = io / (eff * vin); let gv = -iin / vin;
                            if inn > 0 { self.add_a((inn - 1) as usize, k, -gi); }
                            if gnd > 0 { self.add_a((gnd - 1) as usize, k, gi); }
                            self.dep(inn, out, go); self.dep(inn, gnd, -go - gv); self.dep(inn, inn, gv);
                            self.dep(gnd, out, -go); self.dep(gnd, gnd, go + gv); self.dep(gnd, inn, -gv);
                            self.stamp_i(inn, gnd, iin - gi * io - go * vo - gv * vin);
                        }
                    }
                    if enabled { self.stamp_i(inn, gnd, iq); } else { self.stamp_g(inn, gnd, GOFF); }
                }
                _ => {}
            }
        }
    }

    fn lu(&mut self) -> bool {
        let n = self.size;
        let a = &mut self.a; let z = &mut self.z; let rs = &mut self.rs;
        // Pivotwahl gemessen am größten Eintrag der Zeile (Begründung in engine.ts)
        for r in 0..n { let mut m = 0.0f64; for k in 0..n { let v = a[r * n + k].abs(); if v > m { m = v; } } if !(m > 0.0) { return false; } rs[r] = 1.0 / m; }
        for c in 0..n {
            let mut p = c; let mut m = a[c * n + c].abs() * rs[c];
            for r in c + 1..n { let v = a[r * n + c].abs() * rs[r]; if v > m { m = v; p = r; } }
            if a[p * n + c].abs() < 1e-18 { return false; }
            if p != c {
                for k in c..n { let t = a[c * n + k]; a[c * n + k] = a[p * n + k]; a[p * n + k] = t; }
                let t = z[c]; z[c] = z[p]; z[p] = t; rs[p] = rs[c];
            }
            let piv = a[c * n + c];
            for r in c + 1..n {
                let f = a[r * n + c] / piv;
                if f == 0.0 { continue; }
                for k in c + 1..n { a[r * n + k] -= f * a[c * n + k]; }
                z[r] -= f * z[c];
            }
        }
        for r in (0..n).rev() {
            let mut s = z[r];
            for k in r + 1..n { s -= a[r * n + k] * z[k]; }
            z[r] = s / a[r * n + r];
        }
        true
    }

    fn newton(&mut self, t: f64, dt: f64, alpha: f64, scale: f64, gmin: f64, max_it: i32) -> bool {
        let size = self.size; let n1 = self.n1;
        if size == 0 { return true; }
        let mut damp = 1.0;
        for it in 0..max_it {
            self.iters += 1.0;
            self.assemble(t, dt, alpha, scale, gmin);
            if !self.lu() { self.sing = true; return false; }
            let mut max_d = 0.0;
            for i in 0..n1 { let d = (self.z[i] - self.x[i]).abs(); if d > max_d { max_d = d; } }
            let mut f = if self.has_nonlin && max_d > self.vlim { self.vlim / max_d } else { 1.0 };
            // Pendeln zwischen zwei Näherungen: Schritt halbieren, sonst wieder verdoppeln
            if self.has_nonlin && it >= 10 {
                let mut s = 0.0;
                for i in 0..n1 { s += (self.z[i] - self.x[i]) * self.d_old[i]; }
                if s < 0.0 { if damp > 0.02 { damp *= 0.5; } } else if damp < 1.0 { damp *= 2.0; }
                f *= damp;
            }
            if it >= 9 { for i in 0..n1 { self.d_old[i] = self.z[i] - self.x[i]; } }
            let mut conv = (max_d < 1e-9 || f == 1.0) && !self.limited;
            for i in 0..size {
                let d = (self.z[i] - self.x[i]) * f;
                let tol = if i < n1 { self.vntol + self.reltol * self.z[i].abs() } else { self.abstol + self.reltol * self.z[i].abs() };
                if d.abs() > tol { conv = false; }
                self.x[i] += d;
                if !self.x[i].is_finite() { return false; }
            }
            if !self.has_nonlin { return true; }
            if conv && it > 0 { return true; }
        }
        false
    }

    fn solve_step(&mut self, t: f64, dt: f64, alpha: f64, scale: f64, gmin: f64, max_it: i32) -> bool {
        self.osc = false; self.sing = false;
        self.set_switches(if dt > 0.0 { t - dt / 2.0 } else { t });
        for _pass in 0..6 {
            if !self.newton(t, dt, alpha, scale, gmin, max_it) { return false; }
            if !self.has_vsw { return true; }
            if !self.update_vswitches() { return true; }
        }
        self.osc = true;
        true
    }

    fn zero(&mut self) {
        for v in self.x.iter_mut() { *v = 0.0; }
        for v in self.junc.iter_mut() { *v = 0.0; }
        for v in self.junc2.iter_mut() { *v = 0.0; }
        for v in self.on.iter_mut() { *v = 0; }
        for v in self.sws.iter_mut() { *v = 0; }
    }

    fn dc_op(&mut self, max_it: i32) -> i32 {
        self.zero();
        let g0 = self.gmin;
        if self.solve_step(0.0, 0.0, 1.0, 1.0, g0, max_it) { return 0; }
        let sing = self.sing;
        self.zero();
        let mut x0 = vec![0.0f64; self.size]; let mut j0 = vec![0.0f64; self.ne]; let mut on0 = vec![0u8; self.ne]; let mut k0 = vec![0.0f64; self.ne]; let mut sw0 = vec![0u8; self.ne];
        let mut s = 0.0f64; let mut ds = 0.1f64;
        for _n in 0..200 {
            let mut sn = s + ds; if sn > 1.0 - 1e-9 { sn = 1.0; }
            if self.solve_step(0.0, 0.0, 1.0, sn, g0, max_it) {
                if sn == 1.0 { return 1; }
                s = sn; x0.copy_from_slice(&self.x); j0.copy_from_slice(&self.junc); on0.copy_from_slice(&self.on); k0.copy_from_slice(&self.junc2); sw0.copy_from_slice(&self.sws);
                ds = if ds * 2.0 < 0.1 { ds * 2.0 } else { 0.1 };
            } else {
                self.x.copy_from_slice(&x0); self.junc.copy_from_slice(&j0); self.on.copy_from_slice(&on0); self.junc2.copy_from_slice(&k0); self.sws.copy_from_slice(&sw0);
                ds *= 0.25;
                if ds < 1e-5 { break; }
            }
        }
        self.zero();
        let mut ok = true;
        let mut g = 1e-2;
        let mut n = 0;
        while n < 11 && ok { let gg = if g > g0 { g } else { g0 }; ok = self.solve_step(0.0, 0.0, 1.0, 1.0, gg, max_it); g *= 0.1; n += 1; }
        if ok && self.solve_step(0.0, 0.0, 1.0, 1.0, g0, max_it) { return 2; }
        if sing { 4 } else { 3 }
    }

    fn eval_cur(&mut self, t: f64) {
        for i in 0..self.ne {
            let o = i * PW; let q = i * 4; let a = self.nd[q]; let b = self.nd[q + 1];
            let c = match self.ty[i] {
                TY_R => (self.v(a) - self.v(b)) / max2(self.par[o], RMIN),
                TY_C => self.ic[i],
                TY_L | TY_V => self.x[self.branch[i] as usize],
                TY_I => self.wave_at(o, t),
                TY_D => { let u = self.v(a) - self.v(b); let v = self.dio_inner(i, u); self.dio_at(o, v); self.q0 }
                TY_M => { self.mos_at(i); self.q0 }
                TY_Q => { let n = self.nd[q + 2]; let pol = self.par[o + 5]; let be = pol * (self.v(n) - self.v(b)); let bc = pol * (self.v(n) - self.v(a)); self.bjt_at(o, be, bc); pol * self.q0 }
                TY_G => self.par[o + 1] * tanhd(self.par[o] * (self.v(self.nd[q + 2]) - self.v(self.nd[q + 3])) / self.par[o + 1]),
                TY_OC => { let ce = self.v(a) - self.v(b); if ce > 0.0 { self.par[o + 3] * self.par[o] * (expl((self.v(self.nd[q + 2]) - self.v(self.nd[q + 3])) / (self.par[o + 1] * self.par[o + 2])) - 1.0) * tanhd(ce / self.par[o + 4]) } else { 0.0 } }
                TY_OP => if self.par[o + 9] == 0.0 { self.x[self.branch[i] as usize] } else if self.op_powered(i) { (1.0 - self.prev_i[i]) * self.par[o + 8] * tanhd((self.v(a) - self.v(b)) / self.par[o + 10]) } else { 0.0 },
                TY_SW => { let r = if self.sws[i] != 0 { self.par[o] } else { self.par[o + 1] }; (self.v(a) - self.v(b)) / max2(r, RMIN) }
                TY_REG => -self.x[self.branch[i] as usize],
                _ => 0.0,
            };
            self.cur[i] = c;
        }
    }

    fn commit(&mut self, t: f64, dt: f64, alpha: f64) {
        for i in 0..self.ne {
            let o = i * PW; let q = i * 4; let a = self.nd[q]; let b = self.nd[q + 1];
            if self.ty[i] == TY_C {
                if dt > 0.0 && self.par[o + 1] + self.par[o + 2] > 0.0 { let u = self.v(a) - self.v(b); self.cap_ext(i, u, dt, alpha, false); self.ic[i] = self.q0; self.prev_i[i] = self.q2; }
                else if dt > 0.0 {
                    let g = alpha * self.par[o] / dt;
                    self.ic[i] = g * ((self.v(a) - self.v(b)) - (self.prev_v[a as usize] - self.prev_v[b as usize])) - (alpha - 1.0) * self.ic[i];
                } else { self.ic[i] = 0.0; }
            } else if self.ty[i] == TY_L {
                let il = self.x[self.branch[i] as usize];
                self.prev_vl[i] = (self.v(a) - self.v(b)) - self.par[o + 1] * il;
                self.prev_i[i] = il;
            } else if self.ty[i] == TY_OP { self.op_state(i, dt, alpha); let en = if self.op_powered(i) { 1 } else { 0 }; if en != self.run[i] { self.run[i] = en; self.kink = true; } }
            else if self.ty[i] == TY_REG { let en = if self.reg_enabled(i) { 1 } else { 0 }; if en != self.run[i] { self.run[i] = en; self.ton[i] = t; self.kink = true; } }
        }
        for i in 1..self.nn { self.prev_v[i] = self.x[i - 1]; }
    }

    fn pred_err(&self, x_old: &[f64], x_prev: &[f64], dt: f64, dt_prev: f64, rel: f64, abs: f64) -> f64 {
        let f = dt / dt_prev;
        let mut ratio = 0.0f64;
        for i in 0..self.size {
            if self.lte_mask[i] == 0 { continue; }
            let pred = x_old[i] + (x_old[i] - x_prev[i]) * f;
            let err = (self.x[i] - pred).abs() * dt / (dt + dt_prev);
            let m = max2(self.x[i].abs(), x_old[i].abs());
            let r = err / (rel * m + abs);
            if r > ratio { ratio = r; }
        }
        ratio
    }
    fn slope_err(&mut self, dt: f64, alpha: f64, rel: f64, abs: f64) -> f64 {
        let mut ratio = 0.0f64;
        for i in 0..self.ne {
            let c = self.par[i * PW];
            if !(c > 0.0) { continue; }
            let (u, u0, d) = if self.ty[i] == TY_C && self.par[i * PW + 1] + self.par[i * PW + 2] > 0.0 {
                let ut = self.v(self.nd[i * 4]) - self.v(self.nd[i * 4 + 1]);
                self.cap_ext(i, ut, dt, alpha, false);
                let v0 = self.prev_i[i]; let un = self.par[i * PW + 2];
                (self.q2, v0, self.ic[i] / (if un > 0.0 { cap_at(c, un, self.par[i * PW + 3], v0) } else { c }))
            } else if self.ty[i] == TY_L && self.par[i * PW + 2] > 0.0 {
                let i0 = self.prev_i[i]; self.ind_at(i * PW, i0);
                (self.x[self.branch[i] as usize], i0, self.prev_vl[i] / self.q1)
            } else if self.ty[i] == TY_C {
                let a = self.nd[i * 4]; let b = self.nd[i * 4 + 1];
                (self.v(a) - self.v(b), self.prev_v[a as usize] - self.prev_v[b as usize], self.ic[i] / c)
            } else if self.ty[i] == TY_L { (self.x[self.branch[i] as usize], self.prev_i[i], self.prev_vl[i] / c) } else { continue; };
            let err = (u - (u0 + d * dt)).abs(); let m = max2(u.abs(), u0.abs());
            let r = err / (rel * m + abs);
            if r > ratio { ratio = r; }
        }
        ratio
    }
}

// ------------------------------------------------------------------ Puffer und Aufruf
#[derive(Default)]
struct Sim {
    ne: usize,
    nn: usize,
    np: usize,
    ty: Vec<i32>,
    nd: Vec<i32>,
    par: Vec<f64>,
    probes: Vec<i32>,
    opts: Vec<f64>,
    t: Vec<f64>,
    data: Vec<f64>,
    x: Vec<f64>,
    cur: Vec<f64>,
    stats: Vec<f64>,
}
thread_local! { static SIM: RefCell<Sim> = RefCell::new(Sim::default()); }

/// Eingabepuffer für ne Elemente, nn Knoten (inkl. Masse) und np aufgezeichnete Signale bereitstellen
#[unsafe(no_mangle)]
pub extern "C" fn sim_prep(ne: u32, nn: u32, np: u32) {
    SIM.with(|s| {
        let mut s = s.borrow_mut();
        s.ne = ne as usize; s.nn = nn as usize; s.np = np as usize;
        s.ty = vec![0; s.ne]; s.nd = vec![0; s.ne * 4]; s.par = vec![0.0; s.ne * PW];
        s.probes = vec![0; s.np]; s.opts = vec![0.0; OPT_N];
        s.t.clear(); s.data.clear(); s.x.clear(); s.cur.clear(); s.stats = vec![0.0; STAT_N];
    })
}
/// Zeiger auf Eingabefelder: 0 ty (i32), 1 nd (i32), 2 par (f64), 3 probes (i32), 4 opts (f64)
#[unsafe(no_mangle)]
pub extern "C" fn sim_ptr(k: u32) -> *mut u8 {
    SIM.with(|s| {
        let mut s = s.borrow_mut();
        match k {
            0 => s.ty.as_mut_ptr() as *mut u8,
            1 => s.nd.as_mut_ptr() as *mut u8,
            2 => s.par.as_mut_ptr() as *mut u8,
            3 => s.probes.as_mut_ptr() as *mut u8,
            _ => s.opts.as_mut_ptr() as *mut u8,
        }
    })
}
/// Zeiger auf Ergebnisse: 0 t, 1 data, 2 x, 3 cur, 4 stats (alle f64)
#[unsafe(no_mangle)]
pub extern "C" fn sim_out(k: u32) -> *const f64 {
    SIM.with(|s| {
        let s = s.borrow();
        match k { 0 => s.t.as_ptr(), 1 => s.data.as_ptr(), 2 => s.x.as_ptr(), 3 => s.cur.as_ptr(), _ => s.stats.as_ptr() }
    })
}
/// Länge des Lösungsvektors x
#[unsafe(no_mangle)]
pub extern "C" fn sim_xlen() -> u32 { SIM.with(|s| s.borrow().x.len() as u32) }

/// Rechnet; Rückgabe = Status (0 in Ordnung, 1 Arbeitspunkt ohne Konvergenz, 2 Zeitschritt ohne Lösung oder pendelnde Schalter,
/// 3 Schrittgrenze, 4 Eingabe unbrauchbar); Zeilenzahl in stats[8]
#[unsafe(no_mangle)]
pub extern "C" fn sim_run() -> i32 {
    SIM.with(|s| {
        let mut sref = s.borrow_mut();
        let sm = &mut *sref;
        let c_ne = sm.ne; let c_nn = sm.nn; let np = sm.np;
        sm.stats = vec![0.0f64; STAT_N];
        if !input_ok(sm) { sm.t = Vec::new(); sm.data = Vec::new(); sm.x = Vec::new(); sm.cur = vec![0.0; c_ne]; return 4; }
        let opts = sm.opts.clone();
        let mut e = Eng::new(c_ne, c_nn, &sm.ty, &sm.nd, &sm.par, &opts);
        let tstop = opts[0]; let dt_min = opts[2]; let method = opts[4];
        let max_steps = opts[8]; let max_it = opts[9] as i32; let uic = opts[10] != 0.0;
        let lte_rel = opts[12]; let lte_abs = opts[13]; let adaptive = opts[14] != 0.0;
        let mut t_out: Vec<f64> = Vec::new();
        let mut data: Vec<f64> = Vec::new();
        let mut stats = vec![0.0f64; STAT_N];
        let mut status = 0i32;
        let probes = sm.probes.clone();

        let record = |e: &mut Eng, tt: f64, t_out: &mut Vec<f64>, data: &mut Vec<f64>| {
            e.eval_cur(tt);
            t_out.push(tt);
            for j in 0..np {
                let p = probes[j];
                data.push(if (p as usize) < c_nn { e.v(p) } else { e.cur[p as usize - c_nn] });
            }
        };

        let mut dc_method = 0;
        if !uic {
            dc_method = e.dc_op(max_it);
            if dc_method >= 3 { status = 1; for v in e.x.iter_mut() { *v = f64::NAN; } }
            if e.osc { e.sw_osc += 1.0; }
            for i in 1..e.nn { e.prev_v[i] = e.x[i - 1]; }
            for i in 0..e.ne {
                if e.ty[i] == TY_L {
                    let k = e.branch[i] as usize;
                    e.prev_i[i] = e.x[k];
                    e.prev_vl[i] = (e.v(e.nd[i * 4]) - e.v(e.nd[i * 4 + 1])) - e.par[i * PW + 1] * e.prev_i[i];
                }
            }
            for i in 0..e.ne {
                if e.ty[i] == TY_C { e.prev_i[i] = e.v(e.nd[i * 4]) - e.v(e.nd[i * 4 + 1]); e.junc[i] = e.prev_i[i]; }
                else if e.ty[i] == TY_OP { e.op_state(i, 0.0, 1.0); e.run[i] = if e.op_powered(i) { 1 } else { 0 }; }
                else if e.ty[i] == TY_REG && e.reg_enabled(i) { e.run[i] = 1; e.ton[i] = -1e30; }
            }
        } else { for i in 0..e.ne { if e.ty[i] == TY_OP { e.op_state(i, 0.0, 1.0); } } }
        stats[5] = dc_method as f64; stats[6] = e.iters;
        record(&mut e, 0.0, &mut t_out, &mut data);
        if tstop > 0.0 && status == 0 {
            let mut time = 0.0f64;
            let mut dt_cap = opts[3];
            for i in 0..e.ne {
                let o = i * PW;
                let mut d = 0.0;
                if e.ty[i] == TY_V || e.ty[i] == TY_I {
                    if e.par[o] == 2.0 && e.par[o + 3] > 0.0 { d = 1.0 / (e.par[o + 3] * SIN_PTS); }
                    else if e.par[o] == 1.0 && e.par[o + 1] != e.par[o + 2] { d = e.par[o + 7] / PWM_PTS; }
                } else if e.ty[i] == TY_SW && e.par[o + 3] == 3.0 { d = 1.0 / (e.par[o + 4] * PWM_PTS); }
                if d > 0.0 && d < dt_cap { dt_cap = d; }
            }
            let mut dt_want = if opts[1] > 0.0 { opts[1] } else { dt_cap / 20.0 };
            let dt_jump = if dt_cap * 1e-5 > dt_min * 2.0 { dt_cap * 1e-5 } else { dt_min * 2.0 };
            let dt_flip = if dt_cap * 1e-4 > dt_min { dt_cap * 1e-4 } else { dt_min };
            let mut x_old = vec![0.0f64; e.size]; let mut x_prev = vec![0.0f64; e.size];
            let mut junc_old = vec![0.0f64; e.ne]; let mut junc2_old = vec![0.0f64; e.ne]; let mut sws_old = vec![0u8; e.ne]; let mut on_old = vec![0u8; e.ne];
            let mut nhist = 0; let mut dt_prev = 0.0f64; let mut jump = true; let mut be = false; let mut rej = 0;
            let mut steps = 0.0f64; let mut rejected = 0.0f64; let mut nfail = 0.0f64; let mut stuck = 0.0f64;
            let eps = dt_min * 0.5;
            let gm = e.gmin;
            while time < tstop - eps {
                if steps >= max_steps { status = 3; break; }
                let mut dt = if dt_want < dt_cap { dt_want } else { dt_cap };
                if jump && dt > dt_jump { dt = dt_jump; }
                let mut t_end = time + dt;
                let mut brk = false;
                if t_end >= tstop - eps { t_end = tstop; }
                let tb = e.next_break(time, eps);
                if tb < t_end { t_end = tb; brk = true; }
                dt = t_end - time;
                if dt < dt_min { dt = dt_min; t_end = time + dt; brk = tb <= t_end; }
                let at_min = dt <= dt_min * 1.0000001;
                x_old.copy_from_slice(&e.x); junc_old.copy_from_slice(&e.junc); junc2_old.copy_from_slice(&e.junc2); sws_old.copy_from_slice(&e.sws); on_old.copy_from_slice(&e.on);
                macro_rules! restore { () => { e.x.copy_from_slice(&x_old); e.junc.copy_from_slice(&junc_old); e.junc2.copy_from_slice(&junc2_old); e.sws.copy_from_slice(&sws_old); e.on.copy_from_slice(&on_old); } }
                let alpha = if method == 1.0 || jump || be || at_min { 1.0 } else { 2.0 };
                if !e.solve_step(t_end, dt, alpha, 1.0, gm, max_it) {
                    nfail += 1.0;
                    restore!();
                    if !at_min { be = true; dt_want = dt * 0.25; continue; }
                    if !e.solve_step(t_end, dt, alpha, 1.0, gm, max_it * 4) { restore!(); stuck = 1.0; break; }
                }
                let mut ratio = 0.0f64; let mut flip = false;
                if e.has_vsw { for i in 0..e.ne { if e.sws[i] != sws_old[i] && e.ty[i] == TY_SW && e.par[i * PW + 3] == 0.0 { flip = true; } } }
                if adaptive && !jump {
                    if flip { if dt > dt_flip && !at_min { rejected += 1.0; restore!(); dt_want = dt * 0.25; continue; } }
                    else {
                        ratio = if nhist == 0 { e.slope_err(dt, alpha, lte_rel, lte_abs) } else { e.pred_err(&x_old, &x_prev, dt, dt_prev, lte_rel, lte_abs) };
                        if ratio > 1.0 && !at_min {
                            rejected += 1.0;
                            restore!();
                            let mut fct = 0.9 / ratio.sqrt();
                            if fct < 0.1 { fct = 0.1; }
                            else if nhist > 0 { rej += 1; if rej >= 2 { be = true; } }
                            dt_want = dt * fct;
                            continue;
                        }
                    }
                }
                if e.osc { e.sw_osc += 1.0; }
                e.kink = false;
                e.commit(t_end, dt, alpha);
                for i in 0..e.ne { if e.ty[i] == TY_REG && e.on[i] != on_old[i] { e.kink = true; } }
                x_prev.copy_from_slice(&x_old); dt_prev = dt;
                time = t_end;
                steps += 1.0; rej = 0; be = false;
                record(&mut e, time, &mut t_out, &mut data);
                if brk || flip || e.kink || (at_min && ratio > 1.0) {
                    nhist = 0; jump = true;
                    dt_want = dt_cap * 0.1;
                } else if jump {
                    nhist = 0; jump = false;
                } else {
                    nhist += 1;
                    if adaptive {
                        let mut g = if ratio < 0.01 { 0.01 } else { ratio };
                        g = 0.9 / g.sqrt(); if g > 2.0 { g = 2.0; }
                        dt_want = dt * g;
                    } else { dt_want = dt_cap; }
                }
            }
            stats[0] = steps; stats[1] = rejected; stats[2] = nfail; stats[3] = stuck;
            if stuck > 0.0 && status == 0 { status = 2; }
        }
        if e.sw_osc > 0.0 && status == 0 { status = 2; }
        let rows = t_out.len();
        let last = if rows > 0 { t_out[rows - 1] } else { 0.0 };
        stats[4] = e.iters; stats[7] = e.sw_osc; stats[8] = rows as f64; stats[9] = last;
        e.eval_cur(last);
        sm.t = t_out; sm.data = data; sm.x = e.x.clone(); sm.cur = e.cur.clone(); sm.stats = stats;
        status
    })
}
