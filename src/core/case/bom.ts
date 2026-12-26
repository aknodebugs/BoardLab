// Stückliste des Gehäuses: Kaufteile (Schrauben, Einsätze, Füße, Kabelbinder) und Druckteile mit Gewichtsschätzung.
import { pcbScrew } from './derive'
import { DENSITY, FAN_SCREW, FANS, FOOT, INSERT_EXTRA, SCREW_LENGTHS, insertById } from './tables'
import type { CaseBuild } from './build'

export interface CaseBomLine { qty: number; name: string; spec: string; note: string; kind: 'kauf' | 'druck' }

export function caseBom(b: CaseBuild): CaseBomLine[] {
  const s = b.s, d = b.derived, out: CaseBomLine[] = []
  const nDome = b.domes.length
  const sc = pcbScrew(d, nDome)
  if (sc) out.push({ qty: sc.count, name: `Zylinderschraube ${sc.thread} × ${sc.length}`, spec: sc.norm, note: sc.note, kind: 'kauf' })
  if (sc && d.washer) out.push({ qty: sc.count, name: `Unterlegscheibe ${sc.thread}, Ø ${d.washer.od.toLocaleString('de-DE')} × ${d.washer.t.toLocaleString('de-DE')} mm`, spec: d.washer.norm, note: 'unter den Schraubenkopf, sonst fällt er durch das Platinenloch', kind: 'kauf' })
  // Einsätze zusammenfassen
  const ins = new Map<string, number>()
  if (d.mount.mode === 'insert' && nDome) ins.set(d.mount.insert!.id, nDome)
  if (b.columns.length) ins.set(d.lidInsert.id, (ins.get(d.lidInsert.id) ?? 0) + b.columns.length)
  for (const [id, n] of ins) {
    const t = insertById(id)!
    out.push({ qty: n, name: `Gewindeeinsatz ${t.label}`, spec: `Bohrung Ø ${t.hole} mm, Tiefe ${(t.length + INSERT_EXTRA.pocket).toLocaleString('de-DE')} mm (mit Tasche)`, note: `zum Einschmelzen mit dem Lötkolben; ${t.origin.src === 'quelle' ? 'Maße laut Hersteller' : 'Startwert'}`, kind: 'kauf' })
  }
  if (b.lidScrew) out.push({ qty: b.columns.length, name: `Zylinderschraube ${b.lidScrew.thread} × ${b.lidScrew.length}`, spec: 'ISO 4762 (Deckel)', note: b.lidScrew.note, kind: 'kauf' })
  if (b.feet.length) out.push({ qty: b.feet.length, name: `Gummifuß Ø ${FOOT.d.toLocaleString('de-DE')} × ${FOOT.h.toLocaleString('de-DE')} mm`, spec: 'selbstklebend, z. B. 3M Bumpon SJ5302', note: 'Mulden im Boden', kind: 'kauf' })
  if (b.clip) out.push({ qty: b.clip.screws.length, name: `Schraube M3 × ${b.clip.length} gewindeformend für Kunststoff, Linsenkopf`, spec: 'Clip an Boden', note: 'von innen durch den Boden in den Clip', kind: 'kauf' })
  const strains = d.openings.filter(o => o.on && o.strain).length
  if (strains) out.push({ qty: strains, name: 'Kabelbinder 2,5 mm breit', spec: 'Zugentlastung an Klemmen', note: '', kind: 'kauf' })
  if (s.fan?.on) {
    const f = s.fan, q = FAN_SCREW[f.size], through = (f.face === 'top' ? s.top : f.face === 'bottom' ? s.floor : s.wall) + (FANS[f.size]?.depth ?? 10) + (q?.nut ?? 2.4), len = [...SCREW_LENGTHS, 35, 40].find(l => l >= through)
    out.push({ qty: 1, name: `Lüfter ${f.size} × ${f.size} mm`, spec: `Bautiefe ${FANS[f.size]?.depth ?? 10} mm`, note: '', kind: 'kauf' })
    if (q) out.push({ qty: 4, name: `Schraube ${q.thread} × ${len ?? Math.ceil(through)} mit Mutter`, spec: 'Lüfter an Gehäusewand', note: `durch Wand und Lüfter (${through.toLocaleString('de-DE', { maximumFractionDigits: 1 })} mm mit Mutter); Loch im Lüfterrahmen am Datenblatt prüfen`, kind: 'kauf' })
  }
  const rho = DENSITY[s.material] ?? 1.24
  for (const p of b.parts) out.push({ qty: 1, name: p.name, spec: `${s.material}, ${(p.volume / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} cm³ ≈ ${Math.round(p.volume / 1000 * rho)} g bei 100 % Füllung (Schätzung)`, note: p.printNote, kind: 'druck' })
  return out
}

export function caseBomCsv(lines: CaseBomLine[]): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`
  return ['Menge;Teil;Angabe;Hinweis;Art', ...lines.map(l => [l.qty, l.name, l.spec, l.note, l.kind === 'kauf' ? 'Kaufteil' : 'Druckteil'].map(q).join(';'))].join('\r\n')
}
