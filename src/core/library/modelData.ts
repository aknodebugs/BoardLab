// 3D-Modelldateien auspacken. Platinendateien und Bibliotheken packen sie verschieden: KiCad bettet Zstandard ein, Altium
// und BoardLab zlib, .stpz ist gzip. Erkannt wird das am Dateianfang – nie daran, woher die Daten kommen. Ansicht,
// STEP-Export und Gehäuse lesen Modelle nur über diese eine Stelle.
import { Inflate } from 'pako'
import { unzstd } from '../zstd'

/** So groß darf eine Modelldatei ausgepackt höchstens sein (Schutz vor beschädigten oder böswillig gepackten Dateien) */
export const MODEL_MAX = 256 * 1024 * 1024

export type Packing = 'zstd' | 'zlib' | 'gzip'
/** Womit sind die Daten gepackt? undefined = gar nicht */
export function packingOf(d: Uint8Array): Packing | undefined {
  if (d[0] === 0x28 && d[1] === 0xb5 && d[2] === 0x2f && d[3] === 0xfd) return 'zstd'
  if (d[0] === 0x1f && d[1] === 0x8b) return 'gzip'
  // zlib hat keine feste Kennung: Verfahren 8, Fenster bis 32 kB, und die beiden Kopfbytes sind durch 31 teilbar
  if (d.length > 2 && (d[0] & 15) === 8 && d[0] >> 4 < 8 && (d[0] * 256 + d[1]) % 31 === 0) return 'zlib'
  return undefined
}

function inflateMax(d: Uint8Array, max: number): Uint8Array {
  const parts: Uint8Array[] = []
  let size = 0
  const inf = new Inflate({ chunkSize: 1 << 18 })
  inf.onData = c => { const b = c as Uint8Array; if ((size += b.length) > max) throw new Error('Die 3D-Modelldatei ist ausgepackt zu groß.'); parts.push(b) }
  if (!inf.push(d, true) || inf.err) throw new Error('Die gepackte 3D-Modelldatei ist beschädigt.')
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** Modelldatei auspacken; ungepackte Daten kommen unverändert zurück. Eine eingebettete .stpz ist zweimal gepackt. */
export function unpackModel(d: Uint8Array, max = MODEL_MAX): Uint8Array {
  let b = d
  for (let k = 0; k < 3; k++) {
    const p = packingOf(b)
    if (!p) break
    b = p === 'zstd' ? unzstd(b, max) : inflateMax(b, max)
  }
  return b
}

const head = (d: Uint8Array) => { let s = ''; for (let i = 0; i < Math.min(d.length, 200); i++) s += String.fromCharCode(d[i]); return s.replace(/^\u00ef\u00bb\u00bf/, '').trimStart() }
/** STEP-Datei (ausgepackt)? Der Kopf ist genormt; Kommentare davor sind erlaubt. */
export const isStep = (d: Uint8Array) => /^(\/\*[\s\S]*?\*\/\s*)*ISO-10303-21/i.test(head(d))
/** VRML (.wrl), das alte Ansichtsformat von KiCad – enthält nur Flächen für die Anzeige, keinen Körper */
export const isVrml = (d: Uint8Array) => /^#(VRML|X3D)/i.test(head(d))

/** STEP-Text eines Modells (für den Export), ein Zeichen je Byte; wirft, wenn es keine STEP-Datei ist. */
export function stepText(d: Uint8Array): string {
  const b = unpackModel(d)
  if (!isStep(b)) throw new Error('Die Datei ist kein STEP-Modell.')
  // nicht über TextDecoder('latin1'): Der liest Windows-1252 und verfälschte beim Zurückschreiben die Bytes 80–9F (Namen in UTF-8)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return s
}
