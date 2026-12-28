import { useEffect, useMemo, useRef, useState } from 'react'
import { HELP_GROUPS, TOPICS, searchTopics, topicById, type HelpBlock } from './topics'
import { TOURS, tourById } from './tours'
import { rich } from './rich'

/** Vermessene Markierungen der Hilfebilder (von tools/help-shots.cjs geschrieben): Bildgröße und Rechtecke je Nummer. */
interface ShotInfo { w: number; h: number; marks: Record<string, [number, number, number, number]> }
let shotCache: Promise<Record<string, ShotInfo>> | null = null
const loadShots = () => shotCache ??= fetch('help/shots.json').then(r => r.ok ? r.json() as Promise<Record<string, ShotInfo>> : {} as Record<string, ShotInfo>).catch(() => ({} as Record<string, ShotInfo>))

/** Bild mit nummerierten Rahmen und Pfeilen; die Legende darunter erklärt die Nummern. */
function Shot({ name, caption, marks }: { name: string; caption?: string; marks?: Record<number, string> }) {
  const [info, setInfo] = useState<ShotInfo | null | undefined>(undefined)
  const [broken, setBroken] = useState(false)
  useEffect(() => { loadShots().then(s => setInfo(s[name] ?? null)) }, [name])
  const ok = info && !broken
  return (
    <figure className="helpshot">
      {ok ? (
        <div className="shotbox">
          <img src={`help/${name}.jpg`} alt={caption ?? ''} onError={() => setBroken(true)} />
          <svg viewBox={`0 0 ${info.w} ${info.h}`} preserveAspectRatio="none">
            <defs><marker id={'ah-' + name} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#ffd24a" /></marker></defs>
            {Object.entries(info.marks).filter(([k]) => !marks || marks[+k]).map(([k, [x, y, w, h]]) => {
              // Nummer dorthin, wo im Bild am meisten Platz ist, Pfeil von der Nummer zum Rahmen
              const cx = x + w / 2, cy = y + h / 2, R = Math.max(14, info.w / 70), gap = R * 3.2
              const room = [['l', x], ['r', info.w - x - w], ['t', y], ['b', info.h - y - h]] as const
              const big = w > info.w * 0.5 && h > info.h * 0.5
              const side = big ? 'in' : [...room].sort((a, b) => b[1] - a[1])[0][0]
              const bx = side === 'in' ? cx : side === 'l' ? x - gap : side === 'r' ? x + w + gap : Math.min(info.w - R - 4, Math.max(R + 4, cx))
              const by = side === 'in' ? cy : side === 't' ? y - gap : side === 'b' ? y + h + gap : Math.min(info.h - R - 4, Math.max(R + 4, cy))
              const ex = side === 'l' ? x - 3 : side === 'r' ? x + w + 3 : bx, ey = side === 't' ? y - 3 : side === 'b' ? y + h + 3 : by
              return (
                <g key={k}>
                  <rect x={x - 3} y={y - 3} width={w + 6} height={h + 6} rx={6} fill="none" stroke="#ffd24a" strokeWidth={Math.max(2.5, info.w / 500)} />
                  {side !== 'in' && <line x1={bx + (ex - bx) * R / Math.hypot(ex - bx, ey - by || 1)} y1={by + (ey - by) * R / Math.hypot(ex - bx || 1, ey - by)} x2={ex} y2={ey} stroke="#ffd24a" strokeWidth={Math.max(2.5, info.w / 500)} markerEnd={`url(#ah-${name})`} />}
                  <circle cx={bx} cy={by} r={R} fill="#ffd24a" stroke="#1b1f24" strokeWidth={2} />
                  <text x={bx} y={by} textAnchor="middle" dominantBaseline="central" fontSize={R * 1.25} fontWeight={700} fill="#1b1f24">{k}</text>
                </g>
              )
            })}
          </svg>
        </div>
      ) : info !== undefined && <div className="shotmissing">Bild „{name}" fehlt – mit <code>npm run help:shots</code> erzeugen.</div>}
      {caption && <figcaption>{caption}</figcaption>}
      {marks && <ol className="shotlegend">{Object.entries(marks).map(([k, t]) => <li key={k} value={+k}><span className="num">{k}</span>{rich(t)}</li>)}</ol>}
    </figure>
  )
}

function Block({ b }: { b: HelpBlock }) {
  if ('p' in b) return <p>{rich(b.p)}</p>
  if ('h' in b) return <h3>{b.h}</h3>
  if ('steps' in b) return <ol className="helpsteps">{b.steps.map((s, i) => <li key={i}>{rich(s)}</li>)}</ol>
  if ('list' in b) return <ul>{b.list.map((s, i) => <li key={i}>{rich(s)}</li>)}</ul>
  if ('tip' in b) return <div className="helptip"><b>Tipp</b>{rich(b.tip)}</div>
  if ('warn' in b) return <div className="helpwarn"><b>Achtung</b>{rich(b.warn)}</div>
  if ('keys' in b) return <table className="helpkeys"><tbody>{b.keys.map(([k, t], i) => <tr key={i}><td>{k.split('+').map((p, j) => <span key={j}>{j > 0 && '+'}<kbd>{p}</kbd></span>)}</td><td>{rich(t)}</td></tr>)}</tbody></table>
  if ('pic' in b) return <figure className="helpshot"><div className="shotbox"><img src={`help/bild/${b.pic}`} alt={b.caption} /></div><figcaption>{b.caption}</figcaption></figure>
  return <Shot name={b.shot} caption={b.caption} marks={b.marks} />
}

/** Hilfefenster: Themen nach Gruppen links, Inhalt rechts. „tours" zeigt die Liste der Tutorials. */
export function HelpView({ topic, onTopic, onClose, startTour }: { topic: string; onTopic(id: string): void; onClose(): void; startTour(id: string): void }) {
  const [q, setQ] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const hits = useMemo(() => q.trim() ? searchTopics(q) : null, [q])
  const t = topicById(topic)
  useEffect(() => { body.current?.scrollTo(0, 0) }, [topic])
  const item = (id: string, title: string) => <button key={id} className={topic === id ? 'on' : ''} onClick={() => onTopic(id)}>{title}</button>
  return (
    <div className="helpview" role="dialog" aria-label="Hilfe" onKeyDown={e => e.stopPropagation()}>
      <div className="helpnav">
        <div className="helpnavhead"><b>Hilfe</b><button className="link" onClick={onClose} title="Schließen (Esc)">✕</button></div>
        <input className="search" placeholder="Hilfe durchsuchen …" value={q} onChange={e => setQ(e.target.value)} autoFocus />
        <button className={'helpeasy' + (topic.startsWith('easyeda') ? ' on' : '')} onClick={() => onTopic('easyeda')}><b>EasyEDA + BoardLab</b><small>So arbeiten beide zusammen</small></button>
        <div className="helplist">
          {hits ? (hits.length ? hits.map(h => item(h.id, h.title)) : <p className="muted">Nichts gefunden.</p>) : <>
            <div className="helpgroup">Tutorials</div>
            {item('tours', 'Geführte Tutorials')}
            {HELP_GROUPS.map(g => <div key={g}><div className="helpgroup">{g}</div>{TOPICS.filter(x => x.group === g).map(x => item(x.id, x.title))}</div>)}
          </>}
        </div>
      </div>
      <div className="helpbody" ref={body}>
        {topic === 'tours' ? <>
          <h2>Geführte Tutorials</h2>
          <p className="lead">Ein Tutorial läuft in der echten App: Ein heller Rahmen und ein Pfeil zeigen, wohin du klicken sollst – <b>klicken musst du selbst</b>. Danach geht es von allein zum nächsten Schritt.</p>
          <div className="tourlist">{TOURS.map(x => (
            <div key={x.id} className="tourtile">
              <b>{x.title}</b><span>{x.summary}</span>
              <small>{x.steps.length} Schritte · etwa {x.minutes} Minuten</small>
              <button className="primary" onClick={() => startTour(x.id)}>Starten</button>
            </div>))}
          </div>
        </> : t ? <>
          <div className="helpcrumb">{t.group}</div>
          <h2>{t.title}</h2>
          <p className="lead">{rich(t.summary)}</p>
          {t.tour && tourById(t.tour) && <div className="helptour"><span>Lieber zeigen lassen? Tutorial <b>„{tourById(t.tour)!.title}"</b> ({tourById(t.tour)!.minutes} Min.)</span><button className="primary" onClick={() => startTour(t.tour!)}>Tutorial starten</button></div>}
          {t.body.map((b, i) => <Block key={i} b={b} />)}
          {t.see?.length ? <div className="helpsee"><b>Siehe auch</b>{t.see.map(id => topicById(id) && <button key={id} className="link" onClick={() => onTopic(id)}>{topicById(id)!.title}</button>)}</div> : null}
        </> : <p>Thema nicht gefunden.</p>}
        <div className="helpfoot">F1 öffnet die Hilfe zu der Stelle, über der die Maus steht · Esc schließt</div>
      </div>
    </div>
  )
}
