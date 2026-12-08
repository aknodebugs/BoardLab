// Layout-Editor: Hinweiszeile unter der Werkzeugleiste – was das gewählte Werkzeug gerade tut und welche Tasten gelten
import type { Vec2 } from '@core/model'
import { fmt, layerName } from '../util'
import type { useSketch } from '../sketchMode'
import { layerLabel, type Bundle, type Route, type Tool } from './geo'

export function toolHint({ tool, skt, mark, hi, netName, active, fillet, draft, bundle, route }: {
  tool: Tool; skt: Pick<ReturnType<typeof useSketch>, 'hint'>; mark: { text: string; layer: string; logo: string; logoName: string }; hi: number; netName(n: number): string
  active: string; fillet: { on: boolean }; draft: Vec2[] | null; bundle: Bundle | null; route: Route | null
}) {
  const hint = tool === 'sketch' ? skt.hint
    : tool === 'mark' && !mark.logo && !mark.text.trim() ? `Text auf ${layerLabel(mark.layer)}: auf die Platine klicken und lostippen, Enter setzt ihn. Esc bricht ab.`
    : tool === 'select' && hi > 0 ? `Netz ${netName(hi).replace(/^\//, '')} hervorgehoben – Esc hebt die Markierung auf. Klicken wählt aus, Ziehen verschiebt die Auswahl.`
    : tool === 'select' ? 'Klicken wählt aus, Ziehen verschiebt die Auswahl, Ziehen im Leeren spannt einen Rahmen auf. R dreht, W wechselt die Seite, Entf löscht. Texte und Bezeichner lassen sich direkt anklicken, eine Ecke der Platine rundet sie. Ansicht schieben: rechte oder mittlere Maustaste.'
    : tool === 'pour' ? `Kupferfläche auf ${layerName(active)}: Ecken anklicken, Doppelklick oder Enter schließt. Rechtsklick nimmt die letzte Ecke zurück.`
    : tool === 'mark' ? (mark.logo ? `Logo ${mark.logoName}: Klick setzt es mit der Mitte an diese Stelle. Esc bricht ab.` : 'Text: Klick setzt ihn mit der Mitte an diese Stelle. Esc bricht ab.')
    : tool === 'cutout' ? 'Ausschnitt: Ecken anklicken, Doppelklick oder Enter schließt.'
    : tool === 'outline' && fillet.on && !draft ? `Ecken runden: auf eine Ecke klicken, dann „nur diese" oder „alle". Radius eintippen oder am Griff ziehen, weitere Ecken dazuklicken, Strg+Klick wählt ab, Enter übernimmt. R 0 macht eine Ecke wieder spitz.`
    : tool === 'outline' ? (draft ? 'Neuer Umriss: Ecken anklicken, Doppelklick oder Enter schließt.' : 'Ecken ziehen. Doppelklick auf eine Kante fügt eine Ecke ein, Rechtsklick auf eine Ecke entfernt sie.')
    : tool === 'route' && bundle?.pair ? `Differenzpaar ${bundle.pair}: beide Bahnen laufen im Abstand ${fmt(bundle.gap ?? 0, 2)} mm. Klick setzt einen Knick, Doppelklick oder Enter übernimmt (vor den Zielpads enden, die letzten Stücke einzeln verlegen), Esc bricht ab.`
    : tool === 'route' && bundle ? (bundle.path.length ? `${bundle.starts.length} Bahnen parallel: Klick setzt einen Knick, Doppelklick oder Enter übernimmt, Rücktaste nimmt den letzten Knick zurück, K wechselt den Knick, Esc bricht ab.` : `${bundle.starts.length} ${bundle.starts.length === 1 ? 'Startpunkt' : 'Startpunkte'} gesammelt: weitere mit Umschalt+Klick, dann ohne Umschalt klicken, wo die Bahnen zusammenlaufen sollen.`)
    : tool === 'route' ? (route ? `${route.free ? `Frei gezogen (${route.free})` : `Netz ${netName(route.net)}`} auf ${layerName(route.layer)}: Klick setzt einen Knick, Klick auf ein Ziel beendet. V = Via und Lagenwechsel (ein Ziel auf der anderen Lage anklicken setzt das Via automatisch), + / − = Breite ab hier, K = Knick wechseln, Esc = Ende.` : 'Auf ein Pad, ein Via, eine Leiterbahn oder frei auf die Platine klicken, um zu beginnen (frei gezogen bekommt die Bahn ein eigenes Netz und übernimmt später das Netz, auf dem sie endet). Umschalt+Klick sammelt mehrere Startpunkte, um sie parallel zu verlegen.')
      : 'Klick setzt ein Via auf eine Leiterbahn, ein Pad oder in eine Kupferfläche.'
  return hint
}
