// Welche Controller sitzen auf der Platine, und für welchen ist eine Firmware gemeint? Dieselbe Erkennung wie in circuit/build.ts.
import type { Board, Footprint } from '../model'
import { brettOf } from '../circuit/gpio'
import { isNotFitted } from '../circuit/values'
import { isPin } from '../model'
import type { PkgInfo } from '../packages'
import { resolvePart, type PartLibrary } from '../parts/resolve'
import { taktVon, type Ziel } from './dateien'
import { istZusatz, targetOf } from './target'

export function controllerListe(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary): Footprint[] {
  return board.footprints.filter(f => { const pk = pkgs.get(f.ref); if (!f.ref || !pk || f.noBody || f.dnp || isNotFitted(f.value) || f.pads.filter(isPin).length < 4) return false; const c = resolvePart(f, pk, lib).data?.cls; return (c === 'mcu' || c === 'module') && !istZusatz(f.value) || !c && !!brettOf(board, f) })
}
/** Angaben zum Controller, die eine Firmware braucht. takt: von Hand eingetragener Takt in Hz */
export function zielVon(board: Board, f: Footprint, takt?: number): Ziel {
  const target = targetOf(f.value)
  return { name: f.value, target, takt: takt ? { hz: takt, von: 'von Hand eingetragen' } : taktVon(board, f, target) }
}
