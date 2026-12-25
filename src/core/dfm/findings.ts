// Fertigungs- und Bestückungsprüfung als Befunde für den Schritt „Prüfung", die Bestellampel und die Werkzeuge:
// kurze Überschrift, gleiche Befunde beider Seiten zusammen, ohne Stellen, die schon in der Regelprüfung stehen, mit Freigaben.
import type { Board } from '../model'
import type { Finding } from '../checks'
import { drcAll, type DrcKind, type DrcResult } from '../drc'
import { splitWaived, type Waivable, type Waived } from '../review/waivers'
import { DFM_LABEL, runDfm, type DfmId, type DfmItem, type DfmResult, type DfmSpot } from './index'

/** Überschriften; ohne Eintrag gilt der Name der Prüfung. n = Zahl der Stellen */
const TITLE: Record<string, string> = {
  'partGap|near': 'Bauteile stehen sehr eng', 'partGap|hit': 'Bauteile stoßen aneinander', 'partHeight|low': 'Kaum Luft unter einem überstehenden Teil', 'partHeight|under': 'Teile im Umriss eines großen Bauteils',
  'solderAccess|near': 'Wenig Platz für den Lötkolben', 'silkPad|on': 'Bestückungsdruck liegt auf Pads', 'polarity|none': 'Polung oder Pin 1 nicht aufgedruckt', 'polarity|under': 'Polungszeichen liegt unter dem Bauteil',
  'maskWeb|none': 'Kein Lötstopplack zwischen Pads', 'maskCopper|bare': 'Blankes Kupfer eines anderen Netzes neben Pads', 'viaInPad|small': 'Via im Lötpad, Lot kann weglaufen', 'viaInPad|large': 'Vias in großen Pads',
  'viaNearPad|cut': 'Via-Bohrung ragt in die Lötfläche', 'viaNearPad|open': 'Offenes Via direkt am Pad', 'viaNearPad|near': 'Vias dicht neben Pads', 'holes|warn': 'Bohrung zu klein für die Platinendicke', 'holes|info': 'Bohrung klein für die Platinendicke',
  'slots|narrow': 'Langloch zu schmal', 'slots|tight': 'Schmales Langloch', 'slots|short': 'Kurzes Langloch', 'slots|half': 'Bohrung auf der Platinenkante', 'edgeCopper|edge': 'Kupfer zu nah an der Platinenkante', 'edgeCopper|pad': 'Pad zu nah an der Platinenkante', 'edgeCopper|vcut': 'Kupfer zu nah an der V-Nut',
  'panel|stress': 'Bauteile dicht an der V-Nut', 'panel|bad': 'Nutzen so nicht fertigbar', 'panel|hint': 'Nutzen: Empfehlungen', 'tombstone|0402 oder kleiner': 'Kleinteil kann sich beim Löten aufstellen', 'tombstone|0603': 'Kleinteil kann sich beim Löten aufstellen',
  'heatPads|solid': 'Pads ohne Wärmefalle, schwer von Hand zu löten', 'heatPads|one': 'Großes Pad hängt nur an einem schmalen Steg', 'acid|bend': 'Leiterbahn knickt spitz ab', 'paste|tiny': 'Pastenöffnung sehr klein', 'paste|thin': 'Dünnere Pastenschablone nötig',
  'paste|full': 'Zu viel Lotpaste am Wärmepad', 'paste|few': 'Wenig Lotpaste am Wärmepad', 'conveyor|rail': 'Kein freier Rand für den Bestückungsautomaten', 'fiducials|few': 'Passermarken fehlen',
  'screw|part|head': 'Bauteil unter dem Schraubenkopf', 'screw|cu|head': 'Fremdes Kupfer unter dem Schraubenkopf', 'screw|part|washer': 'Bauteil unter der Unterlegscheibe', 'screw|cu|washer': 'Fremdes Kupfer unter der Unterlegscheibe'
}
/** Befunde, bei denen eine Anzahl nichts sagt (die Stelle ist nur ein Beispiel) */
const SINGLE = new Set<DfmId>(['conveyor', 'fiducials', 'edgeCopper', 'panel'])
/** Was die Zahl zählt; je Stelle ein Bauteil, ein Paar oder einfach eine Stelle */
const UNIT: Partial<Record<DfmId, string>> = { viaInPad: 'Bauteile', viaNearPad: 'Bauteile', polarity: 'Bauteile', tombstone: 'Bauteile', heatPads: 'Bauteile', paste: 'Bauteile', partGap: 'Paare', solderAccess: 'Bauteile', partHeight: 'Bauteile', screw: 'Löcher' }
/** Zeigt die Regelprüfung schon einen Befund dieser Art, steht die Prüfung hier nicht als „ohne Befund" */
const TWIN: Partial<Record<DfmId, DrcKind>> = { silkPad: 'silk', maskWeb: 'mask', edgeCopper: 'edge', partGap: 'overlap' }
const base = (i: DfmItem) => i.id === 'screw' ? `screw|${i.key}` : `${i.id}|${i.key.split('|')[0]}`
const spotsOf = (i: DfmItem): DfmSpot[] => i.spots?.length ? i.spots : i.at ? [{ at: i.at, layer: i.layer, refs: i.refs, value: i.value }] : []

