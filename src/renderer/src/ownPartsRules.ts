// Eigene Bauteile: Regeln rund um den Namen. Windows unterscheidet bei Dateinamen Groß- und Kleinschreibung nicht – „soic8" und
// „SOIC8" sind dieselbe Datei. Wer das nicht beachtet, überschreibt oder löscht ein fremdes Bauteil.
export const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('de') === b.trim().toLocaleLowerCase('de')

export interface SavePlan {
  /** dieses vorhandene Bauteil ginge verloren – vorher fragen */
  replaces?: string
  /** nach dem Speichern den bisherigen Namen entfernen – nie, wenn sich nur die Schreibweise ändert: Das ist unter Windows dieselbe Datei (net/userParts.ts) */
  drop?: string
}
/** orig: Name, unter dem das Bauteil geöffnet wurde ('' = neu); names: alle vorhandenen derselben Art */
export function savePlan(name: string, orig: string, names: string[]): SavePlan {
  const n = name.trim(), own = (x: string) => !!orig && sameName(x, orig)
  const hit = names.find(x => x === n && !own(x)) ?? names.find(x => sameName(x, n) && !own(x))
  return { ...(hit ? { replaces: hit } : {}), ...(orig && !own(n) ? { drop: orig } : {}) }
}
/** Ist das Bauteil nach dem Speichern wirklich da? Umbenennen heißt schreiben und löschen – erst die Liste beweist, dass es geklappt hat. */
export const landed = (name: string, names: string[]) => names.some(x => x === name.trim())
