//! Rasteraufbau des Routers – Gegenstück zu `buildRouteGrid` in src/core/edit/pathfind.ts. TypeScript berechnet die
//! Formen (Pad-Umrisse, Bögen, Radien) und legt eine Befehlsliste an; hier werden die Befehle in genau dieser Reihenfolge
//! ins Raster geschrieben – direkt in die Puffer, die die A*-Suche liest (grid/via in lib.rs), ohne Umkopieren.
//! Gleiche Rechnung wie `disc`, `capsule` und `fillPoly` in TypeScript (nur +, −, ·, /, sqrt, floor, ceil – bitgleich).
//!
//! Befehle (f64-Folge), Karte m: 0..nl−1 = Lagen, nl = Via-Karte, nl+1 = Grundkarte (Rand), nl+2 = Hilfskarte (eigene Pads):
//!   0 DISC    m val cx cy r
//!   1 CAPSULE m ax ay bx by r n        (Scheiben in n+1 Schritten, Wert 1)
//!   2 POLY    m val k x0 y0 … x(k−1) y(k−1)
//!   3 FILL    m val
//!   4 COPY    m                    (Grundkarte nach m)
//!   5 OWNFREE l k x0 y0 …              (eigenes Pad auf Lage l wieder frei, außer wo die Grundkarte sperrt)

use crate::BUF;
use crate::simd::F2;
use std::cell::RefCell;

#[derive(Default)]
struct Scratch { cmd: Vec<f64>, edge: Vec<u8>, free: Vec<u8>, xs: Vec<f64> }
thread_local! { static SCR: RefCell<Scratch> = RefCell::new(Scratch::default()); }

#[derive(Clone, Copy)]
struct Base { pitch: f64, x0: f64, y0: f64, nx: f64, ny: f64 }

#[inline] fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else { b } }
#[inline] fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else { b } }

#[inline]
fn fill_row(m: &mut [u8], g: &Base, iy: f64, ix0: f64, ix1: f64, val: u8) {
    if ix1 >= ix0 {
        let s = (iy * g.nx + ix0) as usize; let e = (iy * g.nx + ix1) as usize + 1;
        m[s..e].fill(val);
    }
}

fn disc(m: &mut [u8], g: &Base, cx: f64, cy: f64, r: f64, val: u8) {
    let p = g.pitch;
    let iy0 = jmax(0.0, ((cy - r - g.y0) / p).floor());
    let iy1 = jmin(g.ny - 1.0, ((cy + r - g.y0) / p).floor());
    // zwei Zeilen zugleich (f64x2): jede Spur rechnet genau wie die Einzelrechnung
    let (vp, vy0, vcy, vcx, vx0, vh, rr) = (F2::new(p, p), F2::new(g.y0, g.y0), F2::new(cy, cy), F2::new(cx, cx), F2::new(g.x0, g.x0), F2::new(0.5, 0.5), F2::new(r * r, r * r));
    let mut iy = iy0;
    while iy <= iy1 {
        let iyb = if iy + 1.0 <= iy1 { iy + 1.0 } else { iy };
        let dy = vy0 + (F2::new(iy, iyb) + vh) * vp - vcy;
        let s = rr - dy * dy;
        let dx = s.sqrt();
        let a = ((vcx - dx - vx0) / vp - vh).ceil();
        let b = ((vcx + dx - vx0) / vp - vh).floor();
        let (sl, sh) = (s.lo(), s.hi());
        if !(sl < 0.0) { fill_row(m, g, iy, jmax(0.0, a.lo()), jmin(g.nx - 1.0, b.lo()), val); }
        if iyb != iy && !(sh < 0.0) { fill_row(m, g, iyb, jmax(0.0, a.hi()), jmin(g.nx - 1.0, b.hi()), val); }
        iy += 2.0;
    }
}

/// Höchstzahl der Scheiben je Strecke (wie MAX_STEPS in pathfind.ts)
const MAX_STEPS: f64 = 1e7;

