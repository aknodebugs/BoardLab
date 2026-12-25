//! Kupferanalyse – Gegenstück zum Kern von `analyzeCopper` in src/core/edit/copper.ts: Raster je Lage und Suche der Paare
//! von Kupferteilen, die sich berühren (gleiches Netz) oder näher als der Prüfabstand kommen. Gleiche Reihenfolge wie in
//! TypeScript (Zellen und Paare in Einfügereihenfolge), gleiche Rundung (hypot wie V8), also dieselben Paare in derselben
//! Folge – davon hängen Luftlinien und Verlegereihenfolge ab.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// Schneller Hash für ganze Zahlen (FxHash)
#[derive(Default)]
pub struct Fx(u64);
impl Hasher for Fx {
    fn finish(&self) -> u64 { self.0 }
    fn write(&mut self, bytes: &[u8]) { for &b in bytes { self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); } }
    fn write_u64(&mut self, i: u64) { self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
    fn write_i64(&mut self, i: i64) { self.write_u64(i as u64) }
}
type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

/// Math.hypot für zwei Werte, wie V8 es rechnet (Skalierung mit dem Größten, Kahan-Summe)
#[inline]
pub fn hypot(a: f64, b: f64) -> f64 {
    let a = a.abs(); let b = b.abs();
    let max = if a > b { a } else { b };
    if max == f64::INFINITY || a == f64::INFINITY { return f64::INFINITY; }
    if max == 0.0 { return a + b; } // 0, oder NaN wie in JavaScript
    let mut sum = 0.0f64; let mut comp = 0.0f64;
    for v in [a, b] {
        let n = v / max;
        let s = n * n - comp;
        let pre = sum + s;
        comp = (pre - sum) - s;
        sum = pre;
    }
    sum.sqrt() * max
}
// Kürzer als Math.max/min: Bei NaN käme das zweite Argument heraus. cu_pairs lässt nur endliche Werte herein.
#[inline] fn jmax(a: f64, b: f64) -> f64 { if a > b { a } else { b } }
#[inline] fn jmin(a: f64, b: f64) -> f64 { if a < b { a } else { b } }

#[inline]
fn dist_to_segment(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let dx = bx - ax; let dy = by - ay;
    let l2 = dx * dx + dy * dy;
    let mut t = if l2 != 0.0 { ((px - ax) * dx + (py - ay) * dy) / l2 } else { 0.0 };
    t = jmax(0.0, jmin(1.0, t));
    hypot(px - (ax + t * dx), py - (ay + t * dy))
}
#[inline] fn cross(ox: f64, oy: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 { (ax - ox) * (by - oy) - (ay - oy) * (bx - ox) }

/// segSeg: kleinster Abstand zweier Strecken und der Punkt dazu
#[inline]
fn seg_seg(a: (f64, f64), b: (f64, f64), c: (f64, f64), d: (f64, f64)) -> (f64, f64, f64) {
    let d1 = cross(c.0, c.1, d.0, d.1, a.0, a.1); let d2 = cross(c.0, c.1, d.0, d.1, b.0, b.1);
    let d3 = cross(a.0, a.1, b.0, b.1, c.0, c.1); let d4 = cross(a.0, a.1, b.0, b.1, d.0, d.1);
    if ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0)) {
        let t = d1 / (d1 - d2);
        return (0.0, a.0 + t * (b.0 - a.0), a.1 + t * (b.1 - a.1));
    }
    let mut best = dist_to_segment(a.0, a.1, c.0, c.1, d.0, d.1); let mut p = a;
    let v = dist_to_segment(b.0, b.1, c.0, c.1, d.0, d.1); if v < best { best = v; p = b; }
    let v = dist_to_segment(c.0, c.1, a.0, a.1, b.0, b.1); if v < best { best = v; p = c; }
    let v = dist_to_segment(d.0, d.1, a.0, a.1, b.0, b.1); if v < best { best = v; p = d; }
    (best, p.0, p.1)
}

/// Eingaben (von JavaScript beschrieben) und Ergebnis
#[derive(Default)]
struct Cu {
    f: [Vec<f64>; 6],   // ax ay bx by pr | reach (je Kupferteil)
    i: [Vec<i32>; 5],   // po (je Primitiv) | net kind fpi lmask (je Kupferteil)
    out_i: Vec<i32>,    // a b layer
    out_f: Vec<f64>,    // gap atx aty
}
thread_local! { static CU: RefCell<Cu> = RefCell::new(Cu::default()); }

