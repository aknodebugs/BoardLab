---
id: entwurfsablauf
titel: Entwurfsablauf vom Schaltplan bis zur Bestellung
stand: 1
---
# Entwurfsablauf vom Schaltplan bis zur Bestellung

## Überblick über den Entwurfsablauf
Der Entwurfsablauf einer Leiterplatte führt in festen Schritten vom Schaltplan bis zur Bestellung. Eine bewährte Reihenfolge ist:
1. Anforderungen klären: Funktion, Versorgung, Schnittstellen, Gehäuse, Stückzahl, Budget.
2. Bauteile auswählen nach Funktion, Verfügbarkeit und Fertigung.
3. Schaltplan zeichnen und mit dem ERC (Electrical Rule Check) prüfen.
4. Footprints zuordnen und mit dem Datenblatt abgleichen.
5. Platinenkontur, Lagenaufbau und Designregeln des Fertigers festlegen.
6. Platzieren: Steckverbinder und Mechanik zuerst, dann kritische Bauteile, dann Entkopplung und den Rest.
7. Routing: Leistung und Masse vor Signalen, kritische Signale vor unkritischen.
8. DRC (Design Rule Check) ausführen und alle Fehler beheben.
9. Review mit Checkliste, idealerweise durch eine zweite Person.
10. Fertigungsdaten erzeugen (Gerber, Bohrdaten, Stückliste, Bestückungsdatei), im Viewer prüfen und bestellen.

Die Reihenfolge ist wichtig, weil frühe Entscheidungen spätere einschränken. Ein falsch platzierter Steckverbinder kann das ganze Routing entwerten. Rücksprünge sind normal, etwa wenn beim Platzieren klar wird, dass ein Bauteil in anderem Gehäuse besser passt.

## Schaltplan und ERC
Der Schaltplan ist die verbindliche Beschreibung der Schaltung; die Leiterplatte wird aus seiner Netzliste abgeleitet. Ein guter Schaltplan ist in Funktionsblöcke gegliedert (Versorgung, Mikrocontroller, Schnittstellen), hat eindeutige Netznamen und enthält an jedem Bauteil Wert, Gehäuse und bei Bedarf Spannungs- oder Leistungsangaben.

Der ERC (Electrical Rule Check) prüft den Schaltplan auf formale Fehler, bevor er ins Layout geht. Typische Meldungen:
- unverbundene Pins, die verbunden sein müssten,
- Ausgänge, die gegeneinander arbeiten,
- Versorgungspins ohne treibende Quelle,
- Netze mit nur einem Anschluss, oft Tippfehler im Netznamen.

Absichtlich offene Pins werden mit einer Nicht-verbunden-Markierung versehen, damit der ERC sauber bleibt. Der ERC findet nur formale Fehler; ob ein Widerstandswert stimmt oder ein Pegel passt, prüft er nicht. Deshalb gehört zum Schaltplan auch ein inhaltliches Review: Pinbelegung gegen Datenblatt, Spannungsfestigkeit, Pull-ups, Reset- und Boot-Beschaltung, Schutzbeschaltung an Steckverbindern.

## Platzierung: Steckverbinder und Mechanik zuerst
Beim Platzieren von Bauteilen auf einer Leiterplatte kommen Steckverbinder und mechanisch festgelegte Teile zuerst. Dazu gehören Buchsen, Stiftleisten, Taster, LEDs mit Gehäuseöffnung, Displays, Befestigungsbohrungen und alles, was zu einem Gehäuse oder einer anderen Platine passen muss. Ihre Lage ist durch die Mechanik vorgegeben und kann später kaum noch geändert werden.

Danach folgen die kritischen Bauteile:
- Schaltregler mit Spule, Eingangs- und Ausgangskondensator als kompakte Gruppe mit kurzer Stromschleife,
- Mikrocontroller und Quarz, der Quarz möglichst nah an den Pins,
- Bauteile schneller Schnittstellen nahe ihrem Steckverbinder,
- Leistungsbauteile mit Platz für Kühlfläche und Abstand zu wärmeempfindlichen Teilen.

