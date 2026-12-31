// Vorlagen zum Anklicken (MCP-Prompts): der Einstieg in die drei üblichen Abläufe. In Claude Code als /boardlab:… zu finden.
// Genannt wird nur, was angemeldet ist (session.toolNames).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Session } from './session'

const user = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] })
const FIX = 'Danach die drei schlimmsten Stellen benennen, beheben (place_parts, reroute_nets, add_pour, add_track oder auto_place), mit snapshot und score_design vergleichen; was schlechter wird, zurücknehmen. Höchstens vier Runden.'

export function registerPrompts(server: McpServer, s: Session): void {
  const has = (n: string) => s.toolNames.has(n), look = () => has('critique_board') ? 'critique_board' : 'view_board', final = () => has('release_check') ? 'release_check' : 'run_checks und score_design'
  server.registerPrompt('neue_platine', { title: 'Neue Platine', description: 'Vom Wunsch zur Platine: erst Fragen klären, dann bauen, ansehen und nachbessern', argsSchema: { wunsch: z.string().describe('Was soll die Platine können?') } }, ({ wunsch }) => user([
    `Ich möchte eine neue Platine: ${wunsch}`, '',
    'Geh in den Stufen von design_status vor. Ruf plan_design mit meinem Satz auf, stell mir die offenen Fragen gebündelt, je mit Vorschlag und Folge, und warte auf meine Antwort.',
    'Zeig mir vor dem Bauen die Annahmen und was nicht umgesetzt wird. Bau erst nach meinem Ja.',
    `Danach die Platine mit ${look()} ansehen. ${FIX}`,
    `Nenn nichts „fertig", bevor ${final()} gelaufen ist. Sag mir am Ende, was offen ist und wie es von Hand geht.`
  ].join('\n')))
  server.registerPrompt('platine_pruefen', { title: 'Platine prüfen und verbessern', description: 'Vorhandene Platine öffnen, kritisch beurteilen und nachbessern', argsSchema: { datei: z.string().optional().describe('Pfad der Datei; leer = die offene Platine') } }, ({ datei }) => user([
    datei ? `Öffne ${datei} mit open_project und beurteile die Platine wie ein erfahrener Entwickler.` : 'Beurteile die offene Platine wie ein erfahrener Entwickler.', '',
    `Reihenfolge: project_summary, ${look()} (Bild wirklich ansehen), run_checks, design_review, net_overview. Achte auf Versorgung (Fläche oder dünne Kette?), Stützkondensatoren am Pin, USB- und CAN-Paare, Umwege, Bahnen unter dem Funkmodul, Stecker an der Kante.`,
    'Nenn mir zuerst die wichtigsten Mängel mit Ort und Folge und frag, was du ändern darfst.', FIX, 'Speichere eine geänderte Fassung nur, wenn ich zustimme.'
  ].join('\n')))
  if (has('guided_review')) server.registerPrompt('gefuehrte_pruefung', { title: 'Geführte Prüfung', description: 'Block für Block gegen die Datenblätter prüfen; BoardLab stellt Daten und Fragen zusammen' }, () => user([
    'Mach mit der offenen Platine den geführten Prüfdurchgang.', '',
    'Ruf guided_review ohne Angaben auf. Beantworte jede Frage des Blocks: Vergleich die Daten Pin für Pin mit dem Datenblatt des genauen Typs, rechne Teiler, Schwellen und Zeiten nach und nenn die Quelle. Hast du kein Datenblatt, schreib „Fachwissen, nicht nachgeschlagen" oder „nicht beurteilbar".',
    'Schick die Urteile mit guided_review answers und arbeite den nächsten Block ab, bis keiner mehr offen ist. Wo es um Lage oder Leitungsverlauf geht, sieh dir die Stelle mit view_board an.',
    'Nenn mir danach getrennt: was du gefunden hast, was BoardLab gefunden hat und was niemand prüfen konnte. Ändere nichts ohne mein Ja.'
  ].join('\n')))
  server.registerPrompt('fertigungsfreigabe', { title: 'Fertigungsfreigabe', description: 'Letzte Prüfung vor der Bestellung' }, () => user([
    'Prüf die offene Platine vor der Bestellung.', '',
    `Führe ${final()} aus, dazu run_drc, design_review und parts_table. Sieh dir das Bild mit view_board von oben und unten an.`,
    'Liste getrennt: Sperren, Hinweise, nicht geprüft, Annahmen aus dem Entwurf und nicht umgesetzte Wünsche (design_status). „Nicht geprüft" ist kein „in Ordnung".',
    'Nur ohne Sperre export_fab aufrufen, vorher mich fragen. Bestellen werde ich selbst. Zum Schluss bringup_checklist für das erste Muster.'
  ].join('\n')))
}
