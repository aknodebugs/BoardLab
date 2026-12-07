// Härtetest, nur Verständnis: Wie gut liest ein Modell die 40 unbekannten Aufträge – allein, mit Parser zusammengeführt?
// Schnell (ein Modellaufruf je Auftrag), daher für alle installierten Modelle.
//   npx tsx tools/haertetest-verstehen.ts [modell …]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { localUnderstand } from '../src/assistant/entwurfModel'
import { mergeRequirements } from '../src/assistant/entwurf'
import { coerceRequirements, parseRequirements, type Feature, type Requirements } from '../src/core/design/requirements'

interface Want { source: Requirements['power']['source']; vMax?: [number, number]; mcu: Requirements['mcu']; features: Feature[]; counts?: Partial<Requirements['counts']>; loadCurrent?: number; motorVoltage?: number }
interface Case { id: string; text: string; want: Want; kind: string }
const cases: Case[] = JSON.parse(readFileSync(new URL('./haertetest-faelle.json', import.meta.url), 'utf8'))
const models = process.argv.slice(2).length ? process.argv.slice(2) : ['qwen3:14b']
const server = { id: 'ollama', name: 'Ollama', kind: 'ollama' as const, base: 'http://127.0.0.1:11434' }
const cacheFile = new URL('./haertetest-modell-cache.json', import.meta.url)
const cache: Record<string, unknown> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {}

export function grade(r: Requirements, w: Want) {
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

const verbose = process.env.HT_VERBOSE === '1'
for (const model of models) {
  const sum = { parser: 0, model: 0, merged: 0, max: 0 }, miss: Record<string, number> = {}
  let secs = 0, fails = 0
  for (const c of cases) {
    const p = parseRequirements(c.text)
    const ck = `${model}|${c.id}|${c.text}`
    let raw = cache[ck]
    if (raw === undefined) {
      const t0 = Date.now()
      try { raw = await localUnderstand({ server, model, text: c.text, signal: AbortSignal.timeout(180000) }) } catch (e) { raw = null; fails++; console.error(c.id, (e as Error).message) }
      secs += (Date.now() - t0) / 1000
      cache[ck] = raw; writeFileSync(cacheFile, JSON.stringify(cache))
    }
    const m = raw ? coerceRequirements(raw, p.req) : null
    const gp = grade(p.req, c.want), gm = m ? grade(m, c.want) : { pts: 0, max: gp.max, miss: ['Fehler'] }, gx = m ? grade(mergeRequirements(m, p.req, p.known), c.want) : gp
    sum.parser += gp.pts; sum.model += gm.pts; sum.merged += gx.pts; sum.max += gp.max
    for (const x of gx.miss) { const k = x.replace(/[\d.,–∉≠]+/g, '#').replace(/ #.*$/, ''); miss[k] = (miss[k] ?? 0) + 1 }
    if (verbose && gx.miss.length) console.log(`  ${c.id} [${c.kind}] Z ${gx.pts}/${gx.max}: ${gx.miss.join('; ')}  | M: ${gm.miss.join('; ')}`)
  }
  console.log(`${model}: Parser ${sum.parser}/${sum.max}, Modell ${sum.model}/${sum.max}, zusammen ${sum.merged}/${sum.max}${secs ? `; ${(secs / cases.length).toFixed(1)} s je Auftrag` : ''}${fails ? `, ${fails} Fehler` : ''}`)
  console.log('  häufigste Abweichungen (zusammen): ' + Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ×${v}`).join(', '))
}
