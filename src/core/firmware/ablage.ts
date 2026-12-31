// Was sich BoardLab zur Firmware einer Platine merkt: Quelltext, eine fertige Datei, was davon gerechnet wird. Der Eintrag liegt auf diesem
// Rechner (renderer/src/boardInputs.ts); in die Projektdatei kommt er nur, wenn der Nutzer es anschaltet – im Quelltext stehen oft
// Zugangsdaten. Ältere Einträge kennen nur src und on.
import { deflateSync, Inflate } from 'fflate'

export interface Fertig { name: string; /** Inhalt der Datei, gepackt und als Base64 */ daten: string }
export interface Ablage {
  src: string; on: boolean
  /** Name der Datei, aus der der Quelltext stammt */
  name?: string
  datei?: Fertig
  /** Mit arduino-cli aus dem Quelltext übersetzt; kennung: aus welchem Text, für welchen Chip und Takt */
  bau?: Fertig & { kennung: string; womit: string }
  /** eingebauter Übersetzer, arduino-cli oder die fertige Datei */
  nutze: 'quelltext' | 'arduino' | 'datei'
  /** von Hand eingetragener Takt in Hz */
  takt?: number
  /** mit dem Projekt speichern */
  mit?: true
}
export const LEER: Ablage = { src: '', on: false, nutze: 'quelltext' }
/** Zeichen, die ein Eintrag höchstens hat (boardInputs.ts nimmt keine längeren an); entpackt höchstens so viele Byte */
const TEXT_MAX = 1.9e6, BYTES_MAX = 24 * 2 ** 20

const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s) }
export const packe = (name: string, bytes: Uint8Array): Fertig => ({ name, daten: b64(deflateSync(bytes, { level: 9 })) })
/** Inhalt der gemerkten Datei; undefined, wenn der Eintrag beschädigt ist. Er kann aus einem fremden Projekt kommen, darum die Grenze */
export function auspacken(f: Fertig): Uint8Array | undefined {
  try {
    const roh = Uint8Array.from(atob(f.daten), c => c.charCodeAt(0)), teile: Uint8Array[] = []; let n = 0, zu = false
    const i = new Inflate((d, ende) => { n += d.length; if (n > BYTES_MAX) throw new Error('zu groß'); teile.push(d); zu ||= ende })
    for (let o = 0; o < roh.length; o += 65536) i.push(roh.subarray(o, o + 65536), o + 65536 >= roh.length)
    if (!zu) return undefined
    const out = new Uint8Array(n); let o = 0; for (const t of teile) { out.set(t, o); o += t.length } return out
  } catch { return undefined }
}

const text = (x: unknown, max = 300): string | undefined => typeof x === 'string' && x.length <= max ? x : undefined
const fertig = (x: unknown): Fertig | undefined => { const f = x as Fertig | undefined, name = text(f?.name), daten = text(f?.daten, TEXT_MAX); return name !== undefined && daten ? { name, daten } : undefined }
/** Gemerkten Eintrag lesen; Unbekanntes fällt weg */
export function liesAblage(t: string | undefined): Ablage {
  let x: Record<string, unknown>; try { x = JSON.parse(t ?? '') as Record<string, unknown> } catch { return LEER }
  if (!x || typeof x !== 'object') return LEER
  const datei = fertig(x.datei), b = x.bau as Record<string, unknown> | undefined, bau = fertig(b), kennung = text(b?.kennung), womit = text(b?.womit), takt = x.takt
  const nutze = x.nutze === 'datei' && datei ? 'datei' : x.nutze === 'arduino' ? 'arduino' : 'quelltext'
  return { src: text(x.src, TEXT_MAX) ?? '', on: x.on === true, nutze, ...(text(x.name) ? { name: text(x.name) } : {}), ...(datei ? { datei } : {}), ...(bau && kennung && womit ? { bau: { ...bau, kennung, womit } } : {}), ...(typeof takt === 'number' && takt >= 1000 && takt <= 300e6 ? { takt } : {}), ...(x.mit === true ? { mit: true as const } : {}) }
}
/** Eintrag zum Merken. Zu große fertige Dateien bleiben draußen: lieber den Sketch behalten als gar nichts */
export function schreibeAblage(a: Ablage): { text: string; ohne?: string } {
  const voll = JSON.stringify(a); if (voll.length <= TEXT_MAX) return { text: voll }
  const { bau: _, ...b } = a, ohneBau = JSON.stringify(b); if (ohneBau.length <= TEXT_MAX) return { text: ohneBau }
  const { datei, ...c } = b; return { text: JSON.stringify({ ...c, nutze: 'quelltext' }), ohne: datei?.name }
}
/** Steht im Eintrag etwas, das der Nutzer eingegeben hat? */
export const hatInhalt = (a: Ablage) => !!a.src.trim() || !!a.datei
/** Kennung eines Übersetzungsauftrags: ändert sich der Text, der Chip oder der Takt, ist das Ergebnis veraltet */
export function kennung(src: string, chip: string, takt: number): string { let h = 5381, g = 52711; for (let i = 0; i < src.length; i++) { const c = src.charCodeAt(i); h = Math.imul(h, 33) ^ c; g = Math.imul(g, 31) + c | 0 } return `${chip}|${takt}|${src.length}|${(h >>> 0).toString(36)}${(g >>> 0).toString(36)}` }
