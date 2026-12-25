// Prüfungen am Gehäuse. Jede Prüfung liefert ok/Warnung/Fehler – oder „konnte nicht prüfen", wenn die Rechnung selbst
// scheitert (dann ist das Ergebnis unbekannt, nicht schlecht).
import type { Manifold } from 'manifold-3d'
import type { Board, Vec2 } from '../model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { boxCorners, distToBox, pcbScrew, type PartBox } from './derive'
import { FANS, INSERT_EXTRA, SCREWS } from './tables'
import type { CaseBuild, CaseMesh, CasePart } from './build'

export type CheckLevel = 'ok' | 'warn' | 'error' | 'unknown'
/** origin: woher Grenzwert und Verfahren der Prüfung kommen */
export interface CaseCheck { id: string; level: CheckLevel; title: string; detail: string; refs?: string[]; origin?: string }

/** Herkunft der Prüfungen: gerechnet am Körpermodell, Norm, Herstellerangabe oder Startwert für den Druck */
export const CHECK_ORIGIN: Record<string, string> = {
  solid: 'gerechnet: jede Netzkante genau zweimal, in entgegengesetzter Richtung',
  clear: 'gerechnet am Körpermodell; Bauteile als Quader aus Footprint und Höhe (Höhe aus Datenblatt oder Bauform geschätzt); 0,2 mm = eine Druckschicht, Startwert',
  fan: 'gerechnet; Rahmenmaß und Bautiefe der hinterlegten Lüfter (Datenblätter, siehe Wärme im Gehäuse)',
  pcbfit: 'gerechnet am Körpermodell',
  colfloor: 'Länge des Einsatzes laut Hersteller; Tasche 1 mm und Restboden 0,8 mm sind Startwerte',
  hold: 'Richtwert: mindestens zwei Befestigungspunkte',
  wall: 'Startwerte für 0,4-mm-Düse (Wand 1,2 mm, Boden 0,8 mm); Wand um den Einsatz laut Hersteller',
  print: 'Richtwert: Überhänge flacher als 45° und lange Brücken brauchen Stützen',
  hole: 'Durchgangsloch nach ISO 273, Reihe fein',
  head: 'Kopfdurchmesser nach ISO 4762 plus 0,3 mm; Kupfer der Außenlagen einschließlich Flächen',
  screw: 'Normlängen ISO 4762; Einschraubtiefe laut Einsatz bzw. Richtwert 2 × d bei gewindeformenden Schrauben',
  open: 'gerechnet: Querschnitt des Steckers in der Wand gegen den Ausschnitt',
}

/** Mindestmaße für FDM (Startwerte): Wand 1,2 mm (≈ 3 Linien), Boden/Decke 0,8 mm (4 Schichten) */
export const MIN_WALL = 1.2, MIN_FLOOR = 0.8

/** Jede Kante genau zweimal, in entgegengesetzter Richtung: geschlossenes, orientiertes Netz */
export function closedMesh(m: CaseMesh): boolean {
  const half = new Map<string, number>()
  const ix = m.index
  if (!ix.length) return false
  for (let i = 0; i < ix.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = ix[i + k], b = ix[i + (k + 1) % 3], key = a + ',' + b
    half.set(key, (half.get(key) ?? 0) + 1)
  }
  for (const [key, n] of half) { if (n !== 1) return false; const [a, b] = key.split(','); if (half.get(b + ',' + a) !== 1) return false }
  return true
}

/** Punkte eines Teils in Drucklage */
export function printTransform(print: CasePart['print']): (x: number, y: number, z: number) => [number, number, number] {
  if (print === 'flip') return (x, y, z) => [x, -y, -z]
  if (print === 'side') return (x, y, z) => [-z, y, x]
  return (x, y, z) => [x, y, z]
}

