//! A*-Wegsuche im Leiterbahnraster – Gegenstück zu `findPath` in src/core/edit/pathfind.ts.
//! Gleiche Reihenfolge der Nachbarn, gleicher Heap, gleiche Rundung (Kosten als f32 gespeichert, mit f64 gerechnet),
//! damit beide Fassungen dieselben Wege liefern.

use crate::BUF;
use std::cell::RefCell;

/// Arbeitsfelder, die von Suche zu Suche bleiben: statt sie jedes Mal anzulegen und zu füllen, gilt ein Eintrag nur,
/// wenn sein Stempel zur laufenden Suche passt (epoch = offen/bewertet, epoch+1 = abgeschlossen).
#[derive(Default)]
struct Work { gs: Vec<f32>, came: Vec<i32>, stamp: Vec<u32>, epoch: u32 }
thread_local! { static WORK: RefCell<Work> = RefCell::new(Work::default()); }

/// Felder der Erreichbarkeitsprüfung (Stempel je Seite, Warteschlangen)
#[derive(Default)]
struct Flood { mark: Vec<u32>, epoch: u32, qa: Vec<u32>, qb: Vec<u32> }
thread_local! { static FLOOD: RefCell<Flood> = RefCell::new(Flood::default()); }

/// Hängen Start und Ziel überhaupt zusammen? Flutet abwechselnd von beiden Seiten mit genau den Zügen der Suche
/// (Nachbarn ohne Eckenschneiden, Lagenwechsel an freien Via-Stellen). Die Züge sind umkehrbar, also genügt es, wenn
/// sich beide Fluten treffen – oder eine Seite ausläuft (dann gibt es keinen Weg; meist ist ein Pad eingeschlossen,
/// und diese Seite ist nach wenigen Zellen fertig statt nach der ganzen Platine).
#[allow(clippy::too_many_arguments)]
fn connected(grid: &[u8], via: &[u8], use_vias: bool, nx: i32, nl: i32, cells: usize,
    sx: i32, sy: i32, tx: i32, ty: i32, from_mask: u32, to_mask: u32,
    wx0: i32, wx1: i32, wy0: i32, wy1: i32) -> bool {
    FLOOD.with(|fl| {
        let mut fl = fl.borrow_mut();
        let w = (wx1 - wx0 + 1) as usize;
        let h = (wy1 - wy0 + 1) as usize;
        let wh = w * h;
        let n = wh * nl as usize;
        if fl.mark.len() < n { fl.mark.resize(n, 0); }
        if fl.epoch >= u32::MAX - 4 { fl.mark.iter_mut().for_each(|s| *s = 0); fl.epoch = 0; }
        fl.epoch += 2;
        let ea = fl.epoch; let eb = ea + 1;
        let Flood { mark, qa, qb, .. } = &mut *fl;
        qa.clear(); qb.clear();
        let id = |l: i32, ix: i32, iy: i32| -> usize { (l as usize * h + (iy - wy0) as usize) * w + (ix - wx0) as usize };
        let cell = |ix: i32, iy: i32| -> usize { iy as usize * nx as usize + ix as usize };
        for l in 0..nl {
            if from_mask & (1 << l) != 0 && grid[l as usize * cells + cell(sx, sy)] == 0 { let i = id(l, sx, sy); mark[i] = ea; qa.push(i as u32); }
        }
        for l in 0..nl {
            if to_mask & (1 << l) != 0 && grid[l as usize * cells + cell(tx, ty)] == 0 {
                let i = id(l, tx, ty);
                if mark[i] == ea { return true; }
                mark[i] = eb; qb.push(i as u32);
            }
        }
        let (mut ha, mut hb) = (0usize, 0usize);
        loop {
            // die Seite mit der kleineren Front weiterfluten
            let side_a = (qa.len() - ha) <= (qb.len() - hb);
            let (q, head, me, other) = if side_a { (&mut *qa, &mut ha, ea, eb) } else { (&mut *qb, &mut hb, eb, ea) };
            if *head >= q.len() { return false; }
            let cur = q[*head] as usize; *head += 1;
            let l = (cur / wh) as i32;
            let rem = cur - l as usize * wh;
            let iy = (rem / w) as i32 + wy0;
            let ix = (rem % w) as i32 + wx0;
            let m = &grid[l as usize * cells..(l as usize + 1) * cells];
            for d in 0..8 {
                let nxx = ix + DX[d]; let nyy = iy + DY[d];
                if nxx < wx0 || nxx > wx1 || nyy < wy0 || nyy > wy1 || m[cell(nxx, nyy)] != 0 { continue; }
                if d >= 4 && (m[cell(nxx, iy)] != 0 || m[cell(ix, nyy)] != 0) { continue; }
                let nd = id(l, nxx, nyy);
                let mk = mark[nd];
                if mk == other { return true; }
                if mk != me { mark[nd] = me; q.push(nd as u32); }
            }
            if use_vias && via[cell(ix, iy)] == 0 {
                for l2 in 0..nl {
                    if l2 == l || grid[l2 as usize * cells + cell(ix, iy)] != 0 { continue; }
                    let nd = id(l2, ix, iy);
                    let mk = mark[nd];
                    if mk == other { return true; }
                    if mk != me { mark[nd] = me; q.push(nd as u32); }
                }
            }
        }
    })
}

