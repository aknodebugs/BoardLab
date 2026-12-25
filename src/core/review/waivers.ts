// Freigaben: eine Warnung wird nach Prüfung einzeln angenommen – mit Begründung, gespeichert im Projekt (Board.waivers).
//
// Regeln:
//   - Fehler blockieren immer; nur Warnungen lassen sich freigeben (canWaive).
//   - Ohne Begründung keine Freigabe (makeWaiver wirft).
//   - Die Freigabe hängt an einem stabilen Schlüssel: Bereich + Art + Objekte (Bezeichner, Netze) – ohne Objekte
//     an der gerundeten Position (Zuordnung dann im Umkreis POS_TOL), ohne beides am Text ohne Zahlen. Ein Bauteil
//     zu verschieben ändert den Schlüssel also nicht; nach jeder Neuprüfung wird neu zugeordnet.
//   - Freigegebene Warnungen zählen nicht mehr gegen „bestellfertig", bleiben aber sichtbar (splitWaived liefert sie
//     getrennt), und stehen im Bericht. Eine Freigabe, zu der kein Befund mehr passt, ist verwaist (orphanReason).
// Reine Funktionen, keine Abhängigkeit von Prüfmodulen – die Prüfungen rufen splitWaived selbst auf.
import type { Vec2 } from '../model'

export type WaiverArea = 'drc' | 'review' | 'order' | 'erc' | 'check' | 'dfm'
export const WAIVER_AREA: Record<WaiverArea, string> = { drc: 'Regelprüfung', review: 'Entwurfsprüfung', order: 'Bestellampel', erc: 'Schaltplanprüfung', check: 'Prüfung', dfm: 'Fertigung und Bestückung' }

export interface Waiver {
  /** stabiler Schlüssel (waiverKey) */
  key: string
  area: WaiverArea
  /** Art des Befunds (DRC-Art, Prüfregel, Bestellpunkt …) */
  kind: string
  /** Objekte, an denen der Befund hängt (Bezeichner, Netze) */
  objs?: string[]
  /** gerundete Position (0,1 mm), wenn der Befund keine Objekte nennt */
  at?: Vec2
  /** Text des Befunds zum Zeitpunkt der Freigabe */
  title: string
  /** Pflichtfeld: warum die Warnung hingenommen wird */
  reason: string
  /** ISO-Zeitpunkt */
  date: string
}

/** Das, was eine Freigabe an einem Befund braucht – jede Prüfung bildet ihre Befunde darauf ab. */
export interface Waivable {
  area: WaiverArea
  kind: string
  severity: 'error' | 'warn' | 'info' | 'ok'
  title: string
  objs?: string[]
  at?: Vec2
}

/** Umkreis in mm, in dem ein Befund ohne Objekte seiner Freigabe noch zugeordnet wird (kleine Verschiebung) */
export const POS_TOL = 1

const r1 = (v: number) => Math.round(v * 10) / 10
/** Text ohne Zahlen (Zähler und Maße ändern sich, die Sache bleibt) */
const normTitle = (t: string) => t.replace(/\d+(?:[.,]\d+)?/g, '#').replace(/\s+/g, ' ').trim().toLowerCase()
const objKey = (o?: string[]) => (o ?? []).filter(Boolean).slice().sort().join(',')

export function waiverKey(w: Waivable): string {
  const o = objKey(w.objs)
  if (o) return `${w.area}|${w.kind}|${o}`
  if (w.at) return `${w.area}|${w.kind}|@${r1(w.at.x)},${r1(w.at.y)}`
  return `${w.area}|${w.kind}|"${normTitle(w.title)}"`
}

/** Nur Warnungen lassen sich freigeben; Fehler blockieren immer, Hinweise brauchen keine Freigabe. */
export const canWaive = (w: Pick<Waivable, 'severity'>) => w.severity === 'warn'

/** Freigabe anlegen. Wirft bei einem Fehler oder ohne Begründung. */
export function makeWaiver(w: Waivable, reason: string, date = new Date().toISOString()): Waiver {
  if (w.severity === 'error') throw new Error('Fehler lassen sich nicht freigeben – sie müssen behoben werden.')
  if (!canWaive(w)) throw new Error('Nur Warnungen lassen sich freigeben.')
  const why = reason.replace(/\s+/g, ' ').trim()
  if (why.length < 3) throw new Error('Ohne Begründung keine Freigabe – bitte kurz aufschreiben, warum die Warnung bleiben darf.')
  const objs = (w.objs ?? []).filter(Boolean)
  return {
    key: waiverKey(w), area: w.area, kind: w.kind, ...(objs.length ? { objs: objs.slice().sort() } : {}),
    ...(!objs.length && w.at ? { at: { x: r1(w.at.x), y: r1(w.at.y) } } : {}),
    title: w.title, reason: why, date
  }
}

