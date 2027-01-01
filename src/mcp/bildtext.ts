// Was auf dem Bild von view_board zu sehen ist, in Worten: für Modelle ohne Bildeingabe und Programme, die Bilder weglassen.
import { netShown } from '../core/netNames'
import { isPin, type Board, type Vec2 } from '../core/model'
import { trackLength } from '../core/current/solver'

interface Area { x: number; y: number; w: number; h: number }
const PARTS = 40, NETS = 8, AIR = 12
const n1 = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
const where = (p: Vec2, a: Area) => { const u = (p.x - a.x) / a.w, v = (p.y - a.y) / a.h, h = u < 1 / 3 ? 'links' : u > 2 / 3 ? 'rechts' : 'mittig', q = v < 1 / 3 ? 'oben' : v > 2 / 3 ? 'unten' : ''; return q && h !== 'mittig' ? `${q} ${h}` : q || h }
const extent = (f: Board['footprints'][number]) => { const x = f.pads.map(p => p.at.x), y = f.pads.map(p => p.at.y); return x.length ? (Math.max(...x) - Math.min(...x) + 1) * (Math.max(...y) - Math.min(...y) + 1) : 0 }

/** area in mm, y nach unten; nets = hervorgehobene Netze */
export function boardText(b: Board, area: Area, o: { nets?: number[]; airwires?: { a: Vec2; b: Vec2; net: number }[]; mirror?: boolean } = {}): string[] {
  const inside = (p: Vec2) => p.x >= area.x && p.x <= area.x + area.w && p.y >= area.y && p.y <= area.y + area.h, eye = (p: Vec2) => o.mirror ? { x: 2 * area.x + area.w - p.x, y: p.y } : p, name = (n: number) => netShown(b, n)
  const parts = b.footprints.filter(f => f.ref && f.pads.some(isPin) && (inside(f.at) || f.pads.some(p => inside(p.at)))).map(f => ({ f, s: extent(f) })).sort((x, y) => y.s - x.s).map(x => x.f), out: string[] = []
  const line = (f: Board['footprints'][number]) => `${f.ref}${f.value ? ` ${f.value}` : ''} (x ${n1(f.at.x)}, y ${n1(f.at.y)}, ${where(eye(f.at), area)}${f.side === 'bottom' ? ', Unterseite' : ''}${f.rot % 360 ? `, ${n1(f.rot)}° gedreht` : ''})`
  out.push(parts.length ? `${parts.length} ${parts.length === 1 ? 'Bauteil' : 'Bauteile'} im Bild${parts.length > PARTS ? `, die ${PARTS} größten` : ''}: ${parts.slice(0, PARTS).map(line).join('; ')}` : 'Kein Bauteil im Bild.')
  for (const n of (o.nets ?? []).slice(0, NETS)) {
    const v = b.vias.filter(x => x.net === n), z = b.zones.filter(x => x.net === n), pins = b.footprints.flatMap(f => f.pads.filter(p => p.net === n && isPin(p)).map(p => `${f.ref}.${p.num}`)), by = new Map<string, { mm: number; lo: number; hi: number }>()
    for (const x of b.tracks) if (x.net === n) { const k = by.get(x.layer) ?? { mm: 0, lo: Infinity, hi: 0 }; k.mm += trackLength(x); k.lo = Math.min(k.lo, x.w); k.hi = Math.max(k.hi, x.w); by.set(x.layer, k) }
    out.push(`Netz ${name(n)}: ${[...by].map(([l, k]) => `${n1(k.mm)} mm Bahn auf ${l}, ${n1(k.lo)}${k.hi > k.lo + 0.05 ? ` bis ${n1(k.hi)}` : ''} mm breit`).join('; ') || 'keine Bahn'}, ${v.length} ${v.length === 1 ? 'Via' : 'Vias'}, ${z.length ? `Fläche auf ${[...new Set(z.map(x => x.layer))].join(', ')}` : 'keine Fläche'}; Pins: ${pins.slice(0, 20).join(', ')}${pins.length > 20 ? ` und ${pins.length - 20} weitere` : ''}`)
  }
  const air = (o.airwires ?? []).filter(w => inside(w.a) || inside(w.b)); if (air.length) out.push(`${air.length} offene ${air.length === 1 ? 'Verbindung' : 'Verbindungen'} im Bild: ${air.slice(0, AIR).map(w => `${name(w.net)} von x ${n1(w.a.x)}, y ${n1(w.a.y)} nach x ${n1(w.b.x)}, y ${n1(w.b.y)}`).join('; ')}${air.length > AIR ? ' …' : ''}`)
  return out
}