const DX: [i32; 8] = [1, -1, 0, 0, 1, 1, -1, -1];
const DY: [i32; 8] = [0, 0, 1, -1, 1, -1, 1, -1];

/// Binärer Min-Heap über (f, Knoten) – exakt wie hpush/hpop in pathfind.ts
/// (f, Knoten) liegen zusammen im Speicher – ein Zugriff statt zwei je Vergleich
struct Heap { h: Vec<(f64, i32)> }
impl Heap {
    #[inline]
    fn len(&self) -> usize { self.h.len() }
    #[inline]
    fn push(&mut self, f: f64, nd: i32) {
        let mut i = self.h.len();
        self.h.push((f, nd));
        let h = self.h.as_mut_ptr();
        unsafe {
            while i > 0 {
                let p = (i - 1) >> 1;
                if (*h.add(p)).0 <= f { break; }
                *h.add(i) = *h.add(p); i = p;
            }
            *h.add(i) = (f, nd);
        }
    }
    #[inline]
    fn pop(&mut self) -> i32 {
        let top = self.h[0].1;
        let last = self.h.pop().unwrap();
        let n = self.h.len();
        if n > 0 {
            let f = last.0;
            let h = self.h.as_mut_ptr();
            unsafe {
                let mut i = 0;
                loop {
                    let mut c = 2 * i + 1;
                    if c >= n { break; }
                    if c + 1 < n && (*h.add(c + 1)).0 < (*h.add(c)).0 { c += 1; }
                    if (*h.add(c)).0 >= f { break; }
                    *h.add(i) = *h.add(c); i = c;
                }
                *h.add(i) = last;
            }
        }
        top
    }
}

