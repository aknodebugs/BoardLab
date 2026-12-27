// Geschlossene Dreiecksnetze als STEP-Volumenkörper (ISO 10303-21, AP214): Dreiecke in einer Ebene werden zu einer Fläche mit
// Löchern zusammengefasst, Kanten und Ecken von den Nachbarflächen gemeinsam benutzt. Rundungen bleiben ebene Facetten, wie im Netz.
import { num, str, Writer } from './step'

export interface MeshBody { name: string; color: string; mesh: { position: Float32Array; index: Uint32Array } }
type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
/** So weit (mm) darf eine Ecke neben der Ebene liegen und gehört noch dazu (Rundung der Netzkoordinaten) */
const FLAT = 1e-4

/** Kürzere Kanten (mm) sind Rundungsreste der Netzrechnung; CAD-Programme zerlegen den Körper daran in einzelne Flächen */
const SHORT = 2e-3
/**
 * Ecken an solchen Kanten zusammenlegen, eine Kante nach der anderen: nur, wenn das Netz dabei geschlossen bleibt (die beiden Ecken
 * haben genau zwei gemeinsame Nachbarn) und kein Dreieck umklappt. Sonst bleibt die Kante stehen; der Körper behält sein Volumen.
 */
function weld(p: Float32Array, index: Uint32Array): number[] {
  const tri: ([number, number, number] | null)[] = [], at: Set<number>[] = Array.from({ length: p.length / 3 }, () => new Set())
  for (let i = 0; i < index.length; i += 3) { const t: [number, number, number] = [index[i], index[i + 1], index[i + 2]]; for (const v of t) at[v].add(tri.length); tri.push(t) }
  const P = (i: number): V3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]], near = (v: number) => new Set([...at[v]].flatMap(t => tri[t]!)), normal = (a: V3, b: V3, c: V3) => cross(sub(b, a), sub(c, a))
  const long = (a: number, b: number) => Math.hypot(...sub(P(a), P(b)))
  const merge = (from: number, to: number): boolean => {
    const N = near(to); let both = 0; for (const v of near(from)) if (v !== from && v !== to && N.has(v)) both++
    if (both !== 2) return false
    for (const t of at[from]) {
      const q = tri[t]!; if (q.includes(to)) continue
      const wide = Math.max(long(q[0], q[1]), long(q[1], q[2]), long(q[2], q[0])), n0 = normal(P(q[0]), P(q[1]), P(q[2])), [a, b, c] = q.map(v => P(v === from ? to : v)), n1 = normal(a, b, c), l0 = Math.hypot(...n0), l1 = Math.hypot(...n1)
      // kippt ein Dreieck mit nennenswerter Höhe, ändert sich die Form
      if (l0 > SHORT * wide && dot(n0, n1) < 0.9 * l0 * l1) return false
    }
    for (const t of [...at[from]]) {
      const q = tri[t]!
      if (q.includes(to)) { for (const v of q) at[v].delete(t); tri[t] = null } else { q[q.indexOf(from)] = to; at[from].delete(t); at[to].add(t) }
    }
    return true
  }
  for (let round = 0, again = true; again && round < 6; round++) {
    again = false
    for (let t = 0; t < tri.length; t++) for (let k = 0; k < 3 && tri[t]; k++) {
      const a = tri[t]![k], b = tri[t]![(k + 1) % 3]
      if (long(a, b) < SHORT && (merge(a, b) || merge(b, a))) { again = true; k = -1 }
    }
  }
  // geschlossene Hüllen ohne Inhalt (unter 0,0001 mm³) sind Rechenreste, keine Körper und keine Hohlräume
  const done = new Set<number>()
  for (let s = 0; s < tri.length; s++) {
    if (!tri[s] || done.has(s)) continue
    const part = [s]; done.add(s)
    let vol = 0
    for (let i = 0; i < part.length; i++) { const q = tri[part[i]]!; vol += dot(P(q[0]), cross(P(q[1]), P(q[2]))) / 6; for (const v of q) for (const t of at[v]) if (!done.has(t)) { done.add(t); part.push(t) } }
    if (Math.abs(vol) >= 1e-4) continue
    const rim = new Set(part.flatMap(t => tri[t]!.map((v, k) => `${v},${tri[t]![(k + 1) % 3]}`)))
    // offene Netze bleiben stehen und werden unten gemeldet
    if ([...rim].every(e => rim.has(e.split(',').reverse().join(',')))) for (const t of part) tri[t] = null
  }
  return tri.flatMap(t => t ?? [])
}

