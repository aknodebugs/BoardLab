//! Endzustand der Wärmesimulation: konjugierte Gradienten mit Mehrgitter als Vorkonditionierer – Gegenstück zu relax() in
//! src/core/thermal/steady.ts (dort ist das Verfahren beschrieben). Gleiche Rechenreihenfolge, also bitgenau dasselbe
//! Ergebnis. Werte liegen je Zelle beieinander: Index Zelle·m + Ebene.

use crate::thermal::MAX_M;

/// Kleinster Pivot im Verhältnis zur Diagonale: Darunter ist die Spalte ohne jeden Wärmeweg nach außen (Rest = Rundung).
const PIVOT: f64 = 1e-13;

struct Level {
    nx: usize,
    ny: usize,
    act: Vec<u8>,
    gx: Vec<f64>,
    gy: Vec<f64>,
    gz: Vec<f64>,
    h: Vec<f64>,
    /// Faktoren der Spaltenlösung
    inv: Vec<f64>,
    e: Vec<f64>,
    x: Vec<f64>,
    r: Vec<f64>,
}
impl Level {
    fn new(nx: usize, ny: usize, m: usize) -> Level {
        let v = || vec![0.0f64; nx * ny * m];
        Level { nx, ny, act: vec![0; nx * ny], gx: v(), gy: v(), gz: v(), h: v(), inv: v(), e: v(), x: v(), r: v() }
    }
    /// Faktoren der Spalten: Diagonale = Verlust + alle Leitwerte, Nebendiagonale −gz
    fn factor(&mut self, m: usize) {
        let w = self.nx * m;
        for j in 0..self.ny { for i in 0..self.nx {
            let c = j * self.nx + i;
            if self.act[c] == 0 { continue; }
            for f in 0..m {
                let k = c * m + f;
                let mut d = self.h[k] + self.gx[k] + self.gy[k] + self.gz[k];
                if i > 0 { d += self.gx[k - m]; }
                if j > 0 { d += self.gy[k - w]; }
                if f > 0 { d += self.gz[k - 1]; }
                let full = d;
                if f > 0 { d -= self.gz[k - 1] * self.e[k - 1]; }
                self.inv[k] = if d > PIVOT * full { 1.0 / d } else { 0.0 }; self.e[k] = self.gz[k] * self.inv[k];
            }
        } }
    }
    fn coarsen(&self, m: usize) -> Level {
        let mut l = Level::new((self.nx + 1) >> 1, (self.ny + 1) >> 1, m);
        for j in 0..self.ny { for i in 0..self.nx {
            let c = j * self.nx + i;
            if self.act[c] == 0 { continue; }
            let cc = (j >> 1) * l.nx + (i >> 1);
            l.act[cc] = 1;
            for f in 0..m {
                let k = c * m + f; let kk = cc * m + f;
                l.h[kk] += self.h[k]; l.gz[kk] += self.gz[k];
                if i & 1 == 1 { l.gx[kk] += 0.5 * self.gx[k]; }
                if j & 1 == 1 { l.gy[kk] += 0.5 * self.gy[k]; }
            }
        } }
        l
    }
    /// Zellen einer Schachbrettfarbe lösen, Nachbarn festgehalten
    fn smooth(&mut self, m: usize, color: usize) {
        let (nx, ny, w) = (self.nx, self.ny, self.nx * m);
        let (gx, gy, inv, e, act, r) = (&self.gx[..], &self.gy[..], &self.inv[..], &self.e[..], &self.act[..], &self.r[..]);
        let x = &mut self.x[..];
        let mut y = [0.0f64; MAX_M];
        for j in 0..ny {
            let mut i = (j + color) & 1;
            while i < nx {
                let c = j * nx + i;
                if act[c] != 0 {
                    let o = c * m;
                    for f in 0..m {
                        let k = o + f;
                        let mut b = r[k];
                        if i > 0 { b += gx[k - m] * x[k - m]; }
                        if i + 1 < nx { b += gx[k] * x[k + m]; }
                        if j > 0 { b += gy[k - w] * x[k - w]; }
                        if j + 1 < ny { b += gy[k] * x[k + w]; }
                        if f > 0 { b += e[k - 1] * y[f - 1]; }
                        y[f] = b;
                    }
                    let mut v = y[m - 1] * inv[o + m - 1];
                    x[o + m - 1] = v;
                    for f in (0..m - 1).rev() { v = y[f] * inv[o + f] + e[o + f] * v; x[o + f] = v; }
                }
                i += 2;
            }
        }
    }
    /// out = A·x (nur aktive Zellen)
    fn apply(&self, m: usize, x: &[f64], out: &mut [f64]) {
        let (nx, ny, w) = (self.nx, self.ny, self.nx * m);
        let (gx, gy, gz, h) = (&self.gx[..], &self.gy[..], &self.gz[..], &self.h[..]);
        for j in 0..ny { for i in 0..nx {
            let c = j * nx + i;
            if self.act[c] == 0 { continue; }
            for f in 0..m {
                let k = c * m + f; let t = x[k];
                let mut s = h[k] * t;
                if i > 0 { s += gx[k - m] * (t - x[k - m]); }
                if i + 1 < nx { s += gx[k] * (t - x[k + m]); }
                if j > 0 { s += gy[k - w] * (t - x[k - w]); }
                if j + 1 < ny { s += gy[k] * (t - x[k + w]); }
                if f > 0 { s += gz[k - 1] * (t - x[k - 1]); }
                if f < m - 1 { s += gz[k] * (t - x[k + 1]); }
                out[k] = s;
            }
        } }
    }
}

