// BoardLab-Projektdatei (.boardlab): die Platine im eigenen Modell als JSON – damit Änderungen aus dem
// Layout-Editor gespeichert und wieder geöffnet werden können. Binärdaten (eingebettete STEP-Modelle) stehen als Base64 darin.
import type { Board } from '../model'

export const PROJECT_EXT = 'boardlab'
const VERSION = 1

function toB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s), out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function saveProject(board: Board): string {
  return JSON.stringify({ boardlab: VERSION, board }, (_k, v) => v instanceof Uint8Array ? { $u8: toB64(v) } : v)
}
export const isProject = (head: string) => /^﻿?\s*\{\s*"boardlab"\s*:/.test(head)

export function loadProject(text: string): Board {
  let doc: { boardlab?: number; board?: Board }
  try { doc = JSON.parse(text.replace(/^﻿/, ''), (_k, v) => v && typeof v === 'object' && typeof v.$u8 === 'string' ? fromB64(v.$u8) : v) }
  catch { throw new Error('Die Projektdatei ist beschädigt und lässt sich nicht lesen.') }
  if (!doc.boardlab || !doc.board) throw new Error('Das ist keine BoardLab-Projektdatei.')
  if (doc.boardlab > VERSION) throw new Error('Diese Projektdatei stammt aus einer neueren BoardLab-Version.')
  const b = doc.board
  for (const k of ['copperLayers', 'tracks', 'vias', 'zones', 'footprints', 'nets', 'outline'] as const) if (!Array.isArray(b[k])) throw new Error(`Die Projektdatei ist unvollständig (${k} fehlt).`)
  return b
}
