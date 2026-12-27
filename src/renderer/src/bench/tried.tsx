// „Ausprobiert“: jede Änderung am Prüfstand mit ihrer Wirkung gegen den Ausgangszustand, dazu behalten oder zurück.
import { trialText, type Effect, type Trial, type TrialResult } from '@core/review/benchState'
import { fmt } from '../util'
import { withUnit } from './plot'
import { ampText } from '@core/review/benchState'

const pct = (e: Effect) => { if (e.unit === '°C') return `${e.b >= e.a ? '+' : '−'}${fmt(Math.abs(e.b - e.a), 0)} K`; if (Math.abs(e.a) < (e.unit === 'A' ? 1e-6 : 1e-9)) return 'neu'; const p = 100 * (e.b - e.a) / Math.abs(e.a); return `${p >= 0 ? '+' : '−'}${fmt(Math.abs(p), Math.abs(p) < 10 ? 1 : 0)} %` }
const show = (v: number, u: Effect['unit']) => u === '°C' ? `${Math.round(v)} °C` : u === '%' ? `${fmt(v, v < 10 ? 1 : 0)} %` : u === 'A' ? Math.abs(v) < 1e-6 ? '0 A' : ampText(v) : withUnit(v, u, 3)
export function EffectLine({ e }: { e: Effect }) {
  return <span className="wbeff"><em title={e.what}>{e.what}</em><span>{show(e.a, e.unit)}</span><i aria-label="wird zu">→</i><b>{show(e.b, e.unit)}</b><small>{pct(e)}</small></span>
}
export function Tried({ trials, results, all, busy, keep, back, canKeep, only }: { /** Verbund: Werte und Bahnen gehören der einzelnen Platine */ only?: boolean; trials: Trial[]; results: TrialResult[]; all: Effect[]; busy: boolean; keep: (t: Trial[]) => void; back: (t: Trial[]) => void; canKeep: boolean }) {
  if (!trials.length) return null
  const lines = trials.length > 2 ? 1 : trials.length > 1 ? 2 : 3 // bei vielen Änderungen bleibt die Liste kurz
  const no = canKeep ? '' : 'Hier nicht möglich: Die Platine ist nur zur Ansicht geöffnet.'
  return (
    <section className="wbtried" aria-label="Ausprobierte Änderungen">
      <h3>Ausprobiert <small>gegen den Ausgangszustand</small></h3>
      {trials.map(t => {
        const x = trialText(t), r = results.find(q => q.id === t.id)
        return <div key={t.id} className="wbtrial">
          <div className="wbtw"><b>{x.what}</b><span>{t.from} <i aria-label="wird zu">→</i> <strong>{x.to}</strong></span></div>
          <div className="wbteff">{!r || busy && !r ? <span className="dim">rechnet …</span> : r.err ? <span className="bad" role="alert">{r.err} Diese Änderung ist in den Werten nicht enthalten.</span> : r.effects.length ? r.effects.slice(0, lines).map((e, i) => <EffectLine key={i} e={e} />) : t.kind === 'width' ? <span className="dim">{busy ? 'rechnet …' : 'Die schmalste Stelle ändert sich dadurch nicht.'}</span> : <span className="dim">Keine Wirkung im eingeschwungenen Zustand. {t.kind === 'value' && /^C/i.test(t.ref) ? 'Kondensatoren wirken beim Einschalten und bei Lastsprüngen: unten untersuchen.' : ''}</span>}</div>
          <div className="wbtb"><button className="mini" disabled={!canKeep || !!r?.err || t.kind === 'part' || only && t.kind === 'value'} onClick={() => keep([t])} title={no || (only && t.kind === 'value' ? 'Hier nur zum Rechnen: Den Wert in der Platine selbst ändern' : '') || (t.kind === 'part' ? 'Nur zum Rechnen: Das andere Bauteil im Schaltplan eintragen, den Kühlkörper unter „Strom & Wärme“ wählen' : '') || (t.kind === 'width' ? 'Schmalere Bahnen des Netzes verbreitern (mit Strg+Z rückgängig), danach die Abstände prüfen' : '') || (t.kind === 'value' ? 'In Schaltplan und Platine übernehmen (mit Strg+Z rückgängig)' : 'Als neuen Ausgangszustand im Projekt speichern (mit Strg+Z rückgängig)')}>behalten</button><button className="mini" onClick={() => back([t])} title="Diese Änderung verwerfen">zurück</button></div>
        </div>
      })}
      {trials.length > 1 && <div className="wbtrial sum"><div className="wbtw"><b>Alle zusammen</b></div><div className="wbteff">{all.length ? all.slice(0, 3).map((e, i) => <EffectLine key={i} e={e} />) : <span className="dim">Keine Wirkung im eingeschwungenen Zustand.</span>}</div>
        <div className="wbtb"><button className="mini" disabled={!canKeep || trials.every(t => t.kind === 'part' || only && t.kind === 'value')} title={no || undefined} onClick={() => keep(trials.filter(t => t.kind !== 'part' && !(only && t.kind === 'value') && !results.find(r => r.id === t.id)?.err))}>alle behalten</button><button className="mini" onClick={() => back(trials)}>alle zurück</button></div></div>}
    </section>
  )
}
