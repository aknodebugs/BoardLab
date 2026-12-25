// Beschriftung bearbeiten (Texte, Bezeichner, Logos) und mehrere Ecken runden:  npx tsx tests/labels.ts
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { addText, newText } from '../src/core/edit/finish'
import {
  addLogo, allLabels, arrangeRefs, flipLabels, labelAt, labelBox, labelLayer, labelText, logoParts, moveLabels, removeLabels, rotateLabels,
  scaleLabels, setLabelKind, setLabelLock, setLabelRotation, setLogoWidth, textBox, type Label
} from '../src/core/edit/labels'
import { arcMiddle, contourCorners, cornerByTip, cornersMaxR, radiusFromDrag, roundCornersAt, type CornerRef } from '../src/core/edit/fillet'
import { rectOutline, setOutline } from '../src/core/edit/edit'
import { padOutline } from '../src/core/geom'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, t = 1e-3) => Math.abs(a - b) <= t
const here = dirname(fileURLToPath(import.meta.url))

const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
let b = addText(demo, newText('Rev. A', { x: demo.bbox.minX + 10, y: demo.bbox.minY + 5 }, 1.2, 'F.SilkS'))
const ti = b.texts.length - 1, T: Label = { k: 'text', i: ti }

console.log('Texte')
{
  const at = b.texts[ti].at
  ok(!!labelAt(b, at, 0.1) && labelAt(b, at, 0.1)!.k === 'text', 'Text unter dem Mauszeiger gefunden')
  const m = moveLabels(b, [T], { x: 2, y: -1 })
  ok(near(m.texts[ti].at.x, at.x + 2) && near(m.texts[ti].at.y, at.y - 1), 'verschoben')
  const r = rotateLabels(b, [T], 90)
  ok(r.texts[ti].rot === 90 && near(rotateLabels(r, [T], 300).texts[ti].rot, 30), 'gedreht, Winkel bleibt in 0…360')
  ok(setLabelRotation(b, [T], 37.5).texts[ti].rot === 37.5, 'freier Winkel')
  const s = scaleLabels(b, [T], 2)
  ok(near(s.texts[ti].size, 2.4) && s.texts[ti].thickness >= b.texts[ti].thickness * 2 - 1e-6, 'Größe × 2, Strich wächst mit')
  ok(scaleLabels(b, [T], 0.1).texts[ti].thickness >= 0.15, 'Strich nie unter dem Fertigungsminimum')
  const f = flipLabels(b, [T])
  ok(f.texts[ti].layer === 'B.SilkS' && f.texts[ti].mirror, 'Seite gewechselt: unten, gespiegelt')
  ok(flipLabels(f, [T]).texts[ti].layer === 'F.SilkS' && !flipLabels(f, [T]).texts[ti].mirror, 'und zurück')
  ok((['left', 'center', 'right'] as const).every(justify => [0, 90].every(rot => {
    const one = { ...b, texts: b.texts.map((t, i) => i === ti ? { ...t, justify, rot } : t) }, p = labelBox(one, T)!, q = labelBox(flipLabels(one, [T]), T)!
    return Math.abs(p.minX - q.minX) < 0.2 && Math.abs(p.maxX - q.maxX) < 0.2 && Math.abs(p.minY - q.minY) < 0.2 && Math.abs(p.maxY - q.maxY) < 0.2
  })), 'Seitenwechsel lässt die Schrift an ihrer Stelle, gleich wie sie ausgerichtet ist')
  ok(setLabelKind(b, [T], 'Cu').texts[ti].layer === 'F.Cu' && setLabelKind(f, [T], 'Mask').texts[ti].layer === 'B.Mask', 'Lage: Kupfer bzw. Lötstopp, Seite bleibt')
  const l = setLabelLock(b, [T], true)
  ok(moveLabels(l, [T], { x: 5, y: 0 }) === l || moveLabels(l, [T], { x: 5, y: 0 }).texts[ti].at.x === l.texts[ti].at.x, 'gesperrt: lässt sich nicht verschieben')
  ok(removeLabels(l, [T]).texts.length === l.texts.length, 'gesperrt: lässt sich nicht löschen')
  ok(removeLabels(setLabelLock(l, [T], false), [T]).texts.length === b.texts.length - 1, 'entsperrt: löschen geht')
}

