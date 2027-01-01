// Eingaben an den Steckern und Betriebsfälle: Form und erlaubte Werte. Ohne weitere Abhängigkeiten, damit auch das Lesen der Projektdatei sie nutzen kann.

export type PlugRole = 'quelle' | 'last' | 'masse' | 'signal'
/** Angabe an einer Zeile: an einer Quelle höchstens Strom oder Leistung, an einer Last Ohm, Watt oder Ampere (0 = dort hängt nichts). Die Spannung steht in Board.netVolts, nur Netzspannung (AC) hier */
export interface PlugInput { role?: PlugRole; amps?: number; watts?: number; ohm?: number; volts?: number }
export const PLUG_LIMIT: Record<'amps' | 'watts' | 'ohm' | 'volts', [number, number]> = { amps: [0, 2000], watts: [0, 50000], ohm: [0.001, 1e7], volts: [1, 1000] }
/** Nur lesbare Werte im möglichen Bereich */
export function cleanPlug(x: unknown): PlugInput | undefined {
  if (!x || typeof x !== 'object') return undefined
  const q = x as Record<string, unknown>, out: PlugInput = {}
  if (typeof q.role === 'string' && ['quelle', 'last', 'masse', 'signal'].includes(q.role)) out.role = q.role as PlugRole
  for (const k of ['amps', 'watts', 'ohm', 'volts'] as const) { const v = q[k]; if (typeof v === 'number' && v >= PLUG_LIMIT[k][0] && v <= PLUG_LIMIT[k][1]) out[k] = v }
  return Object.keys(out).length ? out : undefined
}

/** Betriebsfall: Last in Prozent der Angabe an den Steckern, Anteil der Zeit unter Last, Dauer */
export interface LoadCase { name: string; /** % */ load: number; /** 0 bis 1 */ duty: number; /** min; fehlt = Dauerbetrieb */ minutes?: number; /** gerade gewählt */ on?: true }
export function cleanCase(x: unknown): LoadCase | undefined {
  const q = x as LoadCase | undefined, ok = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi
  if (!q || typeof q !== 'object' || typeof q.name !== 'string' || !ok(q.load, 0, 200) || !ok(q.duty, 0.001, 1) || q.minutes !== undefined && !ok(q.minutes, 0.01, 1e5)) return undefined
  return { name: q.name.slice(0, 40), load: q.load, duty: q.duty, ...(q.minutes !== undefined ? { minutes: q.minutes } : {}), ...(q.on === true ? { on: true as const } : {}) }
}
