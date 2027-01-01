// Bestückungsdruck von den Pads nehmen: Zeichnungen enden davor, Bezeichner rücken daneben, Zeichen für Pin 1 und Polung bleiben.
// Start: npx tsx tests/druckAufraeumen.ts
import './fixtures/heim'
import { runDrc } from '../src/core/drc'
import { flipFootprint, rotateFootprint } from '../src/core/edit/edit'
import { newText } from '../src/core/edit/finish'
import { finishBoard } from '../src/core/design/finish'
import { tidied, tidySilk, tidyText } from '../src/core/edit/silkTidy'
import { silkNote } from '../src/core/edit/silkWidth'
import { fabPackage } from '../src/core/export/fabPackage'
import { exportGerbers, fabOptionsFor } from '../src/core/export/gerber'
import { checkPackage } from '../src/core/export/packageCheck'
import { rotate } from '../src/core/geom'
import type { Board, Graphic, Vec2 } from '../src/core/model'
import { Session } from '../src/mcp/session'
import { Bau } from './golden/kit'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const near = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01
const line = (x0: number, y0: number, x1: number, y1: number): Graphic => ({ layer: 'F.SilkS', shape: { t: 'line', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w: 0.15 } })
/** Zeichnung in Koordinaten der Bauform hinzufügen */
function draw(b: Board, ref: string, l: Graphic[], fresh = false) {
  const f = b.footprints.find(x => x.ref === ref)!, to = (p: Vec2) => { const r = rotate(p, f.rot); return { x: f.at.x + r.x, y: f.at.y + r.y } }
  const world = l.map((g): Graphic => ({ ...g, shape: g.shape.t === 'line' ? { ...g.shape, a: to(g.shape.a), b: to(g.shape.b) } : g.shape.t === 'circle' ? { ...g.shape, c: to(g.shape.c) } : g.shape }))
  f.graphics = [...(fresh ? [] : f.graphics), ...world]; f.localGraphics = [...(fresh ? [] : f.localGraphics), ...l]
}
const silk = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'silk' && /Pad/.test(v.text)), refs = (b: Board) => silk(b).flatMap(v => v.refs ?? [])
{
  const m = new Bau('Druck', 40, 30)
  m.put('R=10k', 'R1', 10, 10, 'A B', { rot: 90 }).put('C=100n', 'C1', 20, 10, 'A GND').put('LED=rot', 'D1', 30, 10, 'GND A').put('SMA=SS14', 'D2', 10, 22, 'A B').put('R=1k', 'R2', 25, 22, 'A B', { side: 'bottom' })
  // Balken quer über beide Pads; Rahmen um den Kondensator dicht am Pad
  draw(m.b, 'R1', [line(-1.6, 0, 1.6, 0)]); draw(m.b, 'C1', [line(-1.25, -0.55, 1.25, -0.55), line(-1.25, 0.55, 1.25, 0.55)])
  // Punkt an Pin 1 auf dem Pad (gefüllt) und Kathodenbalken, der nur auf dem Pad liegt
  draw(m.b, 'D1', [{ layer: 'F.SilkS', shape: { t: 'circle', c: { x: -0.94, y: 0.3 }, r: 0.2, w: 0.1, fill: true } }]); draw(m.b, 'D2', [line(-2, -0.85, -2, 0.85)], true)
  const i = m.b.footprints.findIndex(f => f.ref === 'C1'); m.b.footprints[i].texts.push(newText('C1', { x: 20.8, y: 10 }, 1, 'F.SilkS'))
  const b = m.b, r = tidySilk(b), f = (x: Board, ref: string) => x.footprints.find(q => q.ref === ref)!
  ok(['R1', 'C1', 'D1', 'D2'].every(x => refs(b).includes(x)), 'vorher liegt an vier Bauteilen Druck auf Pads')
  ok(r.cut.join() === 'R1,C1' && !refs(r.board).some(x => /^(R1|C1)$/.test(x)), `gekürzt: ${r.cut.join()}; danach meldet die Regelprüfung dort nichts mehr`)
  const rest = f(r.board, 'R1').graphics.slice(-1)[0].shape, own = f(r.board, 'R1'), at = f(b, 'R1').at
  ok(rest.t === 'line' && near({ x: (rest.a.x + rest.b.x) / 2, y: (rest.a.y + rest.b.y) / 2 }, at) && Math.hypot(rest.a.x - rest.b.x, rest.a.y - rest.b.y) > 0.2, 'das Stück zwischen den Pads bleibt')
  ok(own.graphics.length === own.localGraphics.length && own.graphics.every((g, k) => { const l = own.localGraphics[k].shape; if (g.shape.t !== 'line' || l.t !== 'line') return true; const p = rotate(l.a, own.rot); return near({ x: own.at.x + p.x, y: own.at.y + p.y }, g.shape.a) }), 'die Zeichnung in der Bauform ist genauso gekürzt')
  ok(r.moved === 1 && !near(f(r.board, 'C1').texts.slice(-1)[0].at, { x: 20.8, y: 10 }), 'Bezeichner neben das Bauteil gerückt')
  ok(['D1', 'D2'].every(x => r.left.includes(x) && f(r.board, x).graphics === f(b, x).graphics), `Zeichen für Pin 1 und Polung bleiben und werden genannt: ${r.left.join()}`)
  ok(/noch auf Pads: D1, D2/.test(tidyText(r)) && r.board.tracks === b.tracks && f(b, 'R1').graphics.slice(-1)[0].shape.t === 'line', 'die Meldung nennt sie; Kupfer und Ausgangsplatine unverändert')
  const again = tidySilk(r.board); ok(!again.cut.length && !again.moved && again.board === r.board, 'ein zweites Mal ändert nichts')
  // Unterseite: gewendet und gedreht
  const k = b.footprints.findIndex(q => q.ref === 'R1'), low = flipFootprint(rotateFootprint(b, k, 30), k), t = tidySilk(low), g = f(t.board, 'R1')
  ok(t.cut.includes('R1') && !refs(t.board).includes('R1') && g.graphics.length === g.localGraphics.length, 'auch schräg auf der Unterseite')
  ok(tidyText(tidySilk({ ...b, footprints: [f(b, 'R2')] })) === 'Auf den Pads liegt kein Druck.', 'ohne Befund sagt sie das')

  const s = new Session(); s.board = structuredClone(b); const before = s.runChecks({}) as never as { manufacturing: { helps?: string[] } }
  ok(!!before.manufacturing.helps?.some(x => x.startsWith('tidy_silk')), 'run_checks nennt den Aufruf')
  const o = s.tidySilk() as { changed: boolean; still_on_pads?: string[] }
  ok(o.changed && o.still_on_pads?.join() === 'D1,D2' && !refs(s.board!).includes('R1'), 'Werkzeug ändert die Platine und nennt den Rest'); ok(!(s.tidySilk() as { changed: boolean }).changed, 'und meldet beim zweiten Mal keine Änderung')
}
{
  // Balken auf dem Pad und ein zweiter unter dem Körper: Fiele der sichtbare weg, wäre die Lage nach dem Bestücken nicht mehr zu prüfen
  const m = new Bau('Polung', 20, 20); m.put('SMA=SS14', 'D2', 10, 10, 'A B'); draw(m.b, 'D2', [line(-2.4, -0.85, -2.4, 0.85), line(-0.4, -0.5, -0.4, 0.5)], true)
  const r = tidySilk(m.b); ok(!r.cut.length && r.left.join() === 'D2', 'das einzige nach dem Bestücken sichtbare Polungszeichen bleibt und wird genannt')
}
{
  // Breite Linien aus der Zeichnung der Platine: auch sie enden vor dem Pad
  for (const w of [0.15, 1.4, 2]) {
    const m = new Bau('Breit', 60, 40); m.put('R=1k', 'R1', 30, 20, 'A B'); const pads = m.fp('R1').pads
    m.b.graphics.push({ layer: 'F.SilkS', shape: { t: 'line', a: { x: 10, y: 20 }, b: { x: 50, y: 20 }, w } })
    const r = tidySilk(m.b), gap = Math.min(...r.board.graphics.flatMap(g => g.shape.t === 'line' && g.layer === 'F.SilkS' ? [g.shape.a, g.shape.b].flatMap(p => pads.map(q => Math.abs(p.x - q.at.x) - q.size.x / 2 - w / 2)) : []))
    ok(silk(m.b).length > 0 && !silk(r.board).length && gap >= 0.15, `Linie mit ${w} mm Breite quer über ein Bauteil: ${gap.toFixed(2)} mm Abstand zum Pad`)
  }
}
{
  // Ein fertiger Entwurf darf keine Striche enthalten, die der Fertiger nicht druckt (Bauformen aus der Bibliothek haben 0,12 mm)
  const m = new Bau('Strich', 40, 30); m.put('R=10k', 'R1', 12, 10, 'A B').put('SMA=SS14', 'D1', 28, 12, 'A B'); draw(m.b, 'R1', [{ ...line(-0.3, 0.7, 0.3, 0.7), shape: { t: 'line', a: { x: -0.3, y: 0.7 }, b: { x: 0.3, y: 0.7 }, w: 0.12 } }, line(-1.25, -0.55, 1.25, -0.55)])
  const thin = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'silk' && /dünner als/.test(v.text)).length, done = finishBoard(m.b, { date: '2026', testpoints: false, fiducials: false } as never).board
  ok(!silk(done).length, 'fertiger Entwurf: Zeichnungen enden vor den Pads')
  ok(thin(m.b) === 1 && !thin(done) && done.footprints.every(f => [...f.graphics, ...f.localGraphics].every(g => g.layer !== 'F.SilkS' || !(g.shape.w > 0 && g.shape.w < 0.15) || 'fill' in g.shape && g.shape.fill)), 'fertiger Entwurf: alle Striche im Druck mindestens 0,15 mm, auch in der Bauform')
}
{
  // Zu dünner Druck auf der eigenen Platine: Aufräumen verbreitert ihn; die Ausgabe tut es für sich, ohne das Projekt anzufassen
  const thin: Graphic = { ...line(10, 5, 20, 5), shape: { t: 'line', a: { x: 10, y: 5 }, b: { x: 20, y: 5 }, w: 0.12 } }
  const make = (source: Board['source']) => { const m = new Bau('Fein', 40, 30); m.put('R=10k', 'R1', 12, 12, 'A B'); draw(m.b, 'R1', [{ ...line(-0.3, 0.7, 0.3, 0.7), shape: { t: 'line', a: { x: -0.3, y: 0.7 }, b: { x: 0.3, y: 0.7 }, w: 0.1 } }], true); m.b.graphics.push(thin, { layer: 'F.SilkS', shape: { t: 'poly', pts: [{ x: 30, y: 5 }, { x: 31, y: 5 }, { x: 30, y: 6 }], w: 0.12, fill: true } }); m.b.texts.push({ ...newText('klein', { x: 25, y: 20 }, 1, 'F.SilkS'), thickness: 0.1 }); return { ...m.b, source } }
  const w = (b: Board) => [...b.footprints.flatMap(f => [...f.graphics, ...f.localGraphics]), ...b.graphics].filter(g => g.layer === 'F.SilkS' && !(g.shape.t === 'poly' && g.shape.fill)).map(g => g.shape.w).concat(b.texts.map(t => t.thickness))
  const holes = (b: Board) => [...exportGerbers(b).find(f => f.name.endsWith('.GTO'))!.content.matchAll(/%ADD\d+C,([\d.]+)/g)].map(m => +m[1])
  const own = make('boardlab'), r = tidySilk(own); ok(w(r.board).every(x => x >= 0.15) && r.widened === 3 && /3 Linien und Schriften auf 0,15 mm verbreitert/.test(tidyText(r)), `eigene Platine: ${tidyText(r)}`)
  ok(tidySilk(r.board).board === r.board && !tidied(tidySilk(r.board)), 'zweites Aufräumen ändert nichts')
  const was = JSON.stringify(own); ok(Math.min(...holes(own)) >= 0.15 && JSON.stringify(own) === was, `Ausgabe druckbar, auch der Rand gefüllter Zeichen (kleinste Blende ${Math.min(...holes(own))} mm), Projekt unverändert`)
  const far = make('easyeda'), f = tidySilk(far); ok(JSON.stringify(w(f.board)) === JSON.stringify(w(far)) && f.thin === 3 && !f.widened && /aus einem anderen Programm/.test(tidyText(f)) && Math.min(...holes(far)) === 0.1, `fremde Platine bleibt, wie sie ist, und es steht da: ${tidyText(f)}`)
  const [a, b] = [await fabPackage(own, { dx: 0.2 }), await fabPackage(far, { dx: 0.2 })]; ok(!!a.silk?.own && a.silk.n === 3 && a.board === own && a.ok === (a.blockers.length === 0) && !b.silk!.own && /unverändert hinaus/.test(silkNote(b.silk!)) && a.checks.every(c => c.ok), `Fertigungspaket nennt beides: ${silkNote(a.silk!)}`)
  const past = exportGerbers(own, { ...fabOptionsFor(own), silkAsDrawn: true }), again = checkPackage(own, past.map(f => ({ name: f.name, content: f.content })), undefined, 0.2).filter(c => /druck/i.test(c.area)); ok(Math.min(...[...past.find(f => f.name.endsWith('.GTO'))!.content.matchAll(/%ADD\d+C,([\d.]+)/g)].map(m => +m[1])) === 0.1 && again.length > 0 && again.every(c => c.state !== 'fail'), 'ein älteres Paket mit gezeichneter Breite gilt nicht als falsch')
}
{
  // Rahmen um einen Lötjumper: Läge die ganze Zeichnung zu dicht an den Pads, bliebe nach dem Kürzen nichts übrig
  const m = new Bau('Jumper', 20, 20); m.put('R=1k', 'R1', 10, 10, 'A B'); draw(m.b, 'R1', [line(-1.4, 0, -0.7, 0), line(0.7, 0, 1.4, 0)], true)
  const r = tidySilk(m.b), f = r.board.footprints.find(x => x.ref === 'R1')!; ok(f.graphics.some(g => g.layer === 'F.SilkS') && r.left.includes('R1') && !r.cut.includes('R1'), 'eine Zeichnung, von der nichts übrig bliebe, bleibt stehen und wird genannt')
}
console.log('Passermarken')
{
  const fine = (pitch: number) => { const m = new Bau('Marken', 50, 40); m.put('EEP', 'U1', 25, 20, 'A B C GND SDA SCL GND 3V3'); const f = m.fp('U1'); f.pads = f.pads.map(p => { const y = Math.round(p.local.y / 1.27 * 2) / 2 * pitch; return { ...p, size: { x: p.size.x, y: pitch / 2 }, local: { ...p.local, y }, at: { x: p.at.x, y: f.at.y + y } } }); const s = new Session(); s.board = m.b; return s }
  const helps = (s: Session) => ((s.runChecks({}) as never as { manufacturing: { helps?: string[] } }).manufacturing.helps ?? []).filter(x => x.startsWith('add_fiducials'))
  const s = fine(0.4); ok(helps(s).length === 1 && /U1/.test(helps(s)[0]), 'Raster 0,4 mm ohne Marken: vorgeschlagen')
  ok((s.addFiducials({}) as { added: number }).added === 3 && !helps(s).length, 'gesetzt, dann kein Vorschlag mehr'); ok(!helps(fine(1.27)).length, 'Raster 1,27 mm: kein Vorschlag')
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
