// Mehrere Netze in einer sinnvollen Reihenfolge verlegen – so, wie man es von Hand macht:
// 0. verschränkte Pads (USB-C D+/D−): bleibt dort etwas offen, zusätzlich mit Stichleitung und Via aus der Reihe versuchen,
// 1. breite Leistungsnetze zuerst (nur in voller Breite; schmale Abzweige kommen später),
// 2. Pads von Netzen mit eigener Fläche (Masse) über kurze Stichleitung und Via an die Fläche anbinden,
// 3. die übrigen Netze, schmal genug für Feinraster-Pads,
// 4. Flächen füllen, abgetrennte Flächenstücke über Vias an die Fläche der anderen Lage anbinden, Reste verlegen.
// Netze mit Fläche sind immer dabei: Jede neue Bahn schneidet in ihre Flächen, auch wenn vorher nichts offen war.
// Bleibt etwas offen, rücken die betroffenen Netze nach vorn und alles wird neu verlegt; behalten wird der beste Durchgang.
import type { Board } from '../model'
import { checkLayout } from './copper'
import { autoRouteNet, dropUnusedBones, escapeInterleaved, fanoutPads, stitchIslands, type AutoRouteOptions, type AutoRouteResult } from './pathfind'
import { refillZones } from './pour'
import { neckSegments } from '../drc'
import { padOutline, pointInPoly } from '../geom'
import { neaten } from './route/neat'
import { blunt } from './route/blunt'
import { forRouting, netRules, rulesOf, skewLimit } from '../rules'
import { usualWidth } from './edit'
import { routeNegotiated } from './route/engine'
import { dropBad, pruneLoose } from './route/tidy'
import { Effort } from './route/effort'
import { direct, pairsOf } from '../quality/common'
import { routeMetrics } from '../quality/routeMetrics'
import { thinTracks } from './route/pinch'
import { untangle } from './route/untangle'
import { mendPairs } from './route/mend'
import { relieve } from './route/relief'
import { loadVias, solidLoads } from './route/loadVias'
import { viaClusters } from './route/viaCluster'
import { stitchGround } from './route/stitch'
import { fence, rfNets } from './route/rf'
import { feedPours } from './route/feed'
import { strengthenVias } from './route/viaPair'
import { usbFeed } from './route/usbFeed'
import { addTrunks, TRUNK } from './route/trunk'
import { lockPlanes } from './route/planes'
import { lengthReport } from './lengths'
import { kindOfPair } from './pairKinds'

/** Router ohne Angabe. Umgebungsvariable BOARDLAB_ROUTER=alt|neu nur für Messungen und Tests. */
const engine = (): 'neu' | 'alt' => typeof process !== 'undefined' && process.env?.BOARDLAB_ROUTER === 'alt' ? 'alt' : 'neu'

export interface RouteAllOptions {
  /** Breite je Netz (mm) */
  width: (net: number) => number
  via: { d: number; drill: number }
  /** Via je Netz (Netze mit Stromangabe bekommen ein Via, das den Strom trägt); ohne Angabe gilt via */
  viaFor?: (net: number) => { d: number; drill: number } | undefined
  /** Netze, deren Strom auch das größte Via nicht trägt: erst ohne Lagenwechsel verlegen, nur der Rest bekommt Vias */
  layerFirst?: (net: number) => boolean
  /** so oft höchstens neu verlegen, wenn etwas offen bleibt (Standard 3) */
  passes?: number
  /** nur diese Netze (Standard: alle mit offenen Verbindungen) */
  nets?: number[]
  /** ab dieser Breite gilt ein Netz als Leistungsnetz (Standard 0,8 mm) */
  powerWidth?: number
  /** Reihenfolge zum Anfangen (Schritte wie in RouteAllResult.order) */
  order?: string[]
  onPass?: (pass: number, open: number) => void
  /** Fortschritt vor jedem Schritt (Netz, Anbinden, Füllen) und am Ende mit done = total */
  onProgress?: (p: RouteProgress) => void
  /** Rohstand nach jedem Schritt, nur zum Zusehen: Flächen sind noch nicht neu gefüllt, der Durchgang muss nicht der beste sein */
  onBoard?: (b: Board) => void
  /** zwischen den Schritten abgefragt: true = aufhören und das bis dahin Verlegte zurückgeben (stopped) */
  shouldStop?: () => boolean
  /** nur ein Durchgang, ohne Nachbessern, wenn danach etwas offen ist: zum Vergleich mehrerer Anordnungen unter Zeitdruck */
  quick?: boolean
  /** vom Nutzer abgebrochen: sofort zurück, die Platine bleibt unverändert */
  cancelled?: () => boolean
  /** 'neu': verhandelnder Router (route/engine.ts), der bisherige springt nur für Reste ein und als Gegenprobe; 'alt': nur der bisherige */
  engine?: 'neu' | 'alt'
  /** Zeit, die ein ganzer Aufruf dauern darf (ms, Standard 50 s) – der verhandelnde Router teilt sie sich mit dem Rückfall */
  budget?: number
  /** Rechenaufwand, Standard WORK: begrenzt den Lauf unabhängig davon, wie schnell oder ausgelastet der Rechner ist */
  work?: number
  /** nach jedem Durchgang, der besser ist als die bisherigen: so sähe das Ergebnis bei einem Stopp jetzt aus */
  onSnapshot?: (r: RouteAllResult) => void
}
export interface RouteAllResult { board: Board; open: number; passes: number; fanout: number; ms: number; /** Rechenaufwand (route/effort.ts) */ work?: number; /** Reihenfolge des besten Durchgangs: Netzname, '#fan' = Anbinden, 'NAME~' = schmaler Rest eines Leistungsnetzes */ order: string[]; /** vorzeitig gestoppt (shouldStop): Zwischenstand */ stopped?: boolean; /** etwas blieb offen, und diese Masseebenen waren gesperrt (route/planes.ts) */ closed?: string[] }
/** Fortschritt beim Verlegen. done/total zählen Schritte über alle Durchgänge; total wächst, wenn ein Durchgang dazukommt. */
export interface RouteProgress {
  done: number; total: number
  /** laufender Durchgang (ab 1) und geplante Durchgänge */
  pass: number; passes: number
  /** gerade bearbeitet: Netzname oder Arbeitsschritt */
  step: string
  /** offene Verbindungen im besten Durchgang bisher, -1 = noch keiner fertig */
  open: number
}

