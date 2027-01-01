// Kritik an einer Platine: die schlimmsten Stellen mit Ort, Grund und den Werkzeugaufrufen, die sie beheben. Reihenfolge:
// erst was falsch ist (Sperren), dann was die Layoutnote am stärksten drückt. Gibt es kein Werkzeug, steht das dabei.
import { netShown } from '../netNames'
import { rulesOf } from '../rules'
import { thickCopper, thickExtra } from '../edit/rings'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { isBanned } from '../model'
import { distToSegment, pointInPoly } from '../geom'
import { bodyBox, footprintBox, rotateFootprint } from '../edit/edit'
import { checkLayout } from '../edit/copper'
import { DRC_LABEL, runDrc } from '../drc'
import { neededWidth, netCurrents } from '../current/ampacity'
import { netRules } from '../rules'
import { boxesMeet, boxGap, clean, D, netInfo, padBox, r2, type Box } from './common'
import type { QualityKey } from './quality'
import type { ReleaseState } from './release'
import { routeMetrics } from './routeMetrics'

export interface Step { tool: string; args: Record<string, unknown> }
export interface CritiqueItem {
  nr: number; kind: 'sperre' | 'layout'; topic: string; /** Teil der Layoutnote, den der Punkt drückt */ part?: QualityKey; at: Vec2; refs: string[]; net?: string; layer?: string
  /** was zu sehen ist und warum es stört */
  what: string; why: string
  /** Aufrufe in dieser Reihenfolge, noch nicht durchgerechnet (das macht mcp/trial.ts); leer = kein Werkzeug, siehe note */
  fix: Step[]; note?: string
  /** weitere Mängel am selben Netz, die derselbe Aufruf mit behebt */
  also?: string[]
}
/** Hinweis zum Neuverlegen; überholt, sobald die Probe etwas Besseres gefunden hat */
export const SAME_WAY = 'Bei unveränderter Anordnung kommt oft derselbe Weg heraus – dann erst die Teile im Weg versetzen.'
/** Breite, auf die eine dünne Versorgung gebracht wird (mm, Richtwert: Mitte menschlicher Platinen 0,41) */
export const RAIL_WIDTH = 0.4

const WHY: Record<string, string> = {
  decapScore: 'Je länger der Weg, desto weniger hilft der Kondensator gegen Stromspitzen.', railOhm: 'Dünne, lange Versorgung: Spannung fällt ab, Störungen koppeln über.', railThin: 'Dünne Versorgung wirkt wie ein Widerstand und eine Antenne; Fläche oder breiter Stamm ist üblich.',
  gndVias: 'Zu wenige Verbindungen zwischen den Masseflächen: Rückströme machen Umwege.', flyback: 'Beim Abschalten springt der Laststrom auf die Diode. Je größer die Schleife bis zum Schalter, desto höher die Spannungsspitze und die Störung.', powerIn: 'Verpolschutz und Eingangskondensator wirken erst hinter der langen Leitung; sie strahlt und fällt ab.', conLabels: 'Wer die Platine anschließt, sieht nicht, wo Plus, Minus oder welches Signal liegt – Verpolungsgefahr.', underPower: 'Die Bahn liegt im Störfeld und auf der Wärmefläche des Bauteils und zerschneidet dessen Kupfer.', pairRun: 'Ein Differenzpaar wirkt nur nebeneinander: gleiche Impedanz, wenig Abstrahlung.', pairVias: 'Ungleiche Via-Zahl macht das Paar unsymmetrisch.', pairSkew: 'Ungleiche Länge verschiebt die beiden Signale gegeneinander.',
  planeCut: 'Die Bahn schneidet einen Schlitz in die Masse; Rückströme anderer Signale müssen darum herum.', slotCross: 'Am Spalt verliert der Rückstrom seinen Weg direkt unter der Bahn und läuft außen herum.', xtal: 'Ungleiche Wege bringen ungleiche Streukapazität; der längere fängt mehr Störungen ein.', rfNear: 'Nachbarn koppeln in die HF-Leitung ein und verschieben ihre Impedanz.',
  unref: 'Ohne Massefläche darunter nimmt der Rückstrom einen weiten Weg und strahlt ab.', loopRatio: 'Große Stromschleifen strahlen ab und fangen Störungen ein.', padDiag: 'Schräg am Pad: sieht unruhig aus und kann beim Ätzen und Löten stören.', untidy: 'Wirkt unfertig: Bahnen gehören mittig ans Pad und ohne kleinen Versatz weitergeführt. Meist genügt es, das Netz neu zu verlegen.', padSide: 'Austritt an der langen Seite nimmt dem Nachbarpad Platz.',
  between: 'Zwischen den Pads entstehen beim Löten leicht Brücken, und die Bahn sperrt den Platz für die eigentliche Verbindung.', under: 'Unter Modulen lässt sich nichts nachmessen, und Funk- oder Quarzteile koppeln ein.', detour90: 'Langer Umweg: mehr Kupfer, mehr Störung, mehr Vias.', longDiag: 'Lange Schräge zerschneidet Platz und Massefläche.',
  cohesion: 'Das Teil gehört zu einem Anschluss und sollte daneben stehen.', protect: 'Schutz wirkt nur direkt am Stecker; dahinter ist die Störung schon auf der Platine.', empty: 'Ungenutzte Fläche: Die Platine kann kleiner oder luftiger aufgeteilt werden.', aligned: 'Einzeln stehende Kleinteile erschweren Bestückung und Prüfung.', edge: 'Ein Kabelstecker mitten auf der Platine ist im Gehäuse nicht erreichbar.', refsHidden: 'Bezeichner auf Pads oder unter Teilen sind nach dem Bestücken nicht lesbar.'
}
const TOPIC: Record<string, string> = { supply: 'Versorgung', decap: 'Stützkondensator', pairs: 'Differenzpaar', return: 'Rückstrom', routing: 'Leitungsführung', placement: 'Anordnung' }