/// Puffer für `np` Primitive und `no` Kupferteile bereitstellen
#[unsafe(no_mangle)]
pub extern "C" fn cu_prep(np: u32, no: u32) {
    CU.with(|c| {
        let mut c = c.borrow_mut();
        for k in 0..5 { c.f[k].clear(); c.f[k].resize(np as usize, 0.0); }
        c.f[5].clear(); c.f[5].resize(no as usize, 0.0);
        c.i[0].clear(); c.i[0].resize(np as usize, 0);
        for k in 1..5 { c.i[k].clear(); c.i[k].resize(no as usize, 0); }
    })
}
/// Zeiger auf Feld k: 0–5 f64 (ax ay bx by pr reach), 6–10 i32 (po net kind fpi lmask), 11 out_i, 12 out_f
#[unsafe(no_mangle)]
pub extern "C" fn cu_ptr(k: u32) -> usize {
    CU.with(|c| {
        let mut c = c.borrow_mut();
        match k { 0..=5 => c.f[k as usize].as_mut_ptr() as usize, 6..=10 => c.i[k as usize - 6].as_mut_ptr() as usize,
            11 => c.out_i.as_mut_ptr() as usize, _ => c.out_f.as_mut_ptr() as usize }
    })
}

const KIND_PAD: i32 = 2;
/// Grenzen wie MAX_POS, MAX_REACH und MAX_WORK in copper.ts
const MAX_POS: f64 = 1e5;
const MAX_REACH: f64 = 1e4;
const MAX_WORK: f64 = 5e8;
/// Rückgabe von cu_pairs, wenn die Eingaben nicht zu gebrauchen sind
const BAD: u32 = u32::MAX;

