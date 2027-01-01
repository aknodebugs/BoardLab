// Gelesene Datenblätter der offenen Platine für die KI-Werkzeuge: derselbe Speicher wie im Fenster. Innerhalb eines Werkzeugaufrufs wird jedes
// Blatt höchstens einmal nachgesehen, damit eine Rechnung nicht mit dem einen Stand anfängt und mit dem anderen aufhört.
import { forgetSheets, learnSheets, type SheetFacts } from '../core/datasheet/facts'
import { partOf } from '../core/datasheet/parts'
import type { Board } from '../core/model'
import { homeDir } from '../net/heim'
import { settingsNow } from '../net/offline'
import { factsOf, sheetLoader } from '../net/sheetRoutes'

const loader = () => sheetLoader({ libDir: homeDir(), settingsFile: settingsNow() })
let looked = new Set<string>(), boards = new WeakSet<Board['footprints']>()
/** Von hier gemeldet: Nur diese dürfen auch wieder entfallen */
const mine = new Set<string>()
/** Ein neuer Werkzeugaufruf beginnt */
export const sheetTurn = (): void => { looked = new Set(); boards = new WeakSet() }
export function learnBoardSheets(b: Board): void {
  if (boards.has(b.footprints)) return
  boards.add(b.footprints); const got: SheetFacts[] = [], gone: string[] = [], store = loader().store
  for (const f of b.footprints) {
    const k = partOf(f)?.key; if (!k || looked.has(k)) continue
    looked.add(k); const s = factsOf(store.get(k))
    if (s) { got.push(s); mine.add(k) } else if (mine.delete(k)) gone.push(k)
  }
  if (gone.length) forgetSheets(gone)
  learnSheets(got)
}
const COUNTS = /^(review_board|run_checks|design_review|release_check|power_thermal|stress_test|score_design|critique_board|check_layout|sim_run)$/
/** Laden noch Datenblätter zu dieser Platine, gilt das Ergebnis nur für den jetzigen Stand */
export function sheetsBusy(tool: string, b: Board | null, /** im Profil „pruefen“ gibt es das Werkzeug datasheets nicht */ named = true): string | undefined {
  if (!b || !COUNTS.test(tool)) return undefined
  const l = loader(); if (!l.running) return undefined
  return 'datenblaetter: Es laden noch welche. Die gelesenen Werte können dieses Ergebnis ändern; danach noch einmal aufrufen' + (named ? ' (Stand: datasheets).' : '.')
}