console.log('Bezeichner')
{
  const refs = allLabels(b).filter(l => l.k === 'ref') as Extract<Label, { k: 'ref' }>[]
  ok(refs.length >= 10, `${refs.length} Bezeichner auf Druck gefunden`)
  const r0 = refs[0], fp = b.footprints[r0.fp], t0 = fp.texts[r0.t]
  const m = moveLabels(b, [r0], { x: 1, y: 0 })
  ok(near(m.footprints[r0.fp].texts[r0.t].at.x, t0.at.x + 1) && m.footprints[r0.fp].at.x === fp.at.x, 'Bezeichner verschoben, Bauteil bleibt stehen')
  const f = flipLabels(b, [r0])
  ok(f.footprints[r0.fp].texts[r0.t].layer.startsWith('B.'), 'Bezeichner auf die Unterseite')
  // gemeinsam ändern: alle Bezeichner größer
  const big = scaleLabels(b, refs, 1.5)
  ok(refs.every(r => near(big.footprints[r.fp].texts[r.t].size, b.footprints[r.fp].texts[r.t].size * 1.5, 1e-3)), 'Mehrfachauswahl: alle gemeinsam größer')
  // ordnen: kein Bezeichner überdeckt danach ein Pad
  const a = arrangeRefs(b)
  const padBoxes = a.board.footprints.flatMap(x => x.pads.map(p => { const q = padOutline(p); return { x0: Math.min(...q.map(v => v.x)), x1: Math.max(...q.map(v => v.x)), y0: Math.min(...q.map(v => v.y)), y1: Math.max(...q.map(v => v.y)) } }))
  const hits = (allLabels(a.board).filter(l => l.k === 'ref') as Extract<Label, { k: 'ref' }>[]).filter(r => !a.stuck.includes(a.board.footprints[r.fp].ref)).filter(r => {
    const x = textBox(a.board.footprints[r.fp].texts[r.t]); return padBoxes.some(p => x.minX < p.x1 && x.maxX > p.x0 && x.minY < p.y1 && x.maxY > p.y0)
  })
  console.log(`    geordnet: ${a.moved}, ohne Platz: ${a.stuck.join(', ') || '–'}`)
  ok(a.moved > 0 && hits.length === 0, `Bezeichner ordnen: ${a.moved} gesetzt, keiner überdeckt ein Pad`)
  ok(a.board.footprints.every((x, i) => x.at.x === b.footprints[i].at.x && x.at.y === b.footprints[i].at.y), 'ordnen bewegt keine Bauteile')
}

console.log('Logos')
{
  const svg = readFileSync(resolve(here, '../beispiele/Umriss-Herz.svg'), 'utf8')
  const c = { x: (b.bbox.minX + b.bbox.maxX) / 2, y: (b.bbox.minY + b.bbox.maxY) / 2 }
  const g = addLogo(b, svg, 'Herz', 10, 'F.SilkS', c)
  const L: Label = { k: 'logo', id: g.id }
  const box = labelBox(g.board, L)!
  ok(!!box && near((box.minX + box.maxX) / 2, c.x, 0.3) && near(box.maxX - box.minX, 10, 0.4), 'Logo eingefügt: 10 mm breit, mittig')
  ok(labelAt(g.board, c, 0.1)?.k === 'logo', 'Logo anklickbar')
  const w = setLogoWidth(g.board, [L], 20), bw = labelBox(w, L)!
  ok(near(bw.maxX - bw.minX, 20, 0.5) && logoParts(w, g.id).every(x => x.shape.t !== 'line' || x.shape.w === logoParts(g.board, g.id)[0].shape.w), 'neu berechnet auf 20 mm (Strich bleibt fein, keine Lücken)')
  const r = rotateLabels(g.board, [L], 90), br = labelBox(r, L)!
  ok(near(br.maxY - br.minY, box.maxX - box.minX, 0.4) && r.logos![g.id].rot === 90, 'Logo um 90° gedreht')
  const f = flipLabels(g.board, [L])
  ok(labelLayer(f, L) === 'B.SilkS', 'Logo auf die Unterseite')
  const m = moveLabels(g.board, [L], { x: 3, y: 0 }), bm = labelBox(m, L)!
  ok(near(bm.minX, box.minX + 3), 'Logo verschoben')
  const d = removeLabels(g.board, [L])
  ok(!d.logos?.[g.id] && !d.graphics.some(x => x.logo === g.id) && d.graphics.length === b.graphics.length, 'Logo gelöscht, übrige Grafik bleibt')
  ok(labelText(g.board, L) === null, 'Logo hat keinen Text')
}

