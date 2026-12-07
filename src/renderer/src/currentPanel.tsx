import { useMemo } from 'react'
import type { Board } from '@core/model'
import { currentGrid, estimateCurrentSeconds, type CurrentResult, type CurrentSettings, type CurrentTerminal } from '@core/current/solver'
import { railVoltage } from '@core/parts/resolve'
import { fmt, refSort } from './util'

export interface NetPad { ref: string; pad: string; value: string }

/** Netze mit mindestens zwei Anschlüssen, Versorgungsnetze zuerst. */
export function netList(board: Board): { name: string; pads: NetPad[]; power: boolean }[] {
  const m = new Map<number, NetPad[]>()
  for (const f of board.footprints) for (const p of f.pads) {
    if (!p.net || !f.ref || !p.num) continue
    const l = m.get(p.net) ?? []
    if (!l.some(q => q.ref === f.ref && q.pad === p.num)) l.push({ ref: f.ref, pad: p.num, value: f.value })
    m.set(p.net, l)
  }
  return [...m].filter(([, p]) => p.length >= 2).map(([n, pads]) => ({ name: board.nets[n], pads: pads.sort((a, b) => refSort(a.ref, b.ref) || refSort(a.pad, b.pad)), power: railVoltage(board.nets[n]) !== undefined || /^(V|OUT|MOT|PWR|BAT|\+)/i.test(board.nets[n]) }))
    .sort((a, b) => Number(b.power) - Number(a.power) || b.pads.length - a.pads.length)
}

