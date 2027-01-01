// Schrittweise Prüfung für jede KI, auch eine kleine: Aus den Blöcken des geführten Durchgangs (guided.ts) werden kleine Aufgaben. Jede Zeile bringt die
// Beschaltung, die schon gerechneten Zahlen und eine Frage mit. Eine Antwort gilt nur mit Beleg (evidence.ts); jeder Fund kommt einmal zur Gegenprobe
// zurück. Das Ergebnis steht in Board.judged, dort lesen es auch release_check und das Fenster. „Nicht geprüft" wird nie zu „in Ordnung".
import { BoardMemo } from '../memo'
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { neededWidth } from '../current/ampacity'
import { ohmOf } from '../parts/resolve'
import { vrefOf } from '../sim/models'
import { chipTable } from './chipReview'
import { deratingChecks, limitCtx, show, type LimitCheck, type LimitCtx } from './derating'
import { checkFault, checkOk, cited, factsOf, isReport, namesFlaw, netOf, placeOf, saidText, type Claim, type Facts, type FaultKind } from './evidence'
import { formerPoint } from './reviewTrail'
import { againstOf, currentJudged, findFresh, findPrint, FOUND, guidedState, MOVED, guidedBlocks, LINE_MAX, NO_SPOT, samePrint, spotPrint, succeed, versionsOf, type GuidedPoint, type Judged, type JudgedLine, type JudgeVerdict, type LineState } from './guided'
import { designReview, openPoints, type ReviewFinding } from './review'
import { par, tools } from './valueRules'

export interface StepLine {
  /** Punkt des geführten Durchgangs, zu dem die Zeile gehört */
  point: GuidedPoint
  /** bleibt gleich, solange Pin und Spannung gleich bleiben */
  key: string
  text: string
  /** von BoardLab gerechnet oder geprüft */
  calc: string[]
  ask: string
  /** hier fehlt eine Angabe: nicht zu fragen, steht als „nicht geprüft" im Bericht */
  gap?: string
  refs: string[]
}
export interface Step { id: string; title: string; info: string[]; lines: StepLine[]; messages: { id: string; text: string }[] }
export interface Plan { steps: Step[]; facts: Facts; /** Kurzfassung von allem, was BoardLab gemeldet hat */ said: string; found: ReviewFinding[]; /** nicht geprüft, mit den betroffenen Teilen */ gaps: [string, string[]][]; /** Versorgungen ohne bekannte Spannung: Ohne sie bleibt vieles ungerechnet */ rails: string[] }

/** So viel passt in einen Schritt, damit auch ein kleines Modell jede Zeile beurteilt statt zu überfliegen */
const LINES = 8, CHARS = 4200
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
/** Eine beantwortbare Zeile wird nie gekürzt, sondern geteilt: an Trennzeichen, jeder Teil nennt den Anfang */
const wrap = (t: string): string[] => {
  if (t.length <= LINE_MAX) return [t]
  const head = t.split(':')[0].slice(0, 120), out: string[] = []; let rest = t
  while (rest.length > LINE_MAX) { const at = Math.max(...[' | ', ', ', ' + ', ' '].map(s => { const i = rest.lastIndexOf(s, LINE_MAX - 200); return i > LINE_MAX / 2 ? i + s.length : 0 })) || LINE_MAX - 200; out.push(rest.slice(0, at).trimEnd()); rest = `${head}, Teil ${out.length + 1}: ${rest.slice(at)}` }
  return [...out, rest]
}
const cut = (t: string, n: number) => t.length > n ? `${t.slice(0, n - 1)}…` : t
export const hash = (t: string): string => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36) }