/** Körper des Netzes schreiben: je zusammenhängender Hülle ein MANIFOLD_SOLID_BREP */
function breps(w: Writer, b: MeshBody): { ids: string[]; faces: number } {
  const p = b.mesh.position, ix = weld(p, b.mesh.index), nt = ix.length / 3, nv = p.length / 3
  const r5 = (v: number) => Math.round(v * 1e5) / 1e5, at = (i: number): V3 => [r5(p[3 * i]), r5(p[3 * i + 1]), r5(p[3 * i + 2])]
  /** Halbkante a→b → Dreieck */
  const half = new Map<number, number>()
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const e = ix[3 * t + k] * nv + ix[3 * t + (k + 1) % 3]; if (half.has(e)) throw new Error(`${b.name}: Drei Flächen treffen sich an einer Kante, daraus wird kein STEP-Körper.`); half.set(e, t) }
  const twin = (a: number, c: number) => { const t = half.get(c * nv + a); if (t === undefined) throw new Error(`${b.name}: Das Netz ist nicht geschlossen, daraus wird kein STEP-Körper.`); return t }
  const nrm = Array.from({ length: nt }, (_, t) => cross(sub(at(ix[3 * t + 1]), at(ix[3 * t])), sub(at(ix[3 * t + 2]), at(ix[3 * t])))), size = nrm.map(n => Math.hypot(...n))
  const needle = size.map((s, t) => s < 1e-3 * Math.max(...[0, 1, 2].map(k => Math.hypot(...sub(at(ix[3 * t + k]), at(ix[3 * t + (k + 1) % 3]))))))
  // Ebenen: vom größten Dreieck aus alle Nachbarn dazunehmen, deren Ecken in derselben Ebene liegen
  const region = new Int32Array(nt).fill(-1), planes: { n: V3; o: V3; tris: number[] }[] = []
  for (const seed of [...size.keys()].sort((a, c) => size[c] - size[a])) {
    if (region[seed] >= 0) continue
    const l = size[seed] || 1, n: V3 = [nrm[seed][0] / l, nrm[seed][1] / l, nrm[seed][2] / l], o = at(ix[3 * seed]), id = planes.length, tris = [seed]
    region[seed] = id
    for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) {
      const t = twin(ix[3 * tris[i] + k], ix[3 * tris[i] + (k + 1) % 3])
      // haardünne Dreiecke haben keine brauchbare Richtung: Sie gehören zu der Nachbarfläche, in der sie liegen
      if (region[t] >= 0 || !needle[t] && dot(nrm[t], n) < 0.99 * size[t]) continue
      if ([0, 1, 2].some(q => Math.abs(dot(sub(at(ix[3 * t + q]), o), n)) > (needle[t] ? 5 * FLAT : FLAT))) continue
      region[t] = id; tris.push(t)
    }
    planes.push({ n, o, tris })
  }
  const points = new Map<number, string>(), edges = new Map<string, string>()
  const vertex = (i: number) => { let v = points.get(i); if (!v) points.set(i, v = w.add(`VERTEX_POINT('',${w.pt(...at(i))})`)); return v }
  const edge = (a: number, c: number) => {
    const [i, j] = a < c ? [a, c] : [c, a], key = i + ',' + j
    let e = edges.get(key)
    // fallen die Ecken beim Runden zusammen, bleibt die Kante ohne Länge; ihre Gerade braucht trotzdem eine Richtung, (0,0,0) mit Länge 0 lesen manche Programme nicht
    if (!e) { const A = at(i), d = sub(at(j), A); edges.set(key, e = w.add(`EDGE_CURVE('',${vertex(i)},${vertex(j)},${w.add(`LINE('',${w.pt(...A)},${w.add(`VECTOR('',${w.dir(...(Math.hypot(...d) ? d : [1, 0, 0] as V3))},${num(Math.hypot(...d) || 1)})`)})`)},.T.)`)) }
    return w.add(`ORIENTED_EDGE('',*,*,${e},${a < c ? '.T.' : '.F.'})`)
  }
  const face = planes.map(({ n, o, tris }, id) => {
    // Ränder ablaufen: an jeder Ecke innerhalb der Fläche weiterdrehen, bis die nächste Außenkante kommt
    const seen = new Set<number>(), loops: number[][] = []
    for (const t0 of tris) for (let k0 = 0; k0 < 3; k0++) {
      let t = t0, a = ix[3 * t + k0], c = ix[3 * t + (k0 + 1) % 3]
      if (region[twin(a, c)] === id || seen.has(a * nv + c)) continue
      const loop: number[] = []
      while (!seen.has(a * nv + c)) {
        seen.add(a * nv + c); loop.push(a)
        for (;;) {
          const k = [0, 1, 2].find(q => ix[3 * t + q] === c)!, next = ix[3 * t + (k + 1) % 3], other = twin(c, next)
          if (region[other] !== id) { a = c; c = next; break }
          t = other
        }
      }
      loops.push(loop)
    }
    const turn = loops.map(l => { let s: V3 = [0, 0, 0]; const q = at(l[0]); for (let i = 1; i + 1 < l.length; i++) { const x = cross(sub(at(l[i]), q), sub(at(l[i + 1]), q)); s = [s[0] + x[0], s[1] + x[1], s[2] + x[2]] } return dot(s, n) })
    const outer = turn.indexOf(Math.max(...turn)), first = loops[outer]
    const bounds = loops.map((l, i) => w.add(`${i === outer ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',${w.add(`EDGE_LOOP('',(${l.map((v, j) => edge(v, l[(j + 1) % l.length])).join(',')}))`)},.T.)`))
    // Bezugsrichtung in der Ebene: längste Kante des Rands
    let x: V3 = [1, 0, 0], len = 0
    for (let i = 0; i < first.length; i++) { const d = sub(at(first[(i + 1) % first.length]), at(first[i])), l = Math.hypot(...d); if (l > len) { len = l; x = d } }
    return w.add(`ADVANCED_FACE('',(${bounds.join(',')}),${w.add(`PLANE('',${w.axis(o, n, x)})`)},.T.)`)
  })
  // zusammenhängende Hüllen
  const shell = new Int32Array(planes.length).fill(-1), ids: string[] = []
  for (let r = 0; r < planes.length; r++) {
    if (shell[r] >= 0) continue
    const list = [r]; shell[r] = ids.length
    let vol = 0
    for (let i = 0; i < list.length; i++) for (const t of planes[list[i]].tris) {
      vol += dot(at(ix[3 * t]), cross(at(ix[3 * t + 1]), at(ix[3 * t + 2]))) / 6
      for (let k = 0; k < 3; k++) { const o = region[twin(ix[3 * t + k], ix[3 * t + (k + 1) % 3])]; if (shell[o] < 0) { shell[o] = ids.length; list.push(o) } }
    }
    if (vol <= 0) throw new Error(`${b.name}: Der Körper hat einen eingeschlossenen Hohlraum, das kann die STEP-Ausgabe nicht. 3MF oder STL nehmen.`)
    ids.push(w.add(`MANIFOLD_SOLID_BREP(${str(b.name)},${w.add(`CLOSED_SHELL('',(${list.map(i => face[i]).join(',')}))`)})`))
  }
  return { ids, faces: planes.length }
}

