//! Wegsuche des verhandelnden Routers – Gegenstück zu `search` in src/core/edit/route/negotiate.ts.
//! Zustand = (Lage, Zelle, Laufrichtung 0–7, 8 = steht). Gleiche Reihenfolge, gleiche Fächer der Warteschlange und gleiche
//! Rundung (Kosten als f32 gespeichert, mit f64 gerechnet): Beide Fassungen liefern denselben Weg.
//! Karten (Sperren, Belegung, Aufpreise) liegen in einem Speicherblock, den die TypeScript-Seite direkt beschreibt.

use crate::BUF;
use std::cell::RefCell;

const DX: [i32; 8] = [1, 1, 0, -1, -1, -1, 0, 1];
const DY: [i32; 8] = [0, 1, 1, 1, 0, -1, -1, -1];
const BK: usize = 1 << 16;
const R2: f64 = std::f64::consts::SQRT_2;
const OCT: f64 = 0.41421356;

#[derive(Default)]
struct Neg { arena: Vec<u64>, io: Vec<i32>, par: Vec<f64>, gs: Vec<f32>, from: Vec<u16>, ep: Vec<u32>, epoch: u32, head: Vec<i32>, state: Vec<i32>, next: Vec<i32>, goal: Vec<u8>, best: Vec<f32>, bep: Vec<u32>, side: Vec<u8>, work: f64 }
thread_local! { static NEG: RefCell<Neg> = RefCell::new(Neg::default()); }

/// Feld auf mindestens `n` Einträge bringen; false = Speicher reicht nicht (statt eines Abbruchs mitten im Kern)
fn grow<T: Clone>(v: &mut Vec<T>, n: usize, fill: T) -> bool {
    if v.len() < n { if v.try_reserve_exact(n - v.len()).is_err() { return false; } v.resize(n, fill); }
    true
}
/// Liegen `n` Einträge zu `size` Bytes ab Lage `at` ausgerichtet im Speicherblock?
fn fits(arena: &[u64], at: f64, n: usize, size: usize) -> bool {
    at >= 0.0 && at <= u32::MAX as f64 && at.fract() == 0.0 && (at as u64).is_multiple_of(size as u64) && at as u64 + n as u64 * size as u64 <= arena.len() as u64 * 8
}
/// Zellen eines Rasters; None = leer oder zu groß für die Zellnummern (i32)
fn cells(nx: i32, ny: i32) -> Option<usize> { if nx < 1 || ny < 1 { None } else { nx.checked_mul(ny).map(|n| n as usize) } }

/// Speicherblock für alle Karten, mit Nullen gefüllt (Nullzeiger = Speicher reicht nicht); 0 gibt ihn und die Arbeitsfelder frei.
#[unsafe(no_mangle)]
pub extern "C" fn ng_arena(bytes: u32) -> *mut u64 {
    NEG.with(|n| {
        let mut n = n.borrow_mut();
        if bytes == 0 { *n = Neg::default(); return std::ptr::null_mut(); }
        n.arena = Vec::new();
        if !grow(&mut n.arena, (bytes as usize).div_ceil(8), 0) { return std::ptr::null_mut(); }
        n.arena.as_mut_ptr()
    })
}
/// Eingabeliste: Zellen des Baums, dann Zielzellen (Lage·N + Zelle)
#[unsafe(no_mangle)]
pub extern "C" fn ng_io(len: u32) -> *mut i32 { NEG.with(|n| { let mut n = n.borrow_mut(); if n.io.len() < len as usize { n.io.resize(len as usize, 0); } n.io.as_mut_ptr() }) }
/// Zahlenwerte der Suche (Reihenfolge wie in negotiate.ts)
#[unsafe(no_mangle)]
pub extern "C" fn ng_par() -> *mut f64 { NEG.with(|n| { let mut n = n.borrow_mut(); if n.par.is_empty() { n.par.resize(64, 0.0); } n.par.as_mut_ptr() }) }

