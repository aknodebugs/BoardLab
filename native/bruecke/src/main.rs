//! Vermittler zwischen Claude und dem MCP-Server von BoardLab.
//!
//!   boardlab-bruecke.exe <Programm> <Server-Skript> [Angaben …]
//!
//! Claude startet nur dieses Programm; es startet den Server als Kindprozess und reicht die Zeilen in beide Richtungen unverändert durch.
//! Endet der Server – ein Update beendet alle BoardLab.exe, oder er stürzt ab –, bleibt die Leitung zu Claude offen: Der Server wird neu
//! gestartet, sobald kein Installer mehr läuft, und öffnet unter derselben Kennung (BOARDLAB_SITZUNG, src/mcp/sitzung.ts) den gesicherten
//! Stand. Lesende Aufrufe werden einmal wiederholt, ändernde nie: Claude bekommt sofort Bescheid.
//! Liegt in %USERPROFILE%\.boardlab, nicht im Programmordner (den ersetzt der Installer) und nicht in AppData (siehe src/net/heim.ts).
//! Kein Netz, keine fremden Pakete, keine Änderung an Dateien.
#![windows_subsystem = "windows"]
mod json;
mod win;

use json::{get, items, plain, quote, text};
use std::collections::{HashSet, VecDeque};
use std::ffi::OsString;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::{env, fs, process, thread};

/// So lange wartet ein Aufruf höchstens auf den Server, dann bekommt Claude eine Auskunft
const WAIT: Duration = Duration::from_secs(45);
/// Fehlt das Programm, ohne dass ein Update läuft, ist es wohl deinstalliert
const MISSING: Duration = Duration::from_secs(12);
/// Länger gilt keine Wartungsmarke: Bricht ein Update ab, soll Claude nicht ewig ohne BoardLab bleiben
const MARK_MAX_MS: u128 = 300_000;
/// So lange zählt ein Deinstallierer, von dem nicht bekannt ist, zu welchem Programm er gehört
const COPY_MAX: Duration = Duration::from_secs(20);
/// Wer so lange gelaufen ist, war kein Fehlstart
const LIVED: Duration = Duration::from_secs(3);
const HELLO: &[u8] = b"\"boardlab-bruecke\"";

enum Event { In(Vec<u8>), InEnd, Out(u32, Vec<u8>), OutEnd(u32) }
struct Call { id: Vec<u8>, method: String, name: String, line: Vec<u8>, sent: bool, again: bool, since: Instant }
/// Wartet auf den Server: ein Aufruf aus `open` oder eine Mitteilung
enum Item { Call(Vec<u8>), Note(Vec<u8>) }
#[derive(PartialEq, Clone, Copy)]
enum Phase { Down, Hello, Ready }

struct Bridge {
    exe: PathBuf, args: Vec<OsString>, home: PathBuf, session: String,
    tx: Sender<Event>, job: win::Job,
    child: Option<Child>, to_child: Option<Sender<Vec<u8>>>, run: u32, phase: Phase,
    hello: Option<Vec<u8>>, greeted: bool, read_only: HashSet<String>,
    open: Vec<Call>, queue: VecDeque<Item>,
    /* Fehlstarts der letzten Minute */ ends: Vec<Instant>, born: Instant, /* seit wann kein Server läuft */ down: Instant, /* Formulare des Servers beim Nutzer */ asked: Vec<Vec<u8>>, next: Instant, looked: Instant, busy: bool, gone: bool, /* der laufende Server hat schon etwas geschickt */ spoke: bool, why: String,
}

