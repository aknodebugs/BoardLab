// Firmware der offenen Platine: was eingefügt, geöffnet oder hineingezogen wurde, womit es läuft und warum nicht. Die Anzeige dazu steht
// in firmwareCard.tsx, gerechnet wird im Hintergrund (thermalWorker.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { auspacken, kennung, LEER, liesAblage, packe, schreibeAblage, type Ablage } from '@core/firmware/ablage'
import { controllerListe, zielVon } from '@core/firmware/controller'
import { mitOrt, nimm, type Datei, type Eingabe, type Ziel } from '@core/firmware/dateien'
import { kernName, type Programm } from '@core/firmware/kern'
import { transpile, type Transpiled } from '@core/firmware/transpile'
import type { Board, Footprint } from '@core/model'
import type { PkgInfo } from '@core/packages'
import type { PartLibrary } from '@core/parts/resolve'
import { arduinoCli, type ArduinoStand } from '../platform'

export interface FirmwareBox {
  ablage: Ablage
  setze(p: Partial<Ablage>): void
  /** Eintrag einer anderen Platine laden */
  lade(text: string | undefined): void
  /** zum Merken; leer, solange nichts eingegeben ist */
  text(): string
  /** Controller der Platine und der, für den die Firmware gilt */
  alle: Footprint[]; teil?: Footprint; ziel?: Ziel
  /** Prüfung des Quelltextes durch den eingebauten Übersetzer */
  quelle: Transpiled | null
  fertig?: Eingabe
  /** warum gerade nichts läuft */
  fehler: string[]; hinweise: string[]
  /** gewählt und lauffähig, auch wenn „ausführen" aus ist */
  bereit?: Programm
  /** läuft in der Simulation */
  programm?: Programm
  womit: string
  /** Dateien übernehmen; Antwort: Satz für den Nutzer, wenn es nicht ging */
  annehmen(d: Datei[]): string
  /** nein: Die letzte Auswahl wurde nicht übernommen */
  gesagt: { text: string; nein: boolean }; melde(text: string): void
  arduino: { da: boolean; stand?: ArduinoStand | null; grund: string; laeuft: boolean; frisch: boolean; bauen(): void; abbrechen(): void }
}
const HEX_TEXT = /^\s*:[0-9A-Fa-f]{10,}\s*(\r?\n|$)/
/** Eingefügter Text: Intel-HEX ist ein fertiges Programm, alles andere Quelltext */
export const istHexText = (t: string) => HEX_TEXT.test(t)

