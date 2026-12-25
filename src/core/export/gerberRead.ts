// Gerber- und Excellon-Leser für die Gegenprüfung: liest eine Fertigungsdatei – die eigene oder die eines anderen
// Programms – in einzelne Kupferformen bzw. Bohrungen. Daraus entsteht ein Rasterbild zum Vergleich mit dem Layout, und
// die Paketprüfung (packageCheck.ts) rechnet daraus die Verbindungen nach. Was der Leser nicht kennt, steht in `unknown`:
// Eine Datei mit unbekannten Befehlen darf nie als geprüft gelten.
import type { Vec2 } from '../model'
import { arcSteps, capsule, circlePoints, clipAreas, uniteAreas } from '../geom'
import { Raster } from '../raster'

/** Wiederholungen und Blenden können aus wenigen Zeichen beliebig viele Formen machen (verschachtelte Blöcke, R99999999). So viele Punkte bzw. Bohrungen hat keine Platine. */
export const READ_LIMITS = { points: 15e6, holes: 1e6 }
const TOO_MANY = 'Eine Fertigungsdatei wird durch Wiederholungen unlesbar groß. So viele Formen hat keine Platine – die Datei wird nicht gelesen.'

/** Eine gezeichnete Form in Platinenkoordinaten (mm, y nach unten) */
export interface GerberObject {
  kind: 'flash' | 'draw' | 'region'
  /** false: löscht, was vorher dort lag (helle Polarität) */
  dark: boolean
  /** Strich mit runder Blende bzw. runder Punkt (ein Punkt): Linienzug und Durchmesser */
  line?: Vec2[]; w?: number
  /** Flächen: je Fläche Außenkontur und Löcher */
  areas?: Vec2[][][]
}
export interface GerberFile {
  objects: GerberObject[]
  /** Dateiattribute (TF), z. B. '.FileFunction' → 'Copper,L1,Top' */
  attrs: Record<string, string>
  /** Befehle, die nicht ausgewertet wurden (je einmal) */
  unknown: string[]
  /** Dateiende M02 vorhanden – fehlt es, ist die Datei abgeschnitten */
  end: boolean
  /** Ausdehnung der Punkte (ohne Strichbreite) */
  minX: number; minY: number; maxX: number; maxY: number
}

// ---------- Rechnen in Blenden-Makros ----------

/** Rechenausdruck eines Makros: Zahlen, Variablen $n, + − x / und Klammern. NaN, wenn er sich nicht lesen lässt. */
export function macroValue(text: string, vars: ReadonlyMap<number, number>): number {
  let i = 0
  const skip = () => { while (text[i] === ' ') i++ }
  const sum = (): number => { let v = product(); for (;;) { skip(); const c = text[i]; if (c !== '+' && c !== '-') return v; i++; const w = product(); v = c === '+' ? v + w : v - w } }
  const product = (): number => { let v = factor(); for (;;) { skip(); const c = text[i]; if (c !== 'x' && c !== 'X' && c !== '/') return v; i++; const w = factor(); v = c === '/' ? v / w : v * w } }
  const factor = (): number => {
    skip()
    const c = text[i]
    if (c === '+' || c === '-') { i++; const v = factor(); return c === '-' ? -v : v }
    if (c === '(') { i++; const v = sum(); skip(); if (text[i] !== ')') return NaN; i++; return v }
    const m = (c === '$' ? /^\$(\d+)/ : /^(\d+\.?\d*|\.\d+)/).exec(text.slice(i)); if (!m) return NaN
    i += m[0].length
    return c === '$' ? vars.get(+m[1]) ?? 0 : Number(m[1])
  }
  const v = sum(); skip()
  return i === text.length ? v : NaN
}

