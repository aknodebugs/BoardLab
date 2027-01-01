// Geführter Prüfdurchgang: BoardLab stellt je Funktionsblock zusammen, was zu beurteilen ist (Beschaltung, Werte, gerechnete Spannungen, Engstellen,
// Messabgriffe, Fühler, offene Punkte), und stellt dazu feste Fragen. Beurteilen muss sie, wer das Datenblatt kennt: eine verbundene KI oder ein Mensch.
// BoardLab ruft selbst keine KI auf. Die Antworten stehen im Projekt (Board.judged), getrennt von den eigenen Befunden, mit dem Fingerabdruck der
// betroffenen Teile: Ändert sich daran etwas, ist die Frage wieder offen.
import { BoardMemo } from '../memo'
import type { Board, Footprint, Pad } from '../model'
import { isPin, oneNet } from '../model'
import { LCSC_KEY, lcscOf, MPN_KEY, mpnOf } from '../export/jlc'
import { checkOrderedPart } from '../export/orderedPart'
import { catalogNote } from '../parts/catalog'
import { netCurrents } from '../current/ampacity'
import { netLeaf } from '../netNames'
import { rulesOf, viaPlatingOf } from '../rules'
import { ohmOf } from '../parts/resolve'
import { isConnector } from './mate'
import { deratingChecks, isFet, limitCtx, prefix, show, type LimitCtx } from './derating'
import { designReview, openPoints } from './review'
import { tools } from './valueRules'

export type JudgeVerdict = 'in Ordnung' | 'Fehler' | 'Risiko' | 'nicht beurteilbar'
export const VERDICTS: JudgeVerdict[] = ['in Ordnung', 'Fehler', 'Risiko', 'nicht beurteilbar']
export interface Judged {
  /** Block.Thema, z. B. „U2.beschaltung" */
  id: string
  verdict: JudgeVerdict
  /** Pflicht: woran das Urteil hängt */
  reason: string
  /** Pflicht außer bei „nicht beurteilbar": Datenblatt mit Stelle, Rechnung oder ausdrücklich Fachwissen */
  source?: string
  /** wer geurteilt hat, soweit genannt */
  by?: string
  date: string
  /** Stand der betroffenen Teile und des Kupfers beim Urteil */
  print: string
  refs: string[]
  /** Urteile je Zeile aus der schrittweisen Prüfung (boardSteps.ts) */
  lines?: JudgedLine[]
  /** erst ein Teil der Zeilen ist beantwortet: Der Punkt bleibt offen */
  part?: boolean
  /** Früheres „Fehler" oder „Risiko" zum selben Stand, dem dieses Urteil widerspricht: bleibt sichtbar, bis der Nutzer entscheidet */
  against?: { verdict: JudgeVerdict; reason: string; by?: string; /** Die Stelle ist seitdem geändert: bleibt nur, bis der Punkt ganz neu beurteilt ist */ changed?: true; /** Zeilen und Stellen des früheren Urteils: Erst wenn sie entlastet sind, fällt es weg */ keys?: string[]; places?: string[] }
  /** Abdruck eines freien Funds ohne die Lage des Teils */
  near?: true
  /** Teile ohne Bestellnummer (l) oder Herstellernummer (m), als entlastet wurde: Wird die Nummer nachgetragen, gilt die Entlastung weiter */
  bare?: { l?: string[]; m?: string[] }
  /** Frühere Urteile zu anderen Ständen dieser Stelle, das jüngste zuerst. Ein entlastendes gilt nur an seinem Abdruck, ein Fehler oder Risiko, bis es dort entlastet ist */
  past?: Judged[]
}
export type LineState = 'ok' | 'Fehler' | 'Risiko' | 'unklar'
export const LINE_STATES: LineState[] = ['ok', 'Fehler', 'Risiko', 'unklar']
/** Eine Zeile der schrittweisen Prüfung. Zu Fehler und Risiko gehört die Stelle */
export interface JudgedLine {
  key: string; text: string; state: LineState; /** Aussage der KI, nie geprüft */ why: string; source?: string
  kind?: string; place?: string
  /** Ist-Zustand, von BoardLab aus dem Projekt eingesetzt; fehlt er, ist der ganze Fund nur eine Aussage der KI */ is?: string
  /** Ist-Zustand laut KI, wenn BoardLab ihn nicht nachsehen kann */ told?: string
  /** Vorgabe laut KI */ should?: string; /** Grenze aus einem Feld von BoardLab */ limit?: string
  /** Rechnung der KI, eingesetzte Zahlen nicht geprüft */ calc?: string
  /** genannte Meldungen im Wortlaut von BoardLab */ cites?: string[]
  /** in der Gegenprobe bestätigt */ twice?: boolean; /** Gegenprobe unbeantwortet oder unbrauchbar: nicht bestätigt, bleibt offen, wird aber nicht endlos vorgelegt */ unanswered?: boolean; /** Fund in der Gegenprobe zurückgenommen */ withdrawn?: boolean; /** zweimal unbrauchbar beantwortet */ refused?: boolean
  /** Die KI schrieb auch nach der Rückfrage „ok", ihre Begründung nennt aber einen Mangel: zählt als unklar */ doubt?: boolean
  /** ersetzte Urteile, das älteste zuerst: bleiben sichtbar */ earlier?: { state: LineState; text: string }[]
}
export type Topic = 'typ' | 'beschaltung' | 'spannungen' | 'schienen' | 'strom' | 'messung' | 'fuehler' | 'schutz' | 'luecken'
export interface GuidedPoint { id: string; topic: Topic; question: string; data: string[]; refs: string[]; print: string; /** Abdruck nach der Rechnung bis 0.24: Urteile von dort gelten weiter */ was?: string }
export interface GuidedBlock { id: string; title: string; points: GuidedPoint[] }

const QUESTION: Record<Topic, string> = {
  typ: 'Ist der bestückte Typ der richtige? Buchstaben im Namen mit dem Datenblatt vergleichen (invertierend, feste oder einstellbare Ausführung, Spannungsklasse) und die Pinfolge des Gehäuses gegen die Pads.',
  beschaltung: 'Stimmt jeder Anschluss mit der Beschaltung im Datenblatt überein? Je Pin das richtige Netz, je Bauteil der richtige Wert und die richtige Seite (Bootstrap, Rückführung, Kompensation, Zeitglieder, Pull-ups, vertauschte Paare).',
  spannungen: 'Liegt jede Spannung im erlaubten Bereich des Anschlusses, auch mit Toleranz und bei kleinster und größter Versorgung? Schwellen für Freigabe, Abschaltung und Rückführung nachrechnen.',
  schienen: 'Hält jeder Kondensator die Spannung seiner Schiene mit Reserve, auch bei Spitzen? Reicht bei Keramik die Kapazität, die unter dieser Spannung übrig bleibt, und stimmt bei Elkos die Polung?',
  strom: 'Trägt das Kupfer den Strom an der engsten Stelle, und sind gleiche Kanäle gleich aufgebaut? Reichen Vias und Kühlfläche für die Verlustleistung?',
  messung: 'Wird genau das gemessen, was gemessen werden soll? Der Abgriff gehört an die Pads des Messwiderstands, nicht in den Laststromweg; Polarität und Wert gegen Verstärkung und Schwelle prüfen.',
  fuehler: 'Sitzt der Fühler an der Stelle, deren Temperatur zählt, und passt sein Widerstand zum Eingang?',
  schutz: 'Schützt das Bauteil den richtigen Anschluss, passt es zu Spannung und Strom dort (Sperrspannung, Nennstrom einer Sicherung), ist es richtig herum, und stört es nicht (Kapazität an schnellen oder Funkleitungen, Durchlassspannung über dem Grenzwert dahinter)?',
  luecken: 'Das konnte BoardLab nicht prüfen. Fehlende Angabe im Datenblatt nachsehen und jeden Punkt beurteilen.'
}
/** So viele Zeilen Daten je Frage: Der Block muss auch in das Fenster eines kleinen Modells passen */
const LINES = 60, PEERS = 6
/** Kürzel je Lücke im Fingerabdruck: Länge und Höchstzahl */
const MARK = 6, MARKS_MAX = 200, PRINT_MAX = 40 + MARK * MARKS_MAX

