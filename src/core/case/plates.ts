// Teile auf Druckplatten verteilen: möglichst wenige Platten, Teile gerade oder um 90° gedreht, sehr lange schräg.
export const BED = 256
const EDGE = 3, GAP = 6
/** nutzbare Seite der Platte: ringsum bleibt ein Rand frei */
export const BED_ROOM = BED - 2 * EDGE
/** Drehung (Grad), mit der ein Teil w × d auf die Platte passt; undefined = zu groß */
export function fitsBed(w: number, d: number, bed = BED): 0 | 90 | 45 | undefined {
  const room = bed - 2 * EDGE
  return w <= room && d <= room ? 0 : (w + d) * Math.SQRT1_2 <= room ? 45 : undefined
}
export interface Spot { plate: number; x: number; y: number; rot: 0 | 45 | 90 }
/** Mitte, Drehung und Platte je Teil, in der Reihenfolge der Eingabe. Zu große Teile liegen allein mittig auf ihrer Platte. */
export function arrange(sizes: [number, number][], bed = BED): Spot[] {
  const out: Spot[] = [], plates: { y: number; rows: { y: number; h: number; x: number }[]; full?: boolean }[] = [], room = bed - EDGE
  const order = sizes.map((s, i) => i).sort((a, b) => Math.min(...sizes[b]) - Math.min(...sizes[a]))
  for (const i of order) {
    const [w, d] = sizes[i], how = fitsBed(w, d, bed)
    if (how === undefined || how === 45) { out[i] = { plate: plates.push({ y: bed, rows: [], full: true }) - 1, x: bed / 2, y: bed / 2, rot: how ?? 0 }; continue }
    const ways: { rot: 0 | 90; a: number; b: number }[] = [{ rot: 0, a: w, b: d }, { rot: 90, a: d, b: w }]
    const place = (p: number): Spot | undefined => {
      const q = plates[p]; if (q.full) return undefined
      for (const r of q.rows) for (const { rot, a, b } of ways) if (b <= r.h + 1e-6 && r.x + a <= room) { const s: Spot = { plate: p, x: r.x + a / 2, y: r.y + b / 2, rot }; r.x += a + GAP; return s }
      // neue Reihe: die flachere Lage zuerst
      for (const { rot, a, b } of [...ways].sort((m, n) => m.b - n.b)) if (EDGE + a <= room && q.y + b <= room) { const s: Spot = { plate: p, x: EDGE + a / 2, y: q.y + b / 2, rot }; q.rows.push({ y: q.y, h: b, x: EDGE + a + GAP }); q.y += b + GAP; return s }
      return undefined
    }
    let s: Spot | undefined
    for (let p = 0; p < plates.length && !s; p++) s = place(p)
    if (!s) { plates.push({ y: EDGE, rows: [] }); s = place(plates.length - 1)! }
    out[i] = s
  }
  // Platten nach der ersten Nennung zählen: Die Unterschale liegt auf Platte 1
  const nr = [...new Set(out.map(s => s.plate))]
  return out.map(s => ({ ...s, plate: nr.indexOf(s.plate) }))
}
