// Dialog „Neue Platine entwerfen": Auftrag in eigenen Worten → der Assistent klärt die Anforderungen, plant die
// Architektur, baut Schaltplan und Platine, verlegt, bewertet sich, verbessert in Runden und legt die geprüften
// Fertigungsdaten mit Bericht ab. Rückfragen erscheinen hier als Knöpfe; alles Gebaute ist sofort in der App.
import { useEffect, useRef, useState } from 'react'
import { Modal } from './layerDialog'
import { chatApi, type EntwurfAsk, type EntwurfChoose, type EntwurfProgress } from './platform'
import { costLabel, type Suggestion } from '../../core/design/suggest'
import { failedTitle } from '../../core/quality/gateText'
import { JLC_PRICES_BUILT } from '../../core/design/prices.gen'
import { scoreBasis, withoutDependents, withRequires } from '../../assistant/entwurf'
import { Rich } from './assistantPanel'
import { errText, Latest, useOnce } from './asyncGuard'
import { recall, remember } from './store'

/** Auftrag vom Startfeld, der noch auf seinen Entwurf wartet */
const WAITING = 'boardlab:entwurfWartet'
const EXAMPLES = [
  'ESP32-Steuerung mit CAN-Bus und 2 Relais-Ausgängen, Versorgung 24 V',
  'USB-C betriebene Anzeige mit ESP32, 4 Status-LEDs und I²C-Sensor-Anschluss',
  'Motorsteuerung für 2 DC-Motoren an 9 V, mit ESP32 und WLAN',
  'RS-485 Modbus-Knoten mit ESP32 an 12 V und zwei Schaltausgängen je 2 A'
]
const fmt = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
const zeit = (s: number) => s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
const usd = (v: number) => (Math.round(Math.abs(v) * 100) / 100).toFixed(2).replace('.', ',')
/** Kosten einer Ergänzung kurz: „+0,17 $" oder Richtwert „≈ 1,00–3,00 $" */
const costShort = (s: Suggestion) => (s.kind === 'hint' && s.cost.perBoardHi !== 0 ? '≈ ' : '') + costLabel(s.cost)

