---
id: masse-rueckstrom
titel: Masseführung und Rückstrompfad
stand: 1
---
# Masseführung und Rückstrompfad

## Jeder Strom fließt im Kreis zurück
Der Rückstrompfad ist der Weg, auf dem der Strom eines Signals oder einer Versorgung zur Quelle zurückfließt, meist über die Masse. Jeder Strom fließt in einer geschlossenen Schleife: Was über eine Leiterbahn zum Empfänger fließt, kommt über Masse zurück. Masse ist also kein "Abfluss", in dem Strom verschwindet, sondern ein Leiter wie jeder andere, mit Widerstand und Induktivität. Die Fläche, die Hin- und Rückweg zusammen umschließen, heißt Schleifenfläche. Sie bestimmt:
- wie stark die Schleife als Antenne abstrahlt,
- wie stark äußere Magnetfelder in sie einkoppeln,
- wie groß die Induktivität des Pfades ist und damit Spannungsspitzen bei schnellen Stromänderungen.
Gutes Masse-Layout bedeutet deshalb vor allem: den Rückweg kennen und so führen, dass die Schleifenfläche klein bleibt. Fließen Rückströme verschiedener Schaltungsteile durch dasselbe Stück Masse, erzeugen sie dort Spannungsabfälle, die sich gegenseitig stören. Diese gemeinsame Impedanz ist die häufigste Ursache für Störungen durch Masse.

## Wo der Rückstrom bei niedriger und hoher Frequenz fließt
Der Rückstrom in einer Massefläche sucht sich den Weg mit der geringsten Impedanz, und dieser hängt von der Frequenz ab. Bei Gleichstrom und niedrigen Frequenzen bestimmt der Widerstand den Weg: Der Strom verteilt sich breit und nimmt den kürzesten, direkten Weg durch die Fläche zur Quelle, egal wo die Hinleitung verläuft. Bei höheren Frequenzen überwiegt die Induktivität: Der Rückstrom konzentriert sich direkt unter der Leiterbahn, weil dort die Schleifenfläche am kleinsten ist. Der Übergang liegt bei üblichen Platinen grob im Bereich von einigen Kilohertz bis etwa hundert Kilohertz, je nach Kupferdicke und Abstand zur Fläche. Für digitale Signale zählt die Flankensteilheit, nicht die Taktfrequenz: Eine Flanke von wenigen Nanosekunden enthält Anteile bis in den Bereich von hundert Megahertz (Faustformel: Grenzfrequenz ca. 0,35 geteilt durch Anstiegszeit), auch wenn der Takt nur 1 MHz beträgt. Folge für das Layout: Schnelle Signale brauchen eine ungestörte Massefläche direkt unter ihrem gesamten Verlauf. Langsame Ströme mit hohen Werten, etwa ein Motor- oder Heizstrom, brauchen einen eigenen niederohmigen Rückweg, der nicht durch empfindliche Bereiche läuft.

## Durchgehende Massefläche
Eine durchgehende Massefläche ist die wirksamste und einfachste Maßnahme für eine gute Masseführung. Auf einer Mehrlagenplatine ist dafür eine ganze Innenlage vorgesehen, die nur aus Masse besteht. Auf einer zweilagigen Platine übernimmt die Unterseite diese Aufgabe, so weit es geht. Vorteile:
- Jedes Signal findet direkt unter sich einen Rückweg, die Schleifenfläche ist minimal.
- Die Masse hat sehr kleine Impedanz, Spannungsabfälle bleiben gering.
- Die Fläche schirmt Lagen voneinander ab und verteilt Wärme.
Damit sie wirkt, muss sie wirklich durchgehend sein. Viele Vias in einer Reihe mit Freistellung (Antipad) können gemeinsam einen Schlitz bilden; Freistellungen daher nur so groß wie nötig wählen und Via-Reihen gelegentlich Abstand lassen, damit Kupferstege zwischen ihnen bleiben. Bahnen in der Masselage nur als kurze Ausnahme, möglichst unter Bereichen ohne schnelle Signale darüber.

