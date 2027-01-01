// Freigabebündel: ein ZIP mit allem, was zu einem Stand der Platine gehört – Fertigungsdaten zum Hochladen, Stück- und
// Bestückungsliste, Bestückungsplan, CAD-Dateien, Prüfbericht, Importhinweise, Prüfsummen und der Unterschied zum vorigen Bündel.
// Läuft ohne Oberfläche (Worker, MCP, Test).
import { aiLine, reviewCheck } from '../review/reviewDone'
import { silkNote } from '../edit/silkWidth'
import { strToU8, zipSync } from 'fflate'
import type { Board } from '../model'
import { importNotes } from '../import/notes'
import { unpack, zipEntries, ZIP_LIMITS } from '../import/archive'
import { waiverMarkdown } from '../review/waiverReport'
import { assemblyPlan } from './assemblyPlan'
import { lcscOf, mpnOf } from './jlc'
import { FINISH_LABEL, MASK_LABEL, orderText } from '../edit/look'
import { fileText, type PackageCheck, type PackageFile } from './packageCheck'
import { svgPdf } from './svgPdf'
import { bomPage } from './bomPage'
import { signoffText, type SignText } from './signoff'
import { fabBaseName, type FabPackage } from './fabPackage'
import { cleanRelease, type ReleaseState } from './release'
export type { ReleaseState }

export interface BundleInfo { rev: string; date: Date; project?: string; author?: string; /** voriges Bündel (Projekt oder altes ZIP) */ last?: ReleaseState; /** Bestätigungen, offene Punkte und Bestand für Freigabe.txt */ sign?: SignText }
/** zusätzliche Dateien: Schaltplan-PDF, KiCad, STEP */
export interface BundleExtra { path: string; data: Uint8Array }
export interface Bundle { name: string; zip: Uint8Array; state: ReleaseState; diff: string[]; files: string[]; notes: string[] }

export const releaseName = (board: Board, rev: string) => `${fabBaseName(board.name)}${rev ? '_Rev' + fabBaseName(rev) : ''}`
/** Revision, die ein Export ohne weitere Eingabe trägt */
export const revOf = (b: Board) => (b.titleBlock?.rev ?? b.release?.rev ?? b.textVars?.REVISION ?? b.textVars?.REV ?? 'A').trim()
/** Nächste Revision: A → B, Z → AA, 1.2 → 1.3; unbekannte Schreibweise bekommt „-2" */
export function nextRev(rev: string): string {
  const m = /^(.*?)(\d+)$/.exec(rev); if (m) return m[1] + String(+m[2] + 1).padStart(m[2].length, '0')
  const l = /^(.*?)([A-Za-z])$/.exec(rev); if (!l) return rev ? rev + '-2' : 'A'
  return /z/i.test(l[2]) ? l[1] + (l[2] === 'Z' ? 'AA' : 'aa') : l[1] + String.fromCharCode(l[2].charCodeAt(0) + 1)
}
export async function sha256(data: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('')
}
/** Zeitangaben ändern sich mit jedem Erzeugen, die Platine nicht */
const timeless = (t: string) => t.replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d)?(\.\d+)?(Z|[+-]\d\d:?\d\d)?/g, '').replace(/^.*CreationDate.*$/gm, '')
const de = (v: number, d = 2) => (+v.toFixed(d)).toString().replace('.', ',')

