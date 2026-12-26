// Relais, Trennstrecke über alle Lagen und die Bausteine der zweiten Runde:  npx tsx tests/relais.ts [Bibliotheksordner]
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { briefing } from '../src/core/design/questions'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements, type Requirements } from '../src/core/design/requirements'
import { isolatedSides } from '../src/core/design/isolation'
import { relayBlock, relayDesign, relayFor, RELAY_GAP, RELAYS } from '../src/core/design/relay'
import { bridgeFits, VNH5019 } from '../src/core/design/bridge'
import { lowsideFet, NFETS } from '../src/core/design/loads'
import { usbSerial33 } from '../src/core/design/usbSerial'
import { stressTest } from '../src/core/quality/stress'
import { senseFor } from '../src/core/design/sense'
import { BUCK_HV } from '../src/core/design/entry'
import { LIMITS } from '../src/core/design/requirements'
import { crossClearance, netRules } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { layoutQuality } from '../src/core/quality/quality'
import { textBox } from '../src/core/edit/labels'
import { bodyPoly, overlaps, textPoly } from '../src/core/design/slantText'
import { bomLines, cplCorrection, cplParts, jlcBomCsv } from '../src/core/export/jlc'
import type { Board } from '../src/core/model'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
process.env.BOARDLAB_LIB = resolve(process.argv[2] ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'resources', 'grundbibliothek'))
const build = (text: string) => { const s = new Session(); const r = s.buildDesign({ text, approval: 'decide' }) as unknown as { routing: { open_after: number } }; return { r, b: s.board! } }
const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error').map(v => v.text)
const P = (t: string) => { const q = parseRequirements(t); return { ...q, plan: planDesign(q.req) } }
const ids = (t: string) => P(t).plan.blocks.map(b => b.block.id)

console.log('Auslegung')
{
  ok(relayFor(1)?.type === 'signal' && relayFor(1.1)?.type === 'power' && relayFor(7)?.type === 'power' && !relayFor(7.5), 'bis 1 A Signalrelais, bis 7 A Leistungsrelais, darüber keins')
  const c = (a: number, lo: number, hi: number, bat = false, b5 = false) => { const d = relayDesign(a, lo, hi, bat, b5); return d ? `${d.coil.v}${d.rail}` : '' }
  ok(c(1, 21.6, 26.4) === '24in' && c(1, 10.8, 13.2) === '12in' && c(3, 4.5, 5.5) === '5in', 'Spule am Eingang, wenn die Spannung passt')
  ok(c(3, 9, 28, false, true) === '55V' && c(3, 3, 4.5, true) === '33V3', 'weiter Eingang: Spule an 5 V, Akku: an 3,3 V')
  ok(RELAYS.every(t => t.coils.every(x => x.amps < 0.15)), 'jede Spule unter dem Dauerstrom der Freilaufdiode 1N4148W (150 mA)')
}

console.log('Wunsch')
{
  const on = P('ESP32 mit 4 Relais auf der Platine, 12 V, Kontakte 5 A')
  ok(on.req.relayAmps === 5 && on.req.loadCurrent === 0.2 && on.plan.blocks.filter(b => b.block.id === 'relay').length === 4 && !on.plan.blocks.some(b => b.block.id === 'lowside') && !on.plan.blocking.length, 'Relais auf der Platine mit 5 A je Kontakt')
  ok(ids('ESP32 mit 2 externen Relais an 24 V').filter(i => i === 'lowside').length === 2 && P('ESP32 mit 2 Relais auf der Platine für 230 V, 24 V').req.relayAmps === undefined, 'externe Relais bleiben Lastausgänge, bei 230 V kommt keins auf die Platine')
  const big = P('ESP32 mit Relais auf der Platine, 12 V').req
  ok(planDesign({ ...big, relayAmps: 12 } as Requirements).blocking.some(t => /7 A/.test(t)), '12 A je Kontakt hält an und nennt die Grenze')
}

{
  // steht die Antwort schon im Satz, gilt sie ohne Rückfrage; sonst zählt der Vorschlag
  const ort = (t: string) => { const p = parseRequirements(t), b = briefing(p.req, p.known, t); return b.effective.get('relais.ort') ?? b.questions.find(q => q.field === 'relais.ort')?.suggest ?? '' }
  ok(/^extern/.test(ort('ESP32-S3 an 24 V, 4 Lastausgänge je 2 A für Relais')) && /^auf der Platine/.test(ort('ESP32 mit 2 Relais, 12 V')), '„Lastausgänge für Relais" meint Relais außerhalb, „2 Relais" welche auf der Platine')
}

