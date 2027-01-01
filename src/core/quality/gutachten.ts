// Gutachten zu Anordnung und Verlegung: Was würde ein erfahrener Entwickler an dieser Platine ändern, und was hat er gut gelöst?
// Höchstens zehn Punkte, nach Folge geordnet, jeder mit Stelle, Folge und Vorschlag. Gleichartiges ist ein Punkt („sieben Stützkondensatoren
// weit vom Pin"), Kleinkram eine eigene kurze Liste, Geschmack kommt nicht vor. Gemessen wird mit placeMetrics, routeMetrics, hotLoop,
// planes und autoPower; hier stehen nur die Schwellen, ab denen es sich lohnt, etwas zu sagen. Sie sind Richtwerte, geeicht an guten eigenen
// und fremden Platinen, keine Norm.
// „Sinnvoll“ und jedes Lob gibt es nur mit Nachweis; was da ist und nicht beurteilt wurde, ist genannt (nachweis.ts). Das Gutachten sperrt nie: Ob etwas falsch ist, sagen Regelprüfung und Entwurfsprüfung.
import { netShown } from '../netNames'
import { BoardMemo } from '../memo'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { isPin } from '../model'
import { pointInPoly, rotate } from '../geom'
import { bodyBox } from '../edit/edit'
import { isAntenna, isConnector, matingSide, mouthOf, type Side } from '../design/place'
import { converters } from '../design/switchNode'
import { analyzeHotLoops, isSwitcher, LOOP_LIMITS } from '../emc/hotLoop'
import { untidy } from '../edit/route/neat'
import { runDrc, type DrcResult, type Violation } from '../drc'
import { fastNets, planeCuts } from '../emc/planes'
import { classify } from '../packages'
import { faradOf } from '../parts/resolve'
import { limitCtx, prefix, type LimitCtx } from '../review/derating'
import { powerEntries } from '../review/power'
import { autoPowers } from '../thermal/autoPower'
import { lossOf } from '../thermal/partPower'
import { boxesMeet, boxGap, clean, crosses, D, de, direct, mid, netInfo, padBox, r2, type Box, type NetPad, type Spot } from './common'
import { spotNear } from './critique'
import { NO_OWN_CAP, placeMetrics, type DecapPlace } from './placeMetrics'
import { routeMetrics } from './routeMetrics'
import { antennas, groundPlanes, loops, measureLines, otherChecks, supplyPaths, switching, TOPICS, type EvidenceCtx, type Measure, type Switching, type Topic, type TopicView } from './nachweis'
import { isCrystal, isOscillator, rfNear } from './signals'

/** wichtig: Funktion oder Zuverlässigkeit leiden. empfehlung: Ein erfahrener Entwickler würde es ändern. hinweis: Kleinkram, wird gesammelt */
export type GutachtenLevel = 'wichtig' | 'empfehlung' | 'hinweis'
export interface GutachtenPoint {
  nr: number; /** Art des Mangels, gleich über alle Platinen */ key: string; part: 'anordnung' | 'verlegung'; level: GutachtenLevel
  title: string; /** was zu sehen ist, mit Zahlen */ what: string; /** was geschieht, wenn es so bleibt */ why: string; /** was ein Entwickler täte */ advice: string
  /** Stellen für Bild und Layout, schlimmste zuerst; count nennt, wie viele es sind */
  spots: Spot[]; count: number; refs: string[]; nets: string[]
}
export interface Gutachten {
  verdict: 'sinnvoll' | /** kein Mangel gefunden, aber Versorgung, Schaltschleifen und Wärme eines Leistungsteils sind offen */ 'Wichtiges offen' | 'mit Schwächen' | 'überarbeiten' | /** es gibt offene Verbindungen: Beurteilt ist nur, was schon steht */ 'noch nicht fertig verlegt' | /** zu wenig nachweisbar, weder gut noch schlecht */ 'nicht beurteilt'; /** das Urteil in einem Satz */ text: string
  points: GutachtenPoint[]; /** Kleinkram, je Art eine Zeile */ minor: string[]; /** was gut gelöst ist, nur Gemessenes */ good: string[]; /** was da ist und sich nicht beurteilen ließ, mit Grund */ notJudged: string[]
  /** je Thema, das auf der Platine vorkommt: beurteilt gut, Mangel oder nicht beurteilt */ topics: TopicView[]
  /** eine Zeile zu Stellen unter den Maßen des Fertigers; leer, wenn keine. Zählt nicht zum Urteil, „sinnvoll" ist keine Bestellfreigabe */ fab: string
}
export const GUTACHTEN_MAX = 10
const SPOTS = 8

/** Schwellen in mm, wenn nicht anders genannt: Richtwerte */
export const LIMITS = {
  /** Stützkondensator bis Pin: ab hier zählt er, ab hier ist er wirkungslos weit weg */ decap: 4, decapFar: 6.5, /** kleiner Kondensator bis zum nächsten Baustein seiner Schiene */ lone: 12, /** … und wenn die Schiene als Fläche liegt */ lonePlane: 25,
  /** Kondensator am Schaltregler */ powerCap: 5, powerCapFar: 10,
  /** Quarz bis Baustein (Pad zu Pad) */ xtal: 10, xtalFar: 20,
  /** Kabelstecker bis Kante */ edge: 8,
  /** freier Weg vor einer Stecköffnung */ mouth: 6,
  /** Fühler oder feine Messung bis Schaltregler, Spule oder heißem Teil (Körper zu Körper) */ sensor: 8, sensorNear: 4,
  /** Elko bis heißem Teil; heiß ab Verlust in W */ elko: 3, hot: 0.7,
  /** Schutzbauteil bis Stecker */ protect: 10, /** Freilaufdiode: Kleinkram, ab hier ein Punkt */ flyback: 12, flybackFar: 20, /** Rückführteiler bis Regler */ feedback: 10
}

const TEMP = /\b(SHT[1-4C]\d|BM[EP]\d{3}|HDC\d{4}|AHT\d\d|HTU\d\d|SI70\d\d|TMP1\d\d|TMP\d{3}|LM75|MCP980\d|DS18B20|STS\d\d|STTS\d|TC74|ADT74\d\d|SCD[34]\d|SGP\d\d|DHT\d\d|LM35|MLX90\d+|SEN5\d)/i
/** Thermoelement- und PT100-Umsetzer: Die Vergleichsstelle ist die Temperatur des Bausteins selbst */
const COLD = /MAX318(5[56]|65)|MAX6675|MCP96\d\d|AD849\d|ADS1118/i
const FINE = /\b(ADS1[12]\d\d|HX711|ATM90E\d\d|ADE\d{4}|CS5\d{3}|MCP3[45]\d\d|AD7\d{3}|NAU7802|LTC24\d\d)/i
const ELKO = /(^|[^A-Z])CP[-_]|ELECTROLYT|_ELEC|ELKO|(?<!UN)POLARI|RADIAL|CAP-(SMD|TH)_BD|CASE-?[A-EVX]\b/i
/** Stecker, die von außen bedient werden. Kleine Stecksysteme (JST …) dürfen innen sitzen, wenn das Kabel im Gehäuse bleibt */
const OUTSIDE = /USB|BARREL|DC-?(JACK|IN|00\d)|DC_?JACK|HOHLSTECK|RJ-?(45|11|12)|TERMINAL|KLEMM|KF\d|MKDS|WJ\d|DG\d{3}|DB\d{3}|SMA([^A-Z]|$)|BNC|HDMI|AUDIO|JACK|PJ-\d|CINCH|RCA|D-?SUB|XT[369]0|M12|SD_?CARD|MICROSD|TF-|SCREW/i
const LOOSE = /PinHeader|PinSocket|Header|HDR|TestPoint|Socket_Strip|^Module:/i

type Draft = Omit<GutachtenPoint, 'nr' | 'spots' | 'count' | 'refs' | 'nets'> & { spots: Spot[]; /** Zeile im Kleinkram */ small?: string; weight: number; topic?: Topic; /** Befund einer anderen Prüfung ab Warnung: schließt „sinnvoll" aus */ veto?: true }
/** Welcher Mangel zu welchem Thema gehört */
const TOPIC_OF: Record<string, Topic> = {
  reglerkondensator: 'Stützkondensatoren', stuetzkondensator: 'Stützkondensatoren', 'kondensator-allein': 'Stützkondensatoren', 'ohne-kondensator': 'Stützkondensatoren', schaltschleife: 'Schaltschleifen', quarz: 'Quarz', 'quarz-drossel': 'Quarz',
  'stecker-innen': 'Stecker', 'stecker-klein-innen': 'Stecker', 'stecker-verbaut': 'Stecker', 'stecker-verkehrt': 'Stecker', 'fuehler-waerme': 'Wärme', 'fuehler-frage': 'Wärme', 'elko-waerme': 'Wärme', 'messung-drossel': 'Messleitungen',
  leistungspfad: 'Versorgungswege', versorgung: 'Versorgungswege', masseebene: 'Masseflächen', hf: 'Antenne'
}
const num = (n: number) => ['null', 'eine', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'][n] ?? String(n)
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const list = (l: string[], n = 4) => { const u = [...new Set(l)]; return u.length > n + 1 ? `${u.slice(0, n).join(', ')} und ${u.length - n} weitere` : u.length > 1 ? `${u.slice(0, -1).join(', ')} und ${u[u.length - 1]}` : u[0] ?? '' }
const mm = (v: number) => `${de(v, v < 10 ? 1 : 0)} mm`
const centre = (b: Box): Vec2 => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 })
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1])
const DIR: Record<Side, Vec2> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }

