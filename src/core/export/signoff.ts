// Bestätigungen des Nutzers vor dem Bestellen („Drehung angesehen", „Belegung verglichen"). Sie gelten genau für den Stand, für den sie gesetzt
// wurden: Ändert sich etwas an den Fertigungsdaten oder an dem, worum es in der Bestätigung geht, ist der Haken wieder offen. Kein Werkzeug setzt sie, nur die Oberfläche. Offene sperren nichts,
// sie stehen im Freigabebündel als nicht bestätigt (Freigabe.txt).
import type { Board } from '../model'
import { digest, sumOf } from '../review/approvals'
import { polarityOf } from './assemblyPlan'
import { rulesOf } from '../rules'
import { bomLines, cplCorrection, cplParts } from './jlc'
import type { PartInfo } from './order'

export interface Signoff { /** Name, wie ihn der Nutzer eingetragen hat */ by?: string; items: { text: string; at: number; /** Prüfsumme des Stands */ sum: string; /** wer beim Setzen eingetragen war */ by?: string }[] }
/** Name für die Anzeige: Steuerzeichen und Zeichen für die Schreibrichtung fallen weg, sonst stünde im Bündel ein anderer Name als auf dem Schirm */
const cleanName = (t: string): string => t.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 80)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** null: unlesbar */
export function cleanSignoff(v: unknown): Signoff | null {
  if (!isObj(v) || !Array.isArray(v.items)) return null
  return { ...(typeof v.by === 'string' && cleanName(v.by) ? { by: cleanName(v.by) } : {}), items: v.items.filter((x): x is Signoff['items'][number] => isObj(x) && typeof x.text === 'string' && typeof x.sum === 'string' && Number.isFinite(x.at)).slice(0, 100).map(x => ({ text: x.text.slice(0, 2000), at: x.at, sum: x.sum.slice(0, 80), ...(typeof x.by === 'string' && cleanName(x.by) ? { by: cleanName(x.by) } : {}) })) }
}
/** Stand der Fertigungsdaten, dazu Polung (Bestückungsplan), Schaltplan (Schaltplan.pdf) und die Regeln und Spannungen, nach denen geprüft wurde. Von der Drehung zählt, was in der Bestückungsliste steht, nicht die gelernte Tabelle dahinter; mask = von Hand geänderte Lötstopp-Aufweitung. Sperrbereiche zählen mit, sobald es welche gibt: Sie bestimmen, wo Kupfer und Teile liegen dürfen */
export const signSum = (b: Board, mask?: number): string => sumOf([digest({ ...b, cplRot: undefined, cplZero: undefined }, 'fab'), cplParts(b).map(f => [f.ref, f.at.x, f.at.y, cplCorrection(b, f).deg]), mask ?? null, b.footprints.map(f => { const p = polarityOf(f); return p && p !== 'unknown' ? [f.ref, p.mark, p.pad.num] : p ?? null }), b.schematic ?? null, rulesOf(b), b.netVolts ?? null, b.pairTargets ?? null, ...(b.pourCutouts?.length ? [digest(b, 'routing')['Sperrbereiche']] : [])])
/** Prüfsumme je Bestätigung: dazu das, was in den Fertigungsdaten nicht steht, aber im Text gemeint ist */
const sumFor = (b: Board, text: string, base: string): string => sumOf([base, /Gehäuse/.test(text) ? b.case ?? null : null, /freigegebene Warnung/.test(text) ? b.waivers ?? null : null, /hingenommen/.test(text) ? b.settled ?? null : null])
export interface SignState { text: string; /** bestätigt für genau diesen Stand */ at?: number; by?: string; /** war bestätigt, die Platine ist seitdem geändert */ stale?: true }
/** „Drehung ansehen: U1, U2" deckt auch „Drehung ansehen: U2": Wird die Liste kürzer, ist alles darin schon angesehen. Gekürzte Listen („…") zählen nur im Wortlaut */
function covers(had: string, text: string): boolean {
  if (had === text) return true
  const split = (t: string) => { const m = /^([^:]+): ([A-Za-z]+\d+(?:, [A-Za-z]+\d+)*)$/.exec(t); return m && { what: m[1], refs: m[2].split(', ') } }, a = split(had), b = split(text)
  return !!a && !!b && a.what === b.what && b.refs.every(r => a.refs.includes(r))
}
export const signStates = (b: Board, confirm: readonly string[], base = signSum(b)): SignState[] => confirm.map(text => { const l = b.signoff?.items.filter(i => covers(i.text, text)) ?? [], x = l.find(i => i.sum === sumFor(b, i.text, base)) ?? l.find(i => i.text === text); return !x ? { text } : x.sum === sumFor(b, text, base) ? { text, at: x.at, ...(x.by ? { by: x.by } : {}) } : { text, stale: true } })
export function sign(b: Board, text: string, on: boolean, now = Date.now(), base = signSum(b)): Board {
  // Bestätigungen früherer Stände fallen dabei weg, sie gelten ohnehin nicht mehr
  const items = (b.signoff?.items ?? []).filter(i => !covers(i.text, text) && i.sum === sumFor(b, i.text, base)); if (on) items.push({ text, at: now, sum: sumFor(b, text, base), ...(b.signoff?.by ? { by: b.signoff.by } : {}) })
  return { ...b, signoff: { ...b.signoff, items } }
}