/** Vorbelegung: die wahrscheinlichste Einspeisung als Quelle. */
export function defaultTerminals(pads: NetPad[]): CurrentTerminal[] {
  const prio = (r: string) => { const p = (r.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase(); const i = ['PS', 'BT', 'J', 'X', 'CN', 'P', 'MOD', 'VR', 'F', 'U', 'Q'].indexOf(p); return i < 0 ? 99 : i }
  const src = [...pads].sort((a, b) => prio(a.ref) - prio(b.ref))[0]
  return src && prio(src.ref) < 99 ? [{ ref: src.ref, pad: src.pad, role: 'source', current: 0 }] : []
}

const jStatus = (j: number) => j >= 200 ? { cls: 'error', text: 'sehr hoch' } : j >= 100 ? { cls: 'warn', text: 'hoch' } : j >= 40 ? { cls: 'info', text: 'erhöht' } : { cls: 'ok', text: 'unkritisch' }

export function CurrentPanel({ board, net, setNet, terminals, setTerminals, settings, setSettings, result, progress, run, mode, setMode, flow, setFlow, joule, setJoule, nsCal }: {
  board: Board; net: string; setNet: (n: string) => void
  terminals: CurrentTerminal[]; setTerminals: (t: CurrentTerminal[]) => void
  settings: CurrentSettings; setSettings: (s: CurrentSettings) => void
  result: CurrentResult | null; progress: number | null; run: () => void
  mode: 'j' | 'v'; setMode: (m: 'j' | 'v') => void; flow: boolean; setFlow: (f: boolean) => void
  joule: boolean; setJoule: (j: boolean) => void; nsCal?: number
}) {
  const nets = useMemo(() => netList(board), [board])
  const cur = nets.find(n => n.name === net)
  const role = (p: NetPad) => terminals.find(t => t.ref === p.ref && t.pad === p.pad)
  const set = (p: NetPad, r: 'source' | 'load' | null, current?: number) => {
    const rest = terminals.filter(t => !(t.ref === p.ref && t.pad === p.pad))
    setTerminals(r ? [...rest, { ref: p.ref, pad: p.pad, role: r, current: r === 'load' ? current ?? role(p)?.current ?? 1 : 0 }] : rest)
  }
  const grid = useMemo(() => cur ? currentGrid(board, board.nets.indexOf(net), settings.maxCells) : undefined, [board, net, cur, settings.maxCells])
  const est = grid ? estimateCurrentSeconds(grid.cells, grid.nx, grid.ny, nsCal) : 0
  const nSrc = terminals.filter(t => t.role === 'source').length, loads = terminals.filter(t => t.role === 'load' && t.current > 0)
  const total = loads.reduce((s, t) => s + t.current, 0)
  const ready = nSrc > 0 && loads.length > 0
  const mine = result && result.net === net ? result : null
  const st = mine ? jStatus(mine.maxJ) : null

  return (
    <>
      <h2>Netz</h2>
      <select className="wideSel" value={net} onChange={e => setNet(e.target.value)}>
        <option value="">Netz wählen …</option>
        {nets.map(n => <option key={n.name} value={n.name}>{n.name} · {n.pads.length} Anschlüsse{n.power ? ' · Versorgung' : ''}</option>)}
      </select>
      {!cur && <p className="hint">Wähle das Netz, dessen Stromfluss du sehen willst – zum Beispiel die Versorgung oder einen Lastausgang. Danach legst du fest, wo der Strom eingespeist und wo er entnommen wird.</p>}

      {cur && (
        <>
          <h2>Anschlüsse <small>Σ {fmt(total, 2)} A</small></h2>
          <p className="hint">Quelle = hier kommt der Strom her (Netzteil, Stecker, Regler). Last = hier fließt er ab, mit dem jeweiligen Strom.</p>
          <div className="list terms">
            {cur.pads.map(p => { const r = role(p); return (
              <div key={p.ref + '.' + p.pad} className="item">
                <b>{p.ref}.{p.pad}</b><span>{p.value}</span>
                <div className="termctl">
                  <div className="seg small">
                    <button className={r?.role === 'source' ? 'on' : ''} onClick={() => set(p, r?.role === 'source' ? null : 'source')}>Quelle</button>
                    <button className={r?.role === 'load' ? 'on' : ''} onClick={() => set(p, r?.role === 'load' ? null : 'load')}>Last</button>
                  </div>
                  {r?.role === 'load' && <div className="num"><input type="number" min={0} step={0.1} value={r.current} onChange={e => set(p, 'load', Math.max(0, +e.target.value))} /><em>A</em></div>}
                </div>
              </div>) })}
          </div>
          <button className="link" onClick={() => setTerminals([...terminals.filter(t => t.role === 'source'), ...cur.pads.filter(p => role(p)?.role !== 'source').map(p => ({ ref: p.ref, pad: p.pad, role: 'load' as const, current: role(p)?.current || 1 }))])}>Alle übrigen als Last mit je 1 A</button>

          <div className="two">
            <div className="field"><span>Genauigkeit</span>
              <div className="seg">
                <button className={settings.maxCells <= 70000 ? 'on' : ''} onClick={() => setSettings({ ...settings, maxCells: 70000 })}>normal</button>
                <button className={settings.maxCells > 70000 ? 'on' : ''} onClick={() => setSettings({ ...settings, maxCells: 280000 })}>fein</button>
              </div>
            </div>
            <label className="field"><span>Kupfertemperatur</span><div className="num"><input type="number" value={settings.copperTemp} onChange={e => setSettings({ ...settings, copperTemp: +e.target.value })} /><em>°C</em></div></label>
          </div>

          <button className="primary run" disabled={progress !== null || !ready} onClick={run}>
            {progress !== null ? `Berechne … ${Math.round(progress * 100)} %` : !nSrc ? 'Erst eine Quelle wählen' : !loads.length ? 'Erst eine Last mit Strom wählen' : 'Stromfluss berechnen'}
          </button>
          {progress !== null && <div className="progress"><i style={{ width: `${progress * 100}%` }} /></div>}
          {grid && progress === null && <p className="hint">Geschätzte Rechenzeit: {est < 1.5 ? 'unter 2 Sekunden' : est < 90 ? `ca. ${Math.round(est)} Sekunden` : `ca. ${Math.round(est / 60)} Minuten`} · rund {grid.cells.toLocaleString('de-DE')} Zellen bei {fmt(grid.dx * 1000, 0)} µm Raster · {grid.layers.length} Lage(n). Gerechnet wird lokal auf diesem Rechner.</p>}
        </>
      )}

      {mine && st && (
        <>
          <h2>Ergebnis <small>{mine.cells.toLocaleString('de-DE')} Zellen · {mine.iterations} Schritte · {fmt(mine.ms / 1000)} s</small></h2>
          <div className="cards">
            <div className="stat"><b>{mine.maxDrop >= 0.1 ? `${fmt(mine.maxDrop, 2)} V` : `${fmt(mine.maxDrop * 1000, 0)} mV`}</b><span>größter Spannungsabfall</span></div>
            <div className="stat"><b>{mine.power >= 0.1 ? `${fmt(mine.power, 2)} W` : `${fmt(mine.power * 1000, 0)} mW`}</b><span>Verlust im Kupfer</span></div>
            <div className={`stat ${st.cls}`}><b>{fmt(mine.maxJ, 0)}</b><span>A/mm² an der Engstelle ({st.text})</span></div>
          </div>
          <div className="field"><span>Anzeige</span>
            <div className="seg">
              <button className={mode === 'j' ? 'on' : ''} onClick={() => setMode('j')}>Stromdichte</button>
              <button className={mode === 'v' ? 'on' : ''} onClick={() => setMode('v')}>Spannungsabfall</button>
            </div>
          </div>
          <label className="check line"><input type="checkbox" checked={flow} onChange={e => setFlow(e.target.checked)} />Stromfluss animieren</label>
          <label className="check line"><input type="checkbox" checked={joule} onChange={e => setJoule(e.target.checked)} />Erwärmung der Leiterbahnen in die Thermik einrechnen</label>
          <table className="tbl">
            <thead><tr><th>Last</th><th>Strom</th><th>Abfall</th><th>Widerstand</th></tr></thead>
            <tbody>{mine.loads.map(l => (
              <tr key={l.ref + l.pad}><td><b>{l.ref}.{l.pad}</b></td><td>{fmt(l.current, 2)} A</td>
                {l.connected ? <><td>{fmt(l.drop * 1000, 0)} mV</td><td>{fmt(l.resistance * 1000, 1)} mΩ</td></> : <td colSpan={2}><span className="chip error">nicht verbunden</span></td>}</tr>
            ))}</tbody>
          </table>
          {mine.warnings.map((w, i) => <div key={i} className="advice"><b>Hinweis</b>{w}</div>)}
          {mine.maxJ >= 40 && <div className="advice"><b>Engstelle auf {mine.maxJLayer === 'F.Cu' ? 'der Oberseite' : mine.maxJLayer === 'B.Cu' ? 'der Unterseite' : mine.maxJLayer}</b>
            {fmt(mine.maxJ, 0)} A/mm² bei x = {fmt(mine.maxJAt.x)} / y = {fmt(mine.maxJAt.y)} mm (im Bild markiert). Bahn verbreitern, zweite Lage parallel nutzen oder eine Kupferfläche gießen. Ob es zu warm wird, zeigt die Thermik mit eingerechneter Leiterbahn-Erwärmung.</div>}
          <p className="hint">Gleichstrom-Rechnung im echten Kupfer aller Lagen, Vias als Hülsen mit 25 µm Wandstärke, Kupfer bei {settings.copperTemp} °C. Die Kennzahl ist das 99,5-%-Quantil; in scharfen Innenecken liegt die Stromdichte rechnerisch noch höher (Spitze {fmt(mine.peakJ, 0)} A/mm²). Bauteile sind in dieser Ansicht ausgeblendet. Gezeigt werden Ober- und Unterseite, Innenlagen rechnen mit.</p>
        </>
      )}
    </>
  )
}
