// „Bestellfertig" darf nichts verschweigen: gescheiterte oder ausgefallene Prüfungen, zu breite Freigaben, Vias als Engstelle.
//   npx tsx tests/urteilSicher.ts
import { buildWish, WISHES } from '../tools/bench-design'
import { orderCheck, orderWaivable, type OrderItem, type OrderResult } from '../src/core/export/order'
import type { Board } from '../src/core/model'
import { layoutQuality } from '../src/core/quality/quality'
import { probeMarks, probeWaived, releaseState, type OpenPoint } from '../src/core/quality/release'
import { soundness } from '../src/core/quality/sound'
import { stressTest, type Probe } from '../src/core/quality/stress'
import { acceptPoints, acceptRisk } from '../src/core/quality/verdict'
import type { ReviewFinding } from '../src/core/review/review'
import { makeWaiver } from '../src/core/review/waivers'
import { muster } from './golden/boards'
import { geprueft } from './fixtures/geprueft'
import { schaltung } from './fixtures/schaltung'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const auf = (n: string, tu?: (b: Board) => void) => { const b = muster(n).board; tu?.(b); return b }

console.log('Gescheiterte und ausgefallene Prüfungen')
{
  const s = buildWish(WISHES['usb-led']), b = geprueft({ ...s.board!, rules: { ...s.board!.rules!, classes: s.board!.rules!.classes.map(k => k.current ? { ...k, current: Math.min(k.current, 0.25) } : k) } })
  const q = layoutQuality(b), layout = { ...q, score: 90, parts: q.parts.map(p => ({ ...p, score: p.score === null ? null : 90 })) }, task = { complete: true, open: [], text: 'alles' }
  const all = orderCheck(b).areas.map(a => ({ ...a, state: 'pass' as const })), order = (items: OrderItem[], areas: OrderResult['areas'] = all): OrderResult => ({ ...orderCheck(b), level: 'ok', items, areas }), run = (o: OrderResult, x = b) => releaseState(x, { order: o, task, layout })
  const clean = run(order([])); ok(clean.verdict === 'bestellfertig' && !clean.pending.length && !/noch offen/.test(clean.text), `ohne Befund: ${clean.text}`)
  const cases: [string, OrderItem][] = [
    ['zu wenig Bestand', { level: 'warn', id: 'stock-short', area: 'stock', fails: true, title: 'Bestand reicht nicht für die Stückzahl', detail: 'C1: 3 von 10' }],
    ['Soll/Ist-Prüfung nicht erfüllt', { level: 'warn', id: 'sim-check', area: 'checks', fails: true, title: 'Prüfung nicht erfüllt: 3,3 V', detail: '2,9 V' }],
    ['Warnung der Fertigung', { level: 'warn', id: 'dfm-warn', area: 'rules', title: 'Fertigung und Bestückung: 1 Warnung', detail: 'x' }],
    ['Regeln unter der Fertigungsgrenze', { level: 'warn', id: 'below-fab', area: 'rules', title: 'Regeln unter der Fertigungsgrenze', detail: 'x' }],
    ['auslaufendes Teil', { level: 'warn', id: 'part-lifecycle', area: 'stock', title: '1 Bauteil läuft aus', detail: 'x' }],
    ['abgebrochene Prüfung der Fertigung', { level: 'warn', crashed: true, area: 'rules', title: 'Die Prüfung von Fertigung und Bestückung: nicht geprüft', detail: 'x' }],
    ['abgebrochene Prüfung der Ströme', { level: 'warn', crashed: true, area: 'current', title: 'Die Prüfung der Leiterbahnen auf Strom: nicht geprüft', detail: 'x' }]]
  // Der echte Abgleich: Auf der Platine steht ein anderer Baustein, als hinter der Nummer steckt
  {
    const ic = schaltung([['U1', 'NE5532', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', '1/OUT1:A 2/IN1-:A 3/IN1+:B 4/V-:GND 5/IN2+:C 6/IN2-:D 7/OUT2:D 8/V+:+5V']]); ic.footprints[0].props = { LCSC: 'C7955' }
    const kat = (mpn: string) => orderCheck(ic, { C7955: { stock: 900, price: 0.1, prices: [], mpn, descr: 'SOIC-8 General Purpose', pkg: 'SOIC-8' } }, 5), fit = (o: OrderResult) => o.areas.find(a => a.id === 'fit')!
    const bad = kat('LM393DR2G'), good = kat('NE5532DR'), i = bad.items.find(x => x.id === 'part-mpn')!
    ok(fit(bad).state === 'fail' && i.level === 'warn' && !!i.fails, `NE5532 auf der Platine, LM393 hinter der Nummer: ${fit(bad).state}, „${fit(bad).text}"`); ok(!good.items.some(x => x.id === 'part-mpn') && fit(good).state !== 'fail', 'passende Nummer: kein Widerspruch')
    const frei = orderCheck({ ...ic, waivers: [makeWaiver(orderWaivable(i), 'baugleich, mit dem Datenblatt verglichen')] }, { C7955: { stock: 900, price: 0.1, prices: [], mpn: 'LM393DR2G', descr: 'SOIC-8 General Purpose', pkg: 'SOIC-8' } }, 5)
    ok(fit(frei).state !== 'fail' && frei.waived.length === 1, 'mit Begründung freigegeben: nicht mehr „nicht bestanden"'); cases.push(['Teilenummer eines anderen Bausteins', i])
  }
  for (const [was, item] of cases) { const r = run(order([item])); ok(r.verdict === 'fast fertig' && r.todo.some(t => t.includes(item.title)), `${was} hält „bestellfertig" auf`) }
  ok(run(order([{ level: 'warn', id: 'both-sides', area: 'placement', title: 'SMD-Bauteile auf beiden Seiten', detail: '' }])).verdict === 'bestellfertig', 'eine bloße Auskunft hält nicht auf')
  const late = run(order([], all.map(a => a.id === 'files' ? { ...a, state: 'unknown' as const, text: 'Noch nicht erzeugt' } : a)))
  ok(late.verdict === 'bestellfertig' && late.pending.length === 1 && /Vor dem Bestellen noch offen: /.test(late.text), `Dateien nie erzeugt: ${late.text}`)
  const r = releaseState(b, { order: order([]), task, layout, stress: null })
  ok(r.verdict === 'fast fertig' && r.decide.some(p => p.key === 'Belastungsprobe ausgefallen' && p.single), 'ausgefallene Belastungsprobe hält auf und geht nur einzeln durch')
  // Verpolung und Not-Aus sind Schutz: nie in einer Sammelfreigabe
  const p0 = stressTest(b).probes[0], mit = (p: Partial<Probe>): Probe => ({ ...p0, state: 'hält nicht', title: 'Plus und Minus vertauscht: J1', refs: ['J1', 'C1'], rule: 'reverse-polarity', fault: true, ...p }), stress = (p: Probe) => ({ ...stressTest(b), probes: [p], failed: 1 })
  ok(releaseState(b, { order: order([]), task, layout, stress: stress(mit({})) }).decide.some(p => /vertauscht/.test(p.key) && p.single), 'fehlender Verpolschutz: nur einzeln'); ok(releaseState(b, { order: order([]), task, layout, risks: ['Not-Aus: Keine zertifizierte Sicherheitsfunktion'] }).decide.some(p => /^Not-Aus/.test(p.key) && p.single), 'Not-Aus: nur einzeln')
}

console.log('Freigaben decken nur, was gemeint war')
{
  const w = (o: object) => ({ waivers: [{ key: 'x', area: 'review', kind: 'cap-voltage', title: 't', reason: 'weil', date: '', ...o }] }) as unknown as Board, p = (...refs: string[]) => ({ rule: 'cap-voltage', refs })
  ok(probeWaived(w({ objs: ['C1', 'U1'] }), p('C1')), 'dasselbe Teil: gedeckt')
  ok(!probeWaived(w({ objs: ['C1', 'U1'] }), p('U1', 'Q9')) && !probeWaived(w({}), p('C1')) && !probeWaived(w({ area: 'drc', objs: ['C1'] }), p('C1')), 'andere Stelle, ohne Teile oder aus einer anderen Prüfung: nicht gedeckt')
  const pt = (key: string, single?: boolean): OpenPoint => ({ text: key, way: 'risk', key, ...(single ? { single } : {}) }), b = auf('buck')
  const r = acceptRisk(b, 'geprüft', [pt('Kleinkram'), pt('Eingangssicherung fehlt', true)])
  ok(r.accepted.join() === 'Kleinkram' && r.left.length === 1, 'fehlender Schutz geht nicht in einer Sammelfreigabe unter')
  let no = ''; try { acceptRisk(b, 'geprüft', [pt('Eingangssicherung fehlt', true)]) } catch (e) { no = String(e) } ok(/einzeln/.test(no), 'nur Schutz offen: Meldung nennt den Weg einzeln')
  ok(acceptPoints(b, [pt('Eingangssicherung fehlt', true)], 'Sicherung im Kabel').accepted.length === 1, 'einzeln geht es')
}

console.log('Schlechter als freigegeben')
{
  const m = (value: number) => Object.values(probeMarks({ dir: 'min', unit: 'V', value, limit: 5, refs: ['U1'] } as unknown as Probe))[0]
  ok(m(1) > m(4) && m(0) > m(0.001) && m(-1) > m(0), 'kleinste Spannung: 0 V und verpolt zählen schlimmer als jeder Rest')
}

console.log('Vias und Spulen')
{
  const via = (drill: number) => stressTest(auf('motor', b => { const n = b.nets.indexOf('OUT1'), t = b.tracks.filter(t => t.net === n).sort((x, y) => Math.hypot(y.b.x - y.a.x, y.b.y - y.a.y) - Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y))[0]
    // Die Bahn läuft in der Mitte über die andere Lage: zwei Vias tragen den ganzen Motorstrom
    const m = (k: number) => ({ x: t.a.x + (t.b.x - t.a.x) * k, y: t.a.y + (t.b.y - t.a.y) * k }), layer = t.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu', v = (k: number) => ({ layers: ['F.Cu', 'B.Cu'], at: m(k), d: drill + 0.3, drill, net: n }) as unknown as Board['vias'][number]
    b.tracks = b.tracks.filter(x => x !== t).concat({ ...t, b: m(0.3) }, { ...t, layer, a: m(0.3), b: m(0.7) }, { ...t, a: m(0.7) }); b.vias.push(v(0.3), v(0.7)) })).probes.find(p => /^Motor an OUT1/.test(p.title))!
  const small = via(0.2), wide = via(1); ok(small.state === 'hält nicht' && wide.state === 'hält', `Motorstrom über ein einzelnes 0,2-mm-Via: ${small.state}, 1 mm: ${wide.state} (${small.how})`)
  const coil = (tu?: (b: Board) => void) => stressTest(auf('netz', tu)).probes.find(p => /^Spule/.test(p.title)), base = coil()!, k = auf('netz').footprints.find(f => /^K\d/.test(f.ref))!
  const high = coil(b => { const f = b.footprints.find(x => x.ref === k.ref)!, on = new Set([...f.pads].map(p => b.nets[p.net])); for (const n of on) if (n && !/5V|GND/i.test(n) && !base.how.includes(n)) b.netVolts = { ...b.netVolts, [n]: { nom: 24, min: 24, max: 24 } } as Board['netVolts'] })
  ok(!!high && (high.value === undefined || Math.abs(high.value - base.value!) < 1e-6) && high.state !== 'hält nicht', `24 V an den Kontakten ändern den Spulenstrom nicht (${high?.how})`)
}

console.log('Bus und Ausschnitt')
{
  const f = (rule: string): ReviewFinding => ({ severity: 'warn', rule, title: rule, detail: '' }) as ReviewFinding, b = auf('buck')
  ok(soundness(b, [f('i2c-address'), f('mlcc-dc-bias')]).warnings.map(x => x.rule).join() === 'i2c-address', 'gleiche I²C-Adresse hält auf, ein Ratschlag nicht')
  const c = b.footprints.find(x => x.pads.some(p => p.net > 0))!, r = 4, xs = c.pads.flatMap(p => [p.at.x, c.at.x]), ys = c.pads.flatMap(p => [p.at.y, c.at.y]), hole = [{ x: Math.min(...xs) - r, y: Math.min(...ys) - r }, { x: Math.max(...xs) + r, y: Math.min(...ys) - r }, { x: Math.max(...xs) + r, y: Math.max(...ys) + r }, { x: Math.min(...xs) - r, y: Math.max(...ys) + r }]
  ok(soundness({ ...b, outline: [...b.outline, hole] }, []).gates.some(g => g.title === 'Alles liegt auf der Platine' && g.detail.includes(c.ref)), 'Bauteil mitten in einem Ausschnitt liegt nicht auf der Platine')
  // Auch ohne Netz: Das Teil steht in Stückliste und Bestückungsdatei
  const lose = (x: Partial<Board['footprints'][number]>) => { const at = { x: b.bbox.maxX + 30, y: 5 }; return soundness({ ...b, footprints: [...b.footprints, { ...c, ref: 'R99', at, pads: c.pads.map(p => ({ ...p, net: 0, at })), ...x }] }, []).gates.some(g => /R99 liegt neben der Platine/.test(g.detail)) }
  ok(lose({}), 'Bauteil ohne Netz neben der Platine fällt auf'); ok(!lose({ dnp: true }), 'nicht bestückt: kein Befund')
  // Tantal mit MnO2: Die fehlende Reserve ist der Mangel, auch innerhalb der Nennspannung
  const w = (rule: string, title: string): ReviewFinding => ({ severity: 'warn', rule, title, detail: '' }) as ReviewFinding
  ok(soundness(b, [w('derate-tantal', 'C1: 12 V an 16 V (75 %)'), w('derate-keramik', 'C2: 12 V an 16 V (75 %)'), w('tantal-hotplug', 'C1: MnO2-Tantal am Steckereingang +12V')]).warnings.map(x => x.rule).join() === 'derate-tantal,tantal-hotplug', 'Tantal ohne Spannungsreserve hält auf, Keramik innerhalb der Grenze nicht')
}

console.log('Bestellnummern bedrahteter Teile und einstellbare Regler')
{
  const R = (value: string, code: string): Board => { const b = schaltung([['R1', value, 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', '1:A 2:B']]); b.footprints[0].props = { LCSC: code }; b.footprints[0].tht = true; for (const p of b.footprints[0].pads) { p.type = 'thru'; p.drill = { d: 0.8 } } return b }, gate = (b: Board) => soundness(b, []).gates.some(g => g.title === 'Bestellnummern passen zum Wert')
  ok(gate(R('4k7', 'C25804')), 'bedrahteter 4k7 mit der Nummer eines 10-kΩ-Widerstands: Widerspruch'); ok(!soundness(R('4k7', 'C999999999'), []).risks.some(x => /Bestellnummer/.test(x.key)), 'unbekannte Nummer am bedrahteten Teil: kein Rauschen')
  const reg = (r2: string) => schaltung([['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+12V 2:GND'], ['U1', 'LM317', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/ADJ:FB 2/OUT:VAUS 3/IN:+12V'], ['R1', '240', 'R:R_0603', '1:VAUS 2:FB'], ['R2', r2, 'R:R_0603', '1:FB 2:GND']]), blind = (b: Board) => soundness(b, []).risks.some(x => x.key === 'Ausgangsspannung nicht nachgerechnet')
  ok(blind(reg('DNF?')) && !blind(reg('720')), 'einstellbarer Linearregler mit unlesbarem Teiler: Ausgang nicht nachgerechnet')
}
console.log(failed ? `\n${failed} Fehler` : '\nUrteil: alles in Ordnung'); process.exit(failed ? 1 : 0)
