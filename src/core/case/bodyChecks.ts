// Prüfungen am fertigen Körper: Hängt jede Schale zusammen, geht der Deckel zu, greifen die Haken, sind die Wände dick genug,
// liegen Schrauben und Köpfe im Material? Gemessen wird an den Körpern selbst, nicht an den Einstellungen, aus denen sie entstanden.
import type { Manifold, Mat4 } from 'manifold-3d'
import type { Vec2 } from '../model'
import type { CaseBuild } from './build'
import { pcbScrew, type PartBox } from './derive'
import { CLIP_SCREW, SCREWS } from './tables'

type Found = { level: 'ok' | 'warn' | 'error' | 'unknown'; detail: string; refs?: string[] }
type Fmt = (v: number, n?: number) => string
/** So kleine Reste (mm³) sind Rechenrauschen und kommen nicht aus dem Drucker */
const DUST = 0.02
/** Wand, die beim Druck mit 0,4-mm-Düse sicher steht; darunter ist es ein Fehler */
export const MIN_SKIN = 0.8

const boxSolid = (b: CaseBuild, x: PartBox, z0 = x.z0, z1 = x.z1): Manifold => b.wasm.Manifold.cube([2 * x.hl, 2 * x.hw, z1 - z0], true).rotate([0, 0, x.rot]).translate([x.c.x, x.c.y, (z0 + z1) / 2])
const cyl = (b: CaseBuild, c: Vec2, r: number, z0: number, z1: number) => b.wasm.Manifold.cylinder(z1 - z0, r, r, 40).translate([c.x, c.y, z0])
const tube = (b: CaseBuild, c: Vec2, r0: number, r1: number, z0: number, z1: number) => cyl(b, c, r1, z0, z1).subtract(cyl(b, c, r0, z0 - 1, z1 + 1))
const pcbSolid = (b: CaseBuild, z0: number, z1: number) => new b.wasm.CrossSection([b.derived.outline.map(p => [p.x, p.y] as [number, number])], 'NonZero').extrude(z1 - z0).translate([0, 0, z0])
/** Anteil des Prüfkörpers, der im Teil liegt */
const filled = (part: Manifold, probe: Manifold) => part.intersect(probe).volume() / probe.volume()

/** Ortsangabe wie im Layout: ab Platine links unten, y nach oben (p in Gehäuse-Lage) */
export const where = (b: Pick<CaseBuild, 'origin'>, p: Vec2) => `${de(p.x - b.origin.x)} | ${de(p.y - b.origin.y)} mm ab Platine links unten`
const de = (v: number) => (Math.round(v * 10) / 10 + 0).toLocaleString('de-DE', { maximumFractionDigits: 1 })
/** Jede Schale und jedes Zusatzteil ist genau ein Stück */
export function pieces(b: CaseBuild, fmt: Fmt): Found[] {
  const all = [{ name: 'Unterschale', m: b.solids.base }, { name: 'Deckel', m: b.solids.lid }, ...b.solids.extras.map((m, i) => ({ name: b.parts[i + 2]?.name ?? 'Zusatzteil', m, id: b.parts[i + 2]?.id ?? '' })).filter(x => !/^(text:|labels$|addon:)/.test(x.id))]
  const bad = all.flatMap(({ name, m }) => {
    const v = m.decompose().map(x => ({ v: x.volume(), b: x.boundingBox() })).filter(x => x.v > DUST).sort((x, y) => y.v - x.v)
    if (v.length === 1) return []
    const at = v[1] && `, eins davon (${fmt(v[1].v / 1000, 2)} cm³) bei ${where(b, { x: (v[1].b.min[0] + v[1].b.max[0]) / 2, y: (v[1].b.min[1] + v[1].b.max[1]) / 2 })}`
    return [{ level: 'error' as const, detail: v.length ? `${name} besteht aus ${v.length} getrennten Stücken${at}. So fällt es nach dem Druck auseinander.` : `${name} hat keinen Körper.` }]
  })
  return bad.length ? bad : [{ level: 'ok', detail: `${all.map(x => x.name).join(', ')}: je ein zusammenhängendes Stück` }]
}

/**
 * Deckel von oben bis zur Endlage absenken. Statt vieler Einzellagen: Ein Punkt des Deckels streift beim Absenken alles, was über
 * ihm liegt. Bauteile und Platine werden dafür nach unten verlängert, die Unterschale Schicht für Schicht gegen den Schatten des
 * Deckels darunter gehalten. Die Nasen der Schnapphaken federn und zählen hier nicht.
 */
