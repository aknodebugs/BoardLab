---
id: fertigung-dfm
titel: Fertigungsgerechtes Leiterplattendesign (DFM)
stand: 1
---
# Fertigungsgerechtes Leiterplattendesign (DFM)

## Was DFM bei Leiterplatten bedeutet
DFM (Design for Manufacturing) bei Leiterplatten heißt, das Layout so zu gestalten, dass der Leiterplattenfertiger es zuverlässig, günstig und ohne Rückfragen herstellen kann. Jeder Fertiger hat Prozessgrenzen: kleinste Bahnbreite, kleinster Abstand, kleinste Bohrung, kleinster Restring, kleinster Lötstopp-Steg und Mindestgrößen für den Bestückungsdruck. Wer diese Grenzen unterschreitet, zahlt Aufpreis, bekommt eine Ablehnung oder Platinen mit erhöhter Ausfallquote.

Wichtig ist der Unterschied zwischen Mindestwert und Standardwert. Der Mindestwert ist das, was der Fertiger gerade noch kann. Der Standardwert liegt etwas darüber und gibt Reserve für Toleranzen beim Ätzen, Bohren und Belichten. Gute Praxis ist, überall mit Standardwerten zu arbeiten und Mindestwerte nur dort zu nutzen, wo es nicht anders geht, zum Beispiel am Fanout eines Feinraster-ICs.

Die Grenzwerte gehören als Designregeln in die Layout-Software, damit der DRC (Design Rule Check) Verstöße findet. Alle hier genannten Zahlen sind Richtwerte für Standardfertiger; die verbindlichen Werte stehen in den Fähigkeiten des jeweiligen Fertigers und sind dort zu prüfen.

## Bahnbreite und Abstand
Bahnbreite und Abstand (Track/Space) sind die wichtigsten Fertigungsgrenzen im Kupferbild einer Leiterplatte. Sie hängen stark von der Kupferdicke ab: Dickeres Kupfer wird beim Ätzen seitlich stärker angegriffen, daher brauchen dicke Lagen breitere Bahnen und Abstände.

Richtwerte für Standardfertiger bei 35 µm (1 oz) Kupfer außen, beim Fertiger prüfen:
- Mindestwert: etwa 0,1–0,127 mm (4–5 mil) Bahn und Abstand.
- Empfohlener Standard: 0,15–0,2 mm (6–8 mil) Bahn und Abstand.
- Bei 70 µm (2 oz) Kupfer: Mindestwert eher 0,15–0,25 mm, je nach Fertiger.
- Kupfer zum Platinenrand: mindestens etwa 0,3 mm, bei V-Ritzung eher 0,4–0,5 mm.

Die Bahnbreite ergibt sich außerdem aus dem Strom (Richtwerte nach IPC-2152) und bei Hochfrequenz aus der Impedanz. Der Abstand ergibt sich zusätzlich aus der Spannung: Für Netzspannung gelten Luft- und Kriechstrecken nach Sicherheitsnormen wie IEC 62368-1, die weit über den Fertigungsgrenzen liegen. In BoardLab werden Bahnen nur in 0°, 45° und 90° verlegt; spitze Winkel unter 90° an Abzweigungen und Bahnstößen trotzdem vermeiden (sie entstehen etwa, wenn eine 45°-Bahn schräg auf eine gerade trifft), weil dort beim Ätzen Säurefallen entstehen können.

## Bohrungen und Restring in der Fertigung
Bohrungen und Restring legen fest, wie klein Vias und Bauteillöcher auf einer Leiterplatte werden dürfen. Mechanisch gebohrte Löcher haben beim Standardfertiger Untergrenzen, und das Kupferpad um die Bohrung muss den Bohrversatz auffangen.

Richtwerte für Standardfertiger bei 1,6 mm Platte, beim Fertiger prüfen:
- Kleinste Bohrung für Vias: 0,3 mm Standard, 0,2 mm oft möglich, teils mit Aufpreis.
- Restring für Vias: je nach Fertiger mindestens etwa 0,1–0,13 mm, besser 0,15 mm.
- Restring für bedrahtete Bauteile (THT): mindestens etwa 0,25 mm, besser mehr, damit die Lötstelle gut wird.
- Bohrung für THT-Bauteile: größter Drahtdurchmesser plus etwa 0,2–0,3 mm; bei Vierkantstiften die Diagonale nehmen.
- Abstand Bohrung zu Kupfer anderer Netze: mindestens etwa 0,25–0,3 mm.
- Nicht durchkontaktierte Bohrungen (NPTH), etwa für Schrauben, separat kennzeichnen.

Beachte, ob der Fertiger den angegebenen Durchmesser als Bohrwerkzeug oder als Enddurchmesser nach dem Verkupfern versteht. Langlöcher (Slots) sind bei vielen Fertigern möglich, haben aber eigene Mindestbreiten, oft um 0,5–0,8 mm.