/// Aufwand der letzten Suche: besuchte Zustände (Flutung zählt ein Viertel)
#[unsafe(no_mangle)]
pub extern "C" fn ng_work() -> f64 { NEG.with(|n| n.borrow().work) }
/// Eine Suche; Rückgabe: Länge des Wegs (in out: Lage·N + Zelle, Start zuerst), -1 = kein Weg, -2 = Eingaben passen nicht
/// zum Speicherblock oder der Speicher reicht nicht.
#[unsafe(no_mangle)]
pub extern "C" fn ng_search(n_tree: u32, n_goal: u32) -> i32 { NEG.with(|ng| BUF.with(|b| unsafe {
    let mut ng = ng.borrow_mut();
    let Neg { arena, io, par, gs, from, ep, epoch, head, state, next, goal, best, bep, side, work } = &mut *ng;
    *work = 0.0;
    // Einmal am Eingang, darauf verlassen sich die Zugriffe ohne Grenzprüfung unten: Raster und Fenster stimmig, Zustands-
    // nummern passen in i32, Kosten endlich, jede Karte ganz im Speicherblock, alle Start- und Zielzellen im Raster.
    if par.len() < 42 || n_tree as u64 + n_goal as u64 > io.len() as u64 { return -2; }
    let int = |i: usize, lo: i32, hi: i32| par[i] >= lo as f64 && par[i] <= hi as f64 && par[i].fract() == 0.0;
    if !int(0, 1, i32::MAX) || !int(1, 1, 31) || !int(2, 1, i32::MAX) || !int(14, 0, 0xffff) { return -2; }
    {
        let (nx, nl, n) = (par[0] as i32, par[1] as usize, par[2] as i32); let ny = n / nx;
        if n % nx != 0 || n as u64 * nl as u64 > i32::MAX as u64 { return -2; }
        if !int(3, 0, nx - 1) || !int(4, 0, nx - 1) || !int(5, 0, ny - 1) || !int(6, 0, ny - 1) || par[3] > par[4] || par[5] > par[6] { return -2; }
        if !int(7, 0, nx) || !int(8, 0, nx) || !int(9, 0, ny) || !int(10, 0, ny) { return -2; }
        if (par[4] - par[3] + 1.0) * (par[6] - par[5] + 1.0) * nl as f64 * 9.0 > i32::MAX as f64 { return -2; }
        if !par[15..=25].iter().chain(&[par[39], par[41]]).all(|v| *v >= 0.0 && v.is_finite()) { return -2; }
        let (one, all) = (n as usize, n as usize * nl);
        let ok = |i: usize, len: usize, size: usize| fits(arena, par[i], len, size);
        if !(26..=29).all(|i| ok(i, all, 2)) || !(30..=32).all(|i| ok(i, one, 2)) || (par[33] >= 0.0 && !(ok(33, all, 2) && ok(34, all, 2)))
            || !ok(35, all, 4) || !ok(36, all, 4) || !ok(37, all, 1) || !ok(38, 4 * all, 1) { return -2; }
        if io[..(n_tree + n_goal) as usize].iter().any(|&c| c as u32 as usize >= all) { return -2; }
    }
    let base = arena.as_ptr() as *const u8;
    let p = |i: usize| par[i];
    let (nx, nl, n) = (p(0) as i32, p(1) as usize, p(2) as usize);
    let (wx0, wx1, wy0, wy1) = (p(3) as i32, p(4) as i32, p(5) as i32, p(6) as i32);
    let (gx0, gx1, gy0, gy1) = (p(7) as i32, p(8) as i32, p(9) as i32, p(10) as i32);
    let (near, hard, start_l, id) = (p(11) != 0.0, p(12) != 0.0, p(13) as i32, p(14) as u16);
    let (hw, occ_c, via_c, narrow, alone, tight) = (p(15), p(16), p(17), p(18), p(19), p(20));
    let bend = [0.0, p(21), p(22)];
    let (ex_d, ex_s, via_occ) = (p(23), p(24), p(25));
    let u16p = |i: usize| base.add(p(i) as usize) as *const u16;
    let (n_own, n_occ, t_own, t_occ, v_own, v_occ, no_via) = (u16p(26), u16p(27), u16p(28), u16p(29), u16p(30), u16p(31), u16p(32));
    let wide = p(33) >= 0.0;
    let (w_own, w_occ) = if wide { (u16p(33), u16p(34)) } else { (n_own, n_occ) };
    let (soft, hist) = (base.add(p(35) as usize) as *const f32, base.add(p(36) as usize) as *const f32);
    let (ex, bund) = (base.add(p(37) as usize), base.add(p(38) as usize));
    let bnd = nl * n; let slack = p(39); let diag = R2 * p(41);

    let ww = (wx1 - wx0 + 1) as usize;
    let wh = (wy1 - wy0 + 1) as usize;
    let wn = ww * wh;
    let s_len = wn * nl * 9;
    if !(grow(gs, s_len, 0.0) && grow(from, s_len, 0) && grow(ep, s_len, 0) && grow(best, wn * nl, 0.0) && grow(bep, wn * nl, 0)) { return -2; }
    if *epoch >= u32::MAX - 4 { ep.iter_mut().for_each(|e| *e = 0); bep.iter_mut().for_each(|e| *e = 0); *epoch = 0; }
    *epoch += 2;
    let open = *epoch; let done = open + 1;
    if head.len() != BK { head.resize(BK, -1); }
    head.iter_mut().for_each(|h| *h = -1);
    state.clear(); next.clear();
    if goal.len() != bnd { goal.clear(); goal.resize(bnd, 0); }
    let tree = &io[..n_tree as usize];
    let goals = &io[n_tree as usize..(n_tree + n_goal) as usize];
    // Letzter Versuch oder nur noch freier Platz: erst von beiden Seiten abwechselnd fluten. Ist eine Seite eingeschlossen,
    // gibt es keinen Weg – das zeigt sich nach wenigen Zellen statt nach der ganzen Platine.
    if p(40) != 0.0 && !near {
        side.clear(); side.resize(bnd, 0);
        let mut q: [Vec<i32>; 2] = [Vec::new(), Vec::new()]; let mut at = [0usize; 2]; let mut met = false;
        for (w, l) in [tree, goals].iter().enumerate() { for &c in l.iter() {
            let x = (c as usize % n) as i32 % nx; let y = (c as usize % n) as i32 / nx;
            if x < wx0 || x > wx1 || y < wy0 || y > wy1 { continue; }
            if side[c as usize] == 2 - w as u8 { met = true; }
            if side[c as usize] == 0 { side[c as usize] = w as u8 + 1; q[w].push(c); }
        } }
        'flood: while !met {
            for w in 0..2 {
                for _ in 0..64 {
                    if at[w] >= q[w].len() { return -1; }
                    let i = q[w][at[w]] as usize; at[w] += 1; *work += 0.25;
                    let l = i / n; let c = i - l * n; let x = c as i32 % nx; let y = c as i32 / nx;
                    for d in 0..8 + nl {
                        let j = if d < 8 {
                            let xn = x + DX[d]; let yn = y + DY[d];
                            if xn < wx0 || xn > wx1 || yn < wy0 || yn > wy1 { continue; }
                            l * n + yn as usize * nx as usize + xn as usize
                        } else {
                            if d - 8 == l { continue; }
                            let vo = *v_own.add(c);
                            if (vo != 0 && vo != id) || *no_via.add(c) != 0 || (hard && *v_occ.add(c) != 0) { continue; }
                            (d - 8) * n + c
                        };
                        let s = side[j];
                        if s == w as u8 + 1 { continue; }
                        if s != 0 { met = true; break 'flood; }
                        let no = *n_own.add(j);
                        if (no != 0 && no != id) || (hard && *n_occ.add(j) != 0) { continue; }
                        side[j] = w as u8 + 1; q[w].push(j as i32);
                    }
                }
            }
        }
    }

    for &g in goals { goal[g as usize] = 1; }
    let hd = |x: i32, y: i32| -> f64 {
        if near { return 0.0; }
        let dx = (if x < gx0 { gx0 - x } else if x > gx1 { x - gx1 } else { 0 }) as f64;
        let dy = (if y < gy0 { gy0 - y } else if y > gy1 { y - gy1 } else { 0 }) as f64;
        if dx > dy { dx + OCT * dy } else { dy + OCT * dx }
    };
    let mut cur: usize = usize::MAX;
    let mut live = 0i64;
    macro_rules! push { ($f:expr, $k:expr) => { {
        let i = ($f * 2.0).floor() as usize;
        if i < cur { cur = i; }
        let h = i & (BK - 1);
        state.push($k as i32); next.push(*head.get_unchecked(h)); *head.get_unchecked_mut(h) = state.len() as i32 - 1; live += 1;
    } } }
    for &s in tree {
        let l = s as usize / n; let c = s as usize - l * n;
        let x = c as i32 % nx; let y = c as i32 / nx;
        if x < wx0 || x > wx1 || y < wy0 || y > wy1 { continue; }
        let k = (l * wn + (y - wy0) as usize * ww + (x - wx0) as usize) * 9 + 8;
        gs[k] = 0.0; from[k] = 0; ep[k] = open;
        push!(hw * hd(x, y), k);
    }
    let mut end = usize::MAX;
    while live > 0 {
        let mut h = cur & (BK - 1);
        while *head.get_unchecked(h) < 0 { cur += 1; h = cur & (BK - 1); }
        let it = *head.get_unchecked(h) as usize;
        *head.get_unchecked_mut(h) = *next.get_unchecked(it); live -= 1;
        let k = *state.get_unchecked(it) as usize;
        if *ep.get_unchecked(k) == done { continue; }
        *ep.get_unchecked_mut(k) = done; *work += 1.0;
        let d0 = k % 9; let sc = k / 9; let l = sc / wn; let wc = sc - l * wn;
        let xx = wc % ww; let yy = wc / ww;
        let x = xx as i32 + wx0; let y = yy as i32 + wy0;
        let c = y as usize * nx as usize + x as usize; let ln = l * n;
        let g0 = *gs.get_unchecked(k) as f64;
        if *goal.get_unchecked(ln + c) != 0 || (near && l as i32 != start_l) { end = k; break; }
        let e0 = *ex.add(ln + c);
        for d in 0..8usize {
            let mut turn = 0usize;
            if d0 < 8 { turn = d.abs_diff(d0); if turn > 4 { turn = 8 - turn; } if turn > 2 { continue; } }
            let xn = x + DX[d]; let yn = y + DY[d];
            if xn < wx0 || xn > wx1 || yn < wy0 || yn > wy1 { continue; }
            let i = ln + yn as usize * nx as usize + xn as usize;
            let no = *n_own.add(i);
            if no != 0 && no != id { continue; }
            let mut u = 1.0 + *soft.add(i) as f64 + *hist.add(i) as f64;
            let occ = *n_occ.add(i) != 0;
            if wide {
                let wo = *w_own.add(i);
                if wo != 0 && wo != id { u += narrow; if occ { if hard { continue; } u += occ_c; } }
                else if *w_occ.add(i) != 0 {
                    if hard { if occ { continue; } u += narrow; }
                    else { u += if occ { occ_c } else { narrow.min(occ_c) }; }
                }
            } else if occ { if hard { continue; } u += occ_c; }
            let to = *t_own.add(i);
            if (to != 0 && to != id) || *t_occ.add(i) != 0 { u += tight; }
            if alone != 0.0 && *bund.add((d & 3) * bnd + i) == 0 { u += alone; }
            let mut g = g0 + (if d & 1 != 0 { diag } else { 1.0 }) * u + bend[turn];
            let e1 = *ex.add(i);
            if (e0 | e1) != 0 {
                let e = if e1 & 8 != 0 { if e0 & 8 != 0 { 0 } else { e0 } } else if e1 != 0 { e1 } else if e0 & 8 != 0 { 0 } else { e0 };
                if e & 3 != 0 {
                    if if e & 1 != 0 { d != 0 && d != 4 } else { d != 2 && d != 6 } { g += ex_d; }
                    if e & 4 != 0 { g += ex_s; }
                }
            }
            let nk = (l * wn + (yn - wy0) as usize * ww + (xn - wx0) as usize) * 9 + d;
            let q = *ep.get_unchecked(nk);
            if q == done || (q == open && *gs.get_unchecked(nk) as f64 <= g) { continue; }
            // dieselbe Zelle ist aus anderer Richtung schon deutlich billiger erreicht: diese Richtung nicht weiterverfolgen
            let bc = nk / 9;
            if *bep.get_unchecked(bc) == open { let b0 = *best.get_unchecked(bc) as f64; if g > b0 + slack { continue; } if g < b0 { *best.get_unchecked_mut(bc) = g as f32; } }
            else { *bep.get_unchecked_mut(bc) = open; *best.get_unchecked_mut(bc) = g as f32; }
            *gs.get_unchecked_mut(nk) = g as f32; *from.get_unchecked_mut(nk) = d0 as u16; *ep.get_unchecked_mut(nk) = open;
            push!(g + hw * hd(xn, yn), nk);
        }
        if nl > 1 {
            let vo = *v_own.add(c);
            if (vo == 0 || vo == id) && *no_via.add(c) == 0 {
                let oc = *v_occ.add(c) != 0;
                if !(oc && hard) { for m in 0..nl {
                    if m == l { continue; }
                    let i = m * n + c; let no = *n_own.add(i);
                    if no != 0 && no != id { continue; }
                    let g = g0 + via_c + (if oc { via_occ } else { 0.0 }) + *hist.add(i) as f64 * 4.0;
                    let nk = (m * wn + wc) * 9 + 8;
                    let q = *ep.get_unchecked(nk);
                    if q == done || (q == open && *gs.get_unchecked(nk) as f64 <= g) { continue; }
                    *gs.get_unchecked_mut(nk) = g as f32; *from.get_unchecked_mut(nk) = d0 as u16 | ((l as u16 + 1) << 4); *ep.get_unchecked_mut(nk) = open;
                    push!(g + hw * hd(x, y), nk);
                } }
            }
        }
    }
    for &g in &io[n_tree as usize..(n_tree + n_goal) as usize] { goal[g as usize] = 0; }
    if end == usize::MAX { return -1; }
    let mut out: Vec<i32> = Vec::new();
    let mut k = end;
    loop {
        let d = k % 9; let sc = k / 9; let l = sc / wn; let wc = sc - l * wn; let xx = wc % ww; let yy = wc / ww;
        out.push((l * n + (yy + wy0 as usize) * nx as usize + xx + wx0 as usize) as i32);
        if gs[k] == 0.0 && d == 8 { break; }
        let fr = from[k]; let pd = (fr & 15) as usize;
        k = if d == 8 { (((fr >> 4) as usize - 1) * wn + wc) * 9 + pd }
            else { (l * wn + (yy as i32 - DY[d]) as usize * ww + (xx as i32 - DX[d]) as usize) * 9 + pd };
    }
    out.reverse();
    let len = out.len() as i32;
    b.borrow_mut().out = out;
    len
})) }

