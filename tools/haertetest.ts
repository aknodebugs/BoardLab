// Härtetest des autonomen Entwurfs mit Aufträgen, die der Stichwort-Parser nie gesehen hat (tools/haertetest-faelle.json).
// Je Auftrag: (1) Verständnis des Stichwort-Parsers gegen den Sollwert; (2) Komplettlauf bis zum
// Fertigungsordner ohne Sprachmodell. Rückfragen beantwortet ein Skript aus dem Sollwert; Sperren → „Abbrechen".
//   npx tsx tools/haertetest.ts [nur-ids,kommagetrennt]
// Ergebnis: tools/haertetest-ergebnis.json
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { appOutDirs } from '../src/mcp/files'
import { Session } from '../src/mcp/session'
import { sessionRunner } from './sessionRunner'
import { runEntwurf, type EntwurfProgress } from '../src/assistant/entwurf'
import { parseRequirements, type Feature, type Requirements } from '../src/core/design/requirements'

process.env.BOARDLAB_LIB ??= '../BoardLab-Bibliothek'
interface Want { source: Requirements['power']['source']; vMax?: [number, number]; mcu: Requirements['mcu']; features: Feature[]; counts?: Partial<Requirements['counts']>; loadCurrent?: number; motorVoltage?: number }
interface Case { id: string; text: string; want: Want; kind: 'normal' | 'grenzfall' | 'nicht-baubar'; note: string }
const all: Case[] = JSON.parse(readFileSync(new URL('./haertetest-faelle.json', import.meta.url), 'utf8'))
const only = process.argv[2]?.split(',')
const cases = only ? all.filter(c => only.includes(c.id)) : all

function grade(r: Requirements, w: Want) {
  const miss: string[] = []; let pts = 0, max = 0
  const chk = (ok: boolean, what: string) => { max++; if (ok) pts++; else miss.push(what) }
  chk(r.power.source === w.source, `Quelle ${r.power.source}≠${w.source}`)
  if (w.vMax && w.source === 'dc') chk(r.power.vMax >= w.vMax[0] && r.power.vMax <= w.vMax[1], `vMax ${r.power.vMax}∉${w.vMax.join('–')}`)
  chk(r.mcu === w.mcu, `mcu ${r.mcu}`)
  for (const f of w.features) chk(r.features.includes(f), `fehlt ${f}`)
  const extra = r.features.filter(f => !w.features.includes(f) && f !== 'wifi' && f !== 'led')
  chk(extra.length === 0, `zu viel ${extra.join(',')}`)
  for (const [k, v] of Object.entries(w.counts ?? {})) chk(r.counts[k as keyof Requirements['counts']] === v, `${k}=${r.counts[k as keyof Requirements['counts']]}≠${v}`)
  if (w.loadCurrent) chk(Math.abs((r.loadCurrent ?? 0) - w.loadCurrent) < 0.05, `loadCurrent ${r.loadCurrent}≠${w.loadCurrent}`)
  if (w.motorVoltage) chk(Math.abs((r.motorVoltage ?? 0) - w.motorVoltage) < 0.05, `motorVoltage ${r.motorVoltage}≠${w.motorVoltage}`)
  return { pts, max, miss }
}
/** Antwort so, wie der Nutzer mit diesem Sollwert antworten würde. */
function answer(w: Want, q: string, o: string[]): string {
  if (/versorgt/i.test(q)) return w.source === 'usb' ? o[0] : w.source === 'battery' ? o[3] : (w.vMax?.[0] ?? 12) > 18 ? o[2] : o[1]
  if (/Mikrocontroller/.test(q)) return w.mcu === 'none' ? o[1] : o[0]
  if (/Motoren/.test(q) && o.length) return w.motorVoltage ? `${String(w.motorVoltage).replace('.', ',')} V` : o[1]
  if (/Strom zieht/.test(q)) return w.loadCurrent ? `bis ${String(w.loadCurrent).replace('.', ',')} A` : o[1]
  if (/Wie soll ich weitermachen/.test(q)) return 'Abbrechen'
  if (/4 Lagen/.test(q)) return o[0]
  return o[0] ?? 'passt so'
}

const results: Record<string, unknown>[] = []
const t00 = Date.now()
for (const c of cases) {
  const p0 = parseRequirements(c.text)
  const gp = grade(p0.req, c.want)
  // Komplettlauf
  const s = new Session(), runner = await sessionRunner(s, appOutDirs()), dir = mkdtempSync(join(tmpdir(), 'haerte-'))
  const asked: string[] = []
  let p: EntwurfProgress | null = null, crash = ''
  const t1 = Date.now()
  try {
    p = await runEntwurf({ text: c.text, folder: dir, maxRounds: 3 }, {
      tools: runner, signal: AbortSignal.timeout(600000),
      ask: async (q, o) => { asked.push(q); return answer(c.want, q, o) }
    }, () => {})
  } catch (e) { crash = (e as Error).message }
  await runner.close()
  rmSync(dir, { recursive: true, force: true })
  const fin = p?.req ? grade(p.req, c.want) : null
  const r = {
    id: c.id, kind: c.kind, text: c.text, note: c.note,
    parser: gp, endAnforderung: fin,
    state: p?.state ?? 'absturz', message: crash || p?.message || '', fragen: asked,
    score: p?.score?.score ?? null, grade: p?.score?.grade ?? null,
    sperren: p?.score?.gates.filter(g => !g.ok).map(g => `${g.title}: ${g.detail}`) ?? [],
    teile: p?.score?.parts.map(x => `${x.part} ${x.points}/${x.max}`) ?? [],
    runden: p?.rounds.map(x => `${x.score}${x.open ? `/${x.open} offen` : ''}`) ?? [],
    bausteine: p?.plan?.blocks.map(b => b.id) ?? [], warnungen: p?.plan?.warnings ?? [],
    einschaetzung: (p?.assessment ?? '').slice(0, 400),
    sekLauf: Math.round((Date.now() - t1) / 100) / 10
  }
  results.push(r)
  console.log(`${c.id} [${c.kind}] ${r.state} ${r.score ?? '–'} ${r.grade ?? ''} | Verständnis ${gp.pts}/${gp.max}${gp.miss.length ? ' (' + gp.miss.join('; ') + ')' : ''} | ${r.sekLauf} s${r.message && r.state !== 'fertig' ? ' | ' + r.message.slice(0, 160) : ''}`)
  writeFileSync(new URL('./haertetest-ergebnis.json', import.meta.url), JSON.stringify({ datum: new Date().toISOString(), results }, null, 1))
}
console.log(`\nfertig in ${Math.round((Date.now() - t00) / 60000)} min`)
