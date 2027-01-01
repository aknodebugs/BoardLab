// Schnittstelle „Wert für Teil X, Größe Y, mit Herkunft“: Was aus den geladenen Datenblättern gelesen wurde, für alle Rechnungen abfragbar.
// Fenster und KI-Werkzeuge melden die gelesenen Blätter mit learnSheets an (wie learnCatalog beim Teilekatalog); gerechnet wird überall mit
// sheetFact. Es gibt keinen Wert ohne Seite und Zitat, und undefined heißt „steht nicht sicher fest“, nie „0“ oder „in Ordnung“.
import { newKnowledge } from '../memo'
import type { Footprint } from '../model'
import { LEVEL_TEXT, OPEN_TEXT, type SheetMatch } from './match'
import { partOf } from './parts'
import { SOURCE_TEXT, type SheetSource } from './sources'
import { fmtNum } from './units'
import { QUANTITIES, type DsGap, type DsValue, type Quantity, type Unit } from './values'

/** Ein gelesenes Datenblatt, so viel davon, wie die Rechnungen brauchen */
export interface SheetFacts { key: string; mpn: string; sha: string; source: SheetSource; url?: string; file?: string; at: string; match: SheetMatch; values: DsValue[]; gaps?: DsGap[]; /** Fassung des Lesers */ reader?: number }
/** Beschädigter Bestand darf keine Rechnung abbrechen: Es bleibt nur, was wie ein gelesener Wert aussieht */
export const soundValues = (l: unknown): DsValue[] => !Array.isArray(l) ? [] : (l as (Partial<DsValue> | null)[]).filter((v): v is DsValue => !!v && typeof v === 'object' && typeof v.q === 'string' && v.q in QUANTITIES && (['min', 'typ', 'max'] as const).every(k => v[k] === undefined || typeof v[k] === 'number' && Number.isFinite(v[k])) && (['min', 'typ', 'max'] as const).some(k => v[k] !== undefined) && (v.at === undefined || !!v.at && typeof v.at === 'object')).map(v => ({ ...v, name: String(v.name ?? ''), quote: String(v.quote ?? ''), ...(v.cond != null ? { cond: String(v.cond) } : {}) }))
const KNOWN = new Map<string, SheetFacts>()
let version = 0
/** Gelesene Datenblätter bekannt machen; Rückgabe: wie viele neu oder geändert sind */
export function learnSheets(list: readonly (SheetFacts | null | undefined)[]): number {
  let n = 0
  // Ein neuer Leser liest dasselbe PDF anders: Das Datum allein entscheidet nicht
  for (const s of list) { if (!s) continue; const old = KNOWN.get(s.key); if (old && old.at === s.at && old.sha === s.sha && old.reader === s.reader) continue; KNOWN.set(s.key, { ...s, values: soundValues(s.values) }); n++ }
  if (n) { version++; newKnowledge() }
  return n
}
export const forgetSheets = (keys?: string[]): void => { if (keys) for (const k of keys) KNOWN.delete(k); else KNOWN.clear(); version++; newKnowledge() }
/** zählt hoch, wenn sich etwas ändert – für zwischengespeicherte Rechnungen */
export const sheetsVersion = (): number => version
export const sheetsKnown = (): boolean => KNOWN.size > 0
/** Alles Gemeldete, für einen Hintergrund-Thread */
export const knownSheets = (): SheetFacts[] => [...KNOWN.values()]
/** Genau diesen Stand übernehmen: Was fehlt, ist dort entfernt worden und darf hier nicht weiter gelten */
export function takeSheets(list: readonly SheetFacts[]): void { const keys = new Set(list.map(s => s.key)), gone = [...KNOWN.keys()].filter(k => !keys.has(k)); if (gone.length) forgetSheets(gone); learnSheets(list) }
export const sheetOf = (f: Pick<Footprint, 'ref' | 'value' | 'props' | 'lib'>): SheetFacts | undefined => { const p = partOf(f); return p ? KNOWN.get(p.key) : undefined }

export interface Want {
  /** Gate-Spannung, mit der wirklich geschaltet wird: Es zählt die Zeile mit gleicher oder kleinerer Spannung (dort ist der Widerstand größer) */
  vgs?: number
  /** Strom für Flussspannung oder Sättigung: Es zählt die Zeile mit gleichem oder größerem Strom */
  i?: number
}
export interface SheetFact {
  q: Quantity; label: string; unit: Unit
  min?: number; typ?: number; max?: number
  /** Messbedingung im Datenblatt; Rechnungen für andere Bedingungen müssen das berücksichtigen */
  cond?: string; at?: Record<string, number>
  page: number; quote: string
  /** hoch: Zeile, Spalte und Einheit stehen nebeneinander; mittel: aus einer verbundenen Zelle */
  conf: 'hoch' | 'mittel'
  sheet: { sha: string; mpn: string; url?: string; file?: string; source: SheetSource; loaded: string; level: SheetMatch['level'] }
  /** Herkunft als Satz für Oberfläche und Bericht */
  from: string
}

