---
id: vias-bohrungen
titel: Vias und Bohrungen
stand: 1
---
# Vias und Bohrungen

## Was ist ein Via?
Ein Via (Durchkontaktierung) ist eine gebohrte und innen verkupferte Bohrung, die Leiterbahnen oder Flächen auf verschiedenen Kupferlagen einer Leiterplatte elektrisch verbindet. Beim Standardprozess wird durch die ganze Platte gebohrt, dann wird die Bohrwand chemisch leitfähig gemacht und galvanisch verkupfert. Die Hülsenstärke liegt typisch bei etwa 18–25 µm Kupfer, je nach Fertiger. Ein Via besteht aus drei Teilen:
- der Bohrung mit Hülse (Enddurchmesser nach dem Verkupfern),
- dem Pad (Ring aus Kupfer) auf jeder Lage, auf der das Via angeschlossen ist,
- der Freistellung (Antipad) in Flächen, mit denen das Via nicht verbunden sein soll.

Neben normalen Signal-Vias gibt es thermische Vias, die Wärme von einem Bauteil-Wärmepad in innere oder untere Kupferflächen leiten, und Stitching-Vias, die Masseflächen auf mehreren Lagen eng miteinander verbinden. Vias sind nicht kostenlos: jedes Via ist eine zusätzliche Bohrung, verursacht eine kleine Induktivität (bei 1,6 mm Plattendicke und 0,3 mm Bohrung grob 1 nH, je nach Länge und Rückstrompfad etwa 0,5–1,5 nH) und nimmt auf allen Lagen Platz weg.

## Restring und Bohrdurchmesser
Der Restring (Annular Ring) ist die Kupferbreite zwischen Bohrungsrand und Außenrand des Via-Pads. Er wird so berechnet: Restring = (Pad-Durchmesser − Bohrdurchmesser) / 2. Ein Via mit 0,3 mm Bohrung und 0,6 mm Pad hat also 0,15 mm Restring. Der Restring muss den Versatz der Bohrmaschine gegenüber dem Kupferbild auffangen; ist er zu klein, bricht die Bohrung seitlich aus dem Pad aus und die Verbindung wird unzuverlässig.

Richtwerte für Standardfertiger (immer beim Fertiger prüfen):
- Bohrung 0,3 mm, Pad 0,6 mm: günstiger, sicherer Standard.
- Bohrung 0,2 mm, Pad 0,45 mm: geht bei vielen Fertigern, teils mit Aufpreis.
- Restring je nach Fertiger mindestens etwa 0,1–0,13 mm; 0,15 mm und mehr gibt Reserve. Die Variante 0,2/0,45 mm hat nur 0,125 mm und liegt damit nahe an der Grenze.

Wichtig ist auch das Aspektverhältnis aus Plattendicke zu Bohrdurchmesser. Standardprozesse schaffen etwa 8:1 bis 10:1 zuverlässig. Bei 1,6 mm Platte ist 0,2 mm Bohrung (8:1) die übliche Untergrenze. Dickere Platten brauchen größere Bohrungen, weil sich lange, enge Bohrungen schlecht verkupfern lassen.

## Strombelastbarkeit von Vias
Die Strombelastbarkeit eines Vias hängt von der Hülsenstärke, dem Bohrdurchmesser, der Plattendicke und der Kühlung durch angeschlossene Flächen ab. Die Hülse ist ein kurzer Kupferzylinder; ihr Querschnitt ist Umfang mal Hülsenstärke. Bei 0,3 mm Bohrung und etwa 20 µm Hülse ergibt das rund 0,02 mm², also ungefähr so viel wie eine 0,5 mm breite Bahn mit 35 µm Kupfer (0,0175 mm²).

Konservative Richtwerte für 1,6 mm Platte, ca. 20 µm Hülse, 10 °C Erwärmung:
- 0,3 mm Bohrung: etwa 0,5–1 A je Via, für Auslegung 0,5 A ansetzen.
- 0,5 mm Bohrung: etwa 1–1,5 A je Via.

Für höhere Ströme werden mehrere Vias parallel gesetzt, zum Beispiel 4–6 Vias mit 0,3 mm für 2–3 A. Parallele Vias senken außerdem Widerstand und Induktivität. Weil Vias kurz sind und von Kupferflächen gekühlt werden, sind die Werte oft unkritischer als bei Bahnen; der Engpass ist häufig die Bahn, die zum Via führt. Für genaue Werte die Methoden nach IPC-2152 oder einen Rechner des Fertigers nutzen und die tatsächliche Hülsenstärke beim Fertiger erfragen.