/** Überhänge in Drucklage: waagerechte Unterseiten (Brücken) und schräge Unterseiten flacher als 45° */
/** ignoreTo: waagrechte Flächen bis zu dieser Höhe über dem Bett nicht zählen (Grund vertiefter Schrift, nur strichbreit) */
export function overhangs(part: CasePart, ignoreTo = 0): { bridge: number; slope: number } {
  const f = printTransform(part.print), p = part.mesh.position, ix = part.mesh.index
  const pts: [number, number, number][] = []
  let zmin = Infinity
  for (let i = 0; i < p.length; i += 3) { const q = f(p[i], p[i + 1], p[i + 2]); pts.push(q); if (q[2] < zmin) zmin = q[2] }
  let bridge = 0, slope = 0
  for (let i = 0; i < ix.length; i += 3) {
    const a = pts[ix[i]], b = pts[ix[i + 1]], c = pts[ix[i + 2]]
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz)
    if (len < 1e-12) continue
    const cz = nz / len
    if (cz > -0.72) continue
    if (Math.min(a[2], b[2], c[2]) < zmin + 0.25) continue // liegt auf dem Bett
    if (cz < -0.98) { if (Math.max(a[2], b[2], c[2]) > zmin + ignoreTo) bridge += len / 2 } else slope += len / 2
  }
  return { bridge, slope }
}

/** Abstand eines Punkts zu einer Fläche; 0 = liegt darin */
const distPoly = (at: Vec2, poly: Vec2[]) => pointInPoly(at.x, at.y, poly) ? 0 : distLoop(at, poly)
/** Reicht das Kupfer einer Fläche (mit Aussparungen) näher als r an den Punkt? */
function zoneNear(z: Board['zones'][number], at: Vec2, r: number): boolean {
  return z.polys.some((p, i) => {
    if (p.length < 3) return false
    const hs = z.holes?.[i] ?? [], hole = hs.find(h => h.length >= 3 && pointInPoly(at.x, at.y, h))
    // Punkt in einer Aussparung: nächstes Kupfer ist deren Rand; sonst Rand der Fläche (0, wenn der Punkt darauf liegt)
    return (hole ? distLoop(at, hole) : distPoly(at, p)) < r
  })
}
/** Kupfer einer Seite im Kreis um einen Punkt (Platinen-Koordinaten): Pads, Vias, Leiterbahnen und Kupferflächen. Kupfer im
 *  Netz des Befestigungslochs selbst zählt nicht: Die Schraube liegt ohnehin auf diesem Netz. */
export function copperNear(board: Board, at: Vec2, r: number, side: 'top' | 'bottom', skipRef?: string) {
  const pre = side === 'top' ? 'F.' : 'B.', cu = side === 'top' ? board.copperLayers[0] : board.copperLayers[board.copperLayers.length - 1]
  const out: { what: string; net: string; exposed: boolean }[] = []
  const own = new Set(board.footprints.flatMap(f => f.pads).filter(p => p.net > 0 && p.type === 'thru' && Math.hypot(p.at.x - at.x, p.at.y - at.y) < 0.05).map(p => p.net))
  for (const f of board.footprints) {
    if (f.ref && f.ref === skipRef) continue
    for (const p of f.pads) {
      if (Math.hypot(p.at.x - at.x, p.at.y - at.y) < 0.05) continue // das Befestigungsloch selbst
      if (!p.layers.some(l => l === cu || l === '*.Cu' || (l.startsWith(pre) && l.endsWith('.Cu')))) continue
      if (!own.has(p.net) && distPoly(at, padOutline(p)) < r) out.push({ what: `Pad ${f.ref}.${p.num}`, net: board.nets[p.net] ?? '', exposed: true })
    }
  }
  for (const v of board.vias) if (!own.has(v.net) && Math.hypot(v.at.x - at.x, v.at.y - at.y) - v.d / 2 < r) out.push({ what: 'Via', net: board.nets[v.net] ?? '', exposed: side === 'top' ? v.tentTop === false : v.tentBottom === false })
  for (const t of board.tracks) if (t.layer === cu && !own.has(t.net) && (t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]).some((p, i, q) => i > 0 && distToSegment(at, q[i - 1], p) - t.w / 2 < r)) out.push({ what: 'Leiterbahn', net: board.nets[t.net] ?? '', exposed: false })
  for (const z of board.zones) if (z.layer === cu && !own.has(z.net) && zoneNear(z, at, r)) out.push({ what: 'Kupferfläche', net: board.nets[z.net] ?? '', exposed: false })
  return out
}