fn log(s: &str) { let _ = writeln!(std::io::stderr(), "[BoardLab-Verbindung] {s}"); }
fn up(line: &[u8]) {
    let mut o = std::io::stdout().lock();
    if o.write_all(line).and_then(|_| if line.ends_with(b"\n") { Ok(()) } else { o.write_all(b"\n") }).and_then(|_| o.flush()).is_err() { process::exit(0) }
}
fn error_result(id: &[u8], msg: &str) {
    let mut l = b"{\"jsonrpc\":\"2.0\",\"id\":".to_vec();
    l.extend(id); l.extend(format!(",\"result\":{{\"isError\":true,\"content\":[{{\"type\":\"text\",\"text\":{}}}]}}}}", quote(msg)).as_bytes());
    up(&l)
}
fn error_reply(id: &[u8], msg: &str) {
    let mut l = b"{\"jsonrpc\":\"2.0\",\"id\":".to_vec();
    l.extend(id); l.extend(format!(",\"error\":{{\"code\":-32000,\"message\":{}}}}}", quote(msg)).as_bytes());
    up(&l)
}
/// Zeilen einer Leitung an die Schleife geben
fn pump(r: impl std::io::Read + Send + 'static, tx: Sender<Event>, line: impl Fn(Vec<u8>) -> Event + Send + 'static, end: Event) {
    thread::spawn(move || {
        let mut r = BufReader::with_capacity(1 << 16, r);
        loop {
            let mut b = Vec::new();
            match r.read_until(b'\n', &mut b) { Ok(0) | Err(_) => break, Ok(_) => if tx.send(line(b)).is_err() { return } }
        }
        let _ = tx.send(end);
    });
}

/// Installer oder Deinstallierer von BoardLab
fn setup_name(n: &str) -> bool { n.ends_with(".exe") && (n.starts_with("boardlab-setup") || n.starts_with("uninstall boardlab")) }
/// Deinstallierer von NSIS: Er arbeitet aus einer Kopie im Temp-Ordner (Au_.exe, Un_A.exe …), deren Name das Programm nicht nennt.
/// Es kann auch der eines fremden Programms sein, dessen Fenster noch offen steht – dafür wartet Claude nicht so lange.
fn uninstall_copy(n: &str) -> bool { n.strip_suffix(".exe").is_some_and(|n| n == "au_" || (n.len() == 4 && n.starts_with("un_"))) }
/// Läuft gerade ein Update oder eine Deinstallation? `mark` = Inhalt der Wartungsmarke {"bis": ms, "pid": Installer}, `waited` = so
/// lange wartet der Vermittler schon: Ein offen stehendes Installerfenster hält ihn nicht ewig auf.
fn maintenance(mark: Option<&[u8]>, now: u128, procs: &[(u32, String)], waited: Duration) -> bool {
    if waited.as_millis() < MARK_MAX_MS && procs.iter().any(|(_, n)| setup_name(n) || (waited < COPY_MAX && uninstall_copy(n))) { return true }
    let Some(m) = mark else { return false };
    let num = |k| get(m, k).and_then(|v| std::str::from_utf8(v).ok()).and_then(|v| v.parse::<u128>().ok()).unwrap_or(0);
    let (until, pid) = (num("bis"), num("pid"));
    if now >= until || until - now > MARK_MAX_MS { return false }
    // Steht die Nummer des Installers dabei, gilt die Marke nur, solange er läuft
    pid == 0 || procs.iter().any(|p| p.0 as u128 == pid)
}

/// Fehlstarts der letzten Minute. Ein Server, der schon gearbeitet hat, startet auch wieder: Dann von vorn zählen.
fn count_end(ends: &mut Vec<Instant>, worked: bool, lived: Duration, now: Instant) {
    if worked && lived >= LIVED { ends.clear() }
    ends.push(now); ends.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
}

impl Bridge {
    fn in_maintenance(&self) -> bool {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        maintenance(fs::read(self.home.join("wartung.json")).ok().as_deref(), now, &win::processes(), self.down.elapsed())
    }
    fn script(&self) -> PathBuf { self.args.first().map(PathBuf::from).unwrap_or_default() }

