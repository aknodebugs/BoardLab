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
/** „x 12,5, y 8" im Text in eine andere Zählung umrechnen (das Fenster zeigt den Nullpunkt, der im Layout gewählt ist) */
export const userCoords = (t: string, to: (p: { x: number; y: number }) => { x: number; y: number }): string => t.replace(/(?<![\wäöü])x (-?\d+(?:[.,]\d+)?), y (-?\d+(?:[.,]\d+)?)(?!\d)/g, (_, x: string, y: string) => {
  const p = to({ x: +x.replace(',', '.'), y: +y.replace(',', '.') }), f = (v: number) => de(+(Math.round(v * 100) / 100 + 0).toFixed(2))
  return `x ${f(p.x)}, y ${f(p.y)}`
})
/** Rat ohne Werkzeugnamen; was es im Fenster gar nicht gibt, fällt weg */
const PLAIN: [RegExp, string][] = [
  [/ \((?:place_parts|auto_place|set_layers|set_net_current[^)]*|run_drc|add_via)\)/g, ''], [/vorher snapshot save/gi, 'vorher das Projekt speichern'], [/Einzelheiten: run_drc/g, 'Einzelheiten: Layout, „Regelprüfung“'],
  [/Einzelheiten: run_checks/g, 'Einzelheiten: „Befunde“'], [/mit reroute_nets neu verlegen/g, 'neu verlegen'], [/mit place_parts versetzen/g, 'versetzen'], [/danach check_layout und/g, 'danach die Regelprüfung ansehen und'],
  [/oder auto_place mit größerem gap, notfalls set_layers mit 4 Lagen/g, 'oder neu anordnen, notfalls 4 Lagen'], [/schematic_add_part \(100 nF\), schematic_connect, sync_to_board/g, '100 nF ergänzen, verbinden, auf die Platine übernehmen'],
  [/rechnet calc_impedance/g, 'rechnet der Impedanzrechner'], [/, einzeln add_via/g, ''], [/Kein Werkzeug für viele Vias auf einmal: in der App/g, 'Im Layout'], [/Kein Werkzeug ändert die Fläche allein\. Den Nutzer fragen, was gilt: /g, 'Möglich sind: '],
  [/Kein Werkzeug: Texte in der App im Layout/g, 'Texte im Layout'], [/Kein Werkzeug: in der App „Bezeichner ordnen"/g, 'Im Layout unter „Beschriftung“ auf „Bezeichner ordnen“ klicken'], [/plan_design mit passenden answers, dann build_design – nicht am Layout nachbessern\./g, 'Neu entwerfen mit genauerem Auftrag oder unten „So lassen“, wenn es so gewollt ist.']
]
const TOOL = '(?:search_library|schematic_[a-z_]+|place_(?:parts|block)|route_all|reroute_nets|set_[a-z_]+|accept_warning|(?:plan|build|suggest|review|score)_design|design_(?:review|status)|add_[a-z_]+|net_(?:currents|overview)|wish_notes|new_project|sync_to_board|run_(?:drc|checks)|(?:calc|sim)_[a-z_]+|auto_place|release_check|critique_board|stress_test|check_layout|export_fab|snapshot)'
const HAND: [RegExp, string][] = [
  [new RegExp(` \\((?:[^()]*\\b${TOOL}\\b|requirements |features |extras )[^()]*\\)`, 'g'), ''],
  [/(?:Teil suchen|search_library), mit schematic_apply setzen und nach Datenblatt verdrahten/g, 'Teil im Schaltplan aus der Bibliothek einfügen und nach Datenblatt verdrahten'],
  [/Weg von Hand mit search_library und schematic_apply/g, 'das Teil im Schaltplan selbst einfügen'],
  [/set_outline auf das Wunschmaß, Bauteile mit place_parts verteilen/g, 'Platinenmaß auf den Wunsch stellen und die Bauteile neu verteilen'], [/dann set_outline/g, 'dann das Platinenmaß ändern'], [/^set_outline oder Lage/g, 'Platinenmaß oder Lage'],
  [/dann place_parts(?:,| und) route_all/g, 'dann auf der Platine platzieren und verlegen'], [/add_hole mit size "?M3"? und corners 4/g, 'Im Layout vier Löcher M3 in die Ecken setzen'], [/Nach dem Bau add_test_point für/g, 'Nach dem Bau Prüfpunkte setzen für'],
  [/ oder suggest_design mit pick \[[^\]]*\]/g, ''], [/place_block "([^"]+)"/g, 'Baustein „$1“'], [/Mit new_project beginnen/g, 'Neues Projekt beginnen'], [/Mit schematic_apply/g, 'Im Schaltplan'], [/mit schematic_apply/g, 'im Schaltplan'],
  [/mit set_part_fields/g, 'im Schaltplan'], [/mit set_net_rules/g, 'bei den Netzregeln'], [/plan_design mit requirements pwm true/g, 'Neu entwerfen und im Auftrag nennen, dass Drehzahl oder Helligkeit einstellbar sein soll'],
  [/Mit plan_design und passenden requirements ergänzen, sonst über wish_notes zuordnen/g, 'Neu entwerfen und genauer beschreiben, oder „So lassen …“ wählen'],
  [/Den Nutzer fragen, ob das auf die Platine gehört, dann über wish_notes zuordnen/g, 'Gehört das auf die Platine, im Auftrag genauer beschreiben und neu entwerfen; sonst „So lassen …“ wählen'],
  [/Mit plan_design neu planen/g, 'Neu entwerfen'], [/ – mit net_currents vergleichen/g, '']
]
const NAMED = new RegExp(`\\b${TOOL}\\b`)
/** Offene Punkte, Wege von Hand und Annahmen für das Fenster: Bedienschritte statt Werkzeugnamen. Was sich nicht übersetzen lässt, fällt satzweise weg. */
export function windowText(t: string): string {
  let s = t; for (const [re, to] of HAND) s = s.replace(re, to)
  if (!NAMED.test(s)) return s
  const head = /^([^:]{3,90}): /.exec(s)?.[1] ?? '', rest = s.slice(head ? head.length + 2 : 0).split(/(?<=[.!?;])\s+/).filter(x => !NAMED.test(x)).join(' ')
  return [NAMED.test(head) ? '' : head, rest || 'von Hand ergänzen'].filter(Boolean).join(': ')
}
/** Im Fenster läuft keine Proberechnung (sie dauert zu lange): Aufrufe sind dort Möglichkeiten, keine Empfehlung */
export const adviceLabel = (i: Pick<CritiqueItem, 'fix'>): string => i.fix.some(stepText) ? 'Möglicher Weg, nicht durchgerechnet: ' : 'Abhilfe: '
export function critiqueAdvice(i: Pick<CritiqueItem, 'fix' | 'note'>): string[] {
  const steps = i.fix.map(stepText).filter(Boolean); let note = i.note ?? ''
  for (const [re, to] of PLAIN) note = note.replace(re, to)
  // Bleibt ein Werkzeugname übrig, hilft der Satz im Fenster nicht
  const rest = note.split(/(?<=[.!?])\s+/).filter(s => s && !/\b[a-z]+_[a-z_]+\b/.test(s)).join(' ')
  return [...(steps.length ? [steps.join(', danach ')] : []), ...(rest ? [rest] : [])]
}
