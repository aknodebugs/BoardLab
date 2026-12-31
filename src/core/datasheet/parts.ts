// Welche Bauteile einer Platine ein Datenblatt brauchen: je Bauteiltyp ein Eintrag mit allen Bezeichnern. Nur was hier steht (Teilenummer,
// Hersteller, LCSC-Nummer, Adresse) kann beim Suchen hinausgehen – nichts über Projekt, Netze oder Nutzer. Von selbst gehen nur Nummern hinaus, die
// in einem Feld für Teilenummern stehen; aus einer Beschriftung („Pumpe_4“) kann nur der Nutzer eine Suche machen.
import type { Board, Footprint } from '../model'
import { lcscOf, manufacturerOf, mpnOf } from '../export/jlc'
import { dskey } from './store'

export interface SheetPart {
  /** Schlüssel des Bauteiltyps in der Ablage: Teilenummer in Großbuchstaben und Ziffern, ohne Teilenummer die LCSC-Nummer */
  key: string
  mpn: string
  /** Die Nummer steht nur als Wert am Bauteil oder sieht nicht nach einer Teilenummer aus: Nie von selbst senden, nur auf Klick */
  guess?: true
  maker?: string
  lcsc?: string
  /** Datenblattadresse aus dem Projekt */
  url?: string
  /** Bauform, wie sie das Projekt nennt */
  pkg?: string
  refs: string[]
  /** Reihenfolge beim Laden: 0 Halbleiter und Module, 1 Spulen, Elkos, Relais …, 2 Stecker und Schalter, 3 Widerstände und Kondensatoren */
  rank: number
}
export interface SheetParts { parts: SheetPart[]; /** Bauteile ohne Teilenummer (nur „10k“ oder „100n“): Für sie lässt sich nichts suchen */ unnamed: string[] }

const URL_KEY = /^(data[ _-]?sheets?|datenblatt|documentation|componentlink1url|helpurl|pdf)([ _-]*(url|link|1))?$/i
/** Adresse eines Datenblatts, wie Schaltplanprogramme sie eintragen; '' = keine brauchbare. http wird zu https */
export function sheetUrlOf(props: Record<string, string>): string {
  for (const [k, v] of Object.entries(props)) if (URL_KEY.test(k.trim())) { const u = cleanUrl(v); if (u) return u }
  return ''
}
export function cleanUrl(v: string): string {
  const t = v.trim().replace(/^\/\//, 'https://').replace(/^www\./i, 'https://www.')
  if (!/^https?:\/\//i.test(t) || t.length > 600) return ''
  try { const u = new URL(t); if (u.username || u.password || !u.hostname.includes('.')) return ''; u.protocol = 'https:'; u.port = ''; u.hash = ''; return u.toString() } catch { return '' }
}

/** Reine Werte und Sammelnamen sind keine Teilenummern: „10k“, „100nF/50V“, „LED rot“, „Schraubklemme“ */
const PLAIN = /^[<>~≈±]?\d+([.,]\d+)?\s*(m|µ|u|n|p|k|K|M|G|R|r|Ω|V|A|W|F|H|Hz|%)?\d*\s*(Ω|R|ohm|F|H|Hz|V|A|W|mm)?([\s/,_-].*)?$/i
export function looksLikeNumber(v: string): boolean {
  const t = v.trim()
  return t.length >= 4 && t.length <= 60 && /\d/.test(t) && /[A-Za-z]/.test(t) && !/\s{1,}\S+\s+\S+/.test(t) && !(PLAIN.test(t) && !/^\d[A-Z]{1,3}\d{3,}/i.test(t)) && !/^(conn|header|pin|led|sw|tp|jst|usb|screw|terminal|test|mount|crystal|quarz|xtal)[\s_-]/i.test(t)
}

/** Inhalt eines Felds für Teilenummern, der auch wie eine aussieht. Freier Text („bitte nachfragen“, „Platine_2“) zählt nicht */
export const isPartNumber = (v: string): boolean => /^[A-Za-z0-9][A-Za-z0-9.,/+#()-]*(?: [A-Za-z0-9.,/+#()-]+)?$/.test(v) && v.length <= 60 && (/^\d{5,}(?:[-.]\d+)*$/.test(v) || (/\d/.test(v) && looksLikeNumber(v)))

const prefix = (ref: string) => (ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const rankOf = (ref: string): number => { const p = prefix(ref); return /^(U|IC|Q|T|D|ZD|DZ|VD|VT|LED|MOD|RF|VR|OK|OC|PS)$/.test(p) ? 0 : /^(R|C|RN|RP|CP|CN?|FB)$/.test(p) && p !== 'CN' ? 3 : /^(J|P|CN|X[A-Z]?|SW|S|K?H|BTN|TB|KL)$/.test(p) && !/^(X|XTAL)$/.test(p) ? 2 : 1 }

export function sheetParts(board: Pick<Board, 'footprints'>): SheetParts {
  const by = new Map<string, SheetPart>(), unnamed: string[] = []
  for (const f of board.footprints) {
    if (!f.ref || f.role || !f.pads.length || /^(TP|FID|MH|H|LOGO|G|REF\**)\d*$/i.test(f.ref) && !lcscOf(f.props)) continue
    const p = partOf(f)
    if (!p) { unnamed.push(f.ref); continue }
    const e = by.get(p.key)
    if (!e) by.set(p.key, p)
    else { e.refs.push(f.ref); e.maker ||= p.maker; e.lcsc ||= p.lcsc; e.url ||= p.url; e.pkg ||= p.pkg; if (!p.guess) delete e.guess; e.rank = Math.min(e.rank, p.rank) }
  }
  return { parts: [...by.values()].sort((a, b) => a.rank - b.rank || a.mpn.localeCompare(b.mpn, undefined, { numeric: true })), unnamed }
}
/** Bauteiltyp zu einem Bauteil; undefined = trägt keine Teilenummer */
export function partOf(f: Pick<Footprint, 'ref' | 'value' | 'props' | 'lib'>): SheetPart | undefined {
  const lcsc = lcscOf(f.props), given = mpnOf(f.props), mpn = given || (looksLikeNumber(f.value) ? f.value.trim() : ''), key = dskey(mpn).length >= 3 ? dskey(mpn) : lcsc
  if (!key) return undefined
  const guess = !!mpn && !(given && isPartNumber(given)), maker = manufacturerOf(f.props), url = sheetUrlOf(f.props), pkg = (f.lib ?? '').split(':').pop() ?? ''
  return { key: key.slice(0, 60), mpn: mpn.slice(0, 80), ...(guess ? { guess: true as const } : {}), ...(maker ? { maker: maker.slice(0, 80) } : {}), ...(lcsc ? { lcsc } : {}), ...(url ? { url } : {}), ...(pkg ? { pkg: pkg.slice(0, 80) } : {}), refs: [f.ref], rank: rankOf(f.ref) }
}