    /// Server starten, sobald es geht
    fn tick(&mut self) {
        let now = Instant::now();
        if self.phase == Phase::Down && now >= self.next && now.duration_since(self.looked) >= Duration::from_millis(if self.busy || self.gone { 700 } else { 200 }) {
            self.looked = now;
            let was = self.busy;
            self.busy = self.in_maintenance();
            self.gone = !self.exe.is_file() || !self.script().is_file();
            if self.busy { if !was { log("Update läuft, der Server startet danach wieder") } }
            // dem Installer einen Augenblick lassen, seine letzten Dateien zu schließen
            else if was { self.next = now + Duration::from_millis(400) }
            else if self.gone { self.why = format!("{} fehlt", if self.exe.is_file() { self.script() } else { self.exe.clone() }.display()) }
            else { self.start() }
        }
        // Zu lange gewartet: Auskunft statt Schweigen
        if self.phase != Phase::Ready || self.open.iter().any(|c| !c.sent) {
            let late: Vec<Vec<u8>> = self.open.iter().filter(|c| !c.sent && matches!(c.method.as_str(), "tools/call" | "initialize") && (c.since.elapsed() > if self.gone && !self.busy { MISSING } else { WAIT } || (self.broken() && !self.busy))).map(|c| c.id.clone()).collect();
            for id in late {
                let Some(c) = self.take(&id) else { continue };
                // Ohne Anmeldung zeigte Claude nur eine Zeitüberschreitung: Der Grund gehört in die Fehlermeldung
                if c.method == "initialize" { error_reply(&id, &if self.busy { "BoardLab wird gerade aktualisiert. In etwa einer Minute neu verbinden.".into() } else { format!("BoardLab startet nicht ({}). BoardLab öffnen oder neu installieren, danach neu verbinden.", if self.why.is_empty() { "Grund unbekannt" } else { &self.why }) }); self.hello = None; continue }
                error_result(&id, &if self.busy { format!("{}: BoardLab wird gerade aktualisiert. An der Platine hat sich nichts geändert, der letzte Stand ist gesichert. In etwa einer halben Minute noch einmal aufrufen.", c.name) }
                    else { format!("{}: BoardLab startet nicht ({}). Der letzte Stand ist gesichert. Den Nutzer bitten, BoardLab zu öffnen oder neu zu installieren, danach noch einmal versuchen.", c.name, if self.why.is_empty() { "Grund unbekannt" } else { &self.why }) })
            }
        }
    }
    /// Mehr als fünf Fehlstarts in einer Minute: Der Fehler liegt nicht an einem Update
    fn broken(&self) -> bool { self.ends.len() > 5 }