/// Paare suchen. Rückgabe: Anzahl Paare (out_i: a b layer, out_f: gap atx aty); BAD = Eingaben außerhalb der Grenzen.
#[unsafe(no_mangle)]
pub extern "C" fn cu_pairs(nl: i32, max_gap: f64, has_reach: i32, all_pairs: i32) -> u32 {
    CU.with(|c| {
        let mut c = c.borrow_mut();
        let Cu { f, i, out_i, out_f } = &mut *c;
        let (ax, ay, bx, by, pr, reach) = (&f[0], &f[1], &f[2], &f[3], &f[4], &f[5]);
        let (po, net, kind, fpi, lmask) = (&i[0], &i[1], &i[2], &i[3], &i[4]);
        let np = po.len(); let n = net.len() as u64;
        let has_reach = has_reach != 0; let all_pairs = all_pairs != 0;

        // Alles einmal am Eingang prüfen, die Schleifen unten verlassen sich darauf: Verweise, endliche Lage, Aufwand
        out_i.clear(); out_f.clear();
        if !(0..=31).contains(&nl) || !(max_gap.abs() <= MAX_REACH) { return BAD; }
        if has_reach && reach.iter().any(|r| !(r.abs() <= MAX_REACH)) { return BAD; }
        let mut work = 0.0f64; let mut far = 0.0f64;
        let (mut lox, mut loy, mut hiy) = (0.0f64, 0.0f64, 0.0f64);
        for p in 0..np {
            let o = po[p] as usize; // negativ wird riesig
            if o >= net.len() || ![ax[p], ay[p], bx[p], by[p]].iter().all(|v| v.abs() <= MAX_POS) || !(pr[p].abs() <= MAX_REACH) { return BAD; }
            let g = pr[p] + (if has_reach { reach[o] } else { max_gap / 2.0 });
            if g > far { far = g; }
            work += (hypot(bx[p] - ax[p], by[p] - ay[p]) / 2.0 + 1.0) * (2.0 * g + 4.0) * (2.0 * g + 4.0);
            let (y0, y1) = if ay[p] < by[p] { (ay[p], by[p]) } else { (by[p], ay[p]) };
            let x0 = if ax[p] < bx[p] { ax[p] } else { bx[p] };
            if p == 0 || x0 < lox { lox = x0; }
            if p == 0 || y0 < loy { loy = y0; }
            if p == 0 || y1 > hiy { hiy = y1; }
        }
        if work > MAX_WORK { return BAD; }
        // Zellen ab der Ecke des belegten Bereichs zählen: eindeutig bei jeder Lage der Platine
        let (ox, oy) = ((lox - far).floor() as i64 - 2, (loy - far).floor() as i64 - 2);
        let row = (hiy + far).ceil() as i64 + 3 - oy;
        let key = |cx: i64, cy: i64| -> i64 { (cx - ox) * row + (cy - oy) };

        // Raster je Lage, Zellen in Einfügereihenfolge
        let mut grids: Vec<(FxMap<i64, usize>, Vec<Vec<u32>>)> = (0..nl).map(|_| (FxMap::default(), Vec::new())).collect();
        let mut cells: Vec<i64> = Vec::new();
        let mut seen: FxMap<i64, ()> = FxMap::default();
        for p in 0..np {
            let o = po[p] as usize;
            let g = pr[p] + (if has_reach { reach[o] } else { max_gap / 2.0 }) + 1e-3;
            let len = hypot(bx[p] - ax[p], by[p] - ay[p]);
            let nn = jmax(1.0, (len / 2.0).ceil());
            cells.clear(); seen.clear();
            let mut s = 0.0;
            while s < nn {
                let x0 = ax[p] + (bx[p] - ax[p]) * s / nn; let y0 = ay[p] + (by[p] - ay[p]) * s / nn;
                let x1 = ax[p] + (bx[p] - ax[p]) * (s + 1.0) / nn; let y1 = ay[p] + (by[p] - ay[p]) * (s + 1.0) / nn;
                let cx1 = ((jmax(x0, x1) + g) / 1.0).floor() as i64; let cy1 = ((jmax(y0, y1) + g) / 1.0).floor() as i64;
                let mut cx = ((jmin(x0, x1) - g) / 1.0).floor() as i64;
                while cx <= cx1 {
                    let mut cy = ((jmin(y0, y1) - g) / 1.0).floor() as i64;
                    while cy <= cy1 { let k = key(cx, cy); if seen.insert(k, ()).is_none() { cells.push(k); } cy += 1; }
                    cx += 1;
                }
                s += 1.0;
            }
            let lm = lmask[o] as u32;
            for l in 0..nl {
                if lm & (1 << l) == 0 { continue; }
                let (idx, lists) = &mut grids[l as usize];
                for &k in &cells {
                    match idx.get(&k) { Some(&j) => lists[j].push(p as u32), None => { idx.insert(k, lists.len()); lists.push(vec![p as u32]); } }
                }
            }
        }

        // Hüllrechtecke
        let mut x0 = vec![0.0; np]; let mut y0 = vec![0.0; np]; let mut x1 = vec![0.0; np]; let mut y1 = vec![0.0; np];
        for p in 0..np { x0[p] = jmin(ax[p], bx[p]); x1[p] = jmax(ax[p], bx[p]); y0[p] = jmin(ay[p], by[p]); y1[p] = jmax(ay[p], by[p]); }

        // gefundene Paare in Einfügereihenfolge
        let mut found: FxMap<u64, usize> = FxMap::default();
        let mut done: FxMap<u64, ()> = FxMap::default();
        let npp = np as u64;
        for l in 0..nl {
            done.clear();
            let (_, lists) = &grids[l as usize];
            for cell in lists {
                for x in 0..cell.len() {
                    let p = cell[x] as usize; let oa = po[p] as usize;
                    for y in x + 1..cell.len() {
                        let q = cell[y] as usize; let ob = po[q] as usize;
                        if oa == ob { continue; }
                        if !all_pairs {
                            if kind[oa] == KIND_PAD && kind[ob] == KIND_PAD && fpi[oa] == fpi[ob] && net[oa] != net[ob] { continue; }
                        }
                        let same = net[oa] == net[ob];
                        let k = if oa < ob { oa as u64 * n + ob as u64 } else { ob as u64 * n + oa as u64 };
                        let old = found.get(&k).copied();
                        if let Some(j) = old { if out_f[j * 3] <= 0.0 { continue; } }
                        let limit = if same { 1e-3 } else if has_reach { jmax(reach[oa], reach[ob]) } else { max_gap };
                        let dx = jmax(jmax(0.0, x0[q] - x1[p]), x0[p] - x1[q]);
                        let dy = jmax(jmax(0.0, y0[q] - y1[p]), y0[p] - y1[q]);
                        if hypot(dx, dy) - pr[p] - pr[q] > limit { continue; }
                        let pk = if p < q { p as u64 * npp + q as u64 } else { q as u64 * npp + p as u64 };
                        if done.insert(pk, ()).is_some() { continue; }
                        let (d, atx, aty) = seg_seg((ax[p], ay[p]), (bx[p], by[p]), (ax[q], ay[q]), (bx[q], by[q]));
                        let gap = d - pr[p] - pr[q];
                        if if same { gap <= limit } else { gap < limit - 1e-6 } {
                            match old {
                                Some(j) => if gap < out_f[j * 3] { out_i[j * 3 + 2] = l; out_f[j * 3] = gap; out_f[j * 3 + 1] = atx; out_f[j * 3 + 2] = aty; },
                                None => {
                                    found.insert(k, out_i.len() / 3);
                                    out_i.extend_from_slice(&[oa.min(ob) as i32, oa.max(ob) as i32, l]);
                                    out_f.extend_from_slice(&[gap, atx, aty]);
                                }
                            }
                        }
                    }
                }
            }
        }
        (out_i.len() / 3) as u32
    })
}