export function lidPath(b: CaseBuild, fmt: Fmt): Found[] {
  const L = b.derived.levels, out: Found[] = [], low = L.z0 - 5, lidOnly = b.parts.flatMap((p, i) => i > 1 && p.withLid && !/^(text:|labels$|cap:|pipe:)/.test(p.id) ? [b.solids.extras[i - 2]] : [])
  let lid = lidOnly.length ? b.solids.lid.add(b.wasm.Manifold.union(lidOnly)) : b.solids.lid
  const hits: { ref: string; v: number; deep: number }[] = []
  const test = (ref: string, m: Manifold) => { const h = lid.intersect(m), v = h.volume(); if (v > DUST) { const q = h.boundingBox(); hits.push({ ref, v, deep: Math.min(q.max[0] - q.min[0], q.max[1] - q.min[1]) }) } }
  test('Platine', pcbSolid(b, low, -0.02))
  for (const x of b.derived.boxes) test(x.ref, boxSolid(b, x, low, x.z1 - 0.02))
  for (const x of b.derived.shafts) test(x.ref + ' (Achse)', cyl(b, x.c, x.r, low, x.z1))
  if (hits.length) out.push({ level: 'error', detail: `Der Deckel geht nicht zu: Beim Absenken stößt er an ${hits.slice(0, 6).map(h => `${h.ref} (${fmt(Math.max(0.1, h.deep), 1)} mm)`).join(', ')}.`, refs: hits.map(h => h.ref.split(' ')[0]).filter(r => r !== 'Platine') })
  for (const n of b.snaps) lid = lid.subtract(noseBox(b, n))
  let worst: { a: number; z: number; at: [number, number] } | undefined
  const bot = lid.boundingBox().min[2], top = b.solids.base.boundingBox().max[2], step = Math.max(0.25, (top - bot) / 24)
  for (let z = bot + 0.07; z < top; z += step) {
    const shade = lid.trimByPlane([0, 0, -1], -z).project(), h = b.solids.base.slice(z).intersect(shade).offset(-0.03, 'Miter', 2), a = h.area()
    if (a > 0.05 && a > (worst?.a ?? 0)) { const q = h.bounds(); worst = { a, z, at: [(q.min[0] + q.max[0]) / 2, (q.min[1] + q.max[1]) / 2] } }
  }
  if (worst) out.push({ level: 'error', detail: `Der Deckel geht nicht zu: Er stößt bei ${where(b, { x: worst.at[0], y: worst.at[1] })} an die Unterschale (${fmt(worst.a, 1)} mm²).` })
  // Platine von oben in die Unterschale
  const stuck: string[] = [], up = (ref: string, m: Manifold) => { if (b.solids.base.intersect(m).volume() > 0.5) stuck.push(ref) }
  up('Platine', pcbSolid(b, -L.T + 0.05, L.zTop + 5))
  for (const x of b.derived.boxes) up(x.ref, boxSolid(b, x, x.z0 + 0.05, L.zTop + 5))
  if (stuck.length) out.push({ level: 'warn', detail: `Die Platine geht nicht gerade von oben in die Unterschale: ${stuck.slice(0, 5).join(', ')} ${stuck.length === 1 ? 'steht' : 'stehen'} an der Wand an. Schräg zuerst in die Öffnung führen oder die Trennfuge tiefer legen.`, refs: stuck.filter(r => r !== 'Platine') })
  return out.length ? out : [{ level: 'ok', detail: `Deckel lässt sich von oben bis in die Endlage absenken${b.snaps.length ? ' (Schnapphaken federn)' : ''}, Platine geht von oben in die Unterschale` }]
}

