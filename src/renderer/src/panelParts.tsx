// Kleine Bausteine, die mehrere Schritte der rechten Seitenleiste teilen: Zahlenfeld, Leistungsrechner.
import { useState } from 'react'
import type { PkgInfo } from '@core/packages'
import { fmt } from './util'

export type Pkgs = Map<string, PkgInfo>

export function NumField({ label, value, unit, onChange, step = 1, min }: { label: string; value: number; unit?: string; onChange: (v: number) => void; step?: number; min?: number }) {
  return <label className="field"><span>{label}</span><div className="num"><input type="number" value={value} step={step} min={min} onChange={e => onChange(+e.target.value)} />{unit && <em>{unit}</em>}</div></label>
}

export type CalcMode = 'i2r' | 'ldo' | 'sw' | 'vf'
export interface CalcInit { mode: CalcMode; a: number; b: number; c: number; hint?: string }
export function PowerCalc({ onApply, init }: { onApply: (w: number) => void; init?: CalcInit }) {
  const [mode, setMode] = useState<CalcMode>(init?.mode ?? 'i2r')
  const [a, setA] = useState(init?.a ?? 5), [b, setB] = useState(init?.b ?? 10), [c, setC] = useState(init?.c ?? 3.3)
  // Schaltregler/Netzteil: Verlust = Ausgangsleistung · (1/η − 1)
  const p = mode === 'i2r' ? a * a * b / 1000 : mode === 'ldo' ? Math.max(0, b - c) * a : mode === 'vf' ? a * b : a * b * (100 / Math.max(1, c) - 1)
  return (
    <div className="calc">
      <div className="seg small">
        <button className={mode === 'i2r' ? 'on' : ''} onClick={() => { setMode('i2r'); setA(5); setB(10) }}>I²·R</button>
        <button className={mode === 'vf' ? 'on' : ''} onClick={() => { setMode('vf'); setA(1); setB(0.6) }}>Diode</button>
        <button className={mode === 'ldo' ? 'on' : ''} onClick={() => { setMode('ldo'); setA(0.1); setB(12); setC(3.3) }}>Linearregler</button>
        <button className={mode === 'sw' ? 'on' : ''} onClick={() => { setMode('sw'); setA(1); setB(5); setC(90) }}>Schaltregler</button>
      </div>
      <div className="calcrow">
        {mode === 'i2r' && <><NumField label="Strom" value={a} unit="A" step={0.1} onChange={setA} /><NumField label="Widerstand" value={b} unit="mΩ" step={1} onChange={setB} /></>}
        {mode === 'vf' && <><NumField label="Strom (Mittelwert)" value={a} unit="A" step={0.1} onChange={setA} /><NumField label="Flussspannung" value={b} unit="V" step={0.05} onChange={setB} /></>}
        {mode === 'ldo' && <><NumField label="Strom" value={a} unit="A" step={0.01} onChange={setA} /><NumField label="Eingang" value={b} unit="V" step={0.1} onChange={setB} /><NumField label="Ausgang" value={c} unit="V" step={0.1} onChange={setC} /></>}
        {mode === 'sw' && <><NumField label="Ausgangsstrom" value={a} unit="A" step={0.1} onChange={setA} /><NumField label="Ausgangsspannung" value={b} unit="V" step={0.1} onChange={setB} /><NumField label="Wirkungsgrad" value={c} unit="%" step={1} onChange={setC} /></>}
      </div>
      {init?.hint && mode === init.mode && <p className="hint">{init.hint}</p>}
      <button className="primary" onClick={() => onApply(Math.round(p * 1000) / 1000)}>{fmt(p, 3)} W übernehmen</button>
    </div>
  )
}
