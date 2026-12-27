// Alle Prüfungen des Programms über eine Platine laufen lassen und jeden Befund auf einen festen Schlüssel bringen:
// Bereich:Schwere:Art. Die Art kommt aus dem Programm (DrcKind, Regel der Entwurfsprüfung, Kennung des Bestellpunkts); wo es nur
// einen Titel gibt, ordnet ihn die Tabelle ARTEN zu. So lässt sich „genau dieser Befund und sonst nichts Neues" vergleichen.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classify, type PkgInfo } from '../../src/core/packages'
import type { Board } from '../../src/core/model'
import { runChecks } from '../../src/core/checks'
import { DRC_LABEL, DRC_ORDER, runDrc } from '../../src/core/drc'
import { designReview } from '../../src/core/review/review'
import { ercIssues } from '../../src/core/review/waiverReport'
import { compareLines, compareSchematicBoard } from '../../src/core/schematic/compare'
import { orderCheck } from '../../src/core/export/order'
import { dfmReport } from '../../src/core/dfm/findings'
import { DFM_ORDER } from '../../src/core/dfm/types'
import { analyzeEmc } from '../../src/core/emc/analyze'
import { trackLoads } from '../../src/core/current/ampacity'
import { autoPowers } from '../../src/core/thermal/autoPower'
import { runBench } from '../../src/core/review/benchState'
import { benchFindings } from '../../src/core/review/findings'
import { exportGerbers, fabOptionsFor } from '../../src/core/export/gerber'
import { jlcBomCsv, jlcCplCsv } from '../../src/core/export/jlc'
import { checkPackage, type PackageFile } from '../../src/core/export/packageCheck'
import type { Katalog } from './kit'

export interface Befund { key: string; text: string }
export interface Muster { name: string; was: string; board: Board; katalog: Katalog; /** erwartete Hinweise der sauberen Platine, je Schlüssel die Anzahl */ hinweise: Record<string, number>
  /** bekannter Fehlalarm in den Hinweisen: was er ist und wie die Hinweise ohne ihn aussehen */ fehlalarm?: { was: string; ohne: Record<string, number> } }