export async function releaseState(board: Board, pkg: Pick<FabPackage, 'data'>, rev: string, date: Date): Promise<ReleaseState> {
  const parts: ReleaseState['parts'] = {}, files: ReleaseState['files'] = {}
  // auf einem Nutzen oder bei doppelt vergebenen Bezeichnern zählt jedes Teil für sich: „R1 (2)"
  const seen = new Map<string, number>(), key = (r: string) => { const k = (seen.get(r) ?? 0) + 1; seen.set(r, k); return k > 1 ? `${r} (${k})` : r }
  for (const f of board.footprints) if (f.ref && !f.noBody) parts[key(f.ref)] = [f.value, f.lib.split(':').pop() ?? '', lcscOf(f.props) || mpnOf(f.props), f.side, +f.at.x.toFixed(3), +f.at.y.toFixed(3), +(((f.rot % 360) + 360) % 360).toFixed(2), f.dnp ? 1 : 0]
  // auch Stück- und Bestückungsliste: Eine andere Drehung oder ein herausgenommenes Teil steht sonst in keiner Datei mit Rolle
  const LISTS: [RegExp, string][] = [[/_BOM_JLC\.csv$/, 'Stückliste (BOM)'], [/_CPL_JLC\.csv$/, 'Bestückungsliste (CPL)']]
  for (const f of pkg.data) { const role = f.role ?? LISTS.find(([re]) => re.test(f.name))?.[1]; if (role) files[role] = (await sha256(strToU8(timeless(f.content)))).slice(0, 16) }
  const b = board.bbox
  return { rev, date: date.toISOString(), parts, files, facts: {
    'Größe': `${de(b.maxX - b.minX)} × ${de(b.maxY - b.minY)} mm`, 'Kupferlagen': String(board.copperLayers.length), 'Plattendicke': `${de(board.thickness)} mm`, 'Kupferdicke': (l => new Set(l).size > 1 ? l.join(' / ') : l[0] ?? '')(board.copperLayers.map(l => board.copperThickness[l] > 0 ? `${de(board.copperThickness[l] * 1000, 1)} µm` : 'nicht bekannt')),
    'Lötstopplack': (MASK_LABEL as Record<string, string>)[board.look?.mask ?? ''] ?? board.look?.mask ?? 'nicht gewählt', 'Oberfläche': board.look?.finish ? FINISH_LABEL[board.look.finish] : 'nicht gewählt', 'Vias': String(board.vias.length)
  } }
}

/** Unterschied zweier Stände in Worten; leer = kein Unterschied */
export function releaseDiff(before: ReleaseState, now: ReleaseState): string[] {
  // nur eigene Einträge: Ein Bauteil darf auch „constructor“ heißen
  const own = <T extends object>(o: T): T => Object.assign(Object.create(null), o), old = { parts: own(before.parts), files: own(before.files), facts: own(before.facts) }
  const out: string[] = [], list = (l: string[]) => l.slice(0, 12).join(', ') + (l.length > 12 ? ` und ${l.length - 12} weitere` : '')
  for (const k of new Set([...Object.keys(old.facts), ...Object.keys(now.facts)])) if (old.facts[k] !== now.facts[k]) out.push(`${k}: ${old.facts[k] ?? 'nicht bekannt'} → ${now.facts[k] ?? 'nicht bekannt'}`)
  const a = Object.keys(old.parts), b = Object.keys(now.parts), sort = (l: string[]) => l.sort((x, y) => x.localeCompare(y, 'de', { numeric: true }))
  const more = sort(b.filter(r => !old.parts[r])), gone = sort(a.filter(r => !now.parts[r])), both = sort(b.filter(r => old.parts[r]))
  if (more.length) out.push(`Neue Bauteile (${more.length}): ${list(more)}`)
  if (gone.length) out.push(`Entfallene Bauteile (${gone.length}): ${list(gone)}`)
  const change = (label: string, i: 0 | 1 | 2) => { const l = both.filter(r => old.parts[r][i] !== now.parts[r][i]); if (l.length) out.push(`${label} geändert (${l.length}): ${list(l.map(r => `${r} ${old.parts[r][i] || 'ohne'} → ${now.parts[r][i] || 'ohne'}`))}`) }
  change('Wert', 0); change('Bauform', 1); change('Teilenummer', 2)
  const side = both.filter(r => old.parts[r][3] !== now.parts[r][3]); if (side.length) out.push(`Auf die andere Seite gesetzt: ${list(side)}`)
  const fit = both.filter(r => old.parts[r][7] !== now.parts[r][7]); if (fit.length) out.push(`Bestückung geändert: ${list(fit.map(r => `${r} ${now.parts[r][7] ? 'wird nicht mehr bestückt' : 'wird jetzt bestückt'}`))}`)
  const moved = both.map(r => ({ r, d: Math.hypot(old.parts[r][4] - now.parts[r][4], old.parts[r][5] - now.parts[r][5]) })).filter(m => m.d > 0.005); if (moved.length) out.push(`Verschoben (${moved.length}): ${list(moved.map(m => `${m.r} um ${de(m.d)} mm`))}`)
  const turned = both.filter(r => Math.abs(old.parts[r][6] - now.parts[r][6]) > 0.05); if (turned.length) out.push(`Gedreht (${turned.length}): ${list(turned.map(r => `${r} ${de(old.parts[r][6])}° → ${de(now.parts[r][6])}°`))}`)
  const fa = Object.keys(old.files), fb = Object.keys(now.files), fresh = fb.filter(f => !old.files[f]), lost = fa.filter(f => !now.files[f]), diff = fb.filter(f => old.files[f] && old.files[f] !== now.files[f])
  if (diff.length) out.push(`Inhalt geändert: ${diff.join(', ')}`)
  if (fresh.length) out.push(`Neue Fertigungsdateien: ${fresh.join(', ')}`)
  if (lost.length) out.push(`Entfallene Fertigungsdateien: ${lost.join(', ')}`)
  return out
}