export interface DfmFinding extends Finding {
  /** Prüfung und Art des Befunds */
  id: DfmId; key: string
  spots: DfmSpot[]
  /** Freigabe je Stelle (nur bei Warnungen) */
  waive: Waivable[]
}
export interface DfmReport {
  /** offene Warnungen, wichtigste zuerst */
  warnings: DfmFinding[]
  hints: DfmFinding[]
  /** Prüfungen, denen eine Angabe fehlt – nie als „in Ordnung" zeigen */
  open: DfmItem[]
  /** Prüfungen, zu denen es auf dieser Platine nichts gibt (kein Nutzen, keine Langlöcher …) */
  none: DfmItem[]
  ok: DfmItem[]
  waived: Waived<Waivable>[]
  /** alle freigebbaren Stellen, auch schon freigegebene – zum Zuordnen der Freigaben */
  all: Waivable[]
  /** Stellen, die schon in der Regelprüfung stehen und hier deshalb fehlen */
  inDrc: number
  fab: string
}

/** Eine Stelle als Freigabe-Objekt: Prüfung, Art und Bauteile; ohne Bauteile die Position */
const waivable = (i: DfmItem, s: DfmSpot): Waivable => {
  const refs = [...new Set((s.refs ?? []).filter(Boolean))]
  return { area: 'dfm', kind: `${i.id}|${i.key.startsWith('hit|') ? 'hit' : i.key}`, severity: i.level, title: `${TITLE[base(i)] ?? DFM_LABEL[i.id]}${refs.length ? `: ${refs.join(' – ')}` : ''}`, ...(refs.length ? { objs: refs } : {}), at: s.at }
}

const pair = (r: string[]) => r.slice().sort().join('\u0000')
const names = (s: DfmSpot[], n = 4) => { const u = [...new Set(s.map(x => x.refs?.filter(Boolean).join('–') || 'Stelle ohne Bezeichner'))]; return u.slice(0, n).join(', ') + (u.length > n ? ` und ${u.length - n} weitere` : '') }
const RANK = { error: 0, warn: 1, info: 2 } as const
/** Was die Baugruppe unbrauchbar machen kann, steht oben; Komfort beim Löten und Fertigen darunter */
const FIRST: DfmId[] = ['maskCopper', 'viaInPad', 'viaNearPad', 'polarity', 'screw', 'partHeight', 'maskWeb', 'edgeCopper', 'slots', 'panel', 'holes', 'partGap', 'tombstone', 'paste']
const rank = (id: DfmId) => { const i = FIRST.indexOf(id); return i < 0 ? FIRST.length : i }

/** Letztes Ergebnis je Platine: Prüfung, Bestellampel und Freigaben fragen kurz nacheinander dasselbe. Der Schlüssel enthält alles, was die Prüfung liest. */
const cache = new WeakMap<object, { sig: unknown[]; r: DfmResult }>()
const sigOf = (b: Board): unknown[] => [b.tracks, b.tracks.length, b.vias, b.vias.length, b.zones, b.zones.length, b.graphics, b.graphics?.length, b.texts, b.texts?.length, b.outline, b.outline[0], b.footprints.length, b.rules, b.stackup, b.copperLayers, b.thickness, b.maskExpansion, b.nets,
  // Lackfarbe und Kupferdicke entscheiden über den kleinsten Lötstoppsteg und das Fertigungsprofil. Als Werte, denn beides wird auch an Ort und Stelle geändert.
  b.look?.mask, b.copperLayers.map(l => b.copperThickness[l]).join()]
export function dfmResult(board: Board): DfmResult {
  // Gemessene 3D-Körper kommen nachträglich in neue Bauteil-Objekte, die Liste ist dann eine andere
  const sig = sigOf(board), had = cache.get(board.footprints)
  if (had && had.sig.length === sig.length && had.sig.every((v, i) => v === sig[i])) return had.r
  const r = runDfm(board); cache.set(board.footprints, { sig, r }); return r
}

