// Stand eines Freigabebündels, wie er im Projekt und im Bündel (Stand.json) steht. Beide Dateien können von jemand anderem stammen:
// Was nicht die erwartete Form hat, gilt nicht als Vergleichsstand.

/** Stand eines Bündels, knapp genug, um im Projekt zu bleiben: daraus entsteht der Unterschied zum nächsten */
export interface ReleaseState {
  rev: string; date: string
  /** Bezeichner → Wert, Bauform, Teilenummer, Seite, x, y, Drehung, nicht bestückt */
  parts: Record<string, [string, string, string, 'top' | 'bottom', number, number, number, 0 | 1]>
  /** Rolle der Fertigungsdatei → Prüfsumme ihres Inhalts ohne Zeitangaben */
  files: Record<string, string>
  facts: Record<string, string>
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const texts = (v: unknown): v is Record<string, string> => isObj(v) && Object.values(v).every(x => typeof x === 'string')
const part = (v: unknown): boolean => Array.isArray(v) && v.length >= 8 && [v[0], v[1], v[2]].every(x => typeof x === 'string') && (v[3] === 'top' || v[3] === 'bottom') && [v[4], v[5], v[6]].every(Number.isFinite) && (v[7] === 0 || v[7] === 1)
/** null: kein lesbarer Stand */
export function cleanRelease(v: unknown): ReleaseState | null {
  if (!isObj(v) || typeof v.rev !== 'string' || typeof v.date !== 'string' || !Number.isFinite(Date.parse(v.date)) || !texts(v.files) || !texts(v.facts) || !isObj(v.parts) || !Object.values(v.parts).every(part)) return null
  return { rev: v.rev.slice(0, 80), date: v.date, parts: v.parts as ReleaseState['parts'], files: v.files, facts: v.facts }
}
