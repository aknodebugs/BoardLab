// EAGLE-Texte auf der Platine. Gefertigt wird immer die eigene Strichschrift des Programms, auch wenn am Bildschirm eine
// andere Schrift eingestellt ist. „size" ist die Höhe samt Strichbreite, „ratio" die Strichbreite in Prozent davon.
import type { TextItem, Vec2 } from '../model'
import { textStrokes } from '../export/strokeFont'
import { add, rotate } from '../geom'
import { clamp, norm, num, r4, type Rot } from './brdFile'
import type { XmlNode } from './xml'

/**
 * Breite eines Zeichens der EAGLE-Strichschrift in Vierzehnteln der Schrifthöhe (Mittellinie), an Zeichnungen und Fotos
 * gemessen. Zwischen zwei Zeichen bleiben 4/14 frei, dazu kommt eine Strichbreite: Fette Schrift läuft weiter als dünne.
 */
const glyph = (ch: string) => /[ijltI!|.,:;'`()[\]{}]/.test(ch) ? 4 : ch === '1' ? 5 : /\d/.test(ch) ? 7 : /\p{Ll}/u.test(ch) ? 9 : 8
/** Länge der längsten Zeile zwischen den Mittellinien der äußersten Striche (auf etwa 3 % genau) */
const runLength = (text: string, size: number, stroke: number) => Math.max(...text.replace(/~\{([^}]*)\}/g, '$1').split('\n').map(row => [...row].reduce((s, ch) => s + (glyph(ch) + 4) / 14 * size + stroke, 0) - 4 / 14 * size - stroke))
/** Ausdehnung des gezeichneten Texts in Leserichtung (Mittellinien); undefined ohne Striche */
const extent = (t: TextItem): [number, number] | undefined => { const x = textStrokes(t).lines.flat().map(p => p.x); return x.length ? [Math.min(...x), Math.max(...x)] : undefined }

/** Zusammengesetzte Drehung: Bauteil (Winkel, Unterseite) und Text darin – beides Angaben wie in der Datei */
export const joinRot = (part: Rot, t: Rot): Rot => ({ a: norm(t.m ? t.a - part.a : t.a + part.a), m: part.m !== t.m, s: part.s || t.s })

/** Überstrichener Text: „!RST!/NMI" → Auszeichnung der eigenen Strichschrift „~{RST}/NMI" */
export function overline(s: string): string {
  if (!s.includes('!')) return s
  return s.split('\n').map(row => {
    let out = '', bar = -1
    for (let i = 0; i < row.length; i++) {
      const c = row[i], next = row[i + 1]
      if (c === '\\' && (next === '!' || next === ',')) { out += next; i++; continue }
      if (bar >= 0 && (c === '!' || c === ',')) { out = out.slice(0, bar) + mark(out.slice(bar)) + (c === ',' ? ',' : ''); bar = -1; continue }
      // kein Überstrich am Ende und vor Leerzeichen, Anführungszeichen, schließender Klammer oder noch einem Ausrufezeichen
      if (c === '!' && next !== undefined && !/[\s!"')\]}]/.test(next)) { bar = out.length; continue }
      out += c
    }
    return bar >= 0 ? out.slice(0, bar) + mark(out.slice(bar)) : out
  }).join('\n')
}
const mark = (t: string) => !t || t.includes('}') ? t : `~{${t}}`

/**
 * Text an seiner Stelle auf der Platine. at: Anker in Platinenkoordinaten, rot: Drehung samt der des Bauteils.
 * Ohne S-Marke dreht EAGLE jeden Text so, dass er von unten oder von rechts lesbar bleibt; der Anker wechselt dabei die Ecke.
 */
export function placeText(n: XmlNode, text: string, layer: string, at: Vec2, rot: Rot, down: boolean): TextItem | undefined {
  const full = num(n.a.size), row = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  if (!(full > 0.02) || !row.trim()) return undefined
  const align = n.a.align ?? 'bottom-left', E = 1e-3
  let h: 'left' | 'center' | 'right' = /left/.test(align) ? 'left' : /right/.test(align) ? 'right' : 'center', v: 'bottom' | 'middle' | 'top' = /^bottom/.test(align) ? 'bottom' : /^top/.test(align) ? 'top' : 'middle', a = rot.a
  if (!rot.s && (down ? a > 90 - E && a < 270 - E : a > 90 + E && a < 270 + E)) {
    a = norm(a + 180); h = h === 'left' ? 'right' : h === 'right' ? 'left' : h; v = v === 'bottom' ? 'top' : v === 'top' ? 'bottom' : v
  }
  const thickness = full * Math.min(31, Math.max(0, num(n.a.ratio, 8))) / 100, size = Math.max(0.05, full - thickness), turn = norm(rot.m ? -a : a)
  const t: TextItem = {
    layer, text: overline(row), at: { x: 0, y: 0 }, rot: 0, size: r4(size), thickness: r4(thickness), mirror: false, justify: h, vAlign: v, wscale: 1,
    ...(row.includes('\n') ? { pitch: r4(full * (1 + num(n.a.distance, 50) / 100) / size) } : {})
  }
  // eigene Strichschrift auf die Länge der von EAGLE ziehen; ein einzelnes Zeichen behält seine Form
  const own = extent(t); if (own && row.length > 1 && own[1] - own[0] > size / 10) t.wscale = r4(clamp(runLength(t.text, size, thickness) / (own[1] - own[0]), 0.7, 1.6))
  // Die gezeichnete Schrift beginnt genau am Anker, ohne Vorbreite; die Strichbreite zählt zur Höhe
  const [x0, x1] = extent(t) ?? [0, 0]
  const du = h === 'left' ? thickness / 2 - x0 : h === 'right' ? -thickness / 2 - x1 : -(x0 + x1) / 2, dv = v === 'bottom' ? thickness / 2 : v === 'top' ? -thickness / 2 : 0
  return { ...t, at: add(at, rotate({ x: rot.m ? -du : du, y: -dv }, turn)), rot: turn, mirror: rot.m }
}

/** Platzhalter wie „>NAME": Wert, „>NAME=" Name und Wert, „>NAME~" nur der Name. Unbekannte bleiben stehen, wie sie sind. */
export function fillText(raw: string, value: (name: string) => string | undefined): string {
  const m = /^\s*>\s*([^\s=~!]+)([=~!]?)\s*$/.exec(raw); if (!m) return raw
  const v = value(m[1]); if (v === undefined) return raw
  return m[2] === '=' ? `${m[1]} = ${v}` : m[2] === '~' ? m[1] : m[2] === '!' ? '' : v
}
