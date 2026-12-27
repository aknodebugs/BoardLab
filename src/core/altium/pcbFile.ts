// Altium .PcbDoc: OLE-Container und seine Datenströme. Zwei Arten von Strömen: Eigenschaften als Text
// („|NAME=…|WERT=…") und binäre Datensätze (Typ-Byte und Teilstücke mit Längenangabe).
// Die Textfassung („PCB ASCII File", auch EasyEDA exportiert so) hat je Objekt eine Zeile „|RECORD=Track|…"; sie wird
// über dieselben Stromnamen angeboten.
import { realOf } from '../import/number'
import * as CFB from 'cfb'

export type Props = Record<string, string>
/** Typen der binären Datensätze */
export const REC = { ARC: 1, PAD: 2, VIA: 3, TRACK: 4, TEXT: 5, FILL: 6, REGION: 11, BODY: 12 }
export type Part = { o: number; len: number }

const win = new TextDecoder('windows-1252')
/** Text bis zum ersten Nullbyte */
export function text1252(b: Uint8Array, o: number, len: number): string {
  let e = o; const end = Math.min(o + len, b.length)
  while (e < end && b[e] !== 0) e++
  return win.decode(b.subarray(o, e))
}
/** Eigenschaften eines Satzes. „UNICODE__NAME=30005,23481" enthält den Wert von NAME als Zeichennummern und geht vor. */
export function parseProps(s: string): Props {
  const p: Props = {}, uni: Props = {}
  for (const kv of s.split('|')) {
    const i = kv.indexOf('='); if (i <= 0) continue
    const k = kv.slice(0, i).trim().toUpperCase(), v = kv.slice(i + 1).replace(/\0+$/, '')
    if (k.startsWith('UNICODE__')) uni[k.slice(9)] = v.split(',').map(Number).filter(n => n > 0 && n <= 0xffff).map(n => String.fromCharCode(n)).join('')
    else p[k] = v
  }
  return Object.assign(p, uni)
}
/** "123.4mil" / "1.5mm" → mm */
export function unit(v: string | undefined, d = 0): number {
  if (!v) return d
  const n = realOf(parseFloat(v), d)
  if (Number.isNaN(parseFloat(v))) return d
  return /mm\s*$/i.test(v) ? n : n * 0.0254
}
export const num = (v: string | undefined, d = 0) => realOf(parseFloat(v ?? ''), d)
export const truthy = (v: string | undefined, d = false) => v === undefined ? d : /^(TRUE|T|1)$/i.test(v.trim())

export interface PcbFile {
  /** Textfassung: Es gibt nur Sätze mit Eigenschaften, keine binären */
  ascii: boolean
  /** Datenstrom <dir>/Data */
  stream(dir: string): Uint8Array | undefined
  /** Eingebettete Datei unter Models/<k> */
  model(k: number): Uint8Array | undefined
  /** Sätze mit Eigenschaften; skip = Bytes vor jeder Längenangabe (Regeln: 2) */
  props(dir: string, skip?: number): Props[]
  /** Binäre Sätze mit ihren Teilstücken */
  records(dir: string, cb: (type: number, subs: Part[], b: Uint8Array, dv: DataView) => void): void
  /** Textfassung: Die letzte Zeile hört mittendrin auf */
  cut?: boolean
}

/** Beginnt die Datei wie die Textfassung einer Altium-Platine? */
export const isAltiumAscii = (b: Uint8Array): boolean => /^\uFEFF?\s*\|RECORD=Board\b/i.test(new TextDecoder().decode(b.subarray(0, 64)))
/** Satzart der Textfassung → Name des Stroms in der Binärdatei */
const STREAM: Record<string, string> = { component: 'components6', componentbody: 'componentbodies6', class: 'classes6', via: 'vias6', text: 'texts6', differentialpair: 'differentialpairs6' }