const circle = (x: number, y: number, r: number) => circlePoints({ x, y }, r)
const rect = (x: number, y: number, w: number, h: number): Vec2[] => [{ x: x - w / 2, y: y - h / 2 }, { x: x + w / 2, y: y - h / 2 }, { x: x + w / 2, y: y + h / 2 }, { x: x - w / 2, y: y + h / 2 }]
const turned = (l: Vec2[], deg: number): Vec2[] => { if (!deg) return l; const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return l.map(p => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c })) }
/** Rechteck mit runden Schmalseiten */
const obround = (w: number, h: number): Vec2[] => { const r = Math.min(w, h) / 2; return capsule({ x: r - w / 2, y: r - h / 2 }, { x: w / 2 - r, y: h / 2 - r }, r) }
function hull(pts: Vec2[]): Vec2[] {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y), cr = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x), half = (l: Vec2[]) => { const o: Vec2[] = []; for (const q of l) { while (o.length > 1 && cr(o[o.length - 2], o[o.length - 1], q) <= 0) o.pop(); o.push(q) } o.pop(); return o }
  return [...half(p), ...half(p.reverse())]
}

/** Blende: rund (d) oder Flächen im Blendensystem (y nach oben); block: Folge von Formen */
interface Aperture { d?: number; areas?: Vec2[][][]; block?: GerberObject[] }

/** Form eines Makros; undefined, wenn eine Grundform oder ein Ausdruck unbekannt ist */
function macroShape(body: string[], params: number[], unit: number): Vec2[][][] | undefined {
  const vars = new Map(params.map((v, k) => [k + 1, v])), parts: { on: boolean; l: Vec2[] }[] = []
  for (const line of body) {
    const set = /^\$(\d+)=(.+)$/.exec(line)
    if (set) { vars.set(+set[1], macroValue(set[2], vars)); continue }
    if (parts.length > 2000) return undefined
    const v = line.split(',').map(s => macroValue(s, vars)), [code, a, b, c, d, e, f, g] = v
    if (v.some(Number.isNaN)) return undefined
    const add = (l: Vec2[], deg = 0, on = a !== 0) => parts.push({ on, l: turned(l, deg).map(p => ({ x: p.x * unit, y: p.y * unit })) })
    if (code === 1) add(circle(c ?? 0, d ?? 0, b / 2), e)
    else if (code === 2 || code === 20) { const dx = e - c, dy = f - d, l = Math.hypot(dx, dy) || 1, nx = -dy / l * b / 2, ny = dx / l * b / 2; add([{ x: c + nx, y: d + ny }, { x: e + nx, y: f + ny }, { x: e - nx, y: f - ny }, { x: c - nx, y: d - ny }], g) }
    else if (code === 21) add(rect(d ?? 0, e ?? 0, b, c), f)
    else if (code === 22) add(rect(d + b / 2, e + c / 2, b, c), f)
    else if (code === 4) { const n = Math.round(b); if (v.length < 5 + 2 * n) return undefined; add(Array.from({ length: n }, (_, k) => ({ x: v[3 + 2 * k], y: v[4 + 2 * k] })), v[5 + 2 * n]) }
    else if (code === 5) { const n = Math.round(b); if (n < 3 || n > 12) return undefined; add(Array.from({ length: n }, (_, k) => ({ x: c + e / 2 * Math.cos(2 * Math.PI * k / n), y: d + e / 2 * Math.sin(2 * Math.PI * k / n) })), f) }
    // Wärmefalle: Ring mit vier Unterbrechungen (Mitte, außen, innen, Spalt, Drehung)
    else if (code === 7) { add(circle(a, b, c / 2), f, true); add(circle(a, b, d / 2), f, false); add(rect(a, b, c * 1.01, e), f, false); add(rect(a, b, e, c * 1.01), f, false) }
    else if (code === 6) {
      // Zielmarke: Ringe von außen nach innen, dazu ein Fadenkreuz
      const [, x, y, od, thick, gap, max, ct, cl, deg] = v
      if (max > 100) return undefined
      for (let k = 0, q = od; k < max && q > 0; k++, q -= 2 * (thick + gap)) { add(circle(x, y, q / 2), deg, true); if (q > 2 * thick) add(circle(x, y, q / 2 - thick), deg, false) }
      add(rect(x, y, cl, ct), deg, true); add(rect(x, y, ct, cl), deg, true)
    } else return undefined
  }
  if (parts.every(p => p.on)) return parts.filter(p => p.l.length > 2).map(p => [p.l])
  // Ausgesparte Teile löschen nur, was das Makro vorher selbst gezeichnet hat – nicht, was darunter schon auf der Platine liegt
  let sum: { outer: Vec2[]; holes: Vec2[][] }[] = []
  for (const p of parts) if (p.l.length > 2) sum = p.on ? uniteAreas(sum, [p.l]) : sum.flatMap(s => cut(s, p.l))
  return sum.map(s => [s.outer, ...s.holes])
}
/** Fläche mit Löchern minus ein Vieleck */
const cut = (s: { outer: Vec2[]; holes: Vec2[][] }, l: Vec2[]) => clipAreas('ctDifference', [s.outer], [...s.holes, l])