/// Alle Zellen im Abstand r (Zellen) um die gerade Strecke a–b um d ändern – Gegenstück zu `stampRun` in negotiate.ts.
/// `map` ist die Lage der Karte im Speicherblock. Rückgabe: 1, oder 0 = Eingaben passen nicht, nichts geändert.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn ng_run(map: u32, off: u32, nx: i32, ny: i32, a: i32, b: i32, r: f64, d: i32) -> i32 { NEG.with(|ng| unsafe {
    let mut ng = ng.borrow_mut();
    let Some(n) = cells(nx, ny) else { return 0 };
    if a < 0 || b < 0 || a as usize >= n || b as usize >= n || r.is_nan() || r < 0.0 || !fits(&ng.arena, map as f64 + off as f64 * 2.0, n, 2) { return 0; }
    let m = (ng.arena.as_mut_ptr() as *mut u8).add(map as usize) as *mut u16;
    let (mut ax, mut ay, mut bx, mut by) = ((a % nx) as f64, (a / nx) as f64, (b % nx) as f64, (b / nx) as f64);
    if ay > by { std::mem::swap(&mut ax, &mut bx); std::mem::swap(&mut ay, &mut by); }
    let s = if by == ay { 0.0 } else { (bx - ax) / (by - ay) };
    let k = r * std::f64::consts::FRAC_1_SQRT_2; let lx = ax.min(bx); let hx = ax.max(bx);
    let y0 = (ay - r).ceil().max(0.0) as i32; let y1 = (by + r).floor().min((ny - 1) as f64) as i32;
    for yi in y0..=y1 {
        let y = yi as f64;
        let (lo, hi) = if by == ay { let q = (r * r - (y - ay) * (y - ay)).max(0.0).sqrt(); (lx - q, hx + q) } else {
            let c0 = ay.max(y - r); let c1 = by.min(y + r);
            let yl = c1.min(c0.max(if s != 0.0 { y - s * k } else { y })); let yh = c1.min(c0.max(if s != 0.0 { y + s * k } else { y }));
            (ax + s * (yl - ay) - (r * r - (y - yl) * (y - yl)).max(0.0).sqrt(), ax + s * (yh - ay) + (r * r - (y - yh) * (y - yh)).max(0.0).sqrt())
        };
        let e = (hi + 1e-9).floor().min((nx - 1) as f64) as i32; let mut i = (lo - 1e-9).ceil().max(0.0) as i32;
        let row = m.add(off as usize + yi as usize * nx as usize);
        while i <= e { let c = row.add(i as usize); *c = (*c as i32).wrapping_add(d) as u16; i += 1; }
    }
    1
}) }