/** Körper einer von meshStep geschriebenen Datei wieder ausmessen: Volumen und Grenzen aus den geschriebenen Kanten und Punkten */
export function stepBodies(text: string): { name: string; volume: number; min: V3; max: V3 }[] {
  const E = new Map<number, string>()
  for (const l of text.split('\n')) { const m = /^#(\d+)\s*=\s*(.*);\s*$/.exec(l); if (m) E.set(+m[1], m[2]) }
  const refs = (id: number) => [...E.get(id)!.replace(/'(?:[^']|'')*'/g, '').matchAll(/#(\d+)/g)].map(x => +x[1]), points = new Map<number, V3>()
  const point = (v: number): V3 => { let p = points.get(v); if (!p) points.set(v, p = /\(\s*([-+\d.Ee]+\s*,\s*[-+\d.Ee]+\s*,\s*[-+\d.Ee]+)\s*\)/.exec(E.get(refs(v)[0])!)![1].split(',').map(Number) as V3); return p }
  const out: { name: string; volume: number; min: V3; max: V3 }[] = []
  for (const [id, t] of E) if (/^(MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\(/.test(t)) {
    const name = unstr(/'((?:[^']|'')*)'/.exec(t)![1]), min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity]
    let volume = 0
    for (const face of refs(refs(id)[0])) for (const b of refs(face)) {
      if (!/^FACE_(OUTER_)?BOUND/.test(E.get(b)!)) continue
      const pts = refs(refs(b)[0]).map(oe => { const [a, c] = refs(refs(oe)[0]); return point(/\.T\./.test(E.get(oe)!) ? a : c) })
      for (const p of pts) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k] }
      for (let i = 1; i + 1 < pts.length; i++) volume += dot(pts[0], cross(pts[i], pts[i + 1])) / 6
    }
    out.push({ name, volume, min, max })
  }
  return out
}
const unstr = (s: string) => s.replace(/\\X2\\([0-9A-F]+)\\X0\\/g, (_, h: string) => h.match(/.{4}/g)!.map(x => String.fromCharCode(parseInt(x, 16))).join('')).replace(/''/g, "'").replace(/\\\\/g, '\\')
/** So steht ein Name in der Datei: Umlaute sind dort ausgeschrieben */
export const stepName = (s: string) => unstr(str(s).slice(1, -1))