/** kurzer Prüfwert über Text (FNV-1a, zweimal mit anderem Start: 64 Bit reichen, es ist kein Schutz gegen Absicht) */
const hash = (t: string): string => [0x811c9dc5, 0x01000193].map(s => { let h = s; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36) }).join('')
const r2 = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
export const short = (l: string[], n = LINES) => l.length > n ? [...l.slice(0, n), `… ${l.length - n} weitere Zeilen gekürzt`] : l

const partLine = (f: Footprint, members: Map<number, string>) => [f.ref, f.value, mpnOf(f.props), lcscOf(f.props), f.lib.split(':').pop(), f.dnp ? 'x' : '', ...f.pads.filter(isPin).map(p => `${p.num}=${members.get(p.net) ?? ''}`)].join('|')
/** Fingerabdruck der Teile: Wert, Typ, Gehäuse, Bestückung und wer an denselben Netzen hängt. Netznamen zählen nicht, EasyEDA vergibt sie neu. */
function partPrint(b: Board, refs: string[], members: Map<number, string>): string {
  return refs.slice().sort(natural).map(r => { return b.footprints.filter(q => q.ref === r).map(f => partLine(f, members)).join('\n') || r }).join('\n')
}
/** Fingerabdruck der Lage: Bauteile und Kupfer dieser Netze */
function layoutPrint(b: Board, refs: string[], nets: number[], members: Map<number, string>): string {
  const s = new Set(nets), n = (v: number) => v.toFixed(2), a = netCurrents(b)
  return [`Kupfer ${b.copperLayers.map(l => `${l}${b.copperThickness?.[l] ?? ''}`).join()} Hülse ${viaPlatingOf(b, rulesOf(b)).mm}`, `Ströme ${nets.map(x => `${members.get(x) ?? ''}=${a.get(x)?.current ?? '-'}`).sort().join()}`, ...refs.slice().sort(natural).map(r => { const f = b.footprints.find(q => q.ref === r); return f ? `${r}@${n(f.at.x)},${n(f.at.y)},${f.rot},${f.side}` : r }),
    ...b.tracks.filter(t => s.has(t.net)).map(t => `${t.layer}${n(t.a.x)},${n(t.a.y)},${n(t.b.x)},${n(t.b.y)},${n(t.w)}`).sort(), ...b.vias.filter(v => s.has(v.net)).map(v => `v${n(v.at.x)},${n(v.at.y)},${n(v.drill)}`).sort(),
    ...b.zones.filter(z => s.has(z.net)).map(z => `z${z.layer}${z.polys.map(p => `${p.length}:${n(p.reduce((a, q) => a + q.x, 0))},${n(p.reduce((a, q) => a + q.y, 0))}`).join(';')}`).sort()].join('\n')
}

/** EasyEDA vergibt Namen wie $1N42 bei jedem Speichern neu: Sie sagen nichts über die Schaltung */
const plainNets = (t: string) => t.replace(/\$\d*N\d+/g, '$')
const SENSOR = /^(RT|NTC|TH)$/, HOT = /^(Q|U|IC|L|D|T)$/
const isShunt = (f: Footprint) => /^R/.test(prefix(f)) && f.pads.filter(isPin).length >= 2 && (ohmOf(f) ?? 9) <= 0.5 && (ohmOf(f) ?? 0) > 0
const isClamp = (f: Footprint) => /TVS|ESD|SM[ABCF]J?\d|PESD|USBLC|SRV05|P6KE|BZ[TXV]|MMSZ|PTVS|TPD\d/i.test(`${f.value} ${f.lib}`) && /^(D|ZD|DZ|TVS|U|CR|VR)$/.test(prefix(f))