## Lötstopp und Bestückungsdruck
Lötstoppmaske und Bestückungsdruck (Silkscreen) sind die beiden Druckschichten über dem Kupfer einer Leiterplatte und haben eigene Fertigungsgrenzen.

Lötstoppmaske, Richtwerte beim Fertiger prüfen:
- Maskenöffnung um Pads: etwa 0,05 mm (2 mil) größer als das Pad je Seite.
- Lötstopp-Steg zwischen zwei Pads: mindestens etwa 0,1 mm bei grüner Maske; andere Farben wie Schwarz oder Weiß brauchen oft mehr.
- Der Padabstand muss mindestens Steg plus zweimal Maskenerweiterung betragen, etwa 0,1 + 2 × 0,05 = 0,2 mm.
- Ist der Abstand zwischen Pads zu klein für einen Steg, öffnet der Fertiger die Maske über der ganzen Padreihe. Dann fehlt der Schutz gegen Lotbrücken.

Bestückungsdruck, Richtwerte:
- Linienbreite mindestens etwa 0,15 mm.
- Texthöhe mindestens etwa 0,8–1,0 mm, gut lesbar ab 1,0 mm.
- Kein Druck auf Pads und offenem Kupfer; der Fertiger schneidet ihn sonst ab, oder er stört die Lötstelle.

Referenzbezeichner, Pin-1-Markierungen und Polaritätszeichen sollen nach dem Bestücken sichtbar bleiben, also neben das Bauteil und nicht darunter.

## Panelisierung (Nutzen)
Panelisierung bedeutet, mehrere Leiterplatten zu einem größeren Nutzen zusammenzufassen, damit Fertigung und Bestückungsautomat sie effizient verarbeiten können. Kleine Platinen unter etwa 50 × 50 mm lassen sich einzeln schlecht bestücken; im Nutzen werden sie gemeinsam gedruckt, bestückt und gelötet und erst danach getrennt.

Zwei übliche Trennverfahren:
- V-Ritzung (V-Score): Von beiden Seiten wird mit einem V-förmigen Messer eine Nut geritzt; es bleibt ein Reststeg von etwa einem Drittel der Plattendicke. Nur gerade, durchgehende Schnitte möglich, sehr platzsparend. Kupfer braucht Abstand zur Ritzlinie, Richtwert 0,4–0,5 mm; Keramikkondensatoren (MLCC) wegen Biegerissen beim Brechen deutlich weiter weg, grob 3 mm und mehr, und parallel zur Bruchkante ausrichten.
- Stege mit Perforation (Mouse Bites): Platinen hängen über schmale Stege mit kleinen Bohrungen am Rahmen. Beliebige Konturen möglich, nach dem Brechen bleiben kleine Reste am Rand.

Weitere Elemente eines Nutzens: Randstreifen (Rails) von etwa 5–10 mm für den Transport im Automaten, globale Passermarken und Werkzeugbohrungen auf den Rails. Viele Fertiger bieten an, den Nutzen selbst zu erstellen; dann deren Vorgaben beachten.

## Oberflächen: HASL, ENIG und OSP
Die Oberfläche einer Leiterplatte schützt das freiliegende Kupfer der Pads vor Oxidation und bestimmt, wie gut sich die Pads löten lassen. Die häufigsten Oberflächen:
- HASL (Heißluftverzinnung): Die Platte wird in flüssiges Lot getaucht und mit Heißluft abgeblasen. Günstig, gut lötbar, robust. Es gibt eine bleihaltige und eine bleifreie Variante; für Produkte unter RoHS bleifrei wählen. Nachteil: unebene Oberfläche, problematisch bei Feinraster ab etwa 0,5 mm und feiner und bei BGAs.
- ENIG (chemisch Nickel, Immersionsgold): Dünne Goldschicht über Nickel. Sehr eben, lange lagerfähig, gut für Feinraster, BGA und Kontaktflächen. Teurer; seltener Fehler ist der sogenannte Black Pad, eine beim Vergolden korrodierte Nickeloberfläche, die zu spröden Lötstellen führt.
- OSP (organische Schutzschicht): Sehr eben und günstig, aber kurze Lagerfähigkeit und empfindlich bei mehreren Lötdurchgängen.

Für Steckkontakte, die oft gesteckt werden, gibt es Hartgold; das ist ein eigener, teurer Prozess.

## Entscheidung: HASL oder ENIG?
Für einfache Platinen mit Bauteilen ab etwa 0,65 mm Raster ist bleifreies HASL meist die richtige Wahl. Begründung: Es ist günstig, bei allen Standardfertigern verfügbar, gut lötbar und für Handlöten und Reflow geeignet.

