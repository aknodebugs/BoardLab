// Tutorials: geführte Rundgänge in der echten App. Jeder Schritt zeigt auf ein Bedienelement; geklickt wird vom Nutzer.
// Ein Schritt ist erledigt, wenn done() wahr wird – sonst, wenn das Ziel angeklickt wurde, oder über „Weiter".

export interface TourStep {
  title: string; text: string
  /** Bedienelement, auf das gezeigt wird (null = nichts hervorheben) */
  find?: () => Element | null
  /** Schritt gilt als erledigt, sobald das wahr ist (wird laufend geprüft) */
  done?: () => boolean
  /** true: kein Klick nötig, „Weiter" führt zum nächsten Schritt */
  info?: boolean
}
export interface Tour { id: string; title: string; summary: string; minutes: number; steps: TourStep[] }

const all = (sel: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(sel)]
const shown = (e: Element | null | undefined): e is HTMLElement => !!e && (e as HTMLElement).getClientRects().length > 0
/** Knopf mit diesem Text (Anfang genügt), optional innerhalb eines Bereichs */
const btn = (text: string, scope = 'body') => () => all(scope + ' button').find(b => shown(b) && b.textContent!.trim().startsWith(text)) ?? null
const tab = (label: string) => () => all('nav.rail button.step').find(b => (b as HTMLElement).dataset.label === label) ?? null
const tabOn = (label: string) => () => !!tab(label)()?.classList.contains('on')
const sel = (s: string) => () => all(s).find(shown) ?? null
const asideHas = (re: RegExp) => () => all('aside').some(a => shown(a) && re.test(a.textContent ?? ''))
const hasBoard = () => !(tab('Layout')() as HTMLButtonElement | null)?.disabled
const details = (title: string) => () => all('aside details').find(d => shown(d) && d.querySelector('summary')?.textContent?.startsWith(title)) ?? null

