// Tutorials: geführte Rundgänge in der echten App. Jeder Schritt zeigt auf ein Bedienelement; geklickt wird vom Nutzer.
// Ein Schritt ist erledigt, wenn done() wahr wird – sonst, wenn das Ziel angeklickt wurde, oder über „Weiter".

export interface TourStep {
  title: string; text: string
  /** Bedienelement, auf das gezeigt wird (null = nichts hervorheben) */
  find?: () => Element | Element[] | null
  /** Schritt gilt als erledigt, sobald das wahr ist (wird laufend geprüft) */
  done?: () => boolean
  /** true: kein Klick nötig, „Weiter" führt zum nächsten Schritt */
  info?: boolean
  /** Arbeitsschritt, in den das Tutorial zu Beginn dieses Schritts selbst wechselt (Schlüssel wie in der linken Leiste) */
  tab?: 'view' | 'schematic' | 'layout' | 'measure' | 'flow' | 'emc' | 'checks' | 'bom'
}
export interface Tour {
  id: string; title: string; summary: string; minutes: number; steps: TourStep[]
  /** Tutorial lädt zu Beginn die Demo-Platine; ein offenes Projekt wird geparkt und beim Beenden zurückgeholt */
  demo?: boolean
}

const all = (sel: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(sel)]
const shown = (e: Element | null | undefined): e is HTMLElement => !!e && (e as HTMLElement).getClientRects().length > 0
/** Knopf mit diesem Text (Anfang genügt), optional innerhalb eines Bereichs */
const btn = (text: string, scope = 'body') => () => all(scope + ' button').find(b => shown(b) && b.textContent!.trim().startsWith(text)) ?? null
const tab = (label: string) => () => all('nav.rail button.step').find(b => (b as HTMLElement).dataset.label === label) ?? null
const tabOn = (label: string) => () => !!tab(label)()?.classList.contains('on')
const sel = (s: string) => () => all(s).find(shown) ?? null
const asideHas = (re: RegExp) => () => all('aside').some(a => shown(a) && re.test(a.textContent ?? ''))
/** Abschnitt der Seitenleiste: Überschrift und die Zeile darunter, in einem Rahmen */
const section = (heading: string) => () => { const h = sel(heading)(); return h ? [h, ...(h.nextElementSibling ? [h.nextElementSibling] : [])] : null }
const details = (title: string) => () => all('aside details').find(d => shown(d) && d.querySelector('summary')?.textContent?.startsWith(title)) ?? null

/** Reiter der linken Tafel im Layout (props, view, nets), auch als schmales Symbol */
const leTab = (id: string) => () => sel(`.layoutview .le-panel [data-tab="${id}"]`)() ?? sel(`.layoutview [data-tab="${id}"]`)()

