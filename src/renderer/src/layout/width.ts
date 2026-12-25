// Layout-Editor: Leiterbahnbreite mit Herkunft – eigene Vorgabe, Bestand des Netzes, Netzklasse oder Regel der Platine.
import type { Board } from '@core/model'
import { usualWidth } from '@core/edit/edit'
import { netRules, type DesignRules } from '@core/rules'

export interface WidthInfo { w: number; from: string; /** ganzer Satz für den Tooltip */ why: string }
/** Breite, mit der eine neue Bahn auf dem Netz anfängt (net 0 = noch kein Netz gewählt). Rechnet wie der Editor beim Verlegen. */
export function widthInfo(b: Board, rules: DesignRules, net: number, fixed: number): WidthInfo {
  if (fixed > 0) return { w: fixed, from: 'eigene', why: 'Fest eingestellte Breite – gilt für jedes Netz.' }
  const w = usualWidth(b, net > 0 ? net : -1), r = net > 0 ? netRules(b, rules)[net] : undefined, name = (net > 0 && b.nets[net]?.replace(/^\//, '')) || ''
  if (net > 0 && b.tracks.some(t => t.net === net)) {
    const cls = r?.cls && Math.abs(r.width - w) < 1e-9 ? `Netzklasse ${r.cls}` : ''
    return { w, from: cls || 'wie Netz', why: `Häufigste Breite der Bahnen, die ${name} schon hat${cls ? ` – sie entspricht der ${cls}` : ''}.` }
  }
  if (b.tracks.length) return { w, from: 'wie Platine', why: `${name ? `${name} hat noch keine Bahn. ` : ''}Häufigste Breite auf dieser Platine.` + (r?.cls ? ` Die Netzklasse ${r.cls} verlangt ${r.width.toLocaleString('de-DE')} mm.` : '') }
  return { w, from: b.rules?.trackStd ? 'Regel' : 'Standard', why: b.rules?.trackStd ? 'Standardbreite aus den Regeln der Platine.' : 'Noch keine Bahn und keine Vorgabe in den Regeln: 0,25 mm als Startwert.' }
}

/** Verhalten beim Verlegen: Wegschieben und Ausweichen als eine Auswahl */
export const MODES: { id: string; shove: boolean; avoid: boolean; label: string; why: string }[] = [
  { id: 'both', shove: true, avoid: true, label: 'Wegschieben', why: 'Fremde Bahnen weichen im Regelabstand zur Seite; geht das nicht, läuft die neue Bahn außen herum.' },
  { id: 'avoid', shove: false, avoid: true, label: 'Ausweichen', why: 'Nichts wird verschoben, die neue Bahn läuft im Regelabstand um fremdes Kupfer herum.' },
  { id: 'shove', shove: true, avoid: false, label: 'Nur wegschieben', why: 'Fremde Bahnen weichen zur Seite; ist kein Platz, bleibt der direkte Weg stehen und die Regelprüfung meldet ihn.' },
  { id: 'free', shove: false, avoid: false, label: 'Frei', why: 'Der direkte Weg ohne Rücksicht auf fremdes Kupfer. Verstöße meldet nur die Regelprüfung.' }
]
export const modeOf = (shove: boolean, avoid: boolean) => MODES.find(m => m.shove === shove && m.avoid === avoid)!
