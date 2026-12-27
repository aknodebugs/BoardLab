// Gleicht den Speicher des Browsers (localStorage) mit den Dateien ab, die alle BoardLab-Fenster teilen (src/main/gemerkt.ts). Muss vor
// allem anderen laufen: Farben, Modus und Vorlieben lesen den Speicher schon beim Laden. Im Browser ohne Electron geschieht nichts.
export interface GemerktApi { all(): Record<string, string | null>; one(key: string): string | null | undefined; set(key: string, value: string | null): void }
const OURS = 'boardlab:'
type Area = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** Beim Start: Die Dateien gelten. Was nur im Browser-Speicher steht (Stand vor dieser Fassung), kommt in die Dateien. */
export function adoptShared(ls: Area, api: GemerktApi): void {
  const all = api.all(), here: string[] = []
  for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k?.startsWith(OURS)) here.push(k) }
  for (const k of here) if (!(k in all)) api.set(k, ls.getItem(k)); else if (all[k] === null) ls.removeItem(k)
  for (const [k, v] of Object.entries(all)) if (v !== null && ls.getItem(k) !== v) try { ls.setItem(k, v) } catch { /* voll: Die Datei hat ihn */ }
}

const api = typeof window === 'undefined' ? undefined : (window as { boardlab?: { gemerkt?: GemerktApi } }).boardlab?.gemerkt
/** Eintrag frisch holen: Ein anderes Fenster kann ihn inzwischen geändert haben */
export function pullShared(key: string): void {
  if (!api) return
  try { const v = api.one(key); if (v === null) keep.remove(key); else if (v !== undefined) keep.set(key, v) } catch { /* dann gilt, was hier steht */ }
}
const keep = { set(k: string, v: string) { try { localStorage.setItem(k, v) } catch { /* voll oder gesperrt */ } }, remove(k: string) { try { localStorage.removeItem(k) } catch { /* gesperrt */ } } }
if (api) try {
  const ls = window.localStorage, P = Storage.prototype, set = P.setItem, remove = P.removeItem
  adoptShared(ls, api); keep.set = (k, v) => set.call(ls, k, v); keep.remove = k => remove.call(ls, k)
  // Über den Prototyp, damit jede Stelle mitmacht, die localStorage direkt benutzt. Zuerst die Datei: Der Browser-Speicher kann voll sein
  P.setItem = function (k: string, v: string) { if (this === ls && String(k).startsWith(OURS)) api.set(String(k), String(v)); set.call(this, k, v) }
  P.removeItem = function (k: string) { if (this === ls && String(k).startsWith(OURS)) api.set(String(k), null); remove.call(this, k) }
} catch (e) { console.error('Gemerktes:', e) }
