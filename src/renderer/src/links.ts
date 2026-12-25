// Adressen aus Katalogen, Bibliotheken und Datenblättern stammen von Fremden: Als Verweis taugt nur eine Webadresse. Alles andere
// (javascript:, file:, Programmadressen) und Adressen mit Zugangsdaten vor dem Rechnernamen werden kein Verweis.
export function webLink(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined
  const s = url.trim()
  try {
    const u = new URL(s.startsWith('//') ? 'https:' + s : s)
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname && !u.username && !u.password ? u.href : undefined
  } catch { return undefined }
}
