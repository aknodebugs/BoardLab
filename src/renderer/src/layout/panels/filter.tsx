// Layout-Editor, linke Tafel „Anzeige": Auswahlfilter – was sich anklicken und mit dem Rahmen fassen lässt
import type { PickPrefs } from '../prefs'
import { Switch } from './appearance'

const KINDS: [keyof PickPrefs, string, string][] = [
  ['track', 'Leiterbahnen', 'Leiterbahnen lassen sich wählen'], ['via', 'Vias', 'Vias lassen sich wählen'], ['part', 'Bauteile', 'Bauteile lassen sich wählen'],
  ['pour', 'Flächen', 'Kupferflächen lassen sich wählen'], ['text', 'Texte', 'Beschriftung, Bezeichner und Logos lassen sich wählen']
]
export function FilterPanel({ pick, toggle, setWhole, follow, setFollow, reset }: { pick: PickPrefs; toggle(k: keyof PickPrefs): void; setWhole(on: boolean): void; follow: boolean; setFollow(on: boolean): void; reset(): void }) {
  const narrowed = KINDS.some(([k]) => !pick[k]) || pick.activeOnly
  return <section data-help="layout-move" aria-label="Auswahlfilter">
    <h4>Auswahlfilter<span className="grow" />{narrowed && <button className="mini" onClick={reset} title="Alles auf allen sichtbaren Lagen wieder wählbar machen">Alles wählbar</button>}</h4>
    <div className="le-sws">{KINDS.map(([k, label, tip]) => <Switch key={k} on={pick[k]} set={() => toggle(k)} label={label} tip={tip} />)}
      <Switch on={pick.activeOnly} set={() => toggle('activeOnly')} label="Nur aktive Lage" tip="Nur wählen, was auf der aktiven Lage liegt – Vias und Durchsteckbauteile gehören zu jeder ihrer Lagen" /></div>
    <div className="seg small" role="group" aria-label="Klick auf eine Leiterbahn">
      <button className={pick.whole ? '' : 'on'} aria-pressed={!pick.whole} onClick={() => setWhole(false)} title="Ein Klick wählt einen Abschnitt, an einer Ecke beide Abschnitte (Alt+Klick: ganze Bahn)">Abschnitte und Ecken</button>
      <button className={pick.whole ? 'on' : ''} aria-pressed={pick.whole} onClick={() => setWhole(true)} title="Ein Klick wählt die Bahn von Pad zu Pad, auch über Vias (Alt+Klick: ein Abschnitt)">Ganze Bahn</button>
    </div>
    <div className="le-frames"><span><i className="enc" />nach rechts ziehen: nur was ganz im Rahmen liegt</span><span><i className="tch" />nach links ziehen: auch was der Rahmen berührt</span></div>
    <Switch on={follow} set={() => setFollow(!follow)} label="Auswahl öffnet Eigenschaften" tip="Bei einer neuen Auswahl wechselt die Tafel zu „Eigenschaften“ und danach wieder zurück" />
  </section>
}