## Tenting, Plugging und Füllen
Tenting, Plugging und Füllen beschreiben, wie ein Via gegen Lötstopplack, Lot und Verschmutzung geschützt wird.
- Offen: Die Lötstoppmaske ist über dem Via geöffnet. Das Via ist als Messpunkt nutzbar, kann aber Lot aufnehmen und bei Lötzinn in der Nähe Brücken bilden.
- Tenting (abgedeckt): Lötstopplack spannt sich über das Via. Günstig und Standard bei vielen Fertigern. Bei größeren Bohrungen (über etwa 0,5 mm) reißt der Lackfilm leicht, und es können Chemikalien eingeschlossen werden.
- Plugging (verstopft): Die Bohrung wird mit Harz oder Lack teilweise oder ganz gefüllt, dann übermaskiert. Verhindert, dass Lot oder Flussmittel durchläuft, wichtig unter BGAs und nahe Pads.
- Gefüllt und überkupfert: Die Bohrung wird mit Harz gefüllt, plan geschliffen und darüber verkupfert. Nur so kann man direkt auf dem Via löten.

Die Varianten sind in IPC-4761 eingeteilt. Für einfache Platinen reicht Tenting; welche Variante ein Fertiger standardmäßig macht und was sie kostet, beim Fertiger prüfen.

## Via-in-Pad
Via-in-Pad bedeutet, dass ein Via direkt im Lötpad eines Bauteils sitzt, statt über eine kurze Bahn daneben. Das spart Platz, verkürzt den Strompfad und senkt die Induktivität, was bei BGAs mit kleinem Raster, bei Hochfrequenz und bei Entkoppelkondensatoren hilft.

Das Problem: Ein offenes Via im Pad saugt beim Reflow Lot durch die Bohrung weg (Lot-Wicking). Die Lötstelle bekommt zu wenig Lot, es entstehen Hohlräume, und auf der Rückseite tritt Lot aus. Deshalb muss ein Via im Pad gefüllt und überkupfert werden (oft VIPPO genannt). Das ist ein Zusatzprozess und kostet merklich mehr.

Eine Ausnahme sind thermische Vias im großen Wärmepad von QFN- oder Leistungsgehäusen. Dort werden häufig offene Vias mit kleiner Bohrung (0,2–0,3 mm) eingesetzt; das Lot-Wicking wird hingenommen oder durch Abdecken der Vias auf der Rückseite und eine gefensterte Pastenmaske begrenzt. Für Signalpads an Feinraster-Bauteilen, wenn keine Füllung bestellt wird, gilt: Via-in-Pad vermeiden und stattdessen eine kurze Bahn (Dogbone) zum Via legen, in BoardLab im 45°- oder 90°-Winkel vom Pad weg.

## Blind-, Buried- und Microvias
Blind-, Buried- und Microvias sind Vias, die nicht durch die ganze Leiterplatte gehen.
- Blind Via: verbindet eine Außenlage mit einer oder mehreren Innenlagen, ist aber auf der anderen Außenseite nicht sichtbar.
- Buried Via: verbindet nur Innenlagen und ist von außen unsichtbar.
- Microvia: lasergebohrtes, sehr kleines Blind Via (etwa 0,1 mm), meist nur über eine Lage; typisch für HDI-Platinen.

Vorteil: Auf den Lagen, die das Via nicht erreicht, bleibt Platz frei. Das ermöglicht Fanout von BGAs mit 0,5 mm Raster und darunter und sehr dichte Bestückung, etwa in Handys.

Nachteil: Sie erfordern sequenzielles Verpressen oder Laserbohren, also mehrere Fertigungsschritte. Kosten und Lieferzeit steigen deutlich, die Zahl geeigneter Fertiger sinkt, und Fehler sind schwer zu prüfen. Für Platinen mit Bauteilen bis etwa 0,8 mm Raster sind sie fast nie nötig; ein guter Lagenaufbau mit durchgehenden Vias reicht.

## Entscheidung: Welche Via-Größe nimmst du?
Für die meisten Platinen ist eine Standard-Durchkontaktierung mit 0,3 mm Bohrung und 0,6 mm Pad die richtige Wahl. Begründung: Sie liegt bei praktisch allen Fertigern im günstigsten Standardprozess, hat ausreichend Restring (0,15 mm), lässt sich bei 1,6 mm Platte sicher verkupfern und trägt grob 0,5–1 A.

Faustregeln:
- Signal-Vias: 0,3/0,6 mm als Vorgabe; 0,2/0,45 mm nur, wenn der Platz es erzwingt (Feinraster, dichte Bereiche) und der Fertiger es ohne großen Aufpreis kann.
- Leistung: lieber mehrere 0,3-mm-Vias parallel als ein einzelnes großes; als Richtwert 0,5 A je Via ansetzen.
- Thermische Vias unter Wärmepads: 0,3 mm Bohrung im Raster von etwa 1,0–1,2 mm.
- Blind/Buried nur bei BGA unter etwa 0,65 mm Raster oder extremer Dichte.

Alternativen und Risiken: Kleinere Bohrungen sparen Platz, erhöhen aber Kosten und Ausfallrisiko durch dünne Hülsen. Größere Vias kosten Platz in Flächen und zerschneiden Masseflächen, wenn viele nebeneinander stehen. Mischung mehrerer Bohrdurchmesser ist erlaubt, jede zusätzliche Werkzeuggröße kann aber den Preis erhöhen.