/** Worauf es an einem Anschluss ankommt, nach seinem Namen. Allgemeines Fachwissen, keine Grenzwerte */
const ASK: [RegExp, string][] = [
  [/^(EP|EPAD|[ADP]?GND|VSS|V-|VEE)/, 'Gehört dieser Anschluss an Masse?'],
  [/^#?N?(EN|ENABLE|SHDN|CE|RUN|UVLO|ON\/?OFF|STBY|SLEEP|NSLEEP)/, 'Schaltet der Pegel bei kleinster und größter Versorgung sicher, und bleibt er unter dem Grenzwert des Pins?'],
  [/^#?N?(RST|RESET|MR|NRST|MCLR)/, 'Ist der Pegel in Ruhe richtig, und passen Pull-up und Kondensator?'], [/^V?(FB|SENSE|ADJ)|FEEDBACK/, 'Stellt der Teiler mit der Referenzspannung dieses Typs die gewünschte Ausgangsspannung ein? Mit calc rechnen.'],
  [/^(BST|BOOT|CB$|VB$|HB$|VCP|CP)/, 'Hängt der Bootstrap- oder Pumpkondensator richtig, mit passendem Wert?'], [/^(SW|LX|PH|PHASE)\d?$/, 'Hängen Drossel, Diode und Bootstrap-Kondensator richtig am Schaltknoten?'],
  [/^(SS|RT|CT|COMP|TH|ITH|ILIM|ISET|PROG|IREF|TMR|TIMER|DT|OSC|RSET|CS\+?|ISENSE|ILM)/, 'Welchen Strom, welche Zeit oder Frequenz stellt der Wert ein, und passt das zur Schaltung? Mit calc rechnen.'],
  [/^(SDA|SCL)/, 'Ist die Leitung richtig zugeordnet, und passt der Pull-up?'], [/^(TXD?|RXD?|MISO|MOSI|SDI|SDO|SCK|SCLK|CS|SS|D[IO])\d?$/, 'Führt die Leitung zur richtigen Gegenseite (Eingang an Ausgang), mit passendem Pegel?'],
  [/^(CANH|CANL|D[+-]|DP|DM|USB_?D|A$|B$|RS485)/, 'Ist das Paar richtig herum, und stimmen Abschluss und Schutz?'], [/^P?V?IN\d?$|^VBUS$/, 'Liegt die Spannung im erlaubten Bereich dieses Typs, und reicht die Abblockung?'],
  [/^(IN|INP|INN|VIN)?[+-]$|^\+?IN[AB+-]?\d?[+-]?$|^V?IN[PN]/, 'Stimmen Polung, Verstärkung oder Schwelle? Mit calc rechnen.'],
  [/^([ADP]?V(CC|DD|IN|S|M|BAT|BUS|SYS|REF)|AVCC|VIO|IOVDD|DVDD|3V3|V\+|PVIN)/, 'Liegt die Spannung im erlaubten Bereich dieses Typs, und reicht die Abblockung?'], [/^(OUT|VOUT|VO)/, 'Passt die Spannung zu den Verbrauchern, und genügt der Ausgangskondensator?'],
  [/^(G|GATE|D|DRAIN|S|SOURCE|B|C|E)\d?$/, 'Ist der Transistor richtig herum, und stimmt die Ansteuerung?']
]
const askFor = (role: string) => ASK.find(([re]) => re.test(role.toUpperCase()))?.[1] ?? 'Richtiges Netz, richtiger Wert und richtige Seite für diesen Anschluss?'
const ASK_TOPIC: Record<string, string> = {
  typ: 'Ist das der richtige Typ, und passt die Pinfolge zum Datenblatt?', strom: 'Trägt das Kupfer den Strom an der engsten Stelle?', messung: 'Sitzt der Abgriff am Messwiderstand, und passt sein Wert zu Strom und Verstärkung?',
  schienen: 'Hält der Kondensator die Spannung mit Reserve, reicht die Kapazität, die übrig bleibt, und stimmt bei Elkos die Polung?',
  fuehler: 'Sitzt der Fühler bei der richtigen Wärmequelle, und passt sein Wert?', schutz: 'Ist das Schutzbauteil am richtigen Netz, richtig herum und mit passender Spannung?', beschaltung: 'Stimmt die Belegung, sind Versorgung, Masse und Paare richtig herum?'
}

/** Was sich an einem Netz ausrechnen lässt: Teiler, Pull-up, Zeitkonstante, Kondensatoren. Nur aus Werten der Platine */
export function netSums(c: LimitCtx, t: ReturnType<typeof tools>, n: number, self?: Footprint, near?: { x: number; y: number }): string[] {
  if (!n || c.gnd(n)) return []
  const out: string[] = [], rs = t.resAt(n).filter(r => r.f !== self && r.ohm !== undefined && r.ohm > 0 && r.to !== undefined), dn = rs.filter(r => c.gnd(r.to)), up = rs.filter(r => !c.gnd(r.to) && (c.v(r.to) ?? 0) > 0 && !t.divider(r.to) && !c.sw(r.to)), rest = rs.filter(r => !dn.includes(r) && !up.includes(r))
  const val = (l: typeof rs) => l.map(r => `${r.f.ref} ${show(r.ohm!, 'Ω')}`).join(' ∥ '), rail = up.length && up.every(r => r.to === up[0].to) ? up[0].to : 0
  if (rail && dn.length && !rest.length) {
    const a = par(up.map(r => r.ohm!)), b = par(dn.map(r => r.ohm!)), v = c.volts.get(rail)!, at = (u: number) => show(u * b / (a + b), 'V')
    out.push(`Teiler ${val(up)} von ${c.name(rail)} und ${val(dn)} nach Masse, unbelastet: ${v.min !== undefined && v.min !== v.v ? `${at(v.min)} bis ${at(v.v)} bei ${show(v.min, 'V')} bis ${show(v.v, 'V')}` : `${at(v.v)} bei ${show(v.v, 'V')}`}`)
  } else {
    if (rail) out.push(`${val(up)} nach ${c.name(rail)} (${show(c.v(rail)!, 'V')}): ${show(c.v(rail)! / par(up.map(r => r.ohm!)), 'A')}, wenn das Netz auf Masse liegt`)
    if (rest.length === 1 && dn.length) { const b = par(dn.map(r => r.ohm!)); out.push(`${val(rest)} von ${c.name(rest[0].to)} und ${val(dn)} nach Masse teilen auf das ${(b / (b + rest[0].ohm!)).toPrecision(3).replace('.', ',')}-Fache`) } else if (dn.length) out.push(`${val(dn)} nach Masse`)
  }
  const caps = t.capsAt(n, c.gnd).filter(k => k.farad), sum = caps.reduce((s, k) => s + k.farad!, 0)
  if (caps.length) {
    const d = near ? Math.min(...caps.map(k => Math.min(...k.f.pads.filter(p => p.net === n).map(p => Math.hypot(p.at.x - near.x, p.at.y - near.y))))) : undefined
    out.push(`${caps.length === 1 ? `${caps[0].f.ref} ${show(sum, 'F')} nach Masse` : `${caps.length} Kondensatoren nach Masse, zusammen ${show(sum, 'F')}`}${d !== undefined && Number.isFinite(d) ? `, der nächste ${d.toFixed(1).replace('.', ',')} mm entfernt` : ''}`)
    if (rs.length && sum <= 4.7e-6 && t.rail(n) === undefined && par(rs.map(r => r.ohm!)) >= 50) out.push(`Zeitkonstante R · C = ${show(par(rs.map(r => r.ohm!)) * sum, 's')}`)
  }
  return out
}
/** Einstellung eines Reglers am Rückführpin, wenn die Referenz hinterlegt ist */
function fbSum(c: LimitCtx, t: ReturnType<typeof tools>, f: Footprint, n: number): string[] {
  const v = vrefOf(t.text(f)), rs = t.resAt(n).filter(r => r.ohm), dn = rs.filter(r => c.gnd(r.to)), up = rs.filter(r => !c.gnd(r.to)); if (!v || v.iadj !== undefined || !dn.length || up.length !== 1) return []
  return [`Mit der Referenz ${show(v.typ, 'V')} (${v.trust === 'datenblatt' ? 'Datenblatt' : 'Richtwert'}) stellt der Teiler ${show(v.typ * (1 + up[0].ohm! / par(dn.map(r => r.ohm!))), 'V')} an ${c.name(up[0].to)} ein`]
}

const memo = new BoardMemo<Plan>()
/** Alle Schritte der Platine. Sie hängen nur an der Platine, nicht an den Antworten: Nummern und Zeilen bleiben beim Weiterarbeiten gleich */
export function reviewPlan(board: Board): Plan {
  const had = memo.get(board); if (had) return had
  const c = limitCtx(board), t = tools(c), found = designReview(board), blocks = guidedBlocks(board), limits = deratingChecks(board, { ctx: c }), rows = new Map(chipTable(board, found).map(r => [r.ref, r]))
  const byRef = new Map<string, LimitCheck[]>(); for (const l of limits) if (l.value !== undefined && l.limit !== undefined && l.state !== 'unknown') (byRef.get(l.ref) ?? byRef.set(l.ref, []).get(l.ref)!).push(l)
  // Grenzen mit Zahl bekommen eine Kennung (G…): Nur sie gelten in einem Fund als Vorgabe von BoardLab
  const rated = limits.filter(l => l.value !== undefined && l.limit !== undefined && l.state !== 'unknown')
  const rank = { error: 0, warn: 1, ok: 2, unknown: 3 }, checks = (refs: string[], n = 3) => refs.flatMap(r => byRef.get(r) ?? []).filter(l => l.state !== 'ok' || (l.dir === 'max' ? l.value! / l.limit! : l.limit! / (l.value! || 1e-30)) >= 0.1).sort((a, b) => rank[a.state] - rank[b.state] || Math.abs(b.value! / b.limit!) - Math.abs(a.value! / a.limit!)).slice(0, n).map(l => `${l.ref}, ${l.what}: ${show(l.value!, l.unit)}, Grenze G${rated.indexOf(l) + 1} ${l.dir === 'max' ? 'höchstens' : 'mindestens'} ${show(l.limit!, l.unit)}${l.state === 'ok' ? '' : found.some(f => isReport(f) && f.rule === l.rule && f.refs?.includes(l.ref)) ? ' (BoardLab meldet das)' : ' (Reserve knapp, noch keine Meldung)'}`)
  const STATE = { ok: 'Regel erfüllt', warn: 'Befund', error: 'Befund', unknown: 'von BoardLab nicht geprüft' }
  const parts = new Map(c.parts.map(f => [f.ref, f])), all: { title: string; info: string[]; lines: StepLine[] }[] = []
  for (const b of blocks) {
    const f = parts.get(b.id), info: string[] = [], lines: StepLine[] = [], volts = b.points.find(p => p.topic === 'spannungen')
    /** Teile, die diese Zeile selbst nennt: Der Punkt kennt nur die aller Zeilen */
    const named = (d: string): string[] | undefined => { const l = [...new Set(d.split(/\W+/).filter(w => parts.has(w)))]; return l.length ? l : undefined }
    const push = (point: GuidedPoint, text: string, ask: string, calc: string[] = [], refs: string[] = [], gap?: string) => { const head = text.split(/ an |:/)[0]; const key = `${head.replace(/\s+/g, ' ').slice(0, 60)}@${/\(((?:-?[\d,]+ m?V bis )?-?[\d,]+ m?V)/.exec(text)?.[1] ?? ''}`; wrap(text).forEach((part, i) => lines.push({ point, key: i ? `${key}/${i + 1}` : key, text: part, calc: [...new Set(calc)].map(x => cut(x, 240)), ask, refs: [...new Set(refs)], ...(gap ? { gap } : {}) })) }
    if (volts) info.push(...volts.data.filter(d => /^BoardLab kennt/.test(d)))
    for (const p of b.points) {
      if (p.topic === 'luecken' || p.topic === 'spannungen') continue
      if (p.topic === 'typ') { push(p, `Typ ${p.data.filter(d => !/^BoardLab/.test(d)).join('. ')}`, ASK_TOPIC.typ, p.data.filter(d => /^BoardLab/.test(d)), p.refs); continue }
      if (p.topic === 'beschaltung' && f) {
        const open: string[] = []
        for (const d of p.data) {
          const num = /^Pin ([^\s:]+)/.exec(d)?.[1], pad = num ? f.pads.find(q => q.num === num && isPin(q)) : undefined
          if (!pad) { push(p, d, askFor('GND')); continue }
          if (!pad.net) { open.push(d.replace(/^Pin /, '').replace(/: offen$/, '')); continue }
          const role = t.role(f, pad), n = pad.net, row = rows.get(f.ref)?.items.find(i => i.pin === pad.num), near = c.on(n).filter(q => q.f !== f).map(q => q.f.ref), few = near.length <= 6 ? near : [], amps = c.amps(n)
          push(p, d, askFor(role), [...netSums(c, t, n, f, pad.at), ...fbSum(c, t, f, n), ...(amps !== undefined ? [`eingetragener Strom ${show(amps, 'A')}`] : []), ...checks([...new Set(few)]), ...(row && !/^keine Regel für/.test(row.text) ? [`${STATE[row.state]}: ${row.text}`] : [])], [f.ref, ...few])
        }
        if (open.length) push(p, `Offene Pins: ${open.join(', ')}`, 'Dürfen diese Anschlüsse laut Datenblatt offen bleiben?', [], [f.ref])
        continue
      }
      for (const d of p.data) {
        if (/^Den Verlauf der|liegt bei x/.test(d)) { info.push(d); continue }
        const head = /^([A-Z]+\d+[A-Z]?)\b/.exec(d)?.[1], own = head ? parts.get(head) : undefined, name = d.split(':')[0]
        if (p.topic === 'strom') {
          const n = c.board.nets.findIndex((x, i) => i > 0 && c.name(i) === name), amps = c.amps(n), wide = /schmalste Bahn ([\d,]+) mm.* auf (\S+?)(?:,|$)/.exec(d)
          push(p, d, ASK_TOPIC.strom, amps !== undefined && wide ? [`Für ${show(amps, 'A')} braucht eine einzelne Bahn auf ${wide[2]} nach IPC-2221 bei 10 K Erwärmung ${neededWidth(board, wide[2], amps).toFixed(2).replace('.', ',')} mm; Flächen und mehrere Wege teilen sich den Strom`] : [], [b.id], amps === undefined ? `Strom von ${name} nicht eingetragen` : undefined); continue
        }
        const nets = own && own.pads.length <= 6 ? c.nets(own) : [], calc = own ? [...nets.flatMap(n => netSums(c, t, n, own)), ...checks([own.ref])] : []
        if (p.topic === 'messung' && own) { const o = ohmOf(own), a = nets.map(c.amps).find(x => x !== undefined); if (o) calc.unshift(a !== undefined ? `${show(a, 'A')} · ${show(o, 'Ω')} = ${show(a * o, 'V')}, dabei ${show(a * a * o, 'W')}` : 'Strom durch den Messwiderstand nicht eingetragen') }
        push(p, d, ASK_TOPIC[p.topic] ?? p.question, calc.slice(0, 5), own ? [own.ref] : named(d) ?? (p.refs.length === 1 ? p.refs : []))
      }
    }
    // gleiche Schlüssel im selben Punkt durchzählen, damit keine Antwort zwei Zeilen erledigt
    const seen = new Map<string, number>(); for (const l of lines) { const k = `${l.point.id}|${l.key}`, i = seen.get(k) ?? 0; seen.set(k, i + 1); if (i) l.key += `#${i}` }
    all.push({ title: b.title, info, lines })
  }
  // Aufteilen und kleine Nachbarn zusammenlegen: wenige, aber kleine Schritte
  const size = (l: StepLine) => l.text.length + l.calc.join().length + l.ask.length, steps: Step[] = []
  let cur: { title: string[]; info: string[]; lines: StepLine[] } | undefined, chars = 0
  const close = () => { if (cur?.lines.some(l => !l.gap)) { const refs = new Set(cur.lines.flatMap(l => l.refs)), i = steps.length + 1; steps.push({ id: `S${i}-${hash(cur.lines.map(l => l.point.id + l.point.print + l.key).join()).slice(0, 4)}`, title: [...new Set(cur.title)].join(' und '), info: [...new Set(cur.info)], lines: cur.lines, messages: found.filter(x => (x.severity === 'error' || x.severity === 'warn') && !x.unknown && x.refs?.some(r => refs.has(r))).slice(0, 5).map(x => ({ id: `M${found.indexOf(x) + 1}`, text: cut(x.title, 220) })) }) } cur = undefined; chars = 0 }
  for (const b of all) {
    const total = b.lines.reduce((s, l) => s + size(l), 0); if (cur && (cur.lines.length + b.lines.length > LINES || chars + total > CHARS)) close()
    b.lines.forEach((l, i) => {
      const left = b.lines.length - i, full = cur && (cur.lines.length >= LINES && left > 2 || cur.lines.length >= LINES + 2 || chars + size(l) > CHARS && cur.lines.length > 1); if (full) close()
      cur ??= { title: [], info: [], lines: [] }; cur.title.push(b.title); cur.info.push(...b.info); cur.lines.push(l); chars += size(l)
    })
  }
  close()
  const missing = new Map<string, Set<string>>(); for (const x of limits) if (x.missing) { const k = `${x.what} – ${x.missing}`; (missing.get(k) ?? missing.set(k, new Set()).get(k)!).add(x.ref) }
  const gaps: [string, string[]][] = [...openPoints.get(board) ?? [], ...[...missing].map(([k, r]): [string, string[]] => [k, [...r]]), ...all.flatMap(b => b.lines.filter(l => l.gap).map((l): [string, string[]] => [l.gap!, [...l.refs]]))]
  const rails = c.board.nets.flatMap((_, n) => n && !c.gnd(n) && c.v(n) === undefined && !c.sw(n) && t.capsAt(n, c.gnd).length >= 2 && t.at(n).some(f => c.isIC(f)) ? [c.name(n)] : [])
  const plan: Plan = { rails, steps, facts: factsOf(c, rated, found), found, gaps, said: saidText(found, [...gaps.map(([k]) => k), ...steps.flatMap(s => s.lines.flatMap(l => [l.text, ...l.calc]))]) }
  memo.set(board, plan); return plan
}

// ---------------------------------------------------------------- Stand
export interface LineAt { step: Step; line: StepLine; /** Z1, Z2 … im Schritt */ z: string; had?: JudgedLine; /** im ganzen Block beurteilt (guided_review) */ whole?: Judged }
export function linesOf(board: Board, plan = reviewPlan(board)): LineAt[] {
  const by = new Map(currentJudged(board).map(j => [j.id, j]))
  return plan.steps.flatMap(step => step.lines.map((line, i): LineAt => {
    const j = by.get(line.point.id), fresh = j && samePrint(j.print, line.point.print) ? j : undefined, had = fresh?.lines?.find(l => l.key === line.key)
    return { step, line, z: `Z${i + 1}`, ...(had ? { had } : {}), ...(fresh && !fresh.lines ? { whole: fresh } : {}) }
  }))
}
const isFault = (s: LineState) => s === 'Fehler' || s === 'Risiko'
/** Frei abgegebene Funde als Zeilen, damit Gegenprobe und Bericht sie behandeln wie jeden anderen */
export function findLines(board: Board, plan = reviewPlan(board)): LineAt[] {
  const from = plan.steps.reduce((n, s) => n + s.lines.length, 0)
  return currentJudged(board).filter(j => j.id.startsWith(FOUND) && j.lines?.length === 1).map((j, i) => ({ j, z: `Z${from + i + 1}` })).filter(x => findFresh(board, x.j)).map(({ j, z }) => foundAt(j, z))
}
const foundAt = (j: Pick<Judged, 'id' | 'print' | 'refs' | 'lines'>, z: string): LineAt => { const line: StepLine = { point: { id: j.id, topic: 'beschaltung', question: '', data: [], refs: j.refs, print: j.print }, key: 'F', text: j.lines![0].text, calc: [], ask: '', refs: j.refs.slice(0, 1) }; return { step: { id: CHECK_STEP, title: '', info: [], lines: [line], messages: [] }, line, z, had: j.lines![0] } }
/** Nach dem Umnummerieren: Die Kennung einer Zeile ist auf 60 Zeichen gekürzt und kann mitten in einem Bezeichner enden. Welche Zeile welche war, sagt darum der volle Text des alten Plans */
export function rekey(from: Board, to: Board, name: (t: string) => string): Board {
  if (!to.judged?.some(j => j.lines && !j.id.startsWith(FOUND))) return to
  const plan = (b: Board) => { const m = new Map<string, StepLine[]>(); for (const s of reviewPlan(b).steps) for (const l of s.lines) (m.get(l.point.id) ?? m.set(l.point.id, []).get(l.point.id)!).push(l); return m }, next = plan(to), keys = new Map<string, Map<string, string>>()
  for (const [id, was] of plan(from)) {
    const now = next.get(name(id)); if (!now) continue
    // Aufzählungen stehen nach Bezeichnern sortiert, darum zählen dieselben Wörter in anderer Reihenfolge als derselbe Text. Ohne eindeutigen Treffer bleibt die Zeile offen, statt ein Urteil an die falsche zu hängen
    const words = (x: string) => x.split(/[\s,;:/()]+/).filter(Boolean).sort().join(' ')
    keys.set(name(id), new Map(was.flatMap(l => { const text = words(name(l.text)), same = now.filter(x => words(x.text) === text), hit = same.length === 1 ? same[0] : undefined; return hit ? [[name(l.key), hit.key] as [string, string]] : [] })))
  }
  return { ...to, judged: to.judged.map(j => { const k = keys.get(j.id); return !j.lines || !k ? j : { ...j, lines: j.lines.map(l => k.has(l.key) ? { ...l, key: k.get(l.key)! } : l) } }) }
}
export interface Progress { /** frei abgegebene Funde, die noch gelten */ finds: LineAt[]; total: number; open: LineAt[]; /** Funde, die noch einmal angesehen werden */ again: LineAt[]; /** Gegenprobe vorgelegt, aber nicht brauchbar beantwortet: zählt nicht als geprüft */ stuck: LineAt[]; faults: LineAt[]; done: LineAt[] }
export function progress(board: Board, plan = reviewPlan(board)): Progress {
  const all = linesOf(board, plan).filter(l => !l.line.gap), done = all.filter(l => l.had || l.whole), finds = findLines(board, plan), both = [...finds, ...done]
  return { finds, total: all.length, done, open: all.filter(l => !l.had && !l.whole), again: both.filter(l => l.had && isFault(l.had.state) && !l.had.twice && !l.had.unanswered), stuck: both.filter(l => l.had && isFault(l.had.state) && !l.had.twice && l.had.unanswered), faults: both.filter(l => l.had && isFault(l.had.state)) }
}

// ---------------------------------------------------------------- Antworten
export interface LineAnswer extends Partial<Omit<Claim, 'kind'>> { line: string; state: LineState; kind?: FaultKind }
export interface Reply { board: Board; accepted: string[]; rejected: { line: string; why: string }[] }
/** So oft darf eine Zeile ohne Beleg beantwortet werden, dann steht sie als „nicht beurteilt" da und es geht weiter */
export const TRIES = 2
/** Kennung der Gegenprobe am Ende */
export const CHECK_STEP = 'G'
/** „unklar", nur weil niemand verglichen hat: Der Vergleich ist gerade die Aufgabe */
export const LAZY = /nicht (?:\S+ ){0,4}(?:verglichen|geprüft|überprüft|nachgeschlagen|abgeglichen|verifiziert|bestätigt)|(?:Daten|Datenblatt|Angaben?|Informationen?)(?: \S+)? fehl(?:en|t)|keine Daten|unbekannt|keine (?:BoardLab-)?Regel|Regelcheck|keine Prüfung/i
export function answer(board: Board, stepId: string, answers: readonly LineAnswer[], o: { model?: string; tries: Map<string, number>; date?: string; /** LAZY einmal zurückweisen */ press?: boolean }): Reply {
  const plan = reviewPlan(board), again = stepId.trim().toUpperCase().startsWith(CHECK_STEP), lines = again ? (l => l.length ? l : checkLines(board, plan, true))(checkLines(board, plan)) : linesOf(board, plan).filter(l => l.step.id === stepId.trim() && !l.line.gap)
  if (!lines.length) throw new Error(`Den Schritt ${stepId} gibt es nicht oder die Platine hat sich geändert. review_board ohne Angaben nennt den aktuellen Schritt.`)
  const accepted: string[] = [], rejected: Reply['rejected'] = [], fresh = new Map<LineAt, JudgedLine>(), seenLines = new Set<string>()
  const stepSeen = (s: Step) => [s.info.join('\n'), ...s.lines.flatMap(l => [l.text, ...l.calc]), ...s.messages.map(m => `${m.id} ${m.text}`)].join('\n')
  const refuse = (l: LineAt, why: string, told?: string) => {
    // Eine misslungene Berichtigung nimmt dem früheren Urteil nichts
    const old = l.had ?? (l.whole ? wholeLine(l) : undefined); if (old && !again) { rejected.push({ line: l.z, why: `${why} Das frühere Urteil „${old.state}" bleibt.` }); return }
    const k = `${again ? 'G' : ''}${l.line.point.id}|${l.line.key}`, n = (o.tries.get(k) ?? 0) + 1; o.tries.set(k, n)
    if (n < TRIES) { rejected.push({ line: l.z, why }); return }
    // Ohne brauchbare Gegenprobe ist ein Fund weder bestätigt noch widerlegt: Er bleibt, wie er gemeldet ist
    if (again && l.had) { o.tries.delete(k); fresh.set(l, { ...l.had, unanswered: true }); rejected.push({ line: l.z, why: `${why} Der Fund bleibt offen: ${UNCHECKED}.` }); return }
    o.tries.delete(k); fresh.set(l, { key: l.line.key, text: cut(l.line.text, 300), state: 'unklar', why: told ? `${UNPROVEN}: ${told}` : `Zweimal unbrauchbar beantwortet. ${cut(why, 200)}`, refused: true, ...(l.had ? { withdrawn: true, place: l.had.place, earlier: older(l.had) } : {}) }); rejected.push({ line: l.z, why: `${why} Die Zeile steht jetzt als „nicht beurteilt" im Bericht.` })
  }
  // Steht eine Zeile zweimal in der Antwort, gilt die letzte
  const last = new Map<string, LineAnswer>(); for (const a of answers) { const z = /^\s*Z?\s*(\d+)/i.exec(a.line), k = z ? `Z${z[1]}` : a.line; last.delete(k); last.set(k, a) }
  for (const [z, a] of last) {
    const l = lines.find(q => q.z === z); if (!l) { rejected.push({ line: a.line, why: `Diese Zeile gibt es hier nicht. Vorhanden: ${lines.map(q => q.z).join(', ')}.` }); continue }
    seenLines.add(l.z)
    // Ein Urteil über den ganzen Punkt lässt sich je Zeile berichtigen: Es bleibt daneben stehen, die übrigen Zeilen sind wieder offen
    const was = l.had ?? (l.whole ? wholeLine(l) : undefined), why = cut((a.why ?? '').replace(/\s+/g, ' ').trim(), 2000), source = (a.source ?? (again ? was?.source : undefined) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), base = { key: l.line.key, text: cut(l.line.text, 300) }
    /** Ein neues Urteil ersetzt das alte, das alte bleibt daneben sichtbar */
    const put = (n: JudgedLine) => { fresh.set(l, { ...n, ...(was ? { earlier: older(was), ...(isFault(was.state) && !isFault(n.state) ? { withdrawn: true, place: was.place } : {}) } : {}) }); accepted.push(l.z) }
    if (was && !again && a.state === was.state && !isFault(a.state) && (countsAsAnswer(was) || why.length < 12)) { accepted.push(l.z); continue }
    if (a.state === 'unklar' && o.press && !was && LAZY.test(why) && !o.tries.has(`${l.line.point.id}|${l.line.key}`)) { o.tries.set(`${l.line.point.id}|${l.line.key}`, 0); rejected.push({ line: l.z, why: 'Der Vergleich ist deine Aufgabe. Mit deinem Fachwissen zu diesem Typ und der üblichen Beschaltung entscheiden: ok oder Risiko. Bleibt es unklar, in why nennen, welche Angabe fehlt.' }); continue }
    // „unklar" ist ein Zweifel, keine Zurücknahme: Der Fund bleibt offen, mit dem Zweifel der KI daneben
    if (a.state === 'unklar' && was && isFault(was.state)) { if (again) { const { twice: _t, ...rest } = was; fresh.set(l, { ...rest, unanswered: true, why: why ? cut(`${was.why} In der Gegenprobe unklar: ${why}`, 2000) : was.why }); accepted.push(l.z) } else rejected.push({ line: l.z, why: `„unklar" nimmt den Fund nicht zurück, das frühere Urteil „${was.state}" bleibt. Zurück geht es mit ok und source oder mit withdraw und Grund.` }); continue }
    if (a.state === 'ok' && was && isFault(was.state) && !(a.source ?? '').trim()) { refuse(l, 'source fehlt: Ein Fund fällt nur mit Beleg weg, z. B. „Datenblatt S. 7" oder „Fachwissen", oder mit withdraw und Grund.'); continue }
    if (a.state === 'unklar') { put({ ...base, state: 'unklar', why: why || 'Vom Modell nicht beurteilt' }); continue }
    if (why.length < 12) { refuse(l, 'why fehlt: in einem Satz, was verglichen wurde und mit welchem Ergebnis.'); continue }
    if (a.state === 'ok') {
      const r = checkOk(plan.facts, { why, source }, stepSeen(l.step), plan.said, linePart(l.line)); if (r.no) { refuse(l, r.no); continue }
      // Nur einmal: Ob die Worte wirklich einen Mangel meinen, weiß BoardLab nicht
      const flaw = namesFlaw(why), asked = `why|${l.line.point.id}|${l.line.key}`; if (flaw && !o.tries.has(asked)) { o.tries.set(asked, 1); rejected.push({ line: l.z, why: `state passt nicht zu why: „${cut(flaw, 80)}" klingt nach einem Mangel. Ist es einer, state Fehler oder Risiko mit kind, place, should und source; sonst ok mit klarer Begründung.` }); continue }
      if (flaw) { if (was?.doubt) accepted.push(l.z); else put({ ...base, state: 'unklar', doubt: true, why, ...(source ? { source } : {}) }); continue }
      put({ ...base, state: 'ok', why, ...(source ? { source } : {}) }); continue
    }
    // In der Gegenprobe reicht „bleibt dabei"; gebunden ist der Fund schon
    if (again && was && !a.kind && !a.place) { const cite = checkOk(plan.facts, { why }, stepSeen(l.step), plan.said, linePart(l.line)).no; if (cite) { refuse(l, cite); continue } fresh.set(l, { ...was, unanswered: undefined, state: a.state, twice: true, why: cut(`${was.why} Gegenprobe: ${why}`, 2000), ...(a.state !== was.state ? { earlier: older(was) } : {}) }); accepted.push(l.z); continue }
    const claimed = `${a.state}${a.place ? ` an ${a.place.trim().slice(0, 60)}` : ''}. ${why}`
    if (!source) { refuse(l, 'source fehlt: woher die Vorgabe stammt, z. B. „Datenblatt, Tab. 6.3", ein Feld von BoardLab (G…) oder ehrlich „Fachwissen".', claimed); continue }
    const r = checkFault(plan.facts, { kind: a.kind, place: a.place, is: a.is, should: a.should, calc: a.calc, why, source }, stepSeen(l.step), plan.said, linePin(l.line)); if (r.no) { refuse(l, r.no, r.form ? claimed : undefined); continue }
    const told = a.is?.replace(/\s+/g, ' ').trim().slice(0, 120), should = a.should?.replace(/\s+/g, ' ').trim().slice(0, 160), cites = cited(plan.facts, `${why} ${source}`)
    if (was && !again && a.state === was.state && was.place === r.place && was.should === should && !was.unanswered) { accepted.push(l.z); continue }
    const next: JudgedLine = { ...base, state: a.state, why, source, ...(a.kind ? { kind: a.kind } : {}), place: r.place!, ...(r.is ? { is: r.is } : told ? { told } : {}), ...(should ? { should } : {}), ...(r.limit ? { limit: r.limit } : {}), ...(r.calc ? { calc: r.calc } : {}), ...(cites.length ? { cites } : {}), ...(again ? { twice: true } : {}) }
    put(next)
  }
  // Übersprungene Zeilen kommen wieder, aber nicht endlos
  if (answers.length) for (const l of lines) if (!seenLines.has(l.z) && !l.had !== again && !l.whole) refuse(l, 'keine Antwort zu dieser Zeile.')
  return { board: fresh.size ? store(board, plan, fresh, o.model, o.date) : board, accepted, rejected }
}
/** So trägt BoardLab Zeilen ein, zu denen niemand etwas gesagt hat */
const SILENT = /^Vom Modell nicht (?:beurteilt|beantwortet)$|^Zweimal unbrauchbar beantwortet/
/** Zählt die Antwort als Prüfung? „unklar" nur mit dem Grund, der die Zeile wirklich offen lässt; ein „ok", dessen Begründung einen Mangel nennt, widerspricht sich */
export const countsAsAnswer = (l: JudgedLine): boolean => l.why.trim().length >= 12 && !l.doubt && !(l as { refused?: boolean }).refused && !SILENT.test(l.why) && !(l.state === 'unklar' && !l.withdrawn && LAZY.test(l.why) && l.why.length < 40)
/** Nachsatz zu einem Fund, solange die Gegenprobe fehlt: nie beantwortet, unbrauchbar beantwortet oder die Verbindung brach vorher ab */
export const UNCHECKED = 'Gegenprobe nicht beantwortet, bitte klären'
const withCheck = (l: JudgedLine): string => `${faultText(l)}${l.twice ? '' : ` ${UNCHECKED}.`}`
/** Die KI ruft die Gegenprobe nur ab: Funde als unbeantwortet vermerken */
export function skipCheck(board: Board): Board { const plan = reviewPlan(board); return store(board, plan, new Map(checkLines(board, plan).map(l => [l, { ...l.had!, unanswered: true }]))) }
/** So steht im Bericht alles, was BoardLab nicht nachsehen konnte */
export const UNPROVEN = 'Aussage der KI, nicht geprüft'
/** Das Teil, um das es in der Zeile geht, wenn es genau eines ist */
const linePart = (l: StepLine): string | undefined => linePin(l) || l.refs.length === 1 ? l.refs[0] : undefined
/** Der Pin einer Zeile „Pin 5 CS an …" als Stelle */
const linePin = (l: StepLine): string | undefined => { const m = /^Pin (\S+)/.exec(l.text); return m && l.refs[0] ? `${l.refs[0]}.${m[1]}` : undefined }
const WHOLE: Record<JudgeVerdict, LineState> = { 'in Ordnung': 'ok', Fehler: 'Fehler', Risiko: 'Risiko', 'nicht beurteilbar': 'unklar' }
const wholeLine = (l: LineAt): JudgedLine => ({ key: l.line.key, text: l.line.text, state: WHOLE[l.whole!.verdict], why: `ganzer Punkt: ${l.whole!.reason}` })
const older = (l: JudgedLine): NonNullable<JudgedLine['earlier']> => [...(l.earlier ?? []), { state: l.state, text: cut(isFault(l.state) && l.place ? faultText(l) : l.why, 2000) }].slice(-5)
/** Funde für die Gegenprobe, höchstens vier auf einmal. Die Nummer ist die Stelle in der ganzen Platine und bleibt gleich, wenn ein Fund erledigt ist */
/** stuck: Gegenproben, die schon einmal vorgelegt und nicht brauchbar beantwortet wurden */
export function checkLines(board: Board, plan = reviewPlan(board), stuck = false): LineAt[] {
  const at = new Map(plan.steps.flatMap(s => s.lines).map((l, i) => [l, `Z${i + 1}`])), p = progress(board, plan); return (stuck ? p.stuck : p.again).slice(0, 4).map(l => ({ ...l, z: at.get(l.line) ?? l.z }))
}
/** Wo die Stelle eines Funds wirklich liegt: Kleine Modelle halten einen Widerstand gern für einen anderen */
export function placeFacts(plan: Plan, l: JudgedLine): string[] {
  const { c } = plan.facts, peers = (n: number, f?: Footprint) => { const o = [...new Set(c.on(n).filter(q => q.f !== f).map(q => `${q.f.ref}${q.f.value ? ` ${q.f.value}` : ''}${/^(U|Q|J|IC|T)/.test(q.f.ref) ? ` Pin ${c.roles(q.f).get(q.pad.num) || q.pad.num}` : ''}`))]; return o.length > 8 ? `${o.slice(0, 5).join(', ')} … (${o.length} Teile)` : o.join(', ') || 'sonst nichts' }
  return (l.place ?? '').split(/[,;]|\s(?:und|and)\s/).slice(0, 3).flatMap(t => {
    const p = placeOf(plan.facts, t); if (typeof p === 'string') return []
    const nets = p.net !== undefined ? [p.net] : p.f ? c.nets(p.f).slice(0, 4) : []; return [`${p.text}${p.f?.value ? ` (${p.f.value})` : ''} liegt an ${nets.map(n => c.gnd(n) ? 'Masse' : `${c.name(n)}: ${peers(n, p.f)}`).join(' | ') || 'keinem Netz'}`]
  })
}

const VERDICT = (l: readonly JudgedLine[]): JudgeVerdict => l.some(x => x.state === 'Fehler') ? 'Fehler' : l.some(x => x.state === 'Risiko') ? 'Risiko' : l.some(x => x.state === 'unklar') ? 'nicht beurteilbar' : 'in Ordnung'
/** Der geprüfte Teil kommt ganz von BoardLab, alles andere ist als Aussage der KI gekennzeichnet */
export function faultText(l: JudgedLine): string {
  const from = l.source ? ` (Quelle laut KI: ${l.source})` : '', calc = l.calc ? ` Rechnung der KI, eingesetzte Zahlen nicht geprüft: ${l.calc}.` : '', cites = l.cites?.length ? ` BoardLab ${l.cites.join('; ')}.` : ''
  return l.is ? `${l.place}: ${l.is}, laut BoardLab. Soll: ${l.limit ? `${l.limit}, Grenze von BoardLab` : `${l.should}, laut KI${from}`}.${cites} ${UNPROVEN}: „${l.why}"${calc}`
    : `${l.place}:${cites} ${UNPROVEN}: „${l.told ? `ist ${l.told}, ` : ''}${l.should ? `soll ${l.should}. ` : ''}${l.why}"${from}${calc}`
}
/** Der Nachsatz steht vorn, damit ihn keine Kürzung trifft */
const cutCheck = (l: JudgedLine): string => cut(`${l.twice ? '' : `${UNCHECKED}: `}${faultText(l)}`, 1100)
/** Zeilen an ihrem Punkt ablegen. Ein Punkt gilt erst als beurteilt, wenn alle seine Zeilen beantwortet sind (part) */
function store(board: Board, plan: Plan, fresh: Map<LineAt, JudgedLine>, by?: string, date = new Date().toISOString()): Board {
  const want = new Map<string, { p: GuidedPoint; keys: string[] }>(); for (const s of plan.steps) for (const l of s.lines) if (!l.gap) { const w = want.get(l.point.id) ?? want.set(l.point.id, { p: l.point, keys: [] }).get(l.point.id)!; w.keys.push(l.key) }
  const judged = new Map(currentJudged(board).map(j => [j.id, j])), put = (j: Judged) => { judged.set(j.id, j); fresher.set(j.id, j) }, fresher = new Map<string, Judged>(), hit = new Map(plan.steps.flatMap(s => s.lines).map(l => [`${l.point.id}|${l.key}`, reportsAt(plan, l)] as const).filter(([, m]) => m.length)), name = by?.trim() ? /board\s?lab/i.test(by) ? 'verbundene KI' : by.trim().slice(0, 60) : ''
  for (const [at, l] of fresh) {
    if (at.line.point.id.startsWith(FOUND)) { const p = at.line.point; put({ id: p.id, verdict: VERDICT([l]), reason: isFault(l.state) ? cutCheck(l) : cut(l.why, 1100), source: cut(l.source || 'Frei abgegebener Fund', 280), ...(name ? { by: name } : {}), date, print: p.print, ...(l.place && p.print === findPrint(board, l.place) ? { near: true as const } : {}), refs: p.refs, lines: [l] }); continue }
    const { p, keys } = want.get(at.line.point.id)!, old = judged.get(p.id), keep = old && samePrint(old.print, p.print) ? (old.lines ?? []).filter(x => x.key !== l.key && keys.includes(x.key)) : [], lines = [...keep, l].sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key)), faults = lines.filter(x => isFault(x.state)), over = lines.filter(x => x.state === 'ok' && hit.has(`${p.id}|${x.key}`)), verdict = VERDICT(over.length ? lines.map(x => over.includes(x) ? { ...x, state: 'unklar' as const } : x) : lines)
    const changed = lines.flatMap(x => x.earlier?.length ? [`Berichtigt: ${cut(x.text, 40)} zuerst „${x.earlier.at(-1)!.state}", jetzt „${x.state}".`] : []).slice(0, 4).join(' ')
    const torn = lines.filter(x => x.doubt).map(x => `${DOUBT}: „${cut(x.why, 220)}" (${cut(x.text, 50)}). `).join('')
    const reason = faults.length ? `${faults.some(x => !x.twice) ? `${UNCHECKED}: ` : ''}${faults.map(faultText).join(' ')}` : verdict === 'nicht beurteilbar' ? `${torn}${over.length ? `Das „ok" der KI zählt nicht bei ${over.length} ${over.length === 1 ? 'Zeile' : 'Zeilen'}, dort meldet BoardLab ${because(plan, over.map(x => hit.get(`${p.id}|${x.key}`)!), 3)}. ` : ''}${!lines.some(x => x.state === 'unklar') ? '' : `${lines.filter(x => x.state === 'unklar').length} von ${keys.length} Zeilen nicht beurteilt: ${lines.filter(x => x.state === 'unklar').map(x => cut(x.text, 60)).slice(0, 4).join('; ')}`}` : `${lines.length} Zeilen einzeln beurteilt: ${lines.map(x => x.why).join(' ')}`
    // Ein Fund vor der Änderung fällt erst weg, wenn seine Zeilen entlastet sind oder alle in Ordnung
    const due = old?.against?.changed || old && !samePrint(old.print, p.print) && (old.verdict === 'Fehler' || old.verdict === 'Risiko') ? againstOf(old) : undefined, free = (x?: JudgedLine) => !!x && (x.state === 'ok' || !!x.withdrawn), freed = !!due && lines.length >= keys.length && (due.keys?.length && due.keys.every(k => keys.includes(k)) ? due.keys.every(k => free(lines.find(x => x.key === k))) : lines.every(free))
    put({ id: p.id, verdict, reason: cut(`${changed ? `${changed} ` : ''}${reason}`, 1100), source: cut([...new Set((faults.length ? faults : lines).map(x => x.source).filter(Boolean))].join('; ') || 'Schrittweise Prüfung', 280), ...(name ? { by: name } : {}), ...(due ? freed ? {} : { against: due } : old?.against && samePrint(old.print, p.print) ? { against: old.against } : old && !old.lines && samePrint(old.print, p.print) && (old.verdict === 'Fehler' || old.verdict === 'Risiko') ? { against: { verdict: old.verdict, reason: old.reason, ...(old.by ? { by: old.by } : {}) } } : {}), date, print: p.print, refs: p.refs, lines, ...(lines.length < keys.length ? { part: true } : {}) })
  }
  return succeed(board, [...fresher.values()])
}

