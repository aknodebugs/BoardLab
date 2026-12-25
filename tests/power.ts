// Leistungsteil prüfen (hohe Ströme):  npx tsx tests/power.ts [Bibliotheksordner]
// Freie Kupferbreite (Rechenproben), Erkennen und Anordnen der Leistungsstufe, Flächen statt Leiterbahnen, und ganze
// Entwürfe vom Text bis zur verlegten Platine: keine offene Verbindung, kein Regelverstoß, jeder Strompfad breit genug.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freeWidth } from '../src/core/edit/pour'
import { KICAD_SYM_DIR } from '../src/core/library/kicadLib'
import { ipc2221Width } from '../src/core/checks'
import { trackLoads } from '../src/core/current/ampacity'
import { findPowerStage, powerPaths, POUR_FROM, TAP_WIDTH } from '../src/core/design/powerStage'
import { scoreDesign } from '../src/core/design/score'
import { releaseState } from '../src/core/quality/release'
import { isPadVia, runDrc } from '../src/core/drc'
import { liftRings, padRing } from '../src/core/edit/rings'
import { designReview } from '../src/core/review/review'
import { FAB_PROFILES } from '../src/core/rules'
import { checkLayout } from '../src/core/edit/copper'
import { pointInPoly } from '../src/core/geom'
import type { Board, Vec2 } from '../src/core/model'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

console.log('Freie Kupferbreite')
{
  const a = [rect(0, 1, 1, 3)], b = [rect(29, 1, 30, 3)]
  const w0 = freeWidth([rect(0, 0, 30, 4)], [], a, b)
  ok(Math.abs(w0 - 4) < 0.1, `Streifen 30 × 4 mm: ${w0} mm`)
  // Kerbe von oben, 1,5 mm tief: es bleiben 2,5 mm
  const w1 = freeWidth([rect(0, 0, 30, 4)], [rect(14, -1, 16, 1.5)], a, b)
  ok(Math.abs(w1 - 2.5) < 0.1, `mit 1,5 mm tiefer Kerbe: ${w1} mm`)
  // Loch in der Mitte (1 mm hoch): der breitere der beiden Wege zählt, nicht die Summe (vorsichtige Seite)
  const w2 = freeWidth([rect(0, 0, 30, 4)], [rect(14, 2, 16, 3)], a, b)
  ok(Math.abs(w2 - 2) < 0.1, `mit Loch: der breitere Weg, ${w2} mm`)
  ok(freeWidth([rect(0, 0, 10, 4), rect(20, 0, 30, 4)], [], a, b) === 0, 'getrennte Stücke: 0')
  // schmales Pad am Rand eines breiten Streifens: die Einschnürung am Pad zählt nicht
  const w3 = freeWidth([rect(0, 0, 30, 6), rect(-1, 2.5, 0.5, 3.5)], [], [rect(-1, 2.5, 0.5, 3.5)], [rect(29, 1, 30, 3)])
  ok(w3 > 5.8, `Pad 1 mm breit am 6-mm-Streifen: ${w3} mm`)
}

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const lib = resolve(process.argv[2] ?? join(root, 'resources', 'grundbibliothek'))
if (!existsSync(join(lib, KICAD_SYM_DIR))) { console.log('Bibliothek nicht gefunden – Rest übersprungen: ' + lib); process.exit(failed ? 1 : 0) }
process.env.BOARDLAB_LIB = lib

type Built = { power?: { switching: string; rail: string; amps: number; channels: number; edge: string; copper_um: number; paths: string[]; ok: boolean }; copper?: string; board: { width: number; height: number }; routing: { open_after: number } }
const build = (text: string) => { const s = new Session(); const r = s.buildDesign({ text, approval: 'decide' }) as unknown as Built; return { s, r, b: s.board! } }
const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error')
const fp = (b: Board, ref: string) => b.footprints.find(f => f.ref === ref)!
/** Liegt ein Punkt in einer gefüllten Fläche dieses Netzes auf der Lage? */
const inZone = (b: Board, net: number, layer: string, p: Vec2) => b.zones.some(z => z.net === net && z.layer === layer && z.polys.some((pl, i) => pointInPoly(p.x, p.y, pl) && !(z.holes?.[i] ?? []).some(h => pointInPoly(p.x, p.y, h))))