/** drc: Ergebnis der Regelprüfung, das daneben gezeigt wird. Was dort steht, kommt hier nicht noch einmal. */
export function dfmReport(board: Board, drc?: DrcResult, res = dfmResult(board)): DfmReport {
  const seen = drc ? drcAll(drc) : [], kinds = new Set(seen.map(v => v.kind)), touching = new Set(seen.filter(v => v.kind === 'overlap' && v.refs?.length === 2).map(v => pair(v.refs!)))
  const out: DfmReport = { warnings: [], hints: [], open: [], none: [], ok: [], waived: [], all: [], inDrc: 0, fab: res.fab }
  const rows = new Map<string, { i: DfmItem; spots: DfmSpot[]; texts: string[]; waive: Waivable[] }>()
  for (const i of res.items) {
    if (i.state !== 'finding') { if (i.state === 'ok' && kinds.has(TWIN[i.id]!)) continue; (i.state === 'ok' ? out.ok : i.na ? out.none : out.open).push(i); continue }
    let spots = spotsOf(i), text = i.text
    const all = spots.length
    if (i.drc && kinds.has(i.drc)) { out.inDrc += all || 1; continue }
    if (i.id === 'partGap' && touching.size) {
      spots = spots.filter(s => !(s.refs?.length === 2 && touching.has(pair(s.refs))))
      out.inDrc += all - spots.length
      if (!spots.length) continue
      if (spots.length < all) text = i.say?.(spots) ?? text
    }
    const w = spots.map(s => waivable(i, s)); out.all.push(...w)
    const sp = splitWaived(spots.map((s, k) => ({ s, w: w[k] })), board.waivers, x => x.w), left = sp.open.map(x => x.s)
    for (const x of sp.waived) if (!out.waived.some(y => y.waiver === x.waiver)) out.waived.push({ item: x.item.w, waiver: x.waiver })
    if (spots.length && !left.length) continue
    // Ohne eigenen Text je Auswahl bleibt der Text für alle Stellen stehen; dazu, was davon noch offen ist
    if (left.length < spots.length) text = i.say?.(left) ?? `${text} ${spots.length - left.length} von ${spots.length} Stellen sind freigegeben, offen: ${names(left)}.`
    const k = `${base(i)}|${i.level}`, had = rows.get(k), waive = i.level === 'warn' ? left.map(s => waivable(i, s)) : []
    if (had) { had.spots.push(...left); had.texts.push(text); had.waive.push(...waive) } else rows.set(k, { i, spots: left, texts: [text], waive })
  }
  for (const { i, spots, texts, waive } of rows.values()) {
    const n = i.id === 'partHeight' && base(i).endsWith('under') ? texts.length : spots.length, t = TITLE[base(i)] ?? DFM_LABEL[i.id]
    const f: DfmFinding = {
      severity: i.level, category: 'Fertigung', id: i.id, key: i.key, title: n > 1 && !SINGLE.has(i.id) ? `${t}: ${n} ${UNIT[i.id] ?? 'Stellen'}` : t,
      detail: texts.slice(0, 4).join(' ') + (texts.length > 4 ? ` Dazu ${texts.length - 4} weitere Stellen dieser Art.` : ''),
      ...(spots[0] ? { at: spots[0].at } : {}), refs: spots[0]?.refs?.filter(Boolean) ?? i.refs, source: [i.source, i.limit && `(Grenze: ${i.limit})`].filter(Boolean).join(' '),
      ...(i.level === 'info' ? { group: 'dfm' } : {}), spots, waive
    }
    ;(i.level === 'info' ? out.hints : out.warnings).push(f)
  }
  const sort = (a: DfmFinding, b: DfmFinding) => RANK[a.severity as 'warn'] - RANK[b.severity as 'warn'] || rank(a.id) - rank(b.id)
  out.warnings.sort(sort); out.hints.sort(sort)
  return out
}

/** Alle Zeilen für die Liste der Befunde: Warnungen einzeln, Hinweise als Gruppe, dazu nicht Geprüftes und Geprüftes ohne Befund */
export function dfmFindings(r: DfmReport): Finding[] {
  const out: Finding[] = [...r.warnings, ...r.hints], txt = (l: DfmItem[]) => l.map(i => `${DFM_LABEL[i.id]}: ${i.text.replace(/^Nicht geprüft: /, '')}`).join(' ')
  if (r.open.length) out.push({ severity: 'info', category: 'Fertigung', title: `Fertigung und Bestückung: ${r.open.length} ${r.open.length === 1 ? 'Punkt' : 'Punkte'} nicht geprüft`, detail: txt(r.open) })
  const bad = new Set([...r.warnings, ...r.hints].map(f => f.id)), ok = [...new Set(r.ok.map(i => i.id))].filter(id => !bad.has(id))
  if (ok.length) out.push({
    severity: 'ok', category: 'Fertigung', title: `Fertigung und Bestückung: ${ok.length} ${ok.length === 1 ? 'Prüfung' : 'Prüfungen'} ohne Befund`,
    detail: ok.map(id => DFM_LABEL[id]).join(', ') + '.' + (r.none.length ? ` Hier nicht nötig: ${[...new Set(r.none.map(i => DFM_LABEL[i.id]))].join(', ')} (dazu enthält die Platine nichts Passendes).` : '')
  })
  return out
}