/** Gerber-Datei (RS-274X, X2) in einzelne Formen zerlegen. offset verschiebt sie auf der Platine. */
export function readGerber(text: string, offset: Vec2 = { x: 0, y: 0 }): GerberFile {
  const f: GerberFile = { objects: [], attrs: {}, unknown: [], end: false, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const strange = (s: string) => { const t = s.slice(0, 40); if (!f.unknown.includes(t) && f.unknown.length < 20) f.unknown.push(t) }
  // Zahlenformat: ganze und Nachkommastellen; omit: welche Nullen fehlen dürfen (L = führende, T = nachfolgende)
  let unit = 1, ix = 2, dx = 6, iy = 2, dy = 6, omit = 'L', step = false
  const apertures = new Map<number, Aperture>(), macros = new Map<string, string[]>()
  let ap: Aperture | undefined, x = 0, y = 0, interp = 1, single = false, region = false, dark = true, op = 2
  let contour: Vec2[] = []
  /** Spiegelung, Drehung und Größe der Blende (LM, LR, LS) */
  const form = { mx: 1, my: 1, rot: 0, scale: 1 }
  /** Zielliste: die Datei oder ein gerade beschriebener Blendenblock */
  let out = f.objects
  const blocks: { d: number; outer: GerberObject[] }[] = []
  /** Musterwiederholung; box: Ausdehnung vor dem Muster, währenddessen zählt f nur die Punkte des Musters */
  let repeat: { nx: number; ny: number; i: number; j: number; from: number; box: [number, number, number, number] } | null = null

  const P = (gx: number, gy: number): Vec2 => {
    // ein Blendenblock wird um seinen eigenen Nullpunkt beschrieben
    if (blocks.length) return { x: gx, y: -gy }
    const p = { x: gx + offset.x, y: -gy + offset.y }
    if (p.x < f.minX) f.minX = p.x; if (p.x > f.maxX) f.maxX = p.x; if (p.y < f.minY) f.minY = p.y; if (p.y > f.maxY) f.maxY = p.y
    return p
  }
  const num = (s: string, int: number, dec: number): number => {
    if (s.includes('.')) return Number(s) * unit
    const neg = s.startsWith('-'), d = s.replace(/^[+-]/, '')
    return (neg ? -1 : 1) * Number(omit === 'T' ? d.padEnd(int + dec, '0') : d) / 10 ** dec * unit
  }
  /** erzeugte Punkte mitzählen, die nicht einzeln in der Datei stehen */
  let made = 0
  const spend = (n: number) => { if ((made += n) > READ_LIMITS.points) throw new Error(TOO_MANY) }
  const size = (a: Vec2[][][] | undefined) => { let n = 0; for (const r of a ?? []) for (const l of r) n += l.length; return n }
  const plain = () => form.mx === 1 && form.my === 1 && !form.rot && form.scale === 1
  /** Blendenflächen an ihren Platz: gespiegelt, gedreht, vergrößert, verschoben; danach y nach unten */
  const placed = (a: Vec2[][][], c: Vec2) => (spend(size(a)), a).map(rings => rings.map(l => (plain() ? l : turned(l.map(p => ({ x: p.x * form.mx * form.scale, y: p.y * form.my * form.scale })), form.rot)).map(p => ({ x: c.x + p.x, y: c.y - p.y }))))
  const moved = (o: GerberObject, d: Vec2, flip = false): GerberObject => {
    spend(1 + (o.line?.length ?? 0) + size(o.areas))
    const m = (p: Vec2) => ({ x: p.x + d.x, y: p.y + d.y })
    return { ...o, dark: flip ? !o.dark : o.dark, ...(o.line ? { line: o.line.map(m) } : {}), ...(o.areas ? { areas: o.areas.map(r => r.map(l => l.map(m))) } : {}) }
  }
  const flash = (gx: number, gy: number) => {
    if (!ap) { strange('Blitz ohne Blende'); return }
    const c = P(gx, gy)
    if (ap.block) { if (!plain()) strange('gedrehter Blendenblock'); for (const o of ap.block) out.push(moved(o, c, !dark)) }
    else if (ap.d !== undefined) out.push({ kind: 'flash', dark, line: [c], w: ap.d * form.scale })
    else if (ap.areas?.length) out.push({ kind: 'flash', dark, areas: placed(ap.areas, c) })
  }
  const draw = (pts: Vec2[]) => {
    if (region) { if (!contour.length) contour.push(pts[0]); for (let i = 1; i < pts.length; i++) contour.push(pts[i]); return }
    if (!ap) { strange('Strich ohne Blende'); return }
    if (ap.d !== undefined) {
      // Fortsetzung desselben Strichs: an den letzten Linienzug anhängen
      const last = out[out.length - 1], w = ap.d * form.scale
      if (last?.kind === 'draw' && last.line && last.w === w && last.dark === dark && last === open) for (let i = 1; i < pts.length; i++) last.line.push(pts[i])
      else out.push(open = { kind: 'draw', dark, line: pts.slice(), w })
      return
    }
    if (ap.block || !ap.areas) { strange('Strich mit Blendenblock'); return }
    // Eckige Blende: überstrichene Fläche je Teilstück (die Blende ist konvex)
    const at = (c: Vec2) => placed(ap!.areas!, c).flatMap(r => r[0])
    const areas = pts.length < 2 ? [[at(pts[0])]] : pts.slice(1).map((p, i) => [hull([...at(pts[i]), ...at(p)])])
    if (areas[0][0].length) out.push({ kind: 'draw', dark, areas })
  }
  let open: GerberObject | null = null
  const closeContour = () => { if (contour.length >= 3) out.push({ kind: 'region', dark, areas: [[contour]] }); contour = [] }
  const endRepeat = () => {
    if (!repeat) return
    const { nx, ny, i, j, from, box } = repeat, base = out.slice(from); repeat = null
    // Ausdehnung: das Muster selbst, dazu seine äußersten Wiederholungen
    if (f.minX <= f.maxX) { const sx = (nx - 1) * i, sy = -(ny - 1) * j; f.minX += Math.min(0, sx); f.maxX += Math.max(0, sx); f.minY += Math.min(0, sy); f.maxY += Math.max(0, sy) }
    f.minX = Math.min(f.minX, box[0]); f.minY = Math.min(f.minY, box[1]); f.maxX = Math.max(f.maxX, box[2]); f.maxY = Math.max(f.maxY, box[3])
    if (base.length) for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) if (a || b) for (const o of base) out.push(moved(o, { x: a * i, y: -b * j }))
  }

  const extended = (blocks0: string[]) => {
    for (let k = 0; k < blocks0.length; k++) {
      const b = blocks0[k], c = b.slice(0, 2)
      if (c === 'FS') {
        const m = /^FS([LTD]?)([AI]?)(?:N\d)?(?:G\d)?X(\d)(\d)Y(\d)(\d)/.exec(b)
        if (m) { omit = m[1] || 'L'; step = m[2] === 'I'; ix = +m[3]; dx = +m[4]; iy = +m[5]; dy = +m[6] } else strange('%' + b)
      } else if (c === 'MO') unit = b.includes('IN') ? 25.4 : 1
      else if (c === 'LP') dark = b[2] !== 'C'
      else if (c === 'LM') { form.mx = /X/.test(b.slice(2)) ? -1 : 1; form.my = /Y/.test(b.slice(2)) ? -1 : 1 }
      else if (c === 'LR') form.rot = Number(b.slice(2)) || 0
      else if (c === 'LS') form.scale = Number(b.slice(2)) || 1
      else if (c === 'AM') { macros.set(b.slice(2).trim(), blocks0.slice(k + 1).filter(s => !/^0(\s|,|$)/.test(s)).map(s => s.replace(/\s+/g, ''))); return }
      else if (c === 'AD') {
        const m = /^ADD(\d+)([^,]+),?(.*)$/.exec(b); if (!m) { strange('%' + b); continue }
        const p = m[3] ? m[3].split('X').map(Number) : [], name = m[2].trim(), u = p.map(v => v * unit), hole = (d: number | undefined) => d ? [circle(0, 0, d / 2)] : []
        if (name === 'C') apertures.set(+m[1], u[1] ? { areas: [[circle(0, 0, u[0] / 2), ...hole(u[1])]] } : { d: u[0] })
        else if (name === 'R') apertures.set(+m[1], { areas: [[rect(0, 0, u[0], u[1] ?? u[0]), ...hole(u[2])]] })
        else if (name === 'O') apertures.set(+m[1], u[0] === (u[1] ?? u[0]) && !u[2] ? { d: u[0] } : { areas: [[obround(u[0], u[1] ?? u[0]), ...hole(u[2])]] })
        else if (name === 'P' && !(p[1] >= 2.5 && p[1] < 12.5)) { strange('%' + b); apertures.set(+m[1], { areas: [] }) }
        else if (name === 'P') { const n = Math.round(p[1]); apertures.set(+m[1], { areas: [[turned(Array.from({ length: n }, (_, q) => ({ x: u[0] / 2 * Math.cos(2 * Math.PI * q / n), y: u[0] / 2 * Math.sin(2 * Math.PI * q / n) })), p[2] ?? 0), ...hole(u[3])]] }) }
        else {
          const body = macros.get(name), areas = body && macroShape(body, p, unit)
          if (areas) apertures.set(+m[1], { areas }); else { strange(`Blendenform ${name}`); apertures.set(+m[1], { areas: [] }) }
        }
      } else if (c === 'AB') {
        const m = /^ABD(\d+)$/.exec(b)
        if (m) { blocks.push({ d: +m[1], outer: out }); out = [] }
        else { const e = blocks.pop(); if (e) { apertures.set(e.d, { block: out }); out = e.outer } }
      } else if (c === 'SR') {
        endRepeat()
        const m = /^SRX(\d+)Y(\d+)I([-+\d.]+)J([-+\d.]+)$/.exec(b)
        if (m && +m[1] && +m[2]) { repeat = { nx: +m[1], ny: +m[2], i: Number(m[3]) * unit, j: Number(m[4]) * unit, from: out.length, box: [f.minX, f.minY, f.maxX, f.maxY] }; f.minX = f.minY = Infinity; f.maxX = f.maxY = -Infinity }
        else if (b !== 'SR' && !/^SRX1Y1$/.test(b)) strange('%' + b)
      } else if (c === 'TF') { const m = /^TF([^,]+),?(.*)$/.exec(b); if (m) f.attrs[m[1]] = m[2] }
      // Attribute an Blenden und Formen, Namen und Kommentare ändern das Bild nicht
      else if (/^(TA|TO|TD|IN|LN)/.test(b) || /^(ASAXBY|MIA0B0|OFA0B0|IPPOS|IR0|SFA1(\.0*)?B1(\.0*)?)$/.test(b)) continue
      else strange('%' + b)
    }
  }

  const word = (blk: string) => {
    if (!blk || /^G0?4/.test(blk)) return
    if (blk === 'M02' || blk === 'M2' || blk === 'M00') { f.end = true; return }
    if (/^M0?1$/.test(blk)) return
    // G-Codes am Blockanfang
    for (let g: RegExpExecArray | null; (g = /^G0?(\d{1,2})/.exec(blk)); blk = blk.slice(g[0].length)) {
      const code = +g[1]
      if (code <= 3) interp = code || 1
      else if (code === 36) { region = true; contour = []; open = null }
      else if (code === 37) { closeContour(); region = false }
      else if (code === 70) unit = 25.4
      else if (code === 71) unit = 1
      else if (code === 74) single = true
      else if (code === 75) single = false
      else if (code === 90) step = false
      else if (code === 91) step = true
      else if (code !== 54 && code !== 55) strange('G' + g[1])
    }
    if (!blk) return
    const sel = /^D(\d+)$/.exec(blk)
    if (sel && +sel[1] >= 10) { ap = apertures.get(+sel[1]); open = null; if (!ap) strange(`Blende D${sel[1]} nicht beschrieben`); return }
    const m = /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?(?:I([+-]?[\d.]+))?(?:J([+-]?[\d.]+))?(?:D0*([123]))?$/.exec(blk)
    if (!m) { strange(blk); return }
    const vx = m[1] !== undefined ? num(m[1], ix, dx) : step ? 0 : x, vy = m[2] !== undefined ? num(m[2], iy, dy) : step ? 0 : y
    const nx = step ? x + vx : vx, ny = step ? y + vy : vy
    // ohne D-Code gilt der letzte weiter
    if (m[5]) op = +m[5]
    if (op === 2) { if (region) closeContour(); else P(nx, ny); if (region) contour = [P(nx, ny)]; open = null }
    else if (op === 3) { flash(nx, ny); open = null }
    else if (interp === 1) draw([P(x, y), P(nx, ny)])
    else {
      const ci = m[3] !== undefined ? num(m[3], ix, dx) : 0, cj = m[4] !== undefined ? num(m[4], iy, dy) : 0
      const arc = single ? quadrant(x, y, nx, ny, ci, cj, interp === 2) : { cx: x + ci, cy: y + cj, sweep: sweepOf(-ci, -cj, nx - x - ci, ny - y - cj, interp === 2) }
      if (!arc) strange('Bogen ohne Mittelpunkt')
      else if (!(single && x === nx && y === ny)) {
        const r = Math.hypot(x - arc.cx, y - arc.cy), a0 = Math.atan2(y - arc.cy, x - arc.cx), n = Math.max(2, arcSteps(r, arc.sweep)), pts = [P(x, y)]
        for (let q = 1; q < n; q++) { const a = a0 + arc.sweep * q / n; pts.push(P(arc.cx + r * Math.cos(a), arc.cy + r * Math.sin(a))) }
        pts.push(P(nx, ny)); draw(pts)
      }
    }
    x = nx; y = ny
  }

  // Datei in Blöcke zerlegen: %…% (erweiterte Befehle) und mit * abgeschlossene Funktionsblöcke
  const src = text.replace(/[\r\n]+/g, '')
  if (!/%MO(MM|IN)\*|G7[01]\*/.test(src.slice(0, 20000)) && /D0?[123]\*/.test(src)) strange('keine Einheit genannt')
  if (!/%FS/.test(src) && /D0?[123]\*/.test(src)) strange('kein Zahlenformat genannt')
  for (let i = 0; i < src.length && !f.end;) {
    if (src[i] === ' ' || src[i] === '\t' || src[i] === '\ufeff') { i++; continue }
    if (src[i] === '%') {
      const e = src.indexOf('%', i + 1); if (e < 0) { strange('% ohne Ende'); break }
      extended(src.slice(i + 1, e).split('*').map(s => s.trim()).filter(Boolean)); i = e + 1
      open = null
      continue
    }
    const e = src.indexOf('*', i); if (e < 0) { strange('Block ohne *'); break }
    word(src.slice(i, e).replace(/\s+/g, '')); i = e + 1
  }
  endRepeat()
  return f
}
/** Bogenwinkel von (ax, ay) nach (bx, by) um den Ursprung; gleicher Anfang und Ende = voller Kreis */
function sweepOf(ax: number, ay: number, bx: number, by: number, clockwise: boolean): number {
  let s = Math.atan2(by, bx) - Math.atan2(ay, ax)
  if (clockwise) { while (s >= -1e-9) s -= 2 * Math.PI; while (s < -2 * Math.PI - 1e-9) s += 2 * Math.PI } else { while (s <= 1e-9) s += 2 * Math.PI; while (s > 2 * Math.PI + 1e-9) s -= 2 * Math.PI }
  return s
}
/** G74: I und J sind Beträge; gesucht ist der Mittelpunkt, um den der Bogen höchstens 90° überstreicht und der am besten passt */
function quadrant(x: number, y: number, nx: number, ny: number, i: number, j: number, clockwise: boolean): { cx: number; cy: number; sweep: number } | null {
  let best: { cx: number; cy: number; sweep: number } | null = null, off = Infinity
  for (const si of [1, -1]) for (const sj of [1, -1]) {
    const cx = x + si * Math.abs(i), cy = y + sj * Math.abs(j), d = Math.abs(Math.hypot(x - cx, y - cy) - Math.hypot(nx - cx, ny - cy)), sweep = sweepOf(x - cx, y - cy, nx - cx, ny - cy, clockwise)
    if (Math.abs(sweep) <= Math.PI / 2 + 0.01 && d < off - 1e-9) { off = d; best = { cx, cy, sweep } }
  }
  return best
}