/** Mitdenken: vorgeschlagene Ergänzungen zum Anhaken – je mit Begründung, Mehrwert, „wann weglassen" und Mehrkosten. */
function ChoosePanel({ question, choose, onAnswer }: { question: string; choose: EntwurfChoose; onAnswer: (a: string) => void }) {
  const items = choose.items
  // Abhängigkeiten (z. B. Vorverstärker braucht den Signaleingang): Anhaken nimmt die Voraussetzungen mit, Abwählen alles,
  // was darauf aufbaut – die Kosten der abhängigen sind nur ihr Zuwachs, so stimmt die Summe der angehakten
  const closed = (ids: Iterable<string>) => new Set(withRequires(ids, items))
  const recommended = () => closed(items.filter(s => s.recommended).map(s => s.id))
  const [on, setOn] = useState<Set<string>>(recommended)
  const [other, setOther] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const needs = (s: Suggestion) => ((s as { requires?: string[] }).requires ?? []).map(id => items.find(x => x.id === id)?.title).filter((t): t is string => !!t)
  const toggle = (id: string) => setOn(prev => prev.has(id) ? new Set(withoutDependents(prev, id, items)) : closed([...prev, id]))
  const groups = [...new Set(items.map(s => s.group))]
  const sel = items.filter(s => on.has(s.id)), built = sel.filter(s => s.kind !== 'hint'), hints = sel.filter(s => s.kind === 'hint')
  const per = built.reduce((x, s) => x + s.cost.perBoard, 0), one = built.reduce((x, s) => x + s.cost.oneTime, 0)
  const hlo = hints.reduce((x, s) => x + s.cost.perBoard, 0), hhi = hints.reduce((x, s) => x + (s.cost.perBoardHi ?? s.cost.perBoard), 0)
  const askedOnly = items.filter(s => s.asked).map(s => s.id), asked = [...closed(askedOnly)]
  const send = (pick: Iterable<string>) => onAnswer(JSON.stringify({ pick: [...closed(pick)], other: other.trim() }))
  return <div className="echoose" data-help="assistant-mitdenken">
    <b className="echq">{question}</b>
    <div className="hint small">Vorschläge passend zu deinem Auftrag. Mehrkosten je Platine aus den JLC-Preisen der Bauteile (Stand {JLC_PRICES_BUILT}, ohne Leiterplatte), bei {choose.qty} Stück. Einträge „ohne Baustein" baut der Entwurf noch nicht – sie landen als Merkpunkt im Bericht.</div>
    {groups.map(g => <div key={g} className="echg"><h4>{g}</h4>
      {items.filter(s => s.group === g).map(s => <div key={s.id} className={'echi' + (on.has(s.id) ? ' on' : '')}>
        <label>
          <input type="checkbox" checked={on.has(s.id)} onChange={() => toggle(s.id)} />
          <span className="echt">{s.title}
            {s.asked ? <em className="etag you">von dir gewünscht</em> : s.recommended ? <em className="etag rec">empfohlen</em> : null}
            {s.by === 'modell' && <em className="etag ai">Sprachmodell</em>}
            {s.kind === 'hint' && <em className="etag hint">ohne Baustein</em>}
          </span>
          <span className="echc" title={s.cost.detail}>{costShort(s)}{s.kind !== 'hint' && s.cost.oneTime > 0 && <small> + {usd(s.cost.oneTime)} $ einmalig</small>}</span>
        </label>
        <div className="echw">{s.why}</div>
        <button className="link echmore" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'weniger' : 'Mehrwert, wann weglassen, Kosten'}</button>
        {open === s.id && <div className="echd">
          <div><b>Bringt:</b> {s.value}</div>
          <div><b>Weglassen, wenn:</b> {s.skip}</div>
          {needs(s).length > 0 && <div><b>Braucht:</b> {needs(s).join(', ')} – wird mit angehakt, die Kosten oben sind nur der Zuwachs.</div>}
          <div><b>Kosten:</b> {costShort(s)}{/\$$/.test(costShort(s)) ? ' je Platine' : ''}{s.cost.oneTime > 0 ? `, einmalig ${usd(s.cost.oneTime)} $` : ''} · {s.cost.detail}{s.cost.area > 0 ? ` · etwa ${s.cost.area} mm² Platz` : ''}{s.cost.estimated ? ' · teils geschätzt' : ''}</div>
        </div>}
      </div>)}
    </div>)}
    {choose.ideas.length > 0 && <div className="echideas"><b>Weitere Ideen des Sprachmodells (ungeprüft)</b>{choose.ideas.map(i => <div key={i}>• {i}</div>)}</div>}
    <div className="aaskfree"><input value={other} placeholder="Sonstiges – z. B. „noch zwei Taster“ oder „ohne Status-LED“ …" onChange={e => setOther(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') send(on) }} /></div>
    <div className="echsum">
      <span><b>{built.length}</b> eingebaut{hints.length ? <>, <b>{hints.length}</b> vorgemerkt</> : null}</span>
      <span>je Platine <b>{per < 0 ? '−' : '+'}{usd(per)} $</b>{hints.length ? <> (+ Richtwert {usd(hlo)}–{usd(hhi)} $)</> : null}</span>
      <span>bei {choose.qty} Stück <b>{usd(per * choose.qty + one)} $</b>{one ? <> inkl. {usd(one)} $ Rüstgebühr</> : null}</span>
    </div>
    <div className="aaskopts">
      <button className="primary" onClick={() => send(on)}>Übernehmen</button>
      <button onClick={() => send(asked)}>{askedOnly.length ? 'Nur Gewünschtes' : 'Ohne Ergänzungen'}</button>
      <button onClick={() => setOn(recommended())}>Empfehlung wiederherstellen</button>
    </div>
  </div>
}

/** Rückfrage: warum sie zählt, je Antwort die Folge, der Vorschlag vorn; vor dem Bau die Annahmen zum Bestätigen */
function AskPanel({ ask, onAnswer }: { ask: EntwurfAsk; onAnswer(a: string): void }) {
  const [free, setFree] = useState(''), hint = ask.suggest || /\(Vorschlag: (.+)\)$/.exec(ask.question)?.[1] || '', plan = ask.plan
  // Die Karte steht unter dem Verlauf: in kleinen Fenstern hinrollen, sonst sieht man die Frage nicht
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { card.current?.scrollIntoView({ block: 'nearest' }) }, [])
  const explained = ask.options.some((_, i) => ask.effects?.[i])
  return <div className="aask" ref={card}>
    <b>{ask.question.replace(/ \(Vorschlag: .+\)$/, '')}</b>
    {ask.why && <span className="askwhy">{ask.why}</span>}
    {plan && <div className="askplan">
      {plan.warnings.length > 0 && <><h4>Bitte beachten</h4><ul className="warn">{plan.warnings.map(x => <li key={x}>{x}</li>)}</ul></>}
      {plan.open.length > 0 && <><h4>Wird nicht umgesetzt</h4><ul className="warn">{plan.open.map(x => <li key={x}>{x}</li>)}</ul></>}
      {plan.assumptions.length > 0 && <><h4>Das nehme ich an</h4><ul>{plan.assumptions.map(x => <li key={x}>{x}</li>)}</ul><p>Stimmt etwas nicht, unten eintragen, was anders sein soll. „So bauen“ bestätigt die Annahmen.</p></>}
    </div>}
    <div className={explained ? 'aaskopts explained' : 'aaskopts'}>{ask.options.map((o, i) => <button key={o} className={o === hint || plan && i === 0 ? 'primary' : ''} onClick={() => onAnswer(o)}><span>{o}{o === hint && <em>Vorschlag</em>}</span>{ask.effects?.[i] && <small>{ask.effects[i]}</small>}</button>)}</div>
    <div className="aaskfree"><input autoFocus={!plan} value={free} aria-label="Eigene Antwort" placeholder={plan ? 'Etwas ändern, z. B. „ohne Status-LED“ …' : 'Oder eigene Antwort …'} onChange={e => setFree(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && free.trim()) onAnswer(free.trim()) }} /><button disabled={!free.trim()} onClick={() => onAnswer(free.trim())}>{plan ? 'Ändern' : 'Antworten'}</button></div>
  </div>
}