console.log('Garagentor')
const tor = build('Ich brauche eine Steuerung für mein Garagentor').b
{
  const k = tor.footprints.find(f => /^K\d/.test(f.ref)), sides = isolatedSides(tor), nr = netRules(tor), rel = sides.find(s => s.kind === 'relay')
  ok(!!k && /G5V-1 DC24/.test(k.value) && rel?.nets.length === 3 && !sides.some(s => s.kind === 'input') && tor.nets.includes('DI_FUSED'), `Relais mit drei freien Kontakten; Endlagen als trockene Kontakte, aus der Platine gespeist (${k?.value})`)
  ok(!!rel && rel.nets.every(n => nr[n].allLayers && nr[n].clearance === RELAY_GAP) && crossClearance(nr, rel.nets[0], rel.nets[1]) === 0, 'Trennabstand als Netzklasse über alle Lagen, nicht zwischen den Kontakten desselben Relais')
  const e = errors(tor); ok(!e.length, `keine Regelfehler ${e.slice(0, 2).join('; ')}`)
  const ql = layoutQuality(tor); ok(ql.notJudged.some(t => /getrennten Seiten/.test(t)) && !ql.findings.some(f => /DI_|REL1_/.test(f.text) && /Massefläche|Stromschleife/.test(f.text)), 'Bewertung verlangt keine Masse unter der getrennten Seite und sagt, dass sie dort nicht misst')
  // Gegenprobe: fremde Bahn auf der anderen Lage quer unter der Eingangsseite
  // (die Endlagen des Garagentors sind trockene Kontakte ohne Trennung, deshalb an einer Platine mit SPS-Eingängen)
  const sps = build('ESP32-S3 an 24 V mit 4 Eingängen von der SPS').b, inp = isolatedSides(sps).find(s => s.kind === 'input')!, t = sps.tracks.filter(t => inp.nets.includes(t.net)).sort((a, b) => Math.hypot(b.a.x - b.b.x, b.a.y - b.b.y) - Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y))[0]
  const m = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, net = sps.nets.findIndex(n => /3V3/.test(n)), other = t.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu'
  const bad = runDrc({ ...sps, tracks: [...sps.tracks, { a: { x: m.x - 0.5, y: m.y - 0.5 }, b: { x: m.x + 0.5, y: m.y + 0.5 }, w: 0.3, layer: other, net }] }).violations.filter(v => v.severity === 'error' && /^Trennstrecke/.test(v.text))
  ok(bad.length >= 1 && new Set(bad.map(v => v.text)).size === bad.length && /anderen Lage/.test(bad[0].text), `fremde Bahn unter der Eingangsseite fällt auf: ${bad.map(v => v.text.slice(0, 95)).join(" | ")}`)
}

console.log('Stoß am 24-V-Eingang')
{
  const bad = stressTest(tor).probes.filter(p => p.state === 'hält nicht'), q = tor.footprints.filter(f => /^Q/.test(f.ref)).map(f => f.value)
  ok(!bad.length && q.includes('SSM3K2615R') && !q.includes('AO3400A'), `Belastungsprobe des Garagentors ohne Ausfall (${q.join(', ')}) ${bad.map(p => p.title).join(' ')}`)
  const drv = (v: number) => relayBlock(relayDesign(1, v * 0.9, v * 1.1, false, true)!).parts.find(p => p.key === 'Q')!.value
  ok(drv(24) === 'SSM3K2615R' && drv(5) === 'AO3400A' && NFETS.small60.vds >= 60 && lowsideFet(26.4, 0.5).vds >= 60 && lowsideFet(26.4, 0.9).vds >= 60, 'jeder Schalter an 24 V sperrt mindestens 60 V')
  const s = new Session(), t = 'Ich brauche eine Steuerung für mein Garagentor, 24 V', o = (s.planDesign({ text: t }) as unknown as { open_questions: { field: string; options: string[] }[] }).open_questions.find(q => q.field === 'relais.aufgabe')!.options.find(x => /^Motor direkt/.test(x))!
  s.planDesign({ text: t, answers: { 'relais.aufgabe': o } })
  const n = (id: string) => s.plan!.blocks.filter(b => b.block.id === id).length; ok(n('relay') === 2 && n('lowside') === 0, '„Motor direkt (2 Relais)": zwei Relais, keine Lastausgänge')
}
{
  // automatischer Reset gegen die Wahrheitstabelle des ESP32-DevKitC V4: DTR RTS → EN IO0 (Pegel am Wandler, aktiv = Low)
  const b = usbSerial33(true), net = (pin: string) => b.nets.find(n => n.pins.includes(pin))!, via = (q: string) => { const base = net(`${q}.B`), res = base.pins.find(p => /^R/.test(p))!.split('.')[0]; return b.nets.find(n => n !== base && n.pins.some(p => p.startsWith(res + '.')))!.name }
  const out = (dtr: number, rts: number, name: string) => { const lv: Record<string, number> = { UART_DTR: dtr, UART_RTS: rts }, q = b.nets.find(n => n.name === name)!.pins[0].split('.')[0]; return lv[via(q)] === 1 && lv[net(`${q}.E`).name] === 0 ? 0 : 1 }
  const table = [[1, 1], [0, 0], [1, 0], [0, 1]].map(([d, r]) => `${out(d, r, 'MCU_RST')}${out(d, r, 'MCU_BOOT')}`).join(' ')
  ok(table === '11 11 01 10', `automatischer Reset schaltet wie das DevKitC (${table})`)
}