const memo = new BoardMemo<GuidedBlock[]>()
/** Alle Funktionsblöcke der Platine mit ihren Fragen */
export function guidedBlocks(board: Board): GuidedBlock[] {
  const had = memo.get(board); if (had) return had
  const c: LimitCtx = limitCtx(board), { text, role, isR, isC, at: every, names } = tools(c), at = (n: number) => every(n).filter(f => !inert(f, c.gnd)), found = designReview(board), out: GuidedBlock[] = []
  const members = new Map<number, string>(); for (const f of board.footprints) for (const p of f.pads) if (p.net && isPin(p)) members.set(p.net, (members.get(p.net) ?? '') + `${f.ref}.${p.num},`)
  const before = new Map([...members].map(([n, t]) => [n, hash(t.split(',').sort().join())]))
  // Masse und Versorgungen zählen mit ihrem Namen: Sonst machte ein Teil irgendwo an Masse jedes Urteil der Platine ungültig. Was dort hängt, steht in eigenen Fragen. Prüfpunkte ändern elektrisch nichts
  const on = new Map<number, { f: Footprint; id: string }[]>(); for (const f of board.footprints) if (!f.dnp && !inert(f, c.gnd)) for (const p of f.pads) if (p.net && isPin(p)) (on.get(p.net) ?? on.set(p.net, []).get(p.net)!).push({ f, id: `${f.ref || `?${f.value}`}.${p.num}` })
  for (const [n] of members) { const l = on.get(n) ?? [], name = board.nets[n] ?? ''; members.set(n, (c.gnd(n) || new Set(l.map(q => q.f)).size > PEERS) && !/\$\d*N\d+/.test(name) ? `=${name}` : hash(l.map(q => q.id).sort().join())) }
  const vt = (n: number) => { const v = c.volts.get(n); return !v ? '' : v.v === 0 ? 'Masse' : `${v.min !== undefined && v.min !== v.v ? `${show(v.min, 'V')} bis ` : ''}${show(v.v, 'V')}${v.derived ? ` (${v.how})` : ''}` }
  const val = (f: Footprint) => `${f.ref}${f.value ? ` ${f.value}` : ''}${f.dnp ? ' (nicht bestückt)' : ''}`
  /** Was an einem Netz hängt, mit Wert und der anderen Seite der Zweipoler */
  const peers = (n: number, self: Footprint) => { const l = at(n).filter(f => f !== self); return l.length > PEERS ? `${l.slice(0, 3).map(val).join(', ')} … (${l.length} Teile)` : l.map(f => { const far = c.nets(f).length === 2 ? c.far(f, n)[0] : undefined; return far ? `${val(f)} → ${c.name(far)}` : `${val(f)}${c.on(n).filter(q => q.f === f).slice(0, 2).map(q => role(f, q.pad)).filter(Boolean).map(r => `.${r}`).join('')}` }).join(', ') || 'sonst nichts' }
  const taken = new Set<string>()
  const point = (block: string, topic: Topic, data: string[], refs: string[], nets?: number[], /** gerechnete Spannungen, auf denen das Urteil beruht */ on: number[] = [], /** je Lücke ein Kürzel (gapMarks) */ marks: string[] = [], /** weitere Angaben, die in der Frage stehen und das Urteil tragen */ facts: string[] = []): GuidedPoint => {
    const l = [...new Set(refs)], d = [...new Set(data)]
    const print = (members: Map<number, string>) => hash(partPrint(board, l, members) + (nets ? layoutPrint(board, l, nets, members) : '') + on.map(n => { const v = c.volts.get(n); return v ? [v.min, v.nom, v.v].map(x => x === undefined ? '' : x.toFixed(3)).join('/') : '-' }).join() + facts.join('\n') + (topic === 'luecken' && !marks.length ? d.map(plainNets).sort().join('\n') : '')) + (marks.length ? `;${marks.join('')}` : '')
    return { id: `${block}.${topic}`, topic, question: QUESTION[topic], data: d, refs: l, print: print(members), was: print(before) }
  }
  /** Teile, die nur zu diesem Baustein gehören: an seinen Signalnetzen, bis zu zwei Schritte weit, ohne Versorgungen */
  const around = (f: Footprint) => {
    const own = new Set<Footprint>([f]), nets = new Set(c.nets(f)), busy = (n: number) => c.gnd(n) || at(n).length > PEERS
    for (const n of [...nets]) if (!busy(n)) for (const q of at(n)) if (!c.isIC(q) && !isConnector(q)) { own.add(q); if (isR(q) || isC(q) || c.nets(q).length === 2) for (const m of c.far(q, n)) if (!busy(m)) for (const k of at(m)) if (isR(k) || isC(k) || /^(L|D|FB)$/.test(prefix(k)) || isFet(c, k)) own.add(k) }
    // Stützkondensatoren an der Versorgung zählen, wenn sie näher als 8 mm liegen
    for (const n of nets) if (!c.gnd(n) && busy(n)) for (const q of at(n)) if (isC(q) && Math.hypot(q.at.x - f.at.x, q.at.y - f.at.y) < 8) own.add(q)
    return [...own]
  }
  const layout = (nets: number[]) => nets.flatMap(n => {
    const t = board.tracks.filter(q => q.net === n), v = board.vias.filter(q => q.net === n), z = board.zones.filter(q => q.net === n), a = c.amps(n); if (!t.length && !v.length && !z.length) return []
    const thin = t.length ? t.reduce((x, y) => y.w < x.w ? y : x) : undefined
    return [`${c.name(n)}: ${a !== undefined ? `${show(a, 'A')} eingetragen` : 'Strom nicht eingetragen'}, ${z.length ? `Fläche auf ${[...new Set(z.map(q => q.layer))].join(', ')}` : 'keine Fläche'}${thin ? `, schmalste Bahn ${r2(thin.w)} mm bei x ${r2((thin.a.x + thin.b.x) / 2)}, y ${r2((thin.a.y + thin.b.y) / 2)} auf ${thin.layer}` : ''}, ${v.length} ${v.length === 1 ? 'Via' : 'Vias'}`]
  })
  const missing = new Map<string, Set<string>>(); for (const x of deratingChecks(board, { ctx: c })) if (x.missing) { const k = `${x.what} – ${x.missing}`; (missing.get(k) ?? missing.set(k, new Set()).get(k)!).add(x.ref) }
  const lacks = [...openPoints.get(board) ?? [], ...[...missing].map(([k, r]): [string, string[]] => [k, [...r]])]
  const gaps = (refs: string[]) => { const s = new Set(refs); return lacks.flatMap(([k, r]) => { const l = r.filter(x => s.has(x)).sort(natural); return l.length ? [`${k}: ${l.slice(0, 12).join(', ')}${l.length > 12 ? ` und ${l.length - 12} weitere` : ''}`] : [] }) }
  /** Lücken einzeln: Weiß BoardLab später mehr (Katalog, Datenblatt), gilt das Urteil über die größere Liste weiter, kommt eine Lücke dazu, nicht */
  const gapMarks = (refs: string[]) => { const s = new Set(refs), l = lacks.flatMap(([k, r]) => r.filter(x => s.has(x)).map(x => hash(`${plainNets(k.split(' – ')[0])}|${x}`).slice(0, MARK).padEnd(MARK, '-'))).sort(); return l.length > MARKS_MAX ? [] : l }
  const power = (n: number) => !c.gnd(n) && ((c.amps(n) ?? 0) >= 1 || c.sw(n))

  const chips = c.parts.filter(f => (c.isIC(f) || c.pk(f).kind === 'module') && f.pads.filter(isPin).length >= 3).sort((a, b) => natural(a.ref, b.ref))
  for (const f of chips) {
    const own = around(f), refs = own.map(q => q.ref), id = f.ref, pts: GuidedPoint[] = [], pins = f.pads.filter((p, i, l) => isPin(p) && l.findIndex(q => q.num === p.num) === i); own.forEach(q => taken.add(q.ref))
    const pinout = found.find(x => x.rule === 'pinout' && x.refs?.includes(f.ref)), label = (p: Pad) => `${p.num}${role(f, p) ? ` ${role(f, p)}` : ''}`
    pts.push(point(id, 'typ', [`${val(f)}, Teilenummer ${mpnOf(f.props) || 'nicht angegeben'}${lcscOf(f.props) ? ` (${lcscOf(f.props)})` : ''}, Gehäuse ${f.lib.split(':').pop()}`, ...(f.props.Description ? [`Beschreibung: ${f.props.Description.slice(0, 160)}`] : []), `Pins laut Symbol: ${pins.map(label).join(', ')}`, pinout ? `BoardLab: ${pinout.title}` : 'BoardLab hat für diesen Typ keine Belegung hinterlegt, die Pinfolge ist nicht geprüft.'], [f.ref], undefined, [], [], [f.props.Description ?? '', pins.map(label).join()]))
    const seen = new Set<number>()
    pts.push(point(id, 'beschaltung', pins.flatMap(p => { if (!p.net) return [`Pin ${label(p)}: offen`]; if (c.gnd(p.net) || seen.has(p.net)) return []; seen.add(p.net); const v = vt(p.net); return [`Pin ${pins.filter(q => q.net === p.net).map(label).join(' + ')} an ${c.name(p.net)}${v ? ` (${v})` : ''}: ${peers(p.net, f)}`] }).concat([`An Masse: ${pins.filter(p => p.net && c.gnd(p.net)).map(label).join(', ') || 'kein Pin'}`]), refs, undefined, pins.map(p => p.net), [], [pins.map(label).join()]))
    const lv = pins.filter((p, i, l) => p.net && !c.gnd(p.net) && c.volts.get(p.net) && l.findIndex(q => q.net === p.net) === i).map(p => { const v = c.volts.get(p.net)!; return `Pin ${label(p)}: ${vt(p.net)}${v.sources.every(s => s.kind === 'teiler') ? ', aus einem Teiler gerechnet' : ''}` }), d = c.data(f), lim = d && [d.vccMin && `Versorgung ab ${show(d.vccMin, 'V')}`, d.vccMax && `Versorgung bis ${show(d.vccMax, 'V')}`, d.vinMax && `Eingang bis ${show(d.vinMax, 'V')}`, d.vPeak && `Spitze bis ${show(d.vPeak, 'V')}`].filter(Boolean)
    if (lv.length) pts.push(point(id, 'spannungen', [...lv, lim?.length ? `BoardLab kennt: ${lim.join(', ')}` : 'BoardLab kennt für diesen Typ keine Grenzwerte.'], refs, undefined, pins.map(p => p.net)))
    const pn = c.nets(f).filter(power); if (pn.length) pts.push(point(id, 'strom', [...layout(pn), `${f.ref} liegt bei x ${r2(f.at.x)}, y ${r2(f.at.y)}`], [f.ref], pn))
    const g = gaps(refs); if (g.length) pts.push(point(id, 'luecken', g, refs, undefined, [], gapMarks(refs)))
    out.push({ id, title: `${val(f)} mit ${own.length - 1} Teilen`, points: pts })
  }
  // Leistungstransistoren, die zu keinem Baustein gehören
  const alone = c.parts.filter(f => /^(Q|T)$/.test(prefix(f)) && !taken.has(f.ref)).sort((a, b) => natural(a.ref, b.ref))
  if (alone.length) {
    const own = [...new Set(alone.flatMap(around))], refs = own.map(f => f.ref); out.push({ id: 'Transistoren', title: `Transistoren ohne Baustein: ${names(alone.slice(0, 8)).replace(/ ∥ /g, ', ')}${alone.length > 8 ? ' …' : ''}`, points: [
      point('Transistoren', 'beschaltung', alone.map(f => `${val(f)}: ${f.pads.filter(p => p.net && isPin(p)).map(p => `${role(f, p) || p.num} an ${c.name(p.net)}${vt(p.net) ? ` (${vt(p.net)})` : ''}: ${peers(p.net, f)}`).join(' | ')}`), refs, undefined, alone.flatMap(c.nets), [], alone.map(f => f.pads.filter(isPin).map(p => role(f, p)).join())), ...(gaps(refs).length ? [point('Transistoren', 'luecken', gaps(refs), refs, undefined, [], gapMarks(refs))] : [])] })
  }
  const shunts = c.parts.filter(isShunt)
  if (shunts.length) {
    const nets = [...new Set(shunts.flatMap(c.nets))], sense = shunts.flatMap(s => c.nets(s).map(n => {
      const pad = s.pads.find(p => p.net === n)!, l = c.on(n).filter(q => q.f !== s && (c.isIC(q.f) || isR(q.f) && !isShunt(q.f))).map(q => ({ q, d: Math.hypot(q.pad.at.x - pad.at.x, q.pad.at.y - pad.at.y) })).sort((a, b) => a.d - b.d).slice(0, 4)
      // Wo die Messleitung das Netz verlässt: das dem Fühleranschluss nächste Ende einer Bahn, die an breitem Kupfer beginnt, liegt im Bild; hier zählt der Abstand
      return `${val(s)} Seite ${c.name(n)}${c.gnd(n) ? ' (Masse)' : ''}, Pad bei x ${r2(pad.at.x)}, y ${r2(pad.at.y)}: ${l.map(({ q, d }) => `${q.f.ref}${role(q.f, q.pad) ? `.${role(q.f, q.pad)}` : ''} in ${r2(d)} mm`).join(', ') || 'keine Messleitung'}`
    }))
    out.push({ id: 'Strommessung', title: `Messwiderstände ${shunts.map(f => f.ref).slice(0, 8).join(', ')}`, points: [point('Strommessung', 'messung', [...sense, 'Den Verlauf der Messleitungen mit view_board (nets, around) ansehen.'], [...shunts.map(f => f.ref), ...nets.filter(n => !c.gnd(n)).flatMap(n => at(n).filter(c.isIC).map(f => f.ref))], nets.filter(n => !c.gnd(n)))] })
  }
  /** eingetragener Strom eines Netzes für den Fingerabdruck */
  const ampsAt = (nets: number[]) => nets.map(n => c.amps(n)?.toFixed(3) ?? '-')
  const sensors = c.parts.filter(f => SENSOR.test(prefix(f)) || /NTC|KTY|TMP\d|LM75|DS18B20|PT100/i.test(text(f)))
  const sources = (s: Footprint) => c.parts.filter(f => f !== s && HOT.test(prefix(f)) && (isFet(c, f) || c.pk(f).kind === 'dpak' || c.pk(f).kind === 'to220' || /^L$/.test(prefix(f)) || c.isIC(f) && c.nets(f).some(power))).map(f => ({ f, d: Math.hypot(f.at.x - s.at.x, f.at.y - s.at.y) })).sort((a, b) => a.d - b.d).slice(0, 4)
  if (sensors.length) out.push({ id: 'Temperatur', title: `Temperaturfühler ${sensors.map(f => f.ref).join(', ')}`, points: [point('Temperatur', 'fuehler', sensors.map(s => {
    const l = sources(s); return `${val(s)} bei x ${r2(s.at.x)}, y ${r2(s.at.y)}, ${s.side === 'top' ? 'oben' : 'unten'}, an ${c.nets(s).filter(n => !c.gnd(n)).map(c.name).join(', ')}: nächste mögliche Wärmequellen ${l.map(x => `${val(x.f)} in ${r2(x.d)} mm`).join(', ') || 'keine'}`
  }), sensors.map(f => f.ref), [], [], [], sensors.map(s => sources(s).map(x => `${val(x.f)}@${x.d.toFixed(1)}`).join()))] })
  const clamps = c.parts.filter(f => isClamp(f) || /^(F|FU)$/.test(prefix(f)) && c.nets(f).length === 2)
  if (clamps.length) out.push({ id: 'Schutz', title: `Schutzbauteile ${clamps.map(f => f.ref).slice(0, 8).join(', ')}${clamps.length > 8 ? ' …' : ''}`, points: [point('Schutz', 'schutz', clamps.map(f => `${val(f)}: ${f.pads.filter(p => p.net && isPin(p)).filter((p, i, l) => l.findIndex(q => q.net === p.net) === i).map(p => `${role(f, p) || p.num} an ${c.name(p.net)}${[vt(p.net), c.amps(p.net) !== undefined && !c.gnd(p.net) ? show(c.amps(p.net)!, 'A') : ''].filter(Boolean).map((t, i) => i ? `, ${t}` : t).join('').replace(/^(.+)$/, ' ($1)')}${c.gnd(p.net) ? '' : `, dort ${peers(p.net, f)}`}`).join(' | ')}`), clamps.map(f => f.ref), undefined, clamps.flatMap(c.nets), [], ampsAt(clamps.flatMap(c.nets)))] })
  // Kondensatoren an den Versorgungen: Sonst fiele ein Tausch gegen eine kleinere Nennspannung bei keiner Frage auf
  const railOf = (f: Footprint) => { const l = c.nets(f); return l.length === 2 && l.some(c.gnd) ? l.find(n => !c.gnd(n) && (c.volts.get(n) !== undefined || busyNet(n))) : undefined }, busyNet = (n: number) => at(n).length > PEERS
  const caps = c.parts.filter(f => isC(f) && railOf(f) !== undefined)
  if (caps.length) { const nets = [...new Set(caps.map(f => railOf(f)!))]; out.push({ id: 'Schienen', title: `Kondensatoren an ${nets.length} ${nets.length === 1 ? 'Versorgung' : 'Versorgungen'}`, points: [point('Schienen', 'schienen', nets.map(n => `${c.name(n)} (${vt(n) || 'Spannung nicht bekannt'}): ${caps.filter(f => railOf(f) === n).map(val).join(', ')}`), caps.map(f => f.ref), undefined, nets)] }) }
  const plugs = c.parts.filter(f => isConnector(f)).sort((a, b) => natural(a.ref, b.ref))
  if (plugs.length) out.push({ id: 'Anschluesse', title: `Stecker und Klemmen ${plugs.map(f => f.ref).slice(0, 8).join(', ')}`, points: [point('Anschluesse', 'beschaltung', plugs.map(f => `${val(f)}: ${f.pads.filter(isPin).filter((p, i, l) => l.findIndex(q => q.num === p.num) === i).map(p => `${p.num} ${p.net ? netLeaf(c.name(p.net)) : 'offen'}`).join(', ')}`), plugs.map(f => f.ref))] })
  // Ein Teil mit mehr als zwei Anschlüssen braucht eine eigene Zeile: Als Nachbar eines Bausteins stünden nur die Pins da, die an ihm hängen, Masse und Versorgung fehlten.
  // Gezählt wird, was im Text der Frage steht, nicht was nur zu ihrem Abdruck gehört. Was in keiner Frage vorkommt (etwa die Widerstände an den CC-Leitungen einer USB-Buchse), fiele sonst bei der Prüfung und bei jeder Änderung durch
  const asked = new Set(out.flatMap(b => b.points.filter(p => p.topic !== 'luecken' && p.topic !== 'strom').flatMap(p => { const said = new Set(p.data.join(' ').split(/[^\p{L}\p{N}_-]+/u)); return p.refs.filter(r => said.has(r)) }))), own = new Set([...chips, ...alone, ...shunts, ...clamps, ...caps, ...plugs].map(f => f.ref)), rest = board.footprints.filter(f => !inert(f, c.gnd) && !(f.ref && asked.has(f.ref) && (own.has(f.ref) || new Set(f.pads.filter(isPin).map(p => p.num)).size <= 2))).map(f => ({ f, sign: f.ref ? '' : partLine(f, members) })).sort((a, b) => natural(a.f.ref || '~', b.f.ref || '~') || natural(a.sign, b.sign) || a.f.at.x - b.f.at.x || a.f.at.y - b.f.at.y).map(x => x.f), bare = rest.filter(f => !f.ref)
  const called = (f: Footprint) => f.ref ? val(f) : `Ohne Bezeichner ${bare.indexOf(f) + 1}${f.value ? ` ${f.value}` : ''}${f.dnp ? ' (nicht bestückt)' : ''}`
  /** Zweipoler je Netz, alles andere Pin für Pin mit Typ und Bauform, in Zeilen, die auch ein kleines Modell ganz lesen kann */
  const rows = (f: Footprint): string[] => {
    const where = f.ref ? '' : `bei x ${r2(f.at.x)}, y ${r2(f.at.y)}, `, nets = [...new Set(f.pads.filter(p => p.net && isPin(p)).map(p => p.net))], net = (n: number) => `${c.name(n)}${vt(n) ? ` (${vt(n)})` : ''}`
    if (f.pads.filter(isPin).length <= 2) return [`${called(f)}: ${where}${nets.map(n => `${net(n)}${c.gnd(n) ? '' : `, dort ${peers(n, f)}`}`).join(' | ')}`]
    const pins = f.pads.filter((p, i, l) => isPin(p) && l.findIndex(q => q.num === p.num && q.net === p.net) === i), seen = new Set<number>(), type = [mpnOf(f.props), lcscOf(f.props), `Gehäuse ${f.lib.split(':').pop()}`].filter(Boolean).join(', ')
    const parts: string[] = ['']; for (const t of pins.map(p => { const r = role(f, p), more = p.net && !c.gnd(p.net) && !seen.has(p.net) && pins.length <= 16; seen.add(p.net); return `Pin ${p.num}${r && r !== p.num ? ` ${r}` : ''} ${p.net ? net(p.net) : 'offen'}${more ? `, dort ${peers(p.net, f)}` : ''}` })) { const k = parts.length - 1; if (parts[k] && parts[k].length + t.length > 1000) parts.push(t); else parts[k] += (parts[k] ? ' | ' : '') + t }
    return parts.map((t, i) => `${called(f)}${i ? `, Teil ${i + 1}` : ''}: ${where}${type}, ${t}`)
  }
  if (rest.length) out.push({ id: 'Uebrige', title: `Übrige Teile ${rest.map(f => f.ref || 'ohne Bezeichner').slice(0, 8).join(', ')}${rest.length > 8 ? ' …' : ''}`, points: [point('Uebrige', 'beschaltung', rest.flatMap(rows), rest.filter(f => f.ref).map(f => f.ref), undefined, rest.flatMap(c.nets), [], bare.map(f => partLine(f, members)))] })
  memo.set(board, out); return out
}

