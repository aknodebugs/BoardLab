// Was offen blieb, nach der fehlenden Angabe gebündelt: Auf großen Platinen sind es Hunderte Einzelpunkte, aber nur wenige Ursachen.
// Eine eingetragene Netzspannung klärt Widerstände, Kondensatoren und Transistoren zugleich. Oben steht, was die meisten Leistungsteile betrifft.
export interface OpenPoint { ref: string; what: string; missing: string; /** Grenze eines Leistungsteils */ power?: boolean }
export interface OpenTopic { need: string; /** womit es sich klärt */ how: string; points: number; power: number; refs: string[]; /** Einzelheiten auf Abruf: je Prüfung alle Teile */ checks: { check: string; missing: string; parts: string[] }[]; /** eine Zeile fürs Urteil */ text: string; /** mit den Gründen, für die Entwurfsprüfung */ detail: string }

const NEEDS: [RegExp, string, string][] = [
  [/Kühlkörper/, 'Wärmewiderstand des Kühlkörpers', 'am Bauteil eintragen'],
  [/Strom .*nicht eingetragen|Strom nicht bekannt|Verbraucher|Anteil dieses Steckers/, 'Strom der Netze', 'Dauerstrom am Netz eintragen'],
  [/spannung.* nicht bekannt|Spannung .*nicht bekannt/i, 'Spannung der Netze', 'Spannung am Netz eintragen'],
  [/Grenzwert|Nennspannung|Nennstrom|Sättigungsstrom|Dropout|I²t|nicht hinterlegt|Datenblatt/, 'Grenzwerte der Bauteile', 'Datenblatt lesen oder als Bauteilfeld eintragen'],
  [/nicht gekennzeichnet|Pinnamen|Pins? nicht|Anschlüsse nicht|nicht lesbar|Baugröße/, 'Pinnamen, Polung oder lesbarer Wert', 'im Schaltplan ergänzen']
]
const REST = ['Beschaltung nicht eindeutig', 'mit dem Datenblatt vergleichen'] as const
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true }), some = (l: string[], n: number) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : '')

/** Höchstens fünf Themen und der Rest, wichtigstes zuerst */
export function openTopics(points: readonly OpenPoint[]): OpenTopic[] {
  const by = new Map<string, { how: string; l: OpenPoint[] }>()
  for (const p of points) { const n = NEEDS.find(([re]) => re.test(p.missing)), need = n?.[1] ?? REST[0], g = by.get(need) ?? { how: n?.[2] ?? REST[1], l: [] }; g.l.push(p); by.set(need, g) }
  return [...by].map(([need, { how, l }]): OpenTopic => {
    const refs = [...new Set(l.map(p => p.ref))], big = new Set(l.filter(p => p.power).map(p => p.ref)), whats = new Map<string, number>(), rows = new Map<string, { check: string; missing: string; parts: string[] }>(); for (const p of l) { whats.set(p.what, (whats.get(p.what) ?? 0) + 1); const k = `${p.what}|${p.missing}`, r = rows.get(k); if (!r) rows.set(k, { check: p.what, missing: p.missing, parts: [p.ref] }); else if (!r.parts.includes(p.ref)) r.parts.push(p.ref) }
    const list = [...refs].sort((a, b) => +big.has(b) - +big.has(a) || natural(a, b)), names = [...whats].sort((a, b) => b[1] - a[1]).map(([w]) => w), checks = [...rows.values()].sort((a, b) => b.parts.length - a.parts.length)
    const head = `${need}: ${l.length} ${l.length === 1 ? 'Punkt' : 'Punkte'} offen an ${refs.length <= 3 ? list.join(', ') : `${refs.length} Teilen (${some(list, 4)})`}${big.size ? `, davon ${big.size} ${big.size === 1 ? 'Leistungsteil' : 'Leistungsteile'}` : ''}`
    return { need, how, points: l.length, power: big.size, refs: list, checks, text: `${head}: ${some(names, 3)}. ${how[0].toUpperCase()}${how.slice(1)}`, detail: `${head}: ${some(checks.map(c => `${c.check} – ${c.missing}`), 3)}. ${how[0].toUpperCase()}${how.slice(1)}` }
  }).sort((a, b) => b.power - a.power || b.points - a.points)
}