const cache = new BoardMemo<Gutachten>()
export function gutachten(board: Board): Gutachten {
  const old = cache.get(board); if (old) return old
  const out: Draft[] = [], good: string[] = [], notJudged: string[] = [], c = limitCtx(board), P = placeMetrics(board), R = routeMetrics(board), info = netInfo(board)
  const diag = Math.hypot(board.bbox.maxX - board.bbox.minX, board.bbox.maxY - board.bbox.minY), body = new Map(board.footprints.map(f => [f, bodyBox(f)] as const)), box = (f: Footprint) => body.get(f)!
  const said: TopicView[] = [], say: Ctx['say'] = (topic, state, text) => { said.push({ topic, state, text }) }
  const x: Ctx = { board, c, info, diag, box, out, good, notJudged, say, point: p => { out.push(p) }, name: n => netShown(board, n) }
  /** Fällt eine Teilprüfung aus, gilt sie als nicht geprüft, nicht als bestanden */
  const run = (what: string, f: () => void) => { try { f() } catch { notJudged.push(`${what}: Rechnung ausgefallen`) } }
  /** Themen, die auf dieser Platine vorkommen */
  const here = new Set<Topic>(); if (info.rails.size || P.decaps.length) here.add('Versorgungswege')
  if (board.footprints.some(f => c.isIC(f) && f.pads.length >= 5)) here.add('Stützkondensatoren')
  if (board.footprints.some(f => isConnector(f) && !f.dnp)) here.add('Stecker')
  if (info.ground.size && board.footprints.length > 1) here.add('Masseflächen')
  let drc: DrcResult | undefined; run('Regelprüfung', () => { drc = runDrc(board) })
  const open = drc?.airwires.length ?? 0, unfinished = open > 0
  let fab = ''
  if (drc) { const d = drc; let told: ReadonlySet<Violation> = new Set(); run('Antenne', () => { const a = antennas(x, d); told = a.told; if (a.here) here.add('Antenne') }); run('Übrige Prüfungen', () => { fab = otherChecks(x, d, told) }) }
  let S: Switching = { nets: new Set(), coils: new Set(), bridges: [] }, M: Measure = { nets: new Map(), near: new Set() }
  let power = false; run('Schaltschleifen', () => { S = switching(x); const l = loops(x, S); power = l.power; if (l.here) here.add('Schaltschleifen') })
  run('Messleitungen', () => { M = measureLines(x, S); if (M.nets.size) here.add('Messleitungen') })
  run('Stützkondensatoren', () => decaps(x, P)); run('Quarz', () => { if (quartz(x)) here.add('Quarz') }); run('Schaltregler', () => switchers(x)); run('Stecker', () => plugs(x))
  run('Wärme', () => { if (heat(x)) here.add('Wärme') }); run('Strompfad', () => powerWay(x)); run('Schutz am Stecker', () => guards(x, P)); run('Zusammengehörige Teile', () => groups(x, P, R))
  run('Befestigung', () => screws(x))
  const kept = good.length
  if (R.measured) { run('Umwege', () => detours(x, R, S.nets.size ? M.nets : new Map())); run('Masseflächen', () => { planes(x); groundPlanes(x) }); run('Paare', () => pairs(x, R)); run('Versorgung', () => supply(x, R, supplyPaths(x, S, P.decaps.map(d => d.net)))); run('Sauberkeit', () => tidy(x, R)) } else if (board.footprints.length > 1) notJudged.push('Verlegung: Es ist noch nichts verlegt')
  // Unfertig verlegt: Lob für die Verlegung gibt es erst, wenn alle Leitungen liegen
  if (unfinished) { good.length = kept; const L = new Set<Topic>(['Versorgungswege', 'Schaltschleifen', 'Messleitungen', 'Masseflächen']); for (let i = said.length - 1; i >= 0; i--) if (said[i].state === 'gut' && L.has(said[i].topic)) said.splice(i, 1) }
  // Je Thema ein Ausgang: Ein Mangel schlägt das Lob, und was keiner Prüfung etwas entlockt hat, ist offen
  const topics: TopicView[] = TOPICS.flatMap((topic): TopicView[] => {
    const bad = out.filter(p => (p.topic ?? TOPIC_OF[p.key]) === topic), l = said.filter(s => s.topic === topic), miss = l.filter(s => s.state === 'nicht beurteilt'), fine = bad.length ? [] : l.filter(s => s.state === 'gut'); if (bad.length) here.add(topic)
    return [...bad.map((p): TopicView => ({ topic, state: 'mangel', text: p.level === 'hinweis' ? p.small ?? p.title : p.title })), ...fine, ...miss, ...(here.has(topic) && !bad.length && !l.length ? [{ topic, state: 'nicht beurteilt' as const, text: R.measured && !unfinished ? 'Auf der Platine fand sich dazu nichts Messbares' : 'Dafür muss die Platine fertig verlegt sein' }] : [])]
  })
  good.unshift(...topics.filter(t => t.state === 'gut').map(t => t.text)); notJudged.unshift(...topics.filter(t => t.state === 'nicht beurteilt').map(t => `${t.topic}: ${t.text}`))
  /** Themen ganz ohne Urteil */
  const blank = TOPICS.filter(t => topics.some(v => v.topic === t) && topics.every(v => v.topic !== t || v.state === 'nicht beurteilt')), proven = TOPICS.filter(t => topics.some(v => v.topic === t && v.state === 'gut'))
  const rank = { wichtig: 0, empfehlung: 1, hinweis: 2 }
  out.sort((a, b) => rank[a.level] - rank[b.level] || b.weight - a.weight)
  const main = out.filter(p => p.level !== 'hinweis'), shown = main.slice(0, GUTACHTEN_MAX), minor = [...main.slice(GUTACHTEN_MAX), ...out.filter(p => p.level === 'hinweis')].map(p => p.small ?? p.title)
  const points = shown.map(({ weight: _w, small: _s, topic: _t, veto: _v, spots, ...p }, i): GutachtenPoint => ({ nr: i + 1, ...p, count: spots.length, spots: spots.slice(0, SPOTS).map(s => ({ ...s, at: { x: r2(s.at.x), y: r2(s.at.y) } })), refs: [...new Set(spots.flatMap(s => s.refs))].filter(Boolean).slice(0, 12), nets: [...new Set(spots.flatMap(s => s.net ? [s.net] : []))].slice(0, 12) }))
  const bad = points.filter(p => p.level === 'wichtig').length, some = points.length - bad, veto = main.some(p => p.veto)
  const big: Topic[] = ['Versorgungswege', 'Schaltschleifen', 'Wärme'], heavyOpen = power && proven.length > 0 && big.every(t => blank.includes(t))
  const verdict: Gutachten['verdict'] = unfinished ? 'noch nicht fertig verlegt' : bad >= 2 || bad && points.length >= 5 ? 'überarbeiten' : bad || some >= 4 || veto ? 'mit Schwächen' : heavyOpen ? 'Wichtiges offen' : proven.length && proven.length >= blank.length ? 'sinnvoll' : 'nicht beurteilt'
  const extra = some ? `${num(some)} Empfehlung${some > 1 ? 'en' : ''}` : '', heavy = `${num(bad)} wichtige Stelle${bad > 1 ? 'n' : ''}`, gap = blank.length ? ` Nicht beurteilt: ${list(blank, 6)}.` : ''
  const text = verdict === 'noch nicht fertig verlegt' ? `${R.measured ? 'Noch nicht fertig verlegt' : 'Noch nicht verlegt'}: ${open === 1 ? 'Eine Verbindung ist' : `${open} Verbindungen sind`} offen.${points.length ? ` Bis hierher fallen auf: ${[bad ? heavy : '', extra].filter(Boolean).join(' und ')}.` : ' Bis hierher fällt nichts auf, ein Urteil gibt es erst danach.'}`
    : verdict === 'überarbeiten' ? `So würde ein erfahrener Entwickler die Platine nicht bestellen: ${heavy}${extra ? ` und ${extra}` : ''}.${gap}`
    : verdict === 'mit Schwächen' ? `${bad ? `${cap(num(bad))} Stelle sollte vor dem Bestellen geändert werden${extra ? `, dazu ${extra}` : ''}` : `${cap(some === 1 ? 'eine' : num(some))} Stelle${some > 1 ? 'n sollten' : ' sollte'} vor dem Bestellen angesehen werden`}.${gap}`
    : verdict === 'Wichtiges offen' ? `Soweit beurteilt ohne ${some ? 'wichtigen ' : ''}Mangel, Wichtiges offen: ${list(big, 3)}.${some ? ` ${cap(some === 1 ? 'eine' : num(some))} Stelle${some > 1 ? 'n lohnen' : ' lohnt'} noch einen Blick.` : ''}${blank.length > 3 ? ` Auch nicht beurteilt: ${list(blank.filter(t => !big.includes(t)), 6)}.` : ''}`
    : verdict === 'sinnvoll' ? `${blank.length ? 'Soweit beurteilt, sind Anordnung und Verlegung sinnvoll' : 'Anordnung und Verlegung sind sinnvoll'}${some ? `. ${cap(some === 1 ? 'eine' : num(some))} Stelle${some > 1 ? 'n lohnen' : ' lohnt'} noch einen Blick.` : blank.length || fab ? '.' : ', nichts Wesentliches zu ändern.'}${gap}`
    : !board.footprints.length ? 'Noch keine Bauteile auf der Platine, also kein Urteil.' : `Zu wenig ist nachweisbar für ein Urteil über Anordnung und Verlegung.${some ? ` ${cap(some === 1 ? 'eine' : num(some))} Stelle${some > 1 ? 'n fallen' : ' fällt'} trotzdem auf.` : ''}${gap}`
  const res: Gutachten = { verdict, text, points, minor, good, notJudged, topics, fab }
  cache.set(board, res); return res
}

interface Ctx extends EvidenceCtx { diag: number; out: Draft[]; good: string[]; notJudged: string[] }

