// Bausteine und Fertigstellen prüfen:  npx tsx tests/bausteine.ts [Bibliotheksordner]
// Trennstrecke der Optokoppler, Boot-Pegel bei der Pinvergabe, Texte/Prüfpunkte/Passermarken, neue Bausteine vom Wunsch bis zur Platine.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import { ISO_GAP, isolatedNets } from '../src/core/design/isolation'
import { hasFinish } from '../src/core/design/finish'
import { controllerSpec } from '../src/core/design/controllers'
import { designReview } from '../src/core/review/review'
import { runDrc } from '../src/core/drc'
import { padOutline } from '../src/core/geom'
import type { Board, Vec2 } from '../src/core/model'
import { mouthOf } from '../src/core/design/place'
import { Session } from '../src/mcp/session'
import { stressTest } from '../src/core/quality/stress'
import { flybackDiode } from '../src/core/design/loads'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
process.env.BOARDLAB_LIB = resolve(process.argv[2] ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'resources', 'grundbibliothek'))
type Built = { finish?: { texts: string[]; testpoints: string[]; fiducials: number; missing?: string[] }; routing: { open_after: number } }
const build = (text: string, o: object = {}) => { const s = new Session(); const r = s.buildDesign({ text, approval: 'decide', ...o }) as unknown as Built; return { s, r, b: s.board! } }
const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error').map(v => v.text)
const plan = (t: string) => planDesign(parseRequirements(t).req)
/** Warnungen zu Verpolung, Klemmspannung und Spannungsfestigkeit – darf kein Entwurf des Baukastens haben */
const unsafe = (b: Board) => designReview(b).filter(f => f.severity !== 'info' && /^(tvs-clamp|reverse-polarity|cable-tvs|derate-vds|derate-vgs|hotplug-voltage)$/.test(f.rule)).map(f => f.title)

console.log('Getrennte Eingänge')
const IN24 = 'Raspberry Pi Pico W mit 24 V Eingang, 4 Eingänge 24 V, 2 Magnetventile 24 V 0,5 A'
{
  const { r, b } = build(IN24), iso = isolatedNets(b), names = iso.map(i => b.nets[i])
  ok(names.includes('DI_COM') && names.filter(n => /^DI\d_IN$/.test(n)).length === 4 && names.length === 9 && !names.some(n => /GND|3V3|^DI\d$/.test(n)), `Eingangsseite erkannt: ${names.join(', ')}`)
  const c = b.rules!.classes.find(k => k.name === 'Getrennte Eingänge')
  ok(c?.clearance === ISO_GAP && c.inner === 0.2, `Netzklasse mit ${ISO_GAP} mm Abstand nach außen, 0,2 mm untereinander`)
  // unabhängig von der Regelprüfung nachgemessen: kleinster Abstand zwischen Kupfer der Eingangsseite und allem anderen
  const seg = (p: Vec2, a: Vec2, q: Vec2) => { const dx = q.x - a.x, dy = q.y - a.y, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) }
  const set = new Set(iso), lay = (l: string) => {
    const out: { net: number; a: Vec2; b: Vec2; r: number }[] = []
    for (const t of b.tracks) if (t.layer === l) out.push({ net: t.net, a: t.a, b: t.b, r: t.w / 2 })
    for (const v of b.vias) out.push({ net: v.net, a: v.at, b: v.at, r: v.d / 2 })
    for (const f of b.footprints) for (const p of f.pads) if (p.net > 0 && (p.type === 'thru' || p.layers.includes(l))) { const o = padOutline(p); o.forEach((q, i) => out.push({ net: p.net, a: q, b: o[(i + 1) % o.length], r: 0 })) }
    for (const z of b.zones) if (z.layer === l && z.filled) z.polys.forEach((p, k) => { for (const ring of [p, ...(z.holes?.[k] ?? [])]) ring.forEach((q, i) => out.push({ net: z.net, a: q, b: ring[(i + 1) % ring.length], r: 0 })) })
    return out
  }
  let min = Infinity
  for (const l of ['F.Cu', 'B.Cu']) { const all = lay(l), mine = all.filter(x => set.has(x.net)), rest = all.filter(x => x.net > 0 && !set.has(x.net)); for (const x of mine) for (const y of rest) min = Math.min(min, seg(x.a, y.a, y.b) - x.r - y.r, seg(x.b, y.a, y.b) - x.r - y.r, seg(y.a, x.a, x.b) - x.r - y.r, seg(y.b, x.a, x.b) - x.r - y.r) }
  ok(min >= ISO_GAP - 0.03, `kleinster Kupferabstand zur Eingangsseite: ${min.toFixed(2)} mm (vorher 0,2 mm)`)
  ok(r.routing.open_after === 0 && !errors(b).length, 'verlegt, Regelprüfung ohne Fehler' + errors(b).slice(0, 2).join(' | '))
  ok(!unsafe(b).length, 'keine Warnung zu Verpolung, Klemmspannung und Spannungsfestigkeit' + unsafe(b).join(' | '))
}