// ---------------------------------------------------------------- Funde ohne Zeile
/** Ein Fund, gesammelt nach dem Lesen abgegeben: Stelle, Ursache, Folge, Beleg. Mit kind und should bindet BoardLab ihn an den Ist-Zustand */
export interface Finding { place: string; cause: string; effect?: string; proof?: string; state?: 'Fehler' | 'Risiko'; kind?: FaultKind; should?: string; calc?: string }
export interface FoundReply { board: Board; accepted: { nr: number; place: string; /** von BoardLab eingesetzt */ is?: string; /** warum nichts nachzusehen war */ unproven?: string }[]; rejected: { nr: number; place: string; why: string }[] }
export function addFindings(board: Board, list: readonly Finding[], o: { model?: string; date?: string } = {}): FoundReply {
  const plan = reviewPlan(board), x = plan.facts, accepted: FoundReply['accepted'] = [], rejected: FoundReply['rejected'] = [], fresh = new Map<LineAt, JudgedLine>()
  list.forEach((a, i) => {
    const nr = i + 1, line = (t: string | undefined, n: number) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, n), cause = line(a.cause, 1200), effect = line(a.effect, 700), source = line(a.proof, 200), should = line(a.should, 160), no = (why: string) => { rejected.push({ nr, place: line(a.place, 60), why }) }
    if (cause.length < 12) return no('cause fehlt: in einem Satz, was falsch ist.')
    if (!source) return no('proof fehlt: woher die Vorgabe stammt, z. B. „Datenblatt, Tab. 6.3", ein Feld von BoardLab (G…) oder ehrlich „Fachwissen".')
    const why = effect ? `${cause}${/[.!?]$/.test(cause) ? '' : '.'} Folge: ${effect}` : cause, r = checkFault(x, { kind: a.kind, place: a.place, should, calc: a.calc, why, source }, '', plan.said)
    // Fehlt nur die Form (kind, should), ist nichts widerlegt: Der Fund bleibt als Aussage der KI stehen, mit der Stelle, die es wirklich gibt
    const spot = placeOf(x, a.place); if (r.no && (!r.form || typeof spot === 'string' || /^(Nur eine Stelle|place fehlt)/.test(r.no))) return no(r.no)
    const place = r.place ?? (spot as { text: string }).text, at = typeof spot === 'string' ? undefined : spot, refs = at?.ref ? [at.ref] : at?.net ? [...new Set(x.c.on(at.net).map(q => q.f.ref))].sort(natural).slice(0, 40) : [], cites = cited(x, `${why} ${source}`)
    const l: JudgedLine = { key: 'F', text: `Fund an ${place}`, state: a.state === 'Fehler' ? 'Fehler' : 'Risiko', why, source, ...(a.kind ? { kind: a.kind } : {}), place, ...(r.is ? { is: r.is } : {}), ...(should ? { should } : {}), ...(r.limit ? { limit: r.limit } : {}), ...(r.calc ? { calc: r.calc } : {}), ...(cites.length ? { cites } : {}) }
    const key = (p = '', k = '', s = '') => `${p.replace(/ \(.*\)$/, '')}|${k}|${s}`.toLowerCase(), mine = key(place, a.kind, should || why), raw = (board.judged ?? []).find(j => j.id.startsWith(FOUND) && versionsOf(j).some(v => v.lines?.[0] && key(v.lines[0].place, v.lines[0].kind, v.lines[0].should || v.lines[0].why) === mine)), old = raw && currentJudged(board).find(j => j.id === raw.id), print = findPrint(board, place, !r.is) ?? '', id = old?.id ?? `${FOUND}${hash(mine)}`
    accepted.push({ nr, place, ...(r.is ? { is: r.is } : { unproven: r.no ?? 'BoardLab kann das nicht nachsehen.' }) })
    // Derselbe Fund noch einmal: Das Ergebnis der Gegenprobe bleibt
    if (old && old.print === print && old.lines?.[0]?.state === l.state && !old.lines[0].unanswered) return
    fresh.set(foundAt({ id, print, refs, lines: [l] }, ''), { ...l, ...(old?.lines?.[0] ? { earlier: older(old.lines[0]) } : {}) })
  })
  return { board: fresh.size ? store(board, plan, fresh, o.model, o.date) : board, accepted, rejected }
}
/** Wie viel die KI wirklich beurteilt hat. „unklar" über alle Zeilen ist keine Prüfung */
export function emptyReview(p: Progress): string | undefined {
  const real = p.done.filter(l => l.whole ? WHOLE[l.whole.verdict] !== 'unklar' : l.had!.state !== 'unklar' || l.had!.doubt).length, n = p.done.length; if (n < 3 || real >= n * 0.2) return undefined
  return `${real ? 'Fast nichts' : p.finds.length ? 'Zeile für Zeile nichts' : 'Nichts'} beurteilt: Die KI hat ${n - real} von ${n} beantworteten Zeilen mit „unklar" abgetan. Über die Schaltung sagt das nichts aus.${p.finds.length ? '' : ' Dieser Stand enthält nur, was BoardLab selbst gemeldet hat.'}`
}