console.log('Dimmer 4 × 6 A, Plus geschaltet (der Auftrag des Nutzers)')
const DIMMER = 'pwm dimmer per esp8266, 4 unabhängige kanäle, max 6A pro strang. eine gemeinsame masse, 12V dc'
{
  const { s, r, b } = build(DIMMER)
  const st = findPowerStage(b)!
  ok(!!st && st.side === 'high' && st.channels.length === 4 && b.nets[st.bus] === 'VIN' && st.busAmps === 24.5 && st.inputRef === 'J1' && b.nets[st.feed?.raw ?? 0] === 'VIN_RAW' && st.feed!.refs.length === 4, `Leistungsstufe erkannt: ${st?.side}, ${st?.channels.length} Kanäle an ${b.nets[st?.bus ?? 0]} (${st?.busAmps} A), Einspeisung ${st?.inputRef}, Verpolschutz ${st?.feed?.refs.join(', ')}`)
  ok(ipc2221Width(24.5, 0.035) > 12 && b.copperThickness['F.Cu'] === 0.07 && b.copperThickness['B.Cu'] === 0.07 && /70 µm/.test(r.copper ?? '') && runDrc(b).fab.id === 'jlc-2l-2oz', '24,5 A bräuchten mit 35 µm 24,8 mm: gebaut mit 70 µm (2 oz), Fertigungsprofil passt dazu')
  ok(r.routing.open_after === 0 && checkLayout(b).airwires.length === 0, 'keine offene Verbindung')
  const errs = errors(b)
  ok(errs.length === 0, `Regelprüfung ohne Fehler${errs.length ? ': ' + errs.slice(0, 3).map(e => e.text).join(' | ') : ''}`)
  // Flächen statt Leiterbahnen: Schiene oben, Zuleitung auch unten, je Kanal eine Ausgangsfläche – alle fest (firm)
  const firm = (b.pours ?? []).filter(p => p.firm)
  ok(firm.length === 7 && firm.filter(p => p.net === st.feed!.raw).map(p => p.layer).sort().join() === 'B.Cu,F.Cu' && firm.filter(p => p.net === st.bus).map(p => p.layer).join() === 'F.Cu' && st.channels.every(c => firm.some(p => p.net === c.out && p.layer === 'F.Cu')) && firm.every(p => p.connect === 'solid'),
    `7 Leistungsflächen: Klemme bis Verpolschutz auf beiden Lagen, Schiene dahinter, 4 Ausgänge (${firm.map(p => `${b.nets[p.net]}@${p.layer}`).join(', ')})`)
  const cls = b.rules!.classes.find(c => c.nets.includes('VIN_RAW'))!
  ok(cls.trackWidth === TAP_WIDTH && cls.current === 24.5 && /Fläche/.test(cls.name) && b.tracks.filter(t => t.net === st.bus).every(t => t.w <= 0.4 + 1e-9), `Netzklasse „${cls.name}": Strom 24,5 A, Abgriffe ${cls.trackWidth} mm – keine 24,8-mm-Bahn verlangt`)
  // die Anschlüsse der Schalter und Klemmen liegen wirklich in ihren Flächen
  const src = st.channels.map(c => fp(b, c.q).pads.find(p => p.net === st.bus)!), tab = st.channels.map(c => fp(b, c.q).pads.filter(p => p.net === c.out).sort((x, y) => y.size.x * y.size.y - x.size.x * x.size.y)[0])
  const inPins = fp(b, 'J1').pads.filter(p => p.net === st.feed!.raw)
  ok(inPins.length === 2 && inPins.every(p => inZone(b, st.feed!.raw, 'F.Cu', p.at) && inZone(b, st.feed!.raw, 'B.Cu', p.at)), 'beide Plus-Stifte der Einspeiseklemme sitzen in der Zuleitung, oben und unten')
  ok(tab.every((p, k) => inZone(b, st.channels[k].out, 'F.Cu', p.at)), 'jede Kühlfahne sitzt in ihrer Ausgangsfläche')
  const stitch = b.vias.filter(v => v.stitch && v.net === st.feed!.raw)
  ok(stitch.length >= 8 && stitch.every(v => v.drill === 0.5 && inZone(b, st.feed!.raw, 'F.Cu', v.at) && inZone(b, st.feed!.raw, 'B.Cu', v.at)), `${stitch.length} Verbindungs-Vias (0,5 mm) zwischen den beiden Lagen der Zuleitung`)
  // eine Reihe an einer Kante: Klemmen auf einer Linie, Einspeisung in der Mitte, Schalter dahinter in einer Linie
  const horiz = r.power!.edge === 'bottom' || r.power!.edge === 'top'
  const along = (p: Vec2) => horiz ? p.x : p.y, across = (p: Vec2) => horiz ? p.y : p.x
  const terms = ['J3', 'J4', 'J5', 'J6'].map(j => fp(b, j)), qs = st.channels.map(c => fp(b, c.q))
  ok(new Set(terms.map(f => across(f.at).toFixed(2))).size === 1 && new Set(qs.map(f => across(f.at).toFixed(2))).size === 1 && new Set(src.map(p => across(p.at).toFixed(2))).size === 1, `Leistungsteil an der Kante ${r.power!.edge}: Lastklemmen in einer Reihe, Schalter in einer Reihe davor`)
  const xin = along(fp(b, 'J1').pads.filter(p => p.net === st.feed!.raw).reduce((a, p) => ({ x: a.x + p.at.x / 2, y: a.y + p.at.y / 2 }), { x: 0, y: 0 }))
  ok(src.filter(p => along(p.at) < xin).length === 2 && src.filter(p => along(p.at) > xin).length === 2, 'Einspeisung in der Mitte: zwei Kanäle je Seite, je Seite höchstens der halbe Strom')
  // Steuerteil getrennt: das Funkmodul liegt nicht zwischen Klemmen und Schiene
  const u2 = fp(b, 'U2'), far = Math.abs(across(u2.at) - across(terms[0].at)), near = Math.abs(across(src[0].at) - across(terms[0].at))
  ok(far > near + 5, `Steuerteil getrennt: Funkmodul ${far.toFixed(1)} mm von der Klemmenreihe, die Schiene ${near.toFixed(1)} mm`)
  // Strompfade nachgemessen
  const paths = powerPaths(b, st)
  const feed = paths[0], side = paths.find(p => p.name === 'Schiene links')!, outP = paths.find(p => /^Q\d+ → Klemme/.test(p.name))!
  // Verpolschutz: jede Kühlfahne in der Fläche der Klemme, jede Source in der Schiene – nichts dazwischen läuft über eine Leiterbahn
  ok(st.feed!.refs.every(q => fp(b, q).pads.some(p => p.net === st.feed!.raw && inZone(b, p.net, 'F.Cu', p.at)) && fp(b, q).pads.some(p => p.net === st.bus && inZone(b, p.net, 'F.Cu', p.at))), 'Verpolschutz: Kühlfahnen in der Klemmenfläche, Source-Pads in der Schiene')
  ok(paths.length === 11 && paths.filter(p => /^Masse/.test(p.name)).length === 2 && paths.filter(p => /^Masse/.test(p.name)).every(p => p.layer === 'B.Cu' && Math.abs(p.need - side.need) < 0.2) && paths.every(p => p.ok) && r.power!.ok, 'alle 11 Strompfade breit genug (9 im Plus, 2 im Masse-Rückweg unten): ' + paths.map(p => `${p.name} ${p.have}/${p.need}`).join(', '))
  ok(Math.abs(feed.need - ipc2221Width(24.5, 0.07)) < 0.01 && Math.abs(side.need - ipc2221Width(12, 0.07)) < 0.01 && Math.abs(outP.need - ipc2221Width(6, 0.07)) < 0.01, `nötige Breiten nach IPC-2221 bei 70 µm: Zuleitung ${feed.need} mm, Schiene je Seite ${side.need} mm, Ausgang ${outP.need} mm`)
  // fremde Leiterbahnen schneiden die Schiene nicht: keine Bahn eines anderen Netzes liegt in der Fläche
  const cut = b.tracks.filter(t => t.net !== st.bus && t.layer === 'F.Cu' && [t.a, t.b, { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }].some(p => inZone(b, st.bus, 'F.Cu', p)))
  ok(cut.length === 0, 'keine fremde Leiterbahn in der Stromschiene')
  // Bewertung: eigene Sperre für die Strompfade, Strombelastbarkeit ohne Beanstandung der Abgriffe
  const sc = scoreDesign(b)
  const gate = sc.gates.find(g => g.title === 'Leistungsflächen tragen den Strom')
  ok(!!gate?.ok && sc.gates.every(g => g.ok), `Bewertung ${sc.score}, Sperre „Leistungsflächen tragen den Strom" frei: ${gate?.detail}`)
  const loads = trackLoads(b)
  ok(loads.filter(l => l.area).length === 6 && loads.every(l => l.level === 'ok'), 'Strom je Leiterbahn: Flächen-Netze gelten als von der Fläche getragen, nichts zu schmal')
  // Masse: Schraubklemmen voll angebunden, Stiftleisten weiter mit Wärmefalle
  ok((b.pours ?? []).filter(p => !p.firm).every(p => p.solidDrill === 1.2 && p.connect === 'relief'), 'Masseflächen: Schraubklemmen (Bohrung ab 1,2 mm) voll angebunden')

  // dieselbe Platine mit 35 µm: die Messung fällt durch, die Platine gilt als nicht fertig
  const thin: Board = { ...b, copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 } }
  const bad = powerPaths(thin, st).filter(p => !p.ok), sc2 = scoreDesign(thin)
  ok(bad.length >= 2 && bad.some(p => /Schiene links/.test(p.name)) && releaseState(thin).verdict === 'nicht fertig' && sc2.gates.some(g => !g.ok && g.title === 'Leistungsflächen tragen den Strom') && sc2.hints.some(h => /Strompfad zu schmal/.test(h)),
    `Gegenprobe mit 35 µm: ${bad.length} Strompfade zu schmal (${bad[0]?.name} ${bad[0]?.have}/${bad[0]?.need} mm) – „nicht fertig"`)

  // andere Kante: neu platziert, neu verlegt, wieder ohne Fehler
  const p2 = s.autoPlace({ gap: 2.5, seed: 7, aspect: 1, power_edge: 'left' }) as unknown as { power: Built['power']; width: number; height: number }
  const r2 = s.routeAll({}) as unknown as { open_after: number }
  const b2 = s.board!, e2 = errors(b2)
  ok(p2.power!.edge === 'left' && p2.power!.ok && r2.open_after === 0 && e2.length === 0 && powerPaths(b2, findPowerStage(b2)!).every(p => p.ok), `Leistungsteil an die linke Kante: ${p2.width} × ${p2.height} mm, verlegt, Regelprüfung ohne Fehler${e2.length ? ' – ' + e2[0].text : ''}`)
  ok((b2.pours ?? []).filter(p => p.firm).length === 7 && (b2.pours ?? []).filter(p => !p.firm).every(p => p.outline.every((q, i) => Math.abs(q.x - b2.outline[0][i].x) < 1e-6 && Math.abs(q.y - b2.outline[0][i].y) < 1e-6)), 'Leistungsflächen neu angelegt (nicht verdoppelt), Masseflächen folgen dem neuen Umriss')
  // power: false schaltet den Leistungsteil ab – dann bleiben keine Leistungsflächen zurück
  s.autoPlace({ power: false })
  ok(!(s.board!.pours ?? []).some(p => p.firm) && !s.board!.vias.length, 'power: false – keine Leistungsflächen, keine Vias übrig')
}