## Keine Schlitze unter Signalen
Ein Schlitz in der Massefläche unter einer Leiterbahn zwingt den Rückstrom, um den Schlitz herumzufließen. Dadurch wächst die Schleifenfläche, die Leitung wirkt an dieser Stelle wie eine Antenne und hat einen Impedanzsprung. Folgen sind erhöhte Abstrahlung, Übersprechen auf andere Signale, deren Rückstrom denselben Umweg nimmt, und schlechtere Signalqualität. Schlitze entstehen oft unbeabsichtigt:
- durch eine Leiterbahn, die quer durch die Masselage geführt wird,
- durch Reihen von Vias mit großen Freistellungen,
- durch eine Aufteilung in getrennte Masseflächen,
- durch Lücken zwischen Versorgungsinseln auf einer Versorgungslage, die als Referenz dient.
Regel: Kein schnelles Signal darf eine Lücke in seiner Referenzebene kreuzen. Muss ein Signal über eine Trennung, dann nur über eine Kupferbrücke oder mit einem Kondensator (z. B. 100 nF, bei hohen Frequenzen auch kleiner) direkt neben der Kreuzung, der den Rückstrom überbrückt. In BoardLab Bahnen lieber mit 45°-Knicken um den Bereich herum führen, als einen Schlitz zu überqueren.

## Analogmasse und Digitalmasse
Die Trennung von Analogmasse (AGND) und Digitalmasse (DGND) ist ein häufiger Diskussionspunkt. Die Bezeichnungen an Bauteilen wie Analog-Digital-Wandlern sagen nur, welche internen Schaltungsteile über den Pin ihren Rückstrom führen. Sie bedeuten nicht, dass auf der Platine zwei getrennte Massen nötig sind. Die heute meist empfohlene Vorgehensweise:
- eine gemeinsame, durchgehende Massefläche für die ganze Platine,
- Trennung durch Platzierung: analoge Bauteile in einen Bereich, digitale in einen anderen, sodass digitale Rückströme nicht unter dem Analogteil durchfließen,
- AGND- und DGND-Pins eines Wandlers direkt an dieselbe Fläche unter dem Bauteil anschließen,
- den Wandler an die Grenze zwischen beiden Bereichen setzen.
Getrennte Flächen schaffen Schlitze, und jedes Signal, das die Grenze kreuzt, hat dann einen Umweg im Rückstrom. Das verschlechtert meist mehr, als es nützt. Getrennte Massen sind nur sinnvoll, wenn das Datenblatt sie ausdrücklich verlangt oder eine galvanische Trennung vorliegt.

## Sternpunkt-Masse
Eine Sternpunkt-Masse führt die Masseverbindungen mehrerer Schaltungsteile einzeln zu einem gemeinsamen Punkt, statt sie hintereinander zu verbinden. Ziel ist, dass hohe oder störende Ströme eines Teils nicht durch das Massestück eines anderen, empfindlichen Teils fließen. Sinnvoll ist das bei niedrigen Frequenzen und hohen Strömen:
- Audio-Endstufen und Messverstärker, bei denen Millivolt Spannungsfall hörbar oder messbar sind,
- Leistungsteile mit Motor- oder Heizstrom neben Sensorik,
- Netzteile, bei denen der Pulsstrom des Schaltreglers nicht über die Ausgangsmasse fließen soll.
Der Sternpunkt liegt sinnvollerweise am Hauptkondensator der Versorgung oder am Masseanschluss des Netzteils. Bei hohen Frequenzen wirkt ein Stern dagegen schlecht, weil die langen Einzelzuleitungen viel Induktivität haben und die Schleifen groß werden. In der Praxis kombiniert man: Eine Massefläche für die Signale, darin getrennte Wege für Leistungsrückströme, die erst an einem Punkt zusammenkommen. Der Strom eines Schaltreglers bleibt dabei in einer eigenen, kleinen Schleife.

