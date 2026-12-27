//! Gerade so viel JSON, wie der Vermittler braucht: Mitglieder eines Objekts und Einträge einer Liste als Ausschnitte des Textes.
//! Weitergereicht wird immer die ursprüngliche Zeile, nie etwas Neugeschriebenes. Kaputter Text ergibt None, nie einen Absturz.

fn ws(t: &[u8], mut i: usize) -> usize {
    while i < t.len() && matches!(t[i], b' ' | b'\t' | b'\r' | b'\n') { i += 1 }
    i
}
fn str_end(t: &[u8], i: usize) -> Option<usize> {
    if t.get(i) != Some(&b'"') { return None }
    let mut i = i + 1;
    loop {
        match t.get(i)? { b'"' => return Some(i + 1), b'\\' => i += 2, _ => i += 1 }
    }
}
fn val_end(t: &[u8], i: usize) -> Option<usize> {
    match t.get(i)? {
        b'"' => str_end(t, i),
        b'{' | b'[' => {
            let (mut i, mut depth) = (i, 0usize);
            loop {
                match t.get(i)? {
                    b'"' => { i = str_end(t, i)?; continue }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => { depth -= 1; if depth == 0 { return Some(i + 1) } }
                    _ => {}
                }
                i += 1
            }
        }
        _ => { let mut e = i; while e < t.len() && !matches!(t[e], b',' | b'}' | b']' | b' ' | b'\t' | b'\r' | b'\n') { e += 1 } if e > i { Some(e) } else { None } }
    }
}
/// Mitglieder eines Objekts: Name (ohne Anführungszeichen, wie er dasteht) und Wert
pub fn members(t: &[u8]) -> Option<Vec<(&[u8], &[u8])>> {
    let mut i = ws(t, 0);
    if t.get(i) != Some(&b'{') { return None }
    let mut out = Vec::new();
    i = ws(t, i + 1);
    if t.get(i) == Some(&b'}') { return Some(out) }
    loop {
        let e = str_end(t, i)?;
        let key = &t[i + 1..e - 1];
        i = ws(t, e);
        if t.get(i) != Some(&b':') { return None }
        i = ws(t, i + 1);
        let e = val_end(t, i)?;
        out.push((key, &t[i..e]));
        i = ws(t, e);
        match t.get(i)? { b',' => i = ws(t, i + 1), b'}' => return Some(out), _ => return None }
    }
}
/// Einträge einer Liste
pub fn items(t: &[u8]) -> Option<Vec<&[u8]>> {
    let mut i = ws(t, 0);
    if t.get(i) != Some(&b'[') { return None }
    let mut out = Vec::new();
    i = ws(t, i + 1);
    if t.get(i) == Some(&b']') { return Some(out) }
    loop {
        let e = val_end(t, i)?;
        out.push(&t[i..e]);
        i = ws(t, e);
        match t.get(i)? { b',' => i = ws(t, i + 1), b']' => return Some(out), _ => return None }
    }
}
/// Wert zu einem Namen; der letzte gilt, wie in JavaScript
pub fn get<'a>(t: &'a [u8], key: &str) -> Option<&'a [u8]> { members(t)?.into_iter().rev().find(|(k, _)| *k == key.as_bytes()).map(|(_, v)| v) }
/// Text ohne Anführungszeichen. Nur für Namen ohne Sonderzeichen (Methoden, Werkzeuge)
pub fn text(v: Option<&[u8]>) -> String {
    match v { Some(v) if v.len() >= 2 && v[0] == b'"' => String::from_utf8_lossy(&v[1..v.len() - 1]).into_owned(), _ => String::new() }
}
/// Zahl oder Text in gültiger Schreibweise – nur so darf ein Ausschnitt in eine eigene Zeile
pub fn plain(v: &[u8]) -> bool {
    let Ok(s) = std::str::from_utf8(v) else { return false };
    if let Some(t) = s.strip_prefix('"').and_then(|t| t.strip_suffix('"')) {
        let mut c = t.chars();
        while let Some(x) = c.next() {
            if (x as u32) < 0x20 || x == '"' { return false }
            if x == '\\' { match c.next() { Some('u') => if !(0..4).all(|_| c.next().is_some_and(|h| h.is_ascii_hexdigit())) { return false }, Some(e) if "\"\\/bfnrt".contains(e) => {}, _ => return false } }
        }
        return true
    }
    // f64 nimmt mehr, als JSON erlaubt (inf, +1, .5, 01)
    let d = s.strip_prefix('-').unwrap_or(s).as_bytes();
    d.first().is_some_and(u8::is_ascii_digit) && !(d.len() > 1 && d[0] == b'0' && d[1].is_ascii_digit()) && !s.contains(".e") && !s.contains(".E") && !s.ends_with('.') && s.parse::<f64>().is_ok()
}
/// Text als JSON
pub fn quote(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)), c => o.push(c) }
    }
    o.push('"');
    o
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn liest_mitglieder() {
        let t = br#" { "id" : 7, "method":"tools/call","params":{"name":"a\"b","x":[1,{"}":"]"}]}, "e":"\\" } "#;
        assert_eq!(get(t, "id"), Some(&b"7"[..]));
        assert_eq!(text(get(t, "method")), "tools/call");
        assert_eq!(get(get(t, "params").unwrap(), "x"), Some(&br#"[1,{"}":"]"}]"#[..]));
        assert_eq!(get(t, "e"), Some(&br#""\\""#[..]));
        assert_eq!(members(b"{}").unwrap().len(), 0);
        assert_eq!(items(b"[1, \"a,b\" ,[2]]").unwrap().len(), 3);
    }
    #[test]
    fn kaputtes_ergibt_nichts() {
        for t in ["", "{", "{\"a", "{\"a\"", "{\"a\":", "{\"a\":1", "{\"a\":\"\\", "[1]", "null", "{\"a\":}", "{\"a\":1 2}", "}{", "{,}"] { assert!(members(t.as_bytes()).is_none(), "{t}") }
        assert!(items(b"[1,").is_none() && items(b"[,]").is_none());
    }
    #[test]
    fn nummern() {
        for t in ["0", "7", "-3", "1.5", "2e3", "\"a-1\"", "\"\"", "\"\\u00e4\\\"\"", "\"ü\""] { assert!(plain(t.as_bytes()), "{t}") }
        for t in ["", "abc", "null", "01", "1.", ".5", "+1", "inf", "NaN", "\"", "\"a", "\"\\x\"", "\"\\u00g1\"", "\"a\\\"", "\"a\tb\"", "{}", "[1]", "1-", "7:8"] { assert!(!plain(t.as_bytes()), "{t}") }
        assert!(!plain(b"\"\xff\""));
    }
    #[test]
    fn schreibt_text() { assert_eq!(quote("C:\\a \"b\"\nü"), "\"C:\\\\a \\\"b\\\"\\u000aü\"") }
}