export function checkCase(b: CaseBuild, board: Board): CaseCheck[] {
  const out: CaseCheck[] = []
  const w = b.wasm, d = b.derived, L = d.levels
  const run = (id: string, title: string, fn: () => Omit<CaseCheck, 'id' | 'title'> | Omit<CaseCheck, 'id' | 'title'>[]) => {
    try { const r = fn(); for (const x of Array.isArray(r) ? r : [r]) out.push({ id, title, origin: CHECK_ORIGIN[id], ...x }) }
    catch (e) { out.push({ id, title, origin: CHECK_ORIGIN[id], level: 'unknown', detail: 'konnte nicht prüfen: ' + (e as Error).message }) }
  }
  const fmt = (v: number, n = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: n })

  // 1. Körper gültig und geschlossen
  run('solid', 'Körper gültig und geschlossen', () => b.parts.map(p => {
    const closed = closedMesh(p.mesh)
    const good = p.status === 'NoError' && p.volume > 0 && closed
    return { level: good ? 'ok' : 'error', detail: `${p.name}: ${good ? `geschlossen, ${fmt(p.volume / 1000)} cm³` : `${p.status !== 'NoError' ? 'Bibliothek meldet ' + p.status : ''}${!closed ? ' Netz nicht geschlossen' : ''}${p.volume <= 0 ? ' kein Volumen' : ''}`}` } as const
  }))

  // 2. Abstand Bauteile ↔ Gehäuse (Quader aus Footprint und Höhe)
  const boxSolid = (x: PartBox): Manifold => w.Manifold.cube([2 * x.hl, 2 * x.hw, x.z1 - x.z0], true).rotate([0, 0, x.rot]).translate([x.c.x, x.c.y, (x.z0 + x.z1) / 2])
  run('clear', 'Abstand Bauteile ↔ Wand, Deckel, Dome', () => {
    const solids = [{ name: 'Unterschale', m: b.solids.base }, { name: 'Deckel', m: b.solids.lid }, ...b.solids.extras.map((m, i) => ({ name: b.parts[i + 2]?.name ?? 'Zusatzteil', m }))]
    const hits: string[] = [], tight: string[] = [], refsHit: string[] = [], refsTight: string[] = []
    let minGap = Infinity
    for (const x of d.boxes) {
      const bs = boxSolid(x)
      for (const s of solids) {
        const inter = bs.intersect(s.m).volume()
        if (inter > 1e-3) { hits.push(`${x.ref} ↔ ${s.name} (${fmt(inter, 1)} mm³)`); refsHit.push(x.ref); continue }
        const g = bs.minGap(s.m, 1)
        if (g < minGap) minGap = g
        if (g < 0.2 - 1e-6) { tight.push(`${x.ref} ↔ ${s.name} ${fmt(g)} mm`); refsTight.push(x.ref) }
      }
    }
    const res: Omit<CaseCheck, 'id' | 'title'>[] = []
    if (hits.length) res.push({ level: 'error', detail: `Kollision: ${hits.slice(0, 8).join('; ')}${hits.length > 8 ? ' …' : ''}`, refs: [...new Set(refsHit)] })
    if (tight.length) res.push({ level: 'warn', detail: `knapp (< 0,2 mm): ${tight.slice(0, 8).join('; ')}`, refs: [...new Set(refsTight)] })
    if (!d.boxes.length) return { level: 'unknown', detail: 'konnte nicht prüfen: keine Bauteilkörper bekannt' }
    if (!res.length) res.push({ level: 'ok', detail: `${d.boxes.length} Bauteilkörper frei, kleinster Abstand ${Number.isFinite(minGap) ? fmt(Math.min(minGap, 1)) + (minGap >= 1 ? '+' : '') : '–'} mm (Bauteile als Quader aus Footprint und Höhe)` })
    return res
  })
  // 2b. Lüfterkörper (Bautiefe je Baugröße) innen gegen Platine, Bauteile, Dome und Säulen
  if (b.s.fan?.on) run('fan', 'Lüfter hat innen Platz', () => {
    const fan = b.s.fan!
    if (fan.mount === 'outside') {
      const { w: bw, d: bd, h: bh } = b.size, [fu, fv] = fan.face === 'top' || fan.face === 'bottom' ? [bw, bd] : fan.face === 'front' || fan.face === 'back' ? [bw, bh] : [bd, bh]
      const over = Math.max(Math.abs(fan.u) + fan.size / 2 - fu / 2, Math.abs(fan.v) + fan.size / 2 - fv / 2)
      return over > 1e-6
        ? { level: 'error', detail: `Lüfter ${fan.size} mm steht außen ${fmt(over, 1)} mm über die Fläche ${fmt(fu, 0)} × ${fmt(fv, 0)} mm hinaus – kleinere Baugröße, verschieben oder andere Fläche.` }
        : { level: 'ok', detail: `Lüfter ${fan.size} mm außen aufgesetzt, Rahmen passt auf die Fläche und belegt keinen Innenraum. Hinweis: außen braucht er ein Schutzgitter und eigene Schrauben/Muttern.` }
    }
    const body = b.solids.fan
    if (!body) return { level: 'unknown', detail: 'konnte nicht prüfen: Lüfterbaugröße unbekannt' }
    const hits: string[] = [], refs: string[] = []
    const pcb = new w.CrossSection([d.outline.map(p => [p.x, p.y] as [number, number])], 'NonZero').extrude(L.T).translate([0, 0, -L.T])
    if (body.intersect(pcb).volume() > 1e-3) hits.push('Platine')
    for (const x of d.boxes) if (body.intersect(boxSolid(x)).volume() > 1e-3) { hits.push(x.ref); refs.push(x.ref) }
    for (const [name, m] of [['Unterschale (Dome, Säulen)', b.solids.base], ['Deckel (Säulen)', b.solids.lid]] as const) if (body.intersect(m).volume() > 1e-3) hits.push(name)
    const depth = FANS[fan.size]?.depth ?? 10
    return hits.length
      ? { level: 'error', detail: `Lüfterkörper ${fan.size} × ${fan.size} × ${depth} mm innen trifft ${hits.join(', ')} – verschieben, kleinere Baugröße oder außen aufsetzen.`, refs }
      : { level: 'ok', detail: `Lüfterkörper ${fan.size} × ${fan.size} × ${depth} mm innen frei von Platine und Bauteilen` }
  })
  run('pcbfit', 'Platine passt in die Schale', () => {
    const pcb = new w.CrossSection([d.outline.map(p => [p.x, p.y] as [number, number])], 'NonZero').extrude(L.T - 0.04).translate([0, 0, -L.T + 0.02])
    const a = pcb.intersect(b.solids.base).volume(), l = pcb.intersect(b.solids.lid).volume()
    return a + l > 1e-3 ? { level: 'error', detail: `Platine schneidet ${a > 1e-3 ? 'Unterschale' : 'Deckel'} (${fmt(a + l, 1)} mm³)` } : { level: 'ok', detail: `Spiel ringsum ≥ ${fmt(b.cavity.length ? Math.min(...d.outline.map(p => Math.min(...b.cavity.map(c => distLoop(p, c))))) : 0)} mm` }
  })

  // 2c. Einsatzbohrung der Deckelsäulen endet über dem Boden
  if (b.columns.length) run('colfloor', 'Einsatzbohrung Deckelsäule lässt Boden stehen', () => {
    const li = d.lidInsert, bottom = L.split - li.length - INSERT_EXTRA.pocket, rest = bottom - L.z0
    const bad = b.columns.filter(c => {
      if (rest < INSERT_EXTRA.floorBelow - 1e-6) return true
      // tatsächlich Material unter dem Bohrungsgrund (auch Fußmulden o. Ä. zählen)
      const hgt = INSERT_EXTRA.floorBelow - 0.1, r = li.hole / 2 - 0.05
      const probe = w.Manifold.cylinder(hgt, r, r, 24).translate([c.at.x, c.at.y, bottom - 0.05 - hgt])
      return probe.intersect(b.solids.base).volume() < probe.volume() * 0.98
    })
    return bad.length
      ? { level: 'error', detail: `Bohrung für den Einsatz ${li.label} (${fmt(li.length + INSERT_EXTRA.pocket)} mm ab der Trennung) lässt unter ${bad.length} Säule(n) nur ${fmt(Math.max(0, rest))} mm Boden – mindestens ${fmt(INSERT_EXTRA.floorBelow)} mm nötig.` }
      : { level: 'ok', detail: `unter der Einsatzbohrung bleiben ${fmt(rest)} mm Boden (≥ ${fmt(INSERT_EXTRA.floorBelow)} mm)` }
  })

  // 3. Platine wird gehalten
  run('hold', 'Platine wird gehalten', () => {
    const n = b.domes.length
    const held = b.rests.filter(q => q.top).length
    if (!n && b.rests.length >= 3) return held >= 2
      ? { level: 'ok', detail: `Nicht verschraubt: ${b.rests.length} Auflagen am Rand tragen die Platine, ${held} Niederhalter im Deckel halten sie fest.` }
      : { level: 'warn', detail: `Die Platine liegt auf ${b.rests.length} Auflagen am Rand, aber nur ${held} Niederhalter im Deckel halten sie nach oben.` }
    if (d.mount.mode === 'none') return { level: 'warn', detail: 'Ohne Befestigung eingestellt – die Platine liegt lose.' }
    if (!d.holes.length) return { level: 'warn', detail: 'Keine Befestigungslöcher gefunden (MountingHole/H1 …) – Platine liegt lose. Löcher im Layout setzen.' }
    if (n < 2) return { level: 'warn', detail: `Nur ${n} Dom aktiv – mindestens zwei, besser drei oder vier Befestigungspunkte.` }
    return { level: 'ok', detail: `${n} Dome mit ${d.mount.mode === 'insert' ? `Einsatz ${d.mount.insert!.label}` : 'Kernloch für gewindeformende Schraube'}` }
  })

  // 4. Wandstärken
  run('wall', 'Wandstärke ≥ Minimum', () => {
    const res: Omit<CaseCheck, 'id' | 'title'>[] = []
    const settings = b.s
    const wall = settings.wall ?? 0, fl = settings.floor ?? 0, top = settings.top ?? 0
    const ring = wall - b.lip.t - (settings.fit ?? 0)
    const bad: string[] = []
    if (wall < MIN_WALL) bad.push(`Wand ${fmt(wall)} mm < ${MIN_WALL}`)
    if (fl < MIN_FLOOR) bad.push(`Boden ${fmt(fl)} mm < ${MIN_FLOOR}`)
    if (top < MIN_FLOOR) bad.push(`Deckel ${fmt(top)} mm < ${MIN_FLOOR}`)
    if (ring < 0.8) bad.push(`Außenwand am Falz ${fmt(ring)} mm < 0,8`)
    const ins = d.mount.insert
    if (ins && d.mount.domeR - ins.hole / 2 < ins.minWall) bad.push(`Domwand ${fmt(d.mount.domeR - ins.hole / 2)} mm < Herstellerminimum ${ins.minWall}`)
    res.push(bad.length ? { level: 'error', detail: bad.join('; ') } : { level: 'ok', detail: `Wand ${fmt(wall)} mm, Boden ${fmt(fl)} mm, Deckel ${fmt(top)} mm, Falz außen ${fmt(ring)} mm${ins ? `, Domwand ${fmt(d.mount.domeR - ins.hole / 2)} mm` : ''}` })
    return res
  })

  // 5. Druckbarkeit grob
  const engraved = Math.max(0, b.s.labels.on ? b.s.labels.depth : 0, ...b.s.texts.filter(t => t.face === 'top' && t.mode === 'engraved').map(t => t.depth)) + 0.05
  run('print', 'Druckbarkeit (Überhänge grob)', () => b.parts.map(p => {
    const o = overhangs(p, p.withLid && p.print === 'flip' ? engraved : 0)
    // Schalen: waagrechte Unterseiten sind meist Brücken zwischen Wänden (bis 400 mm² unkritisch). Kleine Drehteile und
    // Einlagen (Lichtleiter, Tastenkappe, Schrift) haben keine zweite Auflage: jede nach unten zeigende Fläche hängt dort
    // frei (Ring, Kragen) – schon wenige mm² brauchen Stützen.
    const small = /^(pipe|cap|text):|^labels$/.test(p.id)
    const level = small ? (o.slope + o.bridge > 1 ? 'warn' : 'ok') : o.slope > 15 || o.bridge > 400 ? 'warn' : 'ok'
    return { level, detail: `${p.name} (${p.print === 'flip' ? 'umgedreht' : p.print === 'side' ? 'auf der Seite' : 'aufrecht'}): ${small ? 'frei hängende Unterseiten' : 'Brücken'} ${fmt(o.bridge, 0)} mm², schräge Überhänge < 45° ${fmt(o.slope, 0)} mm²${level === 'warn' ? ' – Stützen nötig oder Merkmal ändern' : ''}` } as const
  }))
  const raisedTop = b.s.texts.filter(t => t.face === 'top' && t.mode === 'raised')
  if (raisedTop.length) out.push({ id: 'print', origin: CHECK_ORIGIN.print, title: 'Druckbarkeit (Überhänge grob)', level: 'warn', detail: `Erhabene Schrift auf der Deckeloberseite (${raisedTop.map(t => t.text).join(', ')}): der Deckel liegt beim Druck mit der Oberseite auf dem Bett – vertieft oder als Einlage wählen.` })

  // 6. Befestigung: Loch, Schraubenkopf, Dom, Länge
  if (d.mount.mode !== 'none') {
    run('hole', 'Platinenloch passt zur Schraube', () => d.holes.filter(h => h.on).map(h => {
      const need = SCREWS[d.mount.thread].fine
      return h.drill + 1e-6 >= need ? { level: 'ok', detail: `${holeName(h)}: Ø ${fmt(h.drill)} mm ≥ ${fmt(need)} mm für ${d.mount.thread}` } as const
        : { level: 'error', detail: `${holeName(h)}: Ø ${fmt(h.drill)} mm zu klein für ${d.mount.thread} (mind. ${fmt(need)} mm nach ISO 273 fein)`, refs: h.ref ? [h.ref] : undefined } as const
    }))
    run('head', 'Schraubenkopf und Dom frei von Bauteilen und Kupfer', () => {
      const res: Omit<CaseCheck, 'id' | 'title'>[] = []
      const head = SCREWS[d.mount.thread].head / 2 + 0.3
      for (const h of d.holes.filter(x => x.on)) {
        const at = { x: h.at.x, y: -h.at.y }
        const near = d.boxes.filter(x => x.side === 'top' && x.ref !== h.ref && distToBox(h.at, x) < head)
        const nearB = d.boxes.filter(x => x.side === 'bottom' && x.ref !== h.ref && distToBox(h.at, x) < d.mount.domeR + (b.s.ribs ? 3 : 0) + 0.3)
        const cuT = copperNear(board, at, head, 'top', h.ref), cuB = copperNear(board, at, d.mount.domeR, 'bottom', h.ref)
        const nets = (xs: typeof cuT) => [...new Set(xs.map(x => x.net).filter(Boolean))].join(', ')
        const name = holeName(h)
        if (near.length) res.push({ level: 'error', detail: `${name}: Schraubenkopf (Ø ${fmt(head * 2 - 0.6)} mm) trifft ${near.map(x => x.ref).join(', ')}`, refs: near.map(x => x.ref) })
        if (nearB.length) res.push({ level: 'error', detail: `${name}: Dom (Ø ${fmt(d.mount.domeR * 2)} mm) trifft Bauteile unten: ${nearB.map(x => x.ref).join(', ')}`, refs: nearB.map(x => x.ref) })
        const exT = cuT.filter(x => x.exposed), exB = cuB.filter(x => x.exposed)
        if (exT.length || exB.length) res.push({ level: 'warn', detail: `${name}: blankes Kupfer unter ${exT.length ? 'Schraubenkopf' : 'Domauflage'} (${[...exT, ...exB].map(x => x.what).slice(0, 4).join(', ')}${nets([...exT, ...exB]) ? '; Netz ' + nets([...exT, ...exB]) : ''}) – Kurzschluss über die Schraube möglich` })
        else if (cuT.length || cuB.length) res.push({ level: 'warn', detail: `${name}: Leiterbahn/Kupfer unter Lötstopplack im Auflagebereich (${nets([...cuT, ...cuB]) || 'ohne Netz'}) – ${cuT.length ? 'unter dem Schraubenkopf' : 'auf dem Dom'}; Lack isoliert nur bedingt, Abstand vergrößern oder Fläche dort aussparen` })
      }
      return res.length ? res : { level: 'ok', detail: `Kopf Ø ${fmt(SCREWS[d.mount.thread].head)} mm oben, Dom Ø ${fmt(d.mount.domeR * 2)} mm unten: kein Bauteil, kein fremdes Kupfer (Pads, Vias, Leiterbahnen, Flächen)` }
    })
    run('screw', 'Schraubenlänge', () => {
      const sc = pcbScrew(d, b.domes.length)
      const res: Omit<CaseCheck, 'id' | 'title'>[] = []
      if (sc) res.push({ level: sc.ok ? 'ok' : 'warn', detail: `Platine: ${sc.count} × ${sc.thread} × ${sc.length} ${sc.norm} – ${sc.note}` })
      if (b.lidScrew) res.push({ level: b.lidScrew.ok ? 'ok' : 'warn', detail: `Deckel: ${b.columns.length} × ${b.lidScrew.thread} × ${b.lidScrew.length} ISO 4762 – ${b.lidScrew.note}` })
      return res.length ? res : { level: 'ok', detail: 'keine Schrauben' }
    })
  }

  // 7. Öffnungen decken die Stecker
  run('open', 'Öffnungen decken die Stecker', () => {
    const res: Omit<CaseCheck, 'id' | 'title'>[] = []
    for (const o of d.openings.filter(x => x.on && x.kind === 'side')) {
      const x = d.boxes.find(q => q.ref === o.ref)
      if (!x || !o.t || !o.width) { res.push({ level: 'unknown', detail: `${o.ref}: konnte nicht prüfen, Maße des Steckers fehlen`, refs: [o.ref] }); continue }
      // Stecker-Querschnitt dort, wo er in der Wand steckt: Quader (Ebene) auf den Wandstreifen [Innenseite, Außenseite]
      // längs n beschnitten und auf die Wandrichtung t projiziert. Reicht der Stecker nicht bis zur Wand, zählt seine
      // ganze Stirnfläche (sie muss durch die Öffnung erreichbar sein).
      const n = o.n!, t = o.t!, sOut = leaveAt(o.c, n, b.outer), sIn = sOut - b.s.wall
      const along = (p: Vec2) => (p.x - o.c.x) * n.x + (p.y - o.c.y) * n.y
      let poly = clipHalf(clipHalf(boxCorners(x), p => along(p) - sIn), p => sOut - along(p))
      if (poly.length < 2) poly = boxCorners(x)
      const ts = poly.map(p => (p.x - o.c.x) * t.x + (p.y - o.c.y) * t.y)
      // tatsächlicher Ausschnitt wie in build.ts: Breite um o.c, unten nicht unter die Bodenoberseite
      const cz0 = Math.max(o.z0, L.floorTop + 0.01), e = 1e-6
      const lack = [-o.width / 2 - Math.min(...ts), Math.max(...ts) - o.width / 2, cz0 - x.z0, x.z1 - o.z1]
      const covers = lack.every(v => v <= e)
      res.push(covers ? { level: 'ok', detail: `${o.ref} (${o.label}): ${fmt(o.width)} × ${fmt(o.z1 - cz0)} mm, Spiel am Wanddurchgang ≥ ${fmt(Math.max(0, -Math.max(...lack)))} mm` } : { level: 'error', detail: `${o.ref}: Öffnung kleiner als der Stecker an der Wand (fehlt bis ${fmt(Math.max(...lack))} mm)`, refs: [o.ref] })
    }
    const off = d.openings.filter(x => !x.on && x.kind === 'side')
    if (off.length) res.push({ level: 'warn', detail: `ausgeschaltet: ${off.map(x => x.ref).join(', ')} – Stecker an der Kante ohne Öffnung` , refs: off.map(x => x.ref) })
    return res.length ? res : { level: 'ok', detail: 'keine Stecker an der Kante' }
  })
  return out
}