Dann werden Entkoppelkondensatoren direkt an die Versorgungspins der ICs gesetzt, und zuletzt kommen unkritische Bauteile wie Pull-ups oder Status-LEDs. Bauteile in 0° oder 90° platzieren und nach Funktionsblöcken gruppieren, so wie im Schaltplan. Vor dem Routing lohnt ein Blick auf die Luftlinien (Ratsnest): Viele sich kreuzende Linien zeigen, dass Bauteile gedreht oder getauscht werden sollten.

## Entkopplung beim Platzieren
Entkoppelkondensatoren versorgen ICs bei schnellen Stromspitzen und müssen deshalb beim Platzieren direkt nach den kritischen Bauteilen gesetzt werden, nicht erst am Ende. Ihre Wirkung hängt neben Wert und Gehäuse stark von der Länge der Verbindung zum Versorgungspin und zur Masse ab, weil jeder Millimeter Leitung und jedes Via Induktivität hinzufügt.

Bewährte Regeln:
- Je Versorgungspin ein Kondensator, typisch 100 nF in 0402 oder 0603, so nah wie möglich am Pin, meist unter 2–3 mm.
- Zusätzlich je IC oder Versorgungsgruppe ein größerer Kondensator, etwa 1–10 µF.
- Der Strom soll vom Kondensator zuerst zum Pin fließen; also Kondensator zwischen Versorgungseinspeisung und Pin legen.
- Masseanschluss des Kondensators mit kurzer Bahn und eigenem Via direkt zur Massefläche führen.
- Auf 4-Lagen-Platinen mit Masse- und Versorgungsflächen kann der Kondensator auch auf der Rückseite unter dem IC sitzen.

Werte und Anzahl stehen oft im Datenblatt des ICs und haben Vorrang. Wer Entkopplung zuletzt platziert, findet meist keinen Platz mehr in Pinnähe und bekommt lange Zuleitungen, die die Wirkung stark verschlechtern.

## Routing: Leistung vor Signal
Beim Routing einer Leiterplatte werden zuerst Leistungs- und Massepfade sowie kritische Signale verlegt, danach unkritische Signale. Leistungspfade brauchen breite Bahnen oder Flächen und kurze Wege; werden sie zuletzt verlegt, bleiben nur schmale Umwege übrig, die sich erwärmen und Spannung verlieren.

Bewährte Reihenfolge:
1. Massekonzept festlegen: durchgehende Massefläche, bei 4 Lagen eine ganze Innenlage.
2. Leistungspfade: Eingang, Schaltregler-Schleife, Versorgungsverteilung, mit Bahnbreite nach Strom (Richtwerte nach IPC-2152).
3. Kritische Signale: Takte, Quarz, schnelle Schnittstellen mit Impedanzvorgabe (etwa USB 2.0 High-Speed mit 90 Ω differenziell), analoge Messsignale.
4. Übrige Signale, gern mit Autorouter, danach von Hand nachbessern.

In BoardLab werden Bahnen nur in 0°, 45° und 90° verlegt; Richtungswechsel um 90° werden üblicherweise mit zwei 45°-Knicken ausgeführt. Signale nicht über Lücken in der Massefläche führen, weil der Rückstrom sonst einen Umweg nehmen muss. Lagenwechsel schneller Signale mit einem Masse-Via in der Nähe begleiten.

## DRC und Review vor der Bestellung
DRC und Review sind die letzten Prüfungen einer Leiterplatte vor der Bestellung. Der DRC (Design Rule Check) vergleicht das Layout mit den eingestellten Designregeln: Abstände, Bahnbreiten, Bohrungen, Restringe, unverbundene Netze, Kupfer am Rand. Er muss ohne Fehler durchlaufen; jede bewusst akzeptierte Ausnahme wird begründet und dokumentiert.