    fn start(&mut self) {
        let mut c = Command::new(&self.exe);
        c.args(&self.args).env("BOARDLAB_SITZUNG", &self.session).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).creation_flags(0x0800_0000 /* CREATE_NO_WINDOW */);
        let mut child = match c.spawn() { Ok(c) => c, Err(e) => { self.why = e.to_string(); log(&format!("Start gescheitert: {e}")); self.ended(); return } };
        self.job.add(&child);
        self.run += 1; self.born = Instant::now();
        self.spoke = false;
        let run = self.run;
        let (mut stdin, stdout) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
        pump(stdout, self.tx.clone(), move |l| Event::Out(run, l), Event::OutEnd(run));
        // Schreiben in einem eigenen Faden: Eine volle Leitung hält sonst alles auf
        let (tx, rx) = channel::<Vec<u8>>();
        thread::spawn(move || for l in rx { if stdin.write_all(&l).and_then(|_| if l.ends_with(b"\n") { Ok(()) } else { stdin.write_all(b"\n") }).and_then(|_| stdin.flush()).is_err() { return } });
        self.to_child = Some(tx); self.child = Some(child);
        match (&self.hello, self.greeted) {
            // Claude hat sich schon angemeldet und erfährt vom Neustart nichts: Anmeldung unter eigener Nummer nachholen
            (Some(h), true) => {
                let mut l = b"{\"jsonrpc\":\"2.0\",\"id\":".to_vec();
                l.extend(HELLO); l.extend(b",\"method\":\"initialize\",\"params\":"); l.extend(get(h, "params").unwrap_or(b"{}")); l.extend(b"}\n");
                self.down(l); self.phase = Phase::Hello
            }
            _ => self.ready()
        }
    }
    fn down(&self, l: Vec<u8>) { if let Some(t) = &self.to_child { let _ = t.send(l); } }
    fn ready(&mut self) {
        self.phase = Phase::Ready; self.why.clear();
        for i in std::mem::take(&mut self.queue) {
            match i { Item::Note(l) => self.down(l), Item::Call(id) => if let Some(c) = self.open.iter_mut().find(|c| c.id == id) { c.sent = true; let l = c.line.clone(); self.down(l) } }
        }
    }
    fn take(&mut self, id: &[u8]) -> Option<Call> {
        self.queue.retain(|i| !matches!(i, Item::Call(x) if x == id));
        self.open.iter().position(|c| c.id == id).map(|i| self.open.remove(i))
    }

    /// Zeile von Claude
    fn from_claude(&mut self, l: Vec<u8>) {
        if l.iter().all(u8::is_ascii_whitespace) { return }
        // Die Nummer kommt unverändert in eigene Antworten: Ist sie kein gültiger Wert, bleibt die Zeile Sache des Servers, der sie verwirft
        let (id, method) = (get(&l, "id").filter(|v| plain(v)).map(<[u8]>::to_vec), text(get(&l, "method")));
        if let (Some(id), false) = (&id, method.is_empty()) {
            if method == "ping" && self.phase != Phase::Ready {
                let mut a = b"{\"jsonrpc\":\"2.0\",\"id\":".to_vec(); a.extend(id); a.extend(b",\"result\":{}}"); up(&a); return
            }
            if method == "initialize" { self.hello = Some(l.clone()) }
            let name = get(&l, "params").map(|p| text(get(p, "name"))).unwrap_or_default();
            let sent = self.phase == Phase::Ready;
            if !sent { self.queue.push_back(Item::Call(id.clone())) }
            self.open.push(Call { id: id.clone(), method, name, line: l.clone(), sent, again: false, since: Instant::now() });
            if sent { self.down(l) }
            return
        }
        // Antwort auf ein Formular: nur an den Server, der es gezeigt hat
        if let (Some(id), true) = (&id, method.is_empty()) {
            if let Some(i) = self.asked.iter().position(|a| a == id) { self.asked.remove(i); self.down(l) }
            return
        }
        if method == "notifications/cancelled" {
            // Was den Server noch nicht erreicht hat, erreicht ihn gar nicht erst
            let rid = get(&l, "params").and_then(|p| get(p, "requestId")).unwrap_or(b"").to_vec();
            if let Some(c) = self.take(&rid) { if !c.sent { return } }
        }
        // Die Bestätigung der Anmeldung schickt der Vermittler nach einem Neustart selbst
        if self.phase == Phase::Ready { self.down(l) } else if method != "notifications/initialized" || !self.greeted { self.queue.push_back(Item::Note(l)) }
    }
    /// Zeile vom Server
    fn from_server(&mut self, l: Vec<u8>) {
        self.spoke = true;
        // Auch diese Nummer kommt in eigene Zeilen (Formular zurückziehen): nur in gültiger Schreibweise merken
        let id = get(&l, "id").filter(|v| plain(v)).map(<[u8]>::to_vec);
        if let (Some(id), Some(_)) = (&id, get(&l, "method")) { self.asked.push(id.clone()) }
        if let (Some(id), None) = (id, get(&l, "method")) {
            if id == HELLO {
                if get(&l, "error").is_some() { log("Anmeldung nach dem Neustart abgelehnt"); if let Some(c) = &mut self.child { let _ = c.kill(); } return }
                self.down(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n".to_vec());
                // Nach einem Update kann es neue Werkzeuge geben
                up(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}");
                log("Server läuft wieder"); self.ready(); return
            }
            if let Some(c) = self.take(&id) {
                if c.method == "initialize" { self.greeted = true }
                if c.method == "tools/list" {
                    for t in get(&l, "result").and_then(|r| get(r, "tools")).and_then(items).unwrap_or_default() {
                        if get(t, "annotations").and_then(|a| get(a, "readOnlyHint")) == Some(b"true") { self.read_only.insert(text(get(t, "name"))); }
                    }
                }
            }
        }
        up(&l)
    }
    /// Server ist weg
    fn ended(&mut self) {
        let code = self.child.take().and_then(|mut c| { let _ = c.kill(); c.wait().ok() }).and_then(|s| s.code());
        let worked = self.spoke && self.phase == Phase::Ready;
        self.to_child = None; self.phase = Phase::Down;
        if let Some(c) = code { if self.why.is_empty() { self.why = format!("Rückgabe {c}") } log(&format!("Server beendet (Rückgabe {c})")) }
        let now = Instant::now(); self.down = now;
        // Offene Formulare zurückziehen: Fragt der neue Server noch einmal, stünden sonst zwei da
        for id in std::mem::take(&mut self.asked) { let mut l = b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/cancelled\",\"params\":{\"requestId\":".to_vec(); l.extend(id); l.extend(b"}}"); up(&l) }
        count_end(&mut self.ends, worked, now.duration_since(self.born), now);
        // erst rasch, dann mit wachsendem Abstand
        self.next = now + if self.broken() { Duration::from_secs(10) } else { Duration::from_millis(100 << self.ends.len()) };
        let (mut back, mut lost) = (Vec::new(), Vec::new());
        for c in &mut self.open {
            if !c.sent { continue }
            // Ein Server, der sich nie gemeldet hat, hat auch nichts ausgeführt
            if !self.spoke { c.sent = false; back.push(c.id.clone()); continue }
            if c.method != "tools/call" || (!c.again && self.read_only.contains(&c.name)) { c.sent = false; c.again = true; c.since = now; back.push(c.id.clone()) } else { lost.push(c.id.clone()) }
        }
        for id in back.into_iter().rev() { self.queue.push_front(Item::Call(id)) }
        for id in lost {
            let Some(c) = self.take(&id) else { continue };
            error_result(&id, &if c.again { format!("{}: BoardLab hat sich dabei zweimal beendet. Den Aufruf nicht unverändert wiederholen.", c.name) }
                else { format!("{} wurde unterbrochen: BoardLab ist gerade neu gestartet worden (Update oder Absturz). Gesichertes öffnet BoardLab von selbst wieder; welcher Stand das ist, steht in der nächsten Antwort. Steht dort nichts, mit project_summary nachsehen – nicht Gespeichertes kann dann verloren sein. Danach diesen Schritt noch einmal aufrufen, falls er nicht als letzter genannt ist.", c.name) })
        }
    }
}