/** Anzeigename eines Befestigungslochs: Bezeichner oder Lage auf der Platine */
export const holeName = (h: { ref?: string; at: Vec2 }) => h.ref ?? `Loch bei ${h.at.x.toLocaleString('de-DE', { maximumFractionDigits: 1 })} | ${(-h.at.y).toLocaleString('de-DE', { maximumFractionDigits: 1 })}`

/** Abstand von c längs n bis zur ersten Stelle außerhalb der Konturen (hier: Außenseite der Wand) */
function leaveAt(c: Vec2, n: Vec2, loops: Vec2[][]): number {
  const inside = (t: number) => loops.some(l => pointInPoly(c.x + n.x * t, c.y + n.y * t, l))
  let t = 0
  for (; t < 200 && inside(t); t += 0.05);
  return t
}
/** Polygon auf die Seite f(p) ≥ 0 beschneiden (Sutherland-Hodgman, eine Halbebene) */
function clipHalf(poly: Vec2[], f: (p: Vec2) => number): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b)
    if (fa >= 0) out.push(a)
    if ((fa >= 0) !== (fb >= 0)) { const k = fa / (fa - fb); out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }) }
  }
  return out
}
function distLoop(p: Vec2, loop: Vec2[]) { let m = Infinity; for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) m = Math.min(m, distToSegment(p, loop[j], loop[i])); return m }

export const countChecks = (cs: CaseCheck[]) => ({ error: cs.filter(c => c.level === 'error').length, warn: cs.filter(c => c.level === 'warn').length, unknown: cs.filter(c => c.level === 'unknown').length, ok: cs.filter(c => c.level === 'ok').length })
