---
id: schaltregler-layout
titel: Layout von Schaltreglern (Buck und Boost)
stand: 1
---
# Layout von Schaltreglern (Buck und Boost)

## Warum das Layout beim Schaltregler entscheidend ist
Beim Schaltregler bestimmt das Layout, ob die Schaltung stabil läuft und wie stark sie stört. Ein Schaltregler schaltet Ströme von einigen Ampere in wenigen Nanosekunden um. Dabei entstehen sehr hohe Stromänderungsraten (di/dt) und Spannungsänderungsraten (dU/dt). Jede Leiterbahn hat Induktivität, grob 0,5–1 nH pro Millimeter bei einer schmalen Bahn ohne nahe Massefläche. Mit U = L · di/dt ergibt schon 10 nH bei 1 A in 5 ns eine Spannungsspitze von 2 V.

Folgen eines schlechten Layouts:
- Spannungsspitzen und Überschwinger am Schaltknoten, die den Regler-IC oder die Diode überlasten.
- Gestörte Feedback-Messung, dadurch instabile Regelung, Schwingen oder falsche Ausgangsspannung.
- Hohe Störaussendung, die EMV-Prüfungen (z. B. nach CISPR 32 bzw. EN 55032) scheitern lässt.
- Störungen auf Analogsignalen, ADC und Funk.

Die Grundregel: Zuerst die Leistungsbauteile so platzieren, dass die Schleifen mit schnell wechselndem Strom möglichst klein sind, danach erst die Signale verlegen. Das Layout-Beispiel im Datenblatt des Regler-ICs ist ein guter Ausgangspunkt.

## Die heiße Schleife beim Buck-Wandler
Die heiße Schleife (hot loop) ist beim Buck-Wandler (Abwärtswandler) der Strompfad, dessen Strom bei jedem Schaltvorgang abrupt wechselt. Das ist die Schleife aus Eingangskondensator, High-Side-Schalter und Low-Side-Schalter bzw. Freilaufdiode zurück zur Masse des Eingangskondensators.

Erklärung: Ist der High-Side-Schalter an, fließt der Strom vom Eingangskondensator über den Schalter zur Spule. Ist er aus, fließt der Spulenstrom über die Diode bzw. den Low-Side-MOSFET von Masse weiter. Der Strom durch die Spule und den Ausgangskondensator bleibt dabei nahezu kontinuierlich. Der Strom im Eingangskreis springt aber zwischen null und dem vollen Laststrom. Genau diese Schleife strahlt ab und erzeugt Spitzen.

Konsequenz fürs Layout:
- Eingangskondensator (Keramik) so nah wie möglich an VIN und PGND des ICs bzw. zwischen High-Side-Schalter und Diode.
- Schleifenfläche minimieren: Hin- und Rückweg direkt nebeneinander, am besten auf derselben Lage ohne Durchkontaktierungen.
- Die Ausgangsseite (Spule zu Ausgangskondensator) ist beim Buck weniger kritisch, weil dort der Strom glatt fließt.

## Die heiße Schleife beim Boost-Wandler
Beim Boost-Wandler (Aufwärtswandler) liegt die heiße Schleife auf der Ausgangsseite, also umgekehrt wie beim Buck. Sie besteht aus Low-Side-Schalter, Diode bzw. synchronem Gleichrichter und Ausgangskondensator zurück zur Masse des Schalters.

Erklärung: Der Strom durch die Spule am Eingang fließt kontinuierlich. Ist der Schalter an, fließt der Spulenstrom über den Schalter nach Masse. Ist er aus, fließt er über die Diode in den Ausgangskondensator. Der Strom in Diode und Ausgangskondensator springt also bei jedem Schaltvorgang zwischen null und dem Spulenstrom.

Konsequenz fürs Layout:
- Ausgangskondensator (Keramik) unmittelbar an die Kathode der Diode bzw. an den VOUT-Pin des ICs und mit kurzem Weg zum Massepin des Schalters.
- Diode direkt neben Schaltknoten und Ausgangskondensator.
- Der Eingangskondensator ist beim Boost weniger kritisch, sollte aber trotzdem nahe an der Spule und am IC liegen.

Merkhilfe: Die heiße Schleife liegt immer auf der Seite, auf der der Strom pulsiert. Beim Buck ist das der Eingang, beim Boost der Ausgang. Beim Vier-Schalter-Buck-Boost gibt es zwei heiße Schleifen, eine auf jeder Seite; dort gehören Eingangs- und Ausgangskondensator gleichermaßen dicht an die Schalter.

