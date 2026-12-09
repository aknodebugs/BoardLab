// Inbetriebnahme-Checkliste als Markdown (zum Speichern) und als HTML-Seite (zum Drucken bzw. „Als PDF speichern").
import type { BringupChecklist, BringupStep, StepStatus } from './checklist'

const MARK: Record<StepStatus, string> = { open: '[ ]', ok: '[x]', fail: '[!]', skip: '[-]' }
const WORD: Record<StepStatus, string> = { open: 'offen', ok: 'in Ordnung', fail: 'Abweichung', skip: 'übersprungen' }
const md = (s: string) => s.replace(/([|*_`<>])/g, '\\$1')

function stepMd(s: BringupStep): string[] {
  const out = [`- ${MARK[s.status]} ${md(s.text)}`]
  if (s.where.length) out.push(`  - Messort: ${s.where.map(w => md(w.label)).join(', ')}${s.ref ? ` – Bezug: ${md(s.ref.label)}` : ''}`)
  if (s.expect) out.push(`  - Soll: **${md(s.expect.text)}**${s.expect.estimated ? ' *(geschätzt bzw. Richtwert)*' : ''}`, `  - Quelle: ${md(s.expect.source)}`)
  for (const d of s.detail ?? []) out.push(`  - ${md(d)}`)
  if (s.onFail) out.push(`  - Bei Abweichung: ${md(s.onFail)}`)
  if (s.note) out.push(`  - Gemessen/Notiz: ${md(s.note)}`)
  if (s.status === 'fail' || s.status === 'skip') out.push(`  - Stand: ${WORD[s.status]}`)
  return out
}

/** Markdown mit Aufgabenlisten: [x] erledigt, [!] Abweichung, [-] übersprungen. */
export function bringupMarkdown(c: BringupChecklist, date = new Date()): string {
  const lines = [`# ${md(c.title)}`, '', `Stand ${date.toLocaleDateString('de-DE')} · ${c.done} von ${c.total} Schritten erledigt.`, '',
    'Legende: [x] in Ordnung · [!] Abweichung · [-] übersprungen. Werte mit *(geschätzt bzw. Richtwert)* stammen nicht aus Projekt oder Quelle, sondern aus einer Annahme.', '']
  for (const n of c.notes) lines.push(`> ${md(n)}`, '')
  for (const sec of c.sections) {
    lines.push(`## ${md(sec.title)}`, '')
    if (sec.intro) lines.push(md(sec.intro), '')
    for (const s of sec.steps) lines.push(...stepMd(s))
    lines.push('')
  }
  return lines.join('\n')
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Eigenständige HTML-Seite zum Drucken (A4, Kästchen zum Abhaken auf Papier). */
export function bringupHtml(c: BringupChecklist, date = new Date()): string {
  const box = (s: StepStatus) => s === 'ok' ? '☑' : s === 'fail' ? '☒' : s === 'skip' ? '–' : '☐'
  const rows = (steps: BringupStep[]) => steps.map(s => `<tr class="${s.status}"><td class="box">${box(s.status)}</td><td><div class="t">${esc(s.text)}</div>`
    + (s.where.length ? `<div class="w">Messort: ${esc(s.where.map(w => w.label).join(', '))}${s.ref ? ` · Bezug ${esc(s.ref.label)}` : ''}</div>` : '')
    + (s.detail ?? []).map(d => `<div class="d">${esc(d)}</div>`).join('')
    + (s.onFail ? `<div class="f">Bei Abweichung: ${esc(s.onFail)}</div>` : '')
    + (s.note ? `<div class="n">Notiz: ${esc(s.note)}</div>` : '')
    + `</td><td class="soll">${s.expect ? `<b>${esc(s.expect.text)}</b>${s.expect.estimated ? ' <i>(geschätzt)</i>' : ''}<div class="q">${esc(s.expect.source)}</div>` : ''}</td><td class="ist"></td></tr>`).join('')
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${esc(c.title)}</title><style>
@page { size: A4; margin: 14mm 12mm }
body { font: 10pt/1.35 system-ui, "Segoe UI", sans-serif; color: #111; margin: 0 }
h1 { font-size: 16pt; margin: 0 0 2mm } h2 { font-size: 12pt; margin: 6mm 0 2mm; break-after: avoid }
.meta, .note, .intro { color: #444; margin: 0 0 2mm }
table { width: 100%; border-collapse: collapse; table-layout: fixed }
td { border-top: 0.3mm solid #bbb; padding: 1.5mm 1.5mm; vertical-align: top }
tr { break-inside: avoid }
.box { width: 6mm; font-size: 13pt; text-align: center }
.soll { width: 52mm } .ist { width: 24mm; border-left: 0.3mm dotted #bbb }
.t { font-weight: 600 } .w, .d, .q { color: #444; font-size: 8.5pt } .f { color: #8a3b00; font-size: 8.5pt } .n { color: #064; font-size: 8.5pt }
i { color: #8a5a00; font-style: normal; font-size: 8.5pt }
tr.ok .t { color: #064 } tr.fail .t { color: #a00 }
th { text-align: left; font-size: 8.5pt; color: #555; font-weight: 500 }
</style></head><body>
<h1>${esc(c.title)}</h1>
<p class="meta">Stand ${esc(date.toLocaleDateString('de-DE'))} · ${c.done} von ${c.total} Schritten erledigt · ☑ in Ordnung ☒ Abweichung – übersprungen · „geschätzt": Annahme bzw. Richtwert, nicht aus Projekt oder Quelle</p>
${c.notes.map(n => `<p class="note">${esc(n)}</p>`).join('')}
${c.sections.map(sec => `<h2>${esc(sec.title)}</h2>${sec.intro ? `<p class="intro">${esc(sec.intro)}</p>` : ''}<table><thead><tr><th></th><th>Schritt</th><th>Soll und Herkunft</th><th>Ist</th></tr></thead><tbody>${rows(sec.steps)}</tbody></table>`).join('\n')}
</body></html>`
}