/** zu kurz, um etwas zu begründen */
const REASON_MIN = 12
export interface AnswerIn { id: string; verdict: JudgeVerdict; reason: string; source?: string }
/** Urteile eintragen. Wirft mit dem Grund, wenn eines unvollständig ist; dann wird keins übernommen */
export function judge(board: Board, answers: readonly AnswerIn[], by?: string, date = new Date().toISOString()): Board {
  const points = new Map(guidedBlocks(board).flatMap(b => b.points.map(p => [p.id, p] as const))), clean = (t: string | undefined, n: number) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const earlier = new Map(currentJudged(board).map(j => [j.id, j]))
  /** Ein „in Ordnung" löscht ein früheres „Fehler" zum selben Stand nicht, es widerspricht ihm */
  const clash = (id: string, verdict: JudgeVerdict, print: string): Pick<Judged, 'against'> => {
    const j = earlier.get(id); if (!j || verdict === 'Fehler') return {}
    // Nach einer Änderung entlastet nur ein „in Ordnung"; „nicht beurteilbar" lässt den früheren Fund offen
    if (!samePrint(j.print, print)) return verdict === 'nicht beurteilbar' && isBad(j) ? { against: againstOf(j) } : {}
    if (j.against?.changed) return verdict === 'in Ordnung' ? {} : { against: j.against }
    if (j.verdict === 'Fehler' || j.verdict === 'Risiko' && verdict !== 'Risiko') return { against: { verdict: j.verdict, reason: j.reason, ...(j.by ? { by: j.by } : {}) } }
    return j.against ? { against: j.against } : {}
  }
  const fresh = answers.map((a): Judged => {
    const p = points.get(a.id); if (!p) throw new Error(`Die Frage ${a.id} gibt es nicht. Die Kennungen stehen im Block unter id.`)
    if (!VERDICTS.includes(a.verdict)) throw new Error(`${a.id}: verdict muss eines von ${VERDICTS.join(', ')} sein.`)
    const reason = clean(a.reason, 1200), source = clean(a.source, 300); if (reason.length < REASON_MIN) throw new Error(`${a.id}: Eine Begründung gehört dazu (reason): was verglichen wurde und mit welchem Ergebnis.`)
    if (a.verdict !== 'nicht beurteilbar' && !source) throw new Error(`${a.id}: source fehlt. Datenblatt mit Stelle nennen, die Rechnung, oder ehrlich „Fachwissen, nicht nachgeschlagen". Geht nichts davon: verdict „nicht beurteilbar".`)
    return { id: a.id, verdict: a.verdict, reason, ...(source ? { source } : {}), ...(by?.trim() ? { by: /board\s?lab/i.test(by) ? 'verbundene KI' : clean(by, 60) } : {}), date, print: p.print, refs: p.refs, ...clash(a.id, a.verdict, p.print) }
  })
  return succeed(board, fresh)
}