/** Grenzwerte, die am Gehäuse hängen: Nennt das Datenblatt unsere Bauform nicht, gelten sie nicht */
const BY_PACKAGE = new Set<Quantity>(['rth_ja', 'rth_jc', 'rth_jc_top', 'rth_jb', 'rth_jl', 'psi_jt', 'psi_jb', 'pd'])

/**
 * Der Wert einer Größe für ein Bauteil. Stehen mehrere Zeilen im Datenblatt, entscheidet want; ohne want muss es genau eine geben oder
 * (bei Grenzwerten) die strengste sein. undefined = kein sicher gelesener Wert.
 */
export function sheetFact(f: Pick<Footprint, 'ref' | 'value' | 'props' | 'lib'>, q: Quantity, want: Want = {}): SheetFact | undefined {
  const s = sheetOf(f); return s && factOf(s, q, want)
}
export function factOf(s: SheetFacts, q: Quantity, want: Want = {}): SheetFact | undefined {
  if (s.match.open) return undefined
  if (BY_PACKAGE.has(q) && s.match.pkg && !s.match.pkg.named) return undefined
  const all = s.values.filter(v => v.q === q)
  const v = pick(all, q, want); if (!v) return undefined
  const { min, typ, max } = v
  return {
    q, label: QUANTITIES[q].label, unit: v.unit, ...(min !== undefined ? { min } : {}), ...(typ !== undefined ? { typ } : {}), ...(max !== undefined ? { max } : {}), ...(v.cond ? { cond: v.cond } : {}), ...(v.at ? { at: v.at } : {}),
    page: v.page, quote: v.quote, conf: v.conf === 'hoch' ? 'hoch' : 'mittel',
    sheet: { sha: s.sha, mpn: s.mpn, ...(s.url ? { url: s.url } : {}), ...(s.file ? { file: s.file } : {}), source: s.source, loaded: s.at.slice(0, 10), level: s.match.level },
    from: `Datenblatt ${s.match.found || s.mpn}, S. ${v.page}, automatisch gelesen${v.cond ? ` (${v.cond.slice(0, 60)})` : ''}`
  }
}
function pick(all: DsValue[], q: Quantity, want: Want): DsValue | undefined {
  if (!all.length) return undefined
  // Werte bei heißer Sperrschicht sind keine Nennwerte; ohne Angabe gilt die Zeile bei 25 °C
  const cool = all.filter(v => { const t = v.at?.tj ?? v.at?.tc ?? v.at?.ta; return t === undefined || Math.abs(t) <= 40 }), l = cool.length ? cool : all
  if (q === 'rds_on' && want.vgs !== undefined) {
    const ok = l.filter(v => v.at?.vgs !== undefined && Math.abs(v.at.vgs) <= Math.abs(want.vgs!) * 1.02).sort((a, b) => Math.abs(b.at!.vgs) - Math.abs(a.at!.vgs))
    return ok[0]
  }
  const cur = (v: DsValue) => { const i = v.at?.if ?? v.at?.ic ?? v.at?.id ?? v.at?.iout; return i === undefined ? undefined : Math.abs(i) }
  if (want.i !== undefined && (q === 'vf' || q === 'vsd' || q === 'vce_sat' || q === 'vdo')) return l.filter(v => (cur(v) ?? 0) >= Math.abs(want.i!) * 0.98).sort((a, b) => cur(a)! - cur(b)!)[0]
  if (l.length === 1) return l[0]
  // Grenzwert mehrfach: der strengste. Alles andere ist ohne Bedingung nicht zu entscheiden
  if (QUANTITIES[q].limit) return l.reduce((a, b) => (b.max ?? Infinity) < (a.max ?? Infinity) ? b : a)
  return undefined
}

/** Vorsatz für die Anzeige: 0,0028 Ω → „2,8 mΩ“ */
export function showValue(v: number, unit: Unit): string {
  if (unit === '' || unit === '°C' || unit === 'K/W') return `${fmtNum(v)}${unit ? ' ' + unit : ''}`
  const a = Math.abs(v), p = a === 0 ? ['', 1] as const : ([['p', 1e-12], ['n', 1e-9], ['µ', 1e-6], ['m', 1e-3], ['', 1], ['k', 1e3], ['M', 1e6]] as const).filter(([, f]) => a >= f * 0.9995).at(-1) ?? ['p', 1e-12] as const
  return `${fmtNum(+(v / p[1]).toPrecision(5))} ${p[0]}${unit}`
}
export const showRange = (v: Pick<DsValue, 'min' | 'typ' | 'max' | 'unit'>): string => [v.min !== undefined ? `min. ${showValue(v.min, v.unit)}` : '', v.typ !== undefined ? `typ. ${showValue(v.typ, v.unit)}` : '', v.max !== undefined ? `max. ${showValue(v.max, v.unit)}` : ''].filter(Boolean).join(', ')
export const matchText = (m: SheetMatch, source: SheetSource): string => `${SOURCE_TEXT[source]}; ${LEVEL_TEXT[m.level]}${m.found && m.level !== 'nutzer' ? ` („${m.found}“, S. ${m.page})` : ''}${m.open ? `; ${OPEN_TEXT} („${m.open}“)` : ''}${m.pkg && !m.pkg.named ? `; Bauform ${m.pkg.name} steht nicht darin` : ''}`
