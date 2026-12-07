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
import { autoRouteNet, dropUnusedBones, escapeInterleaved, fanoutPads, stitchIslands } from './pathfind'
import { refillZones } from './pour'
import { neckSegments } from '../drc'
import { rulesOf } from '../rules'

export interface RouteAllOptions {
  /** Breite je Netz (mm) */
  width: (net: number) => number
  via: { d: number; drill: number }
  /** so oft höchstens neu verlegen, wenn etwas offen bleibt (Standard 3) */
  passes?: number
  /** nur diese Netze (Standard: alle mit offenen Verbindungen) */
  nets?: number[]
  /** ab dieser Breite gilt ein Netz als Leistungsnetz (Standard 0,8 mm) */
  powerWidth?: number
  /** Reihenfolge zum Anfangen (Schritte wie in RouteAllResult.order) */
  order?: string[]
  onPass?: (pass: number, open: number) => void
}
export interface RouteAllResult { board: Board; open: number; passes: number; fanout: number; ms: number; /** Reihenfolge des besten Durchgangs: Netzname, '#fan' = Anbinden, 'NAME~' = schmaler Rest eines Leistungsnetzes */ order: string[] }

export function routeAll(board: Board, o: RouteAllOptions): RouteAllResult {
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
  const fresh = !board.vias.length && !board.tracks.some(t => board.copperLayers.includes(t.layer))
  const nets = targets.length && !o.nets && fresh ? [...new Set([...targets, ...pourNets])] : targets
  const guard = targets.length ? pourNets.filter(n => !nets.includes(n)) : []
  const planes = new Set([...board.zones, ...(board.pours ?? [])].map(z => z.net).filter(n => nets.includes(n)))
  const pw = o.powerWidth ?? 0.8
  const power = nets.filter(n => !planes.has(n) && o.width(n) >= pw).sort((a, b) => o.width(b) - o.width(a))
  const count = new Map<number, number>(); for (const a of open0) count.set(a.net, (count.get(a.net) ?? 0) + 1)
  const name = (n: number) => board.nets[n]
  const byName = new Map(nets.map(n => [name(n), n]))
  const rest = nets.filter(n => !planes.has(n) && !power.includes(n)).sort((a, b) => (count.get(a) ?? 0) - (count.get(b) ?? 0) || a - b)
  let order = o.order?.filter(s => s === '#fan' || byName.has(s.replace('~', ''))) ?? [...(planes.size ? ['#fan'] : []), ...power.map(n => name(n) + '~'), ...rest.map(name)]
  if (planes.size && !order.includes('#fan')) order = ['#fan', ...order]
  const narrow = (w: number) => [...new Set([w, 0.25, 0.2].filter(x => x <= w))]
  const hasPours = !!board.pours?.length
  const routePlane = (b: Board, p: number) => { for (const w of narrow(Math.min(o.width(p), 0.4))) { const r = autoRouteNet(b, p, { w, via: o.via }); b = r.board; if (!r.open) break } return b }

  // Flächen-Netze aus guard, deren Nachbessern in einem Durchgang gescheitert ist: ab dem nächsten Durchgang zuerst anbinden
  const promoted = new Set<number>()
  // verschränkte Pads (USB-C D+/D−): Bleibt eines der Netze offen, versucht ein zusätzlicher Durchgang mit derselben
  // Reihenfolge, das eingeschlossene Netz zuerst über Stichleitung und Via aus der Reihe zu holen (Dog-Bone) – vor dem
  // Füllen, sonst nimmt die Füllung der Masse den Platz vor der Reihe. Die Dog-Bones bleiben für die weiteren Durchgänge
  // nur, wenn dieser Versuch besser war; was sie am Ende nicht verbinden, kommt wieder weg.
  const esc = escapeInterleaved(board, nets.filter(n => !planes.has(n)), { width: o.width, via: o.via })
  const involved = new Set(esc.bones.flatMap(x => [x.net, x.around]))
  let bonesOn = false, bonesTry = false, bonesTried = false
  const run = (ord: string[]) => {
    const withBones = bonesOn
    let b = refillZones(withBones ? esc.board : board).board, fan = 0
    for (const n of power) { const r = autoRouteNet(b, n, { w: o.width(n), via: o.via }); b = r.board }
    for (const s of ord) {
      if (s === '#fan') { for (const p of new Set([...planes, ...promoted])) { const r = fanoutPads(b, p, { w: Math.min(o.width(p), 0.4), via: o.via }); b = r.board; fan += r.added } continue }
      const n = byName.get(s.replace('~', '')); if (n === undefined) continue
      // schmal nur als Notbehelf: wo die Sollbreite Platz hat, wird die schmal gefundene Bahn breit (full)
      for (const w of s.endsWith('~') ? narrow(0.25) : narrow(o.width(n))) { const r = autoRouteNet(b, n, { w, via: o.via, full: o.width(n) }); b = r.board; if (!r.open) break }
    }
    if (withBones) b = dropUnusedBones(b, esc.bones)
    // Flächen neu füllen, bevor geprüft wird: erst danach zeigt sich, welche Pads die Bahnen von der Fläche abgeschnitten haben
    if (hasPours) b = refillZones(b).board
    let after = checkLayout(b).airwires
    // abgetrennte Flächenstücke zuerst über ein Via zur Fläche der anderen Lage, was dann noch offen ist, über Leiterbahnen
    const join = (ps: number[]) => {
      if (!ps.length) return
      let added = 0
      for (const p of ps) { const s = stitchIslands(b, p, o.via); b = s.board; added += s.added }
      if (added) { b = refillZones(b).board; after = checkLayout(b).airwires }
      const still = ps.filter(p => after.some(a => a.net === p))
      for (const p of still) b = routePlane(b, p)
      if (still.length) { b = refillZones(b).board; after = checkLayout(b).airwires }
    }
    join([...planes].filter(p => after.some(a => a.net === p)))
    const more = (n: number) => after.filter(a => a.net === n).length - (count.get(n) ?? 0)
    join(guard.filter(n => more(n) > 0))
    // Nachbessern gescheitert (kein Platz für ein Via in der Insel, kein Weg für eine Bahn – die neuen Bahnen schließen das
    // Pad ein): Dann werden die Pads dieses Netzes doch zuerst angebunden ('#fan'), im nächsten Durchgang, solange die Wege
    // am Pad noch frei sind. Bereits angebundene Pads bleiben dabei, wie sie sind; eine Fläche, die das Verlegen nicht
    // aufbricht, bleibt unangetastet.
    let newly = false
    for (const p of guard) if (more(p) > 0 && !promoted.has(p)) { promoted.add(p); newly = true }
    // offen: alles der verlegten Netze, von den übrigen Flächen-Netzen nur, was das Verlegen neu aufgebrochen hat
    const left = [...after.filter(a => nets.includes(a.net)), ...guard.flatMap(n => after.filter(a => a.net === n).slice(0, Math.max(0, more(n))))]
    return { b, left, fan, thin: thin(b), newly }
  }
  // Bahnstücke unter der Sollbreite außerhalb des Halses am Pad – so zählt sie die Regelprüfung als zu schmal
  const minW = rulesOf(board).trackWidth
  const thin = (b: Board) => { const nk = neckSegments(b, minW, t => o.width(t.net)); return b.tracks.reduce((s, t, i) => s + (t.net > 0 && t.w < o.width(t.net) - 1e-6 && !nk.has(i) ? 1 : 0), 0) }

  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  let best: ReturnType<typeof run> | null = null, bestOrder = order, pass = 0
  let passes = Math.max(1, o.passes ?? 3)
  for (; pass < passes; pass++) {
    const r = run(order)
    // ein Flächen-Netz muss erst angebunden werden: dafür gibt es noch einen Durchgang, auch wenn sonst Schluss wäre
    if (r.newly && pass + 1 >= passes) passes = pass + 2
    // Versuch mit Dog-Bones ausgewertet: behalten nur, wenn er der beste Durchgang ist
    if (bonesTry) { bonesTry = false; if (best && r.left.length >= best.left.length) bonesOn = false }
    const toBones = !bonesOn && !bonesTried && r.left.some(a => involved.has(a.net))
    if (toBones) { bonesOn = bonesTry = bonesTried = true; passes++ }
    o.onPass?.(pass + 1, r.left.length)
    // bester Durchgang: am wenigsten offen, bei Gleichstand die wenigsten zu schmalen Stücke
    if (!best || r.left.length < best.left.length || (r.left.length === best.left.length && r.thin < best.thin)) { best = r; bestOrder = order }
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
  return { board: best!.b, open: best!.left.length, passes: pass, fanout: best!.fan, ms: Date.now() - t0, order: bestOrder }
}