## Entscheidung: Welches Bauteil kommt beim Platzieren zuerst?
Beim Platzieren eines Schaltreglers ist die Reihenfolge entscheidend, weil die zuerst platzierten Teile die kürzesten Wege bekommen.

Empfehlung für den Buck:
1. Regler-IC.
2. Eingangs-Keramikkondensator direkt an VIN und PGND, typisch 1–3 mm Abstand. Ein kleiner Wert (z. B. 100 nF in 0402) ganz nah, der größere Bulk-Kondensator (z. B. 10 µF) daneben.
3. Freilaufdiode (bei nicht synchronen Reglern) mit kurzer Verbindung zum Schaltknoten und zur Masse des Eingangskondensators.
4. Spule direkt am Schaltknoten-Pin.
5. Ausgangskondensatoren an der Spule, Masse zurück zur gleichen Massezone.
6. Zuletzt Feedback-Teiler, Softstart-, Kompensations- und Bootstrap-Bauteile nahe an ihren IC-Pins.

Beim Boost tauschen Eingangs- und Ausgangskondensator die Rolle: der Ausgangskondensator kommt an zweiter Stelle, eng an Diode und Schalter.

Begründung: Die heiße Schleife verträgt keine Kompromisse, die Feedback-Bauteile dagegen schon, solange ihre Leitung ruhig liegt. Risiko bei falscher Reihenfolge: Platziert man zuerst die Spule oder Steckverbinder, bleiben für den Eingangskondensator nur lange Wege, und das lässt sich später kaum korrigieren.

## Schaltknoten klein halten
Der Schaltknoten (SW, LX oder Phase) ist die Verbindung zwischen Schalter, Diode bzw. Low-Side-MOSFET und Spule. Seine Spannung springt bei jedem Takt mit Flanken von wenigen Nanosekunden: beim Buck zwischen etwa Masse und Eingangsspannung, beim Boost zwischen etwa Masse und Ausgangsspannung. Jede Kupferfläche an diesem Knoten wirkt wie eine Antenne und koppelt kapazitiv in benachbarte Leitungen und Lagen ein.

Regeln:
- Kupferfläche des Schaltknotens nur so groß wie für den Strom und die Wärmeabfuhr nötig. Kurz und breit statt lang und dünn.
- Spule direkt neben den SW-Pin setzen, damit die Verbindung nur wenige Millimeter lang ist.
- Keine empfindlichen Leitungen (Feedback, Analog, Takt) neben oder unter dem Schaltknoten, auch nicht auf benachbarten Lagen.
- Unter dem Schaltknoten liegt auf der nächsten Lage eine durchgehende Massefläche, sie schirmt nach unten ab.
- Keine Testpunkte oder Durchkontaktierungen am Schaltknoten, wenn nicht nötig.
- Bei ungeschirmten oder halbgeschirmten Spulen den Wicklungsanfang (innere Wicklung, oft mit Punkt markiert) an den Schaltknoten, damit die äußere Wicklung am ruhigen Ausgang liegt und weniger abstrahlt.

In BoardLab werden die Leiterbahnen nur unter 0°, 45° und 90° geführt; der Schaltknoten ist ohnehin besser als kurze, breite Fläche oder Polygon ausgeführt als als lange Bahn.

## Feedback-Leitung richtig führen
Die Feedback-Leitung verbindet den Ausgang über einen Spannungsteiler mit dem FB-Pin des Reglers. Der FB-Pin ist hochohmig und reagiert empfindlich auf Einkopplung. Ein Störimpuls von einigen Millivolt ergibt bereits einen merklichen Fehler, da die Referenz oft nur 0,6–1,2 V beträgt.

Regeln:
- Den Spannungsteiler direkt neben den FB-Pin setzen, sodass der hochohmige Mittelpunkt nur wenige Millimeter lang ist.
- Die Leitung vom Ausgang zum oberen Teilerwiderstand darf länger sein, weil sie niederohmig ist. Sie wird am Ausgangskondensator abgegriffen (oder am Lastpunkt, wenn dort genau geregelt werden soll), nicht an der Spule.
- Feedback-Leitung weit weg vom Schaltknoten und von der Spule führen, nicht unter der Spule hindurch.
- Masse des unteren Teilerwiderstands an die ruhige Signalmasse (AGND) des ICs, nicht in den Strompfad der Leistungsmasse.
- Kompensationsbauteile (an COMP-Pin) ebenfalls dicht am IC.