console.log('4 × 3 A Plus geschaltet (35 µm reichen)')
{
  const { r, b } = build('pwm dimmer per esp32, 4 unabhängige kanäle, max 3A pro strang. eine gemeinsame masse, 12V dc')
  const st = findPowerStage(b)!, e = errors(b)
  ok(st.side === 'high' && st.busAmps === 12.5 && ipc2221Width(12.5, 0.035) > POUR_FROM && ipc2221Width(12.5, 0.035) < 12 && b.copperThickness['F.Cu'] === 0.035 && !r.copper, '12,5 A: 9,8 mm bei 35 µm – als Fläche auf beiden Lagen machbar, kein 2-oz-Aufschlag')
  ok(r.routing.open_after === 0 && e.length === 0 && r.power!.ok, `verlegt, Regelprüfung ohne Fehler, Strompfade breit genug${e.length ? ' – ' + e[0].text : ''}`)
}

console.log('4 × 3 A Minus geschaltet (Schiene an den Klemmen)')
let lowSize = ''
{
  const { r, b } = build('ESP32 schaltet 4 Heizungen je 3 A, 24 V Versorgung')
  const st = findPowerStage(b)!, e = errors(b)
  ok(!!st && st.side === 'low' && st.channels.length === 4 && r.power!.switching === 'Minus (Low-Side)', `Leistungsstufe: ${st?.side}, ${st?.channels.length} Kanäle`)
  const firm = (b.pours ?? []).filter(p => p.firm)
  ok(firm.filter(p => p.net === st.bus).map(p => p.layer).sort().join() === 'B.Cu,F.Cu' && firm.length === 8 && firm.filter(p => p.net === st.feed!.raw).length === 1 && firm.filter(p => b.nets[p.net] === 'GND' && p.layer === 'F.Cu').length === 1, 'Schiene auf der Unterseite über die Klemmenreihe mit Anschluss oben am Verpolschutz, 4 Ausgangsflächen oben, Massefläche oben über den Source-Pads')
  // Sicherheitsprüfung: Verpolschutz, Klemmspannung und Überspannungsschutz ohne Beanstandung (Lasten hinter den MOSFETs, 80-V-Typ, 60-V-Regler)
  const safe = designReview(b).filter(f => f.severity !== 'info' && /^(tvs-clamp|reverse-polarity|cable-tvs|derate-vds|hotplug-voltage)$/.test(f.rule))
  ok(!safe.length && !!st.feed && st.feed.refs.length === 4, `24 V: keine Warnung zu Verpolung und Klemmspannung, ${st.feed?.refs.length} MOSFETs im Verpolschutz${safe.length ? ' – ' + safe[0].title : ''}`)
  // Masse-Rückweg: Source-Pads sitzen in der Massefläche, der Weg zur Einspeisung ist gemessen und trägt den ganzen Strom
  const gp = powerPaths(b, st).filter(p => p.net === 'GND')
  ok(gp.length >= 3 && gp.some(p => p.name === 'Masse → Einspeisung' && p.amps === st.busAmps) && gp.every(p => p.ok && p.layer === 'F.Cu'), 'Masse-Rückweg gemessen: ' + gp.map(p => `${p.name} ${p.have}/${p.need}`).join(', '))
  const gz = (q: Vec2) => b.zones.some(z => b.nets[z.net] === 'GND' && z.layer === 'F.Cu' && z.pour !== undefined && b.pours![z.pour].firm && z.polys.some(pl => pointInPoly(q.x, q.y, pl)))
  ok(st.channels.every(c => fp(b, c.q).pads.filter(p => b.nets[p.net] === 'GND').every(p => gz(p.at))) && gz(fp(b, 'J1').pads.find(p => b.nets[p.net] === 'GND')!.at), 'jedes Source-Pad und der Massepin der Einspeisung sitzen in der Massefläche (keine Stichleitung, kein einzelnes Via)')
  ok(r.routing.open_after === 0 && e.length === 0 && r.power!.ok && powerPaths(b, st).every(p => p.ok), `verlegt, Regelprüfung ohne Fehler, Strompfade breit genug${e.length ? ' – ' + e[0].text : ''}: ${r.power!.paths.slice(0, 2).join('; ')}`)
  lowSize = `${r.board.width}×${r.board.height}`
}

