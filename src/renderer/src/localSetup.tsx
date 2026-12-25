// Dialog „Lokale KI einrichten": zeigt den Rechner, empfiehlt ein passendes Modell und richtet mit einem Klick alles ein
// (Ollama installieren und starten, Modell laden, Probelauf). Danach arbeitet der Assistent offline.
import { useEffect, useState } from 'react'
import { Modal } from './layerDialog'
import { chatApi, type LocalInfo, type SetupProgress } from './platform'
import { errText, useOnce } from './asyncGuard'
import { stepBefore, stepState } from './localModels'

const FIT: Record<LocalInfo['recs'][number]['fit'], { label: string; cls: string }> = {
  gpu: { label: 'passt auf die Grafikkarte', cls: 'ok' },
  mixed: { label: 'teils im Arbeitsspeicher', cls: 'warn' },
  cpu: { label: 'nur Prozessor', cls: 'warn' },
  no: { label: 'zu groß', cls: 'bad' }
}
const STEPS: [SetupProgress['step'], string][] = [['download', 'Ollama laden'], ['install', 'Installieren'], ['start', 'Starten'], ['pull', 'Modell laden'], ['test', 'Probelauf']]
const gb = (v: number) => v.toFixed(1).replace('.', ',') + ' GB'

export function LocalSetupDialog({ onClose, onReady }: { onClose: () => void; onReady: (model: string) => void }) {
  const [info, setInfo] = useState<LocalInfo | null>(null)
  const [err, setErr] = useState('')
  const [pick, setPick] = useState('')
  const [prog, setProg] = useState<SetupProgress | null>(null)
  const [seen, setSeen] = useState<Set<SetupProgress['step']>>(new Set())
  const [busy, setBusy] = useState(false)
  /** der letzte wirkliche Schritt – geht es schief, wird er markiert */
  const [at, setAt] = useState<SetupProgress['step']>('check')
  const once = useOnce()
  const [done, setDone] = useState<{ model: string; tps?: number } | null>(null)

  useEffect(() => {
    if (!chatApi) return
    chatApi.localInfo().then(i => { setInfo(i); setPick((i.recs.find(r => r.recommended) ?? i.recs[i.recs.length - 1])?.model ?? '') }).catch(e => setErr('Der Rechner ließ sich nicht prüfen: ' + errText(e)))
    return chatApi.onLocalProgress(p => { setProg(p); setAt(a => stepBefore(a, p.step)); setSeen(s => s.has(p.step) ? s : new Set([...s, p.step])) })
  }, [])

  const have = (m: string) => !!info?.ollama.models.some(x => x === m || x === m + ':latest')
  const start = () => once.run(async () => {
    if (!chatApi || !pick) return
    setBusy(true); setErr(''); setSeen(new Set()); setAt('check'); setProg({ step: 'check', text: 'Wird vorbereitet …' })
    try {
      const r = await chatApi.localSetup(pick)
      if (r.ok) setDone({ model: pick, ...(r.tokensPerSec ? { tps: r.tokensPerSec } : {}) }); else setErr(r.error ?? 'Unbekannter Fehler')
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  })
  const close = () => { if (busy) chatApi?.localCancel().catch(() => {}); onClose() }
  const rec = info?.recs.find(r => r.model === pick)

  return <Modal onClose={close}>
    <div className="dlg wide localsetup" data-help="assistant-local" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close() }}>
      <h2>Lokale KI einrichten</h2>
      <div className="hint">Der Assistent läuft dann komplett auf diesem Rechner – ohne Internet (z. B. im Flugzeug), ohne Anmeldung und ohne Kosten. Deine Projekte verlassen den Rechner nicht.</div>

      {!info && !err && <div className="lsload"><span className="spin" /> Rechner wird geprüft …</div>}
      {info && <>
        <h3>Dein Rechner</h3>
        <div className="lshw">
          <div><b>Grafik</b>{info.hw.gpus.length ? info.hw.gpus.map(g => <span key={g.name}>{g.name}{g.integrated ? ' (im Prozessor)' : g.vramGB ? ` · ${gb(g.vramGB)}` : ''}</span>) : <span>keine erkannt</span>}</div>
          <div><b>Prozessor</b><span>{info.hw.cpu} · {info.hw.cores} Threads</span></div>
          <div><b>Arbeitsspeicher</b><span>{gb(info.hw.ramGB)}{info.hw.unified ? ' (gemeinsam mit der Grafik)' : ''}</span></div>
          {info.hw.diskFreeGB !== undefined && <div><b>Freier Platz</b><span>{gb(info.hw.diskFreeGB)}</span></div>}
          <div><b>Ollama</b><span>{info.ollama.running ? `läuft (Version ${info.ollama.version})` : info.ollama.installed ? 'installiert, läuft gerade nicht – wird gestartet' : info.ollama.canInstall ? 'noch nicht installiert – wird mit installiert' : 'bitte von ollama.com installieren'}</span></div>
        </div>

        <h3>Welches Modell?</h3>
        <div className="lsrecs">
          {info.recs.map(r => <button key={r.model} disabled={busy || r.fit === 'no'} className={'lsrec' + (pick === r.model ? ' on' : '') + (r.recommended ? ' best' : '')} onClick={() => setPick(r.model)}>
            <div className="lstop"><b>{r.title}</b>{r.recommended && <span className="lsbadge">Empfohlen</span>}{have(r.model) && <span className="lsbadge have">vorhanden</span>}</div>
            <div className="lswhy">{r.why}</div>
            <div className="lsmeta"><span className={'chip ' + FIT[r.fit].cls}>{FIT[r.fit].label}</span><span>{r.speed}</span><span>{gb(r.sizeGB)} Download</span></div>
            {r.note && <div className="lsnote">{r.note}</div>}
          </button>)}
        </div>
      </>}

      {(busy || prog) && !done && <div className="lsprog">
        <div className="lssteps">{STEPS.filter(([s]) => s !== 'download' && s !== 'install' || seen.has(s) || (info && !info.ollama.installed)).map(([s, l]) => {
          const failed = !busy && !!err, z = stepState(STEPS.map(x => x[0]), s, at, prog?.step, failed)
          return <span key={s} className={z} title={z === 'bad' ? 'Bei diesem Schritt ging es schief' : undefined}>{l}</span>
        })}</div>
        <div className="lstext">{!busy && err ? 'Abgebrochen.' : prog?.text}{prog?.detail && <small>{prog.detail}</small>}</div>
        {busy && prog?.pct !== undefined && prog.step !== 'done' && <div className="lsbar"><i style={{ width: `${Math.round(prog.pct * 100)}%` }} /></div>}
      </div>}
      {done && <div className="advice ok"><b>Fertig – die lokale KI läuft.</b>{done.model}{done.tps ? ` antwortet mit etwa ${done.tps} Token je Sekunde` : ''}. Im Chatfenster ist jetzt „Lokal" gewählt; umschalten kannst du jederzeit oben im Assistenten.</div>}
      {err && <div className="advice err" style={{ whiteSpace: 'pre-line' }}><b>Das hat nicht geklappt</b>{err}{/ollama\.com\/download/.test(err) && <div><a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download öffnen</a></div>}</div>}

      <div className="dlgbtns">
        {done ? <button className="primary" onClick={() => { onReady(done.model); onClose() }}>Loslegen</button> : <>
          <button onClick={close}>{busy ? 'Abbrechen' : 'Schließen'}</button>
          <button className="primary" disabled={!info || !pick || busy || rec?.fit === 'no' || !!rec?.note || (!info.ollama.installed && !info.ollama.canInstall)} onClick={() => void start()}>
            {busy ? 'Wird eingerichtet …' : !info ? 'Einen Moment …' : `${!info.ollama.installed ? 'Ollama + ' : ''}${rec?.title ?? pick} ${have(pick) ? 'verwenden' : `installieren (${gb(rec?.sizeGB ?? 0)})`}`}
          </button>
        </>}
      </div>
      {info && !info.ollama.installed && <div className="hint">Ollama ist ein kostenloses Programm, das KI-Modelle auf dem eigenen Rechner ausführt (ollama.com). Der Installer wird vor dem Start auf die Signatur von Ollama geprüft; Administratorrechte sind nicht nötig.</div>}
    </div>
  </Modal>
}
