// Ausführung der Platine im Schritt „Ansicht": Lack, Vias, Dicke, Kupfer, Bestellangaben, Bewertung der Paare:  npx tsx tests/uiFinish.ts
import type { Board, Via } from '../src/core/model'
import type { PairElectrics } from '../src/core/current/overview'
import { chooseStackup, copperOf, MASK_LABEL, orderLines, orderText, setCopper, setLook, setThickness, setViaCover, silkInk, viaCover, type MaskKey } from '../src/core/edit/look'
import { stackupOf } from '../src/core/stackup'
import { pairView, splitPairs } from '../src/renderer/src/pairsText'
import { MASKS } from '../src/renderer/src/three/paint'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const via = (m: Partial<Via> = {}): Via => ({ at: { x: 1, y: 1 }, d: 0.6, drill: 0.3, net: 1, ...m })
const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
const board = (more: Partial<Board> = {}): Board => ({
  name: 'Test', source: 'boardlab', thickness: 1.6, copperLayers: L4, copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 }, outline: [], bbox: { minX: 0, minY: 0, maxX: 50, maxY: 30 },
  graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: [''], warnings: [], ...more
})

console.log('Lack und Druckfarbe')
{
  const b = board(), c = setLook(b, { mask: 'black' })
  ok(c.look?.mask === 'black' && c.look.finish === undefined, 'nur die gewählte Angabe gilt als bekannt, die Oberfläche bleibt offen')
  ok(setLook(c, { finish: 'enig' }).look?.mask === 'black' && setLook(c, { finish: 'enig' }).fabCompare?.finish === 'enig', 'Oberfläche gilt auch für den Fertigervergleich')
  const lum = (h: string) => parseInt(h.slice(1, 3), 16)
  ok((Object.keys(MASK_LABEL) as MaskKey[]).every(k => (silkInk(k).ink === 'white') === (lum(MASKS[k].silk) > 128) && MASKS[k].label === MASK_LABEL[k]) && Object.keys(MASKS).length === 7, 'sieben Farben; genannte Druckfarbe wie in der 3D-Ansicht')
}

console.log('Vias')
{
  const b = board({ vias: [via(), via({ tentTop: false, tentBottom: false }), via({ tentTop: false }), via({ span: ['In1.Cu', 'In2.Cu'], tentTop: false, tentBottom: false }), via({ span: ['F.Cu', 'In1.Cu'], tentTop: false })] }), v = viaCover(b)
  ok(v.total === 5 && v.covered === 2 && v.open === 2 && v.half === 1, `abgedeckt ${v.covered}, offen ${v.open}, einseitig ${v.half}: verdeckte Vias zählen als abgedeckt, Sackloch nur auf seiner Seite`)
  ok(viaCover(setViaCover(b, true)).covered === 5 && setViaCover(b, true).vias.every(x => !('tentTop' in x)), 'alle abdecken')
  const o = viaCover(setViaCover(b, false)); ok(o.open === 4 && o.covered === 1, 'alle öffnen; das verdeckte Via erreicht keine Außenlage')
}

console.log('Aufbau')
{
  const b = chooseStackup(board({ thickness: 1.2 }), 'JLC04161H-7628')
  ok(b.thickness === 1.6 && !stackupOf(b).assumed, 'gewählter Aufbau bringt seine Dicke mit')
  const t = setThickness(b, 1)
  ok(t.board.thickness === 1 && !t.board.stackup && stackupOf(t.board).assumed && /1,6 mm/.test(t.note), 'andere Dicke: Der Aufbau gilt nicht mehr, und das wird gesagt')
  ok(setThickness(b, 1.6).board === b, 'gleiche Dicke ändert nichts')
  const two = board({ copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, stackup: { id: 'fr4-2l' } }), u = setThickness(two, 0.8)
  ok(!!u.board.stackup && !u.note && Math.abs(stackupOf(u.board).diel[0].h - 0.73) < 1e-6, 'zwei Lagen: Kern folgt der Dicke (0,8 − 2 · 0,035 = 0,73 mm)')
  const c = setCopper(b, 'outer', 0.07)
  ok(copperOf(c, 'outer').mm === 0.07 && copperOf(c, 'inner').mm === 0.0152, 'Kupfer außen geändert, innen unverändert')
  ok(copperOf(board({ copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.07 } }), 'outer').mixed && copperOf(board({ copperThickness: {} }), 'outer').mm === undefined, 'verschieden oder nicht bekannt wird nicht als Zahl gezeigt')
}