// (12 V: bei 24 V tragen vier MOSFETs des Verpolschutzes nur rund 15 A)
console.log('6 × 3 A Minus geschaltet mit ESP32-S3: 70 µm Kupfer, Wärmevias im Modul, USB-C-Schirmlaschen')
{
  const { r, b } = build('ESP32 schaltet 6 Heizungen je 3 A, Minus schalten, 12 V')
  const d = runDrc(b), e = d.violations.filter(v => v.severity === 'error')
  ok(b.copperThickness['F.Cu'] === 0.07 && d.fab.id === 'jlc-2l-2oz' && d.fab.pthRing === 0.254, `70 µm Kupfer, Profil ${d.fab.id}, Restring Durchsteckpad ${d.fab.pthRing} mm (JLCPCB, 2 oz)`)
  // Vias im Massepad des Moduls: geprüft wie Vias (Bohrung ≥ 0,15 mm, Ring ≥ 0,05 mm), nicht wie Bauteilbohrungen
  const mod = b.footprints.find(f => /ESP32-S3-WROOM/.test(f.lib))!
  const pv = mod.pads.filter(p => isPadVia(mod, p))
  ok(pv.length === 12 && pv.every(p => p.drill!.d === 0.2 && p.size.x === 0.6) && !mod.pads.some(p => p.type === 'thru' && !isPadVia(mod, p)), `${mod.ref}: 12 Vias im Pad 41 (0,6/0,2 mm) erkannt und unverändert`)
  const modMsgs = d.violations.filter(v => (v.kind === 'ring' || v.kind === 'via' || v.kind === 'drill') && v.text.startsWith(mod.ref + ' '))
  ok(!modMsgs.length, `keine Restring-, Via- oder Bohrungsmeldung am Modul${modMsgs.length ? ': ' + modMsgs[0].text : ''}`)
  // Schirmlaschen der USB-C-Buchse: Kupfer um die Bohrung auf ≥ 0,254 mm Ring vergrößert, Bohrung wie im Datenblatt
  const usb = b.footprints.find(f => /USB_C/.test(f.lib))!, sh = usb.pads.filter(p => p.num === 'SH')
  ok(sh.length === 4 && sh.every(p => padRing(p) >= 0.254 && p.drill!.d === 0.6 && [1.2, 1.7].includes(p.drill!.w!)) && /Restring für 2 oz/.test(r.copper ?? ''), `USB-C-Schirmlaschen: Ring ${sh.map(p => padRing(p).toFixed(3)).join('/')} mm, Bohrung unverändert, im Bericht genannt`)
  ok(r.routing.open_after === 0 && e.length === 0, `verlegt, Regelprüfung ohne Fehler${e.length ? ' – ' + e.length + ': ' + e[0].text : ''}`)
  // Ob das Layout gut genug ist, sagt seit 0.9 die Layoutnote (quality.ts), nicht diese Prüfung. Früher standen hier
  // drei Hinweise (30-V-MOSFETs an 26,4 V, Restkapazität am Reglereingang, Überschwingen beim Einstecken) – die Bausteine sind jetzt danach gewählt.
  const sc = scoreDesign(b), rules = designReview(b).filter(f => f.severity === 'warn').map(f => f.rule)
  ok(sc.score >= 75 && sc.gates.every(g => g.ok && g.checked !== false) && !['derate-vds', 'mlcc-dc-bias', 'hotplug-voltage', 'tvs-clamp', 'cable-tvs'].some(r => rules.includes(r)), `Prüfpunkte ${sc.score}, keine Sperre, keine Hinweise zu Spannungsfestigkeit und Eingang; übrig: ${rules.join(', ')}`)
}
{
  // Gegenprobe ohne Anheben: dieselben Laschen mit 0,2 mm Ring sind bei 2 oz ein Fehler, bei 1 oz nur ein Hinweis
  const f = { ref: 'J9', lib: 'x', pads: [{ num: 'SH', type: 'thru', shape: 'oval', size: { x: 1, y: 2.1 }, drill: { d: 0.6, w: 1.7 }, at: { x: 0, y: 0 }, local: { x: 0, y: 0 }, rot: 0, rratio: 0, layers: ['F.Cu', 'B.Cu'], net: 1 }] } as unknown as Board['footprints'][number]
  const fab2 = FAB_PROFILES.find(p => p.id === 'jlc-2l-2oz')!
  const lifted = liftRings({ footprints: [f] } as unknown as Board, fab2)
  ok(Math.abs(padRing(f.pads[0]) - 0.2) < 1e-9 && lifted.changed.length === 1 && lifted.board.footprints[0].pads[0].size.x === 1.11 && lifted.board.footprints[0].pads[0].size.y === 2.21, 'Ring 0,2 mm → Pad 1,11 × 2,21 mm (Ring 0,255 mm)')
  ok(liftRings(lifted.board, fab2).changed.length === 0 && liftRings({ footprints: [f] } as unknown as Board, FAB_PROFILES.find(p => p.id === 'jlc-2l-1oz')!).changed.length === 0, 'reicht der Ring schon (oder 1 oz): nichts geändert')
}