export function useFirmwareBox(board: Board | null, pkgs: Map<string, PkgInfo>, lib: PartLibrary, fwRef: string | undefined): FirmwareBox {
  const [ablage, setAblage] = useState<Ablage>(LEER), [gesagt, setGesagt] = useState({ text: '', nein: false }), setMeldung = useCallback((text: string, nein = true) => setGesagt({ text, nein }), [])
  const alle = useMemo(() => board ? controllerListe(board, pkgs, lib) : [], [board?.footprints, pkgs, lib]) // eslint-disable-line react-hooks/exhaustive-deps
  const teil = alle.find(f => f.ref === fwRef) ?? alle[0], ziel = useMemo(() => board && teil ? zielVon(board, teil, ablage.takt) : undefined, [board, teil, ablage.takt])
  const quelle = useMemo(() => ablage.src.trim() ? transpile(ablage.src, ziel?.target) : null, [ablage.src, ziel?.target.name, ziel?.target.chip]) // eslint-disable-line react-hooks/exhaustive-deps
  const fertig = useMemo((): Eingabe | undefined => {
    if (!ablage.datei || !ziel) return undefined
    const bytes = auspacken(ablage.datei); return bytes ? nimm([{ name: ablage.datei.name, bytes }], ziel) : { art: 'nein', name: ablage.datei.name, grund: 'Die gemerkte Datei ist beschädigt. Bitte neu hineinziehen.' }
  }, [ablage.datei, ziel])
  const marke = ziel ? kennung(ablage.src, ziel.target.chip ?? '', ziel.takt.hz) : ''
  const gebaut = useMemo((): Eingabe | undefined => { const b = ablage.bau && ziel ? auspacken(ablage.bau) : undefined; return b ? nimm([{ name: ablage.bau!.name, bytes: b }], ziel!) : undefined }, [ablage.bau, ziel])

  // ---------- arduino-cli ----------
  const [stand, setStand] = useState<ArduinoStand | null | undefined>(), [laeuft, setLaeuft] = useState(false), [bauFehler, setBauFehler] = useState<string[]>([])
  const da = !!arduinoCli, lauf = useRef(0)
  useEffect(() => { if (ablage.nutze === 'arduino' && stand === undefined && arduinoCli) void arduinoCli.stand(ziel?.target.chip).then(setStand, () => setStand(null)) }, [ablage.nutze, stand, ziel?.target.chip])
  const chip = ziel?.target.chip
  useEffect(() => { setStand(undefined) }, [chip])
  const bauen = useCallback(() => {
    if (!arduinoCli || !ziel || !chip || laeuft) return
    const n = ++lauf.current, src = ablage.src, k = kennung(src, chip, ziel.takt.hz); setLaeuft(true); setBauFehler([])
    arduinoCli.uebersetze({ src, chip, takt: ziel.takt.hz }).then(r => {
      if (n !== lauf.current) return
      if (r.ok && r.hex) setAblage(a => ({ ...a, on: true, bau: { ...packe('sketch.hex', r.hex!), kennung: k, womit: r.womit } })); else setBauFehler(r.fehler.map(f => mitOrt(f, src)))
    }, e => { if (n === lauf.current) setBauFehler([(e as Error).message]) }).finally(() => { if (n === lauf.current) setLaeuft(false) })
  }, [ablage.src, ziel, chip, laeuft])
  const abbrechen = useCallback(() => { void arduinoCli?.abbrechen() }, [])
  const frisch = !!ablage.bau && ablage.bau.kennung === marke

  // ---------- Was läuft ----------
  let bereit: Programm | undefined, fehler: string[] = [], hinweise: string[] = [], womit = ''
  if (ablage.nutze === 'datei' && fertig) {
    if (fertig.art === 'programm') { bereit = fertig.programm; hinweise = fertig.hinweise; womit = kernName(fertig.programm) } else if (fertig.art === 'nein') fehler = [fertig.grund]
  } else if (ablage.nutze === 'arduino') {
    womit = 'AVR-Emulation, taktgenau'
    if (frisch && gebaut?.art === 'programm') { bereit = gebaut.programm; hinweise = gebaut.hinweise } else fehler = bauFehler
  } else if (quelle) {
    womit = 'eingebauter Übersetzer'; fehler = quelle.errors.map(x => mitOrt(x, ablage.src)); hinweise = quelle.warnings.map(x => mitOrt(x, ablage.src))
    if (!quelle.errors.length) bereit = ablage.src
  }
  // Gleicher Inhalt, gleiches Objekt: Sonst begänne die laufende Aufnahme bei jedem Zeichnen von vorn
  const halt = useRef<Programm | undefined>(undefined); if (halt.current !== bereit) halt.current = bereit
  const programm = ablage.on ? halt.current : undefined

  const annehmen = useCallback((d: Datei[]): string => {
    if (!ziel) { const t = 'Auf der Platine ist kein Controller erkannt, für den eine Firmware gelten könnte.'; setMeldung(t); return t }
    const e = nimm(d, ziel)
    if (e.art === 'nein') { setMeldung(e.grund); return e.grund }
    if (e.art === 'quelltext') { setMeldung(e.hinweise.join(' '), false); setAblage(a => ({ ...a, src: e.src, name: e.name, on: true, nutze: a.nutze === 'arduino' ? 'arduino' : 'quelltext' })); return '' }
    // Die Datei selbst merken, nicht das Ergebnis: Ein anderer Takt oder Controller rechnet sie neu
    setMeldung(''); setAblage(a => ({ ...a, datei: packe(e.name, e.bytes), on: true, nutze: 'datei' })); return ''
  }, [ziel])
  const setze = useCallback((p: Partial<Ablage>) => setAblage(a => ({ ...a, ...p })), [])
  const lade = useCallback((t: string | undefined) => { lauf.current++; setLaeuft(false); setBauFehler([]); setMeldung(''); setAblage(liesAblage(t)) }, [])
  const { text, ohne } = useMemo(() => schreibeAblage(ablage), [ablage])
  if (ohne) hinweise = [...hinweise, `„${ohne}" ist zu groß zum Merken. Nach dem Schließen der Platine bitte neu öffnen.`]
  const grund = stand === undefined ? '' : stand === null ? 'Auf diesem Rechner ist keine Arduino-Umgebung (arduino-cli) gefunden.' : stand.grund
  return { ablage, setze, lade, text: useCallback(() => text, [text]), alle, teil, ziel, quelle, fertig, fehler, hinweise, bereit, programm, womit, annehmen, gesagt, melde: setMeldung, arduino: { da, stand, grund, laeuft, frisch, bauen, abbrechen } }
}