/** Platzbedarf: Wer nur auf den Körper achtet, schlägt Plätze vor, die danach als „Bauteile überlappen" gemeldet werden */
const courtBox = (f: Footprint): Box => { const lines = f.graphics.filter(g => /CrtYd/.test(g.layer)); return lines.length ? footprintBox({ ...f, graphics: lines }) : grown(bodyBox(f), 0.25) }
const grown = (b: Box, d: number): Box => [b[0] - d, b[1] - d, b[2] + d, b[3] + d]
/**
 * Freier Platz für ein kleines Teil möglichst nah an einem Ziel-Pad: kein Körper, kein Rand, keine Sperrfläche, möglichst kein fremdes
 * Kupfer unter seinen Pads. Rückgabe sind die Angaben für place_parts; undefined = in 8 mm Umkreis nichts Besseres.
 */
export function spotNear(board: Board, ref: string, net: number, target: Pad, minGain = 0.5): { x: number; y: number; rotation: number; gap: number; clear: boolean } | undefined {
  const i = board.footprints.findIndex(f => f.ref === ref), f = board.footprints[i], own = f?.pads.find(p => p.net === net); if (!f || !own) return undefined
  const T = padBox(target), now = boxGap(padBox(own), T), hw = target.size.x / 2, hh = target.size.y / 2, bb = board.bbox
  const others = board.footprints.filter((o, k) => k !== i && (o.side === f.side || o.tht || o.pads.some(p => p.type !== 'smd'))).map(courtBox).filter(b => b[0] < target.at.x + 14 && b[2] > target.at.x - 14 && b[1] < target.at.y + 14 && b[3] > target.at.y - 14)
  const bans = (board.pourCutouts ?? []).filter(c => isBanned(c, 'pad') || isBanned(c, 'part') || c.part), cu = f.side === 'top' ? board.copperLayers[0] : board.copperLayers[board.copperLayers.length - 1]
  const tracks = board.tracks.filter(t => t.layer === cu && distToSegment(target.at, t.a, t.b) < 14), vias = board.vias.filter(v => D(v.at, target.at) < 14)
  const grow = (b: Box, d: number): Box => [b[0] - d, b[1] - d, b[2] + d, b[3] + d]
  let best: { x: number; y: number; rotation: number; gap: number; clear: boolean; cost: number } | undefined
  for (const turn of [0, 90, 180, 270]) {
    const g = turn ? rotateFootprint(board, i, turn).footprints[i] : f, body = courtBox(g), pads = g.pads.map(p => ({ net: p.net, b: padBox(p) })), k = g.pads.findIndex(p => p.net === net), o = g.pads[k].at
    for (let dx = -8; dx <= 8; dx += 0.25) for (let dy = -8; dy <= 8; dy += 0.25) {
      if (Math.abs(dx) < hw && Math.abs(dy) < hh) continue
      const mx = r2(target.at.x + dx - o.x + g.at.x, 2) - g.at.x, my = r2(target.at.y + dy - o.y + g.at.y, 2) - g.at.y, mv = (b: Box): Box => [b[0] + mx, b[1] + my, b[2] + mx, b[3] + my], pb = mv(pads[k].b), gap = boxGap(pb, T)
      let cost = gap + (turn === 0 ? 0 : 0.1); if (gap > now - minGain || best && cost >= best.cost) continue
      const q = grow(mv(body), 0.02); if (q[0] < bb.minX + 0.5 || q[1] < bb.minY + 0.5 || q[2] > bb.maxX - 0.5 || q[3] > bb.maxY - 0.5 || others.some(x => boxesMeet(q, x))) continue
      const mid = { x: (q[0] + q[2]) / 2, y: (q[1] + q[3]) / 2 }; if (board.outline[0] && !pointInPoly(mid.x, mid.y, board.outline[0]) || bans.some(c => [mid, { x: q[0], y: q[1] }, { x: q[2], y: q[1] }, { x: q[2], y: q[3] }, { x: q[0], y: q[3] }].some(p => pointInPoly(p.x, p.y, c.poly)))) continue
      let hits = 0; for (const p of pads) { const z = grow(mv(p.b), 0.15); for (const t of tracks) if (t.net !== p.net && segMeets(t.a, t.b, grow(z, t.w / 2))) hits++; for (const v of vias) if (v.net !== p.net && boxesMeet(z, [v.at.x - v.d / 2, v.at.y - v.d / 2, v.at.x + v.d / 2, v.at.y + v.d / 2])) hits++ }
      cost += 3 * hits; if (best && cost >= best.cost) continue
      best = { x: r2(g.at.x + mx), y: r2(g.at.y + my), rotation: r2(((g.rot % 360) + 360) % 360), gap: r2(gap), clear: !hits, cost }
    }
  }
  if (!best) return undefined
  const { cost: _, ...out } = best; return out
}
/** Strecke gegen Rechteck (Teilung in 0,2-mm-Schritte genügt für Bahnen) */
function segMeets(a: Vec2, b: Vec2, z: Box): boolean {
  if (Math.max(a.x, b.x) < z[0] || Math.min(a.x, b.x) > z[2] || Math.max(a.y, b.y) < z[1] || Math.min(a.y, b.y) > z[3]) return false
  const n = Math.max(1, Math.ceil(D(a, b) / 0.2)); for (let k = 0; k <= n; k++) { const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n; if (x > z[0] && x < z[2] && y > z[1] && y < z[3]) return true }
  return false
}