// ================================================================ Anordnung
/** Freie Plätze für die ersten Kondensatoren, falls es im Umkreis welche gibt */
function free(board: Board, l: { ref: string; pad: string; net: string; cap: string }[]): string {
  const by = new Map(board.footprints.map(f => [f.ref, f] as const)), at = [...new Map(l.map(d => [d.cap, d])).values()].slice(0, 3).flatMap(d => { const t = by.get(d.ref)?.pads.find(p => p.num === d.pad && netShown(board, p.net) === d.net), s = t && !by.get(d.cap)?.locked ? spotNear(board, d.cap, t.net, t, 1) : undefined; return s?.clear ? [`${d.cap} bei x ${de(s.x, 2)}, y ${de(s.y, 2)}`] : [] })
  return at.length ? ` Frei wäre: ${at.join('; ')} mm.` : ''
}
/** Ist der nächste Kondensator schon der eines anderen Pins, fehlt hier der eigene: den nennen, der an derselben Schiene keinem Pin dient */
function ownCap(board: Board, l: DecapPlace[], all: DecapPlace[]): DecapPlace[] {
  const busy = new Set(all.filter(d => d.gap <= LIMITS.decap).map(d => d.cap)), used = new Set(all.map(d => d.cap))
  return l.map(d => {
    if (!busy.has(d.cap)) return d
    const pin = board.footprints.find(f => f.ref === d.ref)?.pads.find(p => p.num === d.pad && netShown(board, p.net) === d.net), ground = netInfo(board).ground; if (!pin) return d
    const idle = board.footprints.filter(f => /^C\d/i.test(f.ref) && !f.dnp && f.pads.length === 2 && !used.has(f.ref) && f.pads.some(p => ground.has(p.net)) && (faradOf(f) ?? 0) >= 9e-9 && (faradOf(f) ?? 0) <= 1.1e-6).flatMap(f => { const p = f.pads.find(p => p.net === pin.net); return p ? [{ f, gap: boxGap(padBox(pin), padBox(p)) }] : [] }).sort((a, b) => a.gap - b.gap)[0]
    if (!idle) return d
    used.add(idle.f.ref); return { ...d, cap: idle.f.ref, gap: idle.gap }
  })
}
const PORT = /^(P[A-K]\d|GPIO\d|IO\d|GP\d|AIN|ADC|AN\d)/i
function decaps({ board, c, info, box, out, say, name }: Ctx, P: ReturnType<typeof placeMetrics>) {
  const power = new Set(P.powerCaps), all = P.decaps.filter(d => !power.has(d)), far = ownCap(board, all.filter(d => d.gap > LIMITS.decap), P.decaps), lost = far.filter(d => d.gap > LIMITS.decapFar), big = P.powerCaps.filter(d => d.gap > LIMITS.powerCap)
  const spot = (d: typeof all[number]): Spot => ({ at: d.at, refs: [d.cap, d.ref], net: d.net, value: r2(d.gap, 1), text: `${d.cap} liegt ${mm(d.gap)} von ${d.ref} (${d.net})` })
  // Kleiner Kondensator an einer Schiene, der bei keinem Baustein, Stecker oder Leistungsteil dieser Schiene steht: Er stützt nichts
  const lone: Spot[] = []; let caps = 0
  for (const f of board.footprints) {
    const v = faradOf(f), p = f.pads.find(p => info.rails.has(p.net)); if (!/^C\d/i.test(f.ref) || f.dnp || f.pads.length !== 2 || !p || !f.pads.some(p => info.ground.has(p.net)) || v === undefined || v < 9e-9 || v > 1.1e-6) continue
    const on = info.pads.get(p.net) ?? [], ics = on.filter(q => c.isIC(q.f)); if (ics.length && ics.every(q => PORT.test(c.roles(q.f).get(q.p.num) ?? ''))) continue   // Messteiler am Controller, keine Versorgung
    // Neben einem großen Kondensator ist er Teil einer Bank und darf dort stehen
    const near = on.filter(q => q.f !== f && (/^C/i.test(q.f.ref) ? (faradOf(q.f) ?? 0) >= 4e-6 : !/^(R|TP|FID|H|JP|D?LED)\d/i.test(q.f.ref))).map(q => ({ q, d: Math.min(boxGap(padBox(p), padBox(q.p)), boxGap(box(f), box(q.f))) })).sort((a, b) => a.d - b.d)[0]; if (!near) continue
    caps++; if (near.d > (info.plane.has(p.net) ? LIMITS.lonePlane : LIMITS.lone) && !far.some(d => d.cap === f.ref) && !big.some(d => d.cap === f.ref)) lone.push({ at: f.at, refs: [f.ref, near.q.f.ref], net: name(p.net), value: r2(near.d, 1), text: `${f.ref} (${f.value}) steht ${mm(near.d)} vom nächsten Baustein an ${name(p.net)}, ${near.q.f.ref}` })
  }
  lone.sort((a, b) => b.value - a.value)
  if (lone.length) out.push({
    key: 'kondensator-allein', part: 'anordnung', level: lone.length >= 3 && lone.length >= caps * 0.3 ? 'wichtig' : 'empfehlung', weight: 5 + Math.min(3, lone.length / 2), spots: lone, title: lone.length === 1 ? `Stützkondensator ${lone[0].refs[0]} steht bei keinem Baustein` : `${cap(num(lone.length))} Stützkondensatoren stehen bei keinem Baustein`,
    what: `${lone.slice(0, 3).map(s => s.text).join('; ')}${lone.length > 3 ? `; dazu ${num(lone.length - 3)} weitere` : ''}.`, why: 'Ein kleiner Kondensator wirkt nur wenige Millimeter weit. Hier ist er bezahlt und bestückt, aber ohne Nutzen, und irgendwo fehlt er.', advice: 'An den Versorgungspin setzen, für den er im Schaltplan gedacht ist.'
  })
  if (big.length) out.push({
    key: 'reglerkondensator', part: 'anordnung', level: big.some(d => d.gap > LIMITS.powerCapFar) ? 'wichtig' : 'empfehlung', weight: 9, title: `Kondensator am Schaltregler ${big[0].ref} zu weit weg`, spots: big.map(spot),
    what: `${big.map(d => `${d.cap} sitzt ${mm(d.gap)} von ${d.ref} (${d.net})`).slice(0, 3).join(', ')}.`, why: 'Bei jedem Schalttakt springt der Strom über diese Strecke: Spannungsspitzen am Regler, Störungen auf der ganzen Platine und im Funk.',
    advice: `${list(big.map(d => d.cap))} direkt an den Anschluss setzen, auf derselben Seite und ohne Via dazwischen, die Masse auf kürzestem Weg zurück.`
  })
  if (far.length) {
    const many = lost.length >= 3 && lost.length >= all.length * 0.3, l = [...far].sort((a, b) => b.gap - a.gap), one = l.length === 1
    out.push({
      key: 'stuetzkondensator', part: 'anordnung', level: many ? 'wichtig' : lost.length || far.length >= 3 && far.length >= all.length * 0.2 ? 'empfehlung' : 'hinweis', weight: 4 + 4 * lost.length / all.length + Math.min(2, lost.length / 4), spots: l.map(spot),
      title: one ? `Stützkondensator an ${l[0].ref} zu weit vom Pin` : `${cap(num(l.length))} Stützkondensatoren zu weit vom Pin`, small: `${one ? 'Ein Stützkondensator' : `${cap(num(l.length))} Stützkondensatoren`} etwas weit vom Pin: ${list(l.map(d => `${d.cap} an ${d.ref} (${mm(d.gap)})`), 3)}`,
      what: `${l.slice(0, 3).map(d => `${d.cap} liegt ${mm(d.gap)} von ${d.ref} (${d.net})`).join(', ')}${l.length > 3 ? `, dazu ${num(l.length - 3)} weitere über ${mm(LIMITS.decap)}` : ''}. Üblich sind 1 bis 3 mm.`,
      why: 'Die Leitung bis zum Pin wirkt wie eine Spule: Der Baustein bekommt seine Stromspitze zu spät, die Versorgung bricht kurz ein. Das zeigt sich als seltener, schwer findbarer Absturz.', advice: `${one ? `${l[0].cap} neben den Versorgungspin von ${l[0].ref} setzen` : 'Je Versorgungspin einen Kondensator unmittelbar daneben setzen'}, mit eigenem Via zur Masse.${free(board, l)}`
    })
  } else if (P.decaps.length && !big.length && !lone.length) say('Stützkondensatoren', 'gut', `${P.decaps.length === 1 ? 'Der Versorgungsanschluss hat seinen' : `${P.decaps.length === 2 ? 'Beide' : `Alle ${P.decaps.length}`} gemessenen Versorgungsanschlüsse haben ihren`} Kondensator höchstens ${mm(Math.max(...P.decaps.map(d => d.gap), 1))} entfernt.`)
  const none = P.decapNone.worst; if (none.length) out.push({ key: 'ohne-kondensator', part: 'anordnung', level: 'hinweis', weight: 3, spots: none, title: 'Baustein ohne Stützkondensator', small: `${list(none.map(s => s.text), 3)}. Module bringen oft eigene mit, das Datenblatt sagt es`, what: '', why: '', advice: '' })
  const seen = new Set([...P.decaps, ...none.map(s => ({ ref: s.refs[0] }))].map(d => d.ref)), blind = board.footprints.filter(f => c.isIC(f) && !f.dnp && f.pads.length >= 5 && !seen.has(f.ref) && !NO_OWN_CAP.test(c.text(f)) && !isSwitcher(f) && ![...c.roles(f).values()].some(r => /^(GND|VSS)$/i.test(r)) && !isConnector(f) && f.pads.some(p => info.rails.has(p.net)))
  if (blind.length) say('Stützkondensatoren', 'nicht beurteilt', `${list(blind.map(f => f.ref))}: Versorgungspin nicht erkannt; sein Name (z. B. VDD) fehlt am Pin im Schaltplansymbol`)
}

function quartz({ board, c, info, box, out, say, name }: Ctx): boolean {
  // Ein fertiger Oszillator hat eine Versorgung: Sein Ausgang darf lang sein, Lastkondensatoren gibt es nicht
  const list = board.footprints.filter(f => isCrystal(f) && !isOscillator(f, n => info.rails.has(n) || (c.v(n) ?? 0) > 0) && f.pads.some(p => p.net > 0)); if (!list.length) return false
  const far: Spot[] = [], noisy: Spot[] = [], near: number[] = [], conv = converters(board)
  for (const f of list) {
    let worst: Spot | undefined
    for (const p of f.pads) {
      if (p.net <= 0 || info.ground.has(p.net) || info.rails.has(p.net)) continue
      // der Baustein am Netz, auch hinter einem Dämpfungswiderstand
      const reach = [p.net, ...(info.pads.get(p.net) ?? []).filter(q => /^R\d/i.test(q.f.ref) && q.f.pads.length === 2).map(q => q.f.pads.find(o => o !== q.p)!.net).filter(n => n > 0 && !info.ground.has(n))]
      const chip = reach.flatMap(n => info.pads.get(n) ?? []).filter(q => q.f !== f && q.f.pads.length > 4 && !isConnector(q.f)).map(q => ({ q, d: boxGap(padBox(p), padBox(q.p)) })).sort((a, b) => a.d - b.d)[0]
      if (chip && (!worst || chip.d > worst.value)) worst = { at: f.at, refs: [f.ref, chip.q.f.ref], net: name(p.net), value: r2(chip.d, 1), text: `Von ${f.ref} bis zum Taktpin von ${chip.q.f.ref} sind es ${mm(chip.d)}` }
    }
    if (worst) { near.push(worst.value); if (worst.value > LIMITS.xtal) far.push(worst) }
    for (const v of conv) { const d = boxGap(box(f), box(v.coil)); if (d < 3) noisy.push({ at: mid(f.at, v.coil.at), refs: [f.ref, v.coil.ref], value: r2(d, 1), text: `${f.ref} ${mm(d)} neben der Drossel ${v.coil.ref}` }) }
  }
  far.sort((a, b) => b.value - a.value)
  if (far.length) out.push({
    key: 'quarz', part: 'anordnung', level: far[0].value > LIMITS.xtalFar ? 'wichtig' : 'empfehlung', weight: 8, spots: far, title: `Quarz ${far[0].refs[0]} zu weit vom Taktpin`, what: `${far.map(s => s.text).join('. ')}. Üblich sind wenige Millimeter.`,
    why: 'Lange Quarzleitungen bringen Streukapazität und fangen Störungen ein. Der Takt läuft daneben, oder der Baustein startet bei Kälte nicht zuverlässig.', advice: `${far[0].refs[0]} mit seinen Lastkondensatoren direkt an die Taktpins von ${far[0].refs[1]} setzen, darunter durchgehende Masse, keine fremden Bahnen.`
  })
  else if (near.length) say('Quarz', 'gut', `${near.length === 1 ? `Der Quarz ${list[0].ref} sitzt` : 'Die Quarze sitzen'} dicht am Baustein (${mm(Math.max(...near))}).`)
  if (near.length < list.length) say('Quarz', 'nicht beurteilt', near.length ? 'Nicht zu jedem Quarz ist der Taktpin bekannt; sein Name (z. B. XIN) steht im Schaltplansymbol' : `Zu ${list[0].ref} ist kein Baustein mit Taktpin gefunden`)
  if (noisy.length) out.push({ key: 'quarz-drossel', part: 'anordnung', level: 'empfehlung', weight: 5, spots: noisy, title: `Quarz neben einer Speicherdrossel`, what: `${noisy.map(s => s.text).join(', ')}.`, why: 'Das Streufeld der Drossel koppelt in den Takt ein: Er zittert, Funk und schnelle Schnittstellen leiden.', advice: 'Quarz und Drossel auf verschiedene Seiten des Bausteins setzen.' })
  return true
}

