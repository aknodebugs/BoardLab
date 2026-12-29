// Name des Programms, das über MCP mitarbeitet. BoardLab nennt es so, wie der Nutzer es kennt.

/** Kennung aus der Anmeldung (clientInfo.name) → Name für die Oberfläche */
export function aiName(client: string): string {
  // Der Name kommt vom fremden Programm und steht in Knöpfen und Meldungen: ohne Steuerzeichen, kurz
  client = client.replace(/[\p{C}\s]+/gu, ' ').trim(); if (client.length > 30) client = client.slice(0, 29).trimEnd() + '…'
  if (!client || /claude|anthropic|local-agent/i.test(client)) return 'Claude'
  if (/antigravity/i.test(client)) return 'Antigravity'
  if (/cursor/i.test(client)) return 'Cursor'
  return client
}
/** Zu welchem Programm im Dialog „KI verbinden" gehört diese Anmeldung? */
export const clientOf = (client: string): 'desktop' | 'code' | 'antigravity' | 'other' => /antigravity/i.test(client) ? 'antigravity' : /claude[-_ ]?code/i.test(client) ? 'code' : !client.trim() || aiName(client) === 'Claude' ? 'desktop' : 'other'
/** „Claude" im Text durch den Namen ersetzen; Produktnamen wie „Claude Code" oder „Claude-Abo" bleiben */
export const nameAi = (text: string, name: string) => name === 'Claude' ? text : text.replace(/\bClaude(s?)\b(?![- ](?:Code|Desktop|Abo|App|Konto|Erweiterung)\b)/g, (_m, s: string) => name + (s && !/[sxzß]$/i.test(name) ? 's' : ''))
