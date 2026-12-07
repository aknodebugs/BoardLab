// Dialog „Modell einlernen": lässt das lokale Modell im Hintergrund einen festen Aufgabensatz lösen, probiert dabei
// Einstellungen durch und behält die beste. Zeigt Fortschritt, Restzeit und Ergebnis; das Fenster darf zu.
import { useEffect, useState } from 'react'
import { Modal } from './layerDialog'
import { chatApi, type TuneProgress, type Tuning } from './platform'

/** Dauer in Worten: „unter 1 min", „12 min", „1 h 5 min" */
export function dauer(s: number): string {
  if (s < 60) return 'unter 1 min'
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}
const num = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
const TASKS = 20, RUNS = 5 * TASKS // 5 Einstellungen × 20 Aufgaben (ohne übersprungene)

export const settingsText = (t: Tuning) => [
  t.settings.profile === 'kompakt' ? 'weniger Werkzeuge, knappe Ergebnisse' : 'alle Werkzeuge',
  t.settings.examples ? `${t.examples.length} Beispiele` : 'ohne Beispiele',
  t.settings.think ? 'denkt vorher nach' : 'ohne Nachdenken',
  t.settings.temperature === 0 ? 'ohne Zufall' : 'etwas Zufall'
].join(' · ')

export function TuneDialog({ choice, onClose }: { choice: string; onClose: () => void }) {
  const key = choice.split(':').slice(1).join(':'), name = choice.split(':').slice(2).join(':')
  const [prog, setProg] = useState<TuneProgress | null>(null)
  const [saved, setSaved] = useState<Tuning | undefined>()
  const [other, setOther] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!chatApi) return
    const load = () => chatApi!.tuneState().then(s => {
      setSaved(s.saved[key])
      const p = s.running ?? s.last
      if (p?.key === key) setProg(p); else if (s.running) setOther(s.running.model)
    })
    void load()
    return chatApi.onTuneProgress(p => { if (p.key === key) { setProg(p); if (p.state === 'fertig') void load() } })
  }, [key])

  const running = prog?.state === 'läuft'
  const start = async () => { setErr(''); const r = await chatApi!.tune(choice); if (!r.ok) setErr(r.error ?? 'Ließ sich nicht starten.') }
  const estimate = saved ? saved.seconds * RUNS : null
  const cur = prog?.results.at(-1)

  return <Modal onClose={onClose}>
    <div className="dlg wide tunedlg" data-help="assistant-tune" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <h2>Modell einlernen – {name}</h2>
      <div className="hint">BoardLab lässt das Modell {TASKS} feste Aufgaben lösen (färben, verschieben, Regeln, Prüfung, Rechnen …) – auf einer Kopie der Demo-Platine, dein Projekt bleibt unberührt. Dabei probiert es Einstellungen durch und behält, was auf <b>diesem Rechner mit diesem Modell</b> am meisten Aufgaben löst. Gelöste Aufgaben werden zu Beispielen, die das Modell später im Gespräch mitbekommt.</div>

      {!prog && saved && <div className="advice ok"><b>Schon eingelernt am {new Date(saved.at).toLocaleDateString('de-DE')}</b>
        Löst {saved.ok} von {saved.total} Aufgaben (vorher {saved.baseline.ok}), im Mittel {num(saved.seconds)} s je Aufgabe. Einstellung: {settingsText(saved)}.</div>}

      {!prog && <div className="tunefacts">
        <div><b>Dauer</b><span>{estimate ? `ca. ${dauer(estimate)} (aus dem letzten Einlernen)` : 'je nach Modell und Grafikkarte etwa 15 bis 60 Minuten – die Restzeit steht nach der ersten Aufgabe fest'}</span></div>
        <div><b>Nebenher</b><span>Du kannst weiterarbeiten; der Chat mit diesem Modell ist währenddessen langsamer.</span></div>
      </div>}

      {prog && <div className="tuneprog">
        <div className="lstext"><span>{prog.state === 'läuft' ? (prog.message ?? (prog.variant ? `Einstellung ${prog.variant}/${prog.variants}: ${prog.variantLabel} · Aufgabe ${prog.task}/${prog.tasks}: ${prog.taskTitle}` : 'Wird vorbereitet …')) : prog.message}</span>
          <small>{prog.done}/{prog.total} · {running ? (prog.eta !== null ? `noch ca. ${dauer(prog.eta)}` : 'Restzeit wird gemessen …') : dauer(prog.elapsed)}</small></div>
        <div className="lsbar"><i style={{ width: `${Math.round(prog.done / Math.max(1, prog.total) * 100)}%` }} /></div>
        {prog.results.length > 0 && <table className="tunetab"><thead><tr><th>Einstellung</th><th>gelöst</th><th>je Aufgabe</th></tr></thead><tbody>
          {prog.results.map((v, i) => <tr key={i} className={prog.best?.label === v.label ? 'best' : ''}>
            <td>{v.label}{prog.best?.label === v.label && <span className="lsbadge">beste</span>}</td>
            <td>{v.ok}/{v.tasks.length}{v.tasks.length < v.total ? ` (von ${v.total})` : ''}</td>
            <td>{v.tasks.length ? `${num(v.seconds)} s` : '–'}</td>
          </tr>)}
        </tbody></table>}
        {cur && <div className="tunetasks">{cur.tasks.map(t => <span key={t.id} className={t.ok ? 'ok' : 'bad'} title={t.ok ? `${t.title}: gelöst in ${num(t.seconds)} s (${t.calls.join(', ') || 'ohne Werkzeug'})` : `${t.title}: ${t.why ?? 'nicht gelöst'}`}>{t.ok ? '✓' : '✗'} {t.title}</span>)}</div>}
      </div>}
      {prog?.state === 'fertig' && prog.tuning && <div className="advice ok"><b>Eingelernt.</b>Im Chat gilt ab jetzt: {settingsText(prog.tuning)}. {prog.tuning.ok > prog.tuning.baseline.ok ? `${prog.tuning.ok - prog.tuning.baseline.ok} Aufgaben mehr gelöst als vorher.` : 'Mehr war mit diesem Modell nicht herauszuholen – ein größeres Modell löst mehr.'}</div>}
      {other && !running && <div className="advice"><b>Es läuft schon ein Einlernen</b>für {other}. Erst wenn das fertig ist, kann das nächste Modell beginnen.</div>}
      {err && <div className="advice err"><b>Das ging nicht</b>{err}</div>}

      <div className="dlgbtns">
        {saved && !running && <button className="link" onClick={() => void chatApi!.tuneForget(key).then(() => { setSaved(undefined); setProg(null) })} title="Gespeicherte Einstellung löschen – das Modell arbeitet wieder mit der Grundeinstellung">Zurücksetzen</button>}
        <span className="grow" />
        {running && <button onClick={() => void chatApi!.tuneStop()}>Abbrechen</button>}
        <button onClick={onClose}>{running ? 'Schließen (läuft weiter)' : 'Schließen'}</button>
        {!running && <button className="primary" disabled={!!other} onClick={() => void start()}>{saved || prog ? 'Neu einlernen' : 'Einlernen starten'}</button>}
      </div>
    </div>
  </Modal>
}