/** Einen Fund bewusst zurücknehmen: Stelle oder Kennung (fund.…), dazu der Grund. Er bleibt mit Grund im Bericht, zählt aber nicht mehr */
export interface Withdrawal { place: string; why: string }
export function withdrawFindings(board: Board, list: readonly Withdrawal[], o: { model?: string; date?: string } = {}): { board: Board; withdrawn: string[]; rejected: { place: string; why: string }[] } {
  const withdrawn: string[] = [], rejected: { place: string; why: string }[] = [], bare = (t: string) => t.replace(/ \(.*\)$/, '').trim().toUpperCase(), isOpen = (j: Judged) => j.verdict === 'Fehler' || j.verdict === 'Risiko' || !!j.against?.changed
  for (const a of list) {
    const place = a.place.trim(), why = a.why.replace(/\s+/g, ' ').trim().slice(0, 600), no = (t: string) => { rejected.push({ place: place.slice(0, 60), why: t }) }
    if (why.length < 12) { no('why fehlt: in einem Satz, warum der Fund nicht stimmt oder erledigt ist.'); continue }
    const st = guidedState(board), gone = new Set(st.gone.map(j => j.id)), all = currentJudged(board).filter(isOpen), places = (j: Judged) => [j.id, ...(j.against?.changed ? j.against.places ?? [] : []), ...(j.lines ?? []).filter(l => isFault(l.state)).map(l => l.place ?? '')].map(bare), hit = all.filter(j => places(j).includes(bare(place)))
    const name = (j: Judged) => `${j.id} (${(j.lines ?? []).filter(l => isFault(l.state)).map(l => `${l.place}: ${cut(l.why, 60)}`).join('; ') || cut(j.reason, 60)})`
    if (!hit.length) { no(`Dort steht kein offener Fund.${all.length ? ` Offen: ${all.slice(0, 12).map(name).join(', ')}${all.length > 12 ? ` und ${all.length - 12} weitere` : ''}.` : ' Es ist keiner offen.'}`); continue }
    if (hit.length > 1) { no(`Dort stehen ${hit.length} Funde, bitte die Kennung als place nennen: ${hit.map(name).join(', ')}.`); continue }
    const j = hit[0], by = o.model?.trim() ? o.model.trim().slice(0, 60) : undefined, reason = cut(`Zurückgenommen: ${why} Vorher ${j.verdict}: ${j.reason}`, 1100)
    // Ein Punkt der Schrittfolge ist nach der Rücknahme nicht „in Ordnung", nur nicht mehr beanstandet. Genannt ist eine Stelle: Die übrigen Funde des Punkts bleiben
    const lines = (j.lines ?? []).map(l => isFault(l.state) && (bare(place) === bare(j.id) || bare(l.place ?? '') === bare(place)) ? { key: l.key, text: l.text, state: 'unklar' as const, why: `Zurückgenommen: ${why}`, place: l.place, withdrawn: true, earlier: older(l) } : l), left = lines.filter(l => isFault(l.state)), free = j.id.startsWith(FOUND), near = free && (j.near ?? !!j.lines?.[0]?.is)
    // Die Rücknahme gilt für den jetzigen Stand. Hat sich die Stelle geändert, sind die übrigen Zeilen des Punkts daran nicht beurteilt
    const moved = !free && !samePrint(j.print, spotPrint(board, j)), now = free ? findPrint(board, lines[0]?.place ?? j.lines?.[0]?.place ?? '', !near) ?? NO_SPOT : spotPrint(board, j), stays = j.against?.changed && bare(place) !== bare(j.id) && !(j.against.places ?? []).map(bare).includes(bare(place)) ? { against: j.against } : {}
    const { against: _a, ...rest } = j, date = o.date ?? new Date().toISOString(), next: Judged = left.length ? moved ? { ...j, lines: lines.filter(l => l.withdrawn), part: true, verdict: 'nicht beurteilbar', reason, print: now, date, against: { ...againstOf(j), keys: left.map(l => l.key), places: left.flatMap(l => l.place ?? []), reason: cut(left.map(faultText).join(' '), 1100) } } : { ...j, lines, verdict: VERDICT(lines), reason: cut(left.map(faultText).join(' '), 1100), date } : { ...rest, ...stays, lines: lines.length ? moved ? lines.filter(l => l.withdrawn) : lines : undefined, verdict: 'nicht beurteilbar', reason, ...(by ? { by } : {}), date, print: now, ...(near ? { near: true as const } : {}), ...(!free && !lines.length ? { part: undefined } : moved ? { part: true } : {}) }
    board = succeed(board, [next]); withdrawn.push(`${place}${gone.has(j.id) ? ' (Stelle war geändert)' : ''}`)
  }
  return { board, withdrawn, rejected }
}
/** Funde, deren Stelle sich geändert hat: bleiben offen */
export const openAgain = (board: Board): string[] => guidedState(board).gone.map(j => `${j.id.startsWith(FOUND) ? j.lines?.[0]?.place ?? j.id : j.id} (war ${j.verdict}): ${cut(j.reason, 300)}`)