/// Befehlsliste prüfen, bevor gezeichnet wird: Befehl, Karte, Länge der Punktlisten, Schrittzahl. Danach braucht das
/// Zeichnen keine Prüfung mehr; die Zeichenfunktionen selbst beschneiden jede Form auf das Raster.
fn valid(c: &[f64], nl: usize, has_via: bool) -> bool {
    let int = |v: f64, max: f64| v >= 0.0 && v <= max && v == v.trunc();
    let map = |v: f64| int(v, nl as f64 + 2.0) && (has_via || v != nl as f64);
    let mut i = 0usize;
    while i < c.len() {
        let left = c.len() - i;
        let points = |at: usize| -> usize { if left > at && int(c[i + at], (left - at - 1) as f64 / 2.0) { at + 1 + 2 * c[i + at] as usize } else { 0 } };
        // Länge des Befehls, 0 = ungültig
        let n = if left < 2 { 0 } else if c[i] == 0.0 { 6 } else if c[i] == 1.0 { if left >= 8 && c[i + 7] >= 1.0 && c[i + 7] <= MAX_STEPS { 8 } else { 0 } }
            else if c[i] == 2.0 { points(3) } else if c[i] == 3.0 { 3 } else if c[i] == 4.0 { if c[i + 1] <= nl as f64 { 2 } else { 0 } }
            else if c[i] == 5.0 { if c[i + 1] < nl as f64 { points(2) } else { 0 } } else { 0 };
        if n == 0 || n > left || !map(c[i + 1]) { return false; }
        i += n;
    }
    true
}

fn capsule(m: &mut [u8], g: &Base, ax: f64, ay: f64, bx: f64, by: f64, r: f64, n: f64) {
    let mut k = 0.0;
    while k <= n {
        disc(m, g, ax + (bx - ax) * k / n, ay + (by - ay) * k / n, r, 1);
        k += 1.0;
    }
}

/// Polygon füllen (Zellmitten innen, gerade-ungerade-Regel); pts = x0 y0 x1 y1 …
fn fill_poly(m: &mut [u8], g: &Base, pts: &[f64], val: u8, xs: &mut Vec<f64>) {
    let k = pts.len() / 2;
    if k < 3 { return; }
    let (mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY);
    for i in 0..k { y0 = jmin(y0, pts[2 * i + 1]); y1 = jmax(y1, pts[2 * i + 1]); }
    let iy0 = jmax(0.0, ((y0 - g.y0) / g.pitch - 0.5).ceil());
    let iy1 = jmin(g.ny - 1.0, ((y1 - g.y0) / g.pitch - 0.5).floor());
    let mut iy = iy0;
    while iy <= iy1 {
        let y = g.y0 + (iy + 0.5) * g.pitch;
        xs.clear();
        for i in 0..k {
            let j = (i + 1) % k;
            let (ax, ay, bx, by) = (pts[2 * i], pts[2 * i + 1], pts[2 * j], pts[2 * j + 1]);
            if (ay <= y) != (by <= y) { xs.push(ax + (y - ay) / (by - ay) * (bx - ax)); }
        }
        xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
        let mut i = 0;
        while i + 1 < xs.len() {
            let ix0 = jmax(0.0, ((xs[i] - g.x0) / g.pitch - 0.5).ceil());
            let ix1 = jmin(g.nx - 1.0, ((xs[i + 1] - g.x0) / g.pitch - 0.5).floor());
            fill_row(m, g, iy, ix0, ix1, val);
            i += 2;
        }
        iy += 1.0;
    }
}

/// Befehlspuffer der Länge `len` (f64)
#[unsafe(no_mangle)]
pub extern "C" fn rg_cmd_buf(len: u32) -> *mut f64 {
    SCR.with(|s| { let c = &mut s.borrow_mut().cmd; if c.len() < len as usize { c.resize(len as usize, 0.0); } c.as_mut_ptr() })
}