Der DRC findet aber nur, was in Regeln steckt. Ein Review mit Checkliste ergänzt ihn:
- Footprints, Pin-1-Lage und Pinbelegung gegen Datenblatt geprüft?
- Steckverbinder an der richtigen Stelle und richtig herum, mit Gehäuse-Modell abgeglichen?
- Bahnbreiten für die Ströme ausreichend, Entkopplung nah an den Pins?
- Luft- und Kriechstrecken bei höheren Spannungen eingehalten?
- Bestückungsdruck lesbar, Polaritäten markiert, Prüfpunkte vorhanden?
- Kupferflächen nach der letzten Änderung neu gefüllt und DRC danach wiederholt?
- Gerber- und Bohrdaten in einem unabhängigen Viewer geprüft?

Am wirksamsten ist ein Review durch eine zweite Person oder zumindest nach einem Tag Abstand. Fehler, die hier gefunden werden, kosten Minuten; nach der Fertigung kosten sie eine neue Platinenrunde mit Wochen Verzögerung.

## Bauteilauswahl nach Verfügbarkeit
Die Bauteilauswahl für eine Leiterplatte richtet sich nicht nur nach den elektrischen Daten, sondern ebenso nach Verfügbarkeit, Fertigung und Lebensdauer. Ein perfektes Bauteil nützt nichts, wenn es monatelang nicht lieferbar ist oder abgekündigt wird.

Worauf achten:
- Lagerbestand bei mehreren Distributoren, nicht nur bei einem.
- Lebenszyklus-Status: aktiv, nicht für Neuentwicklungen empfohlen (NRND) oder abgekündigt (EOL).
- Gehäuse, das der Bestücker verarbeiten kann; für Handlöten eher 0603 statt 0402 und keine Gehäuse ohne sichtbare Anschlüsse.
- Bei Bestückungsdiensten deren Lagerteile bevorzugen. Manche Dienste unterscheiden Basis-Teile, die fest im Automaten gerüstet sind, und erweiterte Teile, für die je Sorte eine Rüstgebühr anfällt. Viele Basis-Teile senken die Kosten deutlich, besonders bei Kleinserien.
- Passive Standardwerte aus gängigen Reihen (E12, E24) nutzen und Werte vereinheitlichen, etwa überall 10 kΩ als Pull-up und 100 nF zur Entkopplung.

Weniger verschiedene Sorten bedeuten weniger Rüstaufwand, einfacheren Einkauf und weniger Bestückfehler.

## Entscheidung: Welches Bauteil nimmst du, wenn mehrere passen?
Wenn mehrere Bauteile elektrisch passen, nimm das, das gut verfügbar ist, eine Zweitquelle hat und beim Bestücker als Basis- oder Lagerteil geführt wird. Begründung: Verfügbarkeit und Fertigbarkeit entscheiden über Kosten und Lieferzeit oft mehr als kleine Unterschiede in den Daten.

Faustregeln:
- Zweitquelle: Bauteile mit pin- und funktionsgleichen Alternativen anderer Hersteller bevorzugen. Bei Widerständen und Kondensatoren in Standardgehäusen ist das fast immer gegeben, bei ICs selten. Wo es keine Zweitquelle gibt, Footprint so wählen, dass ein Ersatztyp passt, oder einen Vorrat einplanen.
- Verbreitete Typen: Gängige Bauteile, etwa Standard-Spannungsregler, Logikbausteine oder Operationsverstärker, die viele Hersteller anbieten, sind meist besser verfügbar und gut dokumentiert. Datenblattwerte wie Dropout oder Stabilität mit Keramikkondensatoren trotzdem prüfen.
- Basis-Teile beim Bestücker: senken Rüstkosten; ein erweitertes Teil nur dann, wenn kein Basis-Teil die Anforderung erfüllt.
- Reserve: Spannungs- und Leistungsdaten mit Abstand wählen, etwa Kondensatoren mit dem 1,5- bis 2-fachen der Betriebsspannung, Tantal mindestens 2-fach; bei Keramik (X5R/X7R) zusätzlich den Kapazitätsverlust durch Gleichspannung (DC-Bias) beachten.

