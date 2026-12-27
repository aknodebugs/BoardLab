// Prüfungen am fertigen Körper: Hängt jede Schale zusammen, geht der Deckel zu, greifen die Haken, sind die Wände dick genug,
// liegen Schrauben und Köpfe im Material? Gemessen wird an den Körpern selbst, nicht an den Einstellungen, aus denen sie entstanden.
import type { CrossSection, Manifold, Mat4 } from 'manifold-3d'
import type { Vec2 } from '../model'
import { cutCS, leaveAt, roundRect, sideRadius, textCS, ventCS, type CaseBuild } from './build'
import { pcbScrew, type PartBox } from './derive'
import { CLIP_SCREW, SCREWS } from './tables'

type Found = { level: 'ok' | 'warn' | 'error' | 'unknown'; detail: string; refs?: string[]; /** Ort (Gehäuse-Lage) und Ausmaß des Fehlers */ at?: Vec2; size?: number }
type Fmt = (v: number, n?: number) => string
/** So kleine Reste (mm³) sind Rechenrauschen und kommen nicht aus dem Drucker */
const DUST = 0.02
/** Wand, die beim Druck mit 0,4-mm-Düse sicher steht; darunter ist es ein Fehler */
export const MIN_SKIN = 0.8

const boxSolid = (b: CaseBuild, x: PartBox, z0 = x.z0, z1 = x.z1): Manifold => b.wasm.Manifold.cube([2 * x.hl, 2 * x.hw, z1 - z0], true).rotate([0, 0, x.rot]).translate([x.c.x, x.c.y, (z0 + z1) / 2])
const cyl = (b: CaseBuild, c: Vec2, r: number, z0: number, z1: number) => b.wasm.Manifold.cylinder(z1 - z0, r, r, 40).translate([c.x, c.y, z0])
const tube = (b: CaseBuild, c: Vec2, r0: number, r1: number, z0: number, z1: number) => cyl(b, c, r1, z0, z1).subtract(cyl(b, c, r0, z0 - 1, z1 + 1))
/** Platine samt ihren Ausschnitten: Was durch einen hindurchgeht, stößt nicht an */
export const pcbSolid = (b: CaseBuild, z0: number, z1: number) => { const cs = (l: Vec2[]) => new b.wasm.CrossSection([l.map(p => [p.x, p.y] as [number, number])], 'EvenOdd'); return b.derived.cutouts.reduce((s, l) => s.subtract(cs(l)), cs(b.derived.outline)).extrude(z1 - z0).translate([0, 0, z0]) }
/** Anteil des Prüfkörpers, der im Teil liegt */
const filled = (part: Manifold, probe: Manifold) => part.intersect(probe).volume() / probe.volume()