/// Raster bauen: Lagen in grid (nl·nx·ny), Via-Karte in via (nx·ny, nur mit has_via), Befehle 0..len aus rg_cmd_buf.
/// Rückgabe 1 = fertig, 0 = Maße oder Befehlsliste ungültig (dann zeichnet TypeScript).
#[unsafe(no_mangle)]
pub extern "C" fn rg_build(nx: u32, ny: u32, nl: u32, has_via: u32, pitch: f64, x0: f64, y0: f64, len: u32) -> u32 {
    let all = nx as u64 * ny as u64;
    if all == 0 || nl == 0 || all > 1 << 30 || all * (nl as u64 + 3) > 1 << 31 || !(pitch > 0.0 && pitch.is_finite() && x0.is_finite() && y0.is_finite()) { return 0; }
    let cells = all as usize;
    let nl_ = nl as usize;
    let g = Base { pitch, x0, y0, nx: nx as f64, ny: ny as f64 };
    BUF.with(|b| SCR.with(|s| {
        let mut b = b.borrow_mut();
        let mut s = s.borrow_mut();
        let crate::Buffers { grid, via, .. } = &mut *b;
        let Scratch { cmd, edge, free, xs } = &mut *s;
        if cmd.len() < len as usize || !valid(&cmd[..len as usize], nl_, has_via != 0) { return 0; }
        grid.clear(); grid.resize(nl_ * cells, 0);
        via.clear(); if has_via != 0 { via.resize(cells, 0); }
        edge.clear(); edge.resize(cells, 0);
        free.clear(); free.resize(cells, 0);
        let c = &cmd[..len as usize];
        let mut i = 0usize;
        // Karte m als Scheibe (Lage, Via, Grundkarte, Hilfskarte)
        macro_rules! map { ($m:expr) => {{
            let m = $m as usize;
            if m < nl_ { &mut grid[m * cells..(m + 1) * cells] } else if m == nl_ { &mut via[..] } else if m == nl_ + 1 { &mut edge[..] } else { &mut free[..] }
        }}; }
        while i < c.len() {
            match c[i] as u32 {
                0 => { let m = map!(c[i + 1]); disc(m, &g, c[i + 3], c[i + 4], c[i + 5], c[i + 2] as u8); i += 6; }
                1 => { let m = map!(c[i + 1]); capsule(m, &g, c[i + 2], c[i + 3], c[i + 4], c[i + 5], c[i + 6], c[i + 7]); i += 8; }
                2 => {
                    let k = c[i + 3] as usize;
                    let m = map!(c[i + 1]); fill_poly(m, &g, &c[i + 4..i + 4 + 2 * k], c[i + 2] as u8, xs); i += 4 + 2 * k;
                }
                3 => { let m = map!(c[i + 1]); m.fill(c[i + 2] as u8); i += 3; }
                4 => {
                    let d = c[i + 1] as usize;
                    if d < nl_ { grid[d * cells..(d + 1) * cells].copy_from_slice(edge); } else if d == nl_ { via.copy_from_slice(edge); } else { return 0; }
                    i += 2;
                }
                5 => {
                    let l = c[i + 1] as usize; let k = c[i + 2] as usize;
                    let pts = &c[i + 3..i + 3 + 2 * k];
                    fill_poly(free, &g, pts, 1, xs);
                    let (mut py0, mut py1, mut px0, mut px1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
                    for j in 0..k { py0 = jmin(py0, pts[2 * j + 1]); py1 = jmax(py1, pts[2 * j + 1]); px0 = jmin(px0, pts[2 * j]); px1 = jmax(px1, pts[2 * j]); }
                    let iy0 = jmax(0.0, ((py0 - g.y0) / pitch).floor()); let iy1 = jmin(g.ny - 1.0, ((py1 - g.y0) / pitch).ceil());
                    let ix0 = jmax(0.0, ((px0 - g.x0) / pitch).floor()); let ix1 = jmin(g.nx - 1.0, ((px1 - g.x0) / pitch).ceil());
                    let m = &mut grid[l * cells..(l + 1) * cells];
                    let mut iy = iy0;
                    while iy <= iy1 {
                        let mut ix = ix0;
                        while ix <= ix1 {
                            let q = (iy * g.nx + ix) as usize;
                            if free[q] != 0 { free[q] = 0; if edge[q] == 0 { m[q] = 0; } }
                            ix += 1.0;
                        }
                        iy += 1.0;
                    }
                    i += 3 + 2 * k;
                }
                _ => return 0,
            }
        }
        1
    }))
}
