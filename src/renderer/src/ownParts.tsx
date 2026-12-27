// Eigene Bauteile: Schaltsymbole aus einer Pin-Tabelle und Footprints aus Maßen, gespeichert im Bibliotheksordner.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PadShape } from '@core/model'
import { PIN_TYPES, type LibFootprint, type LibSymbol } from '@core/library/kicadLib'
import { boxSymbol, dipSides, parsePinList, type PinSide, type SymSpec, type SymSpecPin } from '@core/library/symgen'
import { defaultFpSpec, fpSpecIssues, genFootprint, specPads, type FpKind, type FpSpec, type FpSpecPad } from '@core/library/fpgen'
import { FootprintSvg, SymbolSvg } from './libraryPanel'
import { deleteUser, saveUser, userLib, type UserLib } from './partSource'
import { errText, useNow, useOnce } from './asyncGuard'
import { landed, savePlan } from './ownPartsRules'

const de = (v: number) => String(+v.toFixed(4)).replace('.', ',')
/** Zahlenfeld, das bei Enter oder beim Verlassen übernimmt. */
function Num({ value, onCommit, min = -1e6 }: { value: number; onCommit(v: number): void; min?: number }) {
  return <input key={de(value)} defaultValue={de(value)} inputMode="decimal"
    onBlur={e => { const n = parseFloat(e.target.value.trim().replace(',', '.')); if (Number.isFinite(n) && n >= min) { if (n !== value) onCommit(n) } else e.target.value = de(value) }}
    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
}
const KINDS: [FpKind, string][] = [['chip', 'Zweipolig (Widerstand, Kondensator, Diode)'], ['dual', 'Zweireihig (SOIC, SOP, SOT, DIP)'], ['quad', 'Vierseitig (QFN, QFP)'], ['header', 'Stiftleiste / Reihe'], ['free', 'Freie Pad-Tabelle']]
const SIDES: [PinSide, string][] = [['L', 'links'], ['R', 'rechts'], ['T', 'oben'], ['B', 'unten']]
const SHAPES: [PadShape, string][] = [['roundrect', 'abgerundet'], ['rect', 'eckig'], ['oval', 'oval'], ['circle', 'rund']]
const newSym = (): SymSpec => ({ name: '', prefix: 'U', footprint: '', descr: '', datasheet: '', pins: dipSides([{ num: '1', name: 'VCC', type: 'power_in' }, { num: '2', name: 'IN', type: 'input' }, { num: '3', name: 'OUT', type: 'output' }, { num: '4', name: 'GND', type: 'power_in' }]) })
type Edit = { kind: 'sym'; spec: SymSpec; orig: string } | { kind: 'fp'; spec: FpSpec; orig: string }
/** Angefangenes überlebt den Wechsel zu einem anderen Katalog und zurück */
let draft: Edit | null = null