/** Ortsangabe wie im Layout: ab Platine links unten, y nach oben (p in Gehäuse-Lage) */
export const where = (b: Pick<CaseBuild, 'origin'>, p: Vec2) => `${de(p.x - b.origin.x)} | ${de(p.y - b.origin.y)} mm ab Platine links unten`
const de = (v: number) => (Math.round(v * 10) / 10 + 0).toLocaleString('de-DE', { maximumFractionDigits: 1 })
/** Was an einer Stelle hilft: das nächste Merkmal nennen, das man ändern kann */
function wayOut(b: CaseBuild, p: Vec2): string {
  const s = b.s, near: { d: number; text: string }[] = [], d = (x: number, y: number) => Math.hypot(p.x - x, p.y - y)
  for (const o of b.derived.openings) if (o.on) {
    const out = o.kind === 'side' && o.n ? leaveAt(o.c, o.n, b.outer) : 0, half = Math.max(o.width ?? o.d ?? 0, o.pocket?.w ?? 0) / 2
    near.push({ d: d(o.c.x + (o.n?.x ?? 0) * out, o.c.y + (o.n?.y ?? 0) * out) - half, text: `${o.ref} im Layout 1 bis 2 mm versetzen${o.pocket ? ', Steckertaschen ausschalten' : ''} oder die Öffnung kleiner stellen` })
  }
  const at = (f: keyof CaseBuild['faces'], u: number, v: number) => { const q = b.faces[f]; return d(q.o[0] + u * q.u[0] + v * q.v[0], q.o[1] + u * q.u[1] + v * q.v[1]) }
  if (s.ventsOn) for (const v of s.vents) near.push({ d: at(v.face, v.u, v.v) - Math.max(v.l, v.n * v.pitch) / 2, text: 'Lüftungsschlitze verschieben oder weniger davon' })
  if (s.fan?.on) near.push({ d: at(s.fan.face, s.fan.u, s.fan.v) - s.fan.size / 2, text: 'Lüfter verschieben oder kleiner wählen' })
  for (const c of s.cuts) near.push({ d: at(c.face, c.u, c.v) - Math.max(c.w, c.h) / 2, text: 'freien Ausschnitt verschieben oder kleiner stellen' })
  for (const t of s.texts) near.push({ d: at(t.face, t.u, t.v) - t.text.length * t.size / 3, text: 'eigene Schrift verschieben oder flacher einlassen' })
  const best = near.sort((x, y) => x.d - y.d)[0]
  return ` Abhilfe: ${best && best.d < 6 && s.wall >= 2.2 ? best.text : 'dickere Wand (mindestens 2,25 mm) oder kleineres Spiel im Falz'}.`
}
/** Jede Schale und jedes Zusatzteil ist genau ein Stück */
export function pieces(b: CaseBuild, fmt: Fmt): Found[] {
  const all = [{ name: 'Unterschale', m: b.solids.base }, { name: 'Deckel', m: b.solids.lid }, ...b.solids.extras.map((m, i) => ({ name: b.parts[i + 2]?.name ?? 'Zusatzteil', m, id: b.parts[i + 2]?.id ?? '' })).filter(x => !/^(text:|labels$|addon:)/.test(x.id))]
  const bad = all.flatMap(({ name, m }) => {
    const v = m.decompose().map(x => ({ v: x.volume(), b: x.boundingBox() })).filter(x => x.v > DUST).sort((x, y) => y.v - x.v)
    if (v.length === 1) return []
    const spot = v[1] && { x: (v[1].b.min[0] + v[1].b.max[0]) / 2, y: (v[1].b.min[1] + v[1].b.max[1]) / 2 }
    const at = v[1] && `, eins davon (${fmt(v[1].v / 1000, 2)} cm³) bei ${where(b, spot)}`
    return [{ level: 'error' as const, detail: v.length ? `${name} besteht aus ${v.length} getrennten Stücken${at}. So fällt es nach dem Druck auseinander.${wayOut(b, spot)}` : `${name} hat keinen Körper. Abhilfe: Maße auf die Startwerte zurücksetzen.`, ...(spot ? { at: spot, size: 1000 * v.length } : {}) }]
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
  if (hits.length) out.push({ level: 'error', detail: `Der Deckel geht nicht zu: Beim Absenken stößt er an ${hits.slice(0, 6).map(h => `${h.ref} (${fmt(Math.max(0.1, h.deep), 1)} mm)`).join(', ')}. Abhilfe: mehr Luft über den Bauteilen, Trennfuge tiefer legen oder das Bauteil von der Wand wegsetzen.`, refs: hits.map(h => h.ref.split(' ')[0]).filter(r => r !== 'Platine') })
  for (const n of b.snaps) lid = lid.subtract(noseBox(b, n))
  let worst: { a: number; z: number; at: [number, number] } | undefined
  const bot = lid.boundingBox().min[2], top = b.solids.base.boundingBox().max[2], step = Math.max(0.25, (top - bot) / 24)
  for (let z = bot + 0.07; z < top; z += step) {
    const shade = lid.trimByPlane([0, 0, -1], -z).project(), h = b.solids.base.slice(z).intersect(shade).offset(-0.03, 'Miter', 2), a = h.area()
    if (a > 0.05 && a > (worst?.a ?? 0)) { const q = h.bounds(); worst = { a, z, at: [(q.min[0] + q.max[0]) / 2, (q.min[1] + q.max[1]) / 2] } }
  }
  if (worst) out.push({ level: 'error', detail: `Der Deckel geht nicht zu: Er stößt bei ${where(b, { x: worst.at[0], y: worst.at[1] })} an die Unterschale (${fmt(worst.a, 1)} mm²).${wayOut(b, { x: worst.at[0], y: worst.at[1] })}`, at: { x: worst.at[0], y: worst.at[1] } })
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
    if (filled(b.solids.lid, foot) < 0.9) out.push({ level: 'error', detail: `${name} hängt nicht fest am Deckel (Wurzel nur zu ${fmt(100 * filled(b.solids.lid, foot), 0)} % vorhanden): Eine Öffnung schneidet ihn ab. Abhilfe: Deckel verschrauben oder die Öffnung versetzen.`, at: { x: n.m[12], y: n.m[13] } })
    // Deckel 0,35 mm anheben: So viel Material der Unterschale steht der Nase im Weg
    const grip = b.solids.lid.intersect(noseBox(b, n)).translate([0, 0, 0.35]).intersect(b.solids.base).volume() / (0.2 * (2 * n.hw - 1))
    least = Math.min(least, grip)
    if (grip < 0.2) out.push({ level: 'error', detail: `${name} greift nur ${fmt(Math.max(0, grip))} mm hinter die Unterschale: Der Deckel hält nicht. Falzspiel verkleinern.` })
    // in der Endlage muss die Nase frei im Fenster stehen
    const jam = b.solids.lid.intersect(noseBox(b, n)).intersect(b.solids.base).volume()
    if (jam > 0.1) out.push({ level: 'error', detail: `${name}: Das Fenster für die Nase ist zu (${fmt(jam, 1)} mm³ im Weg), der Haken rastet nicht ein. Abhilfe: eigene Schrift oder Anbauteil an dieser Wand versetzen oder den Deckel verschrauben.`, at: { x: n.m[12], y: n.m[13] } })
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
      if (text.some(z => Math.abs(z.n[0] * N[0] + z.n[1] * N[1] + z.n[2] * N[2]) < 0.5 && Math.abs((q[0] - z.o[0]) * z.n[0] + (q[1] - z.o[1]) * z.n[1] + (q[2] - z.o[2]) * z.n[2]) < z.deep && z.at.some(r => { const [x, y] = [z.u, z.v].map(e => (q[0] - z.o[0]) * e[0] + (q[1] - z.o[1]) * e[1] + (q[2] - z.o[2]) * e[2]); return x > r[0] && x < r[2] && y > r[1] && y < r[3] }))) continue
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
/** Vertiefte Schrift: Die Stege zwischen den Strichen sind dünn, tragen aber nichts. at: Rechtecke der Schriften auf der Fläche – daneben ist die Wand eine Wand */
function textZones(b: CaseBuild) {
  type Text = Parameters<typeof textCS>[1]
  const box = (t: Text) => { const q = textCS(b.wasm, t)?.rotate(t.rot).bounds(); return q ? [[t.u + q.min[0] - 0.2, t.v + q.min[1] - 0.2, t.u + q.max[0] + 0.2, t.v + q.max[1] + 0.2]] : [] }
  const z = b.s.texts.map(t => ({ ...b.faces[t.face], deep: t.depth + 0.05, at: box(t) }))
  if (b.s.labels.on) z.push({ ...b.faces.top, deep: b.s.labels.depth + 0.05, at: b.derived.openings.flatMap(o => o.marks ?? []).filter(m => m.ok).flatMap(m => box({ ...m, id: '', face: 'top', depth: b.s.labels.depth, mode: 'engraved', separate: false } as Text)) })
  return z
}
export function skin(b: CaseBuild, fmt: Fmt): Found[] {
  const out: Found[] = []
  for (const [i, m] of [b.solids.base, b.solids.lid].entries()) {
    const q = thinSpots(b, m, b.parts[i].mesh, MIN_SKIN - 0.05)
    if (q) out.push({ level: 'error', detail: `${b.parts[i].name}: bei ${where(b, { x: q.at[0], y: q.at[1] })} (Höhe ${fmt(q.at[2] - b.derived.levels.z0, 1)} mm über der Unterkante) nur ${fmt(q.min)} mm dick (dünne Fläche ${fmt(q.area, 0)} mm², mindestens ${fmt(MIN_SKIN)} mm). Das wird löchrig oder bricht.${wayOut(b, { x: q.at[0], y: q.at[1] })}`, at: { x: q.at[0], y: q.at[1] }, size: q.area })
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
    if (m.hole > 0 && cyl(b, m.at, m.hole / 2 - 0.1, m.z1 - m.depth + 0.1, m.z1 + 0.05).intersect(base).volume() > 0.1) bad(`${name}: Die Bohrung im Dom ist zu oder zu eng, Einsatz und Schraube gehen nicht hinein. Abhilfe: anderes Merkmal dort entfernen (Anbauteil, Auflage).`, refs)
    if (m.hole > 0 && filled(base, cyl(b, m.at, m.hole / 2 - 0.1, m.z1 - m.depth - 0.65, m.z1 - m.depth - 0.05)) < 0.97) bad(`${name}: Die Bohrung im Dom geht durch den Boden.`, refs)
  }
  if (b.lidScrew) for (const [i, c] of b.columns.entries()) {
    const sc = SCREWS[b.lidScrew.thread], seat = L.split + b.lidScrew.clamp, name = `Deckelsäule ${i + 1}`, li = d.lidInsert; n++
    if (filled(lid, tube(b, c.at, sc.medium / 2 + 0.05, sc.head / 2, L.split + 0.3, seat - 0.5)) < 0.97) bad(`${name}: Unter dem Schraubenkopf fehlt Material, die Schraube zieht durch.`)
    if (cyl(b, c.at, sc.head / 2, seat + 0.02, L.zTop + 1).intersect(lid).volume() > DUST) bad(`${name}: Der Schraubenkopf passt nicht in die Senkung.`)
    if (cyl(b, c.at, sc.d / 2, L.split - li.length, L.zTop).intersect(lid.add(base)).volume() > DUST) bad(`${name}: Der Weg der Schraube ist nicht frei.`)
    if (cyl(b, c.at, li.hole / 2 - 0.1, L.split - li.length, L.split + 0.05).intersect(base).volume() > 0.1) bad(`${name}: Die Einsatzbohrung ist zu oder zu eng.`)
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
/** Öffnungen am fertigen Teil frei: Ein Prüfkörper, kleiner als der Ausschnitt, muss vom Stecker bis nach außen durchgehen */
export function passages(b: CaseBuild, fmt: Fmt): Found[] {
  const L = b.derived.levels, all = b.solids.base.add(b.solids.lid), out: Found[] = []
  let n = 0
  for (const o of b.derived.openings) {
    if (!o.on) continue
    let probe: Manifold | undefined
    if (o.kind === 'side' && o.n && o.t && o.width) {
      const end = leaveAt(o.c, o.n, b.outer), z0 = Math.max(o.z0, L.floorTop) + 0.25, z1 = o.z1 - 0.25, w0 = o.width - 0.5, from = Math.max(0, end - Math.max(b.s.wall, o.recess ?? 0) - 0.5) // immer die ganze Wand, auch wenn der Stecker weit übersteht
      if (w0 > 0.5 && z1 - z0 > 0.5 && end > from) probe = roundRect(b.wasm, w0, z1 - z0, sideRadius(o)).translate([0, (z0 + z1) / 2]).extrude(end - from).translate([0, 0, from]).transform([o.t.x, o.t.y, 0, 0, 0, 0, 1, 0, o.n.x, o.n.y, 0, 0, o.c.x, o.c.y, 0, 1])
    } else if (o.kind === 'bottom') {
      // bis an das Bauteil: Ein Dom davor stünde dem Aufstecken im Weg
      const cs = topCS(b, o)?.offset(-0.2, 'Miter', 2)
      if (cs && !cs.isEmpty() && o.z1 > L.z0) probe = cs.extrude(o.z1 - L.z0 + 0.5).translate([0, 0, L.z0 - 0.5])
    } else if (o.kind !== 'side') {
      const cs = topCS(b, o)?.offset(-0.2, 'Miter', 2)
      if (cs && !cs.isEmpty()) probe = cs.extrude(L.zTop - L.lidInner + 1).translate([0, 0, L.lidInner - 0.5])
    }
    if (!probe) continue
    n++
    const hit = probe.intersect(all), v = hit.volume()
    if (v > 0.5) { const q = hit.boundingBox(), at = { x: (q.min[0] + q.max[0]) / 2, y: (q.min[1] + q.max[1]) / 2 }; out.push({ level: 'error', detail: `${o.ref}: Die Öffnung ist am fertigen Teil nicht frei, bei ${where(b, at)} stehen ${fmt(v, 1)} mm³ Kunststoff davor. Abhilfe: Säule, Anbauteil oder Auflage dort versetzen oder ${o.ref} verschieben.`, refs: [o.ref], at }) }
  }
  return out.length ? out : [{ level: 'ok', detail: n ? `${n} ${n === 1 ? 'Öffnung geht' : 'Öffnungen gehen'} frei nach außen` : 'keine Öffnungen' }]
}
type Top = CaseBuild['derived']['openings'][number]
const topCS = (b: CaseBuild, o: Top): CrossSection | undefined => o.d ? b.wasm.CrossSection.circle(o.d / 2, 32).translate([o.c.x, o.c.y]) : o.hl && o.hw ? b.wasm.CrossSection.square([2 * o.hl, 2 * o.hw], true).rotate(o.rot ?? 0).translate([o.c.x, o.c.y]) : undefined

/** Boden und Deckelplatte: durchgehende Löcher, die zu keiner Einstellung gehören */
export function plates(b: CaseBuild, fmt: Fmt): Found[] {
  const { CrossSection: CS } = b.wasm, L = b.derived.levels, s = b.s, out: Found[] = []
  const room = new CS(b.cavity.map(l => l.map(p => [p.x, p.y] as [number, number])), 'EvenOdd').offset(-0.3, 'Miter', 2)
  for (const [face, name, part, z0, z1] of [['bottom', 'Der Boden', b.solids.base, L.z0, L.floorTop], ['top', 'Der Deckel', b.solids.lid, L.lidInner, L.zTop]] as const) {
    const f = b.faces[face], may: CrossSection[] = [], put = (c: CrossSection | undefined, u: number, v: number, rot = 0) => { if (c) may.push((face === 'bottom' ? c.rotate(rot).mirror([1, 0]) : c.rotate(rot)).translate([f.o[0] + u * f.u[0] + v * f.v[0], f.o[1] + u * f.u[1] + v * f.v[1]])) }
    if (s.ventsOn) for (const v of s.vents) if (v.face === face) put(ventCS(b.wasm, v), v.u, v.v)
    for (const c of s.cuts) if (c.face === face) put(cutCS(b.wasm, c), c.u, c.v)
    if (s.fan?.on && s.fan.face === face) put(CS.square([s.fan.size, s.fan.size], true), s.fan.u, s.fan.v)
    for (const t of s.texts) if (t.face === face && t.mode === 'engraved') put(textCS(b.wasm, t), t.u, t.v, t.rot)
    if (face === 'bottom') for (const c of b.clip?.screws ?? []) may.push(CS.circle(SCREWS.M3.medium / 2, 32).translate([c.x, c.y]))
    // Löcher dicht nebeneinander sind zu einem Langloch zusammengefasst
    if (face === 'bottom') for (const o of b.derived.openings) { const c = o.on && o.kind === 'bottom' && topCS(b, o); if (c) may.push(c) }
    if (face === 'top') { const l = b.derived.openings.filter(o => o.on && o.kind === 'top').flatMap(o => topCS(b, o) ?? []); if (l.length) may.push(CS.union(l).offset(0.6, 'Miter', 2).offset(1, 'Miter', 2).offset(-1, 'Miter', 2)) }
    let gap = room.subtract(part.trimByPlane([0, 0, 1], z0 + 0.02).trimByPlane([0, 0, -1], -(z1 - 0.02)).project())
    if (may.length) gap = gap.subtract(CS.union(may).offset(0.3, 'Miter', 2))
    const hole = gap.offset(-0.35, 'Miter', 2).offset(0.35, 'Miter', 2).decompose().sort((x, y) => y.area() - x.area())[0]
    if (!hole || hole.area() < 0.5) continue
    const q = hole.bounds(), at = { x: (q.min[0] + q.max[0]) / 2, y: (q.min[1] + q.max[1]) / 2 }
    out.push({ level: 'error', detail: `${name} hat bei ${where(b, at)} ein Loch (${fmt(q.max[0] - q.min[0], 1)} × ${fmt(q.max[1] - q.min[1], 1)} mm), das zu keiner Einstellung gehört.${wayOut(b, at)}`, at })
  }
  return out.length ? out : [{ level: 'ok', detail: 'Boden und Deckel nur dort offen, wo Schlitze, Lüfter, Schrauben, LEDs oder Taster sitzen' }]
}
/** Name eines Befestigungslochs: Bezeichner, sonst Nummer wie in der Merkmalliste und Lage wie im Layout */
export const holeName = (b: Pick<CaseBuild, 'origin' | 'derived'>, h: { key: string; ref?: string; at: Vec2 }) => h.ref ?? `Dom ${b.derived.holes.findIndex(x => x.key === h.key) + 1} (${where(b, h.at)})`