/// Welche Werte hängen (auch über Nachbarn) an einer Wärmeabgabe? Der Rest – abgetrennte Inseln – hat keinen Endzustand.
fn cooled(l: &Level, m: usize) -> Vec<bool> {
    let (nx, n, w) = (l.nx, l.nx * l.ny, l.nx * m);
    let mut on = vec![false; n * m];
    let mut stack: Vec<usize> = Vec::new();
    for k in 0..n * m { if l.act[k / m] != 0 && l.h[k] > 0.0 { on[k] = true; stack.push(k); } }
    while let Some(k) = stack.pop() {
        let (c, f) = (k / m, k % m);
        let mut add = |g: f64, q: usize| { if g > 0.0 && !on[q] { on[q] = true; stack.push(q); } };
        if c % nx > 0 { add(l.gx[k - m], k - m); }
        if c % nx + 1 < nx { add(l.gx[k], k + m); }
        if c >= nx { add(l.gy[k - w], k - w); }
        if c + nx < n { add(l.gy[k], k + w); }
        if f > 0 { add(l.gz[k - 1], k - 1); }
        if f < m - 1 { add(l.gz[k], k + 1); }
    }
    on
}

/// Ein V-Zyklus auf den Gittern g[0..]: x ≈ A⁻¹·r
fn cycle(g: &mut [Level], m: usize, tmp: &mut [f64]) {
    let (head, rest) = g.split_at_mut(1);
    let l = &mut head[0];
    l.x.fill(0.0);
    if rest.is_empty() { l.smooth(m, 0); return; }
    l.smooth(m, 0); l.smooth(m, 1);
    l.apply(m, &l.x, tmp);
    let nnx = rest[0].nx;
    rest[0].r.fill(0.0);
    for j in 0..l.ny { for i in 0..l.nx {
        let c = j * l.nx + i;
        if l.act[c] != 0 { let cc = (j >> 1) * nnx + (i >> 1); for f in 0..m { rest[0].r[cc * m + f] += l.r[c * m + f] - tmp[c * m + f]; } }
    } }
    cycle(rest, m, tmp);
    for j in 0..l.ny { for i in 0..l.nx {
        let c = j * l.nx + i;
        if l.act[c] != 0 { let cc = (j >> 1) * nnx + (i >> 1); for f in 0..m { l.x[c * m + f] += rest[0].x[cc * m + f]; } }
    } }
    l.smooth(m, 1); l.smooth(m, 0);
}

fn dot(a: &[f64], b: &[f64]) -> f64 { let mut v = 0.0f64; for (x, y) in a.iter().zip(b.iter()) { v += x * y; } v }

/// Löst (Leitwerte + Verluste)·θ = Q bei festen Verlusten hh; θ = T − Ta. Rückgabe: Zahl der Schritte.
/// Inseln ohne jede Wärmeabgabe behalten ihre Temperatur.
/// Passen Ebenenzahl (1 … MAX_M) oder Feldlängen nicht zum Raster, bleibt t unverändert (0 Schritte).
#[allow(clippy::too_many_arguments)]
pub fn relax(nx: usize, ny: usize, m: usize, inside: &[u8], gx: &[f64], gy: &[f64], gz: &[f64], q0: &[f64], hh: &[f64], ta: f64, t: &mut [f64], cut: f64) -> u32 {
    let n = nx * ny; let len = n * m;
    if n == 0 || m == 0 || m > MAX_M || inside.len() != n || gz.len() < len - n || [gx, gy, q0, hh, &*t].iter().any(|a| a.len() != len) { return 0; }
    let mut l0 = Level::new(nx, ny, m);
    let (mut u, mut p, mut q, mut tmp) = (vec![0.0f64; len], vec![0.0f64; len], vec![0.0f64; len], vec![0.0f64; len]);
    l0.act.copy_from_slice(inside);
    for c in 0..n { if inside[c] != 0 { for f in 0..m {
        let k = c * m + f; let i = f * n + c;
        l0.gx[k] = gx[i]; l0.gy[k] = gy[i]; l0.h[k] = hh[i]; u[k] = t[i] - ta;
        if f < m - 1 { l0.gz[k] = gz[i]; }
    } } }
    let on = cooled(&l0, m);
    let mut g = vec![l0];
    while g[g.len() - 1].nx > 1 || g[g.len() - 1].ny > 1 { let l = g[g.len() - 1].coarsen(m); g.push(l); }
    for l in g.iter_mut() { l.factor(m); }
    g[0].apply(m, &u, &mut q);
    for c in 0..n { if inside[c] != 0 { for f in 0..m { if on[c * m + f] { g[0].r[c * m + f] = q0[f * n + c] - q[c * m + f]; } } } }
    let mut rz = 0.0f64; let mut rz0 = 0.0f64; let mut it = 0u32;
    while it < 100 {
        cycle(&mut g, m, &mut tmp);
        let v = dot(&g[0].r, &g[0].x);
        if it == 0 { rz0 = v; }
        if !(v > cut * cut * rz0) { break; }
        let beta = if it == 0 { 0.0 } else { v / rz };
        rz = v;
        for (a, z) in p.iter_mut().zip(g[0].x.iter()) { *a = z + beta * *a; }
        g[0].apply(m, &p, &mut q);
        let pq = dot(&p, &q);
        if !(pq > 0.0) { break; }
        let a = v / pq;
        for (x, y) in u.iter_mut().zip(p.iter()) { *x += a * y; }
        for (x, y) in g[0].r.iter_mut().zip(q.iter()) { *x -= a * y; }
        it += 1;
    }
    for c in 0..n { if inside[c] != 0 { for f in 0..m { if on[c * m + f] { t[f * n + c] = u[c * m + f] + ta; } } } }
    it
}
