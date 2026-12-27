// Schritt „Ansicht", Reiter „Platine": wie die Platine gefertigt wird. Jede Wahl steht in der Platine, ist ein
// Rückgängig-Schritt und erscheint in den Bestellangaben.
import { useMemo, useState, type ReactNode } from 'react'
import type { Board, Vec2 } from '@core/model'
import { boardPrice, JLC_PRICES } from '@core/export/price'
import { chooseStackup, COPPER, copperOf, FINISH_LABEL, MASK_LABEL, orderLines, orderText, ozText, setCopper, setLook, setThickness, setViaCover, silkInk, THICKNESS, viaCover, type MaskKey } from '@core/edit/look'
import { stackupChoices, stackupOf } from '@core/stackup'
import { PAIR_RUN, type PairElectrics } from '@core/current/overview'
import { BasisNote } from './basisNote'
import { rangeText } from './basisText'
import { Icon } from './icons'
import { pairView, splitPairs } from './pairsText'
import { usePairs } from './pairsJob'
import { FINISH, MASKS, type BoardStyle } from './three/paint'
import { fmt } from './util'
import './finishPanel.css'

const de = (v: number, d = 3) => String(+v.toFixed(d)).replace('.', ',')
const um = (t: number) => `${de(t * 1000, 1)} µm`
type Edit = (b: Board, o?: { view?: boolean }) => void

/** Ausschnitt der Oberfläche in den gewählten Farben: Lack, Leiterbahn darunter, freies Pad, Via, Schrift */
function Sample({ style, cover, text }: { style: BoardStyle; cover: 'covered' | 'open' | 'mixed' | 'none'; text: string }) {
  const m = MASKS[style.mask], metal = FINISH[style.finish]
  const via = (x: number, y: number, open: boolean) => <g key={x}><circle cx={x} cy={y} r={7.5} fill={open ? metal : m.cu} /><circle cx={x} cy={y} r={3.4} fill={open ? '#0b0906' : m.base} opacity={open ? 1 : .75} /></g>
  const pad = (x: number, y: number, w: number, h: number) => <g><rect x={x - 3} y={y - 3} width={w + 6} height={h + 6} rx={4} fill={m.base} opacity=".55" /><rect x={x} y={y} width={w} height={h} rx={3} fill={metal} /><rect x={x} y={y} width={w} height={h} rx={3} fill="url(#fpshine)" /></g>
  return <svg className="fpsample" viewBox="0 0 320 88" role="img" aria-label={`Muster: Lack ${m.label}, Oberfläche ${FINISH_LABEL[style.finish]}, ${text}`}>
    <defs><linearGradient id="fpshine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".5" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".22" /></linearGradient>
      <linearGradient id="fpgloss" x1="0" y1="0" x2="1" y2=".6"><stop offset="0" stopColor="#fff" stopOpacity=".12" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
    <rect width="320" height="88" fill={m.base} />
    <g stroke={m.cu} fill="none" strokeLinejoin="round" strokeLinecap="round"><path d="M46 34H118L142 58H212" strokeWidth="7" /><path d="M46 62H92L104 74H320" strokeWidth="4" /><path d="M212 58H246L262 42V0" strokeWidth="7" /><path d="M296 0V88" strokeWidth="14" /></g>
    {pad(26, 20, 34, 28)}{pad(196, 20, 34, 28)}
    {via(262, 42, cover === 'open' || cover === 'mixed')}{via(142, 58, cover === 'open')}
    <g fill="none" stroke={m.silk} strokeWidth="1.6"><path d="M18 14H70M18 54H70M186 14H240M186 54H240" /></g>
    <g fill={m.silk} fontFamily="var(--mono)" fontWeight="600"><text x="84" y="22" fontSize="14">R1</text><text x="18" y="81" fontSize="14">{text}</text></g>
    <rect width="320" height="88" fill="url(#fpgloss)" />
  </svg>
}

const Row = ({ label, sub, children }: { label: ReactNode; sub?: ReactNode; children: ReactNode }) => <div className="fprow"><span className="l">{label}{sub && <small>{sub}</small>}</span><span className="r">{children}</span></div>

