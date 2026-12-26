// Aufdruck an Anschlüssen: Welches Wort gehört zu welchem Pad – und steht es auch an ihm? Ein falsch zugeordneter Aufdruck ist schlimmer als keiner.
import type { Board, Footprint, TextItem, Vec2 } from '../model'
import { padOutline } from '../geom'
import { GND_RE } from '../netNames'
import { textBox } from '../edit/labels'
import { isConnector } from './place'

const bare = (n: string) => n.replace(/^\//, '')
const KEYS = 'start|stopp?|auf|ab|zu|hoch|runter|ein|aus|an|plus|minus|links|rechts|tara|modus|mode|menü|menu|ok|enter|zurück|weiter|quittieren|quittierung|umschalten|test|reset|licht|heller|dunkler|vor|pause'
const LIST = `((?:${KEYS})(?:(?:\\s*,\\s*|\\s*/\\s*|\\s+und\\s+|\\s+oder\\s+|-?\\s+)(?:${KEYS}))*)`
/** Was auf den n Bedientastern steht: die Wörter aus dem Wunsch („Start und Stopp Taster", „ein Taster für Tara"), wenn es genau n sind – sonst T1, T2 … */
export function buttonWords(wish: string, n: number): string[] {
  const t = wish.toLowerCase(), words = [new RegExp(`(?<!\\p{L})${LIST}\\s*-?\\s*taste[rn]?(?!\\p{L})`, 'u'), new RegExp(`taste[rn]?\\s*(?:für|zum|zur|:|\\()\\s*(?:das\\s+|die\\s+|den\\s+)?${LIST}(?!\\p{L})`, 'u')].map(re => [...new Set((re.exec(t)?.[1] ?? '').match(new RegExp(`(?<!\\p{L})(?:${KEYS})(?!\\p{L})`, 'gu')) ?? [])])
    // „ein Taster", „an Taster": allein ist das kein Name
    .find(l => l.length === n && !(n === 1 && /^(?:ein|an|aus|auf|ab|zu|vor)$/.test(l[0]))) ?? []
  return Array.from({ length: n }, (_, i) => words.length ? words[i].replace(/^stop$/, 'stopp').replace(/^quittierung$/, 'quittieren').toUpperCase() : `T${i + 1}`)
}
/** Wort an einem Taster: Neustart, Programmieren oder seine Aufgabe (steht im Wert „Taster START") */
export function keyWord(b: Board, f: Footprint): string {
  if (!/^SW\d/.test(f.ref)) return ''
  const n = f.pads.map(p => bare(b.nets[p.net] ?? ''))
  if (n.some(x => /(^|_)(EN|N?RST|RESET|RUN)$/.test(x))) return 'RESET'
  if (n.some(x => /(^|_)(BOOT0?|IO0|BOOTSEL)$/.test(x))) return 'BOOT'
  return /^Taster (\S.*)$/.exec(f.value)?.[1] ?? /(?:^|_)BTN(\d+)$/.exec(n.find(x => /(?:^|_)BTN\d+$/.test(x)) ?? '')?.[1]?.replace(/^/, 'T') ?? ''
}

export interface PadWord { ref: string; num: string; word: string; pts: Vec2[]; thru: boolean; side: 'top' | 'bottom' }
/** Alle Pads, an denen man einen Aufdruck lesen kann (Stecker, Taster, Prüfpunkte), mit dem Wort, das dort stehen müsste */
export function padWords(b: Board, word: (net: number) => string): PadWord[] {
  return b.footprints.flatMap(f => {
    const key = keyWord(b, f); if (!key && f.role !== 'test' && (!isConnector(f) || /USB|^Module:|RaspberryPi|Connector_Card/i.test(f.lib + (f.props.FootprintId ?? '')))) return []
    return f.pads.filter(p => p.type !== 'np_thru').map(p => ({ ref: f.ref, num: p.num, word: key && !GND_RE.test(bare(b.nets[p.net] ?? '')) ? key : key ? '' : word(p.net), pts: padOutline(p), thru: p.type === 'thru', side: f.side }))
      .filter(p => p.word || !key)
  })
}
type Rect = { minX: number; minY: number; maxX: number; maxY: number }
/** Pad, an dem man den Aufdruck liest: das nächste auf dieser Seite (bei gleichem Abstand gilt das passende) */
export function readAt(words: readonly PadWord[], t: TextItem): PadWord | undefined {
  const x: Rect = textBox(t), side = t.layer.startsWith('F') ? 'top' : 'bottom'; let best: PadWord | undefined, d = Infinity
  for (const w of words) {
    if (!w.thru && w.side !== side) continue
    const xs = w.pts.map(p => p.x), ys = w.pts.map(p => p.y), e = Math.hypot(Math.max(0, Math.min(...xs) - x.maxX, x.minX - Math.max(...xs)), Math.max(0, Math.min(...ys) - x.maxY, x.minY - Math.max(...ys)))
    if (e < d - 0.05 || Math.abs(e - d) <= 0.05 && w.word === t.text && best?.word !== t.text) { d = Math.min(d, e); best = w }
  }
  return best
}
/** So sehen die Wörter an Klemmen und Steckern aus (pinText in finish.ts) */
const LABEL = /^(?:AUS\d+[+-]|M\d+[AB+-]|E\d+|E\+|\+\d+(?:,\d+)?V|\d+(?:,\d+)?-\d+(?:,\d+)?V|GND|COM|NO|NC|CAN[HL]|VIN|VMOT|BAT[+-]|DATA\d*|PWM|TACHO|ANA\d+|NTC\d+|MOT\d+ [AB][12]|NOT-AUS)$/
/** Selbst gesetzte Aufdrucke, die an einem fremden Anschluss stehen */
export function misread(b: Board, word: (net: number) => string): string[] {
  const words = padWords(b, word), known = new Set(words.map(w => w.word))
  // auch ein Wort, das nach einer Netzänderung an keinem Anschluss mehr stimmt
  // Neben den Stiften eines Steckmoduls steht dessen eigene Beschriftung (EN, GND, VMOT)
  const modules = b.footprints.filter(f => /^Module:|Pololu/i.test(f.lib + (f.props.FootprintId ?? ''))).flatMap(f => f.pads), far = (p: Vec2, t: TextItem) => Math.hypot(p.x - t.at.x, p.y - t.at.y)
  const atModule = (t: TextItem) => { const m = Math.min(Infinity, ...modules.map(p => far(p.at, t))); return m < 6 && m < Math.min(Infinity, ...words.flatMap(w => w.pts.map(p => far(p, t)))) + 1 }
  return b.texts.filter(t => t.auto && (known.has(t.text) || LABEL.test(t.text)) && !atModule(t)).flatMap(t => { const w = readAt(words, t); return w && w.word !== t.text ? [`„${t.text}" steht an ${w.ref}.${w.num} (${w.word || 'nicht verbunden'})`] : [] })
}