console.log('Beschriftung')
const drohne = build('Drohne mit ESP32, 4 Motoren, LiPo-Akku').b
for (const [name, b] of [['Garagentor', tor], ['Drohne', drohne]] as const) for (const l of ['F.SilkS', 'B.SilkS']) {
  const t = b.texts.filter(t => t.layer === l && t.text.trim()).map(t => ({ t: t.text, x: textBox(t) })), hits: string[] = []
  t.forEach((p, i) => t.slice(i + 1).forEach(q => { if (p.x.minX < q.x.maxX && p.x.maxX > q.x.minX && p.x.minY < q.x.maxY && p.x.maxY > q.x.minY) hits.push(p.t + '/' + q.t) }))
  ok(!hits.length, `${name} ${l}: ${t.length} Texte, keiner liegt auf einem anderen ${hits.slice(0, 3).join(' ')}`)
}

console.log('Drohnenrahmen: Beschriftung an den Armen')
{
  const text = 'Platine für eine kleine Drohne mit ESP32-S3', s = new Session(), p = s.planDesign({ text }) as unknown as { open_questions?: { field: string; options?: string[] }[] }, answers: Record<string, string> = {}
  for (const q of p.open_questions ?? []) if (q.options?.length) answers[q.field] = q.options[0]
  const f = (s.buildDesign({ text, approval: 'decide', answers }) as unknown as { finish: { texts: string[]; missing?: string[] } }).finish, b = s.board!
  const arm = b.texts.filter(t => /^(BAT\+|M\d-)$/.test(t.text) && Math.abs(((t.rot % 90) + 90) % 90 - 45) < 0.1)
  ok(arm.length === 8 || !!f.missing?.some(m => /ohne Aufdruck/.test(m)), `je Arm BAT+ und M− im Winkel des Arms (${arm.length} von 8), sonst als fehlend gemeldet`)
  // jeder Text steht dem eigenen Anschluss am nächsten
  const pads = b.footprints.filter(x => /^J[4-7]$/.test(x.ref)).flatMap(x => x.pads), mid = (l: { x: number; y: number }[]) => ({ x: l.reduce((a, v) => a + v.x, 0) / l.length, y: l.reduce((a, v) => a + v.y, 0) / l.length })
  ok(arm.every(t => { const c = mid(textPoly(t)), q = [...pads].sort((x, y) => Math.hypot(x.at.x - c.x, x.at.y - c.y) - Math.hypot(y.at.x - c.x, y.at.y - c.y))[0]; return (t.text === 'BAT+') === !/M\d_N$/.test(b.nets[q.net]) }), 'jeder Text steht an seinem Anschluss')
  for (const [l, side] of [['F.SilkS', 'top'], ['B.SilkS', 'bottom']] as const) {
    const all = [...b.texts.filter(t => t.layer === l && t.text.trim()).map(t => ({ t, own: '' })), ...b.footprints.flatMap(x => x.texts.filter(t => t.layer === l && t.text.trim()).map(t => ({ t, own: x.ref })))].map(x => ({ ...x, p: textPoly(x.t) })), bad: string[] = []
    all.forEach((x, i) => { all.slice(i + 1).forEach(y => { if (overlaps(x.p, y.p)) bad.push(`${x.t.text}/${y.t.text}`) }); if (!x.own) b.footprints.forEach((g, k) => { if (g.side === side && g.pads.length && overlaps(bodyPoly(b, k, 0), x.p)) bad.push(`${x.t.text} auf ${g.ref}`) }) })
    ok(!bad.length, `${l}: ${all.length} Texte samt Bezeichnern, keiner auf einem anderen, keiner auf einem Bauteil ${bad.slice(0, 5).join(', ')}`)
  }
  ok(b.name === 'Kleine Drohne' && b.texts.some(t => /^Kleine Drohne {2}V/.test(t.text)) && b.texts.filter(t => /VORN/.test(t.text)).length === 1 && !b.texts.some(t => /\bC?CW\b/.test(t.text)), 'Name aus dem Wunsch, VORN einmal, keine erfundene Drehrichtung')
}