export const TOURS: Tour[] = [
  {
    id: 'first', title: 'Erste Schritte', summary: 'Lädt die Demo-Platine und zeigt jeden Arbeitsschritt: Schaltplan, Layout, 3D, Gehäuse, Prüfung, Prüfstand, Strom & Wärme, EMV, Bestellung und den Assistenten.', minutes: 6, demo: true,
    steps: [
      { title: 'Willkommen', info: true, tab: 'view', text: 'Für das Tutorial ist die **Demo-Platine** geladen: eine kleine Motorsteuerung, fertig verlegt. Jeder Schritt wechselt selbst in die passende Ansicht – du liest, probierst aus und gehst mit „Weiter“ voran. Ein vorher offenes Projekt ist nur geparkt und kommt beim Beenden zurück.', find: sel('header .boardname') },
      { title: 'Die Arbeitsschritte', info: true, tab: 'view', text: 'Links stehen die Schritte in der Reihenfolge, in der eine Platine entsteht: **Entwurf**, **Prüfen und simulieren**, **Fertigen**. Die Seitenleiste rechts gehört immer zum gewählten Schritt.', find: sel('nav.rail .steps') },
      { title: 'Die Kopfleiste', info: true, tab: 'view', text: 'Diese Zeile bleibt über Ansicht, Layout und Schaltplan stehen. Links die **Freigaben**: Hier bestätigst du einen Stand. Rechts vier **Häkchen**: Verbindungen, Schaltung, Regeln und Fertigung. Ein Strich oder leerer Kreis heißt **nicht vollständig geprüft**, das ist kein „in Ordnung“. **Elektrik** zeigt Strom, Spannungsabfall und Erwärmung je Netz. Ein Klick öffnet die Einzelheiten im Schritt **Prüfung**.', find: sel('.headbar') },
      { title: 'Ansicht in 3D', info: true, tab: 'view', text: 'Die Platine bestückt in 3D. **Links ziehen** dreht, **rechts ziehen** verschiebt, das **Mausrad** zoomt. Diese Knöpfe stellen feste Blickrichtungen ein. Klickst du ein Bauteil an, steht es rechts oben mit Bezeichner und Wert.', find: sel('.viewbar') },
      { title: 'Werkzeuge der Ansicht', info: true, tab: 'view', text: 'Hier liegen **Röntgenbild**, **Lagen auseinander**, **Messen**, **Beschriften**, **Bestücken** und **Bild speichern**. Rechts wählst du unter **Platine** Lack, Oberfläche und Dicke.', find: sel('.vtools') },
      { title: 'Schaltplan', info: true, tab: 'schematic', text: 'Hier entsteht die Schaltung. Die Demo kommt aus einer reinen Platinendatei und hat **keinen Schaltplan** – deshalb ist die Fläche leer. Im eigenen Entwurf setzt du mit **Bauteil …** einzelne Teile und mit **Baustein …** fertige Teilschaltungen ein, etwa einen USB-C-Eingang.', find: btn('Baustein', '.layoutview .viewbar') },
      { title: 'Layout', info: true, tab: 'layout', text: 'Im Layout liegen Bauteile und Leiterbahnen. Unten sind die Werkzeuge: **S** wählt aus und verschiebt, **L** verlegt Leiterbahnen in 0°, 45° und 90°, **P** zeichnet Kupferflächen. Die Zeile ganz unten sagt, was das Werkzeug gerade erwartet.', find: sel('.layoutview .le-tools') },
      { title: 'Lagen und Anzeige', info: true, tab: 'layout', text: 'Links liegt eine Tafel mit drei Reitern: **Eigenschaften** (E) der Auswahl, **Anzeige** (A) mit Lagen und Sichtbarkeit, **Netze** (N) mit allen Netzen. Dieselbe Taste schließt sie wieder.', find: leTab('view') },
      { title: 'Regelprüfung', info: true, tab: 'layout', text: 'Die Regelprüfung läuft ständig mit – gegen die Grenzen von JLCPCB. Die Demo ist ohne Verstoß. Findet sie etwas, springt ein Klick auf den Eintrag zur Stelle.', find: section('.layoutview .le-side h3[data-help="layout-drc"]') },
      { title: 'Prüfung', info: true, tab: 'checks', text: 'Das **Urteil** sagt in einem Satz, ob die Platine so bestellt werden kann, und darunter, was noch offen ist. Daneben liegen die Reiter **Befunde**, **Belastung** und **Chips**. **nicht geprüft** heißt überall: Eine Angabe fehlt, das ist kein „in Ordnung“.', find: sel('main > aside .vptabs') },
      { title: 'Messen: der Prüfstand', info: true, tab: 'measure', text: 'Die Schaltung im Rechner einschalten. Oben wählst du den Bereich, darunter stehen Spannungen, Ströme und Befunde. **≥** heißt Mindestwert, weil der Strom eines Bausteins fehlt. Was du ausprobierst, gilt erst nach **behalten** für das Projekt.', find: sel('main > aside') },
      { title: 'Strom & Wärme', tab: 'flow', text: 'Wie warm wird die Platine im Betrieb, und wo fließt wie viel Strom? Die Verlustleistungen der Demo sind schon eingetragen. Klicke auf **Wärme berechnen**. Das dauert einige Sekunden, danach färbt sich die Platine nach Temperatur.', find: sel('main > aside button.run'), done: () => !!sel('main .stage .timeline')() },
      { title: 'Temperatur ablesen', info: true, tab: 'flow', text: 'Die Farben zeigen die Temperatur, die Skala steht rechts oben. Hier unten läuft die Erwärmung über die Zeit ab. Mit Haken bei **Endzustand** siehst du den Dauerbetrieb. Zu jedem Wert gehört ein **Bereich**: Für Entscheidungen zählt sein oberes Ende. Noch kein Ergebnis? Dann zuerst **Wärme berechnen**.', find: () => sel('main .stage .timeline')() ?? sel('main > aside button.run')() },
      { title: 'Ströme', info: true, tab: 'flow', text: 'Im selben Schritt legst du unter **Anschlüsse** fest, wo der Strom hineinfließt (**Quelle**) und wo er abfließt (**Last**) – oder du klickst direkt ein Pad in der Ansicht an. Bauteile mit Leistung zählen an ihrem Versorgungsnetz als Last mit. Nach dem Rechnen zeigt die Ansicht **Ströme** jede Leiterbahn farbig; die Maus über einer Bahn nennt Strom, Stromdichte und Erwärmung.', find: sel('main > aside .list.terms') },
      { title: 'EMV', info: true, tab: 'emc', text: 'Die **EMV-Analyse** sucht im Layout nach den üblichen Ursachen für Störungen: fehlende Massefläche unter einer Bahn, große Schleifen, zu weit entfernte Kondensatoren. Sie ersetzt keine Messung.', find: sel('main > aside') },
      { title: 'Stückliste & Export', info: true, tab: 'bom', text: 'Oben erzeugst du die Dateien für die Fertigung. BoardLab liest jede wieder ein und vergleicht sie mit der Platine. Die **Bestellampel** hier sagt, ob die Platine so zu JLCPCB kann. **Nicht geprüft** ist nie grün. Darunter folgen Bestückungsvorschau und Stückliste mit Preisen.', find: sel('main > aside .orderlight') },
      { title: 'Neuer Entwurf mit dem Assistenten', info: true, tab: 'view', text: 'Der **Assistent** baut ganze Platinen (in der installierten App, mit Claude-Abo oder lokaler KI): Mit **Neue Platine entwerfen …** beschreibst du den Wunsch in eigenen Worten, z. B. „ESP32 schaltet 4 Lampen je 2 A gegen Plus, 24 V“. Er fragt nach, wählt den Controller (ESP32-S3, -C3, -C6, ESP32, ESP8266, Pico, RP2040, ATmega328P, STM32), schaltet Lasten gegen Masse oder Plus und zeigt vor dem Bauen den Plan mit dem **Versorgungsbaum** – woher jede Spannung kommt.', find: () => sel('nav.rail .aentwurf')() ?? sel('nav.rail .assistwrap')() ?? sel('nav.rail .assistbtn')() },
      { title: 'Hilfe mit F1', info: true, text: 'Geschafft. **F1** öffnet die Hilfe immer zu der Stelle, über der die Maus steht. Weitere Tutorials findest du in der Hilfe unter „Tutorials“. Mit **Fertig** kommt ein vorher offenes Projekt zurück, sonst bleibt die Demo offen.', find: btn('Hilfe', 'header') }
    ]
  },
  {
    id: 'design', title: 'Vom Schaltplan zur Platine', summary: 'Neuer Entwurf, einen Schaltungsbaustein einsetzen, auf die Platine übernehmen und verlegen lassen.', minutes: 5,
    steps: [
      { title: 'Neuer Entwurf', text: 'Klicke oben auf **Neu** (das Plus). Das beginnt einen leeren Entwurf – eine offene Platine vorher speichern.', find: btn('Neu', 'header'), done: () => tabOn('Schaltplan')() && !!sel('.schempty')() },
      { title: 'Der Schaltplan', info: true, text: 'Du bist im Schaltplan. Mit **Bauteil …** holst du einzelne Bauteile aus der Bibliothek. Schneller geht es mit einem fertigen Baustein.', find: sel('.layoutview .viewbar') },
      { title: 'Baustein wählen', text: 'Klicke auf **Baustein …**.', find: btn('Baustein', '.viewbar'), done: asideHas(/Schaltungsbaustein/) },
      { title: 'Was im Baustein steckt', info: true, text: 'Oben wählst du den Baustein – lass „USB-C-Eingang" stehen. Darunter stehen die Bauteile mit Wert und Teilenummer, dann die Netznamen der Anschlüsse.', find: sel('aside select.search') },
      { title: 'Einsetzen', text: 'Klicke auf **In den Schaltplan setzen**.', find: btn('In den Schaltplan setzen', 'aside'), done: asideHas(/Eingesetzt: /) },
      { title: 'Fertig verdrahtet', info: true, text: 'Buchse, Widerstände und ESD-Schutz stehen im Schaltplan und sind über Netznamen verbunden. Rechts unter „Netze" siehst du VBUS, GND, USB_DP und USB_DM. Mit dem Mausrad kannst du hineinzoomen.', find: sel('.layoutstage canvas') },
      { title: 'Auf die Platine', text: 'Klicke rechts unten auf **Mit der Platine abgleichen …**. BoardLab listet erst auf, was sich ändert.', find: btn('Mit der Platine abgleichen', 'aside'), done: asideHas(/auswählen, was übernommen wird|stimmen überein/) },
      { title: 'Änderungen übernehmen', text: 'Jede Zeile ist eine Änderung – hier vier neue Bauteile. Klicke auf **Übernehmen**.', find: btn('Übernehmen (', 'aside'), done: asideHas(/Änderung(en)? übernommen/) },
      { title: 'Zum Layout', text: 'Die Bauteile liegen jetzt neben der Platine. Klicke auf **Zum Layout**.', find: btn('Zum Layout', 'aside'), done: tabOn('Layout') },
      { title: 'Bauteile auf die Platine ziehen', info: true, text: 'Rechts neben dem gelben Umriss liegt die Gruppe. Ziehe mit der Maus einen **Rahmen** um alle Bauteile und schiebe sie auf die Platine – die Buchse an den Rand. **R** dreht ein einzelnes Bauteil. Danach „Weiter".', find: sel('.layoutstage canvas') },
      { title: 'Offene Verbindungen', info: true, text: 'Die weißen Linien sind Verbindungen, die noch fehlen. Rechts unter **Offene Verbindungen** stehen die Netze dazu, **J** springt von einer zur nächsten.', find: details('Offene Verbindungen') },
      { title: 'Verlegen lassen', text: 'Klicke auf **Alle … Netze verlegen**. BoardLab verlegt wie von Hand: breite Netze zuerst, dann Masse-Pads an die Fläche, dann die Signale – nur in 0°, 45° und 90° und immer mit Regelabstand.', find: btn('Alle ', 'aside details'), done: asideHas(/Verbindung(en)? verlegt|Kein freier Weg|Alles verlegt|ohne freien Weg/) },
      { title: 'Geschafft', info: true, text: 'Rechts steht, wie viele Verbindungen BoardLab verlegen konnte. Liegen die Bauteile noch neben der Platine, findet es keinen Weg – dann erst die Bauteile auf die Platine schieben und noch einmal verlegen lassen. Was offen bleibt, verlegst du von Hand (Tutorial „Leiterbahn verlegen") – GND bekommt am besten eine Kupferfläche. Mit **Strg+S** speicherst du das Projekt.' }
    ]
  },
  {
    id: 'easyeda', title: 'EasyEDA-Projekt prüfen', summary: 'Mit deinem eigenen Projekt aus EasyEDA Pro: prüfen, eine Stelle in EasyEDA zeigen lassen, dort ändern und die nächste Runde sehen.', minutes: 4,
    steps: [
      { title: 'Zur Startseite', text: 'Öffne dein Projekt in **EasyEDA Pro**. Die Kachel dazu steht auf der Startseite von BoardLab. Ist hier noch ein Projekt offen, schließe es: **Strg+K**, dann „Projekt schließen“.', find: sel('.easytile'), done: () => !!sel('.easytile')() || !!sel('.srcstrip')() },
      { title: 'Projekt prüfen', text: 'In der Kachel stehen die Projekte, die in EasyEDA offen sind. Klicke bei deinem auf **Prüfen**. Steht es nicht da, nimm **Projekt wählen …**.', find: sel('.easytile'), done: () => !!sel('.srcstrip')() },
      { title: 'Die Leiste der Verbindung', info: true, tab: 'checks', text: 'Hier steht, aus welchem Programm die Platine kommt, welche **Runde** läuft und wann der Stand gelesen wurde. **Neu laden** brauchst du selten: BoardLab sieht von selbst nach.', find: sel('.srcstrip') },
      { title: 'In EasyEDA zeigen', info: true, tab: 'checks', text: 'Unter **Befunde** steht an jedem Befund mit einem Ort dieser Knopf. EasyEDA kommt nach vorn, springt an die Stelle und kreist sie ein. Probiere es aus und komm danach hierher zurück.', find: () => btn('In EasyEDA zeigen', 'aside')() ?? sel('main > aside')() },
      { title: 'Ändern und speichern', info: true, text: 'Ändere in EasyEDA etwas, zum Beispiel ein Teil verschieben, und speichere dort mit **Strg+S**. Wenige Sekunden später zählt die Leiste hier die nächste Runde: **behoben**, **neu**, **offen**.', find: sel('.srcstrip') },
      { title: 'Was sich geändert hat', info: true, tab: 'checks', text: 'Hier stehen die Befunde einzeln, die behoben oder neu sind, und unter **Verlauf** die Runden davor. Der Knopf **Änderungen im Bild** oben zeichnet neue Bahnen grün, entfernte rot und verschobene Teile mit Pfeil ins Layout.', find: () => sel('.srcrounds')() ?? sel('main > aside')() }
    ]
  },
  {
    id: 'route', title: 'Leiterbahn von Hand verlegen', summary: 'Lädt die Demo-Platine: mit dem Leiterbahn-Werkzeug zwei Pads verbinden, Knicke setzen und die Lage wechseln.', minutes: 4, demo: true,
    steps: [
      { title: 'Die Demo-Platine', info: true, tab: 'view', text: 'Zum Üben ist die **Demo-Platine** geladen. Sie ist fertig verlegt, gleich nimmst du eine Leiterbahn heraus. Ein vorher offenes Projekt ist nur geparkt und kommt beim Beenden zurück.', find: sel('header .boardname') },
      { title: 'Ins Layout', text: 'Klicke links auf den Schritt **Layout**.', find: tab('Layout'), done: tabOn('Layout') },
      { title: 'Eine Bahn herausnehmen', text: 'Klicke eine **Leiterbahn** an (zum Beispiel eine dünne rote am Mikrocontroller) und drücke **Entf**. Es erscheint eine weiße Linie: die Verbindung ist jetzt offen.', find: sel('.layoutstage canvas'), done: () => !!details('Offene Verbindungen')() },
      { title: 'Werkzeug wählen', text: 'Klicke auf **Leiterbahn** unten in der Werkzeugleiste (oder drücke L).', find: btn('Leiterbahn', '.le-tools'), done: () => !!btn('Leiterbahn', '.le-tools')()?.classList.contains('on') },
      { title: 'Start anklicken', info: true, text: 'Suche eine weiße Linie – sie verbindet zwei Pads, die zusammengehören. Klicke auf **eines der beiden Pads**. Die Ziele desselben Netzes bekommen einen weißen Ring. Zoomen mit dem Mausrad, verschieben mit der rechten Maustaste.', find: sel('.layoutstage canvas') },
      { title: 'Knicke und Ziel', info: true, text: 'Bewege die Maus: Die Vorschau läuft in 45°-Stücken und weicht fremdem Kupfer aus. Jeder Klick setzt einen Knick, **K** wechselt die Knickrichtung. Ein Klick auf das **Ziel-Pad** beendet die Bahn.', find: () => sel('.layoutview .layouthint')() ?? sel('.layoutview .le-status')() },
      { title: 'Lage wechseln', info: true, text: 'Wird die Vorschau **rot**, ist auf dieser Lage kein Platz – ein Klick setzt die Bahn dann nicht, damit kein Kurzschluss entsteht. Drücke **V**: Das setzt ein Via (nur wo es den Abstand hält) und wechselt auf die andere Lage. Hier oben steht, welche Lage aktiv ist.', find: sel('.layoutview .le-top') },
      { title: 'Breite einstellen', info: true, text: 'Hier oben stellst du Leiterbahnbreite, Verhalten beim Verlegen und Raster ein. Neben der Breite steht, woher sie kommt, zum Beispiel **wie Netz** oder **Netzklasse**. Die Größe neuer Vias steht links unter **Eigenschaften** (E).', find: sel('.layoutview .le-top') },
      { title: 'Prüfen', info: true, text: 'Nach jeder Bahn läuft die Regelprüfung neu. Verschwindet die Zeile bei „Offene Verbindung", ist das Netz fertig. Mit **Strg+Z** nimmst du einen Schritt zurück.', find: section('.layoutview .le-side h3[data-help="layout-drc"]') }
    ]
  }
]
export const tourById = (id: string | undefined) => TOURS.find(t => t.id === id)