// ---------------------------------------------------------------- Bericht
/** Nummern der Meldungen ab Warnung zu einem Teil oder Netz dieser Zeile: Ein „ok" der KI hebt sie nicht auf und zählt dort nicht. Eine knappe Reserve, die BoardLab selbst nicht meldet, gehört nicht dazu */
export function reportsAt(plan: Plan, l: StepLine): number[] {
  const x = plan.facts, { c } = x; let bad = marks.get(plan)
  if (!bad) {
    const refs = new Map<string, Set<number>>(), nets = new Map<number, Set<number>>(), put = <K>(m: Map<K, Set<number>>, k: K, i: number) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(i)
    plan.found.forEach((f, k) => {
      if (!isReport(f)) return
      const i = k + 1, net = (n: number | undefined) => { if (n && !c.gnd(n)) put(nets, n, i) }, add = (ref: string) => { const g = x.refs.get(ref.toUpperCase()); if (!g) return; put(refs, g.ref, i); const n = c.nets(g); if (n.length <= 2 && n.some(c.gnd)) n.forEach(net) }, text = `${f.title} ${f.detail}`, own = f.refs?.[0] ? x.refs.get(f.refs[0].toUpperCase()) : undefined
      f.refs?.forEach(add); for (const w of f.title.split(/\W+/)) add(w)
      for (const m of text.matchAll(/Pin ([A-Za-z0-9]+)/g)) net(own?.pads.find(p => p.num === m[1])?.net)
      for (const w of text.split(/[^\w$+\-./]+/)) { const t = w.replace(/[.\-/]+$/, ''); if (/[A-Z]/i.test(t) && !x.refs.has(t.toUpperCase())) net(netOf(x, t)) }
    })
    marks.set(plan, bad = { refs, nets })
  }
  // Das eigene Teil der Zeile und kleine Teile daran; ein großer Baustein am anderen Ende gehört zu seinen eigenen Zeilen
  const at = new Set([...l.refs, ...l.text.split(/[^\w]+/)].map(t => x.refs.get(t.toUpperCase())).filter((f): f is Footprint => !!f && (f.ref === l.refs[0] || c.nets(f).length <= 2)))
  const f = l.refs[0] ? x.refs.get(l.refs[0].toUpperCase()) : undefined, head = l.text.split(' an ')[0], pins = f && /^Pin /.test(l.text) ? [...head.matchAll(/(?:^Pin |\+ )(\S+)/g)].flatMap(m => f.pads.filter(p => p.num === m[1]).map(p => p.net)) : [], own = netOf(x, l.text.split(/:| \(/)[0])
  // Netze der Zeile selbst: ihre Pins, ihre Schiene oder die Seiten ihres kleinen Teils; was dahinter liegt, zählt nicht
  const nets = [...pins, ...(own !== undefined ? [own] : []), ...(f && !pins.length && own === undefined && c.nets(f).length <= 2 ? c.nets(f) : [])]
  // Meldungen zum Teil selbst zuerst
  return [...new Set([...[...at].flatMap(g => [...bad.refs.get(g.ref) ?? []]), ...nets.flatMap(n => [...bad.nets.get(n) ?? []])])]
}
/** Zeile kurz benannt: Teil und Pin mit Netz */
const where = (l: LineAt): string => { const p = /^Pin /.test(l.line.text) && l.line.refs[0] ? `${l.line.refs[0]} ` : ''; return `${p}${cut(l.line.text.split(/: | \(/)[0], 90)}` }
export const DOUBT = 'KI sagt „in Ordnung", begründet aber mit'
export const reportedAt = (plan: Plan, l: StepLine): boolean => reportsAt(plan, l).length > 0
const marks = new WeakMap<Plan, { refs: Map<string, Set<number>>; nets: Map<number, Set<number>> }>()
/** Meldungen, wegen denen „ok" nicht zählt, im Wortlaut */
const because = (plan: Plan, l: number[][], max: number): string => { const n = [...new Set([...l.flatMap(x => x.slice(0, 1)), ...l.flat()])]; return n.slice(0, max).map(i => `M${i}: ${cut(plan.found[i - 1].title, 110)}`).join('; ') + (n.length > max ? ` und ${n.length - max} weitere` : '') }

/** Der Bericht schreibt BoardLab selbst: Ein kleines Modell erfindet beim Zusammenfassen sonst Neues dazu */
export function reviewReport(board: Board, extra: { rules?: string[] } = {}): string {
  const plan = reviewPlan(board), p = progress(board, plan), own = plan.found.filter(isReport), all = p.faults.map(l => l.had!), ai = all.filter(l => l.is), loose = all.filter(l => !l.is), out: string[] = [], n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  const by = [...new Set((board.judged ?? []).map(j => j.by).filter(Boolean))].join(', '), torn = p.done.filter(l => l.had?.doubt), unsure = [...p.done, ...p.finds].filter(l => l.had?.state === 'unklar'), empty = emptyReview(p), gone = openAgain(board), taken = currentJudged(board).filter(j => j.id.startsWith(FOUND) && j.lines?.length === 1 && !isFault(j.lines[0].state) && j.lines[0].earlier?.length).map(j => foundAt(j, '')), said = p.done.filter(l => l.had?.state === 'ok'), against = said.filter(l => reportedAt(plan, l.line)), ok = said.filter(l => !against.includes(l))
  const other = formerPoint(board), closed = (board.former ?? []).reduce((s, f) => s + (f.done?.length ? f.judged.length : 0), 0)
  out.push(`# Prüfbericht ${board.name}`, '', ...(empty ? [`**${empty}**`, ''] : []), ...(other ? [`**${other}.**`, ''] : closed ? [`${closed} Funde einer früheren Fassung dieser Datei sind übernommen oder verworfen.`, ''] : []), `Von BoardLab gemeldet: ${n(own.filter(f => f.severity === 'error').length, 'Fehler', 'Fehler')}, ${n(own.filter(f => f.severity === 'warn').length, 'Warnung', 'Warnungen')}. Von der KI${by ? ` (${by})` : ''} zusätzlich gefunden: ${ai.length}${loose.length ? `, dazu ${n(loose.length, 'nicht prüfbare Aussage', 'nicht prüfbare Aussagen')}` : ''}. ${p.open.length ? `Unvollständig: ${n(p.open.length, 'Zeile', 'Zeilen')} von ${p.total} nicht angesehen.` : `Alle ${p.total} Zeilen beantwortet, davon ${unsure.filter(l => !p.finds.includes(l)).length} nicht beurteilbar.`}`)
  out.push('', `${own.length + ai.length ? `Fehler und Warnungen stehen nur unter „Von BoardLab gemeldet" (${own.length}) und „Von der KI gefunden" (${ai.length}).${ai.length ? ' Bei Funden der KI setzt BoardLab den Ist-Zustand ein; ob daraus ein Mangel folgt, sagt nur die KI.' : ''}` : 'Fehler und Warnungen: keine gefunden.'} Was unter „Nicht geprüft" steht, ist kein Mangel und gehört in keine Fehlerliste.`)
  out.push('', '## Von BoardLab gemeldet'); if (own.length) own.forEach((f, i) => out.push(`${i + 1}. (M${plan.found.indexOf(f) + 1}) ${f.severity === 'error' ? 'Fehler' : 'Warnung'}: ${f.title}. ${cut(f.detail ?? '', 420)} (Quelle: ${cut(f.source, 160)})`)); else out.push('Keine Fehler oder Warnungen aus der Entwurfsprüfung.')
  if (extra.rules?.length) out.push('', '## Regeln und Fertigung', ...extra.rules.map(r => `- ${r}`))
  out.push('', '## Von der KI gefunden'); if (ai.length) { out.push('Stelle und Ist-Zustand hat BoardLab aus dem Projekt eingesetzt. Vorgabe und Begründung stammen von der KI, wenn nicht anders vermerkt.'); ai.forEach((l, i) => out.push(`${i + 1}. ${l.state}: ${withCheck(l)}`)) } else out.push(p.open.length ? 'Bisher nichts.' : 'Nichts, was sich an der Platine festmachen ließ.')
  if (loose.length) out.push('', '## Aussagen der KI, nicht geprüft', 'BoardLab kann sie nicht nachsehen. Vor einer Änderung selbst prüfen.', ...loose.map((l, i) => `${i + 1}. ${l.state}: ${withCheck(l)}`))
  if (gone.length) out.push('', `## ${MOVED}`, 'Dort wurde seit dem Urteil der KI etwas geändert. Die Funde bleiben offen, bis sie neu beurteilt oder mit Grund zurückgenommen sind.', ...gone.map(t => `- ${t}`))
  const fixed = [...p.done, ...p.finds.filter(l => isFault(l.had!.state)), ...taken].filter(l => l.had?.earlier?.length); if (fixed.length) out.push('', '## Berichtigte Urteile', 'Es gilt das letzte.', ...fixed.map(l => `- ${where(l)}: ${l.had!.earlier!.map((e, i) => `${i ? '' : 'zuerst '}„${e.state}" (${e.text})`).join(', dann ')}, jetzt „${l.had!.state}" (${isFault(l.had!.state) ? faultText(l.had!) : l.had!.why})`))
  if (torn.length) out.push('', '## Widersprüchliche Urteile', 'Sie zählen als „unklar", nicht als „in Ordnung".', ...torn.map(l => `- ${where(l)}: ${DOUBT}: „${l.had!.why}"`))
  out.push('', '## Nicht geprüft', 'Das ist weder ein Fehler noch „in Ordnung". Es fehlt eine Angabe oder ein Urteil.')
  for (const [k, refs] of plan.gaps.slice(0, 30)) out.push(`- ${k}: ${refs.slice().sort(natural).slice(0, 10).join(', ')}${refs.length > 10 ? ` und ${refs.length - 10} weitere` : ''}`); if (plan.gaps.length > 30) out.push(`- ${plan.gaps.length - 30} weitere Punkte nennt design_review`)
  for (const l of unsure) if (!l.had!.doubt) out.push(`- ${where(l)}: ${l.had!.why}`)
  if (p.open.length) out.push(`- ${n(p.open.length, 'Zeile', 'Zeilen')} noch nicht angesehen: ${[...new Set(p.open.map(l => l.step.id))].slice(0, 12).join(', ')}`)
  out.push('', '## Laut KI ohne Beanstandung', ...(ok.length ? [`${ok.length} Zeilen. Das ist das Urteil der KI, keine Prüfung durch BoardLab. Ihre Begründungen im Wortlaut:`, ...ok.map(l => `- ${where(l)}: „${l.had!.why}"`)] : ['Nichts.']), ...(against.length ? [`${n(against.length, 'weitere Zeile zählt', 'weitere Zeilen zählen')} nicht: Die KI schrieb „ok", BoardLab meldet an diesem Teil oder Netz selbst einen Mangel.`, ...against.map(l => `- ${where(l)}: „${l.had!.why}" Dort meldet BoardLab ${because(plan, [reportsAt(plan, l.line)], 2)}`)] : []), '', 'Ob bestellt werden kann, sagt release_check.')
  return out.join('\n')
}
/** Kurzfassung zum wörtlichen Weitergeben: Beim eigenen Zusammenfassen holen kleine Modelle Zurückgewiesenes wieder hervor */
export function reviewSummary(board: Board): string {
  const plan = reviewPlan(board), p = progress(board, plan), own = plan.found.filter(isReport), all = p.faults.map(l => l.had!), ai = all.filter(l => l.is), loose = all.filter(l => !l.is), unsure = p.done.filter(l => l.had?.state === 'unklar').length, torn = p.done.filter(l => l.had?.doubt), told = p.done.filter(l => l.had?.state === 'ok').length, out: string[] = [], empty = emptyReview(p); if (empty) out.push(empty)
  const other = formerPoint(board); if (other) out.push(`${other}.`)
  const gone = openAgain(board); if (gone.length) out.push(`${MOVED}, bis dahin offen:`, ...gone.slice(0, 12).map(t => `- ${t}`), ...(gone.length > 12 ? [`… und ${gone.length - 12} weitere, siehe Bericht`] : []))
  if (own.length) { out.push('Von BoardLab gemeldet:'); own.slice(0, 12).forEach((f, i) => out.push(`${i + 1}. ${f.severity === 'error' ? 'Fehler' : 'Warnung'}: ${f.title}. ${cut(f.detail ?? '', 220)}`)); if (own.length > 12) out.push(`… und ${own.length - 12} weitere, siehe Bericht`) }
  if (ai.length) { out.push('Von der KI gefunden:'); ai.slice(0, 12).forEach((l, i) => out.push(`${i + 1}. ${l.state}: ${cut(faultText(l), 420)}${l.twice ? '' : ` ${UNCHECKED}.`}`)); if (ai.length > 12) out.push(`… und ${ai.length - 12} weitere, siehe Bericht`) }
  if (!own.length && !ai.length) out.push('Kein belegter Fehler und keine belegte Warnung.')
  if (loose.length) out.push(`${UNPROVEN}: ${loose.slice(0, 6).map(l => `${l.place} (${cut(l.why, 120)}${l.twice ? '' : `; ${UNCHECKED}`})`).join('; ')}${loose.length > 6 ? ` und ${loose.length - 6} weitere` : ''}.`)
  if (torn.length) out.push('Widersprüchlich, zählt als unklar:', ...torn.map(l => `- ${where(l)}: ${DOUBT}: „${l.had!.why}"`))
  out.push(`Nicht geprüft: ${plan.gaps.length} Punkte, zu denen Angaben fehlen, und ${unsure} von ${p.total} Zeilen, die die KI nicht beurteilen konnte${p.open.length ? `, dazu ${p.open.length} Zeilen, die niemand einzeln angesehen hat` : ''}. Das ist weder ein Fehler noch „in Ordnung".`, ...(told ? [`Zu ${told} Zeilen sagt die KI „in Ordnung". Das hat BoardLab nicht geprüft; ihre Begründungen stehen im Prüfbericht zum Nachlesen.`] : []), 'Ob bestellt werden kann, entscheidet die Schlussprüfung.')
  return out.join('\n')
}