fn main() {
    let mut a = env::args_os().skip(1);
    let Some(exe) = a.next() else { log("Aufruf: boardlab-bruecke.exe <Programm> <Server-Skript> [Angaben …]"); process::exit(2) };
    if exe == "--version" { up(env!("CARGO_PKG_VERSION").as_bytes()); return }
    let home = env::var_os("BOARDLAB_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| PathBuf::from(env::var_os("USERPROFILE").unwrap_or_default()).join(".boardlab"));
    let mut h = std::hash::RandomState::new().build_hasher();
    h.write_u32(process::id());
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let (tx, rx) = channel();
    pump(std::io::stdin(), tx.clone(), Event::In, Event::InEnd);
    let now = Instant::now();
    let mut b = Bridge {
        exe: exe.into(), args: a.collect(), home, session: format!("v{ms:x}-{:016x}", h.finish()), tx, job: win::Job::new(),
        child: None, to_child: None, run: 0, phase: Phase::Down, hello: None, greeted: false, read_only: HashSet::new(), open: Vec::new(), queue: VecDeque::new(),
        ends: Vec::new(), born: now, down: now, asked: Vec::new(), next: now, looked: now - Duration::from_secs(1), busy: false, gone: false, spoke: false, why: String::new()
    };
    b.tick();
    loop {
        // Läuft alles, gibt es nichts zu beobachten
        let e = rx.recv_timeout(if b.phase == Phase::Ready { Duration::from_secs(3600) } else { Duration::from_millis(50) });
        match e {
            Ok(Event::In(l)) => b.from_claude(l),
            Ok(Event::Out(run, l)) => if run == b.run { b.from_server(l) },
            Ok(Event::OutEnd(run)) => if run == b.run { b.ended() },
            Ok(Event::InEnd) => {
                // Claude ist fertig: Server sein Ende melden und ihm die Zeit lassen, die er sich selbst nimmt (5 s)
                b.to_child = None;
                if b.child.is_some() {
                    let end = Instant::now() + Duration::from_millis(6500);
                    while let Some(left) = end.checked_duration_since(Instant::now()) {
                        match rx.recv_timeout(left) { Ok(Event::Out(_, l)) => b.from_server(l), Ok(Event::OutEnd(_)) | Err(_) => break, _ => {} }
                    }
                }
                process::exit(0)
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => process::exit(0)
        }
        b.tick()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fehlstarts() {
        let (now, mut e) = (Instant::now(), Vec::new());
        for _ in 0..9 { count_end(&mut e, true, Duration::from_secs(5), now) }
        assert_eq!(e.len(), 1, "wer gearbeitet hat, zählt nicht als Fehlstart");
        for _ in 0..6 { count_end(&mut e, true, Duration::from_millis(300), now) }
        assert_eq!(e.len(), 7, "gleich wieder weg");
        count_end(&mut e, false, Duration::from_secs(9), now);
        assert_eq!(e.len(), 8, "nie bereit gewesen");
    }
    #[test]
    fn wartung() {
        let p = |n: &str| vec![(1, "explorer.exe".into()), (77, n.to_string())];
        let z = Duration::ZERO;
        assert!(!maintenance(None, 1000, &p("boardlab.exe"), z));
        assert!(maintenance(None, 1000, &p("boardlab-setup-0.9.0.exe"), z));
        assert!(maintenance(Some(b"{\"bis\":2000,\"pid\":77}"), 1000, &p("x.exe"), z), "Installer läuft");
        assert!(!maintenance(Some(b"{\"bis\":2000,\"pid\":78}"), 1000, &p("x.exe"), z), "Installer fertig");
        assert!(maintenance(Some(b"{\"bis\":2000}"), 1000, &p("x.exe"), z) && !maintenance(Some(b"{\"bis\":2000}"), 2000, &p("x.exe"), z), "ohne Nummer bis zum Ende der Frist");
        assert!(!maintenance(Some(b"{\"bis\":900000}"), 1000, &p("x.exe"), z), "zu weit in der Zukunft: falsche Uhr, gilt nicht");
        assert!(!maintenance(Some(b"kaputt"), 1000, &p("x.exe"), z));
        for n in ["boardlab-setup-0.9.0.exe", "uninstall boardlab.exe", "au_.exe", "un_a.exe"] { assert!(maintenance(None, 1000, &p(n), z), "{n}") }
        for n in ["uninstall.exe", "un_abc.exe", "boardlab.exe", "au_"] { assert!(!maintenance(None, 1000, &p(n), z), "{n}") }
        assert!(!maintenance(None, 1000, &p("boardlab-setup-0.9.0.exe"), Duration::from_secs(301)), "stehen gelassenes Installerfenster");
        assert!(maintenance(None, 1000, &p("boardlab-setup-0.9.0.exe"), Duration::from_secs(60)), "der eigene Installer darf dauern");
        for n in ["au_.exe", "un_a.exe"] { assert!(!maintenance(None, 1000, &p(n), Duration::from_secs(21)), "{n}: vielleicht ein fremdes Programm") }
    }
}