/** Ein Netz mit dem Standardabstand verlegen; was dann noch offen ist, mit dem Mindestabstand der Regeln. */
function routeOne(b: Board, n: number, o: AutoRouteOptions): AutoRouteResult {
  const soft = forRouting(b)
  if (soft === b) return autoRouteNet(b, n, o)
  const r = autoRouteNet(soft, n, o), back = { ...r.board, rules: b.rules }
  if (!r.open) return { ...r, board: r.board === soft ? b : back }
  const r2 = autoRouteNet(r.board === soft ? b : back, n, o)
  return { ...r2, routed: r.routed + r2.routed, vias: r.vias + r2.vias, tracks: r.tracks + r2.tracks, ms: r.ms + r2.ms }
}
/** Pads anbinden mit Standardabstand, die übrigen mit dem Mindestabstand */
function fanout(b: Board, n: number, o: Parameters<typeof fanoutPads>[2]): ReturnType<typeof fanoutPads> {
  const soft = forRouting(b)
  if (soft === b) return fanoutPads(b, n, o)
  const r = fanoutPads(soft, n, o), back = r.board === soft ? b : { ...r.board, rules: b.rules }
  if (!r.failed.length) return { ...r, board: back }
  const r2 = fanoutPads(back, n, o)
  return { ...r2, added: r.added + r2.added }
}