ENIG ist die bessere Wahl, wenn mindestens einer dieser Punkte zutrifft:
- Feinraster-Bauteile mit 0,5 mm Raster und feiner, QFN mit kleinen Pads oder BGAs, weil HASL zu uneben ist und die Lotpaste nicht gleichmäßig aufliegt.
- Flächen, die als Kontakt dienen, etwa Tasterflächen oder Federkontakte.
- Längere Lagerung der unbestückten Platinen.
- Hohe Ansprüche an Planarität; für Drahtbonden gibt es eigene Oberflächen (etwa ENEPIG), beim Fertiger klären.

Risiken und Alternativen: ENIG kostet mehr und hat das seltene Black-Pad-Risiko. Bleihaltiges HASL lötet etwas leichter, ist für Produkte unter RoHS aber nicht zulässig. OSP ist eben und günstig, aber nur für schnelle Weiterverarbeitung geeignet. Bei automatischer Bestückung mit Feinraster lieber gleich ENIG wählen, als Lötfehler zu riskieren.

## Entscheidung: Mit welchen Designregeln startest du?
Für neue Projekte empfiehlt sich ein Regelsatz mit Standardwerten statt Mindestwerten. Begründung: Standardwerte lassen Reserve für Fertigungstoleranzen, vermeiden Aufpreise und sind bei fast allen Fertigern ohne Rückfrage machbar. Mindestwerte nur lokal und bewusst einsetzen.

Bewährte Startwerte für eine 2- oder 4-Lagen-Platine mit 35 µm Kupfer, beim Fertiger prüfen:
- Bahn und Abstand: 0,15–0,2 mm; Mindestwert lokal 0,127 mm.
- Via: 0,3 mm Bohrung, 0,6 mm Pad.
- Kupfer zum Rand: 0,3 mm, bei V-Ritzung 0,5 mm.
- Lötstopp-Erweiterung: 0,05 mm, Steg mindestens 0,1 mm.
- Bestückungsdruck: Linie 0,15 mm, Text 1,0 mm hoch.
- Plattendicke 1,6 mm, Kupfer 35 µm.

Alternativen: Für sehr dichte Designs die Mindestwerte des Fertigers übernehmen und dafür höhere Kosten oder einen spezialisierten Fertiger einplanen. Risiko bei zu großzügigen Regeln: Feinraster-ICs lassen sich nicht mehr anschließen. Deshalb Regeln vor dem Routing festlegen und nicht nachträglich lockern.

## Typische Fehler
Typische Fehler bei der Fertigungsgerechtheit von Leiterplatten:
- Mindestwerte des Fertigers überall verwendet statt nur dort, wo nötig, mit erhöhter Ausfallquote als Folge.
- Designregeln erst nach dem Routing eingestellt, sodass der DRC hunderte Verstöße meldet.
- Kupfer zu nah am Platinenrand oder an der V-Ritzung; beim Fräsen oder Brechen wird Kupfer freigelegt oder beschädigt.
- Bestückungsdruck auf Pads oder unter Bauteilen, sodass Bezeichner nach dem Bestücken unsichtbar sind.
- Fehlende Lötstopp-Stege zwischen Feinraster-Pads, dadurch Lotbrücken.
- HASL bei BGAs oder sehr feinem Raster.
- Platinenkontur nicht geschlossen oder auf der falschen Lage, sodass der Fertiger rückfragen muss.
- Bohrdatei und Gerber nicht mit einem Viewer kontrolliert, bevor bestellt wird.
- Kleine Einzelplatinen ohne Nutzen zur automatischen Bestückung gegeben.

```quiz
F: Welche Bahnbreite und welchen Abstand nimmst du als Standard bei 35 µm Kupfer, und warum nicht den Mindestwert?
E: 0,15|0.15|0,2|0.2|6 mil|6mil|8 mil|8mil ; reserve|toleranz|aufpreis|ausfall|kosten|rückfrage|puffer
F: Wie groß sollte ein Lötstopp-Steg zwischen zwei Pads bei grüner Maske mindestens sein?
E: 0,1|0.1|4 mil|4mil|100 µm|100µm|100 um
F: Welche Oberfläche wählst du für eine Platine mit BGA oder Feinraster von 0,5 mm, und warum?
E: enig|gold ; eben|plan|flach
F: Welche zwei üblichen Verfahren gibt es, Platinen aus einem Nutzen zu trennen?
E: v-ritz|v-score|ritz|v-nut ; steg|mouse|perfor|tab
F: Welche Mindesthöhe sollte Text im Bestückungsdruck ungefähr haben?
E: 0,8|0.8|1 mm|1mm|1,0|1.0
F: Warum ist HASL bei Feinraster-Bauteilen problematisch?
E: uneben|nicht eben|nicht plan|ungleichm|wölb|buckel|dicke schwankt|planar
```
