// Schaltwandler als feste Gruppe, breiter Schaltknoten, keine fremde Bahn unter der USB-Schale, Aufdruck:  npx tsx tests/wandler.ts
import { labelVolts } from '../src/core/design/netVolts'
import { parseRequirements } from '../src/core/design/requirements'
import { converters } from '../src/core/design/switchNode'
import { Clearance } from '../src/core/edit/route/clear'
import { shellAreas } from '../src/core/edit/shell'
import { padOutline, pointInPoly } from '../src/core/geom'
import type { Board, Pad } from '../src/core/model'
import { layoutQuality } from '../src/core/quality/quality'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { netRules } from '../src/core/rules'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const build = (text: string) => { const s = new Session(), r = s.buildDesign({ requirements: parseRequirements(text).req, text: '', approval: 'decide' }); return { b: s.board!, r: r as unknown as { finish?: { texts: string[] } } } }
const gap = (a: Pad, b: Pad) => { const A = padOutline(a), B = padOutline(b), x = (p: typeof A) => p.map(q => q.x), y = (p: typeof A) => p.map(q => q.y); return Math.hypot(Math.max(0, Math.min(...x(A)) - Math.max(...x(B)), Math.min(...x(B)) - Math.max(...x(A))), Math.max(0, Math.min(...y(A)) - Math.max(...y(B)), Math.min(...y(B)) - Math.max(...y(A)))) }
const near = (b: Board, ref: RegExp, net: number, to: Pad[]) => Math.min(...b.footprints.filter(f => ref.test(f.ref) && /µ|u/.test(f.value)).flatMap(f => f.pads.filter(p => p.net === net)).flatMap(p => to.map(q => gap(p, q))))

for (const [what, text] of [['24 V', 'ESP32-S3 mit USB-C und 2 Lastausgängen je 2 A, Versorgung 24 V Klemme, 2 Lagen'], ['12 V', 'ESP32-C3 mit USB-C, 1 Relais 12 V, Versorgung 12 V Klemme, 2 Lagen']]) {
  const { b, r } = build(text), c = converters(b)[0]
  console.log(what + ': ' + (c?.ic.value ?? 'kein Wandler'))
  if (!c) { ok(false, 'Wandler erkannt'); continue }
  const i = near(b, /^C\d/, c.in, c.inPads), o = near(b, /^C\d/, c.out, c.outPads), w = netRules(b)[c.sw].width
  ok(i <= 3 && o <= 3, `Eingangskondensator ${i.toFixed(1)} mm am Pin, Ausgangskondensator ${o.toFixed(1)} mm an der Spule`)
  const sw = b.tracks.filter(t => t.net === c.sw), len = sw.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
  ok(w >= 0.8 && len < 16 && !b.vias.some(v => v.net === c.sw), `Schaltknoten ${w} mm breit, ${len.toFixed(1)} mm, ohne Via`)
  ok(placeMetrics(b).powerCaps.length === 2, 'Note misst Ein- und Ausgangskondensator')
  // dieselbe Platine, Ausgangskondensatoren ans andere Ende geschoben
  const outCaps = new Set(b.footprints.filter(f => /^C\d/.test(f.ref) && /µ|u/.test(f.value) && f.pads.some(p => p.net === c.out)).map(f => f.ref)), move = (p: { x: number; y: number }) => ({ x: p.x + 40, y: p.y + 40 })
  const far: Board = { ...b, footprints: b.footprints.map(f => outCaps.has(f.ref) ? { ...f, at: move(f.at), pads: f.pads.map(p => ({ ...p, at: move(p.at) })) } : f) }, cap = (x: Board) => layoutQuality(x).parts.find(p => p.key === 'decap')!.score ?? 0
  ok(cap(b) >= 90 && cap(far) <= 60, `Teilnote Stützkondensatoren ${cap(b)}, mit weit entfernten Ausgangskondensatoren ${cap(far)}`)
  const s = shellAreas(b)[0], mid = { x: (s.poly[0].x + s.poly[2].x) / 2, y: (s.poly[0].y + s.poly[2].y) / 2 }
  ok(!!s && !b.tracks.some(t => t.layer === s.layer && !s.nets.has(t.net) && [t.a, t.b, { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }].some(p => pointInPoly(p.x, p.y, s.poly))), 'keine fremde Bahn unter der USB-Schale')
  const bare = new Clearance({ ...b, tracks: [], vias: [], zones: [] }), own = b.nets.indexOf('GND')
  ok(!bare.free(s.layer, mid, { x: mid.x + 0.1, y: mid.y }, 0.2, c.sw) && bare.free(s.layer, mid, { x: mid.x + 0.1, y: mid.y }, 0.2, own), 'der Router sperrt sie nur für fremde Netze')
  const texts = r.finish?.texts ?? []
  ok(texts.includes(`J1: +${what.replace(' ', '')} GND`), `Polung der Einspeiseklemme oben lesbar (${texts.find(t => t.startsWith('J1'))})`)
  ok(texts.some(t => /^SW\d: RESET$/.test(t)) && texts.some(t => /^SW\d: BOOT$/.test(t)), 'RESET und BOOT beschriftet')
}
ok(labelVolts(9, 16) === 12 && labelVolts(4.5, 6.8) === 6 && labelVolts(16, 32) === 24 && labelVolts(12, 24) === null, 'Aufdruck mit Nennspannung: Bordnetz 12 V, Akku 6 V; 12–24 V hat keine')
console.log(failed ? `\n${failed} Fehler` : '\nWandler, Schale und Aufdruck: alles in Ordnung')
process.exit(failed ? 1 : 0)