/** Kennung eines frei abgegebenen Funds (review_board, findings): gehört zu keiner Frage, gilt für die Teile an seiner Stelle */
export const FOUND = 'fund.'
interface Spots { c: LimitCtx; on: Map<number, { f: Footprint; num: string }[]>; refs: Map<string, Footprint> }
const spotMemo = new BoardMemo<Spots>()
/** Ändert elektrisch nichts: Prüfpunkte, Löcher, Passermarken */
const PASSIVE = /MOUNT(?:ING)?[-_ ]?HOLE|BEFESTIGUNG|(?:^|[:_ -])HOLE|FIDUCIAL|PASSERMARKE|TEST[-_ ]?(?:POINT|PAD|PUNKT)|PRÜFPUNKT|MESSPUNKT|(?:^|[:_ -])TP\d*(?![A-Z\d])|LOGO/i
/** Entschieden wird nach Anschlüssen, nie nach dem Bezeichner: H heißt in EasyEDA auch eine Stiftleiste, MK ein Mikrofon. Wirkungslos ist, was an höchstens einem Netz liegt und
 *  nach Bauform ein Loch, eine Marke oder ein Prüfpunkt ist oder nur mit einem einzigen Anschluss an Masse liegt */
export const inert = (f: Footprint, gnd: (n: number) => boolean): boolean => {
  if (!oneNet(f)) return false
  const on = f.pads.filter(p => isPin(p) && p.net); if (!on.length || f.role || PASSIVE.test(f.value) || PASSIVE.test(f.lib)) return true
  return gnd(on[0].net) && new Set(f.pads.filter(isPin).map(p => p.num)).size <= 1
}
function spots(board: Board): Spots {
  const had = spotMemo.get(board); if (had) return had
  const c = limitCtx(board), on: Spots['on'] = new Map(), refs: Spots['refs'] = new Map(); for (const f of board.footprints) { if (!f.ref) continue; refs.set(f.ref, f); if (!inert(f, c.gnd)) for (const p of f.pads) if (p.net && isPin(p)) (on.get(p.net) ?? on.set(p.net, []).get(p.net)!).push({ f, num: p.num }) }
  const out = { c, on, refs }; spotMemo.set(board, out); return out
}
const partOf = (f: Footprint) => [f.value, mpnOf(f.props), lcscOf(f.props), f.lib.split(':').pop(), f.dnp ? 'x' : ''].join('|')
/** Stand der Stelle eines Funds: das Teil dort, seine Netze und die Nachbarn daran. Masse und große Netze zählen nur mit ihrer Art und Spannung, sonst machte jeder
 *  Kondensator irgendwo auf der Platine den Fund ungültig. Bezeichner und Netznamen zählen nicht: Nummerieren und Umbenennen ändern nichts an der Schaltung.
 *  lay: Ohne nachgesehenen Ist-Wert kann es um die Lage gehen, dann zählt auch sie. undefined = die Stelle gibt es nicht mehr */
