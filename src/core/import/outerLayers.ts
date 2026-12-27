// Oben und unten stehen im Modell am Platz: Die erste Kupferlage ist die Oberseite, die letzte die Unterseite. Nennt eine Datei
// nur B.Cu, stünde die Unterseite am Platz der Oberseite – und käme seitenverkehrt als „Kupfer oben" in die Fertigungsdaten.

/** Ergänzt die fehlende Außenlage an ihrem Platz und gibt sie zurück; undefined, wenn nichts zu tun war (auch bei „nur F.Cu") */
export function addOuterLayer(copper: string[]): 'F.Cu' | 'B.Cu' | undefined {
  const top = copper.includes('F.Cu'), bottom = copper.includes('B.Cu')
  if (bottom && !top) { copper.unshift('F.Cu'); return 'F.Cu' }
  if (top && !bottom && copper.length > 1) { copper.push('B.Cu'); return 'B.Cu' }
  return undefined
}
export const outerLayerNote = (added: 'F.Cu' | 'B.Cu', copper: readonly string[]): string => copper.length === 2 && added === 'F.Cu'
  ? 'Die Platine ist einseitig (nur Kupfer unten). BoardLab führt sie mit zwei Kupferlagen, die andere bleibt leer.'
  : `In der Datei fehlt die Kupferlage ${added === 'F.Cu' ? 'oben' : 'unten'}. BoardLab führt sie als leere Lage mit.`
