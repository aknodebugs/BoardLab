// Kritik für das Fenster: Die Punkte aus critique.ts nennen Werkzeuge für Claude. Hier steht derselbe Rat so, wie man ihn von Hand umsetzt.
import type { CritiqueItem, Step } from './critique'

const de = (v: unknown) => String(v).replace('.', ',')
const names = (l: unknown) => Array.isArray(l) ? `${l.slice(0, 4).join(', ')}${l.length > 4 ? ` und ${l.length - 4} weitere` : ''}` : ''
function stepText({ tool, args }: Step): string {
  const a = args as { items?: { refs: string[]; x: number; y: number; rotation?: number }[]; nets?: string[]; rules?: { nets: string[]; width?: number; pair_gap?: number }[]; layer?: string; net?: string; fit?: boolean; count?: number }
  switch (tool) {
    case 'place_parts': return (a.items ?? []).map(i => `${names(i.refs)} versetzen, freier Platz bei x ${de(i.x)}, y ${de(i.y)} mm${i.rotation ? `, gedreht um ${de(i.rotation)}°` : ''}`).join('; ')
    case 'reroute_nets': return `${names(a.nets)} neu verlegen`
    case 'route_all': return a.nets?.length ? `${names(a.nets)} verlegen` : 'offene Verbindungen verlegen'
    case 'set_net_rules': return (a.rules ?? []).map(r => r.width ? `Breite für ${names(r.nets)} auf ${de(r.width)} mm setzen` : r.pair_gap ? `${names(r.nets)} als Paar mit ${de(r.pair_gap)} mm Spalt eintragen` : `Regel für ${names(r.nets)} setzen`).join('; ')
    case 'add_pour': return `Kupferfläche ${a.net ?? ''} auf ${a.layer === 'B.Cu' ? 'der Unterseite' : a.layer === 'F.Cu' ? 'der Oberseite' : a.layer} anlegen`
    case 'auto_place': return a.fit ? 'neu anordnen, dabei die Platine verkleinern' : 'Bauteile neu anordnen'
    case 'set_layers': return `auf ${a.count ?? 4} Lagen umstellen`
    case 'add_track': return 'Leiterbahn von Hand ergänzen'
    case 'add_via': return 'Via setzen'
    default: return ''
  }
}
/** Rat ohne Werkzeugnamen; was es im Fenster gar nicht gibt, fällt weg */
const PLAIN: [RegExp, string][] = [
  [/ \((?:place_parts|auto_place|set_layers|set_net_current[^)]*|run_drc|add_via)\)/g, ''], [/vorher snapshot save/gi, 'vorher das Projekt speichern'], [/Einzelheiten: run_drc/g, 'Einzelheiten: Layout, „Regelprüfung“'],
  [/Einzelheiten: run_checks/g, 'Einzelheiten: „Befunde“'], [/mit reroute_nets neu verlegen/g, 'neu verlegen'], [/mit place_parts versetzen/g, 'versetzen'], [/danach check_layout und/g, 'danach die Regelprüfung ansehen und'],
  [/oder auto_place mit größerem gap, notfalls set_layers mit 4 Lagen/g, 'oder neu anordnen, notfalls 4 Lagen'], [/schematic_add_part \(100 nF\), schematic_connect, sync_to_board/g, '100 nF ergänzen, verbinden, auf die Platine übernehmen'],
  [/rechnet calc_impedance/g, 'rechnet der Impedanzrechner'], [/, einzeln add_via/g, ''], [/Kein Werkzeug für viele Vias auf einmal: in der App/g, 'Im Layout'], [/Kein Werkzeug ändert die Fläche allein\. Den Nutzer fragen, was gilt: /g, 'Möglich sind: '],
  [/Kein Werkzeug: Texte in der App im Layout/g, 'Texte im Layout'], [/plan_design mit passenden answers, dann build_design – nicht am Layout nachbessern\./g, 'Neu entwerfen mit genauerem Auftrag oder unten „So lassen“, wenn es so gewollt ist.']
]
export function critiqueAdvice(i: Pick<CritiqueItem, 'fix' | 'note'>): string[] {
  const steps = i.fix.map(stepText).filter(Boolean); let note = i.note ?? ''
  for (const [re, to] of PLAIN) note = note.replace(re, to)
  // Bleibt ein Werkzeugname übrig, hilft der Satz im Fenster nicht
  const rest = note.split(/(?<=[.!?])\s+/).filter(s => s && !/\b[a-z]+_[a-z_]+\b/.test(s)).join(' ')
  return [...(steps.length ? [steps.join(', danach ')] : []), ...(rest ? [rest] : [])]
}