console.log('Kontrolle: Entwurf ohne hohe Ströme bleibt, wie er war')
{
  const { r, b } = build('Ich brauche eine kleine Platine, die über WLAN zwei Ventile schaltet. Netzteil hab ich mit 12 Volt, die Ventile ziehen je 1,5 A.')
  ok(!r.power && !findPowerStage(b) && !(b.pours ?? []).some(p => p.firm && !p.trunk || p.solidDrill) && b.copperThickness['F.Cu'] === 0.035, '3,5 A am Eingang (1,7 mm): Leiterbahnen wie bisher, kein Leistungsteil')
  const cls = b.rules!.classes.find(c => c.nets.includes('VIN_RAW'))!
  // der Abgleich mit dem Wunsch ist neu und gilt für jeden Entwurf; hier geht es um die Sperren des Leistungsteils
  ok(cls.trackWidth === 1.7 && cls.name === 'Strom 3,5 A' && errors(b).length === 0 && r.routing.open_after === 0 && scoreDesign(b).gates.filter(g => g.title !== 'Platine entspricht dem Wunsch').length === 6, `Netzklasse ${cls.name} mit ${cls.trackWidth} mm, verlegt ohne Fehler, sechs Sperren wie bisher`)
  ok(`${r.board.width}×${r.board.height}` !== lowSize, `verschiedene Aufträge, verschiedene Platinen: ${r.board.width}×${r.board.height} mm gegen ${lowSize} mm`)
}

console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
