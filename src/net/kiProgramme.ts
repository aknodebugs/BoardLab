// Programme, in die BoardLab sich selbst als MCP-Server eintragen kann: Namen, Texte und woran man ihre Anmeldung erkennt.
// Ohne Node-Teile, denn das Fenster braucht dieselben Texte. Wo die Einstellungen liegen, steht in main/claudeConnect.ts.
// Orte und Schreibweisen sind am 31.12.2026 in den Anleitungen der Hersteller nachgelesen:
//   ChatGPT, Codex  learn.chatgpt.com/docs/extend/mcp – „The ChatGPT desktop app, Codex CLI, and IDE extension share this configuration"
//   Gemini CLI      geminicli.com/docs/tools/mcp-server
//   VS Code         code.visualstudio.com/docs/agents/reference/mcp-configuration
//   Cursor          cursor.com/docs/mcp (leitet inzwischen auf docs.grok.com/build/agents-window/mcp um; Ort und Form sind gleich)
//   LM Studio       lmstudio.ai/blog/lmstudio-v0.3.17 (Ort), Wartezeit: lmstudio-bug-tracker 727
//   Antigravity     antigravity.google/docs/mcp

/** In der Reihenfolge, in der sie im Fenster stehen: nach dem Alphabet */
export const CLIENT_IDS = ['antigravity', 'codex', 'code', 'desktop', 'cursor', 'gemini', 'lmstudio', 'vscode'] as const
export type ClientId = typeof CLIENT_IDS[number]
/**
 * LM Studio führt nur Modelle auf dem eigenen Rechner aus. Die finden zu wenig Fehler und melden zu viele falsche, deshalb bietet BoardLab das
 * Programm nicht mehr an. Wer es in einer früheren Fassung verbunden hat, sieht den Eintrag weiter und kann ihn trennen.
 */
export const offered = (id: ClientId, state?: string): boolean => id !== 'lmstudio' || state !== undefined && state !== 'free'

