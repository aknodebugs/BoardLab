// Preise zu einer Stückliste: JLC-Sortiment der Bibliothek, eingebaute Tabelle, dann JLCPCB und LCSC online. Gemeinsam für die Stückliste
// einer Platine (bomPanel.tsx) und die des Verbunds (systemBomPanel.tsx), damit keine Nummer zweimal gefragt wird.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BomLine } from '@core/export/jlc'
import { bomPriceSource, codesToAsk, emptyAnswers, fetchOnlinePrices, importClasses, JLC_CHUNK, JLC_PARTS_MAX, onSortiment, priceBom, sortimentLoader, type OnlineAnswers, type Sortiment } from '@core/export/bomPrice'
import { parseJlcSearch } from '@core/library/online'
import { lcscOf } from '@core/export/jlc'
import type { Board } from '@core/model'
import { catalogNotes, learnCatalog } from '@core/parts/catalog'
import { api, lcscPart } from './partSource'
import { offlineKnown, useOffline } from './offline'
import { useSheetsVersion } from './sheetStore'

/** JLC-Sortiment der Bibliothek (offline, mit Lagerbestand): letzter Stand sofort, beim Öffnen der Stückliste neu geladen */
const sortiment = sortimentLoader(() => api<unknown>('/ext/jlc/stock'))
/** Online-Antworten für die ganze Sitzung (der Server speichert zusätzlich eine Woche zwischen); höchstens eine Abfrage zur Zeit */
export const answers: OnlineAnswers = emptyAnswers()
let asking: Promise<unknown> = Promise.resolve()
const priceIo = {
  jlc: (codes: string[]) => api<unknown>('/ext/jlc/parts?codes=' + codes.join(',')),
  lcsc: async (code: string) => (await lcscPart(code)).part
}

/** Nennwerte aus dem Katalog zu den Teilen der Platine: beim Öffnen, was schon auf der Platte liegt; mit ask (Reiter Wärme) auch, was noch fehlt,
 *  auf demselben Weg wie die Stückliste. Ergebnis: Kennung des Stands, für die Neuberechnung; sie ändert sich auch, wenn ein Datenblatt dazukommt oder wegfällt. */
export function useCatalogNotes(board: Board | null, ask: boolean): string {
  const [known, setKnown] = useState(0), tried = useRef(new Set<string>()), asked = useRef(new Set<string>())
  const codes = useMemo(() => [...new Set((board?.footprints ?? []).map(f => lcscOf(f.props)?.toUpperCase() ?? '').filter(c => /^C\d{1,12}$/.test(c)))].sort().join(','), [board])
  useEffect(() => {
    let on = true
    void (async () => {
      const all = codes.split(',').filter(Boolean), have = () => new Set(catalogNotes().map(n => n.code)), open = (seen: Set<string>) => { const h = have(); return all.filter(c => !h.has(c) && !seen.has(c)) }
      const get = async (l: string[], n: number, how: string) => { for (let i = 0; i < l.length; i += n) try { learnCatalog(parseJlcSearch(await api<unknown>(`/ext/jlc/parts?${how}codes=${l.slice(i, i + n).join(',')}`)).hits) } catch { /* ohne Katalog bleibt es bei der Schätzung */ } }
      const kept = open(tried.current); kept.forEach(c => tried.current.add(c)); await get(kept, JLC_PARTS_MAX, 'kept=1&')
      if (on) setKnown(catalogNotes().length)
      if (!ask || !on) return
      const rest = open(asked.current); if (!rest.length) return
      rest.forEach(c => asked.current.add(c))
      // Hintereinander mit der Stückliste: Der Server speichert jede Antwort, keine Nummer geht doppelt hinaus. Ausgeschaltet kommt nur Gespeichertes
      asking = asking.then(() => offlineKnown).then(() => get(rest, JLC_CHUNK, '')).catch(() => undefined)
      await asking; if (on) setKnown(catalogNotes().length)
    })()
    return () => { on = false }
  }, [codes, ask])
  return `${known}|${useSheetsVersion()}`
}

export function usePartPrices(lines: BomLine[], boards: number) {
  const [stock, setStock] = useState<Sortiment | null>(() => sortiment.last() ?? null)
  const [stockState, setStockState] = useState<'lädt' | 'da' | 'fehlt'>(() => sortiment.last() ? 'da' : 'lädt')
  // Online-Antworten (JLCPCB gebündelt, dann LCSC) liegen in `answers`; rev zählt Änderungen für die Neuberechnung
  const [rev, setRev] = useState(0)
  const [priceBusy, setPriceBusy] = useState(''), shown = useRef(true)
  useEffect(() => { shown.current = true; return () => { shown.current = false } }, [])
  useEffect(() => {
    let on = true
    const load = (again = false) => void sortiment.load(again).then(s => { if (on) { setStock(s); setStockState('da') } })
      .catch(() => { if (on) setStockState(sortiment.last() ? 'da' : 'fehlt') /* ohne Sortiment: eingebaute Tabelle und online */ })
    load()
    // „Jetzt aktualisieren" im Reiter LCSC kann laufen, während die Stückliste offen ist (Bibliothek als Überlagerung)
    const off = onSortiment(window, () => load(true))
    return () => { on = false; off() }
  }, [])
  // JLC-Sortiment vor Tabelle vor JLCPCB online vor LCSC online; was im geladenen Sortiment fehlt, ist Extended.
  // Ohne Sortiment gilt die Klasse aus dem Import ('JLCPCB Part Class').
  const lookup = useMemo(() => {
    const partClass = importClasses(lines)
    return (code: string) => bomPriceSource(code, { sortiment: stock, jlc: answers.jlc, online: answers.online, notAtLcsc: answers.notAtLcsc, partClass })
  }, [lines, stock, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const price = useMemo(() => priceBom(lines, boards, lookup), [lines, boards, lookup])
  const off = useOffline()
  const fetchOnline = useCallback((retry: boolean) => {
    const codes = codesToAsk(price, answers, retry)
    if (!codes.length) return
    // Gescheitert heißt: keine verwertbare Antwort (Netz, Server) – die Nummer bleibt offen; erneut nur auf Klick
    asking = asking.then(() => offlineKnown).then(() => fetchOnlinePrices(codes, answers, priceIo, t => { if (shown.current) setPriceBusy(t) })).catch(() => undefined)
      .then(() => { if (!shown.current) return; setPriceBusy(''); setRev(r => r + 1) })
  }, [price])
  // Automatisch: sobald das Sortiment geladen (oder nicht verfügbar) ist, die übrigen Nummern ohne Preis gebündelt abfragen
  const askKey = stockState === 'lädt' ? '' : codesToAsk(price, answers).join(',')
  useEffect(() => { if (askKey) fetchOnline(false) }, [askKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // wieder eingeschaltet: was ausgeschaltet scheiterte, noch einmal fragen
  const was = useRef(off)
  useEffect(() => { if (was.current && !off) fetchOnline(true); was.current = off }, [off]) // eslint-disable-line react-hooks/exhaustive-deps
  return { off, stock, stockState, rev, priceBusy, price, lookup, fetchOnline }
}