console.log('Mehrere Ecken runden')
{
  const r = setOutline(b, rectOutline(0, 0, 60, 40))
  const cs = contourCorners(r.outline[0])
  ok(cs.length === 4, '4 Ecken')
  const refs: CornerRef[] = cs.map(k => ({ loop: 0, tip: k.tip }))
  const all = roundCornersAt(r, refs, 3)
  ok(all.done === 4 && contourCorners(all.board.outline[0]).every(k => k.kind === 'arc' && near(k.radius ?? 0, 3, 0.05)), 'alle 4 Ecken R 3')
  // zwei wählen, eine wieder abwählen (Strg+Klick) → nur eine gerundet
  const two = refs.slice(0, 2), one = two.filter(x => x !== two[1])
  const o = roundCornersAt(r, one, 5)
  ok(o.done === 1 && contourCorners(o.board.outline[0]).filter(k => k.kind === 'arc').length === 1, 'abgewählte Ecke bleibt spitz')
  // Spitze bleibt Kennung: schon runde Ecke umrunden
  const again = roundCornersAt(all.board, [refs[0]], 6)
  ok(again.done === 1 && near(cornerByTip(again.board, refs[0])!.radius ?? 0, 6, 0.05), 'runde Ecke über ihre Spitze wiedergefunden und auf R 6 geändert')
  ok(roundCornersAt(all.board, refs, 0).done === 4 && contourCorners(roundCornersAt(all.board, refs, 0).board.outline[0]).every(k => k.kind === 'sharp'), 'R 0 macht alle wieder spitz')
  ok(near(cornersMaxR(r, refs), 20, 1e-6), 'alle 4 Ecken: höchstens halbe kurze Seite (20 mm)')
  ok(near(cornersMaxR(r, [refs[0]]), 40, 1e-6), 'eine Ecke allein: ganze kurze Kante (40 mm)')
  ok(near(cornersMaxR(all.board, [refs[0]]), 37, 0.05), 'neben runden Ecken (R 3) bleibt deren Rundung stehen: 37 mm')
  const tooBig = roundCornersAt(r, refs, 45)
  ok(tooBig.done === 0 && tooBig.failed === 4 && !!tooBig.why, 'zu großer Radius: nichts geändert, Grund genannt')
  // Ziehen: Bogenmitte unter dem Mauszeiger
  const k = cs[0], pts = r.outline[0], mid = arcMiddle(pts, k, 4)
  ok(near(radiusFromDrag(pts, k, mid), 4, 1e-6), 'Ziehen an der Bogenmitte ergibt den Radius')
  ok(radiusFromDrag(pts, k, { x: k.tip.x - 5, y: k.tip.y - 5 }) === 0, 'nach außen gezogen: Radius 0')
}

console.log(failed ? `\n${failed} FEHLER` : '\nBeschriftung und Ecken: alles in Ordnung')
process.exit(failed ? 1 : 0)