export const TOURS: Tour[] = [
  {
    id: 'first', title: 'Erste Schritte', summary: 'Demo-Platine laden, die Schritte kennenlernen, Prüfung und Bestellampel ansehen.', minutes: 3,
    steps: [
      { title: 'Willkommen', info: true, text: 'Dieses Tutorial zeigt dir die wichtigsten Bereiche von BoardLab. Ein heller Rahmen zeigt, wohin du klicken sollst – geklickt wird von dir. Los geht es mit „Weiter".' },
      { title: 'Demo-Platine laden', text: 'Klicke auf **Demo-Platine**. Sie ist eine kleine Motorsteuerung, fertig verlegt und ohne Regelverstoß – mit den Werkzeugen von BoardLab gebaut.', find: btn('Demo-Platine', 'header'), done: hasBoard },
      { title: 'Die 3D-Ansicht', info: true, text: 'Das ist deine Platine, bestückt in 3D. **Linke Maustaste** dreht, **rechte** verschiebt, das **Mausrad** zoomt. Probiere es aus und klicke auf ein Bauteil – rechts erscheinen seine Daten.', find: sel('.stage .canvas') },
      { title: 'Die Schritte', info: true, text: 'Links stehen die Arbeitsschritte in der Reihenfolge, in der eine Platine entsteht: vom Schaltplan über das Layout und die Prüfungen bis zum Export. Die Seitenleiste rechts gehört immer zum gewählten Schritt. Darunter sitzt der Assistent.', find: sel('nav.rail .steps') },
      { title: 'Zur Prüfung', text: 'Klicke links auf den Schritt **Prüfung**.', find: tab('Prüfung'), done: tabOn('Prüfung') },
      { title: 'Alle Befunde', info: true, text: 'Hier steht alles, was an der Platine auffällt – mit Stufe und einer Erklärung, was zu tun ist. Rot muss vor der Bestellung weg; Hinweise sind Empfehlungen.', find: sel('main > aside') },
      { title: 'Ins Layout', text: 'Klicke links auf den Schritt **Layout**.', find: tab('Layout'), done: tabOn('Layout') },
      { title: 'Die Werkzeuge', info: true, text: 'Oben die Werkzeuge: **Auswahl** verschiebt Bauteile, **Leiterbahn** verlegt, **Fläche** zeichnet Kupferflächen. Die Zeile ganz unten sagt immer, was das Werkzeug gerade erwartet.', find: sel('.layoutview .viewbar') },
      { title: 'Regelprüfung', info: true, text: 'Rechts läuft die Regelprüfung ständig mit. Klappe eine Zeile auf und klicke einen Eintrag an – die Ansicht springt zur Stelle.', find: sel('.layoutview aside [data-help="layout-drc"]') },
      { title: 'Zur Bestellung', text: 'Klicke auf **Stückliste & Export**.', find: tab('Stückliste & Export'), done: tabOn('Stückliste & Export') },
      { title: 'Die Bestellampel', info: true, text: 'Die Ampel sagt, ob die Platine so zu JLCPCB kann. Darunter jeder offene Punkt – und weiter unten Preisschätzung, Bestückungsvorschau und die Fertigungsdaten.', find: sel('.orderlight') },
      { title: 'Hilfe mit F1', info: true, text: 'Geschafft. Merke dir **F1**: Die Hilfe öffnet sich immer zu dem Bereich, über dem die Maus gerade steht. Weitere Tutorials findest du in der Hilfe unter „Tutorials".', find: btn('Hilfe', 'header') }
    ]
  },
  {
    id: 'design', title: 'Vom Schaltplan zur Platine', summary: 'Neuer Entwurf, einen Schaltungsbaustein einsetzen, auf die Platine übernehmen und verlegen lassen.', minutes: 5,
    steps: [
      { title: 'Neuer Entwurf', text: 'Klicke auf **Neu**. Das beginnt einen leeren Entwurf – eine offene Platine vorher speichern.', find: btn('Neu', 'header'), done: () => tabOn('Schaltplan')() && !!sel('.schempty')() },
      { title: 'Der Schaltplan', info: true, text: 'Du bist im Schaltplan. Mit **Bauteil …** holst du einzelne Bauteile aus der Bibliothek. Schneller geht es mit einem fertigen Baustein.', find: sel('.layoutview .viewbar') },
      { title: 'Baustein wählen', text: 'Klicke auf **Baustein …**.', find: btn('Baustein', '.viewbar'), done: asideHas(/Schaltungsbaustein/) },
      { title: 'Was im Baustein steckt', info: true, text: 'Oben wählst du den Baustein – lass „USB-C-Eingang" stehen. Darunter stehen die Bauteile mit Wert und Teilenummer, dann die Netznamen der Anschlüsse.', find: sel('aside select.search') },
      { title: 'Einsetzen', text: 'Klicke auf **In den Schaltplan setzen**.', find: btn('In den Schaltplan setzen', 'aside'), done: asideHas(/Eingesetzt: /) },
      { title: 'Fertig verdrahtet', info: true, text: 'Buchse, Widerstände und ESD-Schutz stehen im Schaltplan und sind über Netznamen verbunden. Rechts unter „Netze" siehst du VBUS, GND, USB_DP und USB_DM. Mit dem Mausrad kannst du hineinzoomen.', find: sel('.layoutstage canvas') },
      { title: 'Auf die Platine', text: 'Scrolle rechts nach unten und klicke auf **Mit der Platine abgleichen …**. BoardLab listet erst auf, was sich ändert.', find: btn('Mit der Platine abgleichen', 'aside'), done: asideHas(/auswählen, was übernommen wird|stimmen überein/) },
      { title: 'Änderungen übernehmen', text: 'Jede Zeile ist eine Änderung – hier vier neue Bauteile. Klicke auf **Übernehmen**.', find: btn('Übernehmen (', 'aside'), done: asideHas(/übernommen/) },
      { title: 'Zum Layout', text: 'Die Bauteile liegen jetzt neben der Platine. Klicke auf **Zum Layout**.', find: btn('Zum Layout', 'aside'), done: tabOn('Layout') },
      { title: 'Bauteile auf die Platine ziehen', info: true, text: 'Rechts neben dem gelben Umriss liegt die Gruppe. Ziehe mit der Maus einen **Rahmen** um alle Bauteile und schiebe sie auf die Platine – die Buchse an den Rand. **R** dreht ein einzelnes Bauteil. Danach „Weiter".', find: sel('.layoutstage canvas') },
      { title: 'Offene Verbindungen', info: true, text: 'Die weißen Linien sind Verbindungen, die noch fehlen. Rechts unter **Offene Verbindungen** stehen die Netze dazu.', find: details('Offene Verbindungen') },
      { title: 'Verlegen lassen', text: 'Klicke auf **Alle … Netze verlegen**. BoardLab verlegt wie von Hand: breite Netze zuerst, dann Masse-Pads an die Fläche, dann die Signale – nur in 0°, 45° und 90° und immer mit Regelabstand.', find: btn('Alle ', 'aside details'), done: asideHas(/Verbindung(en)? verlegt|Kein freier Weg|Alles verlegt|ohne freien Weg/) },
      { title: 'Geschafft', info: true, text: 'Rechts steht, wie viele Verbindungen BoardLab verlegen konnte. Liegen die Bauteile noch neben der Platine, findet es keinen Weg – dann erst die Bauteile auf die Platine schieben und noch einmal verlegen lassen. Was offen bleibt, verlegst du von Hand (Tutorial „Leiterbahn verlegen") – GND bekommt am besten eine Kupferfläche. Mit **Strg+S** speicherst du das Projekt.' }
    ]
  },
  {
    id: 'route', title: 'Leiterbahn von Hand verlegen', summary: 'Mit dem Leiterbahn-Werkzeug zwei Pads verbinden, Knicke setzen und die Lage wechseln.', minutes: 4,
    steps: [
      { title: 'Demo-Platine laden', text: 'Klicke auf **Demo-Platine**. Sie ist fertig verlegt – zum Üben nimmst du gleich eine Leiterbahn heraus.', find: btn('Demo-Platine', 'header'), done: hasBoard },
      { title: 'Ins Layout', text: 'Klicke links auf den Schritt **Layout**.', find: tab('Layout'), done: tabOn('Layout') },
      { title: 'Eine Bahn herausnehmen', text: 'Klicke eine **Leiterbahn** an (zum Beispiel eine dünne rote am Mikrocontroller) und drücke **Entf**. Es erscheint eine weiße Linie: die Verbindung ist jetzt offen.', find: sel('.layoutstage canvas'), done: () => !!details('Offene Verbindungen')() },
      { title: 'Werkzeug wählen', text: 'Klicke auf **Leiterbahn** (oder drücke L).', find: btn('Leiterbahn', '.viewbar'), done: () => !!btn('Leiterbahn', '.viewbar')()?.classList.contains('on') },
      { title: 'Start anklicken', info: true, text: 'Suche eine weiße Linie – sie verbindet zwei Pads, die zusammengehören. Klicke auf **eines der beiden Pads**. Die Ziele desselben Netzes bekommen einen weißen Ring. Zoomen mit dem Mausrad, verschieben mit der rechten Maustaste.', find: sel('.layoutstage canvas') },
      { title: 'Knicke und Ziel', info: true, text: 'Bewege die Maus: Die Vorschau läuft in 45°-Stücken und weicht fremdem Kupfer aus. Jeder Klick setzt einen Knick, **K** wechselt die Knickrichtung. Ein Klick auf das **Ziel-Pad** beendet die Bahn.', find: sel('.layouthint') },
      { title: 'Lage wechseln', info: true, text: 'Wird die Vorschau **rot**, ist auf dieser Lage kein Platz – ein Klick setzt die Bahn dann nicht, damit kein Kurzschluss entsteht. Drücke **V**: Das setzt ein Via (nur wo es den Abstand hält) und wechselt auf die andere Lage. Rechts siehst du, welche Lage aktiv ist.', find: sel('.layoutview aside') },
      { title: 'Breite einstellen', info: true, text: 'Hier stellst du Raster, Leiterbahnbreite und Via-Größe ein. „wie im Netz üblich" übernimmt die Breite, die das Netz schon hat.', find: sel('.layoutview aside [data-help="layout-route"]') },
      { title: 'Prüfen', info: true, text: 'Nach jeder Bahn läuft die Regelprüfung neu. Verschwindet die Zeile bei „Offene Verbindung", ist das Netz fertig. Mit **Strg+Z** nimmst du einen Schritt zurück.', find: sel('.layoutview aside [data-help="layout-drc"]') }
    ]
  }
]
export const tourById = (id: string | undefined) => TOURS.find(t => t.id === id)
