//! Rechenkerne von BoardLab. Schnittstelle: schlichte C-Funktionen auf dem linearen WASM-Speicher, ohne Hilfsbibliothek.
//! Die TypeScript-Seite (src/core/native/kernels.ts) schreibt Eingaben in Puffer, die dieses Modul bereitstellt, und
//! liest Ergebnisse von dort. Jede Funktion rechnet bitgenau wie ihr TypeScript-Gegenstück – Vergleichstests prüfen das.

pub mod astar;
pub mod copper;
pub mod current;
pub mod grid;
pub mod negotiate;
pub mod sim;
pub mod simd;
pub mod thermal;
pub mod thermal_mg;
pub mod thermal_ml;

use std::cell::RefCell;

thread_local! {
    /// Puffer, die JavaScript direkt beschreibt bzw. liest (Zeiger bleiben gültig, bis die Größe sich ändert)
    pub(crate) static BUF: RefCell<Buffers> = RefCell::new(Buffers::default());
}

#[derive(Default)]
pub(crate) struct Buffers {
    pub grid: Vec<u8>,
    pub via: Vec<u8>,
    pub pen: Vec<u8>,
    pub out: Vec<i32>,
}

/// Puffer der Größe `n` bereitstellen (Inhalt beliebig) und Zeiger liefern.
fn reserve(v: &mut Vec<u8>, n: usize) -> *mut u8 {
    if v.len() != n { v.clear(); v.resize(n, 0); }
    v.as_mut_ptr()
}

/// Sperrkarten aller Lagen (Lage für Lage, je nx·ny Bytes)
#[unsafe(no_mangle)]
pub extern "C" fn grid_buf(len: u32) -> *mut u8 { BUF.with(|b| reserve(&mut b.borrow_mut().grid, len as usize)) }
/// Via-Sperrkarte (nx·ny Bytes)
#[unsafe(no_mangle)]
pub extern "C" fn via_buf(len: u32) -> *mut u8 { BUF.with(|b| reserve(&mut b.borrow_mut().via, len as usize)) }
/// Aufpreis-Karten aller Lagen (wie grid)
#[unsafe(no_mangle)]
pub extern "C" fn pen_buf(len: u32) -> *mut u8 { BUF.with(|b| reserve(&mut b.borrow_mut().pen, len as usize)) }
/// Ergebnis der letzten Suche (Knoten-Nummern)
#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const i32 { BUF.with(|b| b.borrow().out.as_ptr()) }
