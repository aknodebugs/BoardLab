// Layout-Editor, Längen und Paare: Schnittstelle und Zielimpedanz eines Paars, erkannte und vermutete Paare, Paar von Hand
import { useMemo } from 'react'
import type { Board } from '@core/model'
import { netSpot, setDiffPair } from '@core/edit/lengths'
import { netIndexByName } from '@core/edit/netOverview'
import { acrossMagnetics, guessPairs, jackWithMagnetics } from '@core/edit/pairGuess'
import { kindOfPair, PAIR_KINDS, pairKind, type PairKindId } from '@core/edit/pairKinds'
import { pairFrom } from '@core/edit/pairMark'
import { rulesOf, type DesignRules, type DiffPair } from '@core/rules'
import type { Vec2 } from '@core/model'
import { NumIn } from '../../caseFields'

/** Eigene Zielimpedanz setzen; undefined = wieder die der Schnittstelle */
const withTarget = (b: Board, name: string, ohm: number | undefined): Board => { const { [name]: _, ...rest } = b.pairTargets ?? {}, next = ohm === undefined ? rest : { ...rest, [name]: { ..._, ohm } }; return { ...b, pairTargets: Object.keys(next).length ? next : undefined } }

export function PairKindRow({ board, pair, rules, pairs, onChange }: { board: Board; pair: DiffPair; rules: DesignRules; pairs: readonly DiffPair[]; onChange(b: Board): void }) {
  const kind = kindOfPair(pair), own = board.pairTargets?.[pair.name]?.ohm, byName = pairKind(pair.p) ?? pairKind(pair.n), across = useMemo(() => acrossMagnetics(board, pairs).get(pair.name), [board, pairs, pair.name]), jack = useMemo(() => jackWithMagnetics(board, pair), [board, pair])
  return <>
    <label className="field" title={kind?.source ?? 'Am Netznamen nicht zu erkennen. Ohne Schnittstelle gibt es keinen Zielwert.'}><span>Schnittstelle</span>
      <select style={{ minWidth: 0, width: 150, maxWidth: '100%' }} value={pair.kind ?? ''} onChange={e => { const { kind: _, ...bare } = pair; onChange({ ...board, rules: setDiffPair(rules, e.target.value ? { ...bare, kind: e.target.value } : bare, pair.name) }) }}>
        <option value="">{byName ? `${byName.label} (am Namen)` : 'nicht erkannt'}</option>{(Object.keys(PAIR_KINDS) as PairKindId[]).map(k => <option key={k} value={k}>{PAIR_KINDS[k].label}</option>)}</select></label>
    <label className="field" title="20 bis 250 Ω. Leer gilt der Wert der Schnittstelle. Geprüft wird die Impedanz im Schritt Ansicht unter „Platine“."><span>Zielimpedanz</span><span className="pair"><NumIn optional min={20} max={250} step={5} label={`Zielimpedanz ${pair.name}`} value={own} placeholder={kind ? `${kind.ohm}${kind.alt ? ` oder ${kind.alt}` : ''}` : '–'} onCommit={(v: number | undefined) => onChange(withTarget(board, pair.name, v))} /><em>Ω</em></span></label>
    {(kind || across || jack) && <div className="hint">{kind ? kind.slow ? 'Langsamer Bus: Länge und Impedanz sind auf der Platine unkritisch.' : `Schnelles Paar${kind.trust === 'richtwert' && own === undefined ? ', Zielwert ist ein Richtwert' : ''}.` : ''}{across ? ` Gehört über den Übertrager ${across.ref} zu Paar ${across.other}; die Längen zählen getrennt.` : jack ? ` Der Übertrager sitzt in der Buchse ${jack}, dahinter gibt es auf der Platine kein weiteres Paar.` : ''}</div>}
  </>
}

export function PairHints({ board, rules, suggested, selNets, onChange, focus }: { board: Board; rules: DesignRules; suggested: DiffPair[]; selNets: string[]; onChange(b: Board): void; focus(p: Vec2): void }) {
  const guesses = useMemo(() => guessPairs(board, rules), [board, rules])
  const take = (l: DiffPair[]) => onChange({ ...board, rules: l.reduce((r, p) => setDiffPair(r, p), rulesOf({ ...board, rules })) })
  const show = (p: DiffPair) => { const i = netIndexByName(board, p.p); if (i > 0) focus(netSpot(board, i)) }
  const row = (p: DiffPair, sub: string) => <div key={p.name + p.p} className="item" onClick={() => show(p)} title="Klick zeigt das Netz"><span><b>{p.p} / {p.n}</b><small>{sub}</small></span><button onClick={e => { e.stopPropagation(); take([p]) }} aria-label={`${p.p} und ${p.n} als Paar übernehmen`}>Übernehmen</button></div>
  const two = selNets.length === 2 ? pairFrom(board, selNets[0], selNets[1]) : null
  return <>
    {suggested.length > 0 && <div className="netclass"><div className="lenhead"><b>Am Namen erkannt</b><small>{suggested.length}</small></div>
      <div className="list loads">{suggested.map(p => row(p, `${kindOfPair(p)?.label ?? 'Schnittstelle unbekannt'}${kindOfPair(p) ? `, ${kindOfPair(p)!.ohm} Ω` : ''}`))}</div>
      {suggested.length > 1 && <button className="wide" onClick={() => take(suggested)}>Alle {suggested.length} übernehmen</button>}</div>}
    {guesses.length > 0 && <div className="netclass"><div className="lenhead"><b>Vermutet, bitte prüfen</b><small>{guesses.length}</small></div>
      <div className="list loads">{guesses.map(g => row(g.pair, `${g.kind.label}: ${g.why}`))}</div></div>}
    {two && <button className="wide" title="Die Netze der beiden ausgewählten Leiterbahnen als Differenzpaar eintragen" onClick={() => take([two])}>{two.p} und {two.n} als Differenzpaar eintragen</button>}
  </>
}