/** Titel → Art. Reihenfolge zählt; was nirgends passt, behält den Titel ohne Zahlen und fällt damit als neu auf. */
const ARTEN: Record<string, [RegExp, string][]> = {
  platine: [
    [/^Import-Hinweis/, 'import'], [/freigegeben$/, 'freigegeben'], [/^Platine .* mm$/, 'format'], [/zu schmal für/, 'bahn-schmal'], [/zu wenige Vias/, 'zu-wenig-vias'], [/nicht vollständig geprüft/, 'teilgeprueft'],
    [/^Versorgungsnetz .*Engstelle/, 'engstelle'], [/^Strom nicht geprüft/, 'strom-offen'], [/^Doppelte Bauteil/, 'doppelt'], [/ohne Netzanschluss/, 'ohne-netz'], [/„nicht bestücken["“]/, 'nicht-bestuecken'],
    [/^Lose Bahnenden/, 'lose-enden'], [/^Bahnen zwischen den Pads/, 'zwischen-pads'], [/^Paar .* läuft getrennt/, 'paar-getrennt'], [/^Versorgung .* dünn geführt/, 'versorgung-duenn'], [/^U\d+: Kondensator .* weit vom Anschluss/, 'modul-kondensator'], [/: kein Kondensator an /, 'modul-ohne-kondensator'],
    [/zerschneide/, 'ebene-zerschnitten'], [/^Signale in einer Versorgungsfläche/, 'signal-in-versorgung'], [/führt Signale und Masse$/, 'signallage-masse'], [/^Kupferfläche .* hängt an nichts/, 'flaeche-lose'], [/^Quarzleitungen/, 'quarz-ungleich'], [/HF-Leitung$/, 'hf-abstand']
  ],
  plan: [
    [/^Netz .*(arbeiten|arbeitet|speisen|hängt an|teilen sich|zieht eine)/, 'pin-arten'], [/darf laut Symbol nicht beschaltet/, 'nc-beschaltet'], [/^(Netz .* hat keine Quelle|Versorgungsnetze ohne Quelle)/, 'ohne-quelle'], [/niemand legt den Pegel fest/, 'pegel-offen'],
    [/LED ohne Vorwiderstand/, 'led'], [/I²C-Leitung ohne Pull-up/, 'i2c'], [/kein Abblockkondensator/, 'abblock'], [/Symbolzeichnung fehlt/, 'symbol-fehlt'], [/^Die Netze .* verbunden|^Die Netze/, 'netze-verbunden'], [/hat nur einen Anschluss/, 'ein-anschluss'], [/ist ein Ausgang und liegt fest an/, 'ausgang-fest'],
    [/als „nicht angeschlossen" markiert/, 'nc-marke'], [/^Draht ohne Anschluss/, 'draht-lose'], [/hängt an keinem Pin/, 'beschriftung-lose'], [/ist doppelt vergeben/, 'doppelt'], [/nicht angeschlossen/, 'pin-offen']
  ],
  bestellung: [
    [/^Fertigungsdaten gesperrt/, 'gesperrt'], [/^Bezeichner doppelt/, 'doppelt'], [/^Format/, 'format'], [/^Drehung für JLCPCB korrigiert/, 'drehung-korrigiert'], [/^Unterseite: Drehung/, 'unterseite'], [/^SMD und Durchsteck/, 'gemischt'], [/^Feinraster/, 'passermarken'],
    [/bedrahtet/, 'handbestueckung'], [/^Keine Bauteile/, 'keine-teile'], [/nicht lieferbar/, 'nicht-lieferbar'], [/„Extended"/, 'extended'], [/nicht gegen den Katalog/, 'ohne-katalog'], [/nur zum Teil abgeglichen/, 'teil-abgleich'], [/veraltet/, 'pruefung-veraltet'], [/[Ii]mpedanz/, 'impedanz']
  ],
  emv: [
    [/Massenetz am Namen/, 'masse-geraten'], [/^Antenne nicht bewertet/, 'antenne'], [/^(Netzspannung|Abstand Netzspannung).* mm/, 'netz-abstand'], [/^Kein Kleinspannungskupfer/, 'netz-allein'], [/nicht vom Stromnetz getrennt/, 'nicht-getrennt'], [/^Keine Signalbahnen/, 'keine-signale'],
    [/^Keine Massefläche/, 'keine-massefläche'], [/der Bahnlänge ohne Bezugsfläche/, 'ohne-bezug'], [/die Bezugsfläche verlässt/, 'verlaesst-bezug'], [/mit einem Schlitz in der Bezugsfläche/, 'schlitz'], [/große Stromschleife/, 'schleife'], [/(sind|ist) nicht gefüllt/, 'ungefuellt'],
    [/^Lagenaufbau nicht beurteilt/, 'aufbau-offen'], [/^Massefläche fehlt/, 'aufbau-masse'], [/^Signallage ohne durchgehende/, 'aufbau-signallage'], [/^Schaltschleifen nicht geprüft/, 'hotloop-fehler'], [/kein Abblockkondensator an/, 'abblock-fehlt'], [/nur nach Luftlinie/, 'abblock-luftlinie'],
    [/Abblockkondensatoren an .* nicht geprüft/, 'abblock-offen'], [/ohne kurzen Kupferweg/, 'abblock-weit'], [/nur ein großer Kondensator/, 'abblock-gross'], [/Abblockkondensator.*(weit|mm)/, 'abblock-weit'], [/Schaltschleife nicht bestimmbar/, 'hotloop-offen'], [/Schaltschleife .* mm²/, 'hotloop'], [/Bezugslage|Rückweg|Via/, 'rueckweg-via'], [/\d+ Lagen?|einlagig/, 'aufbau']
  ]
}
/**
 * Auskunftszeilen: Sie sagen nur, was hergeleitet oder nicht geprüft wurde, und dürfen auf jeder Platine stehen – aber nur als „info".
 * Steigt eine davon zur Warnung auf, fällt das hier als neuer Befund auf.
 */
export const AUSKUNFT = new Set(['platine:info:strom-offen', 'entwurf:info:voltages', 'entwurf:info:derating-offen', 'entwurf:info:power-offen', 'bestellung:info:handbestueckung', 'bestellung:info:teil-abgleich', 'bestellung:info:drehung-korrigiert', 'bestellung:info:unchecked', 'emv:info:abblock-offen', 'paket:unknown:Drehung der Bauteile'])
export const art = (bereich: string, titel: string) => ARTEN[bereich]?.find(([re]) => re.test(titel))?.[1] ?? titel.replace(/\d+([.,]\d+)?/g, '#').slice(0, 70)

/** Woran sich eine Prüfung erkennen lässt, die es im Programm gibt – für die Lückenliste. Neue Regeln tauchen von selbst auf. */
export function alleArten(): string[] {
  const src = (f: string) => readFileSync(fileURLToPath(new URL(`../../src/core/${f}`, import.meta.url)), 'utf8'), out: string[] = DRC_ORDER.map(k => `drc:${k}`)
  // Regeln der Entwurfsprüfung: alle Kennungen aus src/core/review, die an add(…) oder rule stehen
  const regeln = new Set(['pinout', 'voltages', 'derate-keramik', 'derate-elko'])
  for (const f of ['review.ts', 'esp32.ts', 'physics.ts', 'derating.ts', 'power.ts', 'strapping.ts', 'wiring.ts', 'valueRules.ts', 'gateRules.ts', 'pinRules.ts', 'chipReview.ts']) for (const m of src(`review/${f}`).matchAll(/'([a-z0-9]+-[a-z0-9-]*[a-z0-9])'/g)) regeln.add(m[1])
  out.push(...[...regeln].map(r => `entwurf:${r}`))
  const ids = new Set([...src('export/order.ts').matchAll(/id: '([a-z-]+)'/g)].map(m => m[1])); for (const k of ['drc-warn', 'dfm-warn', 'weak-tracks']) ids.delete(k)
  for (const k of ['value', 'package', 'voltage', 'grade', 'pinout', 'mount', 'mpn']) ids.add(`part-${k}`)
  out.push(...[...ids].map(i => `bestellung:${i}`))
  for (const [b, l] of Object.entries(ARTEN)) for (const [, a] of l) out.push(`${b}:${a}`)
  out.push(...DFM_ORDER.map(k => `dfm:${k}`))
  out.push('vergleich:pin', 'vergleich:nur-plan', 'vergleich:nur-platine', 'strom:weak', 'strom:tight', 'waerme:grenze', 'pruefstand:rail', 'pruefstand:stress', 'pruefstand:heat')
  for (const a of PAKET) out.push(`paket:${a}`)
  return [...new Set(out)]
}
const PAKET = ['Kupfer', 'Lötstopp', 'Lotpaste', 'Bestückungsdruck', 'Platinenkontur', 'Bohrungen', 'Prüfnetzliste', 'Gerber-Jobdatei', 'Stückliste', 'Bestückungsliste', 'Verbindungen', 'Dateiname']

export const pakages = (b: Board) => new Map<string, PkgInfo>(b.footprints.map(f => [f.ref, classify(f)]))
/** Alle Befunde außer dem Fertigungspaket. „ok"-Zeilen sind keine Befunde. */
export function befunde(b: Board, katalog: Katalog): Befund[] {
  const out: Befund[] = [], add = (key: string, text: string) => out.push({ key, text })
  const drc = runDrc(b)
  for (const v of drc.violations) add(`drc:${v.severity}:${v.kind}`, `${DRC_LABEL[v.kind]}: ${v.text} (${v.at.x.toFixed(2)}/${v.at.y.toFixed(2)})`)
  // Zeilen, die nur die Regelprüfung wiederholen, zählen nicht doppelt
  for (const f of runChecks(b, drc)) if (f.severity !== 'ok' && !f.drc) add(`platine:${f.severity}:${art('platine', f.title)}`, `${f.title} – ${f.detail}`)
  for (const f of designReview(b)) if (f.severity !== 'ok') add(`entwurf:${f.severity}:${f.rule}`, `${f.title} – ${f.detail}`)
  for (const i of ercIssues(b)) add(`plan:${i.level}:${art('plan', i.text)}`, i.text)
  if (b.schematic) {
    const r = compareSchematicBoard(b), lines = compareLines(r).join(' · ')
    for (const p of r.pins) add('vergleich:error:pin', `${JSON.stringify(p)}`)
    for (const p of r.onlySch) if (!p.note) add('vergleich:error:nur-plan', `${p.ref} ${lines}`)
    for (const p of r.onlyPcb) if (!p.note) add('vergleich:error:nur-platine', `${p.ref} ${lines}`)
  }
  // Fertigung und Bestückung kommt in der Bestellung nur als Sammelzeile; hier zählt jeder Punkt einzeln
  for (const f of dfmReport(b, drc).warnings) add(`dfm:warn:${f.id}`, `${f.title} – ${f.detail}`)
  for (const i of orderCheck(b, katalog, 5).items) {
    // „review-…" wiederholt die Fehler der Entwurfsprüfung, die oben schon als „entwurf" zählen
    if (i.level === 'ok' || i.id === 'drc-warn' || i.id === 'dfm-warn' || i.id?.startsWith('review-') || /^Regelprüfung:/.test(i.title) || i.id === 'weak-tracks' || (i.level === 'stop' && /Anschlussbelegung passt nicht/.test(i.title))) continue
    add(`bestellung:${i.level}:${i.id ?? art('bestellung', i.title)}`, `${i.title} – ${i.detail}`)
  }
  const emc = analyzeEmc(b)
  for (const f of emc.findings) if (f.severity !== 'ok') add(`emv:${f.severity}:${art('emv', f.title)}`, `${f.title} – ${f.detail}`)
  if (emc.stackVerdict.level !== 'ok') add(`emv:${emc.stackVerdict.level}:${art('emv', emc.stackVerdict.title)}`, `${emc.stackVerdict.title} – ${emc.stackVerdict.text}`)
  for (const l of trackLoads(b)) if (l.level !== 'ok') add(`strom:${l.level === 'weak' ? 'warn' : 'info'}:${l.level}`, `${l.name}: ${l.current} A, schwächstes Stück ${l.minCap.toFixed(2)} A`)
  for (const p of autoPowers({ board: b, pkgs: pakages(b) })) if (p.w !== undefined && p.pMax !== undefined && p.w > p.pMax) add('waerme:warn:grenze', `${p.ref}: ${p.w.toFixed(3)} W, erlaubt ${p.pMax.toFixed(3)} W (${p.pMaxFrom})`)
  if (b.bench) {
    const r = runBench({ board: b, state: b.bench, trials: [], load: 'typ' })
    for (const f of benchFindings(r.now, r, 'typ')) if (f.state === 'error' || f.state === 'warn') add(`pruefstand:${f.state}:${f.id.split(':')[0]}`, `${f.title} – ${f.text}`)
  }
  return out
}
/** Fertigungsdateien, wie sie ins Paket gehen */
export function paketDateien(b: Board): PackageFile[] {
  const base = b.name.replace(/[^\w.-]+/g, '_')
  return [...exportGerbers(b, fabOptionsFor(b)).map(f => ({ name: f.name, content: f.content })), { name: `${base}_BOM_JLC.csv`, content: '\uFEFF' + jlcBomCsv(b) }, { name: `${base}_CPL_JLC.csv`, content: '\uFEFF' + jlcCplCsv(b) }]
}
export function paketBefunde(b: Board, files = paketDateien(b)): Befund[] {
  return checkPackage(b, files, fabOptionsFor(b), 0.1).filter(c => c.state !== 'ok').map(c => ({ key: `paket:${c.state}:${PAKET.find(a => c.area.startsWith(a)) ?? c.area}`, text: `${c.area}: ${c.text}` }))
}
export const zaehlen = (l: Befund[]) => { const m: Record<string, number> = {}; for (const b of l) if (!AUSKUNFT.has(b.key)) m[b.key] = (m[b.key] ?? 0) + 1; return m }
/** Unterschied zweier Zählungen: was dazukommt (+) und was wegfällt (−) */
export function neu(vor: Record<string, number>, nach: Record<string, number>): Record<string, number> {
  const d: Record<string, number> = {}
  for (const k of new Set([...Object.keys(vor), ...Object.keys(nach)])) { const n = (nach[k] ?? 0) - (vor[k] ?? 0); if (n) d[k] = n }
  return d
}