function switchers({ board, out }: Ctx) {
  const l = analyzeHotLoops(board).loops.filter(x => x.status === 'ok'), wide = l.filter(x => x.area > LOOP_LIMITS.ok).sort((a, b) => b.area - a.area)
  if (wide.length) out.push({
    key: 'schaltschleife', part: 'anordnung', level: wide[0].area > LOOP_LIMITS.bad ? 'wichtig' : 'empfehlung', weight: 8, title: `Schaltschleife von ${wide[0].ref} zu groß`, spots: wide.map(x => ({ at: x.poly[0] ?? { x: 0, y: 0 }, refs: x.parts.map(p => p.ref), value: r2(x.area, 0), text: `${x.ref}: Schleife ${de(x.area, 0)} mm²` })),
    what: `${wide.map(x => `${x.ref} mit ${x.parts.slice(1).map(p => p.ref).join(', ')} umschließt ${de(x.area, 0)} mm²`).join('; ')}. Kompakte Regler bleiben unter ${LOOP_LIMITS.good} mm².`,
    why: 'In dieser Schleife springt der Strom bei jedem Takt. Je größer sie ist, desto stärker strahlt die Platine und desto höher sind die Spannungsspitzen am Schalter.', advice: 'Eingangskondensator, Schalter und Diode so eng wie möglich zusammenrücken, erst danach die Drossel und den Rest anordnen.'
  })
}

/** Abstand eines Rechtecks zur Platinenkante in eine Richtung; 0 = ragt darüber hinaus */
function toEdge(board: Board, z: Box, s: Side): number {
  const o = board.outline[0] ?? [], bb = board.bbox, m = centre(z), d = DIR[s], from = s === 'left' ? z[0] : s === 'right' ? z[2] : s === 'top' ? z[1] : z[3]
  const at = d.x ? m.x : m.y, sign = d.x || d.y, hits = o.flatMap((p, i) => { const q = o[(i + 1) % o.length], [a, b, u, v] = d.x ? [p.y - m.y, q.y - m.y, p.x, q.x] : [p.x - m.x, q.x - m.x, p.y, q.y]; if (a > 0 === b > 0) return []; const t = u + (v - u) * a / (a - b); return (t - at) * sign >= 0 ? [(t - from) * sign] : [] })
  return Math.max(0, hits.length ? Math.min(...hits) : s === 'left' ? z[0] - bb.minX : s === 'right' ? bb.maxX - z[2] : s === 'top' ? z[1] - bb.minY : bb.maxY - z[3])
}
/**
 * Steckrichtung auf der Platine, nur wenn sie belegt ist: ein Baumuster mit nachgeschlagener Steckseite, oder die Kontaktreihe liegt klar
 * hinten im Körper und die Regel „Körper ragt über die Pads" sagt dasselbe. Sonst bleibt sie offen; eine geratene Richtung gäbe falsche Rügen.
 */
function opening(f: Footprint, z: Box): Side | undefined {
  const pk = classify(f), rule = mouthOf(f); if (!pk.flat && pk.kind !== 'terminal' || pk.style === 'fpc') return undefined
  if (matingSide(f)) return rule
  const p = f.pads.filter(p => p.type === 'smd' && p.net >= 0 && p.num), min = Math.min(...p.map(q => q.size.x * q.size.y)), row = p.filter(q => q.size.x * q.size.y < 1.6 * min); if (row.length < 4 || pk.open === undefined) return undefined
  const dx = (z[0] + z[2]) / 2 - row.reduce((s, q) => s + q.at.x, 0) / row.length, dy = (z[1] + z[3]) / 2 - row.reduce((s, q) => s + q.at.y, 0) / row.length, w = z[2] - z[0], h = z[3] - z[1]
  const s: Side | undefined = Math.abs(dx) / w > Math.abs(dy) / h ? Math.abs(dx) > 0.2 * w ? dx > 0 ? 'right' : 'left' : undefined : Math.abs(dy) > 0.2 * h ? dy > 0 ? 'bottom' : 'top' : undefined
  const r = pk.open * Math.PI / 180, d = rotate({ x: Math.round(Math.cos(r)) * (f.side === 'bottom' ? -1 : 1), y: -Math.round(Math.sin(r)) }, f.rot), o: Side = Math.abs(d.x) >= Math.abs(d.y) ? d.x > 0 ? 'right' : 'left' : d.y > 0 ? 'bottom' : 'top'
  return s && s === o && (!rule || rule === s) ? s : undefined
}
const inside = (b: Board, p: Vec2) => !b.outline[0]?.length || pointInPoly(p.x, p.y, b.outline[0]) || p.x > b.bbox.minX - 6 && p.x < b.bbox.maxX + 6 && p.y > b.bbox.minY - 6 && p.y < b.bbox.maxY + 6
function plugs({ board, box, out, say }: Ctx) {
  const id = (f: Footprint) => `${f.lib} ${f.props.FootprintId ?? ''} ${f.value}`, cons = board.footprints.filter(f => isConnector(f) && !/^(TP|JP|SJ|FID|MP)\d/i.test(f.ref) && !f.dnp && inside(board, centre(box(f))) && f.pads.some(p => p.net > 0) && !LOOSE.test(f.lib.split(':').pop() ?? '') && !/^Module:/i.test(f.lib))
  const inner: { s: Spot; outside: boolean }[] = [], blocked: Spot[] = [], inward: Spot[] = [], blind: string[] = []; let edge = 0
  for (const f of cons) {
    const z = box(f), sides = (Object.keys(DIR) as Side[]).map(s => ({ s, d: toEdge(board, z, s) })), near = Math.min(...sides.map(x => x.d)), mouth = opening(f, z)
    if (near <= LIMITS.edge) edge++; else inner.push({ outside: OUTSIDE.test(id(f)) || f.pads.some(p => Math.max(p.drill?.d ?? 0, p.drill?.w ?? 0) >= 1.7), s: { at: centre(z), refs: [f.ref], value: r2(near, 1), text: `${f.ref} liegt ${mm(near)} von der nächsten Kante` } })
    if (!mouth) { const k = classify(f); if (k.flat || k.kind === 'usb' || k.kind === 'terminal') blind.push(f.ref); continue }
    // Vor der Öffnung: Streifen in Steckrichtung, so breit wie der Stecker
    const d = DIR[mouth], own = sides.find(x => x.s === mouth)!.d, len = Math.min(LIMITS.mouth, own); if (len < 1) continue
    const g = 0.4 * (d.x ? z[3] - z[1] : z[2] - z[0]), m = centre(z), lane: Box = d.x ? [d.x > 0 ? z[2] : z[0] - len, m.y - g, d.x > 0 ? z[2] + len : z[0], m.y + g] : [m.x - g, d.y > 0 ? z[3] : z[1] - len, m.x + g, d.y > 0 ? z[3] + len : z[1]]
    const stop = board.footprints.filter(o => o !== f && o.side === f.side && !o.noBody && o.pads.length && boxesMeet(lane, box(o)) && !boxesMeet(z, box(o)) && classify(o).h > 1.2)
    if (stop.length) blocked.push({ at: centre(lane), refs: [f.ref, ...stop.map(o => o.ref)], value: stop.length, text: `Vor der Öffnung von ${f.ref} steht ${list(stop.map(o => o.ref), 3)}` })
    else if (near <= LIMITS.edge && own > near + 10) inward.push({ at: centre(z), refs: [f.ref], value: r2(own, 0), text: `${f.ref} sitzt an der Kante, öffnet sich aber zur Platinenmitte` })
  }
  const bad = inner.filter(x => x.outside), soft = inner.filter(x => !x.outside)
  if (bad.length) out.push({
    key: 'stecker-innen', part: 'anordnung', level: bad.some(x => x.s.value > 15) ? 'wichtig' : 'empfehlung', weight: 7, spots: bad.map(x => x.s), title: bad.length === 1 ? `Stecker ${bad[0].s.refs[0]} sitzt mitten auf der Platine` : `${cap(num(bad.length))} Stecker sitzen mitten auf der Platine`, what: `${bad.slice(0, 4).map(x => x.s.text).join(', ')}.`,
    why: 'Im Gehäuse kommt man von außen nicht heran, das Kabel liegt über den Bauteilen, und beim Ziehen biegt sich die Platine.', advice: `${list(bad.map(x => x.s.refs[0]))} an die Kante setzen, Öffnung nach außen.`
  })
  if (soft.length) out.push({ key: 'stecker-klein-innen', part: 'anordnung', level: 'hinweis', weight: 2, spots: soft.map(x => x.s), title: 'Kleine Stecker im Platineninneren', small: `${list(soft.map(x => x.s.refs[0]))} ${soft.length === 1 ? 'sitzt' : 'sitzen'} im Platineninneren (${mm(Math.max(...soft.map(x => x.s.value)))} bis zur Kante). In Ordnung, wenn das Kabel im Gehäuse bleibt`, what: '', why: '', advice: '' })
  if (blocked.length) out.push({ key: 'stecker-verbaut', part: 'anordnung', level: 'wichtig', weight: 8, spots: blocked, title: `Stecker ${list(blocked.map(s => s.refs[0]))} verbaut`, what: `${blocked.map(s => s.text).join(', ')}.`, why: 'Der Gegenstecker lässt sich nicht oder nur mit Gewalt einstecken.', advice: 'Stecker an die Kante drehen oder die Teile davor wegrücken; vor der Öffnung bleibt die Länge des Gegensteckers frei.' })
  if (inward.length) out.push({ key: 'stecker-verkehrt', part: 'anordnung', level: 'empfehlung', weight: 6, spots: inward, title: `Stecker ${list(inward.map(s => s.refs[0]))} öffnet sich nach innen`, what: `${inward.map(s => s.text).join(', ')}.`, why: 'Das Kabel läuft über die Platine statt nach außen.', advice: 'Um 180° drehen. Vorher im 3D-Bild ansehen, wo die Öffnung wirklich sitzt.' })
  if (cons.length && !bad.length && !blocked.length && !inward.length && edge) say('Stecker', 'gut', edge === cons.length ? edge === 1 ? `Der Kabelstecker ${cons[0].ref} sitzt an der Kante.` : `${edge === 2 ? 'Beide' : `Alle ${edge}`} Kabelstecker sitzen an der Kante.` : `${edge} von ${cons.length} Kabelsteckern sitzen an der Kante.`)
  if (blind.length) say('Stecker', 'nicht beurteilt', `Steckrichtung von ${list(blind).replace('weitere', 'weiteren')}: am Footprint nicht belegt, im 3D-Bild ansehen`)
  const rest = board.footprints.filter(f => isConnector(f) && !f.dnp && !cons.includes(f) && LOOSE.test(f.lib.split(':').pop() ?? '')); if (!cons.length && rest.length) say('Stecker', 'nicht beurteilt', `${list(rest.map(f => f.ref))}: Stiftleisten dürfen überall sitzen, der Platz fürs Gegenstück ist nicht geprüft`)
}

