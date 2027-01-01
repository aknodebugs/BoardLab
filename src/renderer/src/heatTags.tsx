// Wärmebild und Strombild mit Zahlen: Schilder an den wärmsten Bauteilen und je eine große Kennzahl.
import { useEffect } from 'react'
import type { ThermalResult } from '@core/thermal/solver'
import type { CurrentResult } from '@core/current/solver'
import type { Viewer } from './three/viewer'
import { tjState } from './thermalText'
import { hottestPart, tagList, worstPart } from './heatText'
import { cuName } from './three/layers'
import { fmt } from './util'
import './heatTags.css'

/** Schilder setzen, solange das Wärmebild zu sehen ist; beim Verlassen verschwinden sie wieder */
export function useHeatTags(viewer: Viewer | undefined, result: ThermalResult | null, frame: number | null, on: boolean, viewRev: number) {
  useEffect(() => { if (viewer && on && result) viewer.setTags(tagList(result, frame)) }, [viewer, result, frame, on, viewRev])
  useEffect(() => { if (viewer && on) return () => viewer.setTags([]) }, [viewer, on])
}

export type LoadCase = 'typ' | 'voll'
export const LOAD_LABEL: Record<LoadCase, string> = { typ: 'typische Last', voll: 'Volllast' }

export function HeatKey({ result, currents, heat, load, name, setLoad, known, same, missing, showAt }: {
  result: ThermalResult | null; currents: CurrentResult[]; /** Wärmebild ist zu sehen */ heat: boolean
  load: LoadCase; /** Name des Falls, wenn aus den Steckern gerechnet wird */ name?: string; setLoad(l: LoadCase): void; /** Lastfälle mit Ergebnis */ known: Record<LoadCase, boolean>
  /** Beide Lastfälle haben dieselben Eingaben */ same: boolean; /** Bauteile ohne bekannte Leistung */ missing: number
  showAt(r: CurrentResult): void
}) {
  const label = (l: LoadCase) => l === 'typ' && name || LOAD_LABEL[l]
  const hot = heat && result ? hottestPart(result) : undefined, state = hot && tjState(hot, missing), bad = heat && result ? worstPart(result) : undefined, top = currents.reduce<CurrentResult | undefined>((a, r) => !a || r.maxJ > a.maxJ ? r : a, undefined)
  const lo = hot?.basis?.lo, hi = hot?.basis?.hi
  return <div className="heatkey" role="group" aria-label="Kennzahlen">
    {(name ? known.voll : known.typ || known.voll) && <div className="seg" role="group" aria-label="Lastfall">{(['typ', 'voll'] as const).map(l => <button key={l} className={load === l ? 'on' : ''} aria-pressed={load === l} title={known[l] ? `Ergebnis bei ${l === 'typ' ? name ?? 'typischer Last' : 'Volllast'} zeigen` : l === 'voll' ? 'Volllast ist noch nicht gerechnet: Ströme und Leistungen dafür eintragen, dann rechnen' : 'Typische Last ist noch nicht gerechnet'} onClick={() => setLoad(l)}>{label(l)}{!known[l] && <small>offen</small>}</button>)}</div>}
    <div className="keys">
      {heat && result && (hot
        ? <div className="key"><b className={state!.cls === 'error' || state!.cls === 'warn' ? state!.cls : ''}>{lo !== undefined && lo > hot.tMax ? `mind. ${fmt(lo, 0)}` : fmt(hot.steadyJunction, 0)} °C</b><span>am wärmsten Bauteil ({hot.ref}), {label(load)}</span>
          <small>{lo !== undefined && hi !== undefined ? `${lo > hot.tMax ? `erwartet ${fmt(hot.steadyJunction, 0)} °C, ` : ''}zwischen ${fmt(lo, 0)} und ${fmt(hi, 0)} °C` : 'Bereich nicht bekannt'}, erlaubt {fmt(hot.tMax, 0)} °C</small>
          {bad && bad !== hot && <small className="error">{bad.ref} ist zu heiß: {fmt(bad.steadyJunction, 0)} °C, erlaubt {fmt(bad.tMax, 0)} °C</small>}
          {missing > 0 && <small className="warn">ohne {missing} {missing === 1 ? 'Bauteil' : 'Bauteile'} mit unbekannter Leistung</small>}</div>
        : <div className="key"><b>{fmt(result.steadyMax, 0)} °C</b><span>an der wärmsten Stelle der Platine, {label(load)}</span>{result.basis?.lo !== undefined && result.basis.hi !== undefined && <small>zwischen {fmt(result.basis.lo, 0)} und {fmt(result.basis.hi, 0)} °C</small>}</div>)}
      {top && <div className="key" title="Höchste Stromdichte ohne die Spitzen an einspringenden Ecken (99,5 % des Kupfers liegen darunter)"><b>{fmt(top.maxJ, top.maxJ < 10 ? 1 : 0)} A/mm²</b><span>höchste Stromdichte, {top.net.replace(/^\//, '')}</span><small>{cuName(top.maxJLayer)} · <button className="link" onClick={() => showAt(top)}>Stelle im Layout zeigen</button></small></div>}
      {!result && !top && <div className="key"><span>{label(load)}: noch nicht gerechnet.</span></div>}
    </div>
    {same && <small className="same">Beide Lastfälle haben noch dieselben Eingaben.</small>}
  </div>
}