/** Alle Körper in einer STEP-Datei, in der Lage der Netze (mm) */
export function meshStep(bodies: MeshBody[], title: string): { text: string; faces: number; solids: number } {
  const w = new Writer(), styles: string[] = [], items: string[] = []
  const app = w.add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`)
  w.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`)
  const pc = w.add(`PRODUCT_CONTEXT('',${app},'mechanical')`), pdc = w.add(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`)
  const len = w.add(`(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))`), ang = w.add(`(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))`), sol = w.add(`(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())`)
  const unc = w.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(${num(FLAT)}),${len},'distance_accuracy_value','confusion accuracy')`)
  const ctx = w.add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${len},${ang},${sol})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`)
  let faces = 0
  for (const b of bodies) {
    const r = breps(w, b), rgb = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(b.color)?.slice(1).map(h => parseInt(h, 16) / 255) ?? [0.5, 0.5, 0.5]
    faces += r.faces; items.push(...r.ids)
    const c = w.add(`COLOUR_RGB('',${rgb.map(num).join(',')})`), use = w.add(`SURFACE_STYLE_USAGE(.BOTH.,${w.add(`SURFACE_SIDE_STYLE('',(${w.add(`SURFACE_STYLE_FILL_AREA(${w.add(`FILL_AREA_STYLE('',(${w.add(`FILL_AREA_STYLE_COLOUR('',${c})`)}))`)})`)}))`)})`)
    for (const id of r.ids) styles.push(w.add(`STYLED_ITEM('color',(${w.add(`PRESENTATION_STYLE_ASSIGNMENT((${use}))`)}),${id})`))
  }
  const rep = w.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${items.join(',')},${w.axis([0, 0, 0])}),${ctx})`)
  const p = w.add(`PRODUCT(${str(title)},${str(title)},'',(${pc}))`)
  w.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${p}))`)
  w.add(`SHAPE_DEFINITION_REPRESENTATION(${w.add(`PRODUCT_DEFINITION_SHAPE('','',${w.add(`PRODUCT_DEFINITION('design','',${w.add(`PRODUCT_DEFINITION_FORMATION('','',${p})`)},${pdc})`)})`)},${rep})`)
  w.add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styles.join(',')}),${ctx})`)
  const text = ['ISO-10303-21;', 'HEADER;', `FILE_DESCRIPTION(('BoardLab Gehaeuse'),'2;1');`, `FILE_NAME(${str(title + '.step')},'${new Date().toISOString().slice(0, 19)}',(''),(''),'BoardLab','BoardLab','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`, 'ENDSEC;', 'DATA;', ...w.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n')
  return { text, faces, solids: items.length }
}
