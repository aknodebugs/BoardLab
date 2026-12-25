//! Angaben zum Programm (Eigenschaften im Explorer) ohne fremde Werkzeuge: eine kleine .res-Datei von Hand. Ein Programm ohne solche
//! Angaben halten Virenscanner und Nutzer eher für verdächtig.
use std::{env, fs, path::PathBuf};

fn wide(s: &str) -> Vec<u8> { s.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect() }
fn pad(v: &mut Vec<u8>) { while v.len() % 4 != 0 { v.push(0) } }
/// Block der Versionsangaben: Länge, Wertlänge, Art, Name, Wert, Unterblöcke
fn block(name: &str, value: &[u8], value_len: u16, text: u16, kids: &[Vec<u8>]) -> Vec<u8> {
    let mut b = vec![0, 0];
    b.extend(value_len.to_le_bytes()); b.extend(text.to_le_bytes()); b.extend(wide(name)); pad(&mut b); b.extend(value);
    for k in kids { pad(&mut b); b.extend(k) }
    let n = b.len() as u16;
    b[..2].copy_from_slice(&n.to_le_bytes());
    b
}
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc") { return }
    let v = env::var("CARGO_PKG_VERSION").unwrap();
    let n: Vec<u16> = v.split('.').map(|x| x.parse().unwrap_or(0)).chain([0; 4]).take(4).collect();
    let mut fixed = Vec::new();
    for x in [0xFEEF04BDu32, 0x10000, (n[0] as u32) << 16 | n[1] as u32, (n[2] as u32) << 16, (n[0] as u32) << 16 | n[1] as u32, (n[2] as u32) << 16, 0x3F, 0, 0x40004, 1, 0, 0, 0] { fixed.extend(x.to_le_bytes()) }
    let texts: Vec<Vec<u8>> = [("CompanyName", "aknodebugs"), ("FileDescription", "BoardLab – Verbindung zu Claude"), ("FileVersion", &v), ("InternalName", "boardlab-bruecke"), ("LegalCopyright", "© 2026 aknodebugs"), ("OriginalFilename", "boardlab-bruecke.exe"), ("ProductName", "BoardLab"), ("ProductVersion", &v)]
        .iter().map(|(k, t)| block(k, &wide(t), t.encode_utf16().count() as u16 + 1, 1, &[])).collect();
    let table = block("040704B0", &[], 0, 1, &texts);
    let info = block("VS_VERSION_INFO", &fixed, 52, 0, &[block("StringFileInfo", &[], 0, 1, &[table]), block("VarFileInfo", &[], 0, 1, &[block("Translation", &[0x07, 0x04, 0xB0, 0x04], 4, 0, &[])])]);
    // .res: leerer Kopfeintrag, dann RT_VERSION (16) Nummer 1, Sprache Deutsch
    let mut res = vec![0, 0, 0, 0, 0x20, 0, 0, 0, 0xFF, 0xFF, 0, 0, 0xFF, 0xFF, 0, 0]; res.extend([0; 16]);
    res.extend((info.len() as u32).to_le_bytes()); res.extend([0x20, 0, 0, 0, 0xFF, 0xFF, 16, 0, 0xFF, 0xFF, 1, 0, 0, 0, 0, 0, 0x30, 0x10, 0x07, 0x04, 0, 0, 0, 0, 0, 0, 0, 0]);
    res.extend(info); pad(&mut res);
    let f = PathBuf::from(env::var("OUT_DIR").unwrap()).join("version.res");
    fs::write(&f, res).unwrap();
    println!("cargo:rustc-link-arg-bins={}", f.display());
}
