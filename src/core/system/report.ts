// Bericht zum Verbund: was womit verbunden ist und was die Prüfungen dazu sagen. Geschätztes und Ungeprüftes steht als solches da.
import type { CableReport } from './cable'
import type { ClashReport } from './clash'
import type { NetReport } from './links'
import type { Cable, Layout, PlugEnd, System } from './system'

const de = (v: number, d = 1) => v.toLocaleString('de-DE', { maximumFractionDigits: d }), cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
const WORD = { error: 'FEHLER', warn: 'Warnung', info: 'Hinweis', ok: 'in Ordnung' } as const
export interface ReportInput { sys: System; lay: Layout; cables: { c: Cable; r?: CableReport; why?: string }[]; clash: ClashReport | null; nets: NetReport; /** nicht geladene Platinen */ missing: string[]; orders: { name: string; state: string }[]; date: Date }
export function systemReport(q: ReportInput): string {
  const name = (id: string) => q.sys.boards.find(b => b.id === id)?.name ?? id, end = (e: PlugEnd) => `${e.ref || 'Platine'} (${name(e.board)})`, out: string[] = [`# Verbund ${q.sys.name}`, '', `Erstellt am ${q.date.toLocaleString('de-DE')} mit BoardLab.`, '']
  if (q.missing.length) out.push(`**Nicht geladen und darum weder geprüft noch enthalten: ${q.missing.join(', ')}.**`, '')
  const rows = (l: { a: string; b?: string; fa: { net: string }; fb?: { net: string }; level: keyof typeof WORD; text: string }[], a: string, b: string) => ['', `| ${a} | Netz | ${b} | Netz | Ergebnis | Befund |`, '|---|---|---|---|---|---|', ...l.map(r => `| ${r.a || '–'} | ${cell(r.fa.net || '–')} | ${r.b ?? '–'} | ${cell(r.fb?.net || '–')} | ${WORD[r.level]} | ${cell(r.text)} |`), '']
  out.push('## Platinen', '', '| Platine | Bestellpaket |', '|---|---|', ...q.orders.map(o => `| ${cell(o.name)} | ${cell(o.state)} |`), '')
  out.push('## Steckverbindungen', '', ...(q.lay.plugs.length ? [] : ['Keine.', '']))
  for (const p of q.lay.plugs) {
    out.push(`### ${end(p.plug.a)} – ${end(p.plug.b)}`, ''); if (!p.ok) { out.push(`**Nicht geprüft:** ${p.why ?? 'Grund nicht bekannt'}`, ''); continue }
    out.push(`Abstand ${de(p.gap)} mm${p.guess ? ' (Richtwert nach Raster, im Datenblatt der Steckverbinder nachsehen)' : ''}.`)
    if (p.report) out.push(...p.report.mech.filter(m => m.level !== 'ok').map(m => `- ${WORD[m.level]}: ${m.text}`), ...rows(p.report.rows, p.plug.a.ref, p.plug.b.ref))
  }
  out.push('## Kabel', '', ...(q.cables.length ? [] : ['Keine.', '']))
  for (const { c, r, why } of q.cables) {
    out.push(`### ${end(c.a)} – ${end(c.b)}`, '', `${c.len > 0 ? `${de(c.len, 0)} mm lang` : 'Länge nicht angegeben'}, ${c.area > 0 ? `Adern ${de(c.area, 2)} mm²` : 'Ader nicht angegeben'}.`)
    if (!r) { out.push(`**Nicht geprüft:** ${why ?? 'Grund nicht bekannt'}`, ''); continue }
    out.push(...r.notes.map(n => `- ${WORD[n.level]}: ${n.text}`), ...r.supplies.map(s => `- ${WORD[s.level]}: ${s.text}`), ...rows(r.rows, c.a.ref, c.b.ref))
  }
  out.push('## Zusammenstöße', '')
  if (!q.clash) out.push('Nicht geprüft.', ''); else out.push(...(q.clash.list.length ? q.clash.list.map(c => `- ${end(c.a)} und ${end(c.b)}: ${de(c.depth)} mm ineinander${c.guess ? ', geschätzt' : ''}`) : ['Nichts gefunden.']), '', `Verglichen wurden Hüllquader, Kabel zählen nicht mit.${q.clash.guessed ? ` ${q.clash.guessed} von ${q.clash.bodies} Bauteilen haben nur geschätzte Maße.` : ''}${q.clash.gapGuess ? ' Ein Platinenabstand ist ein Richtwert.' : ''}${q.clash.skipped ? ` ${q.clash.skipped} Bauteile sind nicht geprüft.` : ''}`, '')
  out.push('## Netze über alle Platinen', '', ...(q.nets.findings.length ? q.nets.findings.map(f => `- ${WORD[f.level]}: ${f.text}`) : ['Keine Auffälligkeit zwischen nicht direkt verbundenen Platinen gefunden.']), '')
  return out.join('\n')
}
