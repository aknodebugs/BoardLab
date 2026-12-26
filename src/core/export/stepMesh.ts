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
/** Ecken an solchen Kanten zusammenlegen; was dabei zu einer Linie wird, fällt weg. Das Netz bleibt geschlossen (breps prüft es). */
function weld(p: Float32Array, index: Uint32Array): number[] {
  const to = Int32Array.from({ length: p.length / 3 }, (_, i) => i), root = (i: number): number => { while (to[i] !== i) i = to[i]; return i }
  for (let i = 0; i < index.length; i++) {
    const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1]
    if (Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2]) < SHORT) to[Math.max(root(a), root(b))] = Math.min(root(a), root(b))
  }
  // zwei gleiche Dreiecke Rücken an Rücken heben sich auf
  const tris = new Map<string, [number, number, number]>()
  for (let i = 0; i < index.length; i += 3) {
    const t = [root(index[i]), root(index[i + 1]), root(index[i + 2])] as [number, number, number]
    if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue
    const key = [...t].sort((x, y) => x - y).join()
    if (tris.has(key)) tris.delete(key); else tris.set(key, t)
  }
  return [...tris.values()].flat()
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
  // Ebenen: vom größten Dreieck aus alle Nachbarn dazunehmen, deren Ecken in derselben Ebene liegen
  const region = new Int32Array(nt).fill(-1), planes: { n: V3; o: V3; tris: number[] }[] = []
  for (const seed of [...size.keys()].sort((a, c) => size[c] - size[a])) {
    if (region[seed] >= 0) continue
    const l = size[seed] || 1, n: V3 = [nrm[seed][0] / l, nrm[seed][1] / l, nrm[seed][2] / l], o = at(ix[3 * seed]), id = planes.length, tris = [seed]
    region[seed] = id
    for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) {
      const t = twin(ix[3 * tris[i] + k], ix[3 * tris[i] + (k + 1) % 3])
      if (region[t] >= 0 || size[t] > 1e-6 && dot(nrm[t], n) < 0.99 * size[t]) continue
      if ([0, 1, 2].some(q => Math.abs(dot(sub(at(ix[3 * t + q]), o), n)) > FLAT)) continue
      region[t] = id; tris.push(t)
    }
    planes.push({ n, o, tris })
  }
  const points = new Map<number, string>(), edges = new Map<string, string>()
  const vertex = (i: number) => { let v = points.get(i); if (!v) points.set(i, v = w.add(`VERTEX_POINT('',${w.pt(...at(i))})`)); return v }
  const edge = (a: number, c: number) => {
    const [i, j] = a < c ? [a, c] : [c, a], key = i + ',' + j
    let e = edges.get(key)
    if (!e) { const A = at(i), d = sub(at(j), A); edges.set(key, e = w.add(`EDGE_CURVE('',${vertex(i)},${vertex(j)},${w.add(`LINE('',${w.pt(...A)},${w.add(`VECTOR('',${w.dir(...d)},${num(Math.hypot(...d))})`)})`)},.T.)`)) }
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