const WORD = { ok: 'stimmt', fail: 'FEHLER', unknown: 'nicht geprüft' } as const, AREA = { pass: 'bestanden', fail: 'NICHT BESTANDEN', unknown: 'nicht geprüft' } as const
const cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
export function checkReport(board: Board, pkg: FabPackage, rev: string, date: Date): string {
  const files = pkg.contents.filter(c => !c.layout), layout = pkg.contents.filter(c => c.layout), num = (s: PackageCheck['state']) => files.filter(c => c.state === s).length
  const stop = pkg.order.items.filter(i => i.level === 'stop'), warn = pkg.order.items.filter(i => i.level === 'warn')
  const rows = (l: PackageCheck[]) => ['| Bereich | Ergebnis | Befund |', '|---|---|---|', ...l.map(c => `| ${cell(c.area)}${c.file ? ` (${cell(c.file)})` : ''} | ${WORD[c.state]} | ${cell(c.text)} |`)]
  return [`# Prüfbericht ${board.name}`, '', `Revision ${rev || 'nicht angegeben'}, erstellt am ${date.toLocaleString('de-DE')} mit BoardLab.`, '', reviewCheck(board).state === 'fertig' ? `${aiLine(board)}.` : `**${aiLine(board)}.**`, '',
    stop.length ? `**So nicht bestellen: ${stop.map(i => i.title).join('; ')}.**` : pkg.ok ? 'Die Dateien geben die Platine richtig wieder, und keine Prüfung sperrt die Bestellung. Nicht Geprüftes ist unten genannt.' : '**Mindestens eine Datei passt nicht zur Platine.**', '',
    ...(pkg.refilled ? ['Kupferflächen: Die Füllung in der Platine war veraltet oder fehlte. Die Dateien enthalten die neu berechnete Füllung.', ''] : []),
    ...(pkg.silk ? [`Druck: ${silkNote(pkg.silk)}`, ''] : []),
    '## Fertigungsdateien, zurückgelesen und mit der Platine verglichen', '', `${num('ok')} stimmen, ${num('fail')} Fehler, ${num('unknown')} nicht geprüft.`, '', ...rows(files), '',
    ...(layout.length ? ['## Mängel der Platine selbst', '', 'Die Dateien geben sie richtig wieder; ändern lässt sich das nur im Layout.', '', ...rows(layout), ''] : []),
    '## Prüfung vor dem Bestellen', '', '| Bereich | Ergebnis | geprüft | nicht geprüft | Befund |', '|---|---|--:|--:|---|', ...pkg.order.areas.map(a => `| ${cell(a.label)} | ${AREA[a.state]} | ${a.checked} | ${a.unchecked} | ${cell(a.text)} |`), '',
    ...(stop.length + warn.length ? ['### Offene Punkte', '', ...[...stop, ...warn].map(i => `- **${i.level === 'stop' ? 'Sperre' : 'Ansehen'}: ${i.title}** – ${i.detail}`), ''] : []),
    ...(board.waivers?.length ? [waiverMarkdown(board), ''] : [])].join('\n')
}
export function importText(board: Board): string {
  const notes = importNotes(board.warnings), from = { kicad: 'KiCad', altium: 'Altium', easyeda: 'EasyEDA', eagle: 'EAGLE oder Fusion', pads: 'PADS', pcad: 'P-CAD', boardlab: 'BoardLab (hier gezeichnet)' }[board.source]
  return [`Herkunft der Platine: ${from}`, '', ...(notes.length ? ['Hinweise vom Einlesen der Quelldatei:', '', ...notes.flatMap(n => [`[${n.level}] ${n.topic}: ${n.text}`, ...n.lines.map(l => '    ' + l)])] : ['Beim Einlesen gab es keine Hinweise.'])].join('\r\n')
}