/** Rechenaufwand je Aufruf (besuchte Zustände der Wegsuche, siehe route/effort.ts) */
export const WORK = 2.4e8
/** Aufwand für diese Platine: ab etwa 1000 Anschlüssen reichte der feste Wert oft nur für einen Versuch, darum wächst er mit (bis 2,5-fach, geschätzt) */
export const workFor = (b: Board) => WORK * Math.min(2.5, Math.max(1, b.footprints.reduce((s, f) => s + f.pads.filter(p => p.net > 0).length, 0) / 1000))
/** Schnelle Paare, die beim Verlegen auseinandergerissen wurden: Der Längenunterschied ist weit über dem Erlaubten und mit Mäandern kaum zu retten (3 mm: Richtwert) */
export function tornPairs(b: Board, only?: ReadonlySet<number>): number {
  // jede Leitung an ihrer eigenen Koaxbuchse: Den Abstand gibt die Anordnung vor
  let coax: Set<string> | undefined
  const l = pairsOf(b).filter(x => !kindOfPair(x.pair)?.slow && (!only || only.has(x.p) && only.has(x.n)) && !(coax ??= new Set(routeMetrics(b).pairs.flatMap(p => p.apart ? [p.name] : []))).has(x.pair.name)); if (!l.length) return 0
  return lengthReport(b, { ...rulesOf(b), lengthGroups: [], diffPairs: l.map(x => x.pair) }).pairs.filter(p => p.p && p.n && p.p.state !== 'open' && p.n.state !== 'open' && p.skew > Math.max(3, 4 * skewLimit(p.pair)) + Math.abs(direct(b, p.p.net) - direct(b, p.n.net))).length
}
/** Mängel der Führung als Zahl (kleiner ist besser): Umweg, Vias und Knicke je Verbindung, lange Schrägen, lose Enden, Bahnen unter und zwischen Teilen */
function routeCost(b: Board): number {
  const m = routeMetrics(b), v = (x: { value: number | null }) => x.value ?? 0
  return 50 * v(m.detour) + 10 * v(m.vias) + 3 * v(m.bends) + v(m.longDiag) + 3 * v(m.looseEnds) + v(m.under) + 2 * v(m.between) + 2 * v(m.underPower)
}
/** Höchstens dieser Anteil des Aufwands für das Nachbessern der Paare */
const MEND = 0.07
const CANCEL = Symbol('Abbruch')
export function routeAll(board: Board, o: RouteAllOptions): RouteAllResult {
  // Auch Versorgungsebenen bleiben zunächst frei; hinein geht nur, was sonst offen bliebe
  const strict = held(board, o, !o.quick); if (!strict.r.open || strict.r.stopped || o.quick || lockPlanes(strict.r.board).cuts === strict.cuts) return strict.r
  const { r } = held(strict.r.board, o, false); if (r.open >= strict.r.open) return strict.r
  return { ...r, passes: strict.r.passes + r.passes, fanout: strict.r.fanout + r.fanout, ms: strict.r.ms + r.ms, work: (strict.r.work ?? 0) + (r.work ?? 0) }
}
/** Verlegen mit gesperrten Ebenen (route/planes.ts); nach außen gehen nur Platinen ohne die Sperre */
function held(board: Board, o: RouteAllOptions, supply: boolean): { r: RouteAllResult; cuts: number } {
  const lock = lockPlanes(board, supply); if (!lock.cuts) return { r: routeFree(board, o), cuts: 0 }
  const free = (r: RouteAllResult): RouteAllResult => ({ ...r, board: lock.unlock(r.board), ...(r.open && lock.ground.length ? { closed: lock.ground } : {}) })
  return { r: free(routeFree(lock.board, { ...o, onBoard: o.onBoard && (b => o.onBoard!(lock.unlock(b))), onSnapshot: o.onSnapshot && (r => o.onSnapshot!(free(r))) })), cuts: lock.cuts }
}
function routeFree(board: Board, o: RouteAllOptions): RouteAllResult {
  if (!o.cancelled) return routeBest(board, o)
  // Abbruch durch den Nutzer: sofort hinaus, ohne den Zwischenstand noch aufzuräumen – die Platine bleibt, wie sie war
  const t0 = Date.now(), stop = o.shouldStop, off = o.cancelled
  try { return routeBest(board, { ...o, shouldStop: () => { if (off()) throw CANCEL; return !!stop?.() } }) } catch (e) {
    if (e !== CANCEL) throw e
    return { board, open: checkLayout(board).airwires.filter(a => !o.nets || o.nets.includes(a.net)).length, passes: 0, fanout: 0, ms: Date.now() - t0, order: [], stopped: true }
  }
}
/** Nennt die Datei einen eigenen Verlegeabstand (EasyEDA: Bahn neben Via mehr als Bahn neben Bahn), gilt er für alles neue Kupfer; nur was so keinen Weg findet, wird mit dem Mindestabstand verlegt. */
function routeBest(board: Board, o: RouteAllOptions): RouteAllResult {
  const given = board.rules?.origin && (board.rules.clearanceStd || board.rules.edgeStd) ? forRouting(board) : board
  if (given === board) return routeWith(board, o)
  const back = (r: RouteAllResult): RouteAllResult => ({ ...r, board: r.board === given ? board : { ...r.board, rules: board.rules } })
  const r = back(routeWith(given, o)); if (!r.open || r.stopped) return r
  const x = routeWith(r.board, o)
  return x.open < r.open ? { ...x, passes: r.passes + x.passes, fanout: r.fanout + x.fanout, ms: r.ms + x.ms, work: (r.work ?? 0) + (x.work ?? 0) } : r
}
/** Frisch platziert: noch kein Kupfer – oder nur einzelne Bahnen und Vias vorab von Hand (Hauptstrom, schnelle Leitungen, Wärme-Vias), die meisten Netze offen */
export function unrouted(board: Board): boolean {
  const vias = board.vias.filter(v => !v.stitch), tracks = board.tracks.filter(t => board.copperLayers.includes(t.layer)); if (!vias.length && !tracks.length) return true
  const poured = new Set((board.pours ?? []).filter(p => !p.firm).map(p => p.net))
  // Flächennetz: angebunden ist es, wenn an der Hälfte seiner SMD-Pads eine Bahn oder ein Via sitzt. Wärme-Vias in einem Kühlpad allein machen es nicht aus
  const own = [...vias.map(v => ({ net: v.net, at: [v.at], layer: '' })), ...tracks.map(t => ({ net: t.net, at: [t.a, t.b], layer: t.layer }))].filter(x => poured.has(x.net))
  // Durchsteckpads hängen von selbst an der Fläche: Ohne ein einziges SMD-Pad sagt ein Via dazu nichts
  if (own.length) { const smd = board.footprints.flatMap(f => f.pads.filter(p => p.type === 'smd' && poured.has(p.net))); if (smd.length && smd.filter(p => { const o = padOutline(p); return own.some(x => x.net === p.net && (!x.layer || p.layers.includes(x.layer)) && x.at.some(q => pointInPoly(q.x, q.y, o))) }).length >= smd.length / 2) return false }
  const pads = new Map<number, number>(); for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && !poured.has(p.net)) pads.set(p.net, (pads.get(p.net) ?? 0) + 1)
  const all = [...pads].filter(([, k]) => k > 1).length, open = new Set(checkLayout(board).airwires.map(a => a.net).filter(n => !poured.has(n))).size
  return open > all / 2
}
function routeWith(board: Board, o: RouteAllOptions): RouteAllResult {
  if ((o.engine ?? engine()) !== 'neu') return routeCore(board, o, new Effort(0))
  const t0 = Date.now(), effort = new Effort(o.work ?? workFor(board)), fresh = unrouted(board)
  let r = routeCore(board, { ...o, engine: 'neu' }, effort)
  // letzte Sicherung: neues Kupfer, das den Abstand verletzt, bleibt offen statt als Fehler liegen
  const t1 = new Set(board.tracks), v1 = new Set(board.vias), d = dropBad(r.board, new Set(r.board.tracks.filter(t => !t1.has(t))), new Set(r.board.vias.filter(v => !v1.has(v))))
  if (d.nets.length) { const x = refillZones(d.board).board; r = { ...r, board: x, open: Math.max(r.open, checkLayout(x).airwires.filter(a => !o.nets || o.nets.includes(a.net)).length) } }
  // Versorgung mit hohem Strom, die an Engstellen schmaler wurde: Fläche in Sollbreite dazu; frisch verlegte Platine: Masseflächen zum Schluss nähen
  const old = new Set(board.tracks), trunks = (x: Board, plate = false) => addTrunks(x, old, o.width, n => o.viaFor?.(n) ?? o.via, plate)
  if (!r.stopped && fresh && !o.nets) {
    const poured = new Set((board.pours ?? []).map(p => p.net)), pairs = new Set(pairsOf(r.board).flatMap(x => [x.p, x.n])), nr = netRules(r.board), lo = rulesOf(r.board).trackWidth
    const x = relieve(r.board, { tracks: old, vias: v1 }, o.width, n => !poured.has(n) && !pairs.has(n) && o.width(n) <= TRUNK, x => trunks(x), (y, nets) => { const q = routeNegotiated(y, { nets, width: o.width, minWidth: n => Math.min(nr[n]?.trackWidth ?? lo, TRUNK), via: o.via, viaFor: o.viaFor, work: 4e6, effort, pairs: false, planes: [], shouldStop: o.shouldStop }).board, f = new Set(y.tracks), fv = new Set(y.vias); return refillZones(dropBad(q, new Set(q.tracks.filter(t => !f.has(t))), new Set(q.vias.filter(v => !fv.has(v)))).board).board })
    if (x !== r.board) r = { ...r, board: x }
  }
  let b = trunks(r.board, true)
  if (!r.stopped) b = viaClusters(b, new Set((b.pours ?? []).filter(p => !p.firm).map(p => p.net)))
  if (fresh && !o.nets && !r.stopped) b = stitchGround(loadVias(solidLoads(b, o.width), new Set((board.pours ?? []).filter(p => !p.firm).map(p => p.net)), o.width, o.via), o.via)
  if (!r.stopped && b !== board) {
    b = feedPours(b, o.nets ? new Set(o.nets) : null, o.width, o.via)
    // Zaun nur um Antennenleitungen, die eben verlegt wurden
    if (b.pours?.length) { const rf = rfNets(b), fresh = new Set(b.tracks.filter(t => !old.has(t) && rf.has(t.net)).map(t => t.net)); if (fresh.size) b = fence(b, fresh, o.via) }
  }
  if (!r.stopped) b = strengthenVias(b, o.nets && new Set(o.nets))
  // zum Schluss glätten: Pads durch die Mitte verlassen, kein Versatz unter Bahnbreite; Netze mit Leistungsfläche folgen ihrer Fläche
  if (!r.stopped) { const firm = new Set((b.pours ?? []).filter(p => p.firm).map(p => p.net)), may = new Set(b.tracks.filter(t => !old.has(t))), was = b; let wires = -1
    for (const eachNet of [false, true]) { const n = neaten(was, may, firm, eachNet), x = blunt(n, new Set(n.tracks.filter(t => !old.has(t))), firm); if (x === was) break; const y = refillZones(x).board; if (wires < 0) wires = checkLayout(was).airwires.length; if (checkLayout(y).airwires.length <= wires) { b = y; break } } }
  // Zusammengelegte Bahnen können ein kurzes Ende übrig lassen, das nirgends mehr hinführt
  if (!r.stopped && b !== board) { const q = pruneLoose(b, new Set(b.tracks.filter(t => !old.has(t)).map(t => t.net))), left = new Set(q.tracks), now = new Set(b.tracks)
    if (q !== b && [...old].every(t => !now.has(t) || left.has(t))) { const y = refillZones(q).board; if (checkLayout(y).airwires.length <= checkLayout(b).airwires.length) b = y } }
  return { ...r, board: b, work: effort.used, ms: Date.now() - t0 }
}
function routeCore(board: Board, o: RouteAllOptions, effort: Effort): RouteAllResult {
  const routeNet = (b: Board, n: number, q: AutoRouteOptions) => routeOne(b, n, { ...q, stop: o.shouldStop })
  const t0 = Date.now()
  const open0 = checkLayout(board).airwires
  const targets = [...new Set(o.nets ?? open0.map(a => a.net))].filter(n => n > 0)
  // Netze mit gegossener Fläche gehören immer dazu, sobald etwas verlegt wird: Vor dem Verlegen verbindet die noch ungeteilte
  // Fläche oft alle Pads (keine Luftlinie), aber jede neue Bahn schneidet hinein – nach dem Neufüllen zerfiele sie in
  // Inseln mit einzelnen Pads, die nichts mehr anbindet. Mit nets (Auswahl) oder auf einer schon verlegten Platine werden
  // sie nur nachgebessert, wo das Verlegen sie aufgebrochen hat (siehe guard).
  const pourNets = [...new Set((board.pours ?? []).filter(p => p.net > 0 && p.outline.length >= 3).map(p => p.net))]
  // Anbinden aller Pads (Stichleitung und Via je Pad) nur auf einer frisch platzierten Platine (noch keine Bahn, kein Via –
  // z. B. nach build_design oder auto_place). Ist schon verlegt, bleibt eine vorher verbundene Fläche, wie sie ist: Sie wird
  // nur nachgebessert, wo das Verlegen sie aufbricht – sonst bekäme ein fertiges Masse-Pad ungefragt Via und Stichleitung.
  // Scheitert das Nachbessern, wird das Netz ab dem nächsten Durchgang doch zuerst angebunden (siehe promoted).
  // (Verbindungs-Vias einer Leistungsfläche setzt schon die Platzierung – sie zählen nicht als „verlegt")
  const fresh = unrouted(board)
  const nets = targets.length && !o.nets && fresh ? [...new Set([...targets, ...pourNets])] : targets
  const guard = targets.length ? pourNets.filter(n => !nets.includes(n)) : []
  // Leistungsflächen (firm) liegen nur dort, wo der Strom fließt: Ihre übrigen Pads (Abgriffe) bekommen Leiterbahnen wie
  // jedes andere Netz – kein Via je Pad zu einer Fläche, die es dort gar nicht gibt
  // (ein Netz mit Leistungsfläche UND gewöhnlicher Fläche – Masse beim Leistungsteil – bleibt ein Flächennetz)
  const softNets = new Set((board.pours ?? []).filter(p => !p.firm).map(p => p.net))
  const firmNets = new Set((board.pours ?? []).filter(p => p.firm && !softNets.has(p.net)).map(p => p.net))
  const planes = new Set([...board.zones.filter(z => z.pour === undefined || !board.pours?.[z.pour]?.firm), ...(board.pours ?? []).filter(p => !p.firm)].map(z => z.net).filter(n => nets.includes(n) && !firmNets.has(n)))
  // örtliche Flächen (unter 30 % der Platine): Das Netz braucht trotzdem Bahnen, die Füllung hilft nur
  const area = (q: { x: number; y: number }[]) => Math.abs(q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]; return s + p.x * r.y - r.x * p.y }, 0)) / 2, whole = (board.bbox.maxX - board.bbox.minX) * (board.bbox.maxY - board.bbox.minY)
  const local = new Set([...planes].filter(n => { const a = new Map<string, number>(); for (const p of board.pours ?? []) if (p.net === n && !p.firm) a.set(p.layer, (a.get(p.layer) ?? 0) + area(p.outline)); return a.size > 0 && Math.max(...a.values()) < 0.3 * whole }))
  const pw = o.powerWidth ?? 0.8
  const power = nets.filter(n => !planes.has(n) && o.width(n) >= pw).sort((a, b) => o.width(b) - o.width(a))
  const count = new Map<number, number>(); for (const a of open0) count.set(a.net, (count.get(a.net) ?? 0) + 1)
  const name = (n: number) => board.nets[n]
  const byName = new Map(nets.map(n => [name(n), n]))
  const rest = nets.filter(n => !planes.has(n) && !power.includes(n)).sort((a, b) => (count.get(a) ?? 0) - (count.get(b) ?? 0) || a - b)
  let order = o.order?.filter(s => s === '#fan' || byName.has(s.replace('~', ''))) ?? [...(planes.size ? ['#fan'] : []), ...power.map(n => name(n) + '~'), ...rest.map(name)]
  if (planes.size && !order.includes('#fan')) order = ['#fan', ...order]
  // Breitenstufen: Sollbreite, dann schmaler bis zur Mindestbreite der Netzklasse – nie darunter
  const neuOn = (o.engine ?? engine()) === 'neu', nr = netRules(board), minW = rulesOf(board).trackWidth, clsW = (n: number) => Math.min(nr[n]?.trackWidth ?? minW, Math.max(minW, neuOn ? TRUNK : Infinity))
  const narrow = (n: number, w = o.width(n)) => { const lo = Math.min(w, clsW(n)); return [...new Set([w, 0.25, 0.2, lo].filter(x => x <= w + 1e-9 && x >= lo - 1e-9))].sort((a, b) => b - a) }
  const hasPours = !!board.pours?.length
  const routePlane = (b: Board, p: number) => { for (const w of narrow(p, Math.max(clsW(p), Math.min(o.width(p), 0.4)))) { const r = routeNet(b, p, { w, via: o.via }); b = r.board; if (!r.open) break } return b }

  // Flächen-Netze aus guard, deren Nachbessern in einem Durchgang gescheitert ist: ab dem nächsten Durchgang zuerst anbinden
  const promoted = new Set<number>()
  // verschränkte Pads (USB-C D+/D−): Bleibt eines der Netze offen, versucht ein zusätzlicher Durchgang mit derselben
  // Reihenfolge, das eingeschlossene Netz zuerst über Stichleitung und Via aus der Reihe zu holen (Dog-Bone) – vor dem
  // Füllen, sonst nimmt die Füllung der Masse den Platz vor der Reihe. Die Dog-Bones bleiben für die weiteren Durchgänge
  // nur, wenn dieser Versuch besser war; was sie am Ende nicht verbinden, kommt wieder weg.
  const esc = escapeInterleaved(board, nets.filter(n => !planes.has(n)), { width: o.width, via: o.via })
  const involved = new Set(esc.bones.flatMap(x => [x.net, x.around]))
  let bonesOn = false, bonesTry = false, bonesTried = false
  // Fortschritt: Schritte je Durchgang = Leistungsnetze + Reihenfolge + Abschluss (Füllen, Inseln anbinden)
  let done = 0, halted = false, bestOpen = -1
  /** vor jedem Schritt: fragen, ob aufgehört werden soll, und den Fortschritt melden (left = Schritte bis Ende des Durchgangs) */
  const step = (label: string, left: number) => {
    if (halted || o.shouldStop?.()) { halted = true; return false }
    o.onProgress?.({ done, total: done + left + (passes - pass - 1) * (power.length + order.length + 1), pass: pass + 1, passes, step: label, open: bestOpen })
    done++
    return true
  }
  const heavy = nets.filter(n => !planes.has(n) && o.width(n) > TRUNK + 1e-6), kept = new Set(board.tracks)
  /** Versorgung, die trotz Fläche zu schmal bliebe */
  const weakOf = (b: Board) => heavy.length ? thinTracks(addTrunks(b, kept, o.width, n => o.viaFor?.(n) ?? o.via, false), o.width).filter(x => !x.short && x.limit > TRUNK).length : 0
  /** offen: alles der verlegten Netze, von den übrigen Flächen-Netzen nur, was das Verlegen neu aufgebrochen hat */
  const leftOf = (l: typeof open0) => [...l.filter(a => nets.includes(a.net)), ...guard.flatMap(n => l.filter(a => a.net === n).slice(count.get(n) ?? 0))]
  const run = (ord: string[], neu?: { pitch?: number; pairs?: boolean; slim?: boolean; soft?: number; flip?: boolean; work: number }) => {
    const withBones = bonesOn && !neu
    let b = refillZones(withBones ? esc.board : board).board, fan = 0
    const steps = power.length + ord.length + 1
    let k = 0
    if (neu) {
      if (fresh || o.nets) b = usbFeed(b, [...power, ...rest], o.width, o.via)
      const r = routeNegotiated(b, {
        nets: [...power, ...(neu.flip ? [...rest].reverse() : rest), ...local], local, pitch: neu.pitch, pairs: neu.pairs, soft: neu.soft, width: neu.slim ? n => Math.min(o.width(n), TRUNK) : o.width, minWidth: clsW, via: o.via, viaFor: o.viaFor, layerFirst: o.layerFirst, work: neu.work, effort, shouldStop: o.shouldStop, onBoard: o.onBoard,
        planes: [...new Set([...(ord.includes('#fan') ? planes : []), ...promoted])].filter(n => !local.has(n)),
        onNet: n => { if (!halted) o.onProgress?.({ done, total: Math.max(done + 1, done + steps), pass: 1, passes, step: name(n), open: bestOpen }) },
        onStep: label => { if (!halted) o.onProgress?.({ done, total: Math.max(done + 1, done + steps), pass: 1, passes, step: label, open: bestOpen }) }
      })
      b = r.board; fan = r.fan; halted = halted || r.stopped
      // was der neue Router nicht unterbringt, versucht der bisherige im feineren Raster
      if (!halted) for (const n of r.left) for (const w of narrow(n)) { const x = routeNet(b, n, { w, via: o.viaFor?.(n) ?? o.via, full: o.width(n), fine: true }); b = x.board; if (!x.open) break }
      done += steps - 1
    } else for (const n of power) {
      if (!step(name(n), steps - k++)) break
      const via = o.viaFor?.(n) ?? o.via
      // trägt kein Via den Strom: zuerst auf einer Lage, was dann noch offen ist, mit Via
      if (o.layerFirst?.(n)) b = routeNet(b, n, { w: o.width(n), via, vias: false }).board
      b = routeNet(b, n, { w: o.width(n), via }).board
      o.onBoard?.(b)
    }
    if (!neu) for (const s of ord) {
      if (!step(s === '#fan' ? 'Pads an Flächen anbinden' : s.replace('~', ''), steps - k++)) break
      if (s === '#fan') { for (const p of new Set([...planes, ...promoted])) { const r = fanout(b, p, { w: Math.min(o.width(p), 0.4), via: o.via }); b = r.board; fan += r.added } o.onBoard?.(b); continue }
      const n = byName.get(s.replace('~', '')); if (n === undefined) continue
      // schmal nur als Notbehelf: wo die Sollbreite Platz hat, wird die schmal gefundene Bahn breit (full)
      for (const w of narrow(n)) {
        if (o.layerFirst?.(n)) { const r1 = routeNet(b, n, { w, via: o.viaFor?.(n) ?? o.via, full: o.width(n), vias: false }); b = r1.board; if (!r1.open) break }
        const r = routeNet(b, n, { w, via: o.viaFor?.(n) ?? o.via, full: o.width(n) }); b = r.board; if (!r.open) break
      }
      o.onBoard?.(b)
    }
    let again = neu ? 2 : 0
    // gestoppt: nur noch aufräumen und füllen, kein Nachbessern der Flächen mehr
    const cut = halted || !step('Flächen füllen und anbinden', 1)
    if (withBones) b = dropUnusedBones(b, esc.bones)
    // Flächen neu füllen, bevor geprüft wird: erst danach zeigt sich, welche Pads die Bahnen von der Fläche abgeschnitten haben
    if (hasPours) b = refillZones(b).board
    let after = checkLayout(b).airwires
    // abgetrennte Flächenstücke zuerst über ein Via zur Fläche der anderen Lage, was dann noch offen ist, über Leiterbahnen
    /** auch das Nachbessern hält an: Auf großen Platinen dauert es sonst länger als alles davor */
    const late = () => halted ||= !!o.shouldStop?.()
    const join = (ps: number[]) => {
      if (!ps.length) return
      let added = 0
      for (const p of ps) { if (late()) break; const s = stitchIslands(b, p, o.via); b = s.board; added += s.added }
      if (added) { b = refillZones(b).board; after = checkLayout(b).airwires }
      let still = ps.filter(p => after.some(a => a.net === p))
      // Rest zuerst mit dem neuen Router um das Vorhandene herum
      while (still.length && neu && again-- > 0 && !late()) {
        b = routeNegotiated(b, { nets: still, width: n => Math.min(o.width(n), Math.max(clsW(n), 0.4)), minWidth: clsW, via: o.via, work: 3e6, effort, pairs: false, strict: true, planes: [], shouldStop: o.shouldStop }).board
        b = refillZones(b).board; after = checkLayout(b).airwires; still = ps.filter(p => after.some(a => a.net === p))
      }
      for (const p of still) { if (late()) break; b = routePlane(b, p) }
      if (still.length) { b = refillZones(b).board; after = checkLayout(b).airwires }
    }
    const more = (n: number) => after.filter(a => a.net === n).length - (count.get(n) ?? 0)
    if (!cut) {
      join([...planes].filter(p => after.some(a => a.net === p)))
      join(guard.filter(n => more(n) > 0))
    }
    // Nachbessern gescheitert (kein Platz für ein Via in der Insel, kein Weg für eine Bahn – die neuen Bahnen schließen das
    // Pad ein): Dann werden die Pads dieses Netzes doch zuerst angebunden ('#fan'), im nächsten Durchgang, solange die Wege
    // am Pad noch frei sind. Bereits angebundene Pads bleiben dabei, wie sie sind; eine Fläche, die das Verlegen nicht
    // aufbricht, bleibt unangetastet.
    let newly = false
    for (const p of guard) if (more(p) > 0 && !promoted.has(p)) { promoted.add(p); newly = true }
    return { b, left: leftOf(after), fan, thin: thin(b), newly, neu }
  }
  // Bahnstücke unter der Sollbreite außerhalb des Halses am Pad – so zählt sie die Regelprüfung als zu schmal
  const thin = (b: Board) => { const nk = neckSegments(b, minW, t => o.width(t.net)); return b.tracks.reduce((s, t, i) => s + (t.net > 0 && t.w < o.width(t.net) - 1e-6 && !nk.has(i) ? 1 : 0), 0) }

  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  let best: ReturnType<typeof run> | null = null, bestOrder = order, pass = 0
  let passes = Math.max(1, o.passes ?? 3)
  const result = (r: ReturnType<typeof run>, ord: string[], n: number, stopped: boolean): RouteAllResult =>
    ({ board: r.b, open: r.left.length, passes: n, fanout: r.fan, ms: Date.now() - t0, order: ord, ...(stopped ? { stopped } : {}) })
  if (neuOn && nets.some(n => !planes.has(n))) {
    // Versuche mit dem neuen Router: übliches Raster, dann mit schmalerer Versorgung (die Fläche kommt danach), feiner, ohne geführte Paare – der erste vollständige gilt
    const big = heavy.length > 0, fast = new Set(nets), tries: { pitch?: number; pairs?: boolean; slim?: boolean; soft?: number; flip?: boolean }[] = [{}, ...(big ? [{ slim: true }] : []), { slim: big, soft: 0.4 }, { slim: big, flip: true }, { pitch: 0.0625 }, { pitch: 0.05, pairs: false }]
    let first = 0, bestThin = 0, bestTorn = 0
    for (const v of tries) {
      // feineres Raster: 2,5- bis 4-facher Aufwand – nur, wenn er sicher noch hineinpasst
      if (best && (o.shouldStop?.() || effort.used > effort.limit * 0.55 || (v.pitch && first * 2.5 > effort.rest))) break
      const w0 = effort.used
      const r = run(order, { ...v, work: Math.max(effort.limit * 0.08, Math.min(effort.rest * 0.7, big ? effort.limit * 0.35 : Infinity)) }); pass++; first ||= effort.used - w0
      // gleich viele offen: die besser geführte Verlegung
      // Versorgung mit hohem Strom noch offen: lieber schmal angeschlossen und von der Regelprüfung gemessen als ein Pin ohne Spannung
      const need = halted ? [] : heavy.filter(n => r.left.some(a => a.net === n))
      if (need.length) {
        const x = refillZones(routeNegotiated(r.b, { nets: need, width: o.width, minWidth: () => 0.4, via: o.via, viaFor: o.viaFor, work: 4e6, effort, pairs: false, strict: true, planes: [], shouldStop: o.shouldStop }).board).board, left = checkLayout(x).airwires.filter(a => !o.nets || o.nets.includes(a.net))
        if (left.length < r.left.length) { r.b = x; r.left = left }
      }
      if (!halted && !o.quick) {
        const pairs = new Set(pairsOf(r.b).flatMap(x => [x.p, x.n])), fine = v.pitch ?? 0.1, own = { tracks: kept, vias: new Set(board.vias) }, movable = (n: number) => !planes.has(n) && !pairs.has(n) && !heavy.includes(n), late = () => !!o.shouldStop?.() || effort.used > effort.limit * 0.9
        const lay = (y: Board, ns: number[], led = false) => { const q = routeNegotiated(y, { nets: ns, width: o.width, minWidth: clsW, via: o.via, viaFor: o.viaFor, layerFirst: o.layerFirst, soft: 0.4, pitch: fine, work: 1.2e7, effort, pairs: led, planes: [], shouldStop: o.shouldStop }).board, f = new Set(y.tracks), fv = new Set(y.vias); return dropBad(q, new Set(q.tracks.filter(t => !f.has(t))), new Set(q.vias.filter(z => !fv.has(z)))).board }
        const fill = (y: Board) => refillZones(y).board, again = (y: Board, ns: number[]) => fill(lay(y, ns))
        const from = effort.used, x = mendPairs(r.left.length && !o.nets ? untangle(r.b, own, n => !planes.has(n), movable, again, late) : r.b, own, fast, o.nets ? () => false : (n, far) => !planes.has(n) && !heavy.includes(n) && (far || !pairs.has(n)), lay, fill, () => late() || effort.used > from + effort.limit * MEND)
        if (x !== r.b) { r.b = x; r.left = leftOf(checkLayout(x).airwires) }
      }
      const thin = halted ? 0 : weakOf(r.b), torn = halted || o.quick ? 0 : tornPairs(r.b, fast), less = best ? r.left.length - best.left.length || thin - bestThin || torn - bestTorn : -1
      if (!best || (!halted && (less < 0 || (!less && routeCost(r.b) < routeCost(best.b))))) { best = r; bestOpen = r.left.length; bestThin = thin; bestTorn = torn }
      if (promoted.size && !order.includes('#fan')) { order = ['#fan', ...order]; bestOrder = order }
      o.onPass?.(pass, r.left.length)
      // alles verbunden, nur ein Paar auseinandergerissen: noch die Versuche mit anderer Reihenfolge, nicht die teuren im feinen Raster –
      // und nur, solange danach Zeit zum Glätten und Vernähen bleibt
      if ((!best.left.length && !bestThin && (!bestTorn || v.flip || Date.now() - t0 > 0.4 * (o.budget ?? Infinity))) || halted || (o.quick && best.left.length)) break
      o.onSnapshot?.(result(best, order, pass, true))
    }
    o.onProgress?.({ done, total: done, pass, passes: Math.max(pass, passes), step: halted ? 'gestoppt' : 'fertig', open: best!.left.length })
    return result(best!, order, pass, halted)
  }
  for (; pass < passes; pass++) {
    // gestoppt zwischen zwei Durchgängen: der beste bisherige bleibt
    if (best && o.shouldStop?.()) { halted = true; break }
    const r = run(order)
    // gestoppt mitten im Durchgang: den Zwischenstand nur nehmen, wenn noch keiner fertig ist oder er weniger offen lässt
    if (halted) { if (!best || r.left.length < best.left.length) { best = r; bestOrder = order } pass++; break }
    // ein Flächen-Netz muss erst angebunden werden: dafür gibt es noch einen Durchgang, auch wenn sonst Schluss wäre
    if (r.newly && pass + 1 >= passes) passes = pass + 2
    // Versuch mit Dog-Bones ausgewertet: behalten nur, wenn er der beste Durchgang ist
    if (bonesTry) { bonesTry = false; if (best && r.left.length >= best.left.length) bonesOn = false }
    const toBones = !bonesOn && !bonesTried && r.left.some(a => involved.has(a.net))
    if (toBones) { bonesOn = bonesTry = bonesTried = true; passes++ }
    o.onPass?.(pass + 1, r.left.length)
    // bester Durchgang: am wenigsten offen, bei Gleichstand die wenigsten zu schmalen Stücke
    if (!best || r.left.length < best.left.length || (r.left.length === best.left.length && r.thin < best.thin && !best.neu)) {
      best = r; bestOrder = order; bestOpen = r.left.length
      if (o.onSnapshot && r.left.length && pass + 1 < passes) o.onSnapshot(result(r, order, pass + 1, true))
    }
    if (!r.left.length) { pass++; break }
    // mit Dog-Bones zuerst dieselbe Reihenfolge noch einmal – sie ändern die Lage an der Buchse, nicht die übrigen Wege
    if (toBones) continue
    // betroffene Netze nach vorn (zufällig weit), jeder zweite Durchgang tauscht zusätzlich zwei Schritte
    const failed = [...new Set(r.left.map(a => a.net))].filter(n => !planes.has(n) && byName.has(name(n))).map(n => power.includes(n) ? name(n) + '~' : name(n))
    const fl = failed.length ? failed : [bestOrder[Math.floor(rnd() * bestOrder.length)]]
    const o2 = bestOrder.filter(s => !fl.includes(s))
    for (const s of fl) o2.splice(Math.floor(rnd() * Math.max(1, bestOrder.indexOf(s))), 0, s)
    if (pass % 2) { const i = Math.floor(rnd() * o2.length), j = Math.floor(rnd() * o2.length); [o2[i], o2[j]] = [o2[j], o2[i]] }
    if (promoted.size && !o2.includes('#fan')) o2.unshift('#fan')
    order = o2
  }
  o.onProgress?.({ done, total: done, pass: Math.min(pass, passes), passes, step: halted ? 'gestoppt' : 'fertig', open: best!.left.length })
  return result(best!, bestOrder, pass, halted)
}

