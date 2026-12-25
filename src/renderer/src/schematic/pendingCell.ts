// Angefangene, noch nicht übernommene Tabellenzelle. Ein Klick neben den Dialog, Escape oder „Übernehmen" kommt an, bevor das Feld den
// Fokus verliert; wer den Entwurf liest, trägt die Zelle mit flush() vorher ein. Es gibt immer höchstens eine.
export interface PendingCell {
  /** Eingabe steht aus: commit trägt sie ein */
  open(commit: () => void): void
  /** nur die eigene Eingabe abmelden – eine inzwischen begonnene andere Zelle bleibt */
  close(commit: (() => void) | null): void
  /** ausstehende Eingabe eintragen (einmal); true = es gab eine */
  flush(): boolean
}
export function pendingCell(): PendingCell {
  let now: (() => void) | null = null
  return { open: f => { now = f }, close: f => { if (f && now === f) now = null }, flush: () => { const f = now; now = null; f?.(); return !!f } }
}
