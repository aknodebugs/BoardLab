// Strichbreite im Bestückungsdruck: Bauformen aus Bibliotheken haben oft 0,12 mm, Fertiger verlangen 0,15 mm.
import type { Board, Graphic, TextItem } from '../model'
import { fabOf, rulesOf } from '../rules'

/** Schmalster Strich, den der eingestellte Fertiger druckt (mm) */
export const silkMin = (b: Board): number => fabOf(rulesOf(b), b).silkWidth
const SILK = /\.SilkS$/
const thinLine = (g: Graphic, min: number) => SILK.test(g.layer) && !g.logo && !((g.shape.t === 'circle' || g.shape.t === 'poly') && g.shape.fill) && g.shape.w > 0 && g.shape.w < min - 1e-9
const thinText = (t: TextItem, min: number) => SILK.test(t.layer) && !!t.text.trim() && t.thickness > 0 && t.thickness < min - 1e-9
/** Linien und Schriften, die der Fertiger so nicht sauber druckt */
export function thinSilk(b: Board): number {
  const min = silkMin(b), of = (o: Pick<Board, 'graphics' | 'texts'>) => o.graphics.filter(g => thinLine(g, min)).length + o.texts.filter(t => thinText(t, min)).length
  return b.footprints.reduce((n, f) => n + of(f), of(b))
}
/** Zu dünner Druck beim Ausgeben der Fertigungsdaten: own = in den Dateien verbreitert, sonst unverändert ausgegeben */
export interface SilkOut { n: number; min: number; own: boolean }
export const silkOut = (b: Board): SilkOut | undefined => { const n = thinSilk(b); return n ? { n, min: silkMin(b), own: ownSilk(b) } : undefined }
export function silkNote({ n, min, own }: SilkOut): string {
  const what = `${n} ${n === 1 ? 'Linie oder Schrift' : 'Linien und Schriften'} im Bestückungsdruck ${n === 1 ? 'ist' : 'sind'} dünner als ${min.toFixed(2).replace('.', ',')} mm`
  return own ? `${what}. In den Fertigungsdaten stehen sie in dieser Breite, das Projekt ist unverändert; „Druck auf Pads aufräumen" übernimmt es dort.` : `${what}. Die Platine stammt aus einem anderen Programm, darum gehen sie unverändert hinaus und können unsauber gedruckt werden.`
}
/** Platinen aus anderen Programmen behalten ihren Druck, dort wird nur gemeldet */
export const ownSilk = (b: Pick<Board, 'source'>): boolean => b.source === 'boardlab'
/** Zeichnungen und Schriften auf die kleinste druckbare Strichbreite bringen. Gefüllte Formen und Logos bleiben */
export function printableSilk(b: Board): Board { return widen(b, false) }
/** Druck, wie er in die Fertigungsdaten geht: auf eigenen Platinen in druckbarer Breite, auch wo die Zeichnung keine nennt und am Rand gefüllter Zeichen (sonst beanstandet der Fertiger die dünne Blende) */
export const fabSilk = (b: Board): Board => ownSilk(b) ? widen(b, true) : b
function widen(b: Board, bare: boolean): Board {
  const min = silkMin(b), thin = (g: Graphic) => thinLine(g, min) || bare && SILK.test(g.layer) && !g.logo && (g.shape.t === 'poly' && g.shape.fill ? g.shape.w > 0 && g.shape.w < min - 1e-9 : !(g.shape.w > 0) && !(g.shape.t === 'circle' && g.shape.fill)), wide = (l: Graphic[]) => l.some(thin) ? l.map(g => thin(g) ? { ...g, shape: { ...g.shape, w: min } } : g) : l, bold = (l: TextItem[]) => l.some(t => thinText(t, min)) ? l.map(t => thinText(t, min) ? { ...t, thickness: min } : t) : l
  const footprints = b.footprints.map(f => { const graphics = wide(f.graphics), localGraphics = wide(f.localGraphics), texts = bold(f.texts); return graphics === f.graphics && localGraphics === f.localGraphics && texts === f.texts ? f : { ...f, graphics, localGraphics, texts } })
  const graphics = wide(b.graphics), texts = bold(b.texts)
  return graphics !== b.graphics || texts !== b.texts || footprints.some((f, i) => f !== b.footprints[i]) ? { ...b, graphics, texts, footprints } : b
}
