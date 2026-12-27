// Regelprüfung für die Oberfläche: Hat ein Teil unbrauchbare Maße (keine Zahl, unendlich, über 100 m), bricht die Prüfung mit
// einer Meldung ab. Das Fenster zeigt dann „nicht geprüft" mit dem Grund – nie „in Ordnung" –, sperrt den Export und bleibt
// bedienbar, damit sich das Teil löschen lässt.
import { useMemo } from 'react'
import { runDrc, type DrcResult } from '@core/drc'
import { fabBlockers } from '@core/export/gerber'
import type { Board } from '@core/model'
import { fabOf, rulesOf } from '@core/rules'

/** failed: Grund, warum nicht geprüft werden konnte; dann steht genau ein Fehler in violations und sonst nichts */
export type Drc = DrcResult & { failed?: string }

export function safeDrc(board: Board): Drc {
  try {
    // Nicht jedes unbrauchbare Maß bricht die Prüfung ab: Mit einer Ecke der Kontur im Nichts fände sie sonst still keinen Fehler,
    // mit einem unendlich großen Ausschnitt rechnete sie, bis der Speicher voll ist. Sonst nennt sie die Stelle selbst am genauesten.
    const bad = brokenParts(board), stop = () => { throw new Error(unusable(bad)) }
    if (bad.some(x => x.list === 'outline')) stop()
    const r = runDrc(board); if (bad.length) stop()
    return r
  } catch (e) {
    const failed = e instanceof Error ? e.message : String(e), rules = rulesOf(board), b = board.bbox
    return { failed, violations: [{ kind: 'rules', severity: 'error', text: `Nicht geprüft: ${failed}`, at: { x: Number.isFinite(b.minX) ? b.minX : 0, y: Number.isFinite(b.minY) ? b.minY : 0 } }],
      airwires: [], openNets: 0, waived: [], errors: 1, warnings: 0, rules, fab: fabOf(rules, board), ms: 0 }
  }
}

/** Export gesperrt: was fabBlockers nennt, dazu unbrauchbare Teile und jede Prüfung, die gar nicht erst durchläuft */
export function exportBlockers(board: Board): string[] {
  const bad = brokenParts(board)
  if (bad.length) return [`Die Platine lässt sich nicht prüfen: ${unusable(bad)}. Im Schritt Layout löschen.`]
  try { return fabBlockers(board) } catch (e) { return [e instanceof Error ? e.message : String(e)] }
}

const unusable = (bad: { what: string }[]) => `${bad.slice(0, 3).map(x => x.what).join(', ')}${bad.length > 3 ? ` und ${bad.length - 3} weitere` : ''} mit unbrauchbarer Lage oder Größe`
const LISTS = { outline: 'Umriss', tracks: 'Leiterbahn', vias: 'Via', zones: 'Kupferfläche', pours: 'Kupferfläche', graphics: 'Zeichnung', texts: 'Text', footprints: 'Bauteil' } as const
type List = keyof typeof LISTS
/** Größte brauchbare Lage in mm, wie in core/edit/copper.ts */
const MAX = 1e5
const SIZES = new Set(['x', 'y', 'w', 'h', 'd', 'r', 'drill', 'size', 'width', 'rot', 'rratio', 'thickness', 'clearance', 'netClearance', 'edgeClearance', 'minWidth', 'thermalGap', 'spokeWidth'])
/** Steckt in diesem Teil ein Maß, mit dem sich nicht rechnen lässt? */
const broken = (v: unknown, key = ''): boolean => typeof v === 'number' ? SIZES.has(key) && !(Math.abs(v) <= MAX)
  : Array.isArray(v) ? v.some(x => broken(x, key)) : !!v && typeof v === 'object' ? Object.entries(v).some(([k, x]) => broken(x, /^\d+$/.test(k) ? key : k)) : false

export interface BrokenPart { list: List; i: number; what: string }
export function brokenParts(board: Board): BrokenPart[] {
  return (Object.keys(LISTS) as List[]).flatMap(list => ((board[list] ?? []) as unknown[]).flatMap((o, i): BrokenPart[] => {
    if (!broken(o)) return []
    if (list === 'outline') return [{ list, i, what: i ? `Ausschnitt ${i}` : 'Platinenumriss' }]
    const x = o as { ref?: string; net?: number }, net = x.net ? board.nets[x.net] : ''
    return [{ list, i, what: `${LISTS[list]} ${x.ref || net || i + 1}`.trim() }]
  }))
}
/** Dieselbe Platine ohne die unbrauchbaren Teile */
export function dropBroken(board: Board): Board {
  const bad = brokenParts(board), out = { ...board, edited: true } as Board & Record<List, unknown[]>
  // Füllungen verweisen über ihre Nummer auf die Fläche: Fällt eine Fläche weg, rücken die übrigen nach
  const gone = new Set(bad.filter(x => x.list === 'pours').map(x => x.i))
  for (const list of new Set(bad.map(x => x.list))) { const i = new Set(bad.filter(x => x.list === list).map(x => x.i)); out[list] = (board[list] as unknown[]).filter((_, k) => !i.has(k)) as never }
  // Ohne Außenkontur gälte der erste Ausschnitt als Platine: Dann fällt der ganze Umriss weg, der Export bleibt gesperrt, bis ein neuer da ist
  if (bad.some(x => x.list === 'outline' && !x.i)) out.outline = []
  if (!Object.values(board.bbox).every(Number.isFinite)) {
    const all = out.outline[0] ?? out.footprints.flatMap(f => [f.at, ...f.pads.map(p => p.at)]), xs = all.map(p => p.x), ys = all.map(p => p.y)
    out.bbox = all.length ? { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } : { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  }
  if (gone.size) out.zones = out.zones.filter(z => z.pour === undefined || !gone.has(z.pour)).map(z => z.pour === undefined ? z : { ...z, pour: z.pour - [...gone].filter(g => g < z.pour!).length })
  return out
}

/** Meldung statt Prüfergebnis, mit Knopf zum Löschen der Teile, an denen es liegt */
export function NotChecked({ why, board, onChange }: { why: string; board?: Board; onChange?(b: Board): void }) {
  const bad = useMemo(() => board ? brokenParts(board) : [], [board])
  return <div className="advice err" role="alert"><b>Nicht geprüft</b>{why}
    {board && onChange && bad.length > 0 && <> <button className="link" title={bad.slice(0, 20).map(x => x.what).join(', ')} onClick={() => onChange(dropBroken(board))}>{bad.length === 1 ? `${bad[0].what} löschen` : `${bad.length} unbrauchbare Teile löschen`}</button></>}
  </div>
}
