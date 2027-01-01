// Das eine Urteil (release.ts), die Kritik mit Abhilfen (critique.ts) und ob beide auf Verschlechterungen reagieren:  npx tsx tests/releaseState.ts
import { buildWish, WISHES } from '../tools/bench-design'
import { orderCheck, type OrderResult } from '../src/core/export/order'
import { moveFootprint } from '../src/core/edit/edit'
import { checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import type { Board } from '../src/core/model'
import { critique, spotNear, toEdge } from '../src/core/quality/critique'
import { layoutQuality } from '../src/core/quality/quality'
import { releaseState } from '../src/core/quality/release'
import { registerTools } from '../src/mcp/tools'
import { geprueft } from './fixtures/geprueft'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type Res = { isError?: boolean; content: { type: string; text?: string }[] }
const toolsOf = (s: ReturnType<typeof buildWish>) => { const T: Record<string, (a: object) => Promise<Res>> = {}; registerTools({ registerTool: (n: string, _d: unknown, f: never) => { T[n] = f }, server: {} } as never, s); return T }
const json = (r: Res) => JSON.parse(r.content.find(c => c.type === 'text')!.text!) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  // Urteil und Kritik brauchen ein mäßig verlegtes Beispiel: gebaut mit dem früheren Router, die Abhilfen laufen mit dem heutigen
  process.env.BOARDLAB_ROUTER = 'alt'
  const s = buildWish(WISHES['usb-led']); delete process.env.BOARDLAB_ROUTER
  const b = s.board!, T = toolsOf(s)
  console.log('Ein Urteil für alle')
  {
    const [sc, rc, rel, cr] = [json(await T.score_design({})), json(await T.run_checks({})), json(await T.release_check({})), json(await T.critique_board({}))]
    ok(new Set([sc.grade, rc.verdict, rel.verdict, cr.verdict]).size === 1, `score_design, run_checks, release_check und critique_board sagen dasselbe: ${rel.verdict}`)
    ok(sc.score === rel.layout.score && rel.layout.score === cr.layout_score, `dieselbe Layoutnote: ${sc.score}`)
    ok(rel.task.state === 'erfüllt' && rel.not_checked.length > 0 && rel.user_must_confirm.length > 0, `Löcher gesetzt, Auftrag erfüllt; Schlussprüfung nennt Auftrag, Ungeprüftes und was der Nutzer bestätigen muss`)
    ok(rel.verdict !== 'bestellfertig' && rel.open_points.some((x: string) => /Layoutnote \d+, nötig 75/.test(x)), 'mäßiges Layout ohne jede Sperre ist nicht „bestellfertig"')
  }
  console.log('Gründe einzeln')
  {
    // Bestellung ohne Befund: Dann bleibt als Grund nur, was hier geändert wird
    // Seit der Schaltregler an USB sitzt, bleibt das Beispiel kühl; mit dem 3,5-Fachen an Strom liegt er rechnerisch knapp an 125 °C – das ist ein eigener offener Punkt
    const amps = (f: (a: number) => number): Board => ({ ...s.board!, rules: { ...s.board!.rules!, classes: s.board!.rules!.classes.map(k => k.current ? { ...k, current: f(k.current) } : k) } })
    ok(!releaseState(s.board!).todo.some(t => /Temperatur/.test(t)), 'ESP32 an USB mit Schaltregler: keine Temperatur an der Grenze')
    const hot = releaseState(amps(a => 3.5 * a)), b = geprueft({ ...s.board!, rules: { ...s.board!.rules!, classes: s.board!.rules!.classes.map(k => k.current ? { ...k, current: Math.min(k.current, 0.25) } : k) } })
    ok(hot.todo.some(t => /Temperatur von U\d+ knapp an der Grenze/.test(t)) && hot.verdict !== 'bestellfertig', 'Temperatur knapp an der Grenze: offener Punkt, nicht nur „nicht geprüft"')
    const o = orderCheck(b), order: OrderResult = { ...o, level: 'ok', items: [] }, base = releaseState(b, { order })
    ok(base.blockers.length === 0 && base.order.stops.length === 0, 'fertig verlegter Entwurf: keine Sperre')
    const good = { ...layoutQuality(b), score: 82, parts: layoutQuality(b).parts.map(p => ({ ...p, score: p.score === null ? null : 82 })) }, task = { complete: true, open: [], text: '4 von 4' }, best = releaseState(b, { order, task, layout: good })
    ok(best.verdict === 'bestellfertig' && best.confirm.length > 0 && best.notChecked.length > 0, `alles erfüllt und gutes Layout: „${best.text}" – mit dem Rest für den Menschen`)
    ok(releaseState(b, { order, task, layout: { ...good, parts: good.parts.map((p, i) => i ? p : { ...p, score: 30 }) } }).verdict === 'fast fertig', 'ein einzelner schlechter Teil hält auf, auch bei guter Gesamtnote')
    const n = b.nets.findIndex(x => /3V3/.test(x)), cut: Board = { ...b, tracks: b.tracks.filter(t => t.net !== n) }, r = releaseState(cut, { order })
    ok(r.verdict === 'nicht fertig' && r.blockers.some(g => g.title === 'Alle Verbindungen verlegt'), `Versorgung nicht verlegt: ${r.text.slice(0, 80)}`)
    const t = releaseState(b, { order, task: { complete: false, open: ['CAN-Bus'], text: '3 von 4' } })
    ok(t.task.state === 'offen' && t.todo[0].includes('CAN-Bus') && t.verdict !== 'bestellfertig', 'fehlender Wunsch steht als Erstes unter den offenen Punkten')
    ok(releaseState(b, { order, assumptions: ['Gehäuse 60 × 40 mm'] }).todo.some(x => x.includes('Gehäuse 60 × 40 mm')), 'unbestätigte Annahme hält auf')
    ok(releaseState(b, { order: { ...order, level: 'stop', items: [{ level: 'stop', title: '2 Bauteile ohne LCSC-Nummer', detail: '' }] } }).todo.some(x => /^Bestellung: 2 Bauteile/.test(x)), 'fehlende Bestellnummer hält auf, ohne das Layout schlecht zu nennen')
    ok(releaseState(b, { order }).task.state === 'unbekannt' && releaseState(b, { order }).notChecked.includes('Auftrag'), 'ohne hinterlegten Auftrag: „nicht geprüft", nicht „erfüllt"')
  }
  console.log('Soll/Ist-Prüfungen im Urteil')
  {
    const net = b.nets.find(n => /3V3/.test(n))!, own = s.board!, before = json(await T.release_check({}))
    const id = json(await T.set_check({ quantity: 'voltage', net, min: 4.9, max: 5.1 })).saved, bad = [await T.release_check({}), await T.run_checks({}), await T.score_design({})].map(json)
    ok(!before.open_points.some((x: string) => /(?<!KI-)Prüfung/.test(x)) && [bad[0], bad[1]].every(r => r.open_points.some((x: string) => /Prüfung nicht erfüllt/.test(x))) && bad[0].verdict !== 'bestellfertig' && bad[1].checks.failed === 1, 'verfehlte Prüfung steht auch bei den Werkzeugen als offener Punkt')
    ok(bad[0].verdict === bad[1].verdict && bad[0].verdict === bad[2].grade, 'und alle nennen dasselbe Urteil')
    const mine = json(await T.accept_warning({ action: 'list' })).open_warnings.filter((w: { title: string }) => /Prüfung nicht erfüllt/.test(w.title)), kept = s.board!
    ok(mine.length === 1 && json(await T.accept_warning({ action: 'accept', keys: [mine[0]?.key], reason: 'Prüfung mit Absicht zu streng' })).accepted === 1 && !json(await T.release_check({})).open_points.some((x: string) => /(?<!KI-)Prüfung/.test(x)) && json(await T.accept_warning({ action: 'list' })).accepted.length === 1, 'die verfehlte Prüfung lässt sich mit Begründung freigeben')
    s.board = kept
    const c = s.board!.checks![0], at = (checks: object) => releaseState(s.board!, { order: orderCheck(s.board!, undefined, undefined, { checks: { list: [c], results: [], ...checks } }) })
    const has = (r: { pending: string[] }) => r.pending.includes('Soll/Ist-Prüfungen')
    ok(has(at({ stale: true })) && has(at({ results: [{ id: c.id, status: 'unknown', why: 'kein Modell' }] })) && has(at({})) && !has(at({ results: [{ id: c.id, status: 'ok', actual: 5 }] })) && !has(releaseState(own)), 'veraltet oder ohne Ergebnis: vor dem Bestellen noch offen; erfüllt oder ohne Prüfungen nicht')
    await T.set_check({ id, remove: true }); ok(!json(await T.release_check({})).open_points.some((x: string) => /(?<!KI-)Prüfung/.test(x)), 'gelöscht: Punkt ist weg')
  }
  console.log('Note folgt dem Layout')
  {
    const part = (x: Board, k: string) => layoutQuality(x).parts.find(p => p.key === k)!.score ?? -1
    const rails = new Set(b.nets.map((n, i) => /3V3|VBUS|\+5V/.test(n) ? i : -1)), w = (v: number): Board => ({ ...b, tracks: b.tracks.map(t => rails.has(t.net) ? { ...t, w: v } : t) })
    ok(part(w(0.6), 'supply') > part(w(0.2), 'supply') + 20, `Versorgung 0,6 mm ${part(w(0.6), 'supply')}, 0,2 mm ${part(w(0.2), 'supply')}`)
    const caps = b.footprints.map((f, i) => ({ f, i })).filter(x => /^C\d/.test(x.f.ref)); let far = b; caps.forEach((x, k) => { far = moveFootprint(far, x.i, { x: b.bbox.minX - 20, y: b.bbox.minY + 3 * k }) })
    ok(part(far, 'decap') < part(b, 'decap') - 30, `Stützkondensatoren weit weg: ${part(b, 'decap')} → ${part(far, 'decap')}`)
    const pair = (gap: number) => { const m = new Mini(80, 50); m.part('J1', { x: 5, y: 20 }, [{ n: 'A6', x: 0, y: 0, w: 0.3, h: 0.3, net: 'USB_DP' }, { n: 'A7', x: 0, y: 0.5, w: 0.3, h: 0.3, net: 'USB_DM' }]).part('U1', { x: 45, y: 20 }, [{ n: '1', x: 0, y: 0, w: 0.3, h: 0.3, net: 'USB_DP' }, { n: '2', x: 0, y: 0.5, w: 0.3, h: 0.3, net: 'USB_DM' }]); m.track('USB_DP', [[5, 20], [45, 20]]); if (gap) m.track('USB_DM', [[5, 20.5], [5, 20.5 + gap], [45, 20.5 + gap], [45, 20.5]]); else m.track('USB_DM', [[5, 20.5], [45, 20.5]]); return m.board }
    ok(part(pair(0), 'pairs') > part(pair(12), 'pairs') + 40, `Paar nebeneinander ${part(pair(0), 'pairs')}, 12 mm auseinander ${part(pair(12), 'pairs')}`)
  }
  console.log('Kritik')
  {
    const st = releaseState(b), { items, rest } = critique(b, st, { limit: 4 })
    ok(items.length === 4 && rest > 0 && items.every((x, i) => x.nr === i + 1 && !!x.why && Number.isFinite(x.at.x) && (x.fix.length > 0 || !!x.note)), 'jeder Punkt hat Nummer, Ort, Grund und einen Aufruf oder den Satz, dass es keinen gibt')
    const names = new Set(Object.keys(T)); ok(critique(b, st, { limit: 60 }).items.every(x => x.fix.every(f => names.has(f.tool))), 'nur Werkzeuge, die es gibt')
    const shot = await T.critique_board({ limit: 5 }); ok(shot.content.some(c => c.type === 'image') && json(shot).items.length === 5, 'critique_board liefert Bild und Liste')
    // Vorschlag „Versorgung breiter" wirklich ausführen: die Teilnote steigt, nichts geht kaputt
    const sup = critique(b, st, { limit: 60 }).items.find(x => x.topic === 'Versorgung')!, before = layoutQuality(b).parts.find(p => p.key === 'supply')!.score!
    for (const f of sup.fix) { const r = await T[f.tool](f.args); if (r.isError) ok(false, `${f.tool}: ${r.content[0].text}`) }
    const after = layoutQuality(s.board!).parts.find(p => p.key === 'supply')!.score!
    ok(after > before + 20 && checkLayout(s.board!).airwires.length === 0 && !runDrc(s.board!).violations.some(v => v.severity === 'error'), `„${sup.what}": Aufrufe ausgeführt, Versorgung ${before} → ${after}, nichts offen, kein Regelfehler`)
    const hang = critique(b, { ...st, blockers: [{ ok: false, title: 'Leistungsflächen tragen den Strom', detail: 'Klemme → Verpolschutz (VBUS): 8,5 A braucht 5,8 mm, vorhanden 5,4 mm' }] }).items[0]
    ok(hang.kind === 'sperre' && /70 µm/.test(hang.note ?? '') && Number.isFinite(hang.at.x), 'auch eine Sperre ohne eigenen Ort steht in der Kritik, ganz oben')
    // freier Platz: näher am Pin und ohne Überlappung
    const m = new Mini(); m.part('U1', { x: 20, y: 20 }, [{ n: '1', x: -2, y: 0, net: 'VCC' }, { n: '2', x: 2, y: 0, net: 'GND' }], { body: [5, 5] }).two('C1', 45, 30, 'VCC', 'GND').two('R1', 15.5, 20, 'X', 'Y')
    const at = spotNear(m.board, 'C1', m.net('VCC'), m.board.footprints[0].pads[0])
    ok(!!at && at.gap < 5 && Math.hypot(at.x - 20, at.y - 20) < 9 && !(Math.abs(at.x - 15.5) < 1.5 && Math.abs(at.y - 20) < 1), `freier Platz für C1 neben U1: ${JSON.stringify(at)}`)
    // runde Platine: Stecker nur bis zum wirklichen Rand schieben, nicht bis zum umschließenden Rechteck
    const kreis = Array.from({ length: 72 }, (_, i) => ({ x: 30 + 30 * Math.cos(i * Math.PI / 36), y: 30 + 30 * Math.sin(i * Math.PI / 36) })), r = new Mini(60, 60); r.part('J1', { x: 45, y: 45 }, [{ n: '1', x: -1, y: 0, net: 'A' }, { n: '2', x: 1, y: 0, net: 'B' }], { body: [4, 4] }); const rund = { ...r.board, outline: [kreis] }, e = toEdge(rund, rund.footprints[0])
    ok(Math.hypot(e.x - 30, e.y - 30) < 30 && Math.hypot(e.x - 45, e.y - 45) > 0.5, `runde Platine, 60 mm: Stecker bis ${Math.hypot(e.x - 30, e.y - 30).toFixed(1)} mm von der Mitte (Rand 30 mm)`)
  }
  console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung.'); process.exit(failed ? 1 : 0)
}
void main()