console.log('Weitere Bausteine')
{
  ok(LIMITS.railA === BUCK_HV.amps && !P('Schaltregler 12 V auf 5 V, 3 A').plan.blocking.length, '5 V mit 3 A: Regler TPS54360B, kein Halt')
  ok(ids('ESP32 mit RFID Leser RC522, USB-C').includes('rfid') && P('ATmega328P mit RFID Leser, 12 V').plan.blocking.some(t => /RFID/.test(t)), 'RFID-Anschluss am ESP32; am ATmega328P hält der Plan an')
  ok(senseFor(24.4)?.type === 'INA219' && senseFor(45.4)?.type === 'INA228' && !senseFor(90), 'Messbaustein nach der Stoßspannung')
  const s = P('ESP32 mit Strommessung an 24 V'), isen = s.plan.blocks.find(b => b.block.id === 'isense')
  ok(!!isen && /INA228/.test(isen.block.title) && s.req.features.includes('i2c') && s.plan.blocks.find(b => /^revpol/.test(b.block.id))?.rename.VIN === 'VIN_S', 'Strommessung an 24 V: INA228 hinter dem Verpolschutz')
  ok(P('ESP32 mit Strommessung, USB-C').plan.blocking.some(t => /Strommessung/.test(t)), 'Strommessung am USB-Eingang: hält an statt still zu fehlen')
  ok(bridgeFits(10.8, 13.2, true) && !bridgeFits(21.6, 26.4, true), 'VNH5019 nur für 12 V')
  const m = P('ESP32 steuert einen 12-V-Motor mit 6 A, Versorgung 12 V'), m24 = P('ESP32 steuert einen 24-V-Motor mit 5 A, Versorgung 24 V')
  ok(m.plan.blocks.some(b => b.block.id === 'motor_big') && !m.plan.blocking.length && m.plan.gpio.some(g => g.signal === 'M1_PWM') && m24.plan.blocking.some(t => /12-V-Motoren/.test(t)), `12 V 6 A baubar (bis ${VNH5019.amps} A), 24 V 5 A hält an`)
}

console.log('STM32F103')
{
  const r = P('STM32F103 mit CAN, RS-485, I2C und 2 Relais auf der Platine, 24 V'), pin = (s: string) => r.plan.gpio.find(g => g.signal === s)?.pin
  ok(r.req.mcu === 'stm32f103' && !r.plan.blocking.length && pin('CAN_TX') === 'PB9' && pin('CAN_RX') === 'PB8' && pin('SDA') === 'PB7' && pin('SCL') === 'PB6', 'CAN und I²C an den Pins, die der Chip dafür hat')
  ok(P('Platine mit STM32F4 und 2 LEDs').req.mcu === 'stm32' && P('Platine mit STM32 und 2 LEDs').req.mcu === 'stm32f103' && P('Blue Pill mit 2 LEDs, USB-C').req.mcu === 'stm32f103', '„STM32" ohne Typ nimmt den vorhandenen STM32F103, andere Typen bleiben eine Rückfrage')
}

console.log('Bestücken und Bestellen')
{
  const open = cplParts(tor).filter(f => !cplCorrection(tor, f).sure), q = tor.footprints.find(f => f.lib.endsWith(':SOT-23'))!
  ok(open.length <= 4 && cplCorrection(tor, q).deg === 180, `Drehung ohne Netz belegt bis auf ${open.map(f => f.ref).join(' ')}`)
  const other = { ...q, props: { ...q.props, LCSC: 'C1' } }; ok(cplCorrection(tor, other).why !== cplCorrection(tor, q).why, 'die Tabelle gilt nur für ihre Bestellnummer')
  ok(bomLines(tor).every(l => l.lcsc || l.mpn) && /Manufacturer Part Number/.test(jlcBomCsv(tor)) && /MKDS 1,5\/ 3-5,08/.test(jlcBomCsv(tor)), 'jede Position mit Bestell- oder Herstellernummer')
}
console.log(failed ? `\n${failed} FEHLER` : '\nRelais und Bausteine: alles in Ordnung'); process.exit(failed ? 1 : 0)
