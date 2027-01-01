// Vorlagen zum Anklicken (MCP-Prompts): der Einstieg in die üblichen Abläufe. In Claude Code als /boardlab:… zu finden. Nicht jedes Programm zeigt sie,
// deshalb liefert tool_help dieselben Texte ("ablauf" listet sie). Genannt wird nur, was angemeldet ist (session.toolNames).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Session } from './session'

const user = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] })
const FIX = 'Danach die drei schlimmsten Stellen benennen, beheben (place_parts, reroute_nets, add_pour, add_track oder auto_place), mit snapshot und score_design vergleichen; was schlechter wird, zurücknehmen. Höchstens vier Runden.'

interface Flow { name: string; title: string; description: string; /** braucht dieses Werkzeug */ needs?: string; arg?: { name: string; text: string; optional?: boolean }; text(arg: string | undefined): string }
function flows(s: Session): Flow[] {
  const has = (n: string) => s.toolNames.has(n), look = () => has('critique_board') ? 'critique_board' : 'view_board', final = () => has('release_check') ? 'release_check' : 'run_checks und score_design'
  const all: Flow[] = [
    { name: 'neue_platine', title: 'Neue Platine', description: 'Vom Wunsch zur Platine: erst Fragen klären, dann bauen, ansehen und nachbessern', needs: 'plan_design', arg: { name: 'wunsch', text: 'Was soll die Platine können?' }, text: wunsch => [
      `Ich möchte eine neue Platine: ${wunsch ?? '(Wunsch hier einsetzen)'}`, '',
      'Geh in den Stufen von design_status vor. Ruf plan_design mit meinem Satz auf, stell mir die offenen Fragen gebündelt, je mit Vorschlag und Folge, und warte auf meine Antwort.',
      'Zeig mir vor dem Bauen die Annahmen und was nicht umgesetzt wird. Bau erst nach meinem Ja.',
      `Danach die Platine mit ${look()} ansehen. ${FIX}`,
      `Nenn nichts „fertig", bevor ${final()} gelaufen ist. Sag mir am Ende, was offen ist und wie es von Hand geht.`
    ].join('\n') },
    { name: 'platine_pruefen', title: 'Platine prüfen und verbessern', description: 'Vorhandene Platine öffnen, kritisch beurteilen und nachbessern', needs: 'place_parts', arg: { name: 'datei', text: 'Pfad der Datei; leer = die offene Platine', optional: true }, text: datei => [
      datei ? `Öffne ${datei} mit open_project und beurteile die Platine wie ein erfahrener Entwickler.` : 'Beurteile die offene Platine wie ein erfahrener Entwickler.', '',
      `Reihenfolge: project_summary, ${look()} (Bild wirklich ansehen), run_checks, design_review, net_overview. Achte auf Versorgung (Fläche oder dünne Kette?), Stützkondensatoren am Pin, USB- und CAN-Paare, Umwege, Bahnen unter dem Funkmodul, Stecker an der Kante.`,
      'Nenn mir zuerst die wichtigsten Mängel mit Ort und Folge und frag, was du ändern darfst.', FIX, 'Speichere eine geänderte Fassung nur, wenn ich zustimme.'
    ].join('\n') },
    { name: 'gefuehrte_pruefung', title: 'Schrittweise Prüfung', description: 'Die ganze Schaltung Zeile für Zeile prüfen; BoardLab stellt Daten und Fragen, prüft die Belege und schreibt den Bericht', needs: 'review_board', arg: { name: 'datei', text: 'Pfad der Datei; leer = die offene Platine', optional: true }, text: datei => [
      `${datei ? `Öffne ${datei} mit open_project und mach` : 'Mach'} die schrittweise Prüfung der ganzen Schaltung.`, '',
      'Ruf review_board ohne Angaben auf. Beurteile jede Zeile des Schritts: Halte die Daten gegen das Datenblatt des genauen Typs, rechne Teiler, Schwellen, Zeiten und Ströme mit calc und nenn die Quelle. Hast du kein Datenblatt, schreib „Fachwissen, nicht nachgeschlagen" oder nimm unklar.',
      'Schick die Urteile mit step und lines an review_board zurück und mach weiter, bis der Bericht kommt. Wird eine Zeile zurückgewiesen, lies den Grund und antworte mit Beleg. Wo es um Lage oder Leitungsverlauf geht, sieh dir die Stelle mit view_board an.',
      'Willst du die Schaltung zuerst im Ganzen sehen: review_board mit read "alle" liefert alle Daten, ohne dass du etwas beantwortest, findings nimmt Funde gesammelt an (place, cause, effect, proof, dazu kind und should). Hak keine Zeile mit unklar ab, nur um weiterzulesen: Dann ist nichts beurteilt.',
      'Gib mir den Bericht unverändert: was BoardLab gefunden hat, was du gefunden hast und was niemand prüfen konnte. Ändere nichts ohne mein Ja.'
    ].join('\n') },
    { name: 'fertigungsfreigabe', title: 'Fertigungsfreigabe', description: 'Letzte Prüfung vor der Bestellung', text: () => [
      'Prüf die offene Platine vor der Bestellung.', '',
      `Führe ${final()} aus, dazu run_drc${has('parts_table') ? ', design_review und parts_table' : ' und design_review'}. Sieh dir das Bild mit view_board von oben und unten an.`,
      `Liste getrennt: Sperren, Hinweise und nicht geprüft${has('design_status') ? ', dazu Annahmen aus dem Entwurf und nicht umgesetzte Wünsche (design_status)' : ''}. „Nicht geprüft" ist kein „in Ordnung".`,
      has('export_fab') ? 'Nur ohne Sperre export_fab aufrufen, vorher mich fragen. Bestellen werde ich selbst. Zum Schluss bringup_checklist für das erste Muster.' : 'Bestellen werde ich selbst.'
    ].join('\n') }
  ]
  return all.filter(f => !f.needs || has(f.needs))
}

export function registerPrompts(server: McpServer, s: Session): void {
  for (const f of flows(s)) {
    const { arg } = f, about = { title: f.title, description: f.description }
    // Der Text entsteht erst beim Abruf: Bis dahin steht fest, welche Werkzeuge es gibt
    if (!arg) { server.registerPrompt(f.name, about, () => user(f.text(undefined))); continue }
    const field = z.string().describe(arg.text)
    server.registerPrompt(f.name, { ...about, argsSchema: { [arg.name]: arg.optional ? field.optional() : field } }, a => user(f.text((a as Record<string, string | undefined>)[arg.name])))
  }
}
/** Dieselben Abläufe über tool_help, für Programme ohne Vorlagen */
export function flowHelp(s: Session, name: string): object | undefined {
  const want = name.trim().toLowerCase().replaceAll('ä', 'ae').replaceAll('ü', 'ue'), l = flows(s)
  if (/^ablaeu?fe?$|^ablauf$/.test(want)) return { flows: l.map(f => ({ name: f.name, title: f.title, description: f.description })), next: 'tool_help mit dem Namen des Ablaufs liefert die Anleitung.' }
  const f = l.find(x => x.name === want); return f ? { flow: f.name, title: f.title, steps: f.text(undefined) } : undefined
}
