// Freigaben der Arbeitsschritte: gelten für genau den freigegebenen Stand, überstehen Speichern und Laden, nennen danach, was sich
// geändert hat, und bleiben von allem unberührt, was nicht zum Schritt gehört.
//   npx tsx tests/approvals.ts
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { approvalGaps, approvalsOf, approvalState, APPROVAL_STEPS, approve, canon, changeText, digest, notReady, revoke, sumOf } from '../src/core/review/approvals'
import { loadProject, saveProject } from '../src/core/edit/project'
import { moveFootprint } from '../src/core/edit/edit'
import { rulesOf } from '../src/core/rules'
import { setNetCurrent } from '../src/core/current/ampacity'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const demo = importKicadPcb(demoKicadPcb(), 'Demo'), all = (b: Board) => APPROVAL_STEPS.reduce((x, s) => approve(x, s.id, 1000), b)
const states = (b: Board) => APPROVAL_STEPS.map(s => approvalState(b, s.id).state).join(' ')

ok(states(demo) === 'none none none none none', 'ohne Freigabe gilt kein Schritt als freigegeben')
ok(approvalGaps(demo).length === 5, 'die Bestellung nennt alle fünf')
const full = all(demo)
ok(states(full) === 'ok ok ok ok ok' && approvalGaps(full).length === 0 && approvalState(full, 'spec').at === 1000, 'freigegeben mit Zeitpunkt')
ok(states(loadProject(saveProject(full))) === 'ok ok ok ok ok', 'Speichern und Laden ändert keine Prüfsumme')

const i = full.footprints.findIndex(f => f.ref === 'R5')
const moved = moveFootprint(full, i, { x: 1, y: 0 })
ok(approvalState(moved, 'placement').state === 'changed' && approvalState(moved, 'spec').state === 'ok' && approvalState(moved, 'schematic').state === 'ok', 'Bauteil verschoben: Platzierung geändert, Vorgabe und Schaltplan gelten weiter')
ok(changeText(approvalState(moved, 'placement').changes).join() === 'Bauteile: R5 geändert', 'genannt wird genau das Bauteil: ' + changeText(approvalState(moved, 'placement').changes).join())
ok(approvalState(moved, 'fab').state === 'changed', 'auch die Fertigung gilt dann nicht mehr')
ok(states(moveFootprint(moved, i, { x: -1, y: 0 })).split(' ')[2] === 'ok', 'zurückgeschoben gilt die Freigabe wieder')

const t0 = full.tracks[0], net = full.nets[t0.net].replace(/^\//, ''), wide = { ...full, tracks: [{ ...t0, w: t0.w + 0.1 }, ...full.tracks.slice(1)] }
ok(changeText(approvalState(wide, 'routing').changes).join() === `Netze: ${net} geändert` && approvalState(wide, 'placement').state === 'ok', 'Bahn verbreitert: nur dieses Netz')
ok(approvalState({ ...full, tracks: [...full.tracks].reverse() }, 'routing').state === 'ok', 'andere Reihenfolge derselben Bahnen ist keine Änderung')
const amps = { ...full, rules: setNetCurrent(rulesOf(full), '+12V', 5) }
ok(changeText(approvalState(amps, 'spec').changes).join() === 'Regeln: Strom in +12V neu', 'Strom je Netz gehört zur Vorgabe')
ok(approvalState({ ...full, rules: { ...rulesOf(full), netColors: { gnd: '#fff' } } }, 'spec').state === 'ok', 'Netzfarben zählen nicht')
ok(approvalState({ ...full, look: { mask: 'black' } }, 'fab').state === 'changed' && approvalState({ ...full, look: { mask: 'black' } }, 'routing').state === 'ok', 'Lackfarbe zählt nur zur Fertigung')
const val = { ...full, footprints: full.footprints.map((f, k) => k === i ? { ...f, value: '4k7' } : f) }
ok(approvalState(val, 'schematic').state === 'changed' && approvalState(val, 'placement').state === 'ok', 'neuer Wert: Schaltplan geändert, Platzierung nicht')
ok(approvalState({ ...full, footprints: full.footprints.map(f => ({ ...f, drawn: true, body: undefined, loss: { fsw: 1e5 } as never })) }, 'fab').state === 'ok', '3D-Modelle und Verlustdaten zählen nicht')
const less = { ...full, footprints: full.footprints.filter((_, k) => k !== i) }
ok(changeText(approvalState(less, 'placement').changes).join() === 'Bauteile: R5 entfernt', 'entferntes Bauteil wird genannt')

const again = approve(moved, 'placement', 2000)
ok(approvalState(again, 'placement').state === 'ok' && approvalState(again, 'fab').state === 'changed', 'neu freigeben gilt nur für diesen Schritt')
ok(approvalState(revoke(full, 'fab'), 'fab').state === 'none' && !('approvals' in APPROVAL_STEPS.reduce((b, s) => revoke(b, s.id), full)), 'zurücknehmen; ohne Freigabe bleibt kein leeres Feld')
const empty = emptyBoard('leer', 50, 40)
ok(!!notReady(empty, 'routing') && !!notReady(empty, 'placement') && !!approvalState(empty, 'fab').missing && !notReady(empty, 'spec'), 'ein leerer Entwurf: nur die Vorgabe lässt sich freigeben')
ok(Object.keys(approvalsOf({ approvals: { spec: { at: 'x' }, fab: 3, routing: { at: 1, parts: { Netze: { a: 5 } } } } as never })).length === 0, 'unlesbare Freigaben gelten nicht')
ok(canon({ b: 1.00000001, a: undefined, c: -0 }) === canon({ c: 0, b: 1 }) && sumOf([1, 2]) !== sumOf([2, 1]) && sumOf('x').length > 6, 'Prüfsumme: Reihenfolge der Felder und Rundung egal')
const twin = digest({ ...demo, footprints: [demo.footprints[0], { ...demo.footprints[0], ref: demo.footprints[0].ref }] }, 'placement')
ok(Object.keys(twin.Bauteile).length === 2, 'gleiche Bezeichner überdecken sich nicht')

// Alles, was Lack, Schablone oder Prüfnetzliste ändert, hebt die Freigabe der Fertigung auf – und nur sie
{
  const pad = (c: object): Board => ({ ...full, footprints: full.footprints.map((f, k) => k === i ? { ...f, pads: f.pads.map((p, q) => q ? p : { ...p, ...c }) } : f) })
  for (const [what, b] of [['Pastenrand', pad({ pasteMargin: -0.1 })], ['Pastenanteil', pad({ pasteRatio: -0.1 })], ['Lötstopp-Aufweitung des Pads', pad({ maskGrow: 0.3 })], ['Pad ohne Paste', pad({ layers: ['F.Cu', 'F.Mask'] })], ['Netz am Pad', pad({ net: 0 })], ['Prüfpunkt statt Bauteil', { ...full, footprints: full.footprints.map((f, k) => k === i ? { ...f, role: 'test' as const } : f) }]] as [string, Board][])
    ok(approvalState(b, 'fab').state === 'changed' && changeText(approvalState(b, 'fab').changes).join() === 'Bauteile: R5 geändert' && approvalState(b, 'placement').state === 'ok' && approvalState(b, 'routing').state === 'ok', `${what}: Fertigung geändert, Platzierung und Bahnen gelten weiter`)
}

console.log(failed ? `${failed} FEHLER` : 'Alle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
