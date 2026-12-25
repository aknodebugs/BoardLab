// 3D-Modelle in KiCad-Dateien: Lage auf der Platine und eingebettete Dateien (seit KiCad 9).
import type { Footprint, Model3D, ModelRef } from '../model'
import { add, rotate, sideView } from '../geom'
import { child, children, num, str, type SExpr } from '../sexpr'
import { flag } from './pcbShapes'

/** Lage eines 3D-Modells auf der Platine. KiCad: Versatz in mm mit y nach oben, Drehwinkel mit umgekehrtem Vorzeichen */
export const kicadPlace = (f: Pick<Footprint, 'at' | 'rot' | 'side' | 'ref'>, m: ModelRef): Omit<Model3D, 'key' | 'name'> => ({
  at: add(rotate(sideView(f, { x: m.offset[0], y: -m.offset[1] }), f.rot), f.at), rot: f.rot,
  rx: -m.rotate[0], ry: -m.rotate[1], rz: -m.rotate[2], dz: m.offset[2], side: f.side, ref: f.ref
})

export function readModels(e: SExpr[]): ModelRef[] {
  return children(e, 'model').map(m => {
    const v3 = (n: string, d: number, k = 1): [number, number, number] | undefined => { const x = child(child(m, n) ?? [], 'xyz'); return x && [num(x[1], d) * k, num(x[2], d) * k, num(x[3], d) * k] }
    // bis KiCad 4 hieß der Versatz „at" und zählte in Zoll
    return { path: str(m[1]), offset: v3('offset', 0) ?? v3('at', 0, 25.4) ?? [0, 0, 0], scale: v3('scale', 1) ?? [1, 1, 1], rotate: v3('rotate', 0) ?? [0, 0, 0], ...(flag(m, 'hide', 2) ? { hide: true } : {}) }
  })
}

export const EMBED = 'kicad-embed://'
/** Prüfsummen der eingebetteten Dateien: Name → Text, wie KiCad ihn schreibt */
export const embeddedSums = (e: SExpr[] | undefined): Map<string, string> =>
  new Map(children(child(e ?? [], 'embedded_files') ?? [], 'file').map((f): [string, string] => [str(child(f, 'name')?.[1]), str(child(f, 'checksum')?.[1])]).filter(([n, s]) => n && s))
/** Eingebettete Dateien: Name → Zstandard-Daten (Base64 zwischen senkrechten Strichen, über mehrere Zeilen) */
export function embeddedFiles(e: SExpr[] | undefined): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>()
  for (const f of children(child(e ?? [], 'embedded_files') ?? [], 'file')) {
    const name = str(child(f, 'name')?.[1]), d = child(f, 'data')
    if (!name || !d) continue
    const b64 = d.slice(1).filter((v): v is string => typeof v === 'string').join('').replace(/\|/g, '')
    try { const raw = atob(b64), b = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) b[i] = raw.charCodeAt(i); if (b.length) out.set(name, b) } catch { /* beschädigt: ohne Modell weiter */ }
  }
  return out
}
