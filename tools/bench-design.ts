// Fester Testsatz für die Güte der Entwürfe: 14 Wünsche bauen, Layout messen, mit dem gespeicherten Stand vergleichen.
//   npx tsx tools/bench-design.ts                 alle bauen und vergleichen (Rückgabe 1 bei Verschlechterung)
//   npx tsx tools/bench-design.ts usb-led kompakt nur diese
//   … --speichern   den gemessenen Stand als neuen Vergleichswert ablegen (tools/bench-design.json)
//   … --bilder DIR  je Wunsch ein Bild mit Schwachstellen und das Projekt nach DIR
//   … --prozesse 4  gleichzeitige Prozesse (Standard 4)
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Board } from '../src/core/model'
import { runDrc } from '../src/core/drc'
import { checkLayout } from '../src/core/edit/copper'
import { trackLoads } from '../src/core/current/ampacity'
import { pinText } from '../src/core/design/finish'
import { misread } from '../src/core/design/labels'
import { layoutQuality } from '../src/core/quality/quality'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { routeMetrics } from '../src/core/quality/routeMetrics'
import { Session } from '../src/mcp/session'

export const WISHES: Record<string, string> = {
  'usb-led': 'ESP32-C3 mit USB-C 5 V, 1 Status-LED und I2C-Stecker, 2 Lagen',
  'sensor': 'ESP32-S3 Sensorplatine mit USB-C, I2C, 3 Status-LEDs und 2 Tastern, 2 Lagen',
  'relais-24v': 'ESP32-S3 Steuerung an 24 V mit 4 Lastausgängen je 2 A für Relais und 2 Status-LEDs, 2 Lagen',
  'bus-4l': 'ESP32 mit CAN-Bus und RS-485 an 24 V, 2 Lastausgänge je 1 A für Relais, 4 Lagen',
  'motor': 'ESP32-S3 mit 2 DC-Motoren 9 V je 1 A, Versorgung 9 V Netzteil, USB-C, 2 Lagen',
  'akku': 'ESP32-C3 mit Li-Ion-Akku, USB-C Laden, I2C-Sensorstecker und Status-LED, 2 Lagen, möglichst kompakt',
  'esp8266': 'ESP8266 mit USB-C und USB-Seriell-Wandler, 1 Lastausgang 1 A 5 V für LED-Streifen, 2 Lagen',
  'optokoppler': 'ATmega328 mit 12 V Versorgung, 8 Optokoppler-Eingänge, RS-485 und 2 Status-LEDs, 2 Lagen',
  'highside': 'ESP32-S3 an 12 V mit 4 Plus schaltenden Ausgängen je 4 A für LED-Lampen mit PWM, 2 Lagen',
  'pico-motor': 'Raspberry Pi Pico mit 4 DC-Motoren 6 V je 0,8 A und I2C, 12 V Versorgung, 2 Lagen',
  'gross-4l': 'ESP32-S3 an 24 V mit CAN, RS-485, I2C, USB-C, 4 Lastausgänge je 2 A für Relais, 4 Taster, 3 Status-LEDs, 4 Lagen',
  'wroom-usb': 'ESP32-WROOM-32E mit USB-C und USB-Seriell-Wandler, I2C, CAN und 2 Status-LEDs, 2 Lagen',
  'regler': '5-V-Regler von 12 V mit Schraubklemmen, 1 A, ohne Mikrocontroller, 2 Lagen',
  'tasten': 'ESP32-S3 mit USB-C, 4 Tastern und 4 Status-LEDs, 2 Lagen'
}
/** Kennzahl → [Richtung (1 = mehr ist besser), erlaubte Verschlechterung absolut]. Ohne Eintrag wird nur angezeigt. */
export const WATCH: Record<string, [1 | -1, number]> = {
  open: [-1, 0], errors: [-1, 0], score: [1, 3], padDiag: [-1, 5], between: [-1, 3], under: [-1, 3], detour90: [-1, 0.15], bends: [-1, 0.5], vias: [-1, 0.2],
  railOhm: [-1, 15], railThin: [-1, 8], pairRun: [1, 0.1], underPower: [-1, 2], decap: [-1, 1], cohesion: [-1, 1], flyback: [-1, 2], powerIn: [-1, 4], empty: [-1, 5], conLabels: [1, 1], looseEnds: [-1, 0], uncovered: [-1, 0], misread: [-1, 0], viaOver: [-1, 0]
}
export type Result = Record<string, number | null>