export function EntwurfDialog({ choice, wish, onClose: close }: { choice: string; /** Auftrag vom Startfeld */ wish?: string; /** built: In diesem Fenster ist gerade ein Entwurf fertig geworden */ onClose: (built: boolean) => void }) {
  const [text, setText] = useState(() => wish || (recall('boardlab:entwurfText') ?? ''))
  // Der Auftrag vom Startfeld steht nirgends sonst mehr: merken, bis er gestartet ist oder wieder im Feld steht – auch wenn das Fenster vorher zugeht
  useEffect(() => { if (wish) { remember('boardlab:entwurfText', wish); remember(WAITING, wish) } }, [wish])
  const fresh = useRef(false), [ready, setReady] = useState(false)
  const onClose = () => close(ready)
  const [prog, setProg] = useState<EntwurfProgress | null>(null)
  const [ask, setAsk] = useState<EntwurfAsk | null>(null)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const logRef = useRef<HTMLDivElement>(null)
  const once = useOnce(), answered = useRef('')

  useEffect(() => {
    if (!chatApi?.entwurfState) return
    // ein fertiger Entwurf, dessen Projekt nicht mehr offen ist, lässt sich nicht mehr ändern – Nachtrag entwirft dann neu
    // Kommt während der Abfrage schon ein Ereignis, ist es neuer als ihre Antwort (sonst sprang die Anzeige zurück oder zeigte eine beantwortete Frage)
    const st = new Latest()
    st.ask(chatApi.entwurfState(), (s, now) => { if (!now) return; if (wish && !s?.running) return; if (s?.running) fresh.current = true; if (s?.last) setProg(!s.running && s.last.revisable && !s.revisable ? { ...s.last, revisable: false } : s.last); if (s?.running && s.ask) setAsk(s.ask) }).catch(e => setErr('Stand des Entwurfs nicht lesbar: ' + errText(e)))
    // Ende (fertig, abgebrochen, Fehler): eine offene Rückfrage gilt nicht mehr – sonst verdeckt sie Nachtrag und „Neuer Auftrag"
    const a = chatApi.onEntwurfProgress(p => { st.event(); setProg(p); if (p.state === 'läuft') { fresh.current = true; setReady(false) } else { setAsk(null); setReady(fresh.current && p.state === 'fertig' && !!p.score) } })
    const b = chatApi.onEntwurfAsk(q => { st.event(); answered.current = ''; setAsk(q) })
    return () => { a(); b(); st.close() }
  }, [])
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }) }, [prog?.log.length, ask])
  if (!chatApi?.entwurfStart) return null

  const running = prog?.state === 'läuft'
  // Die offene Frage steht in ihrer Karte, nicht noch einmal als letzte Zeile des Verlaufs
  const last = prog?.log.at(-1), shownLog = !prog ? [] : ask && last?.kind === 'frage' && last.text === ask.question ? prog.log.slice(0, -1) : prog.log
  const who = choice === 'claude' ? 'Claude' : choice.startsWith('local:') ? choice.split(':').slice(2).join(':') : ''
  /** Zweiter Klick, solange der erste noch unterwegs ist: „Es läuft schon ein Entwurf" wäre irreführend, ein Nachtrag stünde doppelt */
  const start = (t = text) => once.run(() => launch(t))
  const launch = async (t: string) => {
    setErr(''); setAsk(null); remember('boardlab:entwurfText', t); if (recall(WAITING)?.trim() === t.trim()) remember(WAITING, '')
    try { const r = await chatApi!.entwurfStart(t.trim(), choice); if (!r.ok) setErr(r.error ?? 'Ging nicht.') } catch (e) { setErr(errText(e)) }
  }
  /** Nachtrag: während des Laufs an den Entwurf (plant ab der Architektur neu), danach als neuer Lauf mit ergänztem Auftrag */
  const sendNote = () => once.run(async () => {
    const n = note.trim(); if (!n) return
    try {
    // der getippte Nachtrag verschwindet erst, wenn er angenommen ist – sonst bleibt er zum Korrigieren stehen
    if (running && chatApi!.entwurfNote) { if (await chatApi!.entwurfNote(n)) setNote(''); else setErr('Der Entwurf läuft nicht mehr.'); return }
    // fertig: Änderung in den bestehenden Entwurf einarbeiten (Anforderungen bleiben, er denkt weiter mit)
    if (prog?.revisable && chatApi!.entwurfRevise) { setErr(''); const r = await chatApi!.entwurfRevise(n, choice); if (r.ok) setNote(''); else setErr(r.error ?? 'Ging nicht.'); return }
    setNote('')
    const t = `${(prog?.text ?? text).trim()}
Nachtrag: ${n}`
    setText(t); await launch(t)
    } catch (e) { setErr(errText(e)) }
  })
  const answer = (a: string) => {
    if (!ask || answered.current === ask.id) return
    const q = ask; answered.current = q.id; setAsk(null)
    chatApi!.entwurfAnswer(q.id, a).catch(e => { answered.current = ''; setAsk(q); setErr('Die Antwort kam nicht an: ' + errText(e)) })
  }
  const s = prog?.score, done = !!s && !running && !ask
  const verlauf = prog && <div className={shownLog.length || running && !ask ? 'elog' : 'elog empty'} ref={logRef}>
          {shownLog.map((l, i) => l.kind === 'entscheidung'
            ? <details key={i} className="edec"><summary>{l.text.split('\n')[0].replace(/\*\*/g, '')}</summary><Rich text={l.text.split('\n').slice(1).join('\n')} /></details>
            : <div key={i} className={'eline ' + l.kind}>{l.text}</div>)}
          {running && !ask && <div className="abusy"><span /><span /><span />arbeitet … {zeit(prog.seconds)}</div>}
        </div>
  // Auftragserfüllung (kommt mit dem Fortschritt aus dem Entwurf): was vom Auftrag umgesetzt ist – die Punkte bewerten nur das Layout
  const cov = prog?.coverage
  /**
   * Lauf verwerfen und das Auftragsfeld zeigen – ein neuer Auftrag läuft nie als Änderung am alten. Nach einem fertigen
   * Entwurf ist das Feld leer; nach Abbruch oder Fehler steht der Auftrag wieder darin (ändern oder unverändert neu starten).
   */
  const newOrder = () => { setReady(false); setText(recall(WAITING) || (prog && prog.state !== 'fertig' ? prog.text ?? text : '')); if (recall(WAITING)) { remember('boardlab:entwurfText', recall(WAITING)!); remember(WAITING, '') } setProg(null); setAsk(null); setNote(''); setErr('') }
  /** abgebrochener oder fehlgeschlagener Lauf: derselbe Auftrag noch einmal, ohne Abtippen und ohne „Nachtrag" */
  const again = !running && !ask && !!prog && prog.state !== 'fertig' && !prog.revisable && !!prog.text?.trim()

  return <Modal onClose={onClose}>
    <div className="dlg wide entwurfdlg" data-help="assistant-entwurf" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <h2>Neue Platine entwerfen</h2>
      {!prog ? <>
        <div className="hint">Beschreib in eigenen Worten, was die Platine können soll. Der Assistent klärt offene Punkte mit dir und plant die Architektur aus geprüften Teilschaltungen. Danach baut er Schaltplan und Platine, verlegt, bewertet sich selbst, verbessert in Runden und legt am Ende die geprüften Fertigungsdaten mit Bericht ab. <b>Bestellt wird nichts.</b></div>
        <div className="wadd">
          <textarea value={text} rows={3} placeholder="z. B. „ESP32 mit CAN und 2 Relais, 24 V Versorgung“" onChange={e => setText(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) void start() }} />
        </div>
        <div className="eexamples">{EXAMPLES.map(x => <button key={x} className="link" onClick={() => setText(x)}>{x}</button>)}</div>
        <div className="hint small">{who ? <>Den Auftrag liest <b>{who}</b>, Schaltung, Platzierung, Verlegen und Bewertung macht geprüfter BoardLab-Code.</> : <>Ohne Sprachmodell liest BoardLab den Auftrag nach Stichworten und fragt mehr nach.</>} Das geöffnete Projekt wird ersetzt (mit Strg+Z zurückholbar).</div>
        {err && <div className="anote err">{err}</div>}
      </> : null}

      {prog && <>
        {running && !!recall(WAITING) && prog.text?.trim() !== recall(WAITING)!.trim() && <div className="anote">Es läuft noch ein anderer Entwurf. Dein neuer Auftrag ist gemerkt und steht danach unter <b>Neuer Auftrag …</b></div>}
        <div className="ephases">{prog.phases.map((p, i) => <div key={p.id} className={'ephase ' + p.state.replace('ä', 'ae').replace('ü', 'ue')}>
          <i>{p.state === 'fertig' ? '✓' : p.state === 'fehler' ? '!' : i + 1}</i><b>{p.title}</b>{p.detail && <span title={p.detail}>{p.detail}</span>}
        </div>)}</div>
        {/* fertig: zuerst das Ergebnis, der Verlauf auf Klick */}
        {s && <div className="escore">
          <div className={'ebig ' + (s.grade === 'bestellfertig' ? 'ok' : s.grade === 'nicht fertig' ? 'bad' : 'mid')} title="Die Layoutnote bewertet nur Anordnung und Verlegung. Das Urteil berücksichtigt auch Sperren, Auftrag und Bestellung."><strong>{s.grade[0].toUpperCase() + s.grade.slice(1)}</strong><span>Layoutnote {s.score === null ? 'nicht bewertbar' : `${fmt(s.score)} von 100`}</span></div>
          <div className="eparts">{s.parts.map(x => <div key={x.part} title={x.detail}><span>{x.part}</span><i><em style={{ width: `${Math.round(x.points / Math.max(0.01, x.max) * 100)}%` }} /></i><small>{x.points === 0 && /nicht geprüft/i.test(x.detail) ? 'ungeprüft' : `${fmt(x.points)}/${x.max}`}</small></div>)}</div>
        </div>}
        {s && scoreBasis(s) && <div className="hint">{scoreBasis(s)}</div>}
        {cov && <div className={'anote' + (cov.complete ? '' : ' err')} data-entwurf-coverage={cov.complete ? 'voll' : 'teilweise'}>
          <b>Auftrag abgedeckt: {cov.covered} von {cov.total}</b>{cov.complete ? ' – alles, was im Auftrag erkannt wurde, steckt im Plan.' : ' – nicht umgesetzt:'}
          {!cov.complete && <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{cov.open.map(x => <li key={x}>{x}</li>)}</ul>}
          <details><summary>umgesetzt ({cov.done.length})</summary><ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{cov.done.map(x => <li key={x}>{x}</li>)}</ul></details>
        </div>}
        {s && s.gates.some(g => !g.ok) && <div className="egates">{s.gates.filter(g => !g.ok).map(g => <div key={g.title}>✗ <b>{failedTitle(g.title)}</b> {g.detail}</div>)}</div>}
        {/* die Kacheln zeigen nur den Anfang; was die Bestellung aufhält, steht hier ganz */}
        {done && prog.phases.filter(x => x.state === 'fehler' && x.detail).map(x => <div key={x.id} className="anote err">{x.detail}</div>)}
        {done ? <details className="egpio"><summary>Verlauf und Entscheidungen ({shownLog.length})</summary>{verlauf}</details> : verlauf}
        {ask && !ask.choose && <AskPanel key={ask.id} ask={ask} onAnswer={answer} />}
        {ask?.choose && <ChoosePanel key={ask.id} question={ask.question} choose={ask.choose} onAnswer={answer} />}
        {!ask && (running ? !!chatApi.entwurfNote : true) && <>
          {!running && <div className="hint small" data-entwurf-mode="aenderung"><b>Änderung an diesem Entwurf</b>{prog.text ? <> („{prog.text.split('\n')[0].slice(0, 80)}{prog.text.length > 80 ? '…' : ''}“)</> : null} – hier nur eintragen, was an <i>dieser</i> Platine anders sein soll. Für eine andere Platine: <b>Neuer Auftrag</b>.</div>}
          <div className="aaskfree enote">
            <input value={note} placeholder={running ? 'Nachtrag oder Korrektur, z. B. „doch 24 V" oder „noch eine Status-LED" …' : prog?.revisable ? 'Änderung an diesem Entwurf, z. B. „noch zwei Taster", „doch 24 V", „ohne Status-LED" …' : 'Änderung an diesem Auftrag – entwirft ihn damit neu …'} onChange={e => setNote(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && note.trim()) void sendNote() }} />
            <button disabled={!note.trim()} onClick={() => void sendNote()}>{running ? 'Nachtragen' : prog?.revisable ? 'Änderung einarbeiten' : 'Neu mit Änderung'}</button>
            {!running && <button className={ready ? '' : 'primary'} title="Diesen Entwurf verlassen und eine andere Platine beschreiben" onClick={newOrder}>Neuer Auftrag …</button>}
          </div>
        </>}
        {prog.plan && prog.plan.gpio.length > 0 && <details className="egpio"><summary>GPIO-Belegung ({prog.plan.gpio.length})</summary>
          <table><tbody>{prog.plan.gpio.map(g => <tr key={g.signal}><td>{g.signal}</td><td>{g.pin}</td><td>{g.why}</td></tr>)}</tbody></table>
        </details>}
        {prog.plan?.supply && prog.plan.supply.length > 0 && <details className="egpio" data-entwurf-supply><summary>Versorgung: woher die Spannungen kommen</summary>
          {prog.plan.supply.map((t, i) => <div key={i} className="small" style={{ paddingLeft: (t.length - t.trimStart().length) * 8, margin: '3px 0' }}>{t.trim()}</div>)}
        </details>}
        {prog.rounds.length > 1 && <div className="erounds">{prog.rounds.map(r => <span key={r.n} className={r.kept ? 'kept' : ''} title={r.what}>{r.n === 0 ? 'Start' : `R${r.n}`} {r.score === null ? '–' : fmt(r.score)}{r.open ? ` · ${r.open} offen` : ''}</span>)}</div>}
        {prog.suggest && prog.suggest.picked.length > 0 && !running && <div className="echosen"><b>Mitgedacht:</b>{prog.suggest.list.filter(x => prog.suggest!.picked.includes(x.id)).map(x => <span key={x.id} title={x.why}>{x.title} <small>{costShort(x)}</small></span>)}</div>}
        {prog.assessment && <div className="eassess"><Rich text={prog.assessment} /></div>}
        {prog.message && <div className={'anote' + (prog.state === 'fehler' ? ' err' : '')}>{prog.message.replace(/^[a-z]+(?:_[a-z]+)+: /, '')}</div>}
        {err && <div className="anote err">{err}</div>}
      </>}

      <div className="dlgbtns">
        {prog?.folder && !running && <button className="left" onClick={() => void chatApi!.entwurfOpen?.()}>Ordner mit Fertigungsdaten öffnen</button>}
        {running && <button onClick={() => void chatApi!.entwurfStop()}>Abbrechen</button>}
        {again && <button data-entwurf-again title="Denselben Auftrag unverändert noch einmal starten" onClick={() => { const t = prog!.text!; setText(t); void start(t) }}>Auftrag erneut starten</button>}
        {!running && (!prog || ask === null) && !prog && <button className="primary" disabled={!text.trim()} onClick={() => void start()}>Entwerfen</button>}
        <button className={ready ? 'primary' : ''} onClick={onClose}>{running ? 'Im Hintergrund weiter' : ready ? 'Platine ansehen' : 'Schließen'}</button>
      </div>
    </div>
  </Modal>
}
