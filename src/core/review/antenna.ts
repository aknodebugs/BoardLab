// Kupfer unter der Leiterplattenantenne eines Funkmoduls: Fläche, Leiterbahnen und Vias im Antennenfeld verstimmen sie. Viele fremde
// Bibliotheken zeichnen das Feld, sperren es aber nicht; dann läuft die Massefläche darunter durch, und keine Abstandsprüfung merkt es.
import { antennaArea, picoAntennaArea } from '../design/place'
import { arcPoints, pointInPoly, polyArea } from '../geom'
import { isBanned, type Board, type Vec2 } from '../model'
import type { EspFinding } from './esp32'

const STEP = 0.5
export function antennaRules(board: Board): EspFinding[] {
  const out: EspFinding[] = [], edge = board.outline[0] ?? []
  const onBoard = (q: Vec2) => edge.length < 3 || pointInPoly(q.x, q.y, edge) && !board.outline.slice(1).some(h => pointInPoly(q.x, q.y, h))
  // Was schon gesperrt ist, meldet die Regelprüfung mit der genauen Stelle
  const bans = (board.pourCutouts ?? []).filter(c => c.layer === '*' && isBanned(c, 'track') && isBanned(c, 'via')), told = (p: Vec2) => bans.some(c => pointInPoly(p.x, p.y, c.poly))
  for (const f of board.footprints) {
    if (f.dnp) continue
    const area = antennaArea(f) ?? picoAntennaArea(f); if (!area || Math.abs(polyArea(area)) < 4) continue
    const xs = area.map(p => p.x), ys = area.map(p => p.y), spots: Vec2[] = []
    for (let x = Math.min(...xs) + STEP / 2; x < Math.max(...xs); x += STEP) for (let y = Math.min(...ys) + STEP / 2; y < Math.max(...ys); y += STEP) if (pointInPoly(x, y, area) && onBoard({ x, y })) spots.push({ x, y })
    // Ragt die Antenne ganz über die Kante hinaus, ist dort nichts, was stören könnte
    if (!spots.length) continue
    const inside = (p: Vec2) => pointInPoly(p.x, p.y, area) && !told(p), parts: string[] = []; let at: Vec2 | undefined
    for (const l of board.copperLayers) {
      const z = board.zones.filter(z => z.layer === l && z.filled); if (!z.length) continue
      const hit = spots.filter(q => !told(q) && z.some(k => k.polys.some((p, i) => pointInPoly(q.x, q.y, p) && !(k.holes?.[i] ?? []).some(h => pointInPoly(q.x, q.y, h)))))
      if (hit.length / spots.length > 0.03) { parts.push(`Kupferfläche auf ${l} (${Math.round(100 * hit.length / spots.length)} % des Felds)`); at ??= hit[hit.length >> 1] }
    }
    const tracks = board.tracks.filter(t => board.copperLayers.includes(t.layer) && (t.m ? arcPoints(t.a, t.m, t.b, 0.3) : Array.from({ length: Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / STEP) + 1 }, (_, i, n = Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / STEP) || 1) => ({ x: t.a.x + (t.b.x - t.a.x) * i / n, y: t.a.y + (t.b.y - t.a.y) * i / n }))).some(inside)), vias = board.vias.filter(v => inside(v.at))
    if (tracks.length) { parts.push(`${tracks.length} Leiterbahnstück${tracks.length > 1 ? 'e' : ''}`); at ??= tracks[0].a }
    if (vias.length) { parts.push(`${vias.length} Via${vias.length > 1 ? 's' : ''}`); at ??= vias[0].at }
    if (!parts.length) continue
    const box = `x ${Math.min(...xs).toFixed(1)} bis ${Math.max(...xs).toFixed(1)}, y ${Math.min(...ys).toFixed(1)} bis ${Math.max(...ys).toFixed(1)} mm`.replaceAll('.', ',')
    out.push({
      severity: 'warn', category: 'Schaltung', rule: 'antenna-copper', title: `${f.ref}: Kupfer unter der Antenne`,
      detail: `${parts.join(', ')} im Antennenfeld (${box}). Metall dort verstimmt die Antenne und kostet Reichweite. Das Feld auf allen Lagen frei halten: Sperrfläche anlegen und Leiterbahnen herumführen, die Antenne an die Platinenkante setzen.`,
      source: 'Espressif, ESP Hardware Design Guidelines, „PCB Layout Design – Positioning a Module on a Base Board"; Feld aus dem gezeichneten Körper des Moduls', refs: [f.ref], at: at ?? f.at
    })
  }
  return out
}