/** Teile mit gerechnetem Dauerverlust ab LIMITS.hot; blind: Leistungsteile, deren Verlust ohne Strom offen ist – sie zählen nicht als kühl */
function hotParts({ board, c }: Ctx): { hot: Map<Footprint, number>; blind: string[] } {
  const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)])), hot = new Map<Footprint, number>(), blind: string[] = [], by = new Map(board.footprints.map(f => [f.ref, f] as const))
  for (const a of autoPowers({ board, pkgs, volts: c.volts, loss: lossOf(board) })) { const f = by.get(a.ref); if (!f || isConnector(f)) continue; if (a.how === 'offen') { if (/^(Q|T|U|IC|VR|PS|REG)$/.test(prefix(f)) && f.pads.length >= 3) blind.push(f.ref) } else if ((a.w ?? 0) >= LIMITS.hot) hot.set(f, a.w!) }
  return { hot, blind }
}
/** Der Name von Teil oder Netz sagt, dass der Fühler ein warmes Teil überwachen soll: Dann gehört er genau dorthin */
const WATCH = /(über|ueber)-?temp|over_?temp|\bOTP\b|(NTC|TEMP|TMP|T|TH|RT|PTC)_?-?(M?OS)?(FETS?|MOS|IGBT|PA|AMP|END|TRAFO|XFMR|COIL|SPULE|DROSSEL|REG|LDO|BUCK|BOOST|KK|HS|SINK|MOTOR|POWER|PWR|Q\d+|U\d+|L\d+)\b|endstufe|kühlk|kuehlk|heat_?sink|(FET|PA|SINK|DRV|BRIDGE|STAGE)_?(NTC|TEMP|TMP)/i
/** Feuchte- und CO2-Fühler messen immer die Luft */
const AIR = /\b(SHT|BM[EP]\d|HDC|AHT|HTU|SI70|SCD|SGP|DHT|SEN5)/i
function heat(x: Ctx): boolean {
  const { board, c, box, out, say, name } = x, { hot, blind } = hotParts(x), conv = converters(board), coils = new Set(conv.map(v => v.coil)), sw = new Set([...conv.map(v => v.ic), ...board.footprints.filter(isSwitcher)])
  /** Ein Schlitz dazwischen hält Wärme auf */
  const slit = (a: Vec2, b: Vec2) => board.outline.slice(1).some(l => l.some((p, i) => crosses(a, b, p, l[(i + 1) % l.length])))
  const warm: Spot[] = [], ask: Spot[] = [], cold: Spot[] = [], watch: string[] = []; let seen = 0
  for (const f of c.parts) {
    const t = c.text(f), temp = TEMP.test(t) || COLD.test(t), fine = FINE.test(t); if (!temp && !fine || isConnector(f)) continue
    seen++; const guard = WATCH.test(t) || f.pads.some(p => p.net > 0 && !x.info.ground.has(p.net) && WATCH.test(name(p.net))); if (temp && guard) { watch.push(f.ref); continue }
    for (const o of board.footprints) {
      const src = coils.has(o) || sw.has(o) || prefix(o) === 'L' && [...coils].some(k => k.ref === o.ref); if (o === f || !src && !(temp && hot.has(o))) continue
      const d = boxGap(box(f), box(o)); if (d > (temp ? LIMITS.sensor : LIMITS.sensorNear) || slit(f.at, o.at)) continue
      const s: Spot = { at: mid(f.at, o.at), refs: [f.ref, o.ref], value: r2(d, 1), text: `${f.ref} (${f.value}) ${mm(d)} neben ${o.ref}${hot.has(o) ? ` mit ${de(hot.get(o)!)} W` : coils.has(o) ? ' (Speicherdrossel)' : ' (Schaltregler)'}` }
      if (temp) (AIR.test(t) || COLD.test(t) ? warm : ask).push(s); else cold.push(s)
    }
  }
  warm.sort((a, b) => a.value - b.value); ask.sort((a, b) => a.value - b.value); cold.sort((a, b) => a.value - b.value)
  if (warm.length) out.push({ key: 'fuehler-waerme', part: 'anordnung', level: warm[0].value < LIMITS.sensorNear ? 'wichtig' : 'empfehlung', weight: 7, spots: warm, title: `Temperaturfühler ${list(warm.map(s => s.refs[0]), 2)} neben einer Wärmequelle`, what: `${warm.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Der Fühler misst die Platine statt der Umgebung, leicht einige Grad zu viel, und je nach Last unterschiedlich. In der Firmware lässt sich das nicht sauber herausrechnen.', advice: 'Fühler an den Rand oder in eine Ecke weit weg von Regler und Spule setzen, möglichst mit einem Frässchlitz dazwischen und ohne Kupferfläche darunter.' })
  if (ask.length) out.push({ key: 'fuehler-frage', part: 'anordnung', level: 'empfehlung', weight: 6, spots: ask, title: `Soll ${list(ask.map(s => s.refs[0]), 2)} die Umgebung messen?`, what: `${ask.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Soll er das warme Teil überwachen, ist der Platz richtig. Soll er die Umgebung messen, zeigt er dort einige Grad zu viel.', advice: 'Für die Umgebung an den Rand setzen, weg von Regler und Spule. Überwacht er das Teil, das Netz danach benennen (z. B. NTC_FET), dann fragt das Gutachten nicht mehr.' })
  if (cold.length) out.push({ key: 'messung-drossel', part: 'anordnung', level: 'empfehlung', weight: 6, spots: cold, title: `Feine Messung ${list(cold.map(s => s.refs[0]), 2)} neben dem Schaltregler`, what: `${cold.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Streufeld und Schaltflanken koppeln in die Messleitungen ein, die letzten Stellen rauschen.', advice: 'Messbaustein und Schaltregler an entgegengesetzte Enden setzen.' })
  const dry: Spot[] = []
  for (const f of board.footprints) if (/^(C|CE)\d/i.test(f.ref) && f.pads.length === 2 && (ELKO.test(`${f.lib.split(':').pop()} ${f.value} ${f.descr ?? ''}`) && (faradOf(f) ?? 1e-5) >= 4e-6)) for (const [o, w] of hot) { const d = boxGap(box(f), box(o)); if (d < LIMITS.elko) dry.push({ at: mid(f.at, o.at), refs: [f.ref, o.ref], value: r2(w, 1), text: `${f.ref} ${mm(d)} neben ${o.ref} (${de(w)} W)` }) }
  dry.sort((a, b) => b.value - a.value)
  if (dry.length) out.push({ key: 'elko-waerme', part: 'anordnung', level: 'empfehlung', weight: 5, spots: dry, title: `Elko ${list(dry.map(s => s.refs[0]), 2)} neben einem heißen Teil`, what: `${dry.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Ein Elko trocknet mit der Wärme aus: Je 10 °C mehr halbiert sich seine Lebensdauer (Faustregel der Hersteller).', advice: `${list(dry.map(s => s.refs[0]))} einige Millimeter wegrücken oder auf die kühle Seite des Reglers setzen.` })
  if (blind.length) say('Wärme', 'nicht beurteilt', `Verlust von ${list(blind).replace('weitere', 'weiteren')} nicht bekannt; eintragen am Teil im Schritt „Strom & Wärme“, oder den Strom je Netz im „Layout“ unter „Strom je Leiterbahn“`)
  else if ((seen || hot.size) && !warm.length && !ask.length && !cold.length && !dry.length) say('Wärme', 'gut', `${hot.size ? `Um ${list([...hot.keys()].map(f => f.ref), 3)} (${de(Math.max(...hot.values()), 1)} W)` : 'Um die Fühler'} steht nichts, was Wärme schlecht verträgt.`)
  return seen > 0 || hot.size > 0 || blind.length > 0
}

/** Leistungspfad vom Versorgungsstecker über Sicherung, Diode, Schalter und Spule bis zum Regler: Weg der Teile gegen den direkten Weg */
function powerWay({ board, c, info, diag, out, good, name }: Ctx) {
  const off: Spot[] = [], wild: Spot[] = [], fine: string[] = [], started = new Set<Footprint>()
  const pads = (f: Footprint, n: number) => f.pads.filter(p => isPin(p) && p.net === n)
  const gap = (a: Pad[], b: Pad[]) => { let d = Infinity; for (const p of a) for (const q of b) d = Math.min(d, boxGap(padBox(p), padBox(q))); return d }
  /** Teil, durch das der Versorgungsstrom weiterfließt */
  const next = (f: Footprint, n: number): number | undefined => {
    const l = c.nets(f).filter(m => !c.gnd(m)), o = l.filter(m => m !== n); if (f.dnp || isConnector(f) || c.nets(f).some(c.gnd) && !c.isIC(f)) return undefined
    if (/^(F|FU|FB|L|NT)$/.test(prefix(f)) && o.length === 1) return o[0]
    if (/^R$/.test(prefix(f)) && o.length === 1 && Math.max(...f.pads.map(p => p.size.x * p.size.y)) >= 2.5 && /m(Ω|R|OHM)|^0?[.,]0\d|^R0/i.test(f.value)) return o[0]
    if (/^(D|Q|T)$/.test(prefix(f)) && o.some(m => info.rails.has(m))) return o.find(m => info.rails.has(m))
    return undefined
  }
  // Netzspannung und Stecker mit mehreren Aufgaben führt powerEntries nicht als Einspeisung: Hängt eine Sicherung daran, ist es ein Strompfad
  const fused = (n: number) => c.on(n).some(q => /^(F|FU)$/.test(prefix(q.f)))
  const starts = [...powerEntries(c).filter(e => e.role === 'ein'), ...c.parts.filter(isConnector).flatMap(f => c.nets(f).filter(n => !c.gnd(n) && fused(n)).map(net => ({ f, net })))]
  for (const e of starts) {
    if (started.has(e.f)) continue
    started.add(e.f)
    const way: { f: Footprint; in: number; out?: number }[] = [], seen = new Set<Footprint>([e.f]); let net = e.net, from = pads(e.f, e.net)
    for (let k = 0; k < 8; k++) {
      const cand = c.on(net).map(q => q.f).filter((f, i, l) => l.indexOf(f) === i && !seen.has(f)).map(f => ({ f, out: next(f, net), d: gap(from, pads(f, net)) })), step = cand.filter(q => q.out !== undefined).sort((a, b) => a.d - b.d)[0]
      if (!step) { const end = cand.filter(q => (c.isIC(q.f) || /^(PS|M|MOD|T)$/.test(prefix(q.f))) && q.f.pads.length >= 3).sort((a, b) => a.d - b.d)[0]; if (end) way.push({ f: end.f, in: net }); break }
      seen.add(step.f); way.push({ f: step.f, in: net, out: step.out }); from = pads(step.f, step.out!); net = step.out!
    }
    if (way.length < 2) continue
    // Abstecher: Ein Teil in der Kette zieht den Strom weit zur Seite und wieder zurück
    let sum = 0, prev = pads(e.f, e.net); const first = prev
    way.forEach((w, i) => {
      const inn = pads(w.f, w.in), d = gap(prev, inn); sum += d; if (w.out === undefined) return
      const o = pads(w.f, w.out), after = way[i + 1] ? pads(way[i + 1].f, w.out) : undefined
      if (after?.length) { const extra = d + gap(o, after) - Math.max(0, Math.min(...prev.flatMap(p => after.map(q => D(p.at, q.at))))); if (extra > Math.max(20, 0.3 * diag)) off.push({ at: w.f.at, refs: [w.f.ref, i ? way[i - 1].f.ref : e.f.ref, way[i + 1].f.ref], net: name(w.in), value: r2(extra, 0), text: `${w.f.ref} liegt abseits zwischen ${i ? way[i - 1].f.ref : e.f.ref} und ${way[i + 1].f.ref}, ${mm(extra)} Umweg` }) }
      prev = o
    })
    const end = way[way.length - 1], straight = gap(first, pads(end.f, end.in)), chain = [e.f.ref, ...way.map(w => w.f.ref)].join(' → ')
    if (sum > Math.max(40, 0.6 * diag) && sum > 2 * straight + 10 && !off.some(s => way.some(w => w.f.ref === s.refs[0]))) wild.push({ at: e.f.at, refs: [e.f.ref, ...way.map(w => w.f.ref)], net: name(e.net), value: r2(sum, 0), text: `${chain}: ${mm(sum)} Weg, direkt wären es ${mm(straight)}` })
    else if (sum < 0.35 * diag && way.length >= 3) fine.push(chain)
  }
  const l = [...off, ...wild].sort((a, b) => b.value - a.value)
  if (l.length) out.push({ key: 'leistungspfad', part: 'anordnung', level: l[0].value > 0.6 * diag ? 'wichtig' : 'empfehlung', weight: 8, spots: l, title: 'Der Strom der Versorgung läuft kreuz und quer', what: `${l.slice(0, 3).map(s => s.text).join('; ')}.`, why: 'Der volle Strom läuft unnötig weit: Er erwärmt das Kupfer, die Spannung fällt ab, und die große Schleife stört alles, was dazwischen liegt.', advice: `Die Teile in der Reihenfolge des Stroms hintereinander setzen: Stecker, Sicherung, Schutz, Filter, Regler. Hier zuerst ${list(l.map(s => off.includes(s) ? s.refs[0] : s.refs[1]), 3)} versetzen.` })
  else if (fine.length) good.push(`Der Versorgungsstrom läuft auf kurzem Weg durch ${fine[0]}.`)
}

function guards({ out, good }: Ctx, P: ReturnType<typeof placeMetrics>) {
  const far = P.protect.worst.filter(s => s.value > LIMITS.protect), fly = P.flyback.worst.filter(s => s.value > LIMITS.flyback).sort((a, b) => b.value - a.value)
  if (far.length) out.push({ key: 'schutz', part: 'anordnung', level: 'empfehlung', weight: 6, spots: far, title: `Überspannungsschutz ${list(far.map(s => s.refs[0]), 2)} weit vom Stecker`, what: `${far.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Eine Entladung am Stecker erreicht die Schaltung, bevor das Schutzbauteil greift.', advice: 'Schutzbauteil unmittelbar hinter den Stecker setzen, die Leitung erst zum Schutz, dann weiter zum Baustein führen.' })
  else if ((P.protect.value ?? 99) <= 4) good.push('Die Schutzbauteile sitzen direkt am Stecker.')
  if (fly.length) out.push({ key: 'freilauf', part: 'anordnung', level: fly[0].value > LIMITS.flybackFar ? 'empfehlung' : 'hinweis', weight: 6, spots: fly, title: fly.length === 1 ? `Freilaufdiode ${fly[0].refs[0]} weit von ${fly[0].refs[1] ?? 'der Last'}` : `${cap(num(fly.length))} Freilaufdioden weit von Schalter oder Klemme`, small: `Freilaufdiode etwas weit weg: ${list(fly.map(s => `${s.refs[0]} (${mm(s.value)} bis ${s.refs[1] ?? 'zur Last'})`), 3)}`, what: `${fly.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Beim Abschalten springt der Laststrom auf die Diode. Eine lange Schleife erzeugt dabei Spannungsspitzen am Transistor.', advice: 'Diode zwischen Transistor und Klemme setzen.' })
}

/** Kleinteile, die weit weg von allem stehen, zu dem sie gehören, und Rückführteiler fern vom Regler */
function groups({ board, c, info, diag, out, good, name }: Ctx, P: ReturnType<typeof placeMetrics>, R: ReturnType<typeof routeMetrics>) {
  const lost: Spot[] = [], fb: Spot[] = [], limit = Math.max(15, 0.15 * diag); let small = 0
  const FB = /^(V?FB\d?|ADJ|VSENSE)$/
  for (const f of c.parts) {
    if (!/^(R|C|D|Q|L|FB)$/.test(prefix(f)) || f.pads.length > 3 || isConnector(f)) continue
    // Pull-up, Pull-down und Vorwiderstand an einer Schiene: Wo sie sitzen, ist fast egal
    const fixed = prefix(f) === 'R' && f.pads.some(p => info.ground.has(p.net) || info.rails.has(p.net)); let best = Infinity, who = '', net = 0
    for (const p of f.pads) {
      const l = info.pads.get(p.net) ?? []; if (p.net <= 0 || info.ground.has(p.net) || l.length < 2 || l.length > 6) continue
      for (const q of l) if (q.f !== f) { const d = boxGap(padBox(p), padBox(q.p)); if (d < best) { best = d; who = q.f.ref; net = p.net } if (/^R$/.test(prefix(f)) && c.isIC(q.f) && FB.test(c.roles(q.f).get(q.p.num) ?? '') && d > LIMITS.feedback) fb.push({ at: p.at, refs: [f.ref, q.f.ref], net: name(p.net), value: r2(d, 1), text: `${f.ref} liegt ${mm(d)} vom Rückführpin von ${q.f.ref}` }) }
    }
    if (best < Infinity) { small++; if (best > limit && !fixed && !/LED/i.test(c.text(f))) lost.push({ at: f.at, refs: [f.ref, who], net: name(net), value: r2(best, 0), text: `${f.ref} liegt ${mm(best)} von ${who} (${name(net)})` }) }
  }
  lost.sort((a, b) => b.value - a.value)
  if (fb.length) out.push({ key: 'rueckfuehrung', part: 'anordnung', level: 'empfehlung', weight: 6, spots: fb, title: `Rückführteiler weit von ${fb[0].refs[1]}`, what: `${fb.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Die Rückführleitung ist hochohmig und fängt Störungen auf; der Regler regelt sie als Ausgangswelligkeit nach.', advice: 'Beide Teilerwiderstände direkt an den Rückführpin setzen, nur die Leitung zum Ausgang darf lang sein.' })
  if (lost.length) { const many = lost.length >= 4 && lost.length >= small * 0.08; out.push({ key: 'kleinteile', part: 'anordnung', level: many ? lost.length >= small * 0.25 ? 'wichtig' : 'empfehlung' : 'hinweis', weight: 4 + 6 * lost.length / small, spots: lost, title: `${cap(num(lost.length))} Kleinteile stehen nicht bei ihrem Baustein`, small: `Abseits von ihrem Partner: ${lost.slice(0, 3).map(s => `${s.refs[0]} (${mm(s.value)} bis ${s.refs[1]})`).join(', ')}${lost.length > 3 ? ` und ${num(lost.length - 3)} weitere` : ''}`, what: `${lost.slice(0, 3).map(s => s.text).join(', ')}${lost.length > 3 ? `, dazu ${num(lost.length - 3)} weitere` : ''}.`, why: 'Zusammengehörige Teile sind über die Platine verstreut: lange Leitungen, viele Kreuzungen, und bei der Fehlersuche findet man die Schaltung nicht wieder.', advice: 'Jede Funktion als Gruppe um ihren Baustein setzen und erst danach die Gruppen zueinander schieben.' }) }
  // Luftlinien überkreuzen sich stark: Meist steht ein Baustein verdreht. Ist verlegt, ist das Problem schon gelöst; dann bleibt es bei einer Zeile
  const x = P.crossings.value
  if (x !== null && x > 1 && P.crossings.n >= 12 && !R.measured) { const t = bestTurn(board, info); out.push({ key: 'kreuzungen', part: 'anordnung', level: x > 2 ? 'wichtig' : 'empfehlung', weight: 5 + Math.min(3, x), spots: t ? [{ at: t.f.at, refs: [t.f.ref], value: t.now - t.then, text: `${t.f.ref} um ${t.deg}° drehen` }] : P.crossings.worst, title: 'Die Verbindungen überkreuzen sich stark', what: `Im Mittel kreuzt jede Verbindung ${de(x)} andere${t ? `. Allein ${t.f.ref} verursacht ${t.now} Kreuzungen, um ${t.deg}° gedreht wären es ${t.then}` : ''}. Gut geordnete Platinen bleiben unter 0,5.`, why: 'Jede Kreuzung kostet einen Lagenwechsel: mehr Vias, zerschnittene Masse, längere Wege.', advice: t ? `${t.f.ref} um ${t.deg}° drehen, dann die Teile rundherum nachziehen.` : 'Bausteine so drehen und tauschen, dass die Anschlüsse einander gegenüberliegen, bevor verlegt wird.' }) }
  else if (x !== null && x > 1.5 && (R.vias.value ?? 0) > 1) out.push({ key: 'kreuzungen', part: 'anordnung', level: 'hinweis', weight: 2, spots: P.crossings.worst, title: 'Viele Kreuzungen', small: `Im Mittel kreuzt jede Verbindung ${de(x)} andere, darum die vielen Lagenwechsel. Bei einer neuen Fassung zuerst die Bausteine drehen und tauschen`, what: '', why: '', advice: '' })
  else if (x !== null && x < 0.35 && P.crossings.n >= 30) good.push('Die Gruppen liegen in der Reihenfolge des Signals, kaum Leitungen kreuzen sich.')
}
/** Baustein, bei dem eine Drehung die meisten Kreuzungen spart */
function bestTurn(board: Board, info: ReturnType<typeof netInfo>) {
  const links = new Map<Footprint, { net: number; own: Vec2; to: Vec2 }[]>(), lines: { net: number; a: Vec2; b: Vec2; fa: Footprint; fb: Footprint }[] = []
  for (const [n, l] of info.pads) if (!info.ground.has(n) && !info.rails.has(n) && l.length > 1 && l.length <= 4) for (let i = 1; i < l.length; i++) {
    const q = l.slice(0, i).reduce((m: NetPad, z) => D(z.p.at, l[i].p.at) < D(m.p.at, l[i].p.at) ? z : m); if (q.f === l[i].f) continue
    lines.push({ net: n, a: l[i].p.at, b: q.p.at, fa: l[i].f, fb: q.f })
    for (const [u, v] of [[l[i], q], [q, l[i]]]) if (u.f.pads.length >= 8) links.set(u.f, [...(links.get(u.f) ?? []), { net: n, own: u.p.at, to: v.p.at }])
  }
  if (lines.length > 2000) return undefined
  let best: { f: Footprint; deg: number; now: number; then: number } | undefined
  for (const [f, l] of links) {
    if (l.length < 5 || isConnector(f) || isAntenna(f)) continue
    const rest = lines.filter(z => z.fa !== f && z.fb !== f), z = f.pads.map(p => p.at), m = { x: (Math.min(...z.map(p => p.x)) + Math.max(...z.map(p => p.x))) / 2, y: (Math.min(...z.map(p => p.y)) + Math.max(...z.map(p => p.y))) / 2 }
    const count = (deg: number) => {
      const s = Math.round(Math.sin(deg * Math.PI / 180)), k = Math.round(Math.cos(deg * Math.PI / 180)), p = l.map(q => ({ ...q, own: { x: m.x + k * (q.own.x - m.x) + s * (q.own.y - m.y), y: m.y - s * (q.own.x - m.x) + k * (q.own.y - m.y) } })); let h = 0
      p.forEach((q, i) => { for (const o of p.slice(i + 1)) if (o.net !== q.net && crosses(q.own, q.to, o.own, o.to)) h++; for (const o of rest) if (o.net !== q.net && crosses(q.own, q.to, o.a, o.b)) h++ }); return h
    }
    const now = count(0), t = [90, 180, 270].map(deg => ({ deg, then: count(deg) })).sort((a, b) => a.then - b.then)[0]
    if (now - t.then >= 8 && t.then <= now * 0.6 && (!best || now - t.then > best.now - best.then)) best = { f, deg: t.deg, now, then: t.then }
  }
  return best
}

/** Kopf und Scheibe über dem Loch: Zylinderkopf ISO 4762 (M2,5 4,5 mm, M3 5,5 mm, M4 7 mm), Scheibe ISO 7089 (6, 7 und 9 mm) */
const SCREW = [{ from: 2.4, to: 2.95, name: 'M2,5', head: 4.5, washer: 6 }, { from: 2.95, to: 3.8, name: 'M3', head: 5.5, washer: 7 }, { from: 3.8, to: 4.8, name: 'M4', head: 7, washer: 9 }]
function screws({ board, box, out, good }: Ctx) {
  /** Liegendes Teil mit Fahne: Das Loch daneben hält seinen Kühlkörper, nicht die Platine */
  const tab = (f: Footprint) => /TO-?2(20|47|18)/i.test(f.lib) && !!classify(f).flat
  const hit: Spot[] = [], wash: Spot[] = []; let n = 0
  for (const h of board.footprints) {
    const p = h.pads.length === 1 || /MountingHole/i.test(h.lib) ? h.pads.find(p => p.drill && p.drill.d >= 2.4 && !p.drill.w) : undefined, s = p && SCREW.find(s => p.drill!.d >= s.from && p.drill!.d < s.to); if (!p || !s || p.net > 0 && !netInfo(board).ground.has(p.net) || isConnector(h) || !/MountingHole|^(H|MH|BL|M|HOLE)\d/i.test(`${h.ref} ${h.lib}`) && !/MountingHole/i.test(h.lib)) continue
    n++; const at: Box = [p.at.x, p.at.y, p.at.x, p.at.y]
    for (const f of board.footprints) { if (f === h || !f.pads.length || f.noBody || f.role || /^(FID|TP|LOGO)/i.test(f.ref) || tab(f)) continue; const d = boxGap(at, box(f)); if (d >= s.washer / 2 || d === 0 && area(box(f)) > 200) continue; const z: Spot = { at: p.at, refs: [h.ref, f.ref], value: r2(d, 1), text: `${f.ref} ${mm(d)} neben der Mitte von ${h.ref} (${s.name})` }; (d < s.head / 2 - 0.25 ? hit : wash).push(z) }
  }
  if (hit.length) out.push({ key: 'schraube', part: 'anordnung', level: 'wichtig', weight: 7, spots: hit, title: `Schraubenkopf stößt an ${list(hit.map(s => s.refs[1]), 2)}`, what: `${hit.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Der Schraubenkopf sitzt auf dem Bauteil auf: Es bricht beim Festziehen, oder die Schraube lässt sich nicht einsetzen.', advice: 'Teile aus dem Kreis um das Befestigungsloch herausrücken (M3: 3,5 mm von der Lochmitte).' })
  else if (wash.length) out.push({ key: 'scheibe', part: 'anordnung', level: 'hinweis', weight: 2, spots: wash, title: 'Keine Unterlegscheibe möglich', small: `Unter ${list(wash.map(s => s.refs[0]), 3)} passt keine Unterlegscheibe, ${list(wash.map(s => s.refs[1]), 3)} ${wash.length === 1 ? 'steht' : 'stehen'} zu nah`, what: '', why: '', advice: '' })
  else if (n >= 3) good.push(`Um die ${n} Befestigungslöcher ist Platz für Schraubenkopf und Scheibe.`)
}

// ================================================================ Verlegung
/** away: Messleitungen auf einer Platine mit Schaltknoten; sie dürfen dem Störer ausweichen */
function detours({ board, info, diag, out, good, name }: Ctx, R: ReturnType<typeof routeMetrics>, away: Map<number, string>) {
  const fast = fastNets(board), sense = (n: number) => fast.has(n), least = Math.max(12, 0.12 * diag)
  // Ein Bus darf seine Teilnehmer in anderer Reihenfolge abfahren: Als Umweg zählt nur, was das ganze Netz länger macht
  const copper = new Map<number, number>(); for (const t of board.tracks) copper.set(t.net, (copper.get(t.net) ?? 0) + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y))
  const spare = (w: typeof R.ways[number]) => (info.pads.get(w.net)?.length ?? 0) <= 2 ? w.len - w.d : Math.min(w.len - w.d, (copper.get(w.net) ?? 0) - direct(board, w.net)), used = new Set<number>()
  const l = R.ways.filter(w => w.a.f !== w.b.f && !away.has(w.net) && !info.rails.has(w.net) && !info.ground.has(w.net) && w.len >= 2 * w.d && w.len - w.d >= least && spare(w) >= least).sort((a, b) => spare(b) - spare(a)).filter(w => !used.has(w.net) && !!used.add(w.net))
  if (!l.length) { if (R.measured >= 20 && (R.detour90.value ?? 9) <= 2) good.push('Die Leitungen laufen ohne größere Umwege.'); return }
  const extra = l.reduce((s, w) => s + w.len - w.d, 0), bad = l.filter(w => sense(w.net) || spare(w) > 0.35 * diag), spots = l.map((w): Spot => ({ at: mid(w.a.p.at, w.b.p.at), refs: [...new Set([w.a.f.ref, w.b.f.ref])], net: name(w.net), value: r2(w.len / w.d, 1), text: `${name(w.net)} von ${w.a.f.ref} nach ${w.b.f.ref}: ${mm(w.len)} statt ${mm(w.d)}` }))
  out.push({
    key: 'umwege', part: 'verlegung', level: bad.length || l.length >= 3 && l.length >= R.measured * 0.02 ? 'empfehlung' : 'hinweis', weight: 3 + Math.min(4, 40 * l.length / R.measured) + (bad.length ? 1 : 0), spots, title: l.length === 1 ? `Umweg bei ${name(l[0].net)}` : `${cap(num(l.length))} Leitungen mit großem Umweg`, small: `${l.length === 1 ? 'Umweg' : `${cap(num(l.length))} Umwege`}: ${spots.slice(0, 3).map(s => s.text).join(', ')}`,
    what: `${spots.slice(0, 3).map(s => s.text).join(', ')}${l.length > 3 ? `, dazu ${num(l.length - 3)} weitere` : ''}. Zusammen ${mm(extra)} mehr als der direkte Weg.`, why: 'Jeder Umweg belegt Platz, zerschneidet Masseflächen und fängt mehr Störungen auf; bei schnellen Signalen verschiebt er die Flanke.', advice: 'Diese Netze noch einmal verlegen. Steht etwas im Weg, zuerst das Teil verschieben oder einen Lagenwechsel an der Engstelle zulassen.'
  })
}
function planes({ board, out, say, name }: Ctx) {
  const pc = planeCuts(board), long = pc.cuts.filter(x => x.length >= 5), sum = pc.cuts.reduce((s, x) => s + x.length, 0), side = Math.sqrt(netInfo(board).area), rf = rfNear(board)
  const spots = long.map((x): Spot => ({ at: x.at, refs: [], net: name(x.net), layer: x.layer, value: r2(x.length, 0), text: `${name(x.net)} auf ${x.layer}, ${mm(x.length)}` }))
  if (long.length) out.push({ key: 'masseebene', part: 'verlegung', level: sum > 0.15 * side ? 'empfehlung' : 'hinweis', weight: 5 + Math.min(3, sum / side), spots, title: 'Bahnen zerschneiden die Masseebene', small: `In der Masseebene liegen ${list(spots.map(s => s.text), 3)}`, what: `${list(spots.map(s => s.text), 4)}.`, why: 'Jede Bahn in der Ebene ist ein Schlitz. Der Rückstrom der Leitungen darüber muss außen herum, das macht Schleifen und Störungen.', advice: 'Diese Bahnen auf eine Außenlage legen; wo es nicht geht, den Schlitz kurz halten und parallel zum Strom führen.' })
  else if (pc.planes.length) say('Masseflächen', 'gut', pc.cuts.length ? `In ${list(pc.planes)} liegen nur kurze Bahnstücke (zusammen ${mm(sum)}).` : pc.planes.length === 1 ? `Die Masseebene ${pc.planes[0]} ist nicht zerschnitten.` : `Die Masseebenen ${list(pc.planes)} sind nicht zerschnitten.`)
  if (rf.length) out.push({ key: 'hf', part: 'verlegung', level: rf.reduce((s, x) => s + x.value, 0) > 5 ? 'empfehlung' : 'hinweis', weight: 6, veto: true, spots: rf, title: 'Fremde Bahn dicht an der Antennenleitung', small: `Dicht an der HF-Leitung: ${rf[0].text}`, what: `${rf.slice(0, 2).map(s => s.text).join('; ')}.`, why: 'Sie verschiebt die Impedanz und koppelt Störungen ein: weniger Reichweite.', advice: 'Drei Bahnbreiten Abstand halten und den Zwischenraum mit Masse und Vias füllen.' })
}
function pairs({ out, good }: Ctx, R: ReturnType<typeof routeMetrics>) {
  const fast = R.pairs.filter(p => p.fast && !p.apart), apart = fast.filter(p => p.coupled < 0.35 && Math.max(p.lenP, p.lenN) >= 12), long = fast.filter(p => !apart.includes(p) && (p.detour ?? 1) > 2 && Math.max(p.lenP, p.lenN) >= 25)
  const spot = (p: typeof fast[number], text: string): Spot => ({ at: p.at, refs: [], net: p.p, value: p.coupled, text })
  if (apart.length) out.push({ key: 'paar', part: 'verlegung', level: 'empfehlung', weight: 6, spots: apart.map(p => spot(p, `${p.p}/${p.n}: nur ${Math.round(100 * p.coupled)} % nebeneinander`)), title: `Datenpaar ${apart[0].p}/${apart[0].n} läuft getrennt`, what: `${apart.map(p => `${p.p}/${p.n} liegt nur auf ${Math.round(100 * p.coupled)} % von ${mm(Math.max(p.lenP, p.lenN))} nebeneinander`).slice(0, 3).join(', ')}.`, why: 'Die Impedanz stimmt nicht, das Paar strahlt und verliert Störabstand: Aussetzer bei langen Kabeln.', advice: 'Beide Leitungen gemeinsam vom Stecker bis zum Baustein führen, gleich breit, gleich viele Vias.' })
  else if (fast.length && fast.every(p => p.coupled >= 0.55 && p.viasP === p.viasN)) good.push(`${fast.length === 1 ? `Das Datenpaar ${fast[0].p}/${fast[0].n} läuft` : `Die ${fast.length} Datenpaare laufen`} sauber nebeneinander.`)
  if (long.length) out.push({ key: 'paar-umweg', part: 'verlegung', level: 'hinweis', weight: 3, spots: long.map(p => spot(p, `${p.p}/${p.n}`)), title: 'Datenpaar mit Umweg', small: `Das Paar ${long[0].p}/${long[0].n} ist ${de(long[0].detour!)}-mal so lang wie nötig`, what: '', why: '', advice: '' })
}
/** Spannungsabfall einer Schiene; ohne bekannten Strom nur, wenn der Weg auch für wenig Strom zu dünn ist */
/** told: Netze, deren Bahn schon als zu schwach für den Strom gemeldet ist */
function supply({ board, c, out }: Ctx, R: ReturnType<typeof routeMetrics>, told: ReadonlySet<string>) {
  const bad: { s: Spot; hard: boolean }[] = []
  for (const r of R.rails) {
    if (told.has(r.net)) continue
    const i = board.nets.findIndex((_, k) => netShown(board, k) === r.net), a = c.amps(i), v = Math.abs(c.v(i) ?? 3.3) || 3.3, drop = a !== undefined ? a * r.ohm / 1000 : undefined
    if (drop !== undefined ? drop <= 0.03 * v : r.ohm < 250 * Math.max(1, v / 3.3)) continue
    bad.push({ hard: drop !== undefined && drop > 0.06 * v, s: { at: r.at, refs: [r.from.split('.')[0], r.to.split('.')[0]], net: r.net, value: r.ohm, text: `${r.net} von ${r.from.split('.')[0]} nach ${r.to.split('.')[0]}: ${de(r.ohm, 0)} mΩ, schmalste Stelle ${de(r.narrow, 2)} mm${drop !== undefined ? `, bei ${de(a!)} A fallen ${de(1000 * drop, 0)} mV ab` : ''}` } })
  }
  if (bad.length) out.push({ key: 'versorgung', part: 'verlegung', level: bad.some(b => b.hard) ? 'wichtig' : 'empfehlung', weight: 6, spots: bad.map(b => b.s), title: `Versorgung ${list(bad.map(b => b.s.net!), 3)} dünn geführt`, what: `${bad.slice(0, 3).map(b => b.s.text).join('; ')}.`, why: 'Unter Last kommt am Ende der Leitung weniger Spannung an, und die Verbraucher stören sich gegenseitig.', advice: 'Als Fläche oder breiten Stamm mit kurzen Abzweigen führen, den Lagenwechsel mit mehreren Vias.' })
}
/** Unsaubere Stellen je 100 Verbindungen, ab denen es ein eigener Punkt wird */
const MESSY = 25
function tidy({ board, info, out, good }: Ctx, R: ReturnType<typeof routeMetrics>) {
  // Unter einem Zwanzigstel Millimeter sieht es niemand; in Flächennetzen ist die Bahn nur eine Anbindung
  const l = untidy(board).filter(x => !info.ground.has(x.net) && !info.plane.has(x.net) && (x.off ?? 1) >= 0.05), n = l.length, u = 100 * n / (R.connections || 1), spots = [...l.map((x): Spot => ({ at: x.at, refs: x.refs.filter(Boolean), net: netShown(board, x.net), layer: x.layer, value: x.off ?? 0, text: x.text }))].sort((a, b) => b.value - a.value)
  if (n >= 8 && u > MESSY) out.push({ key: 'unsauber', part: 'verlegung', level: 'empfehlung', weight: 2 + Math.min(3, u / 15), spots, title: `${cap(num(n))} unsaubere Stellen in den Leitungen`, what: `${spots.slice(0, 3).map(s => s.text).join(', ')}, dazu ${num(n - 3)} ähnliche.`, why: 'Mini-Knicke, Versätze und Bahnen an der Padkante funktionieren meist, wirken aber unfertig, und an der Kante bleibt weniger Kupfer am Pad.', advice: 'Bahn mittig aus dem Pad führen, Versätze begradigen. In EasyEDA genügt es oft, das kurze Stück zu löschen und neu zu ziehen.' })
  else if (n) out.push({ key: 'unsauber', part: 'verlegung', level: 'hinweis', weight: 1, spots, title: 'Einzelne unsaubere Stellen', small: `${n === 1 ? 'Eine unsaubere Stelle' : `${cap(num(n))} unsaubere Stellen`} (Mini-Knick oder Bahn an der Padkante), z. B. ${spots[0].text}`, what: '', why: '', advice: '' })
  else if (R.measured >= 20) good.push('Die Leitungen sind sauber geführt, ohne Mini-Knicke und Versätze.')
  const power = new Set(board.footprints.filter(f => /^(Q|U|IC|D|V)\d/i.test(f.ref) || /^T\d/i.test(f.ref) && f.pads.length <= 5).map(f => f.ref)), p = R.underPower.worst.filter(s => s.value > 3 && power.has(s.refs[0])), b = R.between.worst; if (p.length) out.push({ key: 'unter-schalter', part: 'verlegung', level: 'hinweis', weight: 2, spots: p, title: 'Bahn unter einem Leistungsteil', small: `${p.slice(0, 2).map(s => s.text).join(', ')}: Die Wärmefläche ist dort unterbrochen`, what: '', why: '', advice: '' })
  if ((R.between.value ?? 0) > 2 && b.length >= 2) out.push({ key: 'zwischen-pads', part: 'verlegung', level: 'hinweis', weight: 1, spots: b, title: 'Bahnen zwischen den Pads kleiner Teile', small: `${cap(num(b.length))} Bahnen laufen zwischen den Pads kleiner Teile hindurch (${list(b.flatMap(s => s.refs), 4)}): beim Löten von Hand leicht eine Brücke`, what: '', why: '', advice: '' })
  if (R.looseEnds.value) out.push({ key: 'lose-enden', part: 'verlegung', level: 'hinweis', weight: 2, spots: R.looseEnds.worst, title: 'Lose Bahnenden', small: `${R.looseEnds.value === 1 ? 'Ein loses Bahnende' : `${R.looseEnds.value} lose Bahnenden oder Vias`}: Reste einer Änderung, löschen`, what: '', why: '', advice: '' })
}