export function findPrint(board: Board, place: string, lay = false): string | undefined {
  const { c, on, refs } = spots(board), text = place.replace(/ \(.*\)$/, ''), i = text.indexOf('.'), f = refs.get(text) ?? (i > 0 ? refs.get(text.slice(0, i)) : undefined), pin = f && text !== f.ref ? text.slice(f.ref.length + 1) : undefined
  const n0 = f ? 0 : board.nets.findIndex((_, k) => k > 0 && c.name(k) === text); if (!f && n0 <= 0 || pin !== undefined && !f!.pads.some(p => p.num === pin)) return undefined
  const net = (n: number): string => {
    if (!n) return 'offen'; if (c.gnd(n)) return 'Masse'
    const v = c.volts.get(n), l = (on.get(n) ?? []).filter(q => q.f !== f), few = new Set(l.map(q => q.f)).size <= PEERS
    return `${v?.min?.toFixed(3) ?? ''}/${v?.v.toFixed(3) ?? ''}/${c.amps(n) ?? ''}:${few ? l.map(q => `${q.num}=${partOf(q.f)}`).sort().join(',') : 'viele'}`
  }
  const pins = f ? f.pads.filter(p => isPin(p) && (pin === undefined || p.num === pin)).map(p => `${p.num}:${net(p.net)}`).sort() : [net(n0)]
  return hash([f ? partOf(f) : 'Netz', ...new Set(pins), ...(lay && f ? [`${f.at.x.toFixed(2)},${f.at.y.toFixed(2)},${f.rot},${f.side}`] : [])].join('\n'))
}
/** Gilt ein Fund noch für das, was jetzt auf der Platine liegt? */
export const findFresh = (board: Board, j: Judged): boolean => { const l = j.lines?.[0]; return !!l && j.print === findPrint(board, l.place ?? '', !j.near && !l.is) }
/** So heißt ein Fund, an dessen Stelle etwas geändert wurde. Er bleibt offen, bis er neu beurteilt oder zurückgenommen ist */
export const MOVED = 'Stelle geändert, neu beurteilen'
export const isBad = (j: Judged): boolean => j.verdict === 'Fehler' || j.verdict === 'Risiko'
/** Abdruck einer Stelle, die es nicht mehr gibt */
export const NO_SPOT = 'weg'
/** Ein Fund, der nach einer Änderung noch nicht entlastet ist, als Vermerk am neuen Urteil */
export const againstOf = (j: Judged): NonNullable<Judged['against']> => j.against?.changed && !isBad(j) ? j.against : { verdict: j.verdict, reason: j.reason, ...(j.by ? { by: j.by } : {}), changed: true, ...(j.lines ? { keys: j.lines.filter(l => l.state === 'Fehler' || l.state === 'Risiko').map(l => l.key), places: j.lines.flatMap(l => (l.state === 'Fehler' || l.state === 'Risiko') && l.place ? [l.place] : []) } : {}) }
/** Abdruck der Stelle eines Urteils auf dieser Platine */
export function spotPrint(board: Board, j: Judged, place = j.lines?.[0]?.place): string {
  return j.id.startsWith(FOUND) ? findPrint(board, place ?? '', !j.near && !j.lines?.[0]?.is) ?? NO_SPOT : pointPrints(board).get(j.id) ?? NO_SPOT
}
const printMemo = new BoardMemo<Map<string, string>>()
const oldMemo = new BoardMemo<Map<string, string>>()
const oldPrints = (board: Board) => oldMemo.get(board) ?? oldMemo.set(board, new Map(guidedBlocks(board).flatMap(b => b.points.map(p => [p.id, p.was ?? p.print] as const))))
const pointPrints = (board: Board) => printMemo.get(board) ?? printMemo.set(board, new Map(guidedBlocks(board).flatMap(b => b.points.map(p => [p.id, p.print] as const))))
/** Alle Fassungen eines Urteils, die jüngste zuerst */
export const versionsOf = (j: Judged): Judged[] => { if (!j.past) return [j]; const { past, ...own } = j; return [own, ...past] }
const PAST_MAX = 30
/** Fassungen (jüngste zuerst) zu einem Eintrag: je Abdruck und Name der Stelle die jüngste, dazu immer der letzte Fehler. War nie etwas beanstandet, reicht das letzte Urteil */
export function joinVersions(list: readonly Judged[]): Judged {
  const head = list[0], bad = list.find(isBad); if (!bad) return head
  const seen = new Set<string>(), keep = list.filter(v => { const k = `${v.print}|${v.lines?.[0]?.place ?? ''}`, first = !seen.has(k); seen.add(k); return first || v === bad }), past = keep.slice(1, PAST_MAX + 1)
  if (bad !== head && !past.includes(bad)) past.push(bad)
  return past.length ? { ...head, past } : head
}
/** Geht es dem Fund um das bestellte Teil selbst? Dann zählt jede Nummer */
const aboutPart = (j: Judged): boolean => { const l = (j.lines ?? []).filter(x => x.state === 'Fehler' || x.state === 'Risiko'), t = `${l.map(x => `${x.text} ${x.why} ${x.should ?? ''} ${x.told ?? ''}`).join(' ')} ${j.reason}`; return /\.typ$/.test(j.id) || l.some(x => x.kind === 'Typ') || /Teilenummer|Bestellnummer|Herstellernummer|LCSC|MPN|Bauform|Gehäuse|Footprint|package|part number/i.test(t) || l.some(x => !x.kind || x.kind === 'Sonstiges') && /Typ(?![a-zäöü])|Bestückung|bestellt/.test(t) }
/** Teile an der Stelle und ihre Nachbarn, denen eine Nummer fehlt */
function bareOf(b: Board, j: Judged): Judged['bare'] {
  const own = new Set(j.refs), near = new Map<number, Footprint[]>(); for (const f of b.footprints) for (const n of new Set(f.pads.map(p => p.net))) if (n) (near.get(n) ?? near.set(n, []).get(n)!).push(f)
  const all = [...new Set([...near.values()].filter(l => l.length <= PEERS * 2 + 1 && l.some(f => own.has(f.ref))).flat().concat(b.footprints.filter(f => own.has(f.ref))))].filter(f => f.ref), l = all.filter(f => !lcscOf(f.props)).map(f => f.ref), m = all.filter(f => !mpnOf(f.props)).map(f => f.ref)
  return l.length || m.length ? { ...(l.length ? { l } : {}), ...(m.length ? { m } : {}) } : undefined
}
/** Dieselbe Platine, wie sie vor dem Nachtragen der Nummern aussah. Eine Nummer, die laut Katalog zu einem anderen Wert oder Gehäuse gehört, bleibt stehen */
function beforeNumbers(b: Board, j: Pick<Judged, 'bare'>): Board | undefined {
  const l = new Set(j.bare?.l), m = new Set(j.bare?.m); let hit = false
  const footprints = b.footprints.map(f => {
    const a = l.has(f.ref) && !!lcscOf(f.props), c = m.has(f.ref) && !!mpnOf(f.props); if (!a && !c) return f
    const note = catalogNote(f); if (note && checkOrderedPart(undefined, f, note).issues.some(i => i.level === 'stop' || i.kind === 'value' || i.kind === 'mpn')) return f
    hit = true; return { ...f, props: Object.fromEntries(Object.entries(f.props).filter(([k]) => !(a && LCSC_KEY.test(k.trim()) || c && MPN_KEY.test(k.trim())))) }
  })
  return hit ? { ...b, footprints } : undefined
}
/** Neue Urteile eintragen; die früheren zu anderen Ständen bleiben dabei */
export function succeed(board: Board, fresh: readonly Judged[]): Board {
  const out = new Map((board.judged ?? []).map(j => [j.id, j]))
  for (const n of fresh) { const old = out.get(n.id), bad = old && !isBad(n) && versionsOf(old).find(isBad), bare = !isBad(n) && !/\.typ$/.test(n.id) && !(bad && aboutPart(bad)) ? bareOf(board, n) : undefined, j = bare ? { ...n, bare } : n; out.set(j.id, old ? joinVersions([{ ...j, date: old.date > j.date ? old.date : j.date }, ...versionsOf(old)]) : j) }
  return { ...board, judged: [...out.values()] }
}
/** Nach dem Umnummerieren (to trägt schon die neuen Namen): Was vorher galt, gilt weiter. An der Schaltung hat sich nichts geändert, nur die Bezeichner im Abdruck */
export function restamp(from: Board, to: Board, name: (t: string) => string): Board {
  if (!to.judged?.some(j => !j.id.startsWith(FOUND))) return to
  const now = new Map<string, string>(); for (const [id, print] of pointPrints(from)) now.set(name(id), print)
  const one = (v: Judged): Judged => { const old = now.get(v.id), next = pointPrints(to).get(v.id); return v.id.startsWith(FOUND) || !old || !next || !samePrint(v.print, old) ? v : { ...v, print: next } }
  return { ...to, judged: to.judged.map(j => ({ ...one(j), ...(j.past ? { past: j.past.map(one) } : {}) })) }
}
const currentMemo = new BoardMemo<Judged[]>()
/** Die Urteile, wie sie für den jetzigen Stand gelten: das jüngste, das an genau diesem Abdruck abgegeben ist, sonst der letzte Fehler. So kommt ein Fund
 *  zurück, wenn der Fehler zurückkommt, egal auf welchem Weg, und eine Rücknahme gilt nur für den Stand, an dem sie erklärt wurde */