## Entscheidung: Tenting oder offene Vias?
Für normale Signal- und Massevias empfiehlt sich Tenting, also mit Lötstopplack abgedeckte Vias. Begründung: Abgedeckte Vias verhindern Lotbrücken zu benachbarten Pads, schützen vor Korrosion und sind bei Standardfertigern ohne Aufpreis möglich.

Wann anders entscheiden:
- Offene Vias, wenn sie als Messpunkt dienen sollen oder bewusst Lot aufnehmen dürfen. Dann ausreichend Abstand zu Lötpads halten.
- Plugging oder gefüllte Vias unter BGAs und bei Vias nahe an Pads, damit kein Lot oder Flussmittel durchläuft.
- Gefüllt und überkupfert, wenn ein Via im Lötpad sitzt (Via-in-Pad).

Risiken: Tenting über großen Bohrungen ab etwa 0,5 mm hält schlecht; der Lack kann reißen und Flussmittel einschließen. Einseitiges Tenting kann Flüssigkeit in der Bohrung einsperren. Wie der Fertiger Tenting ausführt und welche Bohrgrößen er sicher abdeckt, beim Fertiger prüfen.

## Kosten von Vias und Bohrungen
Die Kosten von Vias und Bohrungen hängen vor allem von der kleinsten Bohrung, der Art der Vias und der Zahl der Bohrungen ab. Bei Standardfertigern gilt grob:
- Bohrungen ab 0,3 mm und durchgehende Vias sind im Grundpreis enthalten.
- Kleinere Bohrungen (0,2–0,25 mm) können Aufpreis kosten, weil dünnere Bohrer langsamer arbeiten und öfter brechen.
- Gefüllte und überkupferte Vias (Via-in-Pad) kosten deutlich extra.
- Blind-, Buried- und Microvias machen die Platine typischerweise um ein Vielfaches teurer und verlängern die Lieferzeit.

Die bloße Zahl der Vias spielt bei Kleinserien kaum eine Rolle, kann bei Großserien aber über die Bohrzeit messbar werden. Teurer als viele Vias ist meist ein unnötig kleiner Mindestdurchmesser. Deshalb lohnt es sich, die kleinste Bohrung im Projekt bewusst zu wählen und einheitlich zu halten. Aktuelle Preise und Grenzen beim Fertiger prüfen, da sie sich ändern.

## Typische Fehler
Typische Fehler bei Vias und Bohrungen auf Leiterplatten:
- Zu kleiner Restring: Pad nur 0,1 mm größer als die Bohrung, sodass die Bohrung bei Versatz ausbricht.
- Offene Vias im Lötpad ohne Füllung: Lot wird weggesaugt, die Lötstelle wird schwach oder es entstehen Hohlräume.
- Ein einzelnes Via für einen Leistungspfad von mehreren Ampere: Engstelle mit Erwärmung und Spannungsabfall.
- Vias zu nah am Pad ohne Lötstopp-Steg: Lot läuft ins Via, Bauteile verschieben sich oder bekommen zu wenig Lot.
- Viele Vias in einer Reihe zerschneiden die Massefläche auf einer Innenlage und unterbrechen den Rückstrompfad.
- Bohrung kleiner als der Fertiger kann, oder Aspektverhältnis über etwa 10:1.
- Via-zu-Pad- und Via-zu-Via-Abstand unter dem Mindestabstand des Fertigers; der DRC muss Vias wie Kupfer prüfen.
- Verwechslung von Bohrdurchmesser und Enddurchmesser: Manche Fertiger bohren größer, um die Verkupferung auszugleichen, andere erwarten den Enddurchmesser; beim Fertiger prüfen.
- Lagenwechsel schneller Signale ohne Masse-Via in der Nähe, sodass der Rückstrom keinen kurzen Weg findet.

```quiz
F: Wie berechnet sich der Restring eines Vias, und wie groß ist er bei 0,3 mm Bohrung und 0,6 mm Pad?
E: pad|durchmesser|restring ; 0,15|0.15
F: Welche Via-Größe nimmst du als Standard für Signal-Vias auf einer 1,6 mm Platte, und warum?
E: 0,3|0.3 ; 0,6|0.6 ; standard|günstig|gunstig|restring|kosten|fertiger|sicher
F: Wie führst du einen Strom von 3 A über Vias auf eine andere Lage?
E: mehrere|parallel|vier|fünf|sechs
F: Warum darf ein offenes Via nicht einfach im Lötpad eines Feinraster-Bauteils sitzen, und was ist die Lösung?
E: lot|wick|saug ; gefüllt|füll|vippo|dogbone|überkupfer
F: Was ist der Unterschied zwischen einem Blind Via und einem Buried Via?
E: außen|aussen ; innen
F: Was nimmst du für normale Signal-Vias: Tenting oder offene Vias, und warum?
E: tent|abgedeckt|lötstopp|lack ; brücke|brucke|korros|kurzschl|schutz|schütz
```
