// Layout-Editor, linke Tafel „Anzeige": Lagen (sichtbar, Farbe, Rolle, Taste), Objekte als Schalter und die Lagenzahl
import type { Board } from '@core/model'
import { LAYER_CHOICES, addPlanes, suggestPlanes } from '@core/edit/layers'
import { cuLabel, layerRoles } from '../../layerDialog'
import { layerName } from '../../util'
import { P } from '../../palette'
import { layerColor } from '../geo'
import type { ShowPrefs } from '../prefs'
import { Glyph } from './glyphs'

export function Switch({ on, set, label, tip, k }: { on: boolean; set(): void; label: string; tip: string; k?: string }) {
  return <button type="button" role="switch" aria-checked={on} className="le-sw" onClick={set} title={tip + (k ? ` (${k})` : '')}><span>{label}</span>{k && <kbd>{k}</kbd>}<i /></button>
}
const OBJ: [keyof ShowPrefs, string, string, string?][] = [
  ['grid', 'Raster', 'Rasterpunkte zeigen, sobald sie weit genug auseinander liegen', 'G'],
  ['pads', 'Pads', 'Pads der Bauteile zeigen (Bohrungen bleiben immer sichtbar)'],
  ['vias', 'Vias', 'Durchkontaktierungen zeigen'],
  ['pours', 'Flächen', 'Kupferflächen und ihre Umrisse zeigen'],
  ['air', 'Luftlinien', 'Offene Verbindungen als Linien zeigen – gezählt werden sie immer'],
  ['keepouts', 'Sperrflächen', 'Bereiche zeigen, in denen etwas verboten ist, mit ihrer Bedeutung'],
  ['names', 'Netznamen', 'Netznamen und Padnummern auf Bahnen und Pads der aktiven Lage – sobald sie groß genug sind', 'H'],
  ['dim', 'Inaktive Lagen abdunkeln', 'Nur die aktive Lage kräftig zeigen, die übrigen blass', 'D']
]

export function AppearancePanel({ board, work, hidden, pickLayer, toggleVis, showOnly, show, toggle, hasNetColors, colors, setColors, commit, setMsg, setLayerDlg }: {
  board: Board; work: string; hidden: Set<string>; pickLayer(l: string): void; toggleVis(l: string): void; showOnly(l: string | null): void
  show: ShowPrefs; toggle(k: keyof ShowPrefs): void; hasNetColors: boolean; colors: boolean; setColors(on: boolean): void
  commit(b: Board): void; setMsg(s: string): void; setLayerDlg(k: number): void
}) {
  // Rolle: oben und unten stehen fest, innen sagt der Inhalt, ob die Lage Fläche oder Signal ist
  const roles = layerRoles(board, board.copperLayers), planes = board.outline[0]?.length ? suggestPlanes(board) : [], last = board.copperLayers.length - 1
  const rows = [
    ...board.copperLayers.map((l, i) => ({ l, name: layerName(l), role: i === 0 || i === last ? 'Kupfer' : `Kupfer · ${roles[i]}`, col: layerColor(board, l), key: i < 9 ? String(i + 1) : '', tip: `Leiterbahnen, Vias und Flächen auf dieser Lage (${roles[i]})` })),
    { l: 'F.SilkS', name: 'Druck oben', role: 'Beschriftung', col: P.silkT, key: '', tip: 'Bestückungsdruck oben: Klick wählt das Textwerkzeug – auf die Platine klicken und tippen' },
    { l: 'B.SilkS', name: 'Druck unten', role: 'Beschriftung', col: P.silkBLg, key: '', tip: 'Bestückungsdruck unten (wird gespiegelt, damit er von unten lesbar ist)' },
    { l: 'Edge.Cuts', name: 'Umriss', role: 'Kante', col: P.edge, key: '', tip: 'Platinenumriss: Klick öffnet die Skizze mit Abhängigkeiten und Bemaßung' }
  ]
  const off = rows.some(r => hidden.has(r.l))
  return <>
    <section className="layerbar" data-help="layout-layers" aria-label="Lagen">
      <h4>Lagen<span className="grow" /><button className="mini" onClick={() => showOnly(off ? null : work)} title={off ? 'Alle Lagen einblenden' : 'Alle anderen Kupferlagen ausblenden'}>{off ? 'Alle zeigen' : 'Nur aktive'}</button></h4>
      <div className="le-layers">{rows.map(r => {
        const on = r.l === work, vis = !hidden.has(r.l)
        return <div key={r.l} className={'lrow' + (on ? ' on' : '') + (vis ? '' : ' off')}>
          <button className="eye" aria-pressed={vis} aria-label={`${r.name} ${vis ? 'ausblenden' : 'einblenden'}`} title={vis ? on ? 'Die Arbeitslage bleibt sichtbar' : `Ausblenden${r.key ? ` (Umschalt+${r.key})` : ''}` : `Einblenden${r.key ? ` (Umschalt+${r.key})` : ''}`} disabled={vis && on} onClick={() => toggleVis(r.l)}><Glyph name={vis ? 'eye' : 'eyeoff'} /></button>
          <button className="lname" aria-current={on || undefined} title={r.tip + (r.key ? ` (Taste ${r.key})` : '')} onClick={() => pickLayer(r.l)}><i style={{ background: r.col }} /><b>{r.name}</b><small>{r.role}</small>{r.key ? <kbd>{r.key}</kbd> : <kbd className="none" />}</button>
        </div>
      })}</div>
      <div className="le-count" title="Anzahl der Kupferlagen – Klick zeigt vorher, was sich ändert"><span>Kupferlagen</span><div className="seg small">{LAYER_CHOICES.map(k => <button key={k} className={k === board.copperLayers.length ? 'on' : ''} aria-pressed={k === board.copperLayers.length} onClick={() => k !== board.copperLayers.length && setLayerDlg(k)}>{k}</button>)}</div></div>
      {planes.length > 0 && <button className="wide" title="Flächen über die ganze Platine auf den freien Innenlagen anlegen" onClick={() => { commit(addPlanes(board, planes)); setMsg(planes.map(p => `${cuLabel(p.layer)}: Fläche ${p.net}`).join(', ') + ' angelegt.') }}>+ {planes.map(p => p.net).join(' / ')}-Fläche{planes.length > 1 ? 'n' : ''} innen</button>}
    </section>
    <section data-help="layout-layers" aria-label="Objekte">
      <h4>Objekte</h4>
      <div className="le-sws">{OBJ.map(([k, label, tip, key]) => <Switch key={k} on={show[k]} set={() => toggle(k)} label={label} tip={tip} k={key} />)}
        {hasNetColors && <Switch on={colors} set={() => setColors(!colors)} label="Netzfarben" tip="Netze mit eigener Farbe (oder Farbe der Netzklasse) in dieser Farbe zeichnen statt in der Lagenfarbe" />}</div>
    </section>
  </>
}