Risiken: Ein exotisches Bauteil kann das Projekt blockieren, wenn es nicht lieferbar ist. Umgekehrt kann ein Basis-Teil knapp an den Grenzen liegen; dann ist ein besser passendes erweitertes Teil die richtige Wahl.

## Fertigungsdaten und Bestellung
Fertigungsdaten sind die Dateien, die der Leiterplattenfertiger und der Bestücker zur Herstellung einer Baugruppe brauchen. Dazu gehören:
- Gerber-Dateien für jede Kupferlage, Lötstopp, Bestückungsdruck, Pastenmaske und Platinenkontur,
- Bohrdatei (meist Excellon), getrennt oder gekennzeichnet nach durchkontaktiert und nicht durchkontaktiert,
- Stückliste (BOM) mit Referenzbezeichnern, Werten, Gehäuse und Herstellerteilenummer oder Bestellnummer des Bestückers,
- Bestückungsdatei (Pick-and-Place, CPL) mit Position, Drehung und Seite jedes Bauteils,
- bei Bedarf Lagenaufbau, Impedanzvorgaben und Hinweise zu Oberfläche oder Plattendicke.

Vor der Bestellung alle Daten in einem unabhängigen Gerber-Viewer öffnen und prüfen: Sind alle Lagen da, stimmt die Kontur, passen Bohrungen zu den Pads? Beim Bestücker die Bauteilvorschau kontrollieren, denn die Drehung einzelner Bauteile weicht oft zwischen Bibliothek und Bestückerdatenbank ab. Bei einem ersten Muster lieber kleine Stückzahl bestellen und die Baugruppe vollständig in Betrieb nehmen, bevor eine größere Serie folgt.

## Typische Fehler
Typische Fehler im Entwurfsablauf vom Schaltplan bis zur Bestellung:
- ERC-Warnungen ignoriert, dadurch unverbundene Versorgungspins oder vertippte Netznamen auf der Platine.
- Footprint nicht mit Datenblatt abgeglichen, Pinbelegung oder Gehäusegröße falsch.
- Steckverbinder erst am Ende platziert; danach passt die Platine nicht ins Gehäuse oder das Routing muss neu gemacht werden.
- Entkoppelkondensatoren zuletzt gesetzt und weit weg vom IC.
- Signale zuerst geroutet, Leistungspfade dann über schmale Umwege.
- Designregeln des Fertigers erst nach dem Routing eingestellt.
- Bauteile ohne Blick auf Lagerbestand gewählt; bei der Bestellung sind sie nicht lieferbar.
- Viele verschiedene Werte und erweiterte Teile, dadurch hohe Rüstkosten.
- Keine Prüfung der Gerber-Daten und der Bauteildrehungen vor der Bestellung.
- Kein Review, weil der DRC fehlerfrei war.

```quiz
F: Welche Bauteile platzierst du auf einer neuen Platine zuerst, und warum?
E: steckverbinder|stecker|buchse|mechan ; gehäuse|gehause|vorgegeben|festgelegt|fest|änder|aender|passen
F: Was routest du zuerst: Leistungspfade oder Signale, und warum?
E: leistung|versorgung|masse ; breit|umweg|kurz|schmal|erwärm|platz|spannungsabfall
F: Wohin setzt du einen 100-nF-Entkoppelkondensator?
E: nah|direkt|kurz ; pin|anschluss|versorgung|vcc|vdd
F: Was prüft der ERC, und was prüft er nicht?
E: unverbunden|offen|formal|verbind|netz ; wert|inhalt|datenblatt|pegel|funktion
F: Welches Bauteil nimmst du, wenn mehrere elektrisch passen, und warum?
E: verfügbar|verfugbar|lager|lieferbar ; zweitquelle|alternativ|basis|bestücker|hersteller
F: Welche Dateien braucht ein Bestücker zusätzlich zu den Gerber-Daten?
E: stückliste|stuckliste|bom ; pick|bestückungsdatei|bestueckungsdatei|cpl|position|centroid
```