## Masseflächen-Stitching mit Vias
Masseflächen-Stitching bedeutet, Masseflächen auf verschiedenen Lagen mit vielen Vias zu verbinden. Ohne Stitching hängen Masseinseln auf den Außenlagen nur an wenigen Punkten und können als Antennen wirken; ihre Kanten strahlen ab. Richtwerte:
- Via-Abstand höchstens ein Zwanzigstel der Wellenlänge der höchsten relevanten Frequenz. In FR4 sind das bei 1 GHz ca. 7 mm, bei 2,4 GHz ca. 3 mm. In der Praxis reicht für Platinen ohne Funk ein Raster von 5–10 mm, an der Platinenkante und um Funkteile enger, ca. 2–3 mm.
- Entlang der Platinenkante eine Via-Reihe setzen, das verringert Abstrahlung über die Kante.
- Bei jedem Lagenwechsel eines schnellen Signals ein Masse-Via direkt daneben setzen, damit der Rückstrom mit der Referenzebene mitwechseln kann.
- Wechselt das Signal von einer Masse- auf eine Versorgungsreferenz, einen Kondensator zwischen beiden Ebenen nahe am Via vorsehen.
- Kleine Kupferinseln ohne Anbindung entfernen oder mit mindestens zwei Vias anbinden.

## Entscheidung: Eine Massefläche oder getrennte Massen?
Bei fast jeder Platine stellt sich die Frage, ob Masse durchgehend oder aufgeteilt werden soll. Empfehlung: eine durchgehende Massefläche, Ordnung durch Platzierung der Bauteile. Begründung: Sie gibt jedem Signal den kürzesten Rückweg, minimiert Schleifenflächen und vermeidet Schlitze. Störende und empfindliche Teile werden räumlich getrennt, sodass sich ihre Rückströme nicht überlagern. Alternativen und wann sie passen:
- Getrennte Flächen mit einer Brücke: nur wenn das Datenblatt es verlangt oder Messungen zeigen, dass eine Störung über gemeinsame Masse kommt. Alle Signale zwischen den Bereichen müssen dann über die Brücke laufen.
- Sternpunkt: für niederfrequente Leistungs- und Präzisionsteile, kombiniert mit einer Fläche für schnelle Signale.
- Galvanische Trennung: bei Sicherheitsanforderungen oder großen Potentialunterschieden; dann gibt es echte, getrennte Massen mit Isolationsabstand.
Risiko geteilter Flächen: Ein einziges Signal über den Spalt kann die EMV-Prüfung scheitern lassen.

## Typische Fehler bei der Masseführung
Häufige Fehler bei Masse und Rückstrom:
- Massefläche durch Bahnen oder Via-Reihen so zerschnitten, dass schnelle Signale Lücken kreuzen.
- AGND und DGND als getrennte Flächen ausgeführt, aber Signale quer über den Spalt geführt.
- Rückstrom des Schaltreglers oder Motors fließt unter dem Analogteil oder Quarz entlang.
- Lagenwechsel eines Taktsignals ohne Masse-Via daneben.
- Masseinseln auf der Außenlage mit nur einem Anschluss oder ganz ohne.
- Masse von Steckverbindern über lange, dünne Bahnen statt direkt an die Fläche angebunden.
- Entkoppelkondensator mit langer Bahn zur Masse statt direktem Via zur Fläche.
- Quarz ohne durchgehende Masse darunter oder mit Signalen unter dem Quarz.
- Masse nur im Schaltplan verbunden, im Layout aber durch Teilflächen getrennt; der DRC meldet dann offene Verbindungen, die übersehen werden.

```quiz
F: Wo fließt der Rückstrom eines schnellen Signals in der Massefläche?
E: unter|darunter|unterhalb ; bahn|leitung|signal|hinleit
F: Warum ist ein Schlitz in der Massefläche unter einer Leiterbahn problematisch?
E: umweg|herum|schleif ; abstrahl|emv|antenne|übersprech|uebersprech
F: Wie gehst du mit AGND- und DGND-Pins eines Analog-Digital-Wandlers um, und warum?
E: gemeinsam|eine|dieselbe|durchgehend ; platzier|bereich|schlitz
F: Wann ist eine Sternpunkt-Masse sinnvoll?
E: niedrig|niederfrequen|audio|mess ; strom|leistung|motor
F: Welchen Via-Abstand nimmst du in der Praxis für Masseflächen-Stitching?
E: 5|10|2–3|2-3|wellenlänge|wellenlaenge|zwanzigstel|λ/20
F: Was gehört neben ein Via, an dem ein schnelles Signal die Lage wechselt?
E: masse-via|massevia|masse|gnd
F: Was ist die häufigste Ursache für Störungen über Masse?
E: gemeinsam|dasselbe|derselbe|überlager|ueberlager ; impedanz|spannungsabfall|spannungsfall|widerstand|kopplung
```
