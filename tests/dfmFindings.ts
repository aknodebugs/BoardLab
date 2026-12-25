// Fertigungsprüfung in Liste, Freigaben, Bestellampel und Werkzeug:  npx tsx tests/dfmFindings.ts
import { dfmFindings, dfmReport } from '../src/core/dfm/findings'
import { groupFindings, sortFindings } from '../src/core/checkList'
import { runDrc } from '../src/core/drc'
import type { Finding } from '../src/core/checks'
import { orderCheck } from '../src/core/export/order'
import { addWaiver, makeWaiver, sanitizeWaivers } from '../src/core/review/waivers'
import { openWarnings, waiverEntries } from '../src/core/review/waiverReport'
import { Session } from '../src/mcp/session'

import { emptyBoard } from '../src/core/schematic/toBoard'
import { add, rotate } from '../src/core/geom'
import type { Board, Footprint, Pad, Side, Vec2 } from '../src/core/model'

const base = (w = 80, h = 60): Board => { const b = emptyBoard('t', w, h); b.nets = ['', 'A', 'B', 'GND', 'C']; return b }
const pad = (num: string, x: number, y: number, w: number, h: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const fp = (ref: string, lib: string, at: Vec2, pads: Pad[], more: Partial<Footprint> = {}): Footprint => {
  const rot = more.rot ?? 0, side: Side = more.side ?? 'top', flip = (l: string) => side === 'bottom' && !pads.some(p => p.type === 'thru') ? l.replace(/^F\./, 'B.') : l
  return { ref, value: '', lib, at, rot, side, pads: pads.map(p => ({ ...p, rot: p.rot + rot, at: add(at, rotate(p.local, rot)), layers: p.layers.map(flip) })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p.type === 'thru'), ...more }
}
const R0402 = (ref: string, x: number, y: number, n1 = 1, n2 = 2, more: Partial<Footprint> = {}) => fp(ref, 'Resistor_SMD:R_0402_1005Metric', { x, y }, [pad('1', -0.5, 0, 0.55, 0.6, n1), pad('2', 0.5, 0, 0.55, 0.6, n2)], more)
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
/** drei Paare 0402 mit 0,1 mm Abstand (Warnung) */
const tight = () => { const b = base(); for (const [k, x] of [[1, 10], [3, 20], [5, 30]]) b.footprints.push(R0402('R' + k, x, 10), R0402('R' + (k + 1), x, 10.7)); return b }
const gap = (b: Board) => dfmReport(b).warnings.find(f => f.id === 'partGap')

console.log('Befunde')
{
  const b = tight(), g = gap(b)!
  ok(!!g && g.title === 'Bauteile stehen sehr eng: 3 Paare' && g.spots.length === 3, 'eine Zeile für drei Paare, die Zahl sagt, was sie zählt')
  ok(!!g.at && Math.abs(g.at.x - 10) < 1 && g.refs?.join() === 'R1,R2' && g.spots.every(s => s.refs?.length === 2), 'Ort und Bauteile für den Sprung ins Layout, je Stelle eigene')
  ok(/Grenze: /.test(g.source ?? '') && /JLCPCB/.test(g.source ?? ''), 'Grenze und Fundstelle stehen dabei')
  const all = dfmFindings(dfmReport(b)), okRow = all.find(f => f.severity === 'ok')
  ok(!!okRow && !/Abstand der Bauteile/.test(okRow.detail) && /Hier nicht nötig: .*Nutzen/.test(okRow.detail), '„ohne Befund" nennt die Prüfung mit Befund nicht, Überflüssiges steht getrennt')
  const open = all.find(f => /nicht geprüft/.test(f.title))
  ok(!!open && open.severity === 'info' && /Bestückungsdruck/.test(open.detail), 'Datei ohne Bestückungsdruck: „nicht geprüft", nicht „in Ordnung"')
}

console.log('Nichts doppelt zur Regelprüfung')
{
  const b = base(); b.footprints.push(R0402('R1', 10, 10), R0402('R2', 10, 10.2), R0402('R3', 30, 10), R0402('R4', 30, 10.7))
  const drc = runDrc(b), alone = dfmReport(b), beside = dfmReport(b, drc)
  ok(drc.violations.some(v => v.kind === 'overlap' && v.refs?.includes('R1')), 'Ausgangslage: Die Regelprüfung meldet R1 und R2 als Kollision')
  const has = (r: typeof alone, p: string) => [...r.warnings, ...r.hints].some(f => f.spots.some(s => s.refs?.join() === p))
  ok(has(alone, 'R1,R2') && !has(beside, 'R1,R2') && has(beside, 'R3,R4') && beside.inDrc > 0, 'neben der Regelprüfung fehlt genau dieses Paar, das andere bleibt')
  const texts = beside.warnings.map(f => f.detail).join(' ')
  ok(/R3–R4/.test(texts) && !/R1–R2/.test(texts), 'auch der Text nennt nur noch das verbliebene Paar')
  const e = base(); e.tracks.push({ a: { x: 5, y: 0.15 }, b: { x: 20, y: 0.15 }, w: 0.2, layer: 'F.Cu', net: 1 })
  const ed = runDrc(e)
  ok(dfmReport(e).warnings.some(f => f.id === 'edgeCopper') && ed.violations.some(v => v.kind === 'edge') && !dfmReport(e, ed).warnings.some(f => f.id === 'edgeCopper'), 'Kupfer an der Kante steht nur einmal da')
}

console.log('Gemerktes Ergebnis')
{
  // Lackfarbe und Kupferdicke ändern die Grenzen, ohne dass sich ein Bauteil bewegt
  const b = base(); b.footprints.push(fp('U1', 'x:IC', { x: 20, y: 20 }, [pad('1', 0, 0, 0.3, 1, 1), pad('2', 0.52, 0, 0.3, 1, 2)]))
  const web = (x: Board) => dfmReport(x).hints.some(f => f.id === 'maskWeb'), green = web(b)
  ok(!green && web({ ...b, look: { mask: 'black' } }) && !web(b), 'Lötstoppsteg 0,12 mm: grün in Ordnung, nach dem Wechsel auf Schwarz gemeldet')
  b.look = { mask: 'white' }; const white = web(b); b.look = undefined
  ok(white && !web(b), 'auch wenn die Farbe an derselben Platine geändert wird')
  ok(web({ ...b, copperThickness: Object.fromEntries(b.copperLayers.map(l => [l, 0.07])) }), '70 µm Kupfer: Steg mindestens 0,20 mm, neu gerechnet')
}

console.log('Freigaben je Stelle')
{
  let b = tight(); const all = gap(b)!.waive
  b = { ...b, waivers: addWaiver(b.waivers, makeWaiver(all[0], 'von Hand bestückt')) }
  const g = gap(b)!
  ok(g.spots.length === 2 && !/R1–R2/.test(g.detail) && dfmReport(b).waived.length === 1, 'eine Stelle freigegeben: zwei bleiben, die freigegebene ist weg')
  for (const w of all.slice(1)) b = { ...b, waivers: addWaiver(b.waivers, makeWaiver(w, 'von Hand bestückt')) }
  ok(!gap(b) && dfmReport(b).waived.length === 3, 'alle Stellen freigegeben: keine Warnung mehr')
  const more = { ...b, footprints: [...b.footprints, R0402('R7', 40, 10), R0402('R8', 40, 10.7)] }
  ok(gap(more)?.spots.length === 1, 'ein neues enges Paar meldet sich trotz Freigabe der alten')
  ok(waiverEntries(b).every(e => e.state === 'aktiv') && waiverEntries({ ...b, footprints: b.footprints.slice(2) }).filter(e => e.state === 'verwaist').length === 1, 'Freigabe zu entferntem Paar ist verwaist')
  ok(sanitizeWaivers(JSON.parse(JSON.stringify(b.waivers)))?.length === 3, 'Freigaben überstehen Speichern und Laden')
}

console.log('Reihenfolge und Gruppen')
{
  const f = (severity: Finding['severity'], category: Finding['category'], title: string, more: Partial<Finding> = {}): Finding => ({ severity, category, title, detail: '', ...more })
  const l = sortFindings([f('ok', 'Schaltung', 'o'), f('info', 'Daten', 'dnp'), f('warn', 'Strom', 's1', { group: 'width' }), f('warn', 'Fertigung', 'druck', { drc: 'silk' }), f('info', 'Schaltung', 'A: 1 Punkt nicht geprüft'), f('warn', 'Fertigung', 'via'), f('warn', 'Strom', 's2', { group: 'width' }), f('warn', 'Schaltung', 'pull'), f('error', 'Fertigung', 'kurz'), f('warn', 'Strom', 's3', { group: 'width' }), f('info', 'Schaltung', 'B: 2 Punkte nicht geprüft')])
  ok(l.map(x => x.title[0]).join('') === 'kpvdsssABdo', 'Fehler, dann Schaltung, Lötfehler, Schönheitsfehler, Strom; nicht Geprüftes vor den Hinweisen')
  const g = groupFindings(l), head = [...g.values()].filter(x => x)
  ok(head.length === 1 && head[0]!.idx.length === 3 && /3 Versorgungsnetze/.test(head[0]!.title), 'drei gleichartige Zeilen werden eine Gruppe, zwei nicht')
}

console.log('Bestellampel und Werkzeug')
{
  const b = tight(), it = orderCheck(b).items.filter(i => i.id === 'dfm-warn')
  ok(it.length === 1 && it[0].level === 'warn' && /Bauteile stehen sehr eng/.test(it[0].detail), 'eine Sammelzeile in der Bestellampel')
  ok(!orderCheck(base()).items.some(i => i.id === 'dfm-warn'), 'ohne Warnung keine Zeile')
  const ow = openWarnings(b).filter(w => w.area === 'dfm')
  ok(ow.length === 3 && ow[0].key === 'dfm|partGap|near|warn|R1,R2', 'jede Stelle ist mit festem Schlüssel freigebbar')
  const s = new Session() as unknown as { board: Board; runChecks(a: object): { verdict: string; manufacturing: { warnings: number; first: { title: string }[]; not_checked: string[] } }; acceptWarning(a: object): unknown }
  s.board = b
  const r = s.runChecks({})
  ok(r.manufacturing.warnings >= 1 && r.manufacturing.first[0].title.startsWith('Bauteile stehen') && r.manufacturing.not_checked.length > 0 && r.verdict !== 'bestellfertig', 'run_checks nennt Warnungen und nicht Geprüftes')
  s.acceptWarning({ action: 'accept', keys: ow.map(w => w.key), reason: 'wird von Hand bestückt' })
  ok(s.runChecks({}).manufacturing.warnings === r.manufacturing.warnings - 1, 'accept_warning nimmt die Stellen heraus')
}
console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
