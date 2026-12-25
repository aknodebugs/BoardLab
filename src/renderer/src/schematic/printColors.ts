// Farben fürs Papier: immer die hellen Farben der Palette, auch wenn die Anwendung dunkel eingestellt ist
import { LIGHT } from '../palette'
import type { Ink } from './scene'
export type LightPalette = Record<Ink, string>
export const PAPER: LightPalette = { ...(LIGHT.sch as unknown as Record<Exclude<Ink, 'open'>, string>), open: LIGHT.sch.issueWarn }