console.log('Boot-Pegel')
{
  const d = plan('ESP8266 schaltet 4 LED-Streifen je 1 A, 12 V, Minus schalten, 1 LED')
  const at = (s: string) => d.gpio.find(g => g.signal === s)?.pin, sp = controllerSpec('esp8266')!
  ok(at('LOAD1') === 'GPIO4' && at('LOAD2') === 'GPIO5' && sp.free.filter(p => p.boot === 'high').map(p => p.pin).join() === 'GPIO12,GPIO13,GPIO14,GPIO16', `ESP8266: Lasten zuerst auf GPIO4/5 (beim Start Low), GPIO12–14 erst danach (${d.gpio.map(g => g.signal + '=' + g.pin).join(', ')})`)
  ok(d.decisions.find(x => x.topic === 'GPIO-Belegung')!.risks.some(t => /LOAD3 .*beim Start .*hoch/.test(t)), 'die Lasten auf Pins mit Pull-up sind genannt')
  const pull = d.blocks.filter(b => b.block.id === 'lowside').every(b => b.block.parts.some(p => p.value === '4k7'))
  ok(pull && 3.3 * 4.7 / (4.7 + 30) < 0.5, 'Pull-down 4,7 kΩ hält gegen den internen Pull-up (ab 30 kΩ) unter 0,5 V – unter der Schwelle des AO3400A (0,65 V)')
  const s3 = plan('ESP32-S3 mit 24 V, RS485 und 16 LEDs')
  ok(s3.gpio.find(g => g.signal === 'RS485_DE')!.pin !== 'IO18', 'ESP32-S3: die Senderichtung liegt nicht auf IO18 (High-Impuls beim Einschalten)')
}

console.log('Fertigstellen')
{
  const { s, r, b } = build('ESP32-S3 mit 24 V Eingang, CAN-Bus, RS485 Modbus, 2 LEDs, Eingangsschutz'), f = r.finish!
  const all = f.texts.join(' | ')
  ok(/J\d: \+24V(?: \(Rückseite\))? GND/.test(all) && /CANH(?: \(Rückseite\))? CANL/.test(all) && /A(?: \(Rückseite\))? B(?: \(Rückseite\))? GND/.test(all) && /V1\.0 {2}\d{4}-\d\d-\d\d/.test(all), `Klemmenbelegung, Name, Version und Datum aufgedruckt: ${all}`)
  // auf engen Platinen findet nicht jeder Prüfpunkt freies Kupfer: Dann muss er als fehlend gemeldet sein
  ok(f.testpoints.length >= 3 && f.testpoints.some(t => t.endsWith('+3V3')) && ['VIN', 'ESP_EN', 'ESP_BOOT'].every(n => [...f.testpoints, ...(f.missing ?? [])].some(t => t.includes(n))), `Prüfpunkte: ${f.testpoints.join(', ')}`)
  // alles neu verlegen: die von selbst gesetzten Prüfpunkte dürfen nicht im Weg stehen und kommen danach wieder
  {
    const s2 = new Session(), auto = (x: Board) => x.footprints.filter(q => q.props?.Auto === 'finish').length; let first = -1
    s2.board = { ...b, tracks: [], vias: [] }; s2.onBoard = x => { if (first < 0) first = auto(x) }
    s2.routeAll({})
    ok(auto(b) > 0 && first === 0 && auto(s2.board!) > 0 && !s2.board!.refinish, `vollständig neu verlegen: Prüfpunkte erst weg, danach neu gesetzt (${auto(b)} → ${auto(s2.board!)})`)
  }
  ok(f.fiducials === 3 && b.footprints.filter(q => /Fiducial/.test(q.lib)).length === 3, 'drei Passermarken (USB-C-Buchse mit 0,5 mm Raster)')
  ok(!errors(b).length && r.routing.open_after === 0, 'danach weiter ohne Regelverstoß' + errors(b).slice(0, 2).join(' | '))
  const j = b.texts.filter(t => t.auto)
  ok(j.length >= 10, `${j.length} Texte von selbst gesetzt`)
  // umräumen: Selbstgesetztes geht mit und kommt nach dem Verlegen genau einmal wieder, eigener Text bleibt
  s.board = { ...s.board!, texts: [...s.board!.texts, { ...j[0], text: 'MEIN TEXT', auto: undefined }] }
  s.autoPlace({ seed: 5 })
  ok(!hasFinish(s.board!) && s.board!.texts.some(t => t.text === 'MEIN TEXT') && !s.board!.footprints.some(q => q.role === 'test'), 'auto_place nimmt Selbstgesetztes weg, eigene Texte bleiben')
  s.routeAll({})
  ok(hasFinish(s.board!) && s.board!.texts.filter(t => /V1\.0/.test(t.text)).length === 1 && s.board!.footprints.filter(q => q.role === 'test').length >= 3, 'route_all setzt es neu, nicht doppelt')
  const plain = build('ESP32-C3 mit USB-C und Taster', { finish: false })
  ok(!plain.r.finish && !hasFinish(plain.b), 'finish: false lässt alles weg')
}

