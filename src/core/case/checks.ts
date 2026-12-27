// Prüfungen am Gehäuse. Jede Prüfung liefert ok/Warnung/Fehler – oder „konnte nicht prüfen", wenn die Rechnung selbst
// scheitert (dann ist das Ergebnis unbekannt, nicht schlecht).
import type { CrossSection, Manifold } from 'manifold-3d'
import { viaOn, type Board, type Vec2 } from '../model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { SNAP_H, boxCorners, distToBox, pcbScrew, type PartBox } from './derive'
import { PLUG_GAP, wallBody } from './fit'
import { FANS, INSERT_EXTRA, SCREWS } from './tables'
import { FACE_LABEL, type CaseFace } from './types'
import { holeName, hooks, lidPath, passages, pcbSolid, pieces, plates, seats, skin, where } from './bodyChecks'
import { BED, BED_ROOM, fitsBed } from './plates'
import { mainsOf } from '../safety/mains'
import { cutCS, cutDepth, leaveAt, textCS, ventCS, type CaseBuild, type CaseMesh, type CasePart } from './build'

export type CheckLevel = 'ok' | 'warn' | 'error' | 'unknown'
/** origin: woher Grenzwert und Verfahren der Prüfung kommen */
export interface CaseCheck { id: string; level: CheckLevel; title: string; detail: string; refs?: string[]; origin?: string; /** Ort in Gehäuse-Lage und Ausmaß eines Fehlers am Körper */ at?: Vec2; size?: number }