/** Fertigungsdaten im engeren Sinn: was in das ZIP zum Hochladen gehört */
export const uploadFiles = (pkg: Pick<FabPackage, 'data'>) => pkg.data.filter(f => f.role)

export async function releaseBundle(pkg: FabPackage, info: BundleInfo, extra: BundleExtra[] = [], /** Hinweise zu mitgegebenen Zeichnungen */ hints: readonly string[] = []): Promise<Bundle> {
  const b = pkg.board, base = releaseName(b, info.rev), date = info.date, day = date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }), notes: string[] = []
  const bom = '\uFEFF', all: Record<string, Uint8Array> = {}, put = (path: string, data: Uint8Array | string) => { all[path] = typeof data === 'string' ? strToU8(data) : data }
  // fflate nimmt keine Jahre vor 1980; Prüfläufe mit fester Zeit bleiben damit gleich
  const opts = { mtime: date.getFullYear() < 1980 ? new Date(1980, 0, 1) : date }
  put(`Fertigung/${base}_Gerber.zip`, zipSync(Object.fromEntries(uploadFiles(pkg).map(f => [f.name, strToU8(f.content)])), opts))
  for (const f of pkg.data) if (!f.role) put(`Bestueckung/${f.name}`, f.content)
  put(`Fertigung/${fabBaseName(b.name)}_Bestellangaben.txt`, bom + orderText(b))
  for (const side of ['top', 'bottom'] as const) {
    const plan = assemblyPlan(b, side, { project: info.project || b.name, rev: info.rev, date: day, author: info.author }), name = side === 'top' ? 'oben' : 'unten'
    if (side === 'bottom' && !plan.parts) { notes.push('Unterseite ohne Bauteile: Das Blatt zeigt nur den Umriss.') }
    const pdf = svgPdf([plan.svg], `Bestückungsplan ${name} ${b.name}`)
    put(`Zeichnungen/${base}_Bestueckung_${name}.pdf`, pdf.bytes)
    if (pdf.lost.length) notes.push(`Bestückungsplan ${name}: im PDF nicht darstellbar: ${pdf.lost.join(', ')}.`)
    notes.push(...plan.notes.map(t => `${side === 'top' ? 'Oberseite' : 'Unterseite'}: ${t}`))
  }
  const page = bomPage(b, { project: info.project || b.name, rev: info.rev, date: day, author: info.author }); if (page.parts) put(`Bestueckung/${base}_Bestuecken.html`, page.html)
  for (const e of extra) put(e.path, e.data)
  notes.push(...hints)
  const state = await releaseState(b, pkg, info.rev, date), diff = info.last ? releaseDiff(info.last, state) : []
  if (info.sign) put('Freigabe.txt', bom + signoffText(info.project || b.name, info.rev, date, info.sign))
  put('Pruefbericht.md', bom + checkReport(b, pkg, info.rev, date))
  put('Importhinweise.txt', bom + importText(b))
  put('Aenderungen.txt', bom + (info.last ? [`Unterschied zu Revision ${info.last.rev || 'ohne Angabe'} vom ${new Date(info.last.date).toLocaleString('de-DE')}:`, '', ...(diff.length ? diff.map(d => '- ' + d) : ['Kein Unterschied: Bauteile und Fertigungsdateien sind gleich.'])] : ['Erstes Bündel dieser Platine, es gibt keinen früheren Stand zum Vergleichen.']).join('\r\n'))
  put('Bericht_Hinweise.txt', bom + (notes.length ? notes.join('\r\n') : 'Keine Hinweise zu den Zeichnungen.'))
  put('Stand.json', JSON.stringify({ boardlab: 'Freigabe', name: b.name, ...state }, null, 1))
  const files = Object.keys(all).sort(), sums: string[] = []
  for (const f of files) sums.push(`${await sha256(all[f])}  ${f}`)
  all['SHA256SUMS.txt'] = strToU8(sums.join('\n') + '\n')
  return { name: `${base}_Freigabe.zip`, zip: zipSync(all, opts), state, diff, files: [...files, 'SHA256SUMS.txt'], notes }
}