/** Freigabe in die Liste aufnehmen; gleicher Schlüssel ersetzt die alte. */
export const addWaiver = (list: readonly Waiver[] | undefined, w: Waiver): Waiver[] => [...(list ?? []).filter(x => x.key !== w.key), w]
/** Freigabe entfernen (Rückgängig); leere Liste → undefined, damit das Feld im Projekt wegfällt. */
export function removeWaiver(list: readonly Waiver[] | undefined, key: string): Waiver[] | undefined {
  const n = (list ?? []).filter(x => x.key !== key)
  return n.length ? n : undefined
}

/** Passt der Befund zur Freigabe (ohne auf den Schweregrad zu achten)? */
export function sameThing(w: Waiver, it: Waivable): boolean {
  if (w.area !== it.area || w.kind !== it.kind) return false
  const o = objKey(it.objs)
  if (w.objs?.length) return objKey(w.objs) === o
  if (o) return false
  if (w.at) return !!it.at && Math.hypot(it.at.x - w.at.x, it.at.y - w.at.y) <= POS_TOL + 0.05
  return !it.at && normTitle(it.title) === normTitle(w.title)
}

export interface Waived<T> { item: T; waiver: Waiver }
/** Befunde in offene und freigegebene teilen. Nur Warnungen werden freigegeben; ein Fehler bleibt immer offen. */
export function splitWaived<T>(items: readonly T[], waivers: readonly Waiver[] | undefined, of: (t: T) => Waivable): { open: T[]; waived: Waived<T>[] } {
  if (!waivers?.length) return { open: items.slice(), waived: [] }
  const open: T[] = [], waived: Waived<T>[] = []
  for (const it of items) {
    const w = of(it)
    const hit = canWaive(w) ? waivers.find(x => sameThing(x, w)) : undefined
    if (hit) waived.push({ item: it, waiver: hit }); else open.push(it)
  }
  return { open, waived }
}

/**
 * Warum eine Freigabe verwaist ist – oder undefined, wenn sie noch zu einem Befund passt.
 * all: alle Befunde des Bereichs der Freigabe (offene und freigegebene, auch Fehler und Hinweise).
 */
export function orphanReason(w: Waiver, all: readonly Waivable[]): string | undefined {
  const hits = all.filter(it => sameThing(w, it))
  if (!hits.length) return 'Der Befund gibt es nicht mehr (behoben, Bauteil umbenannt oder entfernt).'
  if (hits.every(h => h.severity === 'error')) return 'Der Befund ist jetzt ein Fehler und lässt sich nicht freigeben.'
  if (!hits.some(h => h.severity === 'warn')) return 'Der Befund ist nur noch ein Hinweis – keine Freigabe nötig.'
  return undefined
}

/** Freigaben aus einem geladenen Projekt bereinigen (Projektdatei kann von Hand oder älteren Versionen stammen). */
export function sanitizeWaivers(raw: unknown): Waiver[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const areas = Object.keys(WAIVER_AREA)
  const out: Waiver[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const o = x as Partial<Waiver>
    if (typeof o.kind !== 'string' || typeof o.reason !== 'string' || !o.reason.trim() || !areas.includes(o.area as string)) continue
    const objs = Array.isArray(o.objs) ? o.objs.filter((s): s is string => typeof s === 'string' && !!s) : undefined
    const at = o.at && Number.isFinite(o.at.x) && Number.isFinite(o.at.y) ? { x: o.at.x, y: o.at.y } : undefined
    const w: Waiver = { key: '', area: o.area as WaiverArea, kind: o.kind, ...(objs?.length ? { objs } : {}), ...(!objs?.length && at ? { at } : {}), title: typeof o.title === 'string' ? o.title : o.kind, reason: o.reason.trim(), date: typeof o.date === 'string' ? o.date : '' }
    w.key = typeof o.key === 'string' && o.key ? o.key : waiverKey({ area: w.area, kind: w.kind, severity: 'warn', title: w.title, objs: w.objs, at: w.at })
    if (!out.some(y => y.key === w.key)) out.push(w)
  }
  return out.length ? out : undefined
}