/** Schnapphaken in der Ebene seiner Wand; m führt (nach außen, längs, z) in die Gehäuse-Lage */
export interface SnapInfo { m: Mat4; hw: number; t: number; /** Überstand der Nase vor dem Falz */ nose: number; z0: number; z1: number; root: number }
const noseBox = (b: CaseBuild, n: SnapInfo) => b.wasm.Manifold.cube([n.nose + 0.5, 2 * n.hw + 0.2, n.z1 - n.z0 + 0.2]).translate([n.t + 0.001, -n.hw - 0.1, n.z0 - 0.1]).transform(n.m)
/** Haken: am Deckel angewachsen, hinter der Unterschale eingerastet, Platz zum Federn */
export function hooks(b: CaseBuild, fmt: Fmt): Found[] {
  const M = b.wasm.Manifold, out: Found[] = []
  let least = Infinity
  b.snaps.forEach((n, i) => {
    const name = `Schnapphaken ${i + 1}`
    const foot = M.cube([n.t - 0.1, 2 * n.hw - 0.2, 0.3]).translate([0.05, -n.hw + 0.1, n.root - 0.5]).transform(n.m)
    if (filled(b.solids.lid, foot) < 0.9) out.push({ level: 'error', detail: `${name} hängt nicht fest am Deckel (Wurzel nur zu ${fmt(100 * filled(b.solids.lid, foot), 0)} % vorhanden): Eine Öffnung schneidet ihn ab.` })
    // Deckel 0,35 mm anheben: So viel Material der Unterschale steht der Nase im Weg
    const grip = b.solids.lid.intersect(noseBox(b, n)).translate([0, 0, 0.35]).intersect(b.solids.base).volume() / (0.2 * (2 * n.hw - 1))
    least = Math.min(least, grip)
    if (grip < 0.2) out.push({ level: 'error', detail: `${name} greift nur ${fmt(Math.max(0, grip))} mm hinter die Unterschale: Der Deckel hält nicht. Falzspiel verkleinern.` })
    const room = M.cube([0.35, 2 * n.hw - 0.4, n.root - n.z0 - 0.6]).translate([-0.36, -n.hw + 0.2, n.z0]).transform(n.m)
    if ([b.solids.base, pcbSolid(b, -b.derived.levels.T, 0), ...b.derived.boxes.map(x => boxSolid(b, x))].some(x => x.intersect(room).volume() > DUST)) out.push({ level: 'warn', detail: `${name} hat innen keinen Platz zum Federn (Platine, Bauteil oder Auflage liegt an): Der Deckel lässt sich schwer schließen. Mehr Spiel zwischen Platine und Wand wählen.` })
  })
  return out.length ? out : [{ level: 'ok', detail: `${b.snaps.length} Haken am Deckel angewachsen, greifen ${fmt(least)} mm hinter die Unterschale und haben Platz zum Federn` }]
}