/// Zusammenhängende freie Flächenstücke einer Lage nummerieren (ab `first` ≥ 1, vier Nachbarn); Rückgabe: nächste freie Nummer,
/// -1 = Eingaben passen nicht, nichts geändert. `own`, `occ`, `mask` und `lab` sind Lagen im Speicherblock.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn ng_label(own: u32, occ: u32, mask: u32, lab: u32, nx: i32, ny: i32, id: u32, first: i32) -> i32 { NEG.with(|ng| unsafe {
    let mut ng = ng.borrow_mut(); let Neg { arena, state, work, .. } = &mut *ng;
    let Some(n) = cells(nx, ny) else { return -1 };
    // first = 0 hieße „noch ohne Nummer": Die Flutung käme nie zu Ende
    if first < 1 || first as u64 + n as u64 > i32::MAX as u64 || !fits(arena, own as f64, n, 2) || !fits(arena, occ as f64, n, 2) || !fits(arena, mask as f64, n, 1) || !fits(arena, lab as f64, n, 4) { return -1; }
    let base = arena.as_mut_ptr() as *mut u8; let nx = nx as usize;
    let own = base.add(own as usize) as *const u16; let occ = base.add(occ as usize) as *const u16; let mask = base.add(mask as usize); let lab = base.add(lab as usize) as *mut i32;
    for i in 0..n { *lab.add(i) = 0; }
    let free = |c: usize| *mask.add(c) != 0 && *lab.add(c) == 0 && *occ.add(c) == 0 && (*own.add(c) == 0 || *own.add(c) as u32 == id);
    let mut next = first; let mut seen = 0usize; state.clear();
    for c in 0..n {
        if !free(c) { continue; }
        *lab.add(c) = next; state.push(c as i32);
        while let Some(u) = state.pop() {
            let u = u as usize; seen += 1; let x = u % nx;
            if x > 0 && free(u - 1) { *lab.add(u - 1) = next; state.push(u as i32 - 1); }
            if x + 1 < nx && free(u + 1) { *lab.add(u + 1) = next; state.push(u as i32 + 1); }
            if u >= nx && free(u - nx) { *lab.add(u - nx) = next; state.push((u - nx) as i32); }
            if u + nx < n && free(u + nx) { *lab.add(u + nx) = next; state.push((u + nx) as i32); }
        }
        next += 1;
    }
    *work = seen as f64; next
}) }