/** Zeichnet die Datei in das Raster (Board-Koordinaten: y nach unten = −Y der Datei). Gibt Ausdehnung und Zahl der Formen zurück. */
export function renderGerber(text: string, r: Raster, offset: Vec2 = { x: 0, y: 0 }): { minX: number; minY: number; maxX: number; maxY: number; flashes: number; draws: number; regions: number; unknown: string[]; end: boolean } {
  const f = readGerber(text, offset)
  drawGerber(f, r)
  const n = (k: GerberObject['kind']) => f.objects.reduce((s, o) => s + (o.kind === k ? k === 'draw' && o.line ? Math.max(1, o.line.length - 1) : 1 : 0), 0)
  return { minX: f.minX, minY: f.minY, maxX: f.maxX, maxY: f.maxY, flashes: n('flash'), draws: n('draw'), regions: n('region'), unknown: f.unknown, end: f.end }
}
/** Formen einer gelesenen Datei der Reihe nach ins Raster zeichnen */
export function drawGerber(f: GerberFile, r: Raster): void {
  for (const o of f.objects) {
    const v = o.dark ? 1 : 0
    if (o.line) { const w = Math.max(o.w ?? 0, 1e-6); if (o.line.length < 2) r.fillCircle(o.line[0], w / 2, v); else for (let i = 1; i < o.line.length; i++) r.thickLine(o.line[i - 1], o.line[i], w, v) }
    for (const a of o.areas ?? []) r.fillRings(a, v)
  }
}