/** Name eintragen: Er gilt für Haken ohne Namen und alle künftigen. Was jemand anders bestätigt hat, bleibt dessen Haken */
export function signedBy(b: Board, name: string): Board {
  const by = cleanName(name), was = b.signoff?.by; if (by === (was ?? '')) return b
  return { ...b, signoff: { items: (b.signoff?.items ?? []).map(i => { const x = i.by ?? was ?? by; return x ? { ...i, by: x } : i }), ...(by ? { by } : {}) } }
}

export interface StockView { /** wann abgefragt (ms seit 1970); fehlt = noch nicht */ at?: number; boards: number; short: string[]; gone: string[]; /** Antwort oder Nummer fehlt */ unknown: string[]; ok: number; /** Teile mit älterer Auskunft */ old: string[] }
/** Teileverfügbarkeit je Position: reicht der Bestand für die Stückzahl? */
export function stockView(b: Board, parts: Readonly<Record<string, PartInfo | null>> | undefined, boards: number, at?: number): StockView {
  const v: StockView = { ...(parts && at ? { at } : {}), boards, short: [], gone: [], unknown: [], ok: 0, old: [] }
  const need = new Map<string, { n: number; name: string }>()
  for (const l of bomLines(b)) { const name = `${l.refs.slice(0, 4).join(', ')}${l.refs.length > 4 ? ' …' : ''} (${l.value})`; if (!l.lcsc) { v.unknown.push(`${name}: ohne LCSC-Nummer`); continue } const o = need.get(l.lcsc); need.set(l.lcsc, { n: (o?.n ?? 0) + l.refs.length * boards, name: o ? `${o.name}, ${name}` : name }) }
  for (const [code, x] of need) {
    const p = parts?.[code]; if (!p) { v.unknown.push(`${x.name}, ${code}: ${parts && code in parts ? 'nicht im Katalog' : 'nicht abgefragt'}`); continue }
    if (p.asOf) v.old.push(`${x.name}, ${code}: Stand ${p.asOf}`)
    if (p.stock <= 0) v.gone.push(`${x.name}, ${code}`); else if (p.stock < x.n) v.short.push(`${x.name}, ${code}: ${p.stock} da, ${x.n} nötig`); else v.ok++
  }
  return v
}

export interface SignText { verdict: string; /** Wer hat geprüft? Zeile aus review/reviewDone.ts */ ai?: string; /** Das Gesamturteil lag beim Speichern nicht vor: Leere Listen heißen dann „unbekannt“ */ unknown?: boolean; /** nur blanke Platine: Bestand ohne Bedeutung */ bare?: boolean; states: SignState[]; by?: string; blockers: readonly string[]; todo: readonly string[]; notChecked: readonly string[]; stock?: StockView }
const when = (t: number) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
/** Freigabe.txt im Bündel */
export function signoffText(name: string, rev: string, date: Date, s: SignText): string {
  const one = (t: string) => t.replace(/[\p{C}\s]+/gu, ' ').trim(), part = (title: string, l: readonly string[], none: string) => [title, ...(l.length ? l.map(t => '  - ' + one(t)) : ['  ' + none]), ''], yes = s.states.filter(x => x.at), who = (x: SignState) => x.by ?? s.by, names = [...new Set(yes.map(who).filter((x): x is string => !!x).map(one))], no = s.states.filter(x => !x.at), k = s.stock, none = s.unknown ? 'nicht ermittelt' : 'nichts'
  return [`Freigabe ${one(name)}, Revision ${one(rev) || 'nicht angegeben'}`, `Gespeichert am ${when(date.getTime())}`, yes.length ? `Freigegeben von: ${names.join(', ') || 'kein Name eingetragen'}` : `Nichts bestätigt${s.by ? `, eingetragener Name: ${one(s.by)}` : ', kein Name eingetragen'}`, `Urteil von BoardLab: ${one(s.verdict)}`, ...(s.ai ? [one(s.ai)] : []), '',
    'Selbst bestätigt', ...(yes.length ? yes.map(x => `  [x] ${one(x.text)} (${when(x.at!)}${names.length > 1 && who(x) ? `, ${one(who(x)!)}` : ''})`) : ['  nichts']), '',
    'NICHT bestätigt', ...(no.length ? no.map(x => `  [ ] ${one(x.text)}${x.stale ? ' (war bestätigt, die Platine ist seitdem geändert)' : ''}`) : [s.unknown ? '  nicht ermittelt' : '  nichts offen']), '',
    ...part('Sperrt die Bestellung', s.blockers, none), ...part('Offen, vor dem Bestellen ansehen', s.todo, none), ...part('Hier nicht geprüft', s.notChecked, 'nichts'),
    'Teileverfügbarkeit', ...(s.bare ? ['  entfällt, nur die blanke Platine'] : k?.at ? [`  Abgefragt am ${when(k.at)} für ${k.boards} Platinen. Bestände ändern sich täglich.`, `  ${k.ok} Teile ausreichend da`, ...k.gone.map(t => '  - NICHT LIEFERBAR: ' + one(t)), ...k.short.map(t => '  - ZU WENIG: ' + one(t)), ...k.unknown.map(t => '  - nicht geprüft: ' + one(t)), ...k.old.map(t => '  - ältere Auskunft: ' + one(t))] : ['  nicht abgefragt']), ''].join('\r\n')
}