/** Herkunft der Prüfungen: gerechnet am Körpermodell, Norm, Herstellerangabe oder Startwert für den Druck */
export const CHECK_ORIGIN: Record<string, string> = {
  solid: 'gerechnet: jede Netzkante genau zweimal, in entgegengesetzter Richtung',
  pieces: 'gemessen am fertigen Körper: zusammenhängende Stücke',
  assemble: 'gemessen am fertigen Körper: Deckel und Platine senkrecht von oben bis in die Endlage geführt; Bauteile als Quader',
  snap: 'gemessen am fertigen Körper; Übergriff mindestens 0,2 mm und 0,35 mm Federweg sind Startwerte',
  skin: 'gemessen am fertigen Körper, senkrecht zur Oberfläche; 0,8 mm (zwei Linien) ist ein Startwert für 0,4-mm-Düse',
  seat: 'gemessen am fertigen Körper; Kopfmaße nach ISO 4762, Scheiben nach DIN 125 und DIN 9021',
  free: 'gemessen am fertigen Körper: Prüfkörper 0,25 mm kleiner als der Ausschnitt',
  plates: 'gemessen am fertigen Körper: durchgehende Lücken über 0,7 mm in Boden und Deckelplatte',
  clear: 'gerechnet am Körpermodell; Bauteile als Quader aus Footprint und Höhe (Höhe aus Datenblatt oder Bauform geschätzt); 0,2 mm = eine Druckschicht, Startwert',
  heights: 'Herkunft der Bauhöhe: 3D-Modell, Datei, Name der Bauform, Baureihe – oder geschätzt; ab dem halben Bauteil Luft zählt eine Schätzung nicht mehr als kritisch (Richtwert)',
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
  breach: 'gerechnet an Schnitten durch die Körper: Lücken in der Wand außerhalb der gewollten Öffnungen',
  access: 'gerechnet; 1 mm zwischen Buchse und USB-Stecker, 8 mm Rücksprung und 25 mm freier Platz vor der Öffnung sind Richtwerte – am eigenen Stecker nachmessen',
  limits: 'Vergleich der Angaben mit dem gebauten Gehäuse; übliche Grenzen für FDM-Druck sind Startwerte',
  cuts: 'gerechnet: Ausschnitt gegen die Fläche',
  vents: 'offene Fläche gemessen am fertigen Körper; Steg zwischen Schlitzen mindestens 0,8 mm (zwei Linien), Startwert',
  text: 'gerechnet: Umriss der Schrift gegen die Fläche; unter vertiefter Schrift bleiben 0,8 mm (Startwert)',
  enclosed: 'gerechnet: Abstand zur Platinenkante und Steckrichtung aus dem Footprint',
  plate: 'Druckplatte 256 × 256 mm (Bambu X1/P1); andere Drucker: am eigenen Gerät prüfen',
  mains: 'Netznamen und Schaltung (IEC 60664-1); ob Finger oder Werkzeug spannungsführende Teile erreichen, ist nicht gerechnet',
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
  if (print === 'turn') return (x, y, z) => [x, -z, y]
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
  for (const v of board.vias) if (viaOn(v, cu, board) && !own.has(v.net) && Math.hypot(v.at.x - at.x, v.at.y - at.y) - v.d / 2 < r) out.push({ what: 'Via', net: board.nets[v.net] ?? '', exposed: side === 'top' ? v.tentTop === false : v.tentBottom === false })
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

  run('pieces', 'Jedes Teil ist ein Stück', () => pieces(b, fmt))
  run('assemble', 'Deckel und Platine lassen sich einsetzen', () => lidPath(b, fmt))
  if (b.snaps.length) run('snap', 'Schnapphaken halten', () => hooks(b, fmt))
  run('skin', 'Wandstärke am fertigen Teil', () => skin(b, fmt))
  run('free', 'Öffnungen am fertigen Teil frei', () => passages(b, fmt))
  run('plates', 'Boden und Deckel ohne fremde Löcher', () => plates(b, fmt))
  run('seat', 'Schrauben sitzen im Material', () => seats(b, fmt))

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
    if (hits.length) res.push({ level: 'error', detail: `Kollision: ${hits.slice(0, 8).join('; ')}${hits.length > 8 ? ' …' : ''}. Abhilfe: mehr Luft oder Spiel einstellen, das Merkmal ausschalten oder das Bauteil im Layout versetzen.`, refs: [...new Set(refsHit)] })
    if (tight.length) res.push({ level: 'warn', detail: `knapp (< 0,2 mm): ${tight.slice(0, 8).join('; ')}`, refs: [...new Set(refsTight)] })
    if (!d.boxes.length) return { level: 'unknown', detail: 'konnte nicht prüfen: keine Bauteilkörper bekannt' }
    if (!res.length) res.push({ level: 'ok', detail: `${d.boxes.length} Bauteilkörper frei, kleinster Abstand ${Number.isFinite(minGap) ? fmt(Math.min(minGap, 1)) + (minGap >= 1 ? '+' : '') : '–'} mm (Bauteile als Quader aus Footprint und Höhe)` })
    return res
  })
  // 2a. Der Deckel richtet sich nach den höchsten Bauteilen: Ist deren Höhe nur geschätzt, sagt „Deckel geht zu“ wenig
  run('heights', 'Bauhöhen belegt', () => {
    const gap = (x: PartBox) => x.side === 'top' ? L.lidInner - x.z1 : x.z0 - L.floorTop, high = (x: PartBox) => x.side === 'top' ? x.z1 : -L.T - x.z0
    const by = (x: PartBox, y: PartBox) => high(y) - high(x), unsure = d.boxes.filter(x => x.est && high(x) >= 2 && gap(x) < Math.max(b.s.airTop, high(x) / 2)).sort(by), tallest = [...d.boxes].sort(by)[0]
    return unsure.length
      ? { level: 'warn', detail: `Bauhöhe nur geschätzt: ${unsure.slice(0, 6).map(x => `${x.ref} (${x.label}) ${fmt(high(x), 1)} mm`).join(', ')}${unsure.length > 6 ? ` und ${unsure.length - 6} weitere` : ''}. Der Deckel sitzt innen ${fmt(L.lidInner, 1)} mm über der Platine; sind die Teile höher, geht er nicht zu. Nachmessen und unter „Höchstes Bauteil“ eintragen.`, refs: unsure.map(x => x.ref) }
      : { level: 'ok', detail: tallest ? `kein geschätztes Bauteil nah an Deckel oder Boden, höchstes ist ${tallest.ref} mit ${fmt(high(tallest), 1)} mm` : 'keine Bauteile' }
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
    const pcb = pcbSolid(b, -L.T, 0)
    if (body.intersect(pcb).volume() > 1e-3) hits.push('Platine')
    for (const x of d.boxes) if (body.intersect(boxSolid(x)).volume() > 1e-3) { hits.push(x.ref); refs.push(x.ref) }
    for (const [name, m] of [['Unterschale (Dome, Säulen)', b.solids.base], ['Deckel (Säulen)', b.solids.lid]] as const) if (body.intersect(m).volume() > 1e-3) hits.push(name)
    const depth = FANS[fan.size]?.depth ?? 10
    return hits.length
      ? { level: 'error', detail: `Lüfterkörper ${fan.size} × ${fan.size} × ${depth} mm innen trifft ${hits.join(', ')} – verschieben, kleinere Baugröße oder außen aufsetzen.`, refs }
      : { level: 'ok', detail: `Lüfterkörper ${fan.size} × ${fan.size} × ${depth} mm innen frei von Platine und Bauteilen` }
  })
  run('pcbfit', 'Platine passt in die Schale', () => {
    const pcb = pcbSolid(b, -L.T + 0.02, -0.02)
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
      ? { level: 'error', detail: `Bohrung für den Einsatz ${li.label} (${fmt(li.length + INSERT_EXTRA.pocket)} mm ab der Trennung): ${rest < INSERT_EXTRA.floorBelow - 1e-6 ? `Unter ${bad.length} ${bad.length === 1 ? 'Säule' : 'Säulen'} bleiben nur ${fmt(Math.max(0, rest))} mm Boden, mindestens ${fmt(INSERT_EXTRA.floorBelow)} mm nötig.` : `Unter ${bad.length} ${bad.length === 1 ? 'Säule' : 'Säulen'} schneidet ein anderes Merkmal (Lüfter, Schlitz oder Mulde) den Boden weg.`}` }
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
    return { level, detail: `${p.name} (${p.print === 'flip' ? 'umgedreht' : p.print === 'side' || p.print === 'turn' ? 'auf der Seite' : 'aufrecht'}): ${small ? 'frei hängende Unterseiten' : 'Brücken'} ${fmt(o.bridge, 0)} mm², schräge Überhänge < 45° ${fmt(o.slope, 0)} mm²${level === 'warn' ? ' – Stützen nötig oder Merkmal ändern' : ''}` } as const
  }))
  const raisedTop = b.s.texts.filter(t => t.face === 'top' && t.mode === 'raised')
  if (raisedTop.length) out.push({ id: 'print', origin: CHECK_ORIGIN.print, title: 'Druckbarkeit (Überhänge grob)', level: 'warn', detail: `Erhabene Schrift auf der Deckeloberseite (${raisedTop.map(t => t.text).join(', ')}): der Deckel liegt beim Druck mit der Oberseite auf dem Bett – vertieft oder als Einlage wählen.` })

  run('plate', 'Passt auf die Druckplatte', () => {
    const big = b.parts.flatMap(p => {
      const f = printTransform(p.print), q = p.mesh.position; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity
      for (let i = 0; i < q.length; i += 3) { const [x, y, z] = f(q[i], q[i + 1], q[i + 2]); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z }
      return fitsBed(x1 - x0, y1 - y0) === undefined || z1 - z0 > BED ? [`${p.name} (${fmt(x1 - x0, 0)} × ${fmt(y1 - y0, 0)} × ${fmt(z1 - z0, 0)} mm)`] : []
    })
    return big.length ? { level: 'warn', detail: `${big.join(', ')} ${big.length === 1 ? 'passt' : 'passen'} nicht auf eine Druckplatte mit ${BED} × ${BED} mm, davon sind mit Rand ${BED_ROOM} × ${BED_ROOM} mm nutzbar. Größeren Drucker nehmen oder das Teil im Slicer schneiden und verbinden.` } : { level: 'ok', detail: `jedes Teil passt auf ${BED} × ${BED} mm (nutzbar ${BED_ROOM} × ${BED_ROOM} mm)` }
  })

  // 6. Befestigung: Loch, Schraubenkopf, Dom, Länge
  if (d.mount.mode !== 'none') {
    run('hole', 'Platinenloch passt zur Schraube', () => d.holes.filter(h => h.on).map(h => {
      const need = SCREWS[d.mount.thread].fine
      return h.drill + 1e-6 >= need ? { level: 'ok', detail: `${holeName(b, h)}: Ø ${fmt(h.drill)} mm ≥ ${fmt(need)} mm für ${d.mount.thread}${d.washer ? `, Kopf mit Unterlegscheibe Ø ${fmt(d.washer.od)} mm` : ''}` } as const
        : { level: 'error', detail: `${holeName(b, h)}: Ø ${fmt(h.drill)} mm zu klein für ${d.mount.thread} (mind. ${fmt(need)} mm nach ISO 273 fein)`, refs: h.ref ? [h.ref] : undefined } as const
    }))
    run('head', 'Schraubenkopf und Dom frei von Bauteilen und Kupfer', () => {
      const res: Omit<CaseCheck, 'id' | 'title'>[] = []
      const head = Math.max(SCREWS[d.mount.thread].head, d.washer?.od ?? 0) / 2 + 0.3
      for (const h of d.holes.filter(x => x.on)) {
        const at = { x: h.at.x, y: -h.at.y }
        const near = d.boxes.filter(x => x.side === 'top' && x.ref !== h.ref && distToBox(h.at, x) < head)
        const nearB = d.boxes.filter(x => x.side === 'bottom' && x.ref !== h.ref && distToBox(h.at, x) < d.mount.domeR + (b.s.ribs ? 3 : 0) + 0.3)
        const cuT = copperNear(board, at, head, 'top', h.ref), cuB = copperNear(board, at, d.mount.domeR, 'bottom', h.ref)
        const nets = (xs: typeof cuT) => [...new Set(xs.map(x => x.net).filter(Boolean))].join(', ')
        const name = holeName(b, h)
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
    const off = d.openings.filter(x => !x.on && x.kind === 'side' && x.far === undefined)
    if (off.length) res.push({ level: 'warn', detail: `ausgeschaltet: ${off.map(x => x.ref).join(', ')} – an der Kante, aber ohne Öffnung` , refs: off.map(x => x.ref) })
    return res.length ? res : { level: 'ok', detail: 'keine Stecker an der Kante' }
  })

  // 8. Wand nur dort offen, wo sie es soll
  run('breach', 'Wand ungewollt offen', () => wallBreach(b, fmt))
  // 9. Stecker von außen erreichbar
  run('access', 'Stecker von außen erreichbar', () => {
    const res: Omit<CaseCheck, 'id' | 'title'>[] = [], on = d.openings.filter(x => x.on && x.kind === 'side' && x.n && x.t && x.width)
    const outer = new w.CrossSection(b.outer.map(l => l.map(p => [p.x, p.y] as [number, number])), 'EvenOdd')
    for (const o of on) {
      const deep = (o.recess ?? 0) - (o.pocket?.depth ?? 0)
      if (deep > 8) res.push({ level: 'warn', detail: `${o.ref} sitzt ${fmt(deep, 1)} mm hinter der Außenseite der Wand: Ein Stecker reicht dort kaum hin, die Öffnung führt ins Leere. Stecker an den Rand setzen, dünnere Wand oder Grundriss „Kontur“ wählen.`, refs: [o.ref] })
      else if ((o.gap ?? 0) > PLUG_GAP + 1e-6) res.push({ level: 'warn', detail: `${o.ref}: Zwischen Buchse und Steckergehäuse bleiben ${fmt(o.gap!, 1)} mm, der Stecker rastet womöglich nicht ein (höchstens etwa ${PLUG_GAP} mm). ${b.s.pockets ? 'Dünnere Wand wählen oder die Buchse weiter an den Rand setzen.' : 'Taschen für Gegenstecker einschalten.'}`, refs: [o.ref] })
      const from = cutDepth(o, Math.max(o.width!, o.pocket?.w ?? 0), b.outer), wide = Math.max(o.width!, o.pocket?.w ?? 0)
      const lane = new w.CrossSection([[[from, -wide / 2], [from + 25, -wide / 2], [from + 25, wide / 2], [from, wide / 2]]]).rotate(Math.atan2(o.n!.y, o.n!.x) * 180 / Math.PI).translate([o.c.x, o.c.y]).intersect(outer)
      if (lane.area() < 0.5) continue
      const pts = lane.toPolygons().flat(), free = Math.max(0, Math.min(...pts.map(p => (p[0] - o.c.x) * o.n!.x + (p[1] - o.c.y) * o.n!.y)) - from)
      const side = pts.map(p => (p[0] - o.c.x) * o.t!.x + (p[1] - o.c.y) * o.t!.y), lap = Math.max(...side) - Math.min(...side)
      res.push({ level: 'warn', detail: free < 0.5 ? `${o.ref}: Die Nachbarwand oder eine Säule steht ${fmt(lap, 1)} mm breit vor der Öffnung. Stecker weiter von der Ecke wegsetzen.` : `${o.ref}: Vor der Öffnung sind nur ${fmt(free, 0)} mm frei, dann kommt die Gegenseite des Gehäuses.`, refs: [o.ref] })
    }
    return res.length ? res : { level: 'ok', detail: on.length ? `${on.length} ${on.length === 1 ? 'Öffnung' : 'Öffnungen'}: Stecker nah an der Außenseite, davor frei` : 'keine Seitenöffnungen' }
  })
  if (d.enclosed.length) run('enclosed', 'Stecker und Regler erreichbar', () => d.enclosed.map(x => ({ level: 'warn' as const, detail: x.text, refs: [x.ref] })))
  // Netzspannung: Die Rechnung kennt keinen Berührungsschutz, das muss auffallen
  const mains = mainsOf(board), hot = new Set(mains.hot.keys())
  if (!hot.size && mains.unclear.length) run('mains', 'Netzspannung im Gehäuse', () => ({ level: 'warn', detail: `Offene Frage: ${mains.unclear.slice(0, 6).map(u => board.nets[u.net]).join(', ')} heißen wie Netzleiter, die Schaltung belegt es nicht. Führen sie Netzspannung, ist der Schutz gegen Berühren NICHT geprüft; dann eindeutig benennen (z. B. 230V_L1, 230V_N).` }))
  if (hot.size) run('mains', 'Netzspannung im Gehäuse', () => {
    const names = [...hot].map(i => board.nets[i]).filter(Boolean).slice(0, 6).join(', '), res: Omit<CaseCheck, 'id' | 'title'>[] = []
    res.push({ level: 'warn', detail: `Auf der Platine liegt Netzspannung (${names}). Der Schutz gegen Berühren ist nicht geprüft: Öffnungen, Schrauben und Brandverhalten des Kunststoffs muss eine Fachkraft beurteilen.` })
    const pads = board.footprints.flatMap(f => f.pads.filter(p => hot.has(p.net)).map(p => ({ ref: f.ref, x: p.at.x, y: -p.at.y })))
    const face = (f: CaseFace, u0: number, u1: number, v0: number, v1: number) => {
      const q = b.faces[f]
      return [...new Set(pads.filter(p => { const u = (p.x - q.o[0]) * q.u[0] + (p.y - q.o[1]) * q.u[1], v = (p.x - q.o[0]) * q.v[0] + (p.y - q.o[1]) * q.v[1], deep = Math.abs((p.x - q.o[0]) * q.n[0] + (p.y - q.o[1]) * q.n[1]); return f === 'top' || f === 'bottom' ? u > u0 - 8 && u < u1 + 8 && v > v0 - 8 && v < v1 + 8 : u > u0 - 8 && u < u1 + 8 && deep < 20 }).map(p => p.ref))]
    }
    const tell = (what: string, f: CaseFace, near: string[]) => res.push({ level: 'warn', detail: `${what} (${FACE_LABEL[f]}) ${near.length ? `über oder dicht an Teilen mit Netzspannung (${near.slice(0, 5).join(', ')})` : 'in einem Gehäuse mit Netzspannung'}: Der Berührungsschutz ist nicht geprüft. Draht oder Schraubendreher können hineinreichen.`, refs: near })
    if (b.s.ventsOn) for (const v of b.s.vents) { const q = ventCS(w, v)?.bounds(); if (q) tell(`Lüftungsschlitze ${fmt(v.w, 1)} mm breit`, v.face, face(v.face, v.u + q.min[0], v.u + q.max[0], v.v + q.min[1], v.v + q.max[1])) }
    for (const c of b.s.cuts) { const q = cutCS(w, c).bounds(); tell('Freier Ausschnitt', c.face, face(c.face, c.u + q.min[0], c.u + q.max[0], c.v + q.min[1], c.v + q.max[1])) }
    if (b.s.fan?.on) { const f = b.s.fan, r = f.size / 2; tell(`Lüfteröffnung Ø ${f.size - 2} mm`, f.face, face(f.face, f.u - r, f.u + r, f.v - r, f.v + r)) }
    return res
  })
  // 10. Angaben, die so nicht gebaut werden oder unüblich sind
  run('limits', 'Maße sinnvoll', () => {
    const s = b.s, warn: string[] = []
    if (Math.abs(s.split - L.split) > 0.05) warn.push(`Trennfuge bei ${fmt(s.split)} mm geht nicht (möglich ${fmt(L.floorTop + 2)} bis ${fmt(L.lidInner - 1)} mm), verwendet werden ${fmt(L.split)} mm`)
    if (s.wall > 5) warn.push(`Wand ${fmt(s.wall)} mm ist ungewöhnlich dick: viel Material, Stecker sitzen tief`)
    if (s.floor > 6 || s.top > 6) warn.push(`Boden ${fmt(s.floor)} mm, Deckel ${fmt(s.top)} mm: ungewöhnlich dick`)
    if (s.clearance < 0.2) warn.push(`Spiel zwischen Platine und Wand nur ${fmt(s.clearance)} mm: Gedruckte Maße streuen mehr, die Platine klemmt oder passt nicht hinein (üblich 0,3 bis 0,5 mm)`)
    if (b.noPocket.length) warn.push(`Steckertasche weggelassen bei ${b.noPocket.join(', ')}: Daneben bliebe die Wand zu dünn. Der Stecker sitzt dadurch tiefer; ein Kabel mit schmalem Steckergehäuse nehmen, die Öffnung größer stellen oder den Stecker im Layout weiter von Ecke und Nachbarn wegsetzen`)
    if (b.unsnapped) warn.push('Schnapphaken passen nicht neben die Öffnungen, der Deckel wird verschraubt. Für Haken Stecker versetzen, sodass an zwei gegenüberliegenden Wänden je 12,4 mm frei bleiben')
    if (s.din.on && !b.clip) warn.push('Der Hutschienen-Clip fehlt: Am Boden ist kein Platz für seine zwei Schrauben')
    const want = s.lid === 'snap' ? Math.max(s.lipH, SNAP_H) : s.lipH
    if (want - b.lip.h > 0.05) warn.push(`Falzhöhe ${fmt(want)} mm geht nicht, die Nut würde den Boden anschneiden; verwendet werden ${fmt(b.lip.h)} mm. Mehr Luft unter der Platine macht Platz`)
    if (b.cornerR !== undefined) warn.push(`Eckenradius ${fmt(s.cornerR)} mm geht nicht um diese Platine, verwendet werden ${fmt(b.cornerR, 1)} mm`)
    return warn.length ? warn.map(detail => ({ level: 'warn', detail })) : { level: 'ok', detail: 'alle Angaben wie eingestellt gebaut, übliche Größenordnung' }
  })
  // 11. Schlitze und eigene Schrift passen auf ihre Fläche
  const half = (f: CaseFace) => { const { w: bw, d: bd } = wallBody(b.faces).size, bh = b.size.h; return f === 'top' || f === 'bottom' ? [bw / 2, bd / 2] : f === 'front' || f === 'back' ? [bw / 2, bh / 2] : [bd / 2, bh / 2] }
  if (b.s.ventsOn && b.s.vents.length) run('vents', 'Lüftungsschlitze passen', () => {
    const res: Omit<CaseCheck, 'id' | 'title'>[] = []
    for (const v of b.s.vents) {
      const at = `${v.n} ${v.n === 1 ? 'Schlitz' : 'Schlitze'} zu ${fmt(v.l, 1)} × ${fmt(v.w, 1)} mm (${FACE_LABEL[v.face]})`, cs = ventCS(w, v)
      if (!cs) { res.push({ level: 'warn', detail: `${at}: länger als breit angeben, so entsteht kein Schlitz.` }); continue }
      const q = cs.bounds(), [hu, hv] = half(v.face), over = Math.max(v.u + q.max[0] - hu, -(v.u + q.min[0]) - hu, v.v + q.max[1] - hv, -(v.v + q.min[1]) - hv)
      if (over > 1e-6) res.push({ level: 'error', detail: `${at}: ragen ${fmt(over, 1)} mm über die Fläche ${fmt(2 * hu, 0)} × ${fmt(2 * hv, 0)} mm hinaus und zerschneiden das Gehäuse. Weniger, kürzer oder verschieben.` })
      const open = (b.ventOpen[v.id] ?? []).reduce((a, p) => a + p.area, 0), full = cs.area()
      if (over <= 1e-6 && open < 0.85 * full) res.push({ level: 'warn', detail: `${at}: Nur ${fmt(open, 0)} von ${fmt(full, 0)} mm² führen nach außen. Den Rest verdecken Deckelsäule, Trennfuge, Dom oder Rand; die Wärmerechnung zählt nur die offene Fläche. Verschieben oder kürzer machen.` })
      if (v.n > 1 && v.pitch - v.w < 0.8) res.push({ level: 'error', detail: `${at}: Zwischen den Schlitzen bleibt ${v.pitch - v.w > 0 ? `nur ein Steg von ${fmt(v.pitch - v.w)} mm` : 'kein Steg'}. Mittenabstand mindestens ${fmt(v.w + 0.8, 1)} mm.` })
    }
    return res.length ? res : { level: 'ok', detail: 'alle Schlitze liegen auf ihrer Fläche, Stege ≥ 0,8 mm' }
  })
  if (b.s.cuts.length) run('cuts', 'Freie Ausschnitte passen', () => {
    const res: Omit<CaseCheck, 'id' | 'title'>[] = []
    for (const c of b.s.cuts) {
      const q = cutCS(w, c).bounds(), [hu, hv] = half(c.face), over = Math.max(c.u + q.max[0] - hu, -(c.u + q.min[0]) - hu, c.v + q.max[1] - hv, -(c.v + q.min[1]) - hv)
      if (over > 1e-6) res.push({ level: 'error', detail: `Ausschnitt ${c.shape === 'circle' ? `Ø ${fmt(c.w, 1)}` : `${fmt(c.w, 1)} × ${fmt(c.h, 1)}`} mm (${FACE_LABEL[c.face]}) ragt ${fmt(over, 1)} mm über die Fläche ${fmt(2 * hu, 0)} × ${fmt(2 * hv, 0)} mm hinaus. Kleiner stellen oder verschieben.` })
    }
    return res.length ? res : { level: 'ok', detail: 'jeder Ausschnitt liegt auf seiner Fläche' }
  })
  if (b.s.texts.length) run('text', 'Eigene Schrift passt', () => {
    const res: Omit<CaseCheck, 'id' | 'title'>[] = []
    for (const x of b.shallow) res.push({ level: x.want - x.got > 0.25 ? 'warn' : 'ok', detail: `„${x.text.length > 40 ? x.text.slice(0, 40) + ' …' : x.text}“ ist ${fmt(x.got)} statt ${fmt(x.want)} mm tief: Dahinter müssen 0,8 mm Wand stehen bleiben.` })
    for (const x of b.hidden) res.push({ level: 'warn', detail: `„${x.text.length > 40 ? x.text.slice(0, 40) + ' …' : x.text}“ ist zu ${fmt(100 * x.part, 0)} % nicht zu sehen: ${x.post ? 'Davor steht eine Deckelsäule' : 'Dort ist keine Wand'}. Verschieben oder kleiner stellen.` })
    for (const t of b.s.texts) {
      const cs = textCS(w, t)
      if (!cs) continue
      const q = cs.rotate(t.rot).bounds(), [hu, hv] = half(t.face), over = Math.max(t.u + q.max[0] - hu, -(t.u + q.min[0]) - hu, t.v + q.max[1] - hv, -(t.v + q.min[1]) - hv)
      if (over > 1e-6) res.push({ level: 'warn', detail: `„${t.text.length > 40 ? t.text.slice(0, 40) + ' …' : t.text}“ ist ${fmt(q.max[0] - q.min[0], 0)} mm breit und ${fmt(q.max[1] - q.min[1], 0)} mm hoch, die Fläche ${FACE_LABEL[t.face]} hat ${fmt(2 * hu, 0)} × ${fmt(2 * hv, 0)} mm: Die Schrift ist abgeschnitten. Kleiner stellen, kürzen oder verschieben.` })
    }
    return res.length ? res : { level: 'ok', detail: 'jede Schrift liegt ganz auf ihrer Fläche' }
  })
  return out
}

/**
 * Lücken der Außenwand auf mehreren Höhen: Wandring minus Material. Was von innen nach außen durchgeht und nicht zu einer gewollten
 * Öffnung gehört, ist ein Fehler. Die gewollten Bereiche kommen aus den Einstellungen, nicht aus dem Ausschnitt selbst.
 */
function wallBreach(b: CaseBuild, fmt: (v: number, n?: number) => string): Omit<CaseCheck, 'id' | 'title'> {
  const { CrossSection: CS } = b.wasm, L = b.derived.levels, cs = (ls: Vec2[][]) => new CS(ls.map(l => l.map(p => [p.x, p.y] as [number, number])), 'EvenOdd')
  const cavity = cs(b.cavity), outer = cs(b.outer), ring = outer.subtract(cavity)
  if (ring.isEmpty()) return { level: 'unknown', detail: 'konnte nicht prüfen: keine Wand gefunden' }
  const allowed: { z0: number; z1: number; c: CrossSection }[] = []
  const strip = (c: Vec2, n: Vec2, a: number, e: number, w0: number) => new CS([[[a, -w0 / 2], [e, -w0 / 2], [e, w0 / 2], [a, w0 / 2]]]).rotate(Math.atan2(n.y, n.x) * 180 / Math.PI).translate([c.x, c.y])
  const M = 0.4
  for (const o of b.derived.openings) if (o.on && o.kind === 'side' && o.n && o.t && o.width) {
    const wide = Math.max(o.width, o.pocket?.w ?? 0), high = o.pocket ? (o.pocket.h - (o.z1 - o.z0)) / 2 : 0
    // eigene Wand: Mitte bis Außenseite; an schräger Wand seitlich höchstens um die halbe Breite weiter
    const end = leaveAt(o.c, o.n, b.outer), tilt = [-1, 1].map(k => leaveAt({ x: o.c.x + o.t!.x * k * wide / 2.02, y: o.c.y + o.t!.y * k * wide / 2.02 }, o.n!, b.outer) - end).filter(v => v < wide / 2 + 0.2)
    allowed.push({ z0: o.z0 - Math.max(0, high) - M, z1: o.z1 + Math.max(0, high) + M, c: strip(o.c, o.n, 0, end + Math.max(0, ...tilt) + M, wide + 2 * M) })
  }
  // Schlitze, Lüfter, eigene Schrift: Rechteck auf der Fläche, durch die Wanddicke
  const onFace = (f: CaseFace, u0: number, u1: number, v0: number, v1: number) => {
    if (f === 'top' || f === 'bottom') return
    const q = b.faces[f], n = { x: q.n[0], y: q.n[1] }, m = (u0 + u1) / 2
    allowed.push({ z0: q.o[2] + v0 - M, z1: q.o[2] + v1 + M, c: strip({ x: q.o[0] + q.u[0] * m, y: q.o[1] + q.u[1] * m }, n, -b.s.wall - 2, 2, u1 - u0 + 2 * M) })
  }
  if (b.s.ventsOn) for (const v of b.s.vents) { const q = ventCS(b.wasm, v)?.bounds(); if (q) onFace(v.face, v.u + q.min[0], v.u + q.max[0], v.v + q.min[1], v.v + q.max[1]) }
  for (const c of b.s.cuts) { const q = cutCS(b.wasm, c).bounds(); onFace(c.face, c.u + q.min[0], c.u + q.max[0], c.v + q.min[1], c.v + q.max[1]) }
  if (b.s.fan?.on) { const f = b.s.fan, r = f.size / 2 + 1; onFace(f.face, f.u - r, f.u + r, f.v - r, f.v + r) }
  for (const t of b.s.texts) { const q = textCS(b.wasm, t)?.rotate(t.rot).bounds(); if (q && t.mode === 'engraved' && t.depth >= b.s.wall - 0.3) onFace(t.face, t.u + q.min[0], t.u + q.max[0], t.v + q.min[1], t.v + q.max[1]) }
  // Fenster der Schnapphaken: 9 mm breit in der Unterschale, dicht unter der Trennfuge
  const snap: [number, number] | undefined = b.s.lid === 'snap' ? [L.split - b.lip.h, L.split - b.lip.h + 2] : undefined
  const levels = new Set<number>()
  for (let z = L.floorTop + 0.4; z < L.lidInner - 0.2; z += Math.max(1, (L.lidInner - L.floorTop) / 16)) levels.add(z)
  for (const o of allowed) if ((o.z0 + o.z1) / 2 > L.floorTop + 0.2 && (o.z0 + o.z1) / 2 < L.lidInner - 0.2) levels.add((o.z0 + o.z1) / 2)
  // Lücken unter 0,7 mm Breite (Spiel im Falz, Trennfuge) zählen nicht
  const inside = cavity.offset(-0.2, 'Miter', 2), outside = outer.offset(5, 'Miter', 2).subtract(outer.offset(0.2, 'Miter', 2))
  let worst: { len: number; z: number; at: [number, number] } | undefined
  for (const z of levels) {
    if (snap && z > snap[0] - 0.2 && z < snap[1] + 0.2) continue
    let gap = ring.subtract(b.solids.base.slice(z)).subtract(b.solids.lid.slice(z))
    for (const a of allowed) if (z >= a.z0 && z <= a.z1) gap = gap.subtract(a.c)
    for (const g of gap.offset(-0.35, 'Miter', 2).offset(0.35, 'Miter', 2).decompose()) {
      const wide = g.offset(0.6, 'Miter', 2)
      if (wide.intersect(inside).area() < 0.05 || wide.intersect(outside).area() < 0.05) continue
      const q = g.bounds(), len = Math.hypot(q.max[0] - q.min[0], q.max[1] - q.min[1])
      if (len > (worst?.len ?? 0)) worst = { len, z, at: [(q.max[0] + q.min[0]) / 2, (q.max[1] + q.min[1]) / 2] }
    }
  }
  return worst ? { level: 'error', detail: `Die Wand ist bei ${where(b, { x: worst.at[0], y: worst.at[1] })} auf etwa ${fmt(worst.len, 0)} mm offen, obwohl dort keine Öffnung vorgesehen ist. Abhilfe: dickere Wand, kleineres Falzspiel oder Schlitze und Lüfter ganz auf die Fläche setzen.`, at: { x: worst.at[0], y: worst.at[1] } }
    : { level: 'ok', detail: `ringsum geschlossen bis auf die gewollten Öffnungen (${levels.size} Schnitte)` }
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