/** plated: nur gesetzt, wenn die Datei es je Werkzeug sagt */
export interface ReadHole { x: number; y: number; d: number; slot?: { x: number; y: number }; plated?: boolean }
export interface DrillFile {
  holes: ReadHole[]
  /** Dateiattribute aus den X2-Kommentaren, z. B. '.FileFunction' */
  attrs: Record<string, string>
  unknown: string[]
  end: boolean
}
/** Excellon-Bohrdatei lesen (Dezimalformat sowie führende/nachfolgende Nullen). y wird in Board-Richtung negiert. */
export const readExcellon = (text: string): ReadHole[] => readDrill(text).holes
export function readDrill(text: string): DrillFile {
  const holes: ReadHole[] = [], attrs: Record<string, string> = {}, unknown: string[] = []
  const strange = (s: string) => { const t = s.slice(0, 40); if (!unknown.includes(t) && unknown.length < 20) unknown.push(t) }
  const tools = new Map<number, number>(), sleeve = new Map<number, boolean>()
  /** Angabe zur Hülse für die folgenden Werkzeuge (Kommentar „TYPE=" bzw. Blendenattribut) */
  let kind: boolean | undefined
  let unit = 1, lz = true, intD = 3, decD = 3, tool = 0, x = 0, y = 0, header = true, end = false, step = false, rout: { x: number; y: number } | null = null
  const fmt = /FILE_FORMAT=(\d):(\d)/.exec(text)
  if (fmt) { intD = +fmt[1]; decD = +fmt[2] }
  const conv = (s: string) => {
    if (s.includes('.')) return parseFloat(s) * unit
    const neg = s.startsWith('-'), d = s.replace(/^[+-]/, '')
    return (neg ? -1 : 1) * Number(lz ? d.padEnd(intD + decD, '0') : d.padStart(intD + decD, '0')) / 10 ** decD * unit
  }
  const point = (s: string) => {
    const mx = /X([+-]?[\d.]+)/.exec(s), my = /Y([+-]?[\d.]+)/.exec(s)
    if (mx) x = step ? x + conv(mx[1]) : conv(mx[1])
    if (my) y = step ? y + conv(my[1]) : conv(my[1])
    return { x, y: -y }
  }
  const dia = () => { const d = tools.get(tool) ?? 0; if (!d) strange(`Werkzeug T${tool} ohne Durchmesser`); return d }
  let before = 0, by = 0, named = false, down = false
  /** Hülse den Bohrungen des Werkzeugs zuordnen, mit dem sie entstanden sind */
  const mark = () => { const s = sleeve.get(by); for (; before < holes.length; before++) if (s !== undefined) holes[before].plated = s; by = tool }
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim()
    if (tool !== by) mark()
    if (!line || end) continue
    if (line.startsWith(';')) { const a = /TF(\.[^,]+),(.*)$/.exec(line); if (a) attrs[a[1]] = a[2].trim(); const k = /TYPE=(NON_?)?PLATED|TA\.AperFunction,(Non)?Plated/i.exec(line); if (k) kind = !(k[1] || k[2]); continue }
    if (line === '%' || line === 'M95') { header = false; continue }
    if (line === 'M48') { header = true; continue }
    if (/^M(30|00)$/.test(line)) { end = true; continue }
    const u = /^(METRIC|INCH|M71|M72)(?:,([TL])Z)?(?:,(0+)\.(0+))?/.exec(line)
    if (u) {
      const inch = u[1] === 'INCH' || u[1] === 'M72'
      unit = inch ? 25.4 : 1; named = true
      if (u[2]) lz = u[2] === 'L'
      if (u[3]) { intD = u[3].length; decD = u[4].length } else if (!fmt && u[1].length > 3) { intD = inch ? 2 : 3; decD = inch ? 4 : 3 }
      continue
    }
    const td = /^T(\d+).*?C([\d.]+)/.exec(line)
    if (td) { tools.set(+td[1], parseFloat(td[2]) * unit); if (kind !== undefined) sleeve.set(+td[1], kind); if (!header) tool = +td[1]; continue }
    if (header) continue
    const ts = /^T(\d+)$/.exec(line)
    if (ts) { tool = +ts[1]; continue }
    if (line === 'G90') { step = false; continue }
    if (line === 'G91') { step = true; continue }
    if (/^M1[567]$/.test(line)) { down = line === 'M15'; continue } // Fräser ab und auf
    if (line === 'G05' || line === 'G81') { rout = null; continue }
    if (/^G0?[23]/.test(line)) { strange(line); point(line); rout = { x, y: -y }; continue }
    if (/^G00/.test(line)) { rout = point(line); continue }
    if (/^G01/.test(line) && rout) { if (!down) strange('Fräsweg ohne M15 (Fräser nicht abgesenkt)'); const a = rout, b = point(line); holes.push({ x: a.x, y: a.y, d: dia(), slot: { x: b.x, y: b.y } }); rout = b; continue }
    const g85 = /^(.*?)G85(.*)$/.exec(line)
    if (g85) { const a = point(g85[1]), b = point(g85[2]); holes.push({ x: a.x, y: a.y, d: dia(), slot: { x: b.x, y: b.y } }); continue }
    // Wiederholung: n weitere Bohrungen im gleichen Schritt
    const rep = /^R(\d+)(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?$/.exec(line)
    if (rep) { const sx = rep[2] ? conv(rep[2]) : 0, sy = rep[3] ? conv(rep[3]) : 0; if (holes.length + +rep[1] > READ_LIMITS.holes) throw new Error(TOO_MANY); for (let k = 0; k < +rep[1]; k++) { x += sx; y += sy; holes.push({ x, y: -y, d: dia() }) } continue }
    if (/^(X[+-]?[\d.]+)?(Y[+-]?[\d.]+)?$/.test(line)) { const p = point(line), d = dia(); if (d > 0) holes.push({ x: p.x, y: p.y, d }); continue }
    if (!/^(FMAT|ICI|VER|DETECT|ATC|G93|M0[1-9]|G40|G41|G42)/.test(line)) strange(line)
  }
  mark()
  if (!named && holes.length) strange('keine Einheit genannt (METRIC oder INCH)')
  return { holes, attrs, unknown, end }
}