export interface RouteNetsOptions {
  /** Breite je Netz; darf vom bisher Verlegten abhängen (übliche Breite schon verlegter Bahnen) */
  width: (b: Board, net: number) => number
  via: { d: number; drill: number }
  /** Lagenwechsel über Vias erlaubt */
  vias: boolean
  /** Netze mit eigener Fläche: vor dem Verlegen die Pads anbinden */
  planes: number[]
  onProgress?: (p: RouteProgress) => void
  shouldStop?: () => boolean
  /** nach jedem Netz (außer dem letzten): Zwischenstand, der sich behalten lässt */
  onSnapshot?: (r: RouteNetsResult) => void
}
export interface RouteNetsResult { board: Board; routed: number; vias: number; ms: number; stopped?: boolean; /** gesperrte Masseebenen (route/planes.ts) */ closed?: string[] }

/** Einzelne Netze nacheinander fertig verlegen („Netz verlegen“ im Layout-Editor): Netz mit Fläche erst anbinden, dann den Rest. */
export function routeNets(board: Board, nets: number[], o: RouteNetsOptions): RouteNetsResult {
  const { ground } = lockPlanes(board)
  let b = board, routed = 0, vias = 0, ms = 0, i = 0, stopped = false
  const part = (): RouteNetsResult => ({ board: b, routed, vias, ms, ...(stopped ? { stopped } : {}), ...(ground.length ? { closed: ground } : {}) })
  for (; i < nets.length; i++) {
    if (o.shouldStop?.()) { stopped = true; break }
    const n = nets[i]
    o.onProgress?.({ done: i, total: nets.length, pass: 1, passes: 1, step: board.nets[n] ?? '', open: -1 })
    if (o.planes.includes(n)) b = fanout(b, n, { w: Math.min(o.width(b, n), 0.4), via: o.via }).board
    // wie in routeAll: erst um alle Ebenen herum, notfalls durch eine Versorgungsebene, nie durch die Masse
    for (let supply = true, cuts = -1; ; supply = false) {
      const l = lockPlanes(b, supply); if (l.cuts === cuts) break
      const r = routeOne(l.board, n, { w: o.width(b, n), via: o.via, vias: o.vias, fine: true }); b = l.unlock(r.board); routed += r.routed; vias += r.vias; ms += r.ms; cuts = l.cuts
      if (!r.open || !supply) break
    }
    if (o.onSnapshot && i + 1 < nets.length) o.onSnapshot({ ...part(), stopped: true })
  }
  o.onProgress?.({ done: i, total: i, pass: 1, passes: 1, step: stopped ? 'gestoppt' : 'fertig', open: -1 })
  return part()
}

/** Breite wie im Layout-Editor: fest eingestellt (fixed > 0), sonst die übliche Breite schon verlegter Bahnen des Netzes, sonst die Regelbreite je Netz */
export const editorWidth = (fixed: number, ruleW: number[]) => (b: Board, n: number) => fixed || (b.tracks.some(t => t.net === n) ? usualWidth(b, n) : ruleW[n])