export function measure(b: Board): Result {
  const q = layoutQuality(b), r = routeMetrics(b), p = placeMetrics(b), n = (v: number | null) => v === null ? null : Math.round(v * 100) / 100
  return {
    open: checkLayout(b).airwires.length, errors: runDrc(b).violations.filter(v => v.severity === 'error' && v.kind !== 'open').length, score: q.score, ...Object.fromEntries(q.parts.map(x => ['note_' + x.key, x.score])),
    padDiag: n(r.padDiag.value), between: n(r.between.value), under: n(r.under.value), detour90: n(r.detour90.value), bends: n(r.bends.value), vias: n(r.vias.value), railOhm: n(r.railOhm.value), railThin: n(r.railThin.value), pairCoupling: n(r.pairCoupling.value), looseEnds: n(r.looseEnds.value),
    pairRun: n(r.pairRun.value), underPower: n(r.underPower.value), flyback: n(p.flyback.value), powerIn: n(p.powerIn.value), empty: n(p.empty.value), conLabels: n(p.conLabels.value),
    decap: n(p.decap.value), cohesion: n(p.cohesion.value), parts: b.footprints.length, /** Aufdrucke am falschen Anschluss */ misread: misread(b, x => pinText(b, x)).length, /** Netze mit überlastetem Via */ viaOver: trackLoads(b).filter(l => l.weakVias.length).length, area: Math.round((b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY))
  }
}
/** Wunsch bauen; Rückfragen werden mit dem ersten Vorschlag beantwortet */
export function buildWish(text: string): Session {
  const s = new Session(), plan = s.planDesign({ text }) as unknown as { blocking?: unknown[]; open_questions?: { field: string; options?: string[] }[] }, answers: Record<string, string> = {}
  if (plan.blocking?.length) for (const q of plan.open_questions ?? []) if (q.options?.length) answers[q.field] = q.options[0]
  s.buildDesign({ text, approval: 'decide', ...(Object.keys(answers).length ? { answers } : {}) }); return s
}
/** Was vom Wunsch nicht gebaut wurde – eine gute Note für die falsche Platine ist nichts wert */
export const uncovered = (s: Session): string[] => (s.releaseCheck({}) as { task: { open?: string[] } }).task.open ?? []
export const measureWish = (s: Session): Result => ({ ...measure(s.board!), uncovered: uncovered(s).length })
export interface Change { key: string; was: number | null; now: number | null; worse: boolean }
/** Vergleich mit dem gespeicherten Stand; gemessen → nicht mehr messbar zählt als schlechter */
export function compare(was: Result, now: Result): Change[] {
  const out: Change[] = []
  for (const [key, [dir, tol]] of Object.entries(WATCH)) {
    const a = was[key] ?? null, b = now[key] ?? null; if (a === b) continue
    if (a === null) continue   // neu messbar: nichts zu vergleichen
    if (b === null) { out.push({ key, was: a, now: b, worse: true }); continue }
    const d = (b - a) * dir; if (Math.abs(d) > tol + 1e-9) out.push({ key, was: a, now: b, worse: d < 0 })
  }
  return out
}
const FILE = join(dirname(fileURLToPath(import.meta.url)), 'bench-design.json')
export const stored = (): Record<string, Result> => existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as { results: Record<string, Result> }).results : {}