Die Leitung wird mit 0°/45°/90°-Segmenten und möglichst ohne Lagenwechsel verlegt; eine Massefläche auf der Nachbarlage schirmt sie ab.

## Masseführung beim Schaltregler
Die Masse beim Schaltregler muss die pulsierenden Ströme der heißen Schleife auf kurzem Weg zurückführen, ohne dass diese Ströme durch empfindliche Bereiche fließen.

Empfehlung für Zwei- und Mehrlagenplatinen:
- Eine durchgehende Massefläche auf der Lage direkt unter den Leistungsbauteilen. Sie bildet für die heiße Schleife einen Rückweg mit kleiner Induktivität.
- Die Massen von Eingangskondensator, Diode bzw. Low-Side-Schalter und Ausgangskondensator auf der Bestückungsseite mit einer kurzen, breiten Kupferfläche verbinden (Leistungsmasse, PGND) und mit mehreren Durchkontaktierungen zur Massefläche durchführen.
- Die Signalmasse (AGND) des ICs an einem Punkt mit der Leistungsmasse verbinden, meist am Massepad unter dem IC, wie im Datenblatt gezeigt.
- Das Thermal-Pad des ICs mit mehreren Durchkontaktierungen (z. B. 4–9 Stück mit 0,3 mm Bohrung, beim Fertiger prüfen) zur Massefläche anbinden, auch zur Kühlung.
- Die Massefläche unter dem Regler nicht durch Leiterbahnen auf der Massenlage zerschneiden.

Ein Auftrennen der Massefläche in getrennte Inseln für Analog und Leistung schadet meistens mehr als es nützt, weil Rückströme dann Umwege nehmen.

## Typische Fehler beim Schaltregler-Layout
Diese Fehler führen beim Schaltregler-Layout am häufigsten zu Problemen:

- Eingangskondensator beim Buck mehrere Zentimeter vom IC entfernt oder über Durchkontaktierungen angebunden: große heiße Schleife, Spannungsspitzen am Schaltknoten, Störaussendung.
- Beim Boost den Ausgangskondensator weit weg gesetzt, weil man fälschlich wie beim Buck den Eingang priorisiert hat.
- Schaltknoten als große Kupferfläche oder lange Bahn: wirkt als Antenne.
- Feedback-Leitung unter der Spule oder neben dem Schaltknoten entlang geführt: Regler schwingt oder zeigt Jitter.
- Feedback an der Spule statt am Ausgangskondensator abgegriffen.
- Massefläche unter dem Regler durch Signalbahnen zerschnitten: Rückstrom macht einen Umweg, die Schleifenfläche wächst.
- Thermal-Pad nicht oder mit zu wenigen Durchkontaktierungen angebunden: Überhitzung.
- Spule mit zu kleinem Sättigungsstrom (unter dem Spitzenstrom inklusive Rippel) gewählt oder ungeschirmte Spule neben empfindlicher Analogschaltung.
- Schwache Anbindung des Bootstrap-Kondensators (BST zu SW) mit langen Wegen: High-Side-Schalter wird unzureichend angesteuert.

```quiz
F: Welche Schleife ist beim Buck-Wandler die heiße Schleife, und welcher Kondensator gehört deshalb am nächsten an den IC?
E: eingang ; kondensator|cin|c_in
F: Wo liegt beim Boost-Wandler die heiße Schleife?
E: ausgang ; diode|schalter|gleichrichter
F: Welches Bauteil platzierst du beim Buck-Regler direkt nach dem IC, und warum?
E: eingangskondensator|eingangs-kondensator|cin|c_in|eingangs ; schleife|loop|induktiv
F: Warum soll der Schaltknoten eines Schaltreglers möglichst klein sein?
E: antenne|abstrahl|strahl|kapazitiv|koppel|emv|stör|stoer
F: Wo wird der Feedback-Spannungsteiler platziert, und wo greift man die Ausgangsspannung ab?
E: fb|feedback|ic ; ausgangskondensator|ausgangs-kondensator|c_out|cout|lastpunkt|last
F: Warum sollte die Massefläche unter einem Schaltregler nicht durch Leiterbahnen zerschnitten werden?
E: rückstrom|rueckstrom|rückweg|rueckweg|umweg ; schleife|fläche|flaeche|induktiv
```
