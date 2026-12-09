// Auszug als Markdown „für dein Wiki“: Titel, Frontmatter mit Quelle, Tabellen mit Seitenangaben. Die Datei legt der Nutzer selbst ab.
import { fmtNum } from './units'
import type { DsEntry, DsRow } from './types'

const cell = (s: string | undefined) => (s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
const confText = { hoch: 'hoch', mittel: 'mittel', niedrig: 'niedrig' }

function table(rows: DsRow[]): string[] {
  if (!rows.length) return ['_Nichts sicher gelesen._']
  return ['| Größe | Min | Typ | Max | Einheit | Seite | Konfidenz |', '|---|---:|---:|---:|---|---:|---|',
    ...rows.map(r => `| ${cell(r.symbol && !r.name.includes(r.symbol) ? `${r.name} (${r.symbol})` : r.name)}${r.note ? ' *' : ''} | ${fmtNum(r.min)} | ${fmtNum(r.typ)} | ${fmtNum(r.max)} | ${cell(r.unit)} | ${r.page} | ${confText[r.conf]} |`),
    ...(rows.some(r => r.note) ? ['', ...[...new Set(rows.filter(r => r.note).map(r => r.note))].map(n => `\\* ${n}`)] : [])]
}

export function datasheetMarkdown(e: DsEntry, today = new Date().toISOString().slice(0, 10)): string {
  const x = e.extract, L: string[] = []
  L.push('---', 'typ: bauteil', 'tags: [elektronik, datenblatt]',
    `quellen: "Datenblatt ${e.file || e.mpn}${e.sha ? ` (SHA-256 ${e.sha.slice(0, 16)}…)` : ''}, ${e.pages} Seiten – von BoardLab automatisch gelesen, bitte prüfen"`, `aktualisiert: ${today}`, '---', '',
    `# ${e.mpn}${x.title && x.title.text.toLowerCase() !== e.mpn.toLowerCase() ? ` – ${x.title.text}` : ''}`, '',
    `Auszug aus dem Datenblatt **${e.file || e.mpn}**. Alle Werte hat BoardLab automatisch aus dem PDF gelesen (ohne KI, nach Textregeln); jeder trägt die Seite im Datenblatt. **Vor der Verwendung im Original nachsehen** – besonders bei Konfidenz „niedrig“ oder wenn eine Tabelle mehrere Bauteilvarianten enthält.`, '')
  L.push('## Absolute Maximum Ratings', '', ...table(x.abs), '')
  L.push('## Empfohlene Betriebsbedingungen', '', ...table(x.rec), '')
  if (x.refs.length) {
    L.push('## Referenzspannung', '', '| Größe | Min | Typ | Max | Einheit | Seite | Konfidenz |', '|---|---:|---:|---:|---|---:|---|',
      ...x.refs.map(r => `| ${cell(r.symbol)} – ${cell(r.name)} | ${fmtNum(r.min)} | ${fmtNum(r.typ)} | ${fmtNum(r.max)} | ${cell(r.unit)} | ${r.page} | ${confText[r.conf]} |`), '')
  }
  if (x.specs.length) {
    L.push('## Kenndaten', '', '| Größe | Min | Typ | Max | Einheit | Seite | Konfidenz |', '|---|---:|---:|---:|---|---:|---|',
      ...x.specs.map(r => `| ${cell(r.label)} | ${fmtNum(r.min)} | ${fmtNum(r.typ)} | ${fmtNum(r.max)} | ${cell(r.unit)} | ${r.page} | ${confText[r.conf]} |`), '')
  }
  L.push('## Pinbeschreibung', '')
  if (x.pins.length) L.push('| Pin | Name | Typ | Funktion | Seite |', '|---|---|---|---|---:|', ...x.pins.map(p => `| ${cell(p.num)} | ${cell(p.name)} | ${cell(p.type)} | ${cell(p.func)} | ${p.page} |`), '')
  else L.push('_Nichts sicher gelesen._', '')
  if (x.notes.length) L.push('## Nicht gefunden', '', ...x.notes.map(n => `- ${n}`), '')
  L.push('## Zitate', '', ...[...x.abs, ...x.rec].slice(0, 40).map(r => `- S. ${r.page}: „${cell(r.quote)}“`), '')
  return L.join('\n')
}