export function currentJudged(board: Board): Judged[] {
  const had = currentMemo.get(board); if (had) return had
  // Für die Fragen ein gemeinsamer Stand ohne nachgetragene Nummern: Je Frage einer wäre auf großen Platinen zu langsam
  const asked = (board.judged ?? []).filter(j => !j.id.startsWith(FOUND)).flatMap(versionsOf), each = (k: 'l' | 'm') => [...new Set(asked.flatMap(v => v.bare?.[k] ?? []))]; let shared: Board | undefined | null = null
  const plain = () => shared === null ? shared = beforeNumbers(board, { bare: { l: each('l'), m: each('m') } }) : shared
  return currentMemo.set(board, (board.judged ?? []).map(j => {
    // Ein Urteil aus 0.24 oder früher trägt den alten Abdruck
    const up = (v: Judged): Judged => { const old = v.id.startsWith(FOUND) ? undefined : oldPrints(board).get(v.id); return old && samePrint(v.print, old) ? { ...v, print: spotPrint(board, v) } : v }
    if (!j.past?.length && !j.bare) return up(j)
    const all = versionsOf(j).map(up), places = [...new Set(all.flatMap(v => v.lines?.[0]?.place ?? []))]
    for (const v of all) {
      // Nur eine Nummer nachgetragen: Die Entlastung gilt weiter
      if (!v.id.startsWith(FOUND) && samePrint(v.print, spotPrint(board, v))) return v
      const was = !isBad(v) && v.bare ? v.id.startsWith(FOUND) ? beforeNumbers(board, v) : plain() : undefined; if (was && samePrint(v.print, spotPrint(was, v))) return { ...v, print: spotPrint(board, v) }
      if (!v.id.startsWith(FOUND)) continue
      const own = spotPrint(board, v); if (own !== NO_SPOT) { if (own === v.print) return v; continue }
      // Unter diesem Namen gibt es die Stelle hier nicht: Vor oder nach einer Umnummerierung heißt sie anders
      const other = places.find(p => spotPrint(board, v, p) !== NO_SPOT); if (other === undefined ? v.print === NO_SPOT : spotPrint(board, v, other) === v.print) return other === undefined ? v : { ...v, refs: all.find(x => x.lines?.[0]?.place === other)!.refs, lines: v.lines!.map(l => ({ ...l, place: other })) }
    }
    return all.find(isBad) ?? all[0]
  }))
}
/** Gilt das Urteil noch? Bei Lücken dürfen welche wegfallen, aber keine dazukommen */
export function samePrint(judged: string, now: string): boolean {
  if (judged === now) return true
  const [a, old] = judged.split(';'), [b, cur] = now.split(';'); if (a !== b || !old || !cur) return false
  const had = new Set(old.match(new RegExp(`.{${MARK}}`, 'g'))); return (cur.match(new RegExp(`.{${MARK}}`, 'g')) ?? []).every(m => had.has(m))
}
export interface GuidedState { total: number; /** beurteilt und noch gültig */ done: Judged[]; /** Kennungen ohne gültiges Urteil */ open: string[]; /** beurteilt, aber seitdem geändert */ stale: Judged[]; faults: Judged[]; risks: Judged[]; unclear: Judged[]; /** Urteile, die einem früheren „Fehler" oder „Risiko" widersprechen */ split: Judged[]; /** frei abgegebene Funde, die noch gelten */ finds: Judged[]; /** Fehler und Risiken, deren Stelle seitdem geändert ist: bleiben offen, bis sie neu beurteilt oder zurückgenommen sind */ gone: Judged[]; /** zurückgenommene freie Funde */ back: Judged[] }
export function guidedState(board: Board): GuidedState {
  const pts = guidedBlocks(board).flatMap(b => b.points), judged = currentJudged(board), by = new Map(judged.map(a => [a.id, a])), done: Judged[] = [], stale: Judged[] = [], open: string[] = []
  for (const p of pts) { const a = by.get(p.id); if (a && samePrint(a.print, p.print) && !a.part) done.push(a); else { open.push(p.id); if (a && !samePrint(a.print, p.print)) stale.push(a) } }
  const bad = (v?: JudgeVerdict) => v === 'Fehler' || v === 'Risiko', own = judged.filter(a => a.id.startsWith(FOUND)), finds = own.filter(a => bad(a.verdict) && findFresh(board, a)), half = judged.filter(a => a.part && bad(a.verdict) && pts.some(p => p.id === a.id && samePrint(a.print, p.print))), all = [...done, ...half, ...finds], known = new Set(pts.map(p => p.id))
  // Auch ein Urteil aus der Schrittfolge verschwindet nicht, nur weil sein Teil geändert, entfernt oder erst zur Hälfte neu beurteilt ist
  const old = judged.flatMap((a): Judged[] => a.id.startsWith(FOUND) ? [] : bad(a.verdict) && (stale.includes(a) || !known.has(a.id)) ? [a] : a.against?.changed && bad(a.against.verdict) ? [{ ...a, verdict: a.against.verdict, reason: a.against.reason }] : [])
  return { total: pts.length, finds, gone: [...own.filter(a => bad(a.verdict) && !finds.includes(a)), ...old], back: own.filter(a => !bad(a.verdict)), done, open, stale, faults: all.filter(a => a.verdict === 'Fehler'), risks: all.filter(a => a.verdict === 'Risiko'), unclear: done.filter(a => a.verdict === 'nicht beurteilbar'), split: done.filter(a => a.against && !a.against.changed) }
}
/** Vorsatz, der ein fremdes Urteil von den eigenen Befunden trennt */
export const JUDGED_BY = 'Von der KI beurteilt, nicht von BoardLab geprüft'
/** Der Schluss sagt, wie der Punkt zu schließen ist */
export const goneText = (a: Judged): string => `${JUDGED_BY}: ${a.id} – ${MOVED} (war ${a.verdict}): ${a.reason}`
export const judgedText = (a: Judged): string => `${JUDGED_BY}: ${a.id} – ${a.verdict}: ${a.reason}${a.source ? ` (${a.source})` : ''}`
/** Für Urteil und Freigabe: Fehler und Risiken der KI, dazu die Lücke */
/** Was Arbeit macht, steht oben */
const ORDER: JudgeVerdict[] = ['Fehler', 'Risiko', 'nicht beurteilbar', 'in Ordnung']
export function guidedRelease(board: Board): { risks: string[]; /** Hingenommen gilt ein Punkt nur für diesen Stand seiner Stelle */ marks: Record<string, Record<string, number>>; gap: string[]; judged: string[] } {
  // Ohne ein einziges Urteil muss niemand die Blöcke rechnen: Die Lücke steht fest
  if (!board.judged?.length) return { risks: [], marks: {}, judged: [], gap: ['Geführter Prüfdurchgang: Noch niemand hat Typen, Beschaltung und Werte gegen die Datenblätter gehalten (review_board, mit einer verbundenen KI)'] }
  const s = guidedState(board), rest = [...(s.open.length ? [`${s.open.length} offen${s.stale.length ? `, davon ${s.stale.length} seit dem Urteil geändert` : ''}`] : []), ...(s.unclear.length ? [`${s.unclear.length} nicht beurteilbar`] : [])]
  const at = (a: Judged) => ({ [`Stand ${hash(spotPrint(board, a).split(';')[0])}`]: 1 }), marks: Record<string, Record<string, number>> = {}, mark = (a: Judged, t: string) => { marks[t] = { ...marks[t], ...at(a) }; return t }
  const torn = s.split.filter(a => a.verdict === 'in Ordnung' || a.verdict === 'nicht beurteilbar').map(a => mark(a, `${JUDGED_BY}: ${a.id} – Widerspruch: zuerst ${a.against!.verdict} (${a.against!.by ?? 'ohne Name'}): ${a.against!.reason}; danach ${a.verdict} (${a.by ?? 'ohne Name'}): ${a.reason}${a.source ? ` (${a.source})` : ''}. Der Nutzer entscheidet`))
  return { marks, risks: [...[...s.faults, ...s.risks].map(a => mark(a, judgedText(a))), ...s.gone.map(a => mark(a, goneText(a))), ...torn], judged: [...s.done, ...s.finds, ...s.back].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict)).map(a => `${a.id} – ${a.lines?.[0]?.withdrawn && a.id.startsWith(FOUND) ? 'zurückgenommen' : a.verdict}: ${a.reason}${a.source ? ` (${a.source})` : ''}${a.by ? ` [${a.by}]` : ''}`), gap: [`Geführter Prüfdurchgang: ${s.done.length && s.unclear.length === s.done.length ? 'Nichts beurteilt, die KI hat nur mit „unklar" geantwortet. ' : ''}${s.done.length - s.unclear.length} von ${s.total} Fragen von der KI beurteilt${rest.length ? `, ${rest.join(', ')}` : ''}. Das ist das Urteil der KI, keine Prüfung durch BoardLab`] }
}