export function OwnBrowser({ head, onPreview, onPlace, onPlaceSymbol, pickFor, onPick }: {
  head: ReactNode; onPreview(lf: LibFootprint): void; onPlace?(lf: LibFootprint): void
  onPlaceSymbol?(p: { id: string; def: LibSymbol; footprint: string }): void; pickFor?: string; onPick?(id: string): void
}) {
  const [lib, setLib] = useState<UserLib | null>(null)
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState<Edit | null>(draft)
  const [dirty, setDirty] = useState(!!draft)
  const [note, setNote] = useState('')
  const [paste, setPaste] = useState('')
  const once = useOnce(), now = useNow({ edit })
  const load = () => userLib(true).then(l => { setLib(l); setErr(''); return l }).catch(e => { setErr(errText(e)); return null })
  const namesOf = (l: UserLib | null, kind: Edit['kind']) => (kind === 'sym' ? l?.symbols : l?.footprints)?.map(x => x.name) ?? []
  useEffect(() => { void load() }, [])
  useEffect(() => { draft = dirty ? edit : null }, [dirty, edit])
  const leave = () => !dirty || window.confirm(`Die Änderungen an „${edit?.spec.name.trim() || 'neues Bauteil'}“ sind nicht gespeichert. Verwerfen?`)
  const open = (e: Edit) => {
    if (!leave()) return
    setEdit(e); setDirty(false); setNote(''); setPaste('') }
  const change = (e: Edit) => { setEdit(e); setDirty(true); setNote('') }
  const replaces = edit ? savePlan(edit.spec.name, edit.orig, namesOf(lib, edit.kind)).replaces : undefined

  const save = async (): Promise<boolean> => await once.run(async () => {
    if (!edit) return false
    const spec = { ...edit.spec, name: edit.spec.name.trim() }, what = edit.kind === 'sym' ? 'Das Symbol' : 'Der Footprint'
    try {
      // gegen den Stand auf der Platte, nicht gegen die Liste von vorhin (zweites Fenster, gemeinsamer Ordner)
      const plan = savePlan(spec.name, edit.orig, namesOf(await userLib(true), edit.kind))
      if (plan.replaces && !window.confirm(`${what} „${plan.replaces}“ ist schon in deiner Bibliothek${plan.replaces === spec.name ? '' : ' (Groß- und Kleinschreibung zählt bei Dateinamen nicht)'}. Überschreiben? Der bisherige Inhalt geht dabei verloren.`)) return false
      await saveUser(edit.kind, spec, edit.orig)
      if (plan.drop) await deleteUser(edit.kind, plan.drop)
      const after = await userLib(true)
      if (!landed(spec.name, namesOf(after, edit.kind))) throw new Error(`${what} „${spec.name}“ steht nach dem Speichern nicht in der Bibliothek. Bitte noch einmal speichern.`)
      // Weitergetipptes nicht überschreiben: Es gilt als noch nicht gespeichert
      setLib(after); setErr('')
      // Bibliothek inzwischen geschlossen: Gespeichertes ist kein Entwurf mehr und fragt beim nächsten Öffnen nicht nach
      if (draft?.spec === edit.spec) draft = null
      const more = now.current?.edit?.spec !== edit.spec
      setEdit(e => e && e.kind === edit.kind && e.orig === edit.orig ? { ...e, ...(e.spec === edit.spec ? { spec } : {}), orig: spec.name } as Edit : e)
      setDirty(more); setNote(more ? 'Gespeichert – seitdem geändert.' : 'Gespeichert.'); return true
    } catch (e) { setNote(errText(e)); return false }
  }) ?? false
  const remove = async () => {
    if (!edit) return
    if (!edit.orig) { if (leave()) { setEdit(null); setDirty(false) } return }
    if (!window.confirm(`„${edit.orig}“ endgültig aus den eigenen Bauteilen löschen? ${edit.kind === 'sym' ? 'Schaltpläne, in denen es schon steht, behalten ihre Kopie.' : 'Platinen, auf denen er schon sitzt, behalten ihn. Schaltpläne, die ihn nur nennen, finden ihn dann nicht mehr.'}`)) return
    await once.run(async () => { try { await deleteUser(edit.kind, edit.orig); setEdit(null); setDirty(false); await load() } catch (e) { setNote(errText(e)) } })
  }
  const saved = async () => !dirty && !!edit?.orig || await save()

  const sym = edit?.kind === 'sym' ? edit.spec : null, fp = edit?.kind === 'fp' ? edit.spec : null
  const symDef = useMemo(() => sym ? boxSymbol(sym) : null, [sym])
  const fpGen = useMemo(() => fp ? genFootprint(fp) : null, [fp])
  const fpIssues = useMemo(() => fp ? fpSpecIssues(fp) : [], [fp])
  const symIssues = useMemo(() => {
    if (!sym) return []
    const out: string[] = [], seen = new Set<string>()
    if (!sym.name.trim()) out.push('Das Symbol braucht einen Namen.')
    if (!sym.pins.length) out.push('Das Symbol hat keine Pins.')
    for (const p of sym.pins) { if (!p.num.trim()) { out.push('Jeder Pin braucht eine Nummer – sie verbindet ihn mit dem Pad des Footprints.'); break } if (seen.has(p.num)) { out.push(`Pin-Nummer ${p.num} kommt mehrfach vor.`); break } seen.add(p.num) }
    return out
  }, [sym])
  const setPin = (i: number, p: Partial<SymSpecPin>) => sym && change({ kind: 'sym', orig: edit!.orig, spec: { ...sym, pins: sym.pins.map((x, k) => k === i ? { ...x, ...p } : x) } })
  const setSym = (p: Partial<SymSpec>) => sym && change({ kind: 'sym', orig: edit!.orig, spec: { ...sym, ...p } })
  const setFp = (p: Partial<FpSpec>) => fp && change({ kind: 'fp', orig: edit!.orig, spec: { ...fp, ...p } })
  const setPad = (i: number, p: Partial<FpSpecPad>) => fp && setFp({ pads: fp.pads.map((x, k) => k === i ? { ...x, ...p } : x) })
  const fpPadNums = (name: string) => { const id = name.startsWith('Eigene:') ? name.slice(7) : ''; const s = lib?.footprints.find(f => f.name === id); return s ? new Set(specPads(s).map(p => p.num)) : null }
  const padNums = sym ? fpPadNums(sym.footprint) : null
  const noPad = sym && padNums ? sym.pins.filter(p => !padNums.has(p.num)).map(p => p.num) : []

  return (
    <>
      <div className="libside">
        {head}
        <div className="row"><button className="primary" onClick={() => open({ kind: 'sym', spec: newSym(), orig: '' })}>Neues Symbol</button><button className="primary" onClick={() => open({ kind: 'fp', spec: defaultFpSpec('dual'), orig: '' })}>Neuer Footprint</button></div>
        <div className="libcount">{err ? <span className="errtxt">{err}</span> : lib ? `${lib.symbols.length} Symbole, ${lib.footprints.length} Footprints` : 'Lade …'}</div>
        <div className="liblist">
          {lib?.symbols.map(s => <button key={'s' + s.name} className={edit?.kind === 'sym' && edit.orig === s.name ? 'libitem on' : 'libitem'} onClick={() => open({ kind: 'sym', spec: s, orig: s.name })}>
            <b>{s.name}</b><i>Symbol · {s.pins.length} Pins{s.footprint ? ` · ${s.footprint}` : ''}</i><span>{s.descr}</span></button>)}
          {lib?.footprints.map(f => <button key={'f' + f.name} className={edit?.kind === 'fp' && edit.orig === f.name ? 'libitem on' : 'libitem'} onClick={() => open({ kind: 'fp', spec: f, orig: f.name })}>
            <b>{f.name}</b><i>Footprint · {specPads(f).length} Pads</i><span>{f.descr}</span></button>)}
        </div>
      </div>
      <div className="libdetail">
        {!edit && <div className="libempty"><h1>Eigene Bauteile</h1>
          <p>Für alles, was in keiner Bibliothek steht: Ein <b>Symbol</b> entsteht aus einer Pin-Tabelle (Nummer, Name, Typ, Seite), ein <b>Footprint</b> aus den Maßen im Datenblatt – zweipolig, zweireihig, vierseitig, als Stiftleiste oder als freie Pad-Tabelle.</p>
          <p className="hint">Gespeichert wird im Bibliotheksordner unter <code>eigene</code>. Symbole, die im Schaltplan stehen, liegen zusätzlich in der Projektdatei – ein Projekt bleibt also auch ohne diesen Ordner vollständig.</p>
          {pickFor && <div className="advice"><b>Footprint für {pickFor} wählen</b>Links einen eigenen Footprint öffnen und mit „{pickFor} zuweisen" übernehmen.</div>}</div>}

        {sym && symDef && <>
          <div className="libtitle"><h1>{sym.name || 'Neues Symbol'}</h1><span>Eigenes Symbol · {sym.pins.length} Pins</span></div>
          <div className="libcols">
            <div className="libdraw"><SymbolSvg sym={symDef} /></div>
            <div className="libinfo">
              <label className="field"><span>Name</span><input value={sym.name} onChange={e => setSym({ name: e.target.value })} placeholder="z. B. MP1584EN" /></label>
              <label className="field"><span>Bezeichner</span><input value={sym.prefix} onChange={e => setSym({ prefix: e.target.value.toUpperCase().slice(0, 4) })} placeholder="U, Q, J …" /></label>
              <label className="field"><span>Footprint</span><input value={sym.footprint} list="ownfps" onChange={e => setSym({ footprint: e.target.value.trim() })} placeholder="Eigene:Name, Bibliothek:Name oder LCSC:C1234" /></label>
              <datalist id="ownfps">{lib?.footprints.map(f => <option key={f.name} value={'Eigene:' + f.name} />)}</datalist>
              <label className="field"><span>Beschreibung</span><input value={sym.descr} onChange={e => setSym({ descr: e.target.value })} /></label>
              <label className="field"><span>Datenblatt</span><input value={sym.datasheet} onChange={e => setSym({ datasheet: e.target.value.trim() })} placeholder="https://…" /></label>
              {symIssues.length > 0 && <div className="advice err">{symIssues.map((t, i) => <div key={i}>{t}</div>)}</div>}
              {noPad.length > 0 && <div className="advice"><b>Pins ohne Pad</b>Der Footprint {sym.footprint} hat kein Pad {noPad.slice(0, 8).join(', ')}{noPad.length > 8 ? ' …' : ''}.</div>}
              <div className="row">
                <button className="primary" disabled={symIssues.length > 0 || (!dirty && !!edit!.orig)} onClick={() => void save()}>{replaces ? 'Überschreiben …' : 'Speichern'}</button>
                {onPlaceSymbol && !pickFor && <button disabled={symIssues.length > 0} onClick={async () => { if (await saved()) onPlaceSymbol({ id: 'Eigene:' + sym.name.trim(), def: boxSymbol({ ...sym, name: sym.name.trim() }), footprint: sym.footprint }) }}>In den Schaltplan setzen</button>}
                <button onClick={remove}>{edit!.orig ? 'Löschen' : 'Verwerfen'}</button>
              </div>
              {note && <div className="hint">{note}</div>}
            </div>
          </div>
          <h2>Pins<small>Die Nummer muss zur Pad-Nummer des Footprints passen</small></h2>
          <table className="tbl edittbl"><thead><tr><th>Nr.</th><th>Name</th><th>Typ</th><th>Seite</th><th /></tr></thead><tbody>
            {sym.pins.map((p, i) => <tr key={i}>
              <td><input className="narrow" value={p.num} onChange={e => setPin(i, { num: e.target.value.trim() })} /></td>
              <td><input value={p.name} onChange={e => setPin(i, { name: e.target.value })} /></td>
              <td><select value={p.type} onChange={e => setPin(i, { type: e.target.value })}>{Object.entries(PIN_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              <td><select value={p.side} onChange={e => setPin(i, { side: e.target.value as PinSide })}>{SIDES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              <td><button className="ghost" title="Pin entfernen" onClick={() => setSym({ pins: sym.pins.filter((_, k) => k !== i) })}>✕</button></td>
            </tr>)}
          </tbody></table>
          <div className="row">
            <button onClick={() => setSym({ pins: [...sym.pins, { num: String(sym.pins.reduce((m, p) => Math.max(m, parseInt(p.num) || 0), 0) + 1), name: '', type: 'passive', side: 'R' }] })}>Pin hinzufügen</button>
            <button onClick={() => setSym({ pins: dipSides([...sym.pins].sort((a, b) => a.num.localeCompare(b.num, 'de', { numeric: true }))) })} title="Erste Hälfte links von oben nach unten, zweite Hälfte rechts von unten nach oben">Wie am Gehäuse anordnen</button>
          </div>
          <h2>Pin-Liste einfügen<small>je Zeile: Nummer Name [in | out | io | pwr]</small></h2>
          <textarea className="pinpaste" rows={5} value={paste} onChange={e => setPaste(e.target.value)} placeholder={'1 VIN\n2 GND\n3 EN in\n4 SW out'} />
          <div className="row"><button disabled={!parsePinList(paste).length} onClick={() => { setSym({ pins: dipSides(parsePinList(paste)) }); setPaste('') }}>Pins durch diese Liste ersetzen</button></div>
          <p className="hint">Aus dem Datenblatt lässt sich die Pin-Tabelle meist direkt kopieren. Versorgungs-Pins (VCC, GND …) werden am Namen erkannt.</p>
        </>}

        {fp && fpGen && <>
          <div className="libtitle"><h1>{fp.name || 'Neuer Footprint'}</h1><span>Eigener Footprint · {fpGen.pads.length} Pads{fpGen.tht ? ' · Durchsteckmontage' : ''}</span></div>
          <div className="libcols">
            <div className="libdraw"><FootprintSvg fp={fpGen} /></div>
            <div className="libinfo">
              <label className="field"><span>Name</span><input value={fp.name} onChange={e => setFp({ name: e.target.value })} placeholder="z. B. SOIC-8_3.9x4.9" /></label>
              <label className="field"><span>Beschreibung</span><input value={fp.descr} onChange={e => setFp({ descr: e.target.value })} /></label>
              <label className="field"><span>Bauform</span><select value={fp.kind} onChange={e => { const k = e.target.value as FpKind; change({ kind: 'fp', orig: edit!.orig, spec: k === 'free' ? { ...fp, kind: 'free', pads: specPads(fp) } : { ...defaultFpSpec(k), name: fp.name, descr: fp.descr } }) }}>{KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              {fp.kind !== 'free' && <>
                {fp.kind !== 'chip' && <label className="field"><span>{fp.kind === 'quad' ? 'Pads gesamt' : 'Anzahl Pads'}</span><span className="pair"><Num min={1} value={fp.n} onCommit={v => setFp({ n: Math.round(v) })} />{fp.kind === 'header' && <><em>Reihen</em><Num min={1} value={fp.rows} onCommit={v => setFp({ rows: Math.round(v) })} /></>}</span></label>}
                {fp.kind !== 'chip' && <label className="field"><span>Raster</span><span className="pair"><Num min={0.1} value={fp.pitch} onCommit={v => setFp({ pitch: v })} /><em>mm</em></span></label>}
                <label className="field" title="Abstand von Pad-Mitte zu Pad-Mitte der gegenüberliegenden Reihen"><span>{fp.kind === 'header' ? 'Reihenabstand' : 'Mittenabstand der Reihen'}</span><span className="pair"><Num min={0.1} value={fp.span} onCommit={v => setFp({ span: v })} /><em>mm</em></span></label>
                <label className="field" title="Länge in Richtung vom Körper weg × Breite"><span>Pad Länge × Breite</span><span className="pair"><Num min={0.05} value={fp.padW} onCommit={v => setFp({ padW: v })} /><Num min={0.05} value={fp.padH} onCommit={v => setFp({ padH: v })} /></span></label>
                <label className="field" title="0 = SMD"><span>Bohrung</span><span className="pair"><Num min={0} value={fp.drill} onCommit={v => setFp({ drill: v })} /><em>mm, 0 = SMD</em></span></label>
                {(fp.kind === 'dual' || fp.kind === 'quad') && <label className="field" title="Wärmepad in der Mitte, 0 = keins"><span>Mittelpad</span><span className="pair"><Num min={0} value={fp.ep} onCommit={v => setFp({ ep: v })} /><em>mm, 0 = keins</em></span></label>}
              </>}
              <label className="field" title="Gehäuse ohne Anschlüsse; 0 = um die Pads herum"><span>Körper B × H</span><span className="pair"><Num min={0} value={fp.bodyW} onCommit={v => setFp({ bodyW: v })} /><Num min={0} value={fp.bodyH} onCommit={v => setFp({ bodyH: v })} /></span></label>
              {fpIssues.length > 0 && <div className="advice err">{fpIssues.map((t, i) => <div key={i}>{t}</div>)}</div>}
              <div className="row">
                <button className="primary" disabled={fpIssues.length > 0 || (!dirty && !!edit!.orig)} onClick={() => void save()}>{replaces ? 'Überschreiben …' : 'Speichern'}</button>
                {pickFor && onPick ? <button disabled={fpIssues.length > 0} onClick={async () => { if (await saved()) onPick('Eigene:' + fp.name.trim()) }}>{pickFor} zuweisen</button>
                  : onPlace && <button disabled={fpIssues.length > 0} onClick={async () => { if (await saved()) onPlace({ footprint: genFootprint({ ...fp, name: fp.name.trim() }), descr: fp.descr, tags: '' }) }}>Auf Platine platzieren</button>}
                <button disabled={fpIssues.length > 0} onClick={() => onPreview({ footprint: fpGen, descr: fp.descr, tags: '' })}>In 3D ansehen</button>
                <button onClick={remove}>{edit!.orig ? 'Löschen' : 'Verwerfen'}</button>
              </div>
              {note && <div className="hint">{note}</div>}
            </div>
          </div>
          {fp.kind === 'free' ? <>
            <h2>Pads<small>Lage der Pad-Mitte vom Bauteilmittelpunkt, x nach rechts, y nach unten, in mm</small></h2>
            <table className="tbl edittbl"><thead><tr><th>Nr.</th><th>x</th><th>y</th><th>Breite</th><th>Höhe</th><th>Form</th><th>Bohrung</th><th /></tr></thead><tbody>
              {fp.pads.map((p, i) => <tr key={i}>
                <td><input className="narrow" value={p.num} onChange={e => setPad(i, { num: e.target.value.trim() })} /></td>
                <td><Num value={p.x} onCommit={v => setPad(i, { x: v })} /></td><td><Num value={p.y} onCommit={v => setPad(i, { y: v })} /></td>
                <td><Num min={0.05} value={p.w} onCommit={v => setPad(i, { w: v })} /></td><td><Num min={0.05} value={p.h} onCommit={v => setPad(i, { h: v })} /></td>
                <td><select value={p.shape} onChange={e => setPad(i, { shape: e.target.value as PadShape })}>{SHAPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                <td><Num min={0} value={p.drill} onCommit={v => setPad(i, { drill: v })} /></td>
                <td><button className="ghost" title="Pad entfernen" onClick={() => setFp({ pads: fp.pads.filter((_, k) => k !== i) })}>✕</button></td>
              </tr>)}
            </tbody></table>
            <div className="row"><button onClick={() => { const l = fp.pads[fp.pads.length - 1]; setFp({ pads: [...fp.pads, { num: String(fp.pads.reduce((m, p) => Math.max(m, parseInt(p.num) || 0), 0) + 1), x: l ? l.x : 0, y: l ? l.y + Math.max(l.h * 2, 1) : 0, w: l?.w ?? 1, h: l?.h ?? 1, shape: l?.shape ?? 'roundrect', drill: l?.drill ?? 0 }] }) }}>Pad hinzufügen</button></div>
          </> : <p className="hint">Die Maße stehen im Datenblatt unter „Recommended Land Pattern" oder „Footprint". Pad 1 liegt links oben, gezählt wird gegen den Uhrzeigersinn. Für Sonderformen die Bauform auf „Freie Pad-Tabelle" stellen – die erzeugten Pads bleiben als Ausgangspunkt erhalten.</p>}
          <p className="hint">Erzeugt werden außerdem Körperumriss, Bestückungsdruck neben den Pads, die Markierung an Pad 1 und der Platzbedarf. Vor der Bestellung mit dem Datenblatt abgleichen.</p>
        </>}
      </div>
    </>
  )
}