function Pair({ p, board, edit, show }: { p: PairElectrics; board: Board; edit: Edit; show: (at: Vec2) => void }) {
  const v = pairView(p), own = board.pairTargets?.[p.name], [draft, setDraft] = useState<string | null>(null)
  const save = () => {
    if (draft === null) return
    const n = parseFloat(draft.replace(',', '.')), { [p.name]: old, ...rest } = board.pairTargets ?? {}
    setDraft(null)
    const next = n >= 20 && n <= 250 ? { ...rest, [p.name]: { ...old, ohm: n } } : draft.trim() ? null : rest
    if (next && next[p.name]?.ohm !== own?.ohm) edit({ ...board, pairTargets: Object.keys(next).length ? next : undefined }, { view: true })
  }
  // Ohne Ziel gibt es nichts zu beurteilen: Spanne und Hinweise in einer Zeile, der Rest auf Klick
  const note = <>{p.z && <BasisNote basis={p.z.basis} label="Spanne" value={p.z.ohm} unit="Ω" hideValue />}{v.why && <p className="hint">{v.why}</p>}</>
  return <div className="fppair">
    <div className="h">
      {p.at ? <button className="names" onClick={() => show(p.at!)} title={`${p.p} und ${p.n} im Layout zeigen`}>{p.p} / {p.n}</button> : <span className="names" title={`${p.p} / ${p.n}`}>{p.p} / {p.n}</span>}
      <span className={`chip ${v.tone}`}>{v.text}</span>
    </div>
    <div className="z">
      <b>{p.z ? `${fmt(p.z.ohm, 0)} Ω` : '– Ω'}</b>
      {p.z && p.z.share < PAIR_RUN && <i title="So viel des Wegs läuft gleichmäßig nebeneinander">auf {fmt(p.z.share * 100, 0)} %</i>}
      {v.dev !== undefined && <i className={v.tone === 'warn' ? 'bad' : ''}>{v.dev >= 0 ? '+' : '−'}{fmt(Math.abs(v.dev) * 100, 0)} %</i>}
      <label title="Zielimpedanz des Paars in Ohm, 20 bis 250. Leeren setzt sie zurück. Wird mit der Platine gespeichert.">Ziel
        <input inputMode="decimal" aria-label={`Zielimpedanz ${p.name} in Ohm`} placeholder="–" value={draft ?? (p.target ? de(p.target.ohm, 1) : '')} onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} onBlur={save}
          onKeyDown={e => { if (e.key === 'Enter') { save(); e.currentTarget.blur() } else if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } }} /> Ω{p.target && <em title={p.target.source}>± {fmt(p.target.tol * 100, 0)} %</em>}</label>
    </div>
    {p.z && !p.target ? <details className="fpwhy"><summary title="Spanne, Rechenweg und Hinweise zeigen (Eingabetaste)">{rangeText(p.z.basis, { unit: 'Ω' })}{v.why && ` · ${v.why}`}</summary><div>{note}</div></details> : note}
  </div>
}