/**
 * Paket zum Prüfen öffnen: Dateien aus dem ZIP, auch aus einem ZIP darin (Freigabebündel, Hersteller-Archive). Bei einem eigenen
 * Bündel bleiben Zeichnungen und Berichte draußen, dafür zählen die Prüfsummen, und der Stand darin ist zum Vergleichen da.
 */
export async function openPackage(zip: Uint8Array): Promise<{ files: PackageFile[]; state?: ReleaseState; sums?: PackageCheck }> {
  const budget = { left: ZIP_LIMITS.total }, read = (z: Uint8Array) => zipEntries(z).filter(f => !f.name.endsWith('/') && !/(^|\/)(__MACOSX\/|\._)/.test(f.name)).map(f => ({ name: f.name, data: unpack(z, f, budget) }))
  const top = read(zip), at = (n: string) => top.find(f => f.name === n)?.data
  let own: ReleaseState | undefined
  try { const s = JSON.parse(fileText(at('Stand.json') ?? new Uint8Array())); if (s?.boardlab === 'Freigabe') own = cleanRelease(s) ?? undefined } catch { /* fremdes Paket */ }
  let sums: PackageCheck | undefined
  const list = at('SHA256SUMS.txt'), want = new Map(fileText(list ?? new Uint8Array()).split(/\r?\n/).map(l => /^([0-9a-f]{64}) [ *](.+)$/.exec(l)).filter(m => !!m).map(m => [m[2], m[1]]))
  // Eigenes Bündel auch dann, wenn nur noch die Prüfsummen vom Stand wissen: Er fehlt dann oder ist unlesbar
  if ((own || want.has('Stand.json')) && list) {
    const bad: string[] = []
    for (const f of top) if (f.name !== 'SHA256SUMS.txt' && want.get(f.name) !== await sha256(f.data)) bad.push(f.name)
    bad.push(...[...want.keys()].filter(k => !top.some(f => f.name === k)).map(k => k + ' (fehlt)'))
    sums = bad.length ? { area: 'Prüfsummen', kind: 'sums', state: 'fail', count: bad.length, file: 'SHA256SUMS.txt', text: `Seit dem Erstellen verändert: ${bad.slice(0, 6).join(', ')}${bad.length > 6 ? ` und ${bad.length - 6} weitere` : ''}` } : { area: 'Prüfsummen', kind: 'sums', state: 'ok', count: want.size, file: 'SHA256SUMS.txt', text: `alle ${want.size} Dateien des Bündels unverändert` }
  } else if (own) sums = { area: 'Prüfsummen', kind: 'sums', state: 'unknown', count: 1, text: 'nicht geprüft: SHA256SUMS.txt fehlt im Bündel. Ob nach dem Erstellen etwas geändert wurde, lässt sich nicht feststellen.' }
  const files = top.filter(f => !own || /^(Fertigung|Bestueckung)\//.test(f.name) && !/\.(?:txt|html)$/i.test(f.name)).flatMap(f => /\.zip$/i.test(f.name) ? read(f.data).map(x => ({ name: x.name, content: fileText(x.data) })) : [{ name: f.name, content: fileText(f.data) }])
  return { files, ...(own ? { state: own } : {}), ...(sums ? { sums } : {}) }
}