console.log('Teile nach Verlust und Temperatur gewählt')
{
  const small = flybackDiode(2, 0, true), big = flybackDiode(4, 0, true), slow = flybackDiode(4, 0, false)
  ok(/D_SMA$/.test(small.footprint) && big.type === 'B560C' && /D_SMC$/.test(big.footprint) && /D_SMA$/.test(slow.footprint), `Freilaufdiode: 2 A getaktet ${small.type}, 4 A getaktet ${big.type}, 4 A nur ein/aus ${slow.type}`)
  const ids = (t: string) => plan(t).blocks.map(b => b.block.id)
  ok(ids('Akku-Sensor mit ESP32-C3, LiPo').includes('buckboost3v3'), 'Zelle mit Funkmodul: Auf-/Abwärtsregler statt Längsregler')
  // mit dem Sendestrom gerechnet (0,5 A · 2,2 V · 90 K/W) bleibt der AMS1117 am Funkmodul nicht unter 125 °C
  ok(ids('ATmega328 mit einer LED, USB-C').includes('ldo3v3') && ids('ESP32-C3 mit einer LED, USB-C').includes('buck3v3') && !ids('Datenlogger mit SD-Karte, BME280 und OLED, ESP32-S3, USB-C').includes('ldo3v3'), 'USB: Längsregler nur, solange er kühl bleibt')
  const uart = plan('USB-Seriell-Wandler ohne Mikrocontroller')
  ok(!uart.blocks.some(b => /3v3/.test(b.block.id)) && uart.blocks.some(b => b.block.id === 'usbuart') && !uart.netCurrents['+3V3'], 'USB-Seriell-Wandler: kein 3,3-V-Regler ohne Verbraucher')
}

console.log('Wunsch erkannt')
{
  const p = parseRequirements('LED-Streifen WS2812 mit 60 LEDs am ESP32-C3, Netzteil 5 V').req
  ok(p.counts.pixel === 60 && !p.features.includes('load') && p.power.source === 'dc' && p.power.vMax < 6, 'WS2812 am 5-V-Netzteil: 60 LEDs, keine geschaltete Last, Eingang 5 V')
  ok(parseRequirements('ESP32-S3 an 12 V mit 4 Plus schaltenden Ausgängen je 4 A').req.counts.load === 4, '„4 Plus schaltende Ausgänge" sind vier Ausgänge')
  ok(parseRequirements('Baue mir eine kleine Drohne').req.name === 'Kleine Drohne', 'Name ohne „Baue mir eine"')
}

console.log('Neue Bausteine vom Wunsch bis zur Platine')
const NEW: [string, RegExp[], number][] = [
  ['Baue mir eine kleine Drohne', [/^imu$/, /^bat_/, /^buckboost3v3$/, /^motor_ls/], 4],
  ['Wetterstation mit Display', [/^env$/, /^j_oled$/, /^j_qwiic$/], 0],
  ['Akku-Sensor', [/^lipo$/, /^bat_guard$/, /^buckboost3v3$/, /^env$/], 0],
  ['ESP32-C3 steuert 60 WS2812 LEDs, Netzteil 5 V', [/^ledstrip$/, /^j_pixel$/], 0],
  ['Datenlogger mit SD-Karte, BME280 und OLED, ESP32-S3, USB-C', [/^sdcard$/, /^env$/, /^j_oled$/, /^buck3v3$/], 0],
  ['ESP32-S3 mit 2 DC-Motoren 24 V je 1,2 A, Netzteil 24 V', [/^motor_hv$/], 2]
]
for (const [text, want] of NEW) {
  // verlegt werden nur Drohne und LED-Streifen (Laufzeit); die übrigen Entwürfe prüfen Bausteine, Anordnung und Belastung
  const route = /Drohne|WS2812/.test(text), { s, r, b } = build(text, { route }), ids = (s as unknown as { built: { blocks: { block: { id: string } }[] } }).built.blocks.map(x => x.block.id)
  const miss = want.filter(w => !ids.some(i => w.test(i))), hot = stressTest(b).probes.filter(p => p.state === 'hält nicht' && /°C|heiß|Erwärmung|Temperatur/.test(p.title + p.how + p.unit)), bad = unsafe(b)
  if (ids.includes('sdcard')) {
    // Kartenöffnung an der Kante, kein Teil im Weg der Karte
    const j = b.footprints.find(f => /microSD/.test(f.lib + f.value))!, m = mouthOf(j), { minX, minY, maxX, maxY } = b.bbox, at = j.at
    const d = m === 'left' ? at.x - minX : m === 'right' ? maxX - at.x : m === 'top' ? at.y - minY : maxY - at.y
    ok(!!m && d < 8.5, `Kartenhalter ${j.ref}: Öffnung nach ${m}, Mitte ${d.toFixed(1)} mm von der Kante`)
  }
  ok(!miss.length && !hot.length && !bad.length, `${text}: ${ids.length} Bausteine${route ? `, offen ${r.routing.open_after}` : ''}` + (miss.length ? ' · fehlt ' + miss.join(' ') + ' in ' + ids.join(' ') : '') + hot.map(p => ' · zu heiß: ' + p.title).join('') + bad.map(x => ' · ' + x).join(''))
}

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
