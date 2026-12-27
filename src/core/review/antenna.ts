// Metall unter der Antenne eines Funkmoduls: Flächen, Leiterbahnen, Vias, Lötflächen und Bauteile im Antennenfeld verstimmen sie. Viele fremde
// Bibliotheken zeichnen das Feld, sperren es aber nicht; dann läuft die Massefläche darunter durch, und keine Abstandsprüfung merkt es.
import { antennaArea, fabBox, isAntenna, picoAntennaArea } from '../design/place'
import { arcPoints, distToLoop, padOutline, pointInPoly, polyArea } from '../geom'
import { isBanned, type Ban, type Board, type Vec2 } from '../model'
import type { EspFinding } from './esp32'

const STEP = 0.5
/** So weit (mm) darf der Rand einer Bahn oder Lötfläche ins Feld ragen, ohne dass es zählt: Das Feld selbst ist nicht genauer bekannt */
const EDGE = 0.1
/** Erst ab diesem Anteil des Felds zählt eine Fläche: Schmale Streifen am Rand entstehen beim Füllen */
const SHARE = 0.03
const SRC = 'Espressif, ESP Hardware Design Guidelines, „PCB Layout Design – Positioning a Module on a Base Board"; Feld aus dem gezeichneten Körper des Moduls'
export function antennaRules(board: Board): EspFinding[] {
  const out: EspFinding[] = [], edge = board.outline[0] ?? []
  const onBoard = (q: Vec2) => edge.length < 3 || pointInPoly(q.x, q.y, edge) && !board.outline.slice(1).some(h => pointInPoly(q.x, q.y, h))
  // Was dort schon verboten ist, meldet die Regelprüfung mit der genauen Stelle. Jedes Verbot gilt nur für seine Art: Ein Verbot für Bahnen sagt nichts über Flächen
  const told = (what: Ban, layer?: string) => { const l = (board.pourCutouts ?? []).filter(c => isBanned(c, what) && (c.layer === '*' || c.layer === layer)); return (p: Vec2) => l.some(c => pointInPoly(p.x, p.y, c.poly)) }
  for (const f of board.footprints) {
    if (f.dnp) continue
    const area = antennaArea(f) ?? picoAntennaArea(f)
    if (!area || Math.abs(polyArea(area)) < 4) {
      if (isAntenna(f)) out.push({ severity: 'info', category: 'Schaltung', rule: 'antenna-copper', unknown: true, title: `${f.ref}: Antennenfeld nicht geprüft`, detail: `Wo auf ${f.value || 'dem Modul'} die Antenne sitzt, ist am Footprint nicht zu erkennen. Unter ihr und davor darf auf keiner Lage Kupfer und kein Bauteil liegen; das Feld steht im Datenblatt des Moduls.`, source: SRC, refs: [f.ref], at: f.at } as EspFinding)
      continue
    }
    const xs = area.map(p => p.x), ys = area.map(p => p.y), spots: Vec2[] = []
    for (let x = Math.min(...xs) + STEP / 2; x < Math.max(...xs); x += STEP) for (let y = Math.min(...ys) + STEP / 2; y < Math.max(...ys); y += STEP) if (pointInPoly(x, y, area) && onBoard({ x, y })) spots.push({ x, y })
    // Ragt die Antenne ganz über die Kante hinaus, ist dort nichts, was stören könnte
    if (!spots.length) continue
    /** Kreis um p mit Radius r reicht spürbar ins Feld */
    const inside = (p: Vec2, r = 0) => pointInPoly(p.x, p.y, area) || r > EDGE && distToLoop(p, area) < r - EDGE, parts: string[] = [], refs: string[] = []; let at: Vec2 | undefined
    for (const l of board.copperLayers) {
      const done = told('pour', l), free = spots.filter(q => !done(q)), z = board.zones.filter(z => z.layer === l && z.filled), share = (hit: Vec2[]) => Math.round(100 * hit.length / spots.length)
      const hit = free.filter(q => z.some(k => k.polys.some((p, i) => pointInPoly(q.x, q.y, p) && !(k.holes?.[i] ?? []).some(h => pointInPoly(q.x, q.y, h)))))
      if (hit.length / spots.length > SHARE) { parts.push(`Kupferfläche auf ${l} (${share(hit)} % des Felds)`); at ??= hit[hit.length >> 1]; continue }
      // Noch nicht gefüllt: Beim Füllen läuft das Kupfer hierher. Eine gefüllte Fläche dagegen zeigt schon, dass sie das Feld ausspart
      const dry = (board.pours ?? []).filter((p, i) => p.layer === l && p.outline.length > 2 && !board.zones.some(k => k.filled && (k.pour === i || k.pour === undefined && k.layer === l && k.net === p.net))), later = free.filter(q => dry.some(p => pointInPoly(q.x, q.y, p.outline)))
      if (later.length / spots.length > SHARE) { parts.push(`noch nicht gefüllte Fläche auf ${l} (${share(later)} % des Felds)`); at ??= later[later.length >> 1] }
    }
    const path = (t: Board['tracks'][number]) => { const n = Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / STEP) || 1; return t.m ? arcPoints(t.a, t.m, t.b, 0.3) : Array.from({ length: n + 1 }, (_, i) => ({ x: t.a.x + (t.b.x - t.a.x) * i / n, y: t.a.y + (t.b.y - t.a.y) * i / n })) }
    const tracks = board.tracks.filter(t => { if (!board.copperLayers.includes(t.layer)) return false; const done = told('track', t.layer); return path(t).some(p => inside(p, t.w / 2) && !done(p)) }), noVia = told('via'), vias = board.vias.filter(v => inside(v.at, v.d / 2) && !noVia(v.at))
    if (tracks.length) { parts.push(`${tracks.length} Leiterbahnstück${tracks.length > 1 ? 'e' : ''}`); at ??= tracks[0].a }
    if (vias.length) { parts.push(`${vias.length} Via${vias.length > 1 ? 's' : ''}`); at ??= vias[0].at }
    // Fremde Bauteile auf beiden Seiten: ihre Lötflächen (bleiben auch ohne Bestückung) oder der Körper mitten im Feld
    const noPad = told('pad'), noPart = told('part'), alien = board.footprints.filter(g => {
      if (g === f) return false
      if (g.pads.some(p => { if (p.type === 'np_thru' || !p.layers.some(l => /\.Cu$/.test(l))) return false; const o = padOutline(p); return !noPad(p.at) && !noPart(p.at) && (inside(p.at) || o.some(q => pointInPoly(q.x, q.y, area) && distToLoop(q, area) > EDGE)) })) return true
      const b = g.dnp ? null : fabBox(g), m = b && { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 }; return !!m && pointInPoly(m.x, m.y, area) && !noPart(m)
    })
    if (alien.length) { parts.push(`${alien.length === 1 ? 'Bauteil' : 'Bauteile'} ${alien.slice(0, 6).map(g => `${g.ref} (${g.side === 'bottom' ? 'unten' : 'oben'})`).join(', ')}${alien.length > 6 ? ` und ${alien.length - 6} weitere` : ''}`); refs.push(...alien.slice(0, 6).map(g => g.ref)); at ??= alien[0].at }
    if (!parts.length) continue
    const box = `x ${Math.min(...xs).toFixed(1)} bis ${Math.max(...xs).toFixed(1)}, y ${Math.min(...ys).toFixed(1)} bis ${Math.max(...ys).toFixed(1)} mm`.replaceAll('.', ',')
    out.push({
      severity: 'warn', category: 'Schaltung', rule: 'antenna-copper', title: `${f.ref}: ${tracks.length || vias.length || parts.some(p => /läche/.test(p)) ? 'Kupfer' : 'Bauteile'} unter der Antenne`,
      detail: `${parts.join(', ')} im Antennenfeld (${box}). Metall dort verstimmt die Antenne und kostet Reichweite. Das Feld auf allen Lagen frei halten: Sperrfläche anlegen, Leiterbahnen und Bauteile herumführen, die Antenne an die Platinenkante setzen.`,
      source: SRC, refs: [f.ref, ...refs], at: at ?? f.at
    })
  }
  return out
}