export function FinishPanel({ board, style, onChange, go, show }: {
  board: Board; style: BoardStyle; onChange: Edit
  go: (step: 'layout') => void; show: (at: Vec2) => void
}) {
  const [note, setNote] = useState(''), [all, setAll] = useState(false), [copied, setCopied] = useState<'' | 'ok' | 'fail'>('')
  const look = board.look, ink = silkInk(style.mask), vias = useMemo(() => viaCover(board), [board.vias, board.copperLayers])
  const cover = !vias.total ? 'none' : vias.covered === vias.total ? 'covered' : vias.open === vias.total ? 'open' : 'mixed'
  const outer = copperOf(board, 'outer'), inner = copperOf(board, 'inner'), stack = stackupOf(board), choices = stackupChoices(board.copperLayers.length)
  const { pairs, busy, failed } = usePairs(board), split = useMemo(() => pairs && splitPairs(pairs), [pairs])
  const price = useMemo(() => boardPrice(board, 5), [board]), lines = useMemo(() => orderLines(board), [board])
  const W = board.bbox.maxX - board.bbox.minX, H = board.bbox.maxY - board.bbox.minY, multi = board.copperLayers.length > 2
  const jlc = stack.id.startsWith('JLC') && ((outer.mm !== undefined && Math.abs(outer.mm - 0.035) > 1e-3) || (inner.mm !== undefined && Math.abs(inner.mm - 0.0152) > 1e-3) || Math.abs(board.thickness - 1.6) > 0.05)
  const masks = Object.keys(MASK_LABEL) as MaskKey[]
  const keysMask = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0; if (!d) return
    e.preventDefault(); const k = masks[(masks.indexOf(style.mask) + d + masks.length) % masks.length]
    onChange(setLook(board, { mask: k }), { view: true }); (e.currentTarget.children[masks.indexOf(k)] as HTMLElement).focus()
  }
  const copper = (where: 'outer' | 'inner', c: typeof outer) => {
    const list = COPPER[where], v = c.mm, odd = v !== undefined && !list.some(x => Math.abs(x - v) < 1e-6)
    return <select aria-label={`Kupfer ${where === 'outer' ? 'außen' : 'innen'}`} value={v === undefined ? '' : String(v)} onChange={e => { if (+e.target.value > 0) onChange(setCopper(board, where, +e.target.value)) }}>
      {v === undefined && <option value="" disabled>{c.mixed ? 'je Lage verschieden' : 'nicht bekannt'}</option>}
      {(odd ? [v, ...list] : list).map(x => <option key={x} value={String(x)}>{um(x)}{ozText(x) && ` (${ozText(x)})`}</option>)}
    </select>
  }
  const openLines = lines.filter(l => l.open).map(l => l.name)
  return <div className="fpanel" data-help="view-board">
    <Sample style={style} cover={cover} text={`${de(board.thickness)} mm · ${outer.mm === undefined ? 'Kupfer ?' : um(outer.mm)}`} />

    <h2>Aussehen</h2>
    <div className="fpcard">
      <Row label="Lötstopplack" sub={!look?.mask && 'nicht in der Datei, gezeigt: Grün'}><b>{MASK_LABEL[style.mask]}</b></Row>
      <div className="fpsw" role="radiogroup" aria-label="Farbe des Lötstopplacks" onKeyDown={keysMask}>{masks.map(k =>
        <button key={k} role="radio" aria-checked={style.mask === k} tabIndex={style.mask === k ? 0 : -1} title={`${MASK_LABEL[k]} (Pfeiltasten wechseln)`} aria-label={MASK_LABEL[k]} style={{ background: `linear-gradient(135deg, ${MASKS[k].cu} 48%, ${MASKS[k].base} 52%)` }}
          onClick={() => { if (look?.mask !== k) onChange(setLook(board, { mask: k }), { view: true }) }} />)}</div>
      <Row label="Druckfarbe"><i className={`fpink ${ink.ink}`} aria-hidden />{ink.label}</Row>
      <p className="hint">{ink.why}</p>
    </div>

    <h2>Pads und Vias</h2>
    <div className="fpcard">
      <Row label="Oberfläche" sub={!look?.finish && 'nicht in der Datei, gezeigt: Gold'}><select aria-label="Oberfläche der Pads" value={look?.finish ?? ''} title="HASL: verzinnt, günstig, leicht wellig. ENIG: Nickel und Gold, eben, gut für feine Anschlüsse." onChange={e => onChange(setLook(board, { finish: e.target.value as 'hasl' | 'enig' }), { view: true })}>
        {!look?.finish && <option value="" disabled>bitte wählen …</option>}<option value="hasl">{FINISH_LABEL.hasl}</option><option value="enig">{FINISH_LABEL.enig}</option></select></Row>
      <Row label="Vias" sub={vias.total ? `${vias.total.toLocaleString('de-DE')} Stück${cover === 'mixed' ? `, ${vias.open + vias.half} davon offen` : ''}` : 'keine auf dieser Platine'}>
        <select aria-label="Vias abgedeckt oder offen" disabled={!vias.total} value={cover} title="Abgedeckt: Der Lack läuft über den Kupferring. Offen: Der Ring bleibt blank, etwa zum Messen oder Nachlöten." onChange={e => onChange(setViaCover(board, e.target.value === 'covered'), { view: true })}>
          {cover === 'none' && <option value="none">keine</option>}{cover === 'mixed' && <option value="mixed" disabled>gemischt</option>}<option value="covered">mit Lack abgedeckt</option><option value="open">offen</option></select></Row>
    </div>

    <h2>Aufbau</h2>
    <div className="fpcard">
      <Row label="Plattendicke"><select aria-label="Plattendicke" value={String(board.thickness)} onChange={e => { const r = setThickness(board, +e.target.value); setNote(r.note); onChange(r.board) }}>
        {[...new Set([...THICKNESS, board.thickness])].sort((a, b) => a - b).map(t => <option key={t} value={String(t)}>{de(t)} mm</option>)}</select></Row>
      <Row label="Kupfer außen">{copper('outer', outer)}</Row>
      {multi && <Row label="Kupfer innen">{copper('inner', inner)}</Row>}
      {choices.length > 1 || (multi && !!choices.length) ? <Row label="Lagenaufbau" sub={stack.assumed && (stack.note ?? 'angenommen')}><select aria-label="Lagenaufbau" value={stack.assumed ? '' : stack.id} onChange={e => { setNote(''); onChange(chooseStackup(board, e.target.value)) }}>
        {stack.assumed && <option value="" disabled>bitte wählen …</option>}{!stack.assumed && !choices.some(c => c.id === stack.id) && <option value={stack.id}>{stack.name}</option>}{choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Row> : null}
      {note && <p className="hint fpwarn" role="status">{note}</p>}
      {jlc && <p className="hint">{stack.name} gilt für 1,6 mm mit 35 µm außen und 15,2 µm innen. Mit den Werten oben sind Impedanzen nur Näherungen.</p>}
    </div>

    <h2>Differenzpaare, wie gebaut {busy && pairs && <small>rechnet …</small>}</h2>
    <div className={busy ? 'fpcard busy' : 'fpcard'} aria-busy={busy}>
      {!pairs ? <p className="hint">{failed ? 'Die Paare ließen sich nicht rechnen.' : 'Wird gerechnet …'}</p>
        : !split!.main.length ? <p className="hint">{pairs.length ? 'Kein Paar ist so verlegt, dass sich eine Impedanz rechnen lässt.' : 'Keine Differenzpaare angelegt oder am Namen erkannt (z. B. USB_P und USB_N).'}</p>
          : split!.main.slice(0, all ? undefined : 6).map(p => <Pair key={p.name + p.p} p={p} board={board} edit={onChange} show={show} />)}
      {split && (split.main.length > 6 || split.rest.length > 0) && <div className="fpmore">
        {split.main.length > 6 && <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Alle ${split.main.length} Paare zeigen`}</button>}
        {split.rest.length > 0 && <span className="hint" title={split.rest.slice(0, 30).map(p => `${p.p} / ${p.n}: ${p.why}`).join('\n')}>{split.rest.length} weitere nur am Namen erkannt, nichts zu rechnen.</span>}
      </div>}
    </div>

    <h2>Im Layout festgelegt</h2>
    <div className="fpcard">
      <Row label="Größe" sub="Umriss ändern: im Layout">{fmt(W, 2)} × {fmt(H, 2)} mm<button className="fpgo" onClick={() => go('layout')} title="Zum Layout: Umriss und Ecken ändern" aria-label="Größe im Layout ändern"><Icon name="chevR" /></button></Row>
      <Row label="Kupferlagen" sub="Lagenzahl ändern: im Layout links bei „Lagen“">{board.copperLayers.length}<button className="fpgo" onClick={() => go('layout')} title="Zum Layout: links bei „Lagen“ eine andere Zahl wählen" aria-label="Lagenzahl im Layout ändern"><Icon name="chevR" /></button></Row>
      <Row label="Leiterbahnen">{board.tracks.length.toLocaleString('de-DE')} Stücke</Row>
      <Row label="Netze">{Math.max(0, board.nets.length - 1).toLocaleString('de-DE')}</Row>
    </div>

    <h2>Preis und Bestellung</h2>
    <div className="fpcard">
      <Row label="5 Platinen" sub={`geschätzt, Stand ${JLC_PRICES.checked.split('-').reverse().join('/')}`}><b className="fpprice">≈ {fmt(price.usd, 2)} $</b></Row>
      <p className="hint">Nach der Preisliste von JLCPCB: {price.note}. Ohne Versand, Zoll und Steuern.{style.finish === 'enig' ? ' ENIG kostet mehr, der Aufpreis ist hier nicht enthalten.' : ''} Verbindlich ist nur der Preis im Bestellformular.</p>
      <div className="fporder">
        <button onClick={() => { void navigator.clipboard.writeText(orderText(board)).then(() => setCopied('ok'), () => setCopied('fail')); setTimeout(() => setCopied(''), 4000) }} title={lines.map(l => `${l.name}: ${l.value}`).join('\n')}>Bestellangaben kopieren</button>
        <span className="hint" role="status">{copied === 'ok' ? 'In der Zwischenablage.' : copied === 'fail' ? 'Kopieren ging nicht.' : openLines.length ? `Noch offen: ${openLines.join(', ')}` : 'Alle Angaben stehen fest.'}</span>
      </div>
    </div>
    <p className="hint">Jede Wahl wird mit der Platine gespeichert. Strg+Z nimmt sie zurück.</p>
  </div>
}