function sanitizeLine(raw: unknown): JudgedLine[] {
  const o = (raw ?? {}) as Record<string, unknown>, s = (k: string, n: number) => typeof o[k] === 'string' ? { [k]: (o[k] as string).slice(0, n) } : {}, f = (k: string) => o[k] === true ? { [k]: true } : {}
  if (typeof o.key !== 'string' || typeof o.why !== 'string' || !LINE_STATES.includes(o.state as LineState)) return []
  const earlier = Array.isArray(o.earlier) ? o.earlier.flatMap(x => x && LINE_STATES.includes(x.state) && typeof x.text === 'string' ? [{ state: x.state as LineState, text: x.text.slice(0, 2100) as string }] : []).slice(-5) : []
  return [{ text: '', ...s('key', 120), ...s('text', 400), state: o.state, ...s('why', 2100), ...s('source', 300), ...s('kind', 20), ...s('place', 100), ...s('is', 300), ...s('told', 200), ...s('should', 200), ...s('limit', 120), ...s('calc', 300), ...f('twice'), ...f('unanswered'), ...f('withdrawn'), ...f('refused'), ...f('doubt'), ...(Array.isArray(o.cites) ? { cites: o.cites.filter(x => typeof x === 'string').slice(0, 4).map(x => (x as string).slice(0, 300)) } : {}), ...(earlier.length ? { earlier } : {}) } as unknown as JudgedLine]
}
/** Urteile aus einem geladenen Projekt: Unlesbares fällt weg */
export function sanitizeJudged(raw: unknown): Judged[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const s = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : '', strs = (v: unknown, n: number) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, n).map(x => x.slice(0, 200)) : undefined
  const one = (x: unknown, deep = false): Judged[] => {
    const o = (x ?? {}) as Partial<Judged>; if (!s(o.id, 80) || !VERDICTS.includes(o.verdict as JudgeVerdict) || !s(o.reason, 1200).trim() || !s(o.print, PRINT_MAX)) return []
    return [{ id: s(o.id, 80), verdict: o.verdict as JudgeVerdict, reason: s(o.reason, 1200), ...(s(o.source, 300) ? { source: s(o.source, 300) } : {}), ...(s(o.by, 60) ? { by: s(o.by, 60) } : {}), ...(VERDICTS.includes(o.against?.verdict as JudgeVerdict) && s(o.against?.reason, 1200) ? { against: { verdict: o.against!.verdict, reason: s(o.against!.reason, 1200), ...(s(o.against!.by, 60) ? { by: s(o.against!.by, 60) } : {}), ...(o.against!.changed === true ? { changed: true as const } : {}), ...(strs(o.against!.keys, 400) ? { keys: strs(o.against!.keys, 400) } : {}), ...(strs(o.against!.places, 400) ? { places: strs(o.against!.places, 400) } : {}) } } : {}), date: s(o.date, 40), print: s(o.print, PRINT_MAX), refs: Array.isArray(o.refs) ? o.refs.filter((r): r is string => typeof r === 'string').slice(0, 400) : [], ...(Array.isArray(o.lines) ? { lines: o.lines.slice(0, 400).flatMap(sanitizeLine) } : {}), ...(o.part === true ? { part: true } : {}), ...(o.near === true ? { near: true as const } : {}), ...(o.bare && typeof o.bare === 'object' ? { bare: { ...(strs(o.bare.l, 400) ? { l: strs(o.bare.l, 400) } : {}), ...(strs(o.bare.m, 400) ? { m: strs(o.bare.m, 400) } : {}) } } : {}), ...(!deep && Array.isArray(o.past) ? ((p: Judged[]) => p.length ? { past: p } : {})(o.past.slice(0, PAST_MAX + 1).flatMap(p => one(p, true)).filter(p => p.id === s(o.id, 80))) : {}) }]
  }, out = raw.flatMap(x => one(x))
  return out.length ? out : undefined
}