async function main() {
  const a = process.argv.slice(2), opt = (n: string) => { const i = a.indexOf(n); return i < 0 ? undefined : a.splice(i, 2)[1] }
  const dir = opt('--bilder'), jobs = Math.max(1, +(opt('--prozesse') ?? 4)), one = opt('--einzeln'), save = a.includes('--speichern')
  if (one) {
    const t = Date.now(), s = buildWish(WISHES[one]), sec = (Date.now() - t) / 1000, m = measureWish(s), missing = uncovered(s)
    if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, one + '.png'), s.critiqueBoard({ size: 1300 }).png); writeFileSync(join(dir, one + '.json'), JSON.stringify(s.board, (_, v: unknown) => v instanceof Uint8Array ? undefined : v)) }
    process.stdout.write('\n@@' + JSON.stringify({ m, sec, missing })); return
  }
  const want = a.filter(x => !x.startsWith('--')), bad = want.filter(x => !WISHES[x]); if (bad.length) throw new Error(`Unbekannt: ${bad.join(', ')}. Es gibt: ${Object.keys(WISHES).join(', ')}`)
  const queue = want.length ? [...want] : Object.keys(WISHES), names = [...queue], got: Record<string, { m: Result; sec: number; missing: string[] }> = {}, failed: string[] = []
  const work = async () => {
    for (let k = queue.shift(); k; k = queue.shift()) await new Promise<void>(done => {
      const c = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--einzeln', k!, ...(dir ? ['--bilder', resolve(dir)] : [])], { stdio: ['ignore', 'pipe', 'pipe'] }); let o = '', e = ''
      c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d)
      c.on('close', code => { const j = o.split('@@')[1]; if (code || !j) { failed.push(k!); console.log(`${k}: abgebrochen – ${e.trim().split('\n').slice(-4).join(' ')}`) } else got[k!] = JSON.parse(j); done() })
    })
  }
  await Promise.all(Array.from({ length: jobs }, work))
  const old = stored(); let worse = failed.length
  const col = ['score', 'open', 'errors', 'padDiag', 'between', 'under', 'detour90', 'vias', 'railOhm', 'pairRun', 'flyback', 'powerIn', 'empty', 'uncovered', 'misread', 'viaOver']
  console.log(['Wunsch'.padEnd(12), ...col.map(c => c.slice(0, 9).padStart(9)), '      s'].join(' '))
  for (const k of names) {
    const g = got[k]; if (!g) continue
    console.log([k.padEnd(12), ...col.map(c => String(g.m[c] ?? '–').padStart(9)), g.sec.toFixed(1).padStart(7)].join(' '))
    if (g.missing.length) console.log(`             NICHT GEBAUT: ${g.missing.join(', ')}`)
    if (!old[k]) { console.log('             kein gespeicherter Stand'); continue }
    for (const c of compare(old[k], g.m)) { if (c.worse) worse++; console.log(`             ${c.worse ? 'SCHLECHTER' : 'besser'}: ${c.key} ${c.was ?? '–'} → ${c.now ?? '–'}`) }
  }
  const sc = names.map(k => got[k]?.m.score).filter((x): x is number => typeof x === 'number').sort((x, y) => x - y)
  if (sc.length) console.log(`Layoutnote: Mitte ${sc[sc.length >> 1]}, schlechteste ${sc[0]}; ${names.length - sc.length} ohne Note`)
  if (save && !failed.length) { writeFileSync(FILE, JSON.stringify({ hinweis: 'Vergleichsstand von tools/bench-design.ts – mit --speichern erneuern, nie von Hand', results: { ...old, ...Object.fromEntries(Object.keys(got).map(k => [k, got[k].m])) } }, null, 1) + '\n'); console.log('Stand gespeichert.') }
  else if (save) console.log('Nicht gespeichert: Ein Entwurf brach ab.')
  process.exitCode = worse && !save ? 1 : 0
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) void main()