console.log('Bestellangaben')
{
  const open = orderLines(board()).filter(l => l.open).map(l => l.name).join()
  ok(open === 'Lötstopplack,Druckfarbe,Oberfläche,Lagenaufbau', `offen: ${open}`)
  const b = chooseStackup(setLook(board({ vias: [via()] }), { mask: 'white', finish: 'hasl' }), 'JLC04161H-7628'), txt = orderText(b)
  ok(!orderLines(b).some(l => l.open), 'alles gewählt: nichts mehr offen')
  ok(['Größe: 50 × 30 mm', 'Plattendicke: 1,6 mm', 'Lötstopplack: Weiß', 'Druckfarbe: Schwarz', 'Oberfläche: HASL (Zinn)', 'Kupfer außen: 35 µm (1 oz)', 'Kupfer innen: 15,2 µm (½ oz)', 'Lagenaufbau: JLC04161H-7628', 'Vias: abgedeckt (1)'].every(x => txt.includes(x)), 'Text für das Bestellformular')
}

console.log('Paare')
{
  const p = (z: number | undefined, lo: number, hi: number, state: PairElectrics['state'], target: number | null = 90, name = 'A', suggested = false): PairElectrics => ({
    name, p: name + '_P', n: name + '_N', nets: [1, 2], suggested, state, why: state === 'ok' ? '' : 'Grund.', ...(target ? { target: { ohm: target, tol: 0.1, trust: 'eingabe', source: 'eingegeben' } } : {}),
    ...(z ? { z: { ohm: z, w: 0.2, gap: 0.2, layer: 'F.Cu', share: 1, at: { x: 0, y: 0 }, basis: { method: 'x', lo, hi, inputs: [], limits: [] } } } : {})
  } as PairElectrics)
  ok(pairView(p(91, 84, 98, 'ok')).text === 'im Ziel' && pairView(p(91, 84, 98, 'ok')).tone === 'ok', 'Wert und Spanne im Ziel (81 bis 99 Ω)')
  ok(pairView(p(95, 86, 104, 'ok')).text === 'knapp im Ziel' && pairView(p(95, 86, 104, 'ok')).tone === 'info', 'Spanne ragt heraus: nicht grün')
  const w = pairView(p(108, 100, 116, 'warn')); ok(w.tone === 'warn' && w.text === 'daneben' && Math.abs(w.dev! - 0.2) < 1e-9, 'daneben mit Abweichung +20 %')
  ok(pairView(p(undefined, 0, 0, 'unknown')).tone === 'info' && pairView(p(undefined, 0, 0, 'unknown')).text === 'nicht bekannt', 'nicht gerechnet ist nicht in Ordnung')
  ok(pairView(p(90, 85, 95, 'unknown')).tone === 'info', 'im Ziel, aber nur teilweise gerechnet: nicht grün')
  const loose = p(215, 203, 228, 'warn'), v = pairView({ ...loose, z: { ...loose.z!, share: 0.23 } }); ok(v.text === 'kein Paar' && v.dev === undefined && v.tone === 'warn', 'nur 23 % nebeneinander: keine Abweichung nennen')
  ok(pairView(p(100, 90, 110, 'unknown', null)).text === 'ohne Ziel', 'ohne Zielwert keine Bewertung')
  const s = splitPairs([p(undefined, 0, 0, 'unknown', null, 'SOLAR', true), p(90, 85, 95, 'ok', 90, 'USB', true), p(120, 110, 130, 'warn', 90, 'ETH'), p(undefined, 0, 0, 'unknown', null, 'CAN')])
  ok(s.main.map(x => x.name).join() === 'ETH,USB,CAN' && s.rest.map(x => x.name).join() === 'SOLAR', 'Auffälliges zuerst; nur am Namen erkannte Netze ohne Rechnung stehen im Rest')
}
console.log(failed ? `\n${failed} FEHLER` : '\nAusführung der Platine: alles in Ordnung'); if (failed) process.exit(1)
