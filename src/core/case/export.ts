// Ausgabe der Gehäuseteile: STEP in Einbaulage, 3MF (alle Teile mit Namen und Farben, in Drucklage auf der Druckplatte verteilt)
// und binäres STL je Teil. 3MF nach 3MF-Kernspezifikation; Schrift-Körper stecken als Bauteil im Objekt ihres
// Trägers (Slicer wie Bambu Studio/PrusaSlicer zeigen sie als Teil, dem ein eigenes Filament zugewiesen werden kann).
import { zipSync, strToU8 } from 'fflate'
import type { ManifoldToplevel } from 'manifold-3d'
import { meshStep } from '../export/stepMesh'
import { meshToManifold, toMesh, type CaseMesh, type CasePart } from './build'
import { printTransform } from './checks'

/** Teil in Drucklage, unten auf z = 0 und in x/y um den Ursprung zentriert (gruppenweise gleich verschoben) */
function toPrint(parts: CasePart[]): { name: string; color: string; mesh: CaseMesh }[] & { size: [number, number] } {
  const f = printTransform(parts[0].print)
  const moved = parts.map(p => {
    const src = p.mesh.position, pos = new Float32Array(src.length)
    for (let i = 0; i < src.length; i += 3) { const q = f(src[i], src[i + 1], src[i + 2]); pos[i] = q[0]; pos[i + 1] = q[1]; pos[i + 2] = q[2] }
    return { name: p.name, color: p.color, mesh: { position: pos, index: p.mesh.index } }
  })
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
  for (const m of moved) for (let i = 0; i < m.mesh.position.length; i += 3) for (let k = 0; k < 3; k++) { const v = m.mesh.position[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v }
  const cx = (mn[0] + mx[0]) / 2, cy = (mn[1] + mx[1]) / 2
  for (const m of moved) for (let i = 0; i < m.mesh.position.length; i += 3) { m.mesh.position[i] -= cx; m.mesh.position[i + 1] -= cy; m.mesh.position[i + 2] -= mn[2] }
  return Object.assign(moved, { size: [mx[0] - mn[0], mx[1] - mn[1]] as [number, number] })
}

/** Gruppen: Unterschale bzw. Deckel samt ihrer Schrift-Körper; alle anderen Teile einzeln */
export function printGroups(parts: CasePart[]): CasePart[][] {
  const groups: CasePart[][] = []
  for (const p of parts) {
    if (p.id.startsWith('text:')) continue
    const g = [p]
    if (p.role === 'base' || p.role === 'lid') for (const t of parts.filter(x => x.id.startsWith('text:') && x.withLid === (p.role === 'lid'))) g.push({ ...t, print: p.print })
    groups.push(g)
  }
  return groups
}

const hex = (c: string) => { const m = /^#?([0-9a-f]{6})$/i.exec(c.trim()); return '#' + (m ? m[1].toUpperCase() : '808080') + 'FF' }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const num = (v: number) => { const r = Math.round(v * 1e4) / 1e4; return Object.is(r, -0) ? '0' : String(r) }

/** 3MF mit allen Teilen; bed: Druckplattenmaß (Bambu X1/P1: 256 mm) */
export function export3mf(parts: CasePart[], title: string, bed = 256): Uint8Array {
  const groups = printGroups(parts).map(toPrint)
  const all = groups.flat()
  const mats = all.map(m => `<base name="${esc(m.name)}" displaycolor="${hex(m.color)}"/>`)
  const objs: string[] = [], items: string[] = []
  let id = 2, mi = 0
  // Reihen auf der Platte, 6 mm Abstand
  let x = 6, y = 6, row = 0
  for (const g of groups) {
    const ids: number[] = []
    for (const m of g) {
      const p = m.mesh.position, ix = m.mesh.index
      const v: string[] = [], t: string[] = []
      for (let i = 0; i < p.length; i += 3) v.push(`<vertex x="${num(p[i])}" y="${num(p[i + 1])}" z="${num(p[i + 2])}"/>`)
      for (let i = 0; i < ix.length; i += 3) t.push(`<triangle v1="${ix[i]}" v2="${ix[i + 1]}" v3="${ix[i + 2]}"/>`)
      objs.push(`<object id="${id}" type="model" name="${esc(m.name)}" pid="1" pindex="${mi++}"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`)
      ids.push(id++)
    }
    let top = ids[0]
    if (ids.length > 1) { objs.push(`<object id="${id}" type="model" name="${esc(g[0].name)}"><components>${ids.map(i => `<component objectid="${i}"/>`).join('')}</components></object>`); top = id++ }
    const [w, d] = g.size
    if (x + w > bed - 6 && x > 6) { x = 6; y += row + 6; row = 0 }
    items.push(`<item objectid="${top}" transform="1 0 0 0 1 0 0 0 1 ${num(x + w / 2)} ${num(y + d / 2)} 0" printable="1"/>`)
    x += w + 6; row = Math.max(row, d)
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="de-DE" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${esc(title)}</metadata>
<metadata name="Application">BoardLab</metadata>
<resources>
<basematerials id="1">${mats.join('')}</basematerials>
${objs.join('\n')}
</resources>
<build>${items.join('')}</build>
</model>`
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model)
  })
}

/** Binäres STL eines Teils in Drucklage */
export function exportStl(part: CasePart): Uint8Array {
  const [m] = toPrint([part])
  const p = m.mesh.position, ix = m.mesh.index, n = ix.length / 3
  const buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf)
  const head = `BoardLab ${part.name}`.slice(0, 79)
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i) & 0x7f)
  dv.setUint32(80, n, true)
  let o = 84
  for (let t = 0; t < n; t++) {
    const a = ix[3 * t] * 3, b = ix[3 * t + 1] * 3, c = ix[3 * t + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l
    for (const v of [nx, ny, nz, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]]) { dv.setFloat32(o, v, true); o += 4 }
    dv.setUint16(o, 0, true); o += 2
  }
  return new Uint8Array(buf)
}

/** STEP mit allen Teilen in Einbaulage (gleicher Nullpunkt wie der STEP der Platine); Rundungen als ebene Facetten */
export function exportCaseStep(w: ManifoldToplevel, parts: CasePart[], title: string): string {
  // haardünne Dreiecke zusammenfassen (1 µm): An ihren fast punktförmigen Kanten zerfällt der Körper in CAD-Programmen in einzelne Flächen
  return meshStep(parts.map(p => {
    const m = meshToManifold(w, p.mesh.position, p.mesh.index)
    if (!m) throw new Error(`${p.name}: Der Körper ist nicht geschlossen, daraus wird kein STEP.`)
    return { name: p.name, color: p.color, mesh: toMesh(m.simplify(0.001)) }
  }), title).text
}

/** Dateiname ohne Sonderzeichen */
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|„"]+/g, '').replace(/\s+/g, '_').slice(0, 60)