export function critique(board: Board, state: ReleaseState, o: { limit?: number } = {}): { items: CritiqueItem[]; rest: number } {
  const limit = o.limit ?? 12, out: Omit<CritiqueItem, 'nr'>[] = [], info = netInfo(board), name = (n: number) => netShown(board, n), idx = (n?: string) => n ? (k => k > 0 ? k : board.nets.findIndex((x, i) => i > 0 && clean(x) === clean(n)))(board.nets.findIndex((_, i) => netShown(board, i) === n)) : -1
  const by = new Map(board.footprints.map(f => [f.ref, f] as const)), route = routeMetrics(board), hasTracks = (n: number) => board.tracks.some(t => t.net === n), planeNet = (n: number) => info.plane.has(n) || info.ground.has(n)
  const reroute = (nets: number[], pre: Step[] = []): Step[] => {
    const l = [...new Set(nets)].filter(n => n > 0), own = l.filter(n => !planeNet(n)), planes = l.filter(planeNet)
    return [...pre, ...(own.length ? [{ tool: 'reroute_nets', args: { nets: own.map(name) } }] : []), ...(planes.length ? [{ tool: 'route_all', args: { nets: planes.map(name) } }] : [])]
  }
  /** Teil umsetzen, seine alten Bahnenden lösen, neu verlegen */
  const move = (ref: string, net: number, target: Pad): { fix: Step[]; note?: string } => {
    const s = spotNear(board, ref, net, target), f = by.get(ref); if (!s || !f) return { fix: [], note: 'Im Umkreis ist kein freier Platz – Nachbarn verschieben (place_parts) oder neu anordnen (auto_place).' }
    const nets = [...new Set(f.pads.map(p => p.net).filter(n => n > 0))]
    return { fix: reroute(nets, [{ tool: 'place_parts', args: { items: [{ refs: [ref], x: s.x, y: s.y, rotation: s.rotation }] } }]), ...(s.clear ? {} : { note: 'Am neuen Platz liegen fremde Bahnen – danach check_layout und die gemeldeten Netze ebenfalls neu verlegen.' }) }
  }

  // ---------- Sperren mit Ort ----------
  const lay = checkLayout(board), byNet = new Map<number, typeof lay.airwires>(); for (const a of lay.airwires) byNet.set(a.net, [...(byNet.get(a.net) ?? []), a])
  for (const [n, l] of byNet) out.push({ kind: 'sperre', topic: 'Offene Verbindung', at: { x: (l[0].a.x + l[0].b.x) / 2, y: (l[0].a.y + l[0].b.y) / 2 }, refs: [], net: name(n), what: `${name(n)}: ${l.length === 1 ? 'eine Verbindung fehlt' : `${l.length} Verbindungen fehlen`}`, why: 'Ohne sie arbeitet die Schaltung nicht.', fix: [{ tool: 'route_all', args: { nets: [name(n)] } }], note: 'Bleibt sie offen: Bauteile auseinanderrücken oder auto_place mit größerem gap, notfalls set_layers mit 4 Lagen.' })
  const seen = new Set<string>()
  for (const v of runDrc(board).violations.filter(v => v.severity === 'error' && v.kind !== 'open')) {
    if (seen.has(v.kind) && out.length >= limit) continue
    seen.add(v.kind); out.push({ kind: 'sperre', topic: DRC_LABEL[v.kind], at: v.at, refs: v.refs ?? [], layer: v.layer, what: v.text, why: 'Verstoß gegen Regeln oder Fertigungsgrenze.', fix: [], note: 'Betroffene Bahn mit reroute_nets neu verlegen oder das Bauteil mit place_parts versetzen; Einzelheiten: run_drc.' })
  }

  // Sperren ohne eigenen Ort: Sonst zeigt die Kritik nur Schönheitsfehler, während die Freigabe an etwas anderem hängt
  for (const g of state.blockers) {
    if (/Verbindungen verlegt|Kurzschl|Regelprüfung/.test(g.title)) continue
    const power = /^Leistungsflächen/.test(g.title), names = [...g.detail.matchAll(/\(([A-Z][\w+.-]*)\)/g)].map(m => idx(m[1])).filter(n => n > 0), carry = /^Vias tragen/.test(g.title) ? [...g.detail.matchAll(/(?:^|, |; )([^\s:,;]+): \d+ Vias?/g)].map(m => m[1]) : [], f = board.footprints.find(f => [...names, ...carry.map(idx)].some(n => f.pads.some(p => p.net === n)))
    out.push({
      kind: 'sperre', topic: g.title, at: f?.at ?? { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }, refs: [], what: g.detail, why: power ? 'Zu schmales Kupfer wird bei diesem Dauerstrom zu warm.' : 'Sperrt die Freigabe.', fix: power && !thickCopper(board) ? [{ tool: 'set_stackup', args: { outer_um: 70 } }, { tool: 'route_all', args: {} }] : carry.length ? [{ tool: 'route_all', args: { nets: carry } }] : [],
      note: carry.length ? 'route_all setzt weitere Vias neben die überlasteten. Reicht der Platz nicht: Teile dort auseinanderrücken, damit das Netz auf einer Lage bleibt, oder den echten Dauerstrom eintragen (set_net_rules, current).' : power ? `Den Nutzer fragen, was gilt: ${thickCopper(board) ? 'mehr Platz für die Fläche' : `70 µm Außenkupfer (braucht etwa die halbe Breite, ${thickExtra(board)})`} oder weniger Dauerstrom, wenn nicht alle Ausgänge zugleich voll laufen (set_net_rules, current mit dem echten Wert).`
        : /Wunsch/.test(g.title) ? 'plan_design mit passenden answers, dann build_design – nicht am Layout nachbessern.' : 'Einzelheiten: run_checks.'
    })
  }

  // ---------- Layout, stärkste Wirkung zuerst; je Netz und Mangel eine Zeile ----------
  const planned = new Map<string, Omit<CritiqueItem, 'nr'>>()   // Netz → Punkt, der es schon neu verlegt
  const used = new Set<string>(), cur = netCurrents(board), nr = netRules(board)
  for (const x of state.layout.findings) {
    const n = idx(x.net), key = `${x.part}|${x.part === 'pairs' || x.part === 'supply' || x.part === 'return' ? x.net : x.part === 'routing' && x.metric !== 'between' ? x.metric + x.net : x.refs[0] + x.metric}`; if (used.has(key)) continue
    used.add(key)
    const wide = x.part === 'supply' && x.net ? planned.get(x.net) : undefined
    if (wide?.topic === TOPIC.supply) { (wide.also ??= []).push(x.text); continue }
    let fix: Step[] = [], note: string | undefined
    const near = (ref: string, net: number): Pad | undefined => by.get(ref)?.pads.filter(p => p.net === net).sort((a, b) => D(a.at, x.at) - D(b.at, x.at))[0]
    if (x.metric === 'decapScore') {
      if (x.refs.length < 2) note = 'Kondensator fehlt im Schaltplan: mit schematic_apply ergänzen (100 nF zwischen Versorgungspin und Masse).'
      else { const t = near(x.refs[1], n); if (t) ({ fix, note } = move(x.refs[0], n, t)) }
    } else if (x.metric === 'powerIn') { const t = near(x.refs[0], n); if (t) ({ fix, note } = move(x.refs[1], n, t)); note = `Besser den Stecker ${x.refs[0]} neben den Eingang der Versorgung setzen oder die ganze Eingangsgruppe mitnehmen.${note ? ' ' + note : ''}` }
    else if (x.metric === 'cohesion' || x.metric === 'protect' || x.metric === 'flyback') { const t = near(x.refs[1], n); if (t) ({ fix, note } = move(x.refs[0], n, t)) }
    else if (x.part === 'supply') {
      if (x.metric === 'gndVias' || n < 1) { if (n > 0) fix = [{ tool: 'finish_copper', args: { stitch: { net: name(n) } } }]; note = 'Setzt Vias im Raster; die Masse braucht dafür Flächen auf mindestens zwei Lagen.' }
      else {
        const r = nr[n], a = cur.get(n)?.current, w = Math.max(RAIL_WIDTH, r?.width ?? 0, a ? Math.ceil(neededWidth(board, 'F.Cu', a) * 20) / 20 : 0), named = r?.cls && board.rules?.classes.find(c => c.name === r.cls)
        // Die Breite gilt für die ganze Klasse: Jedes schmalere Netz darin muss mit neu verlegt werden, sonst steht es danach als Regelfehler da
        const same = named ? [...new Set(board.tracks.filter(t => t.net !== n && nr[t.net]?.cls === r.cls && t.w < w - 1e-6 && !planeNet(t.net)).map(t => t.net))] : []
        fix = reroute([n, ...same], [{ tool: 'set_net_rules', args: { rules: [{ nets: named ? named.nets : [name(n)], width: w, ...(named ? { name: r.cls } : { name: `Versorgung ${x.net}`, ...(a ? { current: a } : {}) }) }] } }])
        note = 'Reicht der Platz nicht: 4 Lagen (set_layers) geben der Versorgung eine eigene Fläche.'
      }
    } else if (x.part === 'pairs') { const p = route.pairs.find(p => p.p === x.net); if (p) { fix = reroute([idx(p.p), idx(p.n)], p.listed ? [] : [{ tool: 'set_net_rules', args: { rules: [{ nets: [p.p, p.n], name: p.name, pair_gap: rulesOf(board).clearance }] } }]); note = 'Erst die beiden Pads von Stecker, Schutz und Controller in eine Linie drehen, dann verlegen. Breite und Spalt für 90 Ohm (USB) oder 120 Ohm (CAN) rechnet calc_impedance.' } }
    else if (x.metric === 'planeCut') { if (n > 0) fix = reroute([n]); note = 'Das Netz gehört auf eine Außenlage; ist dort kein Platz, Teile auseinanderrücken.' }
    else if (x.metric === 'slotCross') { if (n > 0 && !planeNet(n)) fix = reroute([n]); note = 'Hilft das nicht: die Fläche darunter durchgehend führen oder beidseits der Kreuzung Masse-Vias, zwischen zwei Versorgungen Kondensatoren setzen.' }
    else if (x.metric === 'xtal') note = `${x.refs[0]} drehen oder näher an den Baustein setzen, bis beide Wege etwa gleich lang sind (place_parts, danach reroute_nets).`
    else if (x.part === 'return') {
      // Der Rückstrom läuft auf der nächsten Lage: bei zwei Lagen unten, ab vier Lagen innen direkt unter den Bahnen, sofern dort nicht schon eine andere Fläche liegt
      const g = [...info.ground][0], cu = board.copperLayers, inner = cu.slice(1, -1), used = (l: string) => board.zones.some(z => z.layer === l && z.filled && z.net !== g), goal = inner.find(l => !used(l)) ?? cu[cu.length - 1]
      const poured = g && board.zones.some(z => z.net === g && z.filled && (inner.length ? inner.includes(z.layer) || z.layer === goal : z.layer === goal))
      if (g && !poured) fix = [{ tool: 'add_pour', args: { layer: goal, net: name(g) } }]; else if (n > 0) fix = reroute([n])
    } else if (x.metric === 'edge') { const f = by.get(x.refs[0]); if (f) { const t = toEdge(board, f); fix = [{ tool: 'place_parts', args: { items: [{ refs: [t.ref], x: t.x, y: t.y }] } }, { tool: 'route_all', args: {} }]; note = 'Vorher prüfen, ob an der Kante Platz ist und der Stecker nach außen zeigt.' } }
    else if (x.metric === 'empty') { const fixed = board.design?.want?.some(w => w.key === 'size'); fix = [{ tool: 'auto_place', args: fixed ? {} : { fit: true } }, { tool: 'route_all', args: {} }]; note = `Setzt alle Bauteile neu – vorher snapshot save.${fixed ? ' Das Maß ist vom Nutzer vorgegeben: Platine nicht verkleinern, die freie Fläche darf bleiben.' : ''}` }
    else if (x.metric === 'conLabels') note = 'Mit add_text neben die Anschlüsse schreiben, was dort anliegt.'
    else if (x.metric === 'refsHidden') note = 'Kein Werkzeug: in der App „Bezeichner ordnen".'
    else if (x.metric === 'aligned') continue
    else if (n > 0 && !planeNet(n)) { fix = reroute([n]); note = SAME_WAY }
    else if (n > 0) note = 'Das Netz liegt als Fläche: das kurze Stück zum Via mit remove_tracks entfernen und mit add_track gerade aus dem Pad führen.'
    // Das Netz wird weiter oben schon neu verlegt: dort anhängen statt denselben Aufruf noch einmal zu nennen
    const plain = x.part === 'routing' && fix.length > 0, first = x.net ? planned.get(x.net) : undefined
    if (plain && first) { (first.also ??= []).push(x.text); continue }
    const item: Omit<CritiqueItem, 'nr'> = { kind: 'layout', topic: TOPIC[x.part], part: x.part, at: x.at, refs: x.refs, net: x.net, layer: x.layer, what: x.text, why: WHY[x.metric] ?? '', fix, ...(note ? { note } : {}) }
    out.push(item); for (const s of fix) if (s.tool === 'reroute_nets') for (const net of s.args.nets as string[]) if (!planned.has(net)) planned.set(net, item)
  }
  for (const x of out) if (x.also && x.also.length > 4) x.also = [...x.also.slice(0, 4), `und ${x.also.length - 4} weitere`]
  return { items: out.slice(0, limit).map((x, i) => ({ nr: i + 1, ...x, at: { x: r2(x.at.x), y: r2(x.at.y) } })), rest: Math.max(0, out.length - limit) }
}
/** Stecker rechtwinklig an die nächste Kante schieben. Gemessen wird bis zum wirklichen Umriss: Bei runden Platinen und solchen mit Armen läge das umschließende Rechteck daneben */
export function toEdge(board: Board, f: Footprint) {
  const z = bodyBox(f), bb = board.bbox, o = board.outline[0] ?? [], cx = (z[0] + z[2]) / 2, cy = (z[1] + z[3]) / 2
  const ray = (x: number, y: number, sx: number, sy: number, box: number) => {
    const hits = o.flatMap((p, i) => { const q = o[(i + 1) % o.length], [a, b, c, d] = sx ? [p.y - y, q.y - y, p.x, q.x] : [p.x - x, q.x - x, p.y, q.y]; if (a > 0 === b > 0) return []; const at = c + (d - c) * a / (a - b), t = (at - (sx ? x : y)) * (sx || sy); return t >= -1e-6 ? [Math.max(0, t)] : [] })
    return o.length > 2 && hits.length ? Math.min(...hits) : box
  }
  const l: [number, number, number][] = [[ray(z[0], cy, -1, 0, z[0] - bb.minX), -1, 0], [ray(z[2], cy, 1, 0, bb.maxX - z[2]), 1, 0], [ray(cx, z[1], 0, -1, z[1] - bb.minY), 0, -1], [ray(cx, z[3], 0, 1, bb.maxY - z[3]), 0, 1]], [d, sx, sy] = l.sort((a, b) => a[0] - b[0])[0]
  return { ref: f.ref, x: r2(f.at.x + sx * d), y: r2(f.at.y + sy * d) }
}