/** Dünne Stellen: von der Oberfläche senkrecht ins Material bis zur Gegenseite. Flächen unter 3 mm² sind Kantenreste. */
export function thinSpots(b: CaseBuild, part: Manifold, mesh: { position: Float32Array; index: Uint32Array }, lim: number): { min: number; area: number; at: [number, number, number] } | undefined {
  const p = mesh.position, ix = mesh.index, n = ix.length / 3, area = new Float64Array(n), nrm: [number, number, number][] = []
  let sum = 0
  for (let i = 0; i < n; i++) {
    const [a, c, e] = [3 * ix[3 * i], 3 * ix[3 * i + 1], 3 * ix[3 * i + 2]], u = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]], v = [p[e] - p[a], p[e + 1] - p[a + 1], p[e + 2] - p[a + 2]]
    const q: [number, number, number] = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...q)
    area[i] = l / 2; sum += l / 2; nrm.push(l > 1e-9 ? [q[0] / l, q[1] / l, q[2] / l] : [0, 0, 0])
  }
  // Stichprobe: gleichmäßig nach Fläche, höchstens 5000 Strahlen
  const each = Math.max(0.6, sum / 5000), text = textZones(b)
  let left = each / 2, min = Infinity, bad = 0, at: [number, number, number] = [0, 0, 0]
  const by = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    let k = 0
    for (; left < area[i]; left += each, k++) {
      // gleichmäßig verteilte Punkte im Dreieck (Kehrwerte der plastischen Zahl)
      let u = (0.5 + k * 0.7548776662466927) % 1, v = (0.5 + k * 0.5698402909980532) % 1; if (u + v > 1) { u = 1 - u; v = 1 - v }
      const [a, c, e] = [3 * ix[3 * i], 3 * ix[3 * i + 1], 3 * ix[3 * i + 2]], q = [0, 1, 2].map(j => p[a + j] + u * (p[c + j] - p[a + j]) + v * (p[e + j] - p[a + j])) as [number, number, number], N = nrm[i]
      if (text.some(z => Math.abs(z.n[0] * N[0] + z.n[1] * N[1] + z.n[2] * N[2]) < 0.5 && Math.abs((q[0] - z.o[0]) * z.n[0] + (q[1] - z.o[1]) * z.n[1] + (q[2] - z.o[2]) * z.n[2]) < z.deep)) continue
      const from = [0, 1, 2].map(j => q[j] - N[j] * 1e-3) as [number, number, number], h = part.rayCast(from, [0, 1, 2].map(j => q[j] - N[j] * lim) as [number, number, number]).find(x => x.normal[0] * N[0] + x.normal[1] * N[1] + x.normal[2] * N[2] < -0.8)
      if (!h) continue
      const t = Math.hypot(...[0, 1, 2].map(j => h.position[j] - q[j]))
      if (t < 0.02) continue
      bad += each
      // Schwerpunkt der Meldung: dort, wo die meiste dünne Fläche liegt
      const key = q.map(x => Math.round(x / 8)).join(), s = (by.get(key) ?? 0) + each; by.set(key, s)
      if (s >= Math.max(...by.values())) at = q
      if (t < min) min = t
    }
    left -= area[i]
  }
  return bad > 3 ? { min, area: bad, at } : undefined
}
/** Vertiefte Schrift: Die Stege zwischen den Strichen sind dünn, tragen aber nichts */
function textZones(b: CaseBuild) {
  const z: { o: number[]; n: number[]; deep: number }[] = []
  if (b.s.labels.on) z.push({ o: b.faces.top.o, n: b.faces.top.n, deep: b.s.labels.depth + 0.05 })
  for (const t of b.s.texts) z.push({ o: b.faces[t.face].o, n: b.faces[t.face].n, deep: t.depth + 0.05 })
  return z
}
export function skin(b: CaseBuild, fmt: Fmt): Found[] {
  const out: Found[] = []
  for (const [i, m] of [b.solids.base, b.solids.lid].entries()) {
    const q = thinSpots(b, m, b.parts[i].mesh, MIN_SKIN - 0.05)
    if (q) out.push({ level: 'error', detail: `${b.parts[i].name}: bei ${where(b, { x: q.at[0], y: q.at[1] })} (Höhe ${fmt(q.at[2] - b.derived.levels.z0, 1)} mm über der Unterkante) nur ${fmt(q.min)} mm dick (dünne Fläche ${fmt(q.area, 0)} mm², mindestens ${fmt(MIN_SKIN)} mm). Das wird löchrig oder bricht.` })
  }
  return out.length ? out : [{ level: 'ok', detail: `Unterschale und Deckel überall mindestens ${fmt(MIN_SKIN)} mm dick` }]
}