/// Sucht im Fenster [wx0..=wx1]×[wy0..=wy1] von (sx,sy) auf den Lagen `from_mask` nach (tx,ty) auf `to_mask`.
/// Rückgabe: Anzahl Knoten des Wegs (abgelegt in out, Start zuerst), -1 = kein Weg, -2 = Eingaben passen nicht zu den Karten.
/// `pen_cost` < 0: keine Aufpreis-Karten. `use_vias` = 0/1.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn astar(
    nx: i32, ny: i32, nl: i32,
    sx: i32, sy: i32, tx: i32, ty: i32,
    from_mask: u32, to_mask: u32, use_vias: i32,
    wx0: i32, wx1: i32, wy0: i32, wy1: i32,
    via_cost: f64, pen_cost: f64, max_nodes: f64,
) -> i32 {
    WORK.with(|wk| BUF.with(|b| {
        let mut wk = wk.borrow_mut();
        let mut b = b.borrow_mut();
        // Einmal am Eingang: Fenster im Raster, Start und Ziel im Fenster, Karten vollständig, Knotennummern passen in i32.
        // Darauf verlassen sich die Zugriffe ohne Grenzprüfung unten.
        if nx < 1 || ny < 1 || !(1..=31).contains(&nl) || wx0 < 0 || wy0 < 0 || wx1 >= nx || wy1 >= ny
            || sx < wx0 || sx > wx1 || tx < wx0 || tx > wx1 || sy < wy0 || sy > wy1 || ty < wy0 || ty > wy1 { return -2; }
        let need = nx as u64 * ny as u64;
        // erst die Fläche allein: mal Lagenzahl liefe sie auch in u64 über und passte dann scheinbar zu kleinen Karten
        if need > i32::MAX as u64 || need * nl as u64 > i32::MAX as u64 || b.grid.len() as u64 != need * nl as u64
            || (use_vias != 0 && nl > 1 && b.via.len() as u64 != need) || (pen_cost >= 0.0 && b.pen.len() != b.grid.len()) { return -2; }
        let cells = (nx as usize) * (ny as usize);
        let w = (wx1 - wx0 + 1) as usize;
        let h = (wy1 - wy0 + 1) as usize;
        let wh = w * h;
        let n = wh * nl as usize;
        if wk.stamp.len() < n { wk.gs.resize(n, 0.0); wk.came.resize(n, -1); wk.stamp.resize(n, 0); }
        if wk.epoch >= u32::MAX - 4 { wk.stamp.iter_mut().for_each(|s| *s = 0); wk.epoch = 0; }
        wk.epoch += 2;
        let epoch = wk.epoch;
        let Work { gs, came, stamp, .. } = &mut *wk;
        // g-Wert (unbewertet = unendlich) und abgeschlossen – über den Stempel
        // Indizes stammen aus dem Fenster (geprüft) – ohne erneute Grenzprüfung
        macro_rules! g_of { ($i:expr) => { unsafe { if *stamp.get_unchecked($i) >= epoch { *gs.get_unchecked($i) } else { f32::INFINITY } } } }
        macro_rules! closed { ($i:expr) => { unsafe { *stamp.get_unchecked($i) == epoch + 1 } } }
        macro_rules! set_g { ($i:expr, $v:expr, $c:expr) => { unsafe { *gs.get_unchecked_mut($i) = $v; *came.get_unchecked_mut($i) = $c; *stamp.get_unchecked_mut($i) = epoch; } } }
        let id = |l: i32, ix: i32, iy: i32| -> usize { (l as usize * h + (iy - wy0) as usize) * w + (ix - wx0) as usize };
        let hx = |ix: i32, iy: i32| -> f64 {
            let dx = (ix - tx).abs() as f64;
            let dy = (iy - ty).abs() as f64;
            (dx.max(dy) + 0.41421356 * dx.min(dy)) * 1.001
        };
        let grid = &b.grid;
        let via = &b.via;
        let pen = &b.pen;
        let use_pen = pen_cost >= 0.0;
        let use_vias = use_vias != 0 && nl > 1;
        if !connected(grid, via, use_vias, nx, nl, cells, sx, sy, tx, ty, from_mask, to_mask, wx0, wx1, wy0, wy1) { return -1; }
        let mut heap = Heap { h: Vec::with_capacity(4096) };
        let cell = |ix: i32, iy: i32| -> usize { iy as usize * nx as usize + ix as usize };

        for l in 0..nl {
            if from_mask & (1 << l) == 0 { continue; }
            if grid[l as usize * cells + cell(sx, sy)] != 0 { continue; }
            let s = id(l, sx, sy);
            set_g!(s, 0.0, -1);
            heap.push(hx(sx, sy), s as i32);
        }
        let mut goal: i64 = -1;
        let mut count: f64 = 0.0;
        while heap.len() > 0 {
            let cur = heap.pop() as usize;
            if closed!(cur) { continue; }
            stamp[cur] = epoch + 1;
            let l = (cur / wh) as i32;
            let rem = cur - l as usize * wh;
            let iy = (rem / w) as i32 + wy0;
            let ix = (rem % w) as i32 + wx0;
            if ix == tx && iy == ty && to_mask & (1 << l) != 0 { goal = cur as i64; break; }
            count += 1.0;
            if count > max_nodes { break; }
            let m = &grid[l as usize * cells..(l as usize + 1) * cells];
            let mm = |c: usize| -> u8 { unsafe { *m.get_unchecked(c) } };
            let gc = gs[cur] as f64;
            for d in 0..8 {
                let nxx = ix + DX[d];
                let nyy = iy + DY[d];
                if nxx < wx0 || nxx > wx1 || nyy < wy0 || nyy > wy1 || mm(cell(nxx, nyy)) != 0 { continue; }
                if d >= 4 && (mm(cell(nxx, iy)) != 0 || mm(cell(ix, nyy)) != 0) { continue; }
                let nd = id(l, nxx, nyy);
                if closed!(nd) { continue; }
                let step = if d < 4 { 1.0 } else { 1.41421356 };
                let fac = if use_pen && pen[l as usize * cells + cell(nxx, nyy)] != 0 { 1.0 + pen_cost } else { 1.0 };
                let ng = gc + step * fac;
                if ng < g_of!(nd) as f64 { set_g!(nd, ng as f32, cur as i32); heap.push(ng + hx(nxx, nyy), nd as i32); }
            }
            if use_vias && via[cell(ix, iy)] == 0 {
                for l2 in 0..nl {
                    if l2 == l || grid[l2 as usize * cells + cell(ix, iy)] != 0 { continue; }
                    let nd = id(l2, ix, iy);
                    if closed!(nd) { continue; }
                    let ng = gc + via_cost;
                    if ng < g_of!(nd) as f64 { set_g!(nd, ng as f32, cur as i32); heap.push(ng + hx(ix, iy), nd as i32); }
                }
            }
        }
        if goal < 0 { return -1; }
        let mut path = Vec::new();
        let mut c = goal as i32;
        while c >= 0 { path.push(c); c = came[c as usize]; }
        path.reverse();
        let len = path.len() as i32;
        b.out = path;
        len
    }))
}
