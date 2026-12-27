// Hinweise des Imports (Board.warnings) für die Anzeige: nach Gewicht und Thema sortiert, eingerückte Zeilen als Einzelheiten.
// Die Importer schreiben freie Texte. Was hier niemand kennt, steht unter „Bitte beachten" und nie unter „Zur Kenntnis".
export type NoteLevel = 'wichtig' | 'beachten' | 'info'
export interface ImportNote { level: NoteLevel; topic: string; text: string; /** Einzelheiten zum Hinweis (Zeilen mit Einzug) */ lines: string[]; /** Texte aus Board.warnings, aus denen der Hinweis besteht */ raw: string[] }

/** Harmlos: Es fehlt nichts, und kein Maß ist angenommen */
const INFO = [
  /^Abgleich Schaltplan.*stimmen mit den Pad-Netzen überein/, /^Schaltplan: .*(Zeichnung\/Grafik auf dem Blatt|nebeneinander gelegt|Symbole ohne Anschluss|übernommen ist der zur Platine gehörende)/,
  /auf der Platine bewegt sich dadurch nichts/, /gegen Verschieben gesperrt/, /gelten als Löcher ohne Hülse/, /^Welche Lagen gedruckt werden, steht nicht/,
  /^Das Projekt (enthält \d+ Platinen|hat mehrere Zweige) – geöffnet ist/, /^Die Fusion-Datei enthält \d+ Fassungen/, /ist ein Nutzen aus .* eingestellt/, /^Als „nicht bestückt" übernommen:/
]
/** Etwas fehlt, ist unklar oder lässt sich so nicht fertigen: Darauf dürfen keine Berechnung und keine Bestellung bauen */
const WICHTIG = /\bfehl(t|en)\b|nicht lesbar|unlesbar|ließ(en)? sich nicht|beschädigt|unvollständig|abgeschnitten|widerspr|nicht zusammen|stimmen nicht|\d+ Abweichung|niemand fertigen|bleiben leer|ist leer|sind nicht gefüllt|aber nicht gefüllt|haben in der Datei keine (Füllung|echte Bohrung)|weggelassen|zu viel Kupfer|neben der Platine|kein Netz zugewiesen|sind offen|(ist|wird) angenommen|um alle Elemente angenommen|Netzspannung|bitte\b[^.]{0,80}\b(prüfen|ansehen|vergleichen|setzen)\b/i
/** Hinweise, nach denen Teile der Platine fehlen können, weil die Datei selbst beschädigt ist. Darauf achtet auch die Bestellprüfung. */
export const brokenFile = (warnings: readonly string[]): string | undefined => warnings.find(w => /Datei\b.{0,60}\b(abgeschnitten|beschädigt)|Vermutlich ist sie abgeschnitten|Änderungsprotokolls sind beschädigt/.test(w))
const TOPICS: [RegExp, string][] = [
  [/^\d+ von \d+ Bauteilen lieg/, 'Bauteile'],
  [/^Auf der Platine steht „/, 'Netzspannung'],
  [/^Zwischen SMD-Pads/, 'Regeln'],
  [/^Abgleich Schaltplan|^Schaltplan\b/, 'Schaltplan'],
  [/^Das Projekt|^Die Fusion-Datei/, 'Projekt'],
  [/Schlusszeile|Klammern|Datei ist abgeschnitten|Änderungsprotokoll|Speicherst[aä]nd|Projektdatei|Entwicklungsversion|Datei stammt|jüngsten Änderungen|Zeile\(n\) im Abschnitt/, 'Datei'],
  [/Umriss(?! und)|Kontur|Nutzen|Trennlinie|Rechteck um alle/, 'Umriss'],
  [/näher als|^Die Entwurfsregeln/, 'Regeln'],
  [/Kupferfläche|Kupferform|Versorgungs(lage|ebene)|Wärmefallen/, 'Kupferflächen'],
  [/Lagenaufbau|\bDicke|Kupferdicke|Prepreg|εr|Kupferlage/, 'Lagenaufbau'],
  [/regel|Abst[aä]nd|Netzklasse|Differenzpaar/i, 'Regeln'],
  [/\bVia|Bohrung|Langl[oö]ch|Lötstopp/, 'Vias und Bohrungen'],
  [/Leiterbahn|Teardrop/, 'Leiterbahnen'],
  [/\bPad/, 'Pads'],
  [/Text|Schrift|Druck|gedruckt|Strichcode|Zeichen|Bezeichner|Linie/, 'Aufdruck'],
  [/Bauteil|bestück|Drahtbrücke/i, 'Bauteile']
]
const RANK: Record<NoteLevel, number> = { wichtig: 0, beachten: 1, info: 2 }

/** Erster Satz; ein Punkt in „z. B.", „.kicad_pro" oder einer Zahl beendet ihn nicht */
const head = (t: string) => /^[\s\S]{25,}?(?<!\b(?:z|B|ca|bzw|usw|Nr|Min|Max))[.!?](?=\s+[A-ZÄÖÜ„0-9])/.exec(t)?.[0] ?? t

export function importNotes(warnings: readonly string[]): ImportNote[] {
  const out: ImportNote[] = []
  for (const raw of warnings) {
    const last = out[out.length - 1]
    if (/^\s+\S/.test(raw) && last) { last.lines.push(raw.trim()); last.raw.push(raw); continue }
    const text = raw.trim(); if (!text) continue
    // Worum es geht, sagt der erste Satz; erst danach zählt der Rest
    const topic = (TOPICS.find(([re]) => re.test(head(text))) ?? TOPICS.find(([re]) => re.test(text)))?.[1] ?? 'Sonstiges'
    let level: NoteLevel = INFO.some(re => re.test(text)) ? 'info' : WICHTIG.test(text) ? 'wichtig' : 'beachten'
    // Am Aufdruck hängen weder Strom noch Sicherheit
    if (topic === 'Aufdruck' && level === 'wichtig') level = 'beachten'
    out.push({ level, topic, text, lines: [], raw: [raw] })
  }
  return out.map((n, i) => ({ n, i })).sort((a, b) => RANK[a.n.level] - RANK[b.n.level] || a.i - b.i).map(x => x.n)
}