export interface ClientText {
  /** Überschrift */
  name: string
  /** So heißt, wer darin arbeitet: „… darf speichern in" */
  who: string
  what: string
  /** nicht gefunden: was zu tun ist, wenn man es benutzen möchte */
  absent: string
  /** „BoardLab ist … eingetragen" */
  into: string
  from: string
  /** was der Nutzer danach tun muss */
  next: string
  /** Kennung aus der Anmeldung (clientInfo.name) */
  known: RegExp
  /** von BoardLab wirklich ausprobiert; sonst folgt der Eintrag nur der Anleitung des Herstellers */
  tried?: true
}
const LOOK = 'Nach dem Einrichten einmal starten und hier „Neu ansehen“ drücken.'
export const CLIENT: Record<ClientId, ClientText> = {
  antigravity: {
    name: 'Antigravity', who: 'Antigravity', what: 'Das Programm von Google. Der Eintrag gilt auch für die Antigravity-IDE und die Kommandozeile.', absent: LOOK, into: 'in Antigravity', from: 'aus Antigravity', known: /antigravity/i, tried: true,
    next: 'Beende jetzt Antigravity ganz und starte es neu. Beim ersten Gebrauch fragt Antigravity, ob es die Werkzeuge von BoardLab benutzen darf.'
  },
  codex: {
    name: 'ChatGPT-Desktop-App und Codex', who: 'Codex', what: 'Die ChatGPT-App für den Rechner, die Kommandozeile Codex und die Codex-Erweiterung im Editor lesen dieselbe Datei. Es gilt dein Konto bei ChatGPT.', into: 'für ChatGPT und Codex', from: 'aus ChatGPT und Codex', known: /codex|chatgpt|openai/i,
    absent: 'Gebraucht wird die ChatGPT-App für den Rechner oder Codex. ChatGPT im Browser und auf dem Handy kann BoardLab nicht erreichen. ' + LOOK,
    next: 'Beende jetzt ChatGPT oder Codex ganz und starte es neu. Mit „/mcp“ im Eingabefeld siehst du dort, ob BoardLab verbunden ist. Fehlt in den Einstellungen der ChatGPT-App der Punkt „MCP servers“, ist sie dafür zu alt.'
  },
  code: {
    name: 'Claude Code', who: 'Claude', what: 'Das Programm zum Programmieren, einzeln oder als „Code“ in der Claude-Desktop-App.', absent: 'Wer nur die Claude-Desktop-App benutzt, braucht es nicht.', into: 'in Claude Code', from: 'aus Claude Code', known: /claude[-_ ]?code/i, tried: true,
    next: 'Beginne in Claude Code ein neues Gespräch; schon offene Gespräche kennen BoardLab noch nicht.'
  },
  desktop: {
    name: 'Claude-Desktop-App', who: 'Claude', what: 'Die App mit dem Chatfenster von Claude.', absent: LOOK, into: 'in der Claude-Desktop-App', from: 'aus der Claude-Desktop-App', known: /claude|anthropic|local-agent/i, tried: true,
    next: 'Beende jetzt die Claude-Desktop-App ganz (Rechtsklick auf das Claude-Symbol unten rechts neben der Uhr, dann „Beenden“) und starte sie neu.'
  },
  cursor: {
    name: 'Cursor', who: 'Cursor', what: 'Der Editor mit eingebauter KI. Der Eintrag gilt für alle Projektordner.', absent: LOOK, into: 'in Cursor', from: 'aus Cursor', known: /cursor/i,
    next: 'Beende jetzt Cursor ganz und starte es neu. Vor dem ersten Gebrauch fragt es, ob es die Werkzeuge von BoardLab benutzen darf.'
  },
  gemini: {
    name: 'Gemini CLI', who: 'Gemini', what: 'Gemini in der Kommandozeile. Der Eintrag gilt für alle Ordner.', absent: LOOK, into: 'in der Gemini CLI', from: 'aus der Gemini CLI', known: /gemini/i,
    next: 'Beende jetzt die Gemini CLI und starte sie neu. In einem Ordner, dem du dort noch nicht vertraust, startet sie keine Zusatzprogramme; „/mcp“ zeigt, ob BoardLab verbunden ist.'
  },
  lmstudio: {
    name: 'LM Studio', who: 'LM Studio', what: 'Noch aus einer früheren Fassung verbunden. Für Modelle auf dem eigenen Rechner empfehlen wir BoardLab nicht: Sie übersehen zu viele Fehler. Verbinde lieber eine starke KI wie ChatGPT, Claude, Gemini oder Copilot.', absent: LOOK, into: 'in LM Studio', from: 'aus LM Studio', known: /lm[-_ ]?studio/i,
    next: 'Starte LM Studio neu und schalte BoardLab dort im Gespräch bei den Werkzeugen ein. Die Werkzeugliste passt nur in ein großes Kontextfenster.'
  },
  vscode: {
    name: 'VS Code mit Copilot', who: 'Copilot', what: 'Copilot in Visual Studio Code und in der Kommandozeile.', absent: LOOK, into: 'für Copilot', from: 'aus Copilot', known: /visual studio code|vs[-_ ]?code|copilot/i,
    next: 'Starte VS Code neu und wähle im Chat „Copilot“ als ausführendes Programm. Die ältere Betriebsart „Local“ liest diese Datei nicht und entfällt laut Microsoft im Februar 2027.'
  }
}
/** Reihenfolge beim Erkennen: Cursor meldet sich als „cursor-vscode", Claude Code enthält auch „claude" */
const ORDER: ClientId[] = ['antigravity', 'cursor', 'code', 'desktop', 'codex', 'gemini', 'lmstudio', 'vscode']
/** Zu welchem Programm gehört diese Anmeldung? */
export const clientOf = (client: string): ClientId | 'other' => ORDER.find(id => CLIENT[id].known.test(client)) ?? 'other'

export const UNTRIED = 'Ort und Form des Eintrags stehen so in der Anleitung des Herstellers (nachgelesen am 31.12.2026). Erprobt ist dieses Programm mit BoardLab noch nicht. Meldet es sich hier, klappt es.'

/** Warum ChatGPT im Browser fehlt und was stattdessen geht */
export const CHATGPT_WEB = 'ChatGPT im Browser und auf dem Handy kann kein Programm auf deinem Rechner starten. Es bräuchte eine Adresse im Internet, und deine Platinendaten liefen darüber. Das richtet BoardLab nicht ein. Mit demselben Konto geht es über die ChatGPT-App für den Rechner oder über Codex.'

/**
 * Umgebungsvariable im Eintrag: für welches Programm BoardLab ihn geschrieben hat. Der Server reicht sie an das Fenster weiter; nur so ist
 * sicher, dass eine Sitzung wirklich aus diesem Eintrag kommt. Der Name, mit dem sich ein Programm meldet, sagt das nicht: Es kann BoardLab
 * auch aus einem anderen Profil, über die Adresse oder über einen von Hand eingefügten Eintrag starten.
 */
export const VIA = 'BOARDLAB_PROGRAMM'
/** Wert von VIA für Sitzungen über die Adresse auf diesem Rechner (main/httpAnschluss.ts) */
export const VIA_HTTP = 'adresse'