/** Schrauben: Kopf liegt auf, Gewinde sitzt im Material, Weg ist frei */
export function seats(b: CaseBuild, fmt: Fmt): Found[] {
  const d = b.derived, L = d.levels, base = b.solids.base, lid = b.solids.lid, out: Found[] = [], bad = (detail: string, refs?: string[]) => out.push({ level: 'error', detail, ...(refs ? { refs } : {}) })
  let n = 0
  const pcb = d.mount.mode === 'none' ? undefined : pcbScrew(d, b.domes.length)
  if (pcb) for (const m of b.domes) {
    const h = d.holes.find(x => x.key === m.key)!, sc = SCREWS[d.mount.thread], w = d.washer, od = w?.od ?? sc.head, name = holeName(b, h), refs = m.ref ? [m.ref] : undefined; n++
    if ((od - h.drill) / 2 < 0.35) bad(`${name}: Der Kopf ${d.mount.thread} (Ø ${fmt(od, 1)} mm) fällt durch das Loch Ø ${fmt(h.drill, 1)} mm. Kleineres Loch oder größere Schraube nötig.`, refs)
    if ((m.r - h.drill / 2) < 0.7) bad(`${name}: Die Platine liegt nur ${fmt(m.r - h.drill / 2, 1)} mm auf dem Dom auf (Loch Ø ${fmt(h.drill, 1)} mm).`, refs)
    const top = (w?.t ?? 0) + sc.headH
    if (cyl(b, m.at, od / 2, 0.02, top).intersect(lid.add(base)).volume() > DUST) bad(`${name}: Der Schraubenkopf (${fmt(top, 1)} mm hoch) stößt an das Gehäuse.`, refs)
    if (m.hole > 0 && filled(base, tube(b, m.at, m.hole / 2 + 0.05, m.hole / 2 + 1, m.z1 - m.depth + 0.1, m.z1 - 0.7)) < 0.97) bad(`${name}: Um die Bohrung im Dom fehlt Material, dort hält kein Gewinde.`, refs)
    if (m.hole > 0 && filled(base, cyl(b, m.at, m.hole / 2 - 0.1, m.z1 - m.depth - 0.65, m.z1 - m.depth - 0.05)) < 0.97) bad(`${name}: Die Bohrung im Dom geht durch den Boden.`, refs)
  }
  if (b.lidScrew) for (const [i, c] of b.columns.entries()) {
    const sc = SCREWS[b.lidScrew.thread], seat = L.split + b.lidScrew.clamp, name = `Deckelsäule ${i + 1}`, li = d.lidInsert; n++
    if (filled(lid, tube(b, c.at, sc.medium / 2 + 0.05, sc.head / 2, L.split + 0.3, seat - 0.5)) < 0.97) bad(`${name}: Unter dem Schraubenkopf fehlt Material, die Schraube zieht durch.`)
    if (cyl(b, c.at, sc.head / 2, seat + 0.02, L.zTop + 1).intersect(lid).volume() > DUST) bad(`${name}: Der Schraubenkopf passt nicht in die Senkung.`)
    if (cyl(b, c.at, sc.d / 2, L.split - li.length, L.zTop).intersect(lid.add(base)).volume() > DUST) bad(`${name}: Der Weg der Schraube ist nicht frei.`)
    if (filled(base, tube(b, c.at, li.hole / 2 + 0.05, li.hole / 2 + 1, L.split - li.length, L.split - 0.7)) < 0.97) bad(`${name}: Um die Einsatzbohrung fehlt Material.`)
  }
  if (b.clip) {
    const f = L.floorTop - L.z0, clip = b.solids.extras[b.parts.findIndex(p => p.id === 'din') - 2]; n += b.clip.screws.length
    for (const c of b.clip.screws) {
      if (filled(base, tube(b, c, SCREWS.M3.medium / 2 + 0.05, CLIP_SCREW.head / 2, L.z0 + 0.1, L.floorTop - 0.05)) < 0.97) bad('Hutschienen-Clip: Der Schraubenkopf liegt nicht ganz auf dem Boden auf.')
      const head = cyl(b, c, CLIP_SCREW.head / 2, L.floorTop + 0.02, L.floorTop + CLIP_SCREW.headH)
      const hit = [['Unterschale', base], ['Platine', pcbSolid(b, -L.T, 0)], ...d.boxes.map(x => [x.ref, boxSolid(b, x)] as [string, Manifold])].find(([, m]) => (m as Manifold).intersect(head).volume() > DUST)
      if (hit) bad(`Hutschienen-Clip: Der Schraubenkopf innen stößt an ${hit[0]}.`)
      if (!clip || filled(clip, tube(b, c, CLIP_SCREW.pilot / 2 + 0.05, CLIP_SCREW.pilot / 2 + 0.9, L.z0 - 2.9, L.z0 - 0.1)) < 0.97) bad('Hutschienen-Clip: Um das Schraubloch im Clip fehlt Material.')
    }
    if (b.clip.length - f < 2.5) bad(`Hutschienen-Clip: Die Schraube M3 × ${b.clip.length} fasst bei ${fmt(f, 1)} mm Boden nur ${fmt(Math.max(0, b.clip.length - f), 1)} mm im Clip.`)
    const on = clip ? clip.slice(L.z0 - 0.05).intersect(base.slice(L.z0 + Math.min(1.2, f / 2))).area() : 0
    if (on < 250) bad(`Hutschienen-Clip: Er liegt nur auf ${fmt(on, 0)} mm² am Boden an.`)
  }
  return out.length ? out : [{ level: 'ok', detail: n ? `${n} Schrauben: Kopf liegt auf, Gewinde rundum im Material` : 'keine Schrauben' }]
}
/** Name eines Befestigungslochs: Bezeichner, sonst Nummer wie in der Merkmalliste und Lage wie im Layout */
export const holeName = (b: Pick<CaseBuild, 'origin' | 'derived'>, h: { key: string; ref?: string; at: Vec2 }) => h.ref ?? `Dom ${b.derived.holes.findIndex(x => x.key === h.key) + 1} (${where(b, h.at)})`