/**
 * Endet die Textfassung mitten in einer Zeile? Altium schließt jede Zeile ab. Fehlt das Zeilenende am Schluss, gilt der letzte
 * Satz als abgebrochen, wenn er mitten in einem Namen oder Wert aufhört oder ihm Angaben fehlen, die alle Sätze seiner Art haben. Netz,
 * Bauteil und Fläche fehlen auch in vollständigen Sätzen (einzelnes Pad) und zählen dabei nicht; Regeln tragen ohnehin je Art andere.
 */
function cutLine(lines: string[]): boolean {
  const last = lines[lines.length - 1]; if (!last.trim()) return false
  const kind = (l: string) => /^\W*RECORD=([^|]*)/i.exec(l)?.[1].toUpperCase(), k = kind(last), end = last.slice(last.lastIndexOf('|') + 1), i = end.indexOf('=')
  if (!k || i < 0 || /^\W*RECORD=/i.test(end)) return true
  const p = parseProps(last), key = end.slice(0, i).trim().toUpperCase(), v = end.slice(i + 1), like = lines.slice(0, -1).filter(l => kind(l) === k).map(parseProps)
  if (!like.length) return !v || /\dmi?$|\.$|^(T|TR|TRU|F|FA|FAL|FALS)$/.test(v)
  return k !== 'RULE' && Object.keys(like[0]).some(x => !(x in p) && !/^(NET|COMPONENT|POLYGON)$/.test(x) && like.every(q => x in q)) || [/mil$/i, /^(TRUE|FALSE)$/i].some(re => !re.test(v) && like.some(q => key in q) && like.every(q => !(key in q) || re.test(q[key])))
}

function openText(bytes: Uint8Array): PcbFile {
  const by = new Map<string, Props[]>(), lines = win.decode(bytes).split(/\r?\n/)
  const cut = cutLine(lines)
  if (cut) lines.pop()
  for (const line of lines) {
    if (!line.includes('|')) continue
    const p = parseProps(line), k = (p.RECORD ?? '').toLowerCase(); if (!k) continue
    const s = STREAM[k] ?? k + 's6', name = k === 'board' ? 'board6' : s
    if (!by.has(name)) by.set(name, []); by.get(name)!.push(p)
  }
  return { ascii: true, cut, stream: () => undefined, model: () => undefined, props: dir => by.get(dir.toLowerCase()) ?? [], records: () => {} }
}

export function openPcbFile(bytes: Uint8Array): PcbFile {
  if (isAltiumAscii(bytes)) return openText(bytes)
  let cfb: CFB.CFB$Container
  try { cfb = CFB.read(bytes, { type: 'array' }) } catch { throw new Error('Die Datei ist keine lesbare Altium-PcbDoc (OLE-Container beschädigt).') }
  const paths = new Map<string, number>()
  cfb.FullPaths.forEach((p, i) => paths.set(p.toLowerCase().split('/').filter(Boolean).slice(-2).join('/'), i))
  const get = (key: string): Uint8Array | undefined => {
    const i = paths.get(key), c = i !== undefined ? cfb.FileIndex[i].content as unknown as Uint8Array | number[] | undefined : undefined
    return c ? (c instanceof Uint8Array ? c : Uint8Array.from(c)) : undefined
  }
  const stream = (dir: string) => get(`${dir.toLowerCase()}/data`)
  return {
    ascii: false, stream, model: k => get(`models/${k}`),
    props(dir, skip = 0) {
      const b = stream(dir), out: Props[] = []; if (!b) return out
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
      let o = 0
      while (o + skip + 4 <= b.length) {
        const len = dv.getUint32(o + skip, true) & 0xffffff; o += skip + 4
        if (len <= 0 || o + len > b.length) break
        out.push(parseProps(text1252(b, o, len))); o += len
      }
      return out
    },
    records(dir, cb) {
      const b = stream(dir); if (!b) return
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
      let o = 0
      while (o < b.length) {
        const type = b[o++], count = type === REC.PAD ? 6 : type === REC.TEXT ? 2 : 1, subs: Part[] = []
        for (let k = 0; k < count; k++) {
          if (o + 4 > b.length) return
          const len = dv.getUint32(o, true); o += 4
          if (o + len > b.length) return
          subs.push({ o, len }); o += len
        }
        cb(type, subs, b, dv)
      }
    }
  }
}
