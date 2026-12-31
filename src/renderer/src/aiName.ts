// Name des Programms, das über MCP mitarbeitet. BoardLab nennt es so, wie der Nutzer es kennt, und setzt keines voraus.
import { CLIENT, clientOf } from '../../net/kiProgramme'

/** Solange sich keines gemeldet hat oder es seinen Namen nicht nennt */
export const SOME_AI = 'KI'
/** Kennung aus der Anmeldung (clientInfo.name) → Name für die Oberfläche */
export function aiName(client: string): string {
  // Der Name kommt vom fremden Programm und steht in Knöpfen und Meldungen: ohne Steuerzeichen, kurz
  client = client.replace(/[\p{C}\s]+/gu, ' ').trim(); if (client.length > 30) client = client.slice(0, 29).trimEnd() + '…'
  const id = clientOf(client)
  return !client ? SOME_AI : id === 'other' ? client : CLIENT[id].who
}
/**
 * „{KI}" im Text durch den Namen ersetzen. Ist keiner bekannt, steht dort „die KI", nach Wörtern mit dem dritten Fall „der KI" und am
 * Satzanfang groß. Einen zweiten Fall („{KI}s Stand") gibt es nicht: Nicht jeder Name verträgt ein angehängtes s.
 */
export const nameAi = (text: string, name: string) => text.replace(/((?:^|\s)(?:mit|von|bei|zu|aus|nach|folgt)\s+)?\{KI\}/g, (_m, before: string | undefined, at: number) => {
  if (name !== SOME_AI) return (before ?? '') + name
  if (before) return before + 'der KI'
  return (/(?:^|[.:!?]\s+)$/.test(text.slice(0, at)) ? 'Die' : 'die') + ' KI'
})
