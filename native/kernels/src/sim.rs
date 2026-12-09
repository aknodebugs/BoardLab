//! Schaltungslöser – Gegenstück zu src/core/sim/engine.ts (Referenzfassung in TypeScript).
//!
//! Modifizierte Knotenanalyse, dichte LU mit Spaltenpivotisierung, Newton mit Dämpfung und Sperrschichtbegrenzung,
//! Arbeitspunkt (direkt → Quellenfahren → Gmin-Fahren), transiente Analyse (Backward-Euler/Trapez, Haltepunkte an
//! Quellflanken, Schrittweitensteuerung über den Vorhersagefehler). Gleiche Rechenreihenfolge wie in TypeScript, nur
//! mit +, −, ·, /, √ und floor (die „Mathe“-Funktionen unten sind Zeile für Zeile die aus src/core/sim/math.ts) –
//! das Ergebnis ist bitgleich. Änderungen immer in beiden Fassungen.

use std::cell::RefCell;

const PW: usize = 12;
const TY_R: i32 = 0;
const TY_C: i32 = 1;
const TY_L: i32 = 2;
const TY_V: i32 = 3;
const TY_I: i32 = 4;
const TY_D: i32 = 5;
const TY_SW: i32 = 6;
const TY_REG: i32 = 7;
const GDEV: f64 = 1e-12;
const SQRT2: f64 = 1.4142135623730951;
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
    cur: Vec<f64>,
    limited: bool,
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
        for i in 0..ne {
            let t = ty[i];
            if t == TY_V || t == TY_L || t == TY_REG { branch[i] = k as i32; k += 1; }
            if t == TY_D || t == TY_REG { has_nonlin = true; }
            if t == TY_SW && par[i * PW + 3] == 0.0 { has_vsw = true; }
        }
        let mut lte_mask = vec![0u8; k];
        for i in 0..nn - 1 { lte_mask[i] = 1; }
        for i in 0..ne { if ty[i] == TY_L { lte_mask[branch[i] as usize] = 1; } }
        Eng {
            ne, nn, n1: nn - 1, size: k, ty: ty.to_vec(), nd: nd.to_vec(), par: par.to_vec(), branch, lte_mask,
            a: vec![0.0; k * k], z: vec![0.0; k], x: vec![0.0; k],
            prev_v: vec![0.0; nn], prev_i: vec![0.0; ne], prev_vl: vec![0.0; ne], ic: vec![0.0; ne],
            junc: vec![0.0; ne], sws: vec![0u8; ne], cur: vec![0.0; ne],
            limited: false, has_nonlin, has_vsw, gmin: o[11], reltol: o[5], vntol: o[6], abstol: o[7], iters: 0.0, sw_osc: 0.0,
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
                    if per > 0.0 && t > td { k0 = ((t - td) / per).floor(); }
                    let k1 = if per > 0.0 { k0 + 1.0 } else { 0.0 };
                    let mut k = k0;
                    while k <= k1 {
                        let b = td + k * per;
                        let mut c = b; if c > t + eps && c < best { best = c; }
                        c = b + tr; if c > t + eps && c < best { best = c; }
                        c = b + tr + pw; if c > t + eps && c < best { best = c; }
                        c = b + tr + pw + tf; if c > t + eps && c < best { best = c; }
                        k += 1.0;
                    }
                } else if kind == 2.0 {
                    let td = par[o + 4]; if td > t + eps && td < best { best = td; }
                }
            } else if ty == TY_SW && par[o + 3] == 3.0 {
                let f = par[o + 4]; let duty = par[o + 5]; let delay = par[o + 6];
                let tp = 1.0 / f;
                let mut k0 = 0.0;
                if t > delay { k0 = ((t - delay) / tp).floor(); }
                let mut k = k0;
                while k <= k0 + 1.0 {
                    let b = delay + k * tp;
                    let mut c = b; if c > t + eps && c < best { best = c; }
                    c = b + duty * tp; if c > t + eps && c < best { best = c; }
                    k += 1.0;
                }
            }
        }
        best
    }

    fn limit_j(&mut self, vnew: f64, vold: f64, nvt: f64, vcrit: f64) -> f64 {
        if vnew > vcrit && (vnew - vold).abs() > 2.0 * nvt {
            self.limited = true;
            if vold > 0.0 { let arg = 1.0 + (vnew - vold) / nvt; return if arg > 0.0 { vold + nvt * lnd(arg) } else { vcrit }; }
            return nvt * lnd(vnew / nvt);
        }
        vnew
    }

    fn ctrl_closed(&self, i: usize) -> bool {
        let o = i * PW; let q = i * 4;
        self.par[o + 7] * (self.v(self.nd[q + 2]) - self.v(self.nd[q + 3])) > self.par[o + 2]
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
    fn stamp_i(&mut self, a: i32, b: i32, i: f64) {
        if a > 0 { self.z[(a - 1) as usize] -= i; }
        if b > 0 { self.z[(b - 1) as usize] += i; }
    }
    fn add_a(&mut self, row: usize, col: usize, v: f64) { let s = self.size; self.a[row * s + col] += v; }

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
                TY_R => { let g = 1.0 / self.par[o].max(1e-9); self.stamp_g(a, b, g); }
                TY_C => {
                    if dt > 0.0 {
                        let g = alpha * self.par[o] / dt;
                        self.stamp_g(a, b, g);
                        let i0 = -g * (self.prev_v[a as usize] - self.prev_v[b as usize]) - (alpha - 1.0) * self.ic[ei];
                        self.stamp_i(a, b, i0);
                    }
                }
                TY_L => {
                    let k = self.branch[ei] as usize; let rs = self.par[o + 1];
                    if a > 0 { self.add_a((a - 1) as usize, k, 1.0); self.add_a(k, (a - 1) as usize, 1.0); }
                    if b > 0 { self.add_a((b - 1) as usize, k, -1.0); self.add_a(k, (b - 1) as usize, -1.0); }
                    if dt > 0.0 {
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
                    let is = self.par[o]; let nvt = self.par[o + 1] * self.par[o + 2];
                    let vcrit = nvt * lnd(nvt / (SQRT2 * is));
                    let mut v = self.v(a) - self.v(b);
                    let jo = self.junc[ei];
                    v = self.limit_j(v, jo, nvt, vcrit); self.junc[ei] = v;
                    let ex = expl(v / nvt);
                    let id = is * (ex - 1.0); let g = is * ex / nvt + GDEV;
                    self.stamp_g(a, b, g); self.stamp_i(a, b, id - (g - GDEV) * v);
                }
                TY_SW => {
                    let r = if self.sws[ei] != 0 { self.par[o] } else { self.par[o + 1] };
                    self.stamp_g(a, b, 1.0 / r);
                }
                TY_REG => {
                    let k = self.branch[ei] as usize; let inn = a; let out = b; let gnd = self.nd[q + 2];
                    let vset = self.par[o]; let drop = self.par[o + 1]; let iq = self.par[o + 2]; let eff = self.par[o + 3]; let rout = self.par[o + 5]; let kind = self.par[o + 6];
                    let vin = self.v(inn) - self.v(gnd);
                    let mut mode = 0;
                    if vin > 0.3 { mode = if kind != 2.0 && vin - drop < vset { 2 } else { 1 }; }
                    if mode == 2 && vin - drop <= 0.0 { mode = 0; }
                    if out > 0 { self.add_a((out - 1) as usize, k, 1.0); self.add_a(k, (out - 1) as usize, 1.0); }
                    if gnd > 0 { self.add_a((gnd - 1) as usize, k, -1.0); self.add_a(k, (gnd - 1) as usize, -1.0); }
                    self.a[k * size + k] -= rout;
                    let mut vt = 0.0;
                    if mode == 1 { vt = vset * scale; self.z[k] = vt; }
                    else if mode == 2 {
                        if inn > 0 { self.add_a(k, (inn - 1) as usize, -1.0); }
                        if gnd > 0 { self.add_a(k, (gnd - 1) as usize, 1.0); }
                        self.z[k] = -drop; vt = vin - drop;
                    } else { self.z[k] = 0.0; }
                    if mode != 0 {
                        let mut c = 1.0;
                        if kind != 0.0 { c = vt / (eff * vin); }
                        if self.x[k] > 0.0 { c = 0.0; }
                        if inn > 0 { self.add_a((inn - 1) as usize, k, -c); }
                        if gnd > 0 { self.add_a((gnd - 1) as usize, k, c); }
                        self.stamp_i(inn, gnd, iq);
                    }
                }
                _ => {}
            }
        }
    }

    fn lu(&mut self) -> bool {
        let n = self.size;
        let a = &mut self.a; let z = &mut self.z;
        for c in 0..n {
            let mut p = c; let mut m = a[c * n + c].abs();
            for r in c + 1..n { let v = a[r * n + c].abs(); if v > m { m = v; p = r; } }
            if m < 1e-18 { return false; }
            if p != c {
                for k in c..n { let t = a[c * n + k]; a[c * n + k] = a[p * n + k]; a[p * n + k] = t; }
                let t = z[c]; z[c] = z[p]; z[p] = t;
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
        for it in 0..max_it {
            self.iters += 1.0;
            self.assemble(t, dt, alpha, scale, gmin);
            if !self.lu() { return false; }
            let mut max_d = 0.0;
            for i in 0..n1 { let d = (self.z[i] - self.x[i]).abs(); if d > max_d { max_d = d; } }
            let f = if self.has_nonlin && max_d > 5.0 { 5.0 / max_d } else { 1.0 };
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
        self.set_switches(if dt > 0.0 { t - dt / 2.0 } else { t });
        for _pass in 0..6 {
            if !self.newton(t, dt, alpha, scale, gmin, max_it) { return false; }
            if !self.has_vsw { return true; }
            if !self.update_vswitches() { return true; }
        }
        self.sw_osc += 1.0;
        true
    }

    fn dc_op(&mut self, max_it: i32) -> i32 {
        for v in self.x.iter_mut() { *v = 0.0; }
        for v in self.junc.iter_mut() { *v = 0.0; }
        let g0 = self.gmin;
        if self.solve_step(0.0, 0.0, 1.0, 1.0, g0, max_it) { return 0; }
        for v in self.x.iter_mut() { *v = 0.0; }
        for v in self.junc.iter_mut() { *v = 0.0; }
        let mut ok = true;
        let mut s = 1;
        while s <= 10 && ok { ok = self.solve_step(0.0, 0.0, 1.0, s as f64 / 10.0, g0, max_it); s += 1; }
        if ok { return 1; }
        for v in self.x.iter_mut() { *v = 0.0; }
        for v in self.junc.iter_mut() { *v = 0.0; }
        ok = true;
        let mut g = 1e-2;
        let mut s = 0;
        while s < 11 && ok { let gg = if g > g0 { g } else { g0 }; ok = self.solve_step(0.0, 0.0, 1.0, 1.0, gg, max_it); g *= 0.1; s += 1; }
        if ok && self.solve_step(0.0, 0.0, 1.0, 1.0, g0, max_it) { return 2; }
        3
    }

    fn eval_cur(&mut self, t: f64) {
        for i in 0..self.ne {
            let o = i * PW; let q = i * 4; let a = self.nd[q]; let b = self.nd[q + 1];
            let c = match self.ty[i] {
                TY_R => (self.v(a) - self.v(b)) / self.par[o].max(1e-9),
                TY_C => self.ic[i],
                TY_L | TY_V => self.x[self.branch[i] as usize],
                TY_I => self.wave_at(o, t),
                TY_D => { let is = self.par[o]; let nvt = self.par[o + 1] * self.par[o + 2]; is * (expl((self.v(a) - self.v(b)) / nvt) - 1.0) }
                TY_SW => { let r = if self.sws[i] != 0 { self.par[o] } else { self.par[o + 1] }; (self.v(a) - self.v(b)) / r }
                TY_REG => -self.x[self.branch[i] as usize],
                _ => 0.0,
            };
            self.cur[i] = c;
        }
    }

    fn commit(&mut self, dt: f64, alpha: f64) {
        for i in 0..self.ne {
            let o = i * PW; let q = i * 4; let a = self.nd[q]; let b = self.nd[q + 1];
            if self.ty[i] == TY_C {
                if dt > 0.0 {
                    let g = alpha * self.par[o] / dt;
                    self.ic[i] = g * ((self.v(a) - self.v(b)) - (self.prev_v[a as usize] - self.prev_v[b as usize])) - (alpha - 1.0) * self.ic[i];
                } else { self.ic[i] = 0.0; }
            } else if self.ty[i] == TY_L {
                let il = self.x[self.branch[i] as usize];
                self.prev_vl[i] = (self.v(a) - self.v(b)) - self.par[o + 1] * il;
                self.prev_i[i] = il;
            }
        }
        for i in 1..self.nn { self.prev_v[i] = self.x[i - 1]; }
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

/// Rechnet; Rückgabe = Status (0 in Ordnung, 1 Arbeitspunkt ohne Konvergenz, 2 erzwungene Schritte, 3 Schrittgrenze); Zeilenzahl in stats[8]
#[unsafe(no_mangle)]
pub extern "C" fn sim_run() -> i32 {
    SIM.with(|s| {
        let mut sref = s.borrow_mut();
        let sm = &mut *sref;
        let c_ne = sm.ne; let c_nn = sm.nn; let np = sm.np;
        let opts = sm.opts.clone();
        let mut e = Eng::new(c_ne, c_nn, &sm.ty, &sm.nd, &sm.par, &opts);
        let tstop = opts[0]; let dt_max_in = opts[3]; let dt_init = opts[1]; let dt_min = opts[2]; let method = opts[4];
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
        if uic { for v in e.x.iter_mut() { *v = 0.0; } for v in e.junc.iter_mut() { *v = 0.0; } }
        else {
            dc_method = e.dc_op(max_it);
            if dc_method == 3 { status = 1; }
            for i in 1..e.nn { e.prev_v[i] = e.x[i - 1]; }
            for i in 0..e.ne {
                if e.ty[i] == TY_L {
                    let k = e.branch[i] as usize;
                    e.prev_i[i] = e.x[k];
                    e.prev_vl[i] = (e.v(e.nd[i * 4]) - e.v(e.nd[i * 4 + 1])) - e.par[i * PW + 1] * e.prev_i[i];
                }
            }
        }
        stats[5] = dc_method as f64; stats[6] = e.iters;
        record(&mut e, 0.0, &mut t_out, &mut data);
        if tstop > 0.0 {
            let mut time = 0.0f64;
            let mut dt_want = if dt_init > 0.0 { dt_init } else { tstop / 1000.0 };
            if dt_want > dt_max_in { dt_want = dt_max_in; }
            let mut x_old = vec![0.0f64; e.size];
            let mut x_prev = vec![0.0f64; e.size];
            let mut nhist = 0; let mut dt_prev = 0.0f64; let mut just_broke = true;
            let mut steps = 0.0f64; let mut rejected = 0.0f64; let mut nfail = 0.0f64; let mut forced = 0.0f64;
            let eps = dt_min * 0.5;
            while time < tstop - eps {
                if steps >= max_steps { status = 3; break; }
                let mut dt = dt_want;
                if dt > dt_max_in { dt = dt_max_in; }
                let mut t_end = time + dt;
                let mut hit = false;
                if t_end >= tstop - eps { t_end = tstop; hit = true; }
                let tb = e.next_break(time, eps);
                if tb < t_end { t_end = tb; hit = true; }
                dt = t_end - time;
                if dt < dt_min { dt = dt_min; t_end = time + dt; hit = false; }
                x_old.copy_from_slice(&e.x);
                let mut alpha = if method == 1.0 || just_broke { 1.0 } else { 2.0 };
                let gm = e.gmin;
                let ok = e.solve_step(t_end, dt, alpha, 1.0, gm, max_it);
                if !ok {
                    nfail += 1.0;
                    e.x.copy_from_slice(&x_old);
                    if dt <= dt_min * 1.0000001 {
                        alpha = 1.0;
                        e.solve_step(t_end, dt, alpha, 1.0, gm, max_it * 4);
                        forced += 1.0;
                    } else { dt_want = dt * 0.25; continue; }
                }
                let mut ratio = 0.0f64;
                if ok && adaptive && nhist >= 1 {
                    let f = dt / dt_prev;
                    for i in 0..e.size {
                        if e.lte_mask[i] == 0 { continue; }
                        let pred = x_old[i] + (x_old[i] - x_prev[i]) * f;
                        let err = (e.x[i] - pred).abs() * dt / (dt + dt_prev);
                        let a1 = e.x[i].abs(); let a2 = x_old[i].abs();
                        let m = if a1 > a2 { a1 } else { a2 };
                        let r = err / (lte_rel * m + lte_abs);
                        if r > ratio { ratio = r; }
                    }
                    if ratio > 1.0 && dt > dt_min * 1.0000001 {
                        rejected += 1.0;
                        e.x.copy_from_slice(&x_old);
                        let mut fct = 0.9 / ratio.sqrt(); if fct < 0.25 { fct = 0.25; }
                        dt_want = dt * fct;
                        continue;
                    }
                }
                e.commit(dt, alpha);
                x_prev.copy_from_slice(&x_old); dt_prev = dt;
                time = if hit { t_end } else { time + dt };
                steps += 1.0;
                record(&mut e, time, &mut t_out, &mut data);
                if hit {
                    nhist = 0; just_broke = true;
                    let small = dt_max_in * 0.02;
                    if dt_want > small { dt_want = small; }
                    if dt_want < dt_min { dt_want = dt_min; }
                } else {
                    nhist += 1; just_broke = false;
                    if adaptive {
                        let mut g = if ratio < 0.01 { 0.01 } else { ratio };
                        g = 0.9 / g.sqrt(); if g > 2.0 { g = 2.0; }
                        let w = dt * g; dt_want = if dt_max_in < w { dt_max_in } else { w };
                    } else { dt_want = dt_max_in; }
                }
            }
            stats[0] = steps; stats[1] = rejected; stats[2] = nfail; stats[3] = forced;
            if forced > 0.0 && status == 0 { status = 2; }
        }
        let rows = t_out.len();
        stats[4] = e.iters; stats[7] = e.sw_osc; stats[8] = rows as f64; stats[9] = if rows > 0 { t_out[rows - 1] } else { 0.0 };
        let last = if rows > 0 { t_out[rows - 1] } else { 0.0 };
        e.eval_cur(last);
        sm.t = t_out; sm.data = data; sm.x = e.x.clone(); sm.cur = e.cur.clone(); sm.stats = stats;
        status
    })
}
