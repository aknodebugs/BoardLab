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
import { Session } from '../src/mcp/session'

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
  ok(/J\d: \+24V GND/.test(all) && /CANH CANL/.test(all) && /A B GND/.test(all) && /V1\.0 {2}\d{4}-\d\d-\d\d/.test(all), `Klemmenbelegung, Name, Version und Datum aufgedruckt: ${all}`)
  ok(f.testpoints.length >= 4 && ['+3V3', 'VIN', 'ESP_EN', 'ESP_BOOT'].every(n => f.testpoints.some(t => t.endsWith(n))), `Prüfpunkte: ${f.testpoints.join(', ')}`)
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

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
