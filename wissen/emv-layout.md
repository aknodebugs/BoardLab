---
id: emv-layout
titel: EMV-gerechtes Leiterplattenlayout
stand: 1
---
# EMV-gerechtes Leiterplattenlayout

## Grundprinzip: Stromschleifen klein halten
Beim EMV-gerechten Layout ist die Fläche jeder Stromschleife die wichtigste Stellgröße. Jeder Strom fließt im Kreis: vom Treiber über die Signalleitung zum Empfänger und über die Masse zurück. Die von Hin- und Rückweg eingeschlossene Fläche wirkt als Rahmenantenne. Sie strahlt ab, wenn sich der Strom schnell ändert, und sie fängt Störungen ein, wenn fremde Magnetfelder sie durchsetzen. Die Abstrahlung einer kleinen Schleife steigt etwa proportional zur Fläche und zum Quadrat der Frequenz. Halbe Fläche bedeutet also rund 6 dB weniger Abstrahlung.

Praktisch heißt das:
- Unter schnellen Signalen eine durchgehende Massefläche auf der Nachbarlage vorsehen. Der Rückstrom fließt bei hohen Frequenzen direkt unter der Leiterbahn zurück.
- Abblockkondensatoren direkt an die Versorgungspins setzen, mit kurzer Anbindung an Versorgung und Masse.
- Bei Schaltreglern die Schleife aus Eingangskondensator, Schalter und Diode bzw. Low-Side-Schalter so klein wie möglich legen. Das ist die Schleife mit den steilsten Stromflanken.
- Masseflächen nicht durch Schlitze unter Signalleitungen unterbrechen, sonst muss der Rückstrom einen Umweg nehmen.

## Massefläche und Rückstrompfad
Eine durchgehende Massefläche ist bei EMV-Problemen auf Leiterplatten die wirksamste und billigste Einzelmaßnahme. Bei Frequenzen über einigen 100 kHz folgt der Rückstrom nicht dem Weg des geringsten Widerstands, sondern dem Weg der geringsten Induktivität. Das ist der Bereich direkt unter der Signalleitung auf der nächsten Bezugslage. Ist dort ein Schlitz, eine Reihe dicht gesetzter Vias mit zusammengewachsenen Freistellungen oder eine Lücke zwischen zwei Teilflächen, muss der Strom außen herum. Die Schleife wird groß, und die Leitung strahlt wie eine Antenne.

Faustregeln:
- Bei 4 Lagen eine Innenlage komplett als Masse nutzen (Aufbau Signal–GND–Versorgung–Signal ist verbreitet).
- Bei 2 Lagen die Unterseite möglichst als zusammenhängende Masse lassen und Leiterbahnen dort nur kurz als Brücken führen.
- Masse nicht in „analog“ und „digital“ aufschlitzen, wenn Signale über den Schlitz laufen müssen. Besser: eine Fläche, Bauteile nach Funktion gruppieren.
- Freistellungen von Via-Reihen prüfen: wenn sie sich berühren, entsteht ein ungewollter Schlitz.

## Filter am Steckverbinder
Filter für EMV gehören direkt an den Steckverbinder, denn jede Leitung, die die Platine verlässt, ist eine potenzielle Antenne. Ein Kabel von 1 m Länge ist bei etwa 75 MHz schon eine Viertelwellenantenne. Störungen sollen am Rand der Platine gestoppt werden, bevor sie ins Kabel gelangen, und Einstrahlung vom Kabel soll abgefangen werden, bevor sie die Schaltung erreicht.

Gängige Bausteine am Steckverbinder:
- RC-Tiefpass bei langsamen Signalen, z. B. 100 Ω und 1 nF für Schalteingänge.
- Ferritperle in Reihe plus Kondensator gegen Masse (LC- oder Pi-Filter) bei Versorgungsleitungen.
- Gleichtaktdrossel bei differenziellen Schnittstellen wie USB, CAN oder Ethernet.
- TVS-Diode gegen ESD und Surge, mit möglichst kurzer Verbindung zur Masse.

Wichtig ist die Reihenfolge entlang des Signalwegs: Steckverbinder, dann Schutz (TVS), dann Filter, dann Schaltung. Die gefilterte Seite darf nicht parallel neben der ungefilterten Leitung laufen, sonst koppelt die Störung am Filter vorbei. Die Filtermasse braucht eine niederinduktive Anbindung an die Massefläche bzw. das Gehäuse, sonst wirkt der Kondensator bei hohen Frequenzen kaum.

## Kantenabstand und Stitching-Vias
Der Abstand schneller Leiterbahnen zur Platinenkante beeinflusst die EMV deutlich. Am Rand der Platine endet die Massefläche, das Feld einer Randleitung greift ins Freie und strahlt stärker ab. Als Richtwert gilt: schnelle Signale und Takte mindestens drei- bis fünfmal den Abstand zur Bezugslage vom Rand der Massefläche entfernt führen. Bei 4 Lagen mit 0,1–0,2 mm Lagenabstand ist das unter 1 mm, praktisch hält man trotzdem oft 2–3 mm zur Platinenkante ein; bei 2 Lagen mit rund 1,5 mm Abstand zur Unterseitenmasse sind es entsprechend 5–8 mm. Die Massefläche selbst sollte deutlich über die Signalleitungen hinausragen.

Stitching-Vias verbinden Masseflächen verschiedener Lagen miteinander. Sie haben drei Aufgaben:
- Sie verringern die Impedanz zwischen den Masselagen, damit überall dasselbe Bezugspotenzial gilt.
- Eine Via-Reihe entlang der Platinenkante („Via-Zaun“) schließt das Feld zwischen den Lagen ein und reduziert Abstrahlung über die Kante.
- An Lagenwechseln schneller Signale geben sie dem Rückstrom einen kurzen Weg.

Richtwert für den Abstand der Stitching-Vias: kleiner als ein Zwanzigstel der Wellenlänge der höchsten relevanten Frequenz. Für 1 GHz auf FR4 ergibt das etwa 7–8 mm; in der Praxis sind 3–5 mm Abstand am Rand üblich. Kupferflächen ohne Anbindung (Inseln) entfernen oder mit Vias anbinden.

## Schnelle Flanken und Taktleitungen
Die Flankensteilheit eines Signals bestimmt sein Störspektrum stärker als die Taktfrequenz. Ein Rechtecksignal enthält Oberwellen, deren Hüllkurve zunächst mit 20 dB pro Dekade und oberhalb der Eckfrequenz f ≈ 1/(π · tr) mit 40 dB pro Dekade abfällt. Bei einer Anstiegszeit tr von 1 ns liegt diese Ecke bei etwa 320 MHz, auch wenn der Takt selbst nur 10 MHz hat. Langsamere Flanken senken die Störungen im oberen Frequenzbereich also erheblich.

Maßnahmen bei Takten und schnellen Signalen:
- Treiberstärke bzw. Slew-Rate im Mikrocontroller so niedrig wählen, wie das Timing erlaubt.
- Serienwiderstand 22–33 Ω direkt am Treiberausgang. Er dämpft Überschwinger und verlangsamt die Flanke etwas.
- Takte kurz halten, auf einer Innenlage oder direkt über der Massefläche führen, nicht an der Platinenkante.
- Gegen Übersprechen den Mittenabstand zu anderen Leitungen mindestens dreimal so groß wie die Leiterbahnbreite wählen (3W-Regel, also mindestens 2 W Lücke); entscheidend ist dabei ein kleiner Abstand zur Massefläche.
- Takte nicht in Richtung Steckverbinder oder unter Kabelanschlüssen entlangführen.
- Leiterbahnen mit 45°-Knicken statt 90°-Ecken führen; in BoardLab sind nur 0°, 45° und 90° vorgesehen, für schnelle Signale die 45°-Variante nutzen.
- Bei Bedarf Spread-Spectrum-Takt verwenden, wenn der Baustein das anbietet. Das senkt Spitzen im Spektrum, ändert aber die Gesamtenergie nicht.

## Ferrit und Gleichtaktstörungen
Ferritperlen und Gleichtaktdrosseln wirken auf unterschiedliche Störarten. Gegentaktstörungen fließen auf der Signalleitung hin und auf der Masse zurück. Gleichtaktstörungen fließen auf allen Leitern eines Kabels gleichsinnig und kehren über parasitäre Kapazitäten zur Umgebung zurück. Gleichtaktströme sind die Hauptursache für Abstrahlung von Kabeln: schon wenige Mikroampere bei 100 MHz auf einem 1-m-Kabel können einen Grenzwert der Klasse B überschreiten.

Ferritperle: wirkt im Bereich von etwa 10 MHz bis einige 100 MHz als frequenzabhängiger Widerstand, der Störenergie in Wärme umsetzt. Der Datenblattwert gilt meist bei 100 MHz und ohne Gleichstrom. Mit Gleichstrom sinkt die Impedanz stark, nahe am Nennstrom oft auf die Hälfte oder deutlich weniger. Deshalb die Kurve mit Vorstrom im Datenblatt prüfen.

Gleichtaktdrossel: zwei gekoppelte Wicklungen auf einem Kern. Das Nutzsignal (gegenphasig) sieht kaum Impedanz, Gleichtaktstörungen sehen eine hohe Impedanz. Ideal für USB, CAN, RS-485 und Ethernet.

Klappferrit auf dem Kabel ist eine Notlösung für den Labortest und zeigt, ob Gleichtakt das Problem ist.

## Entscheidung: Ferritperle oder Gleichtaktdrossel?
Die Wahl zwischen Ferritperle und Gleichtaktdrossel hängt davon ab, welche Störart du bekämpfen willst und welches Signal auf der Leitung läuft.

Empfehlung:
- Versorgungsleitungen und einzelne langsame Signale: Ferritperle in Reihe plus Kondensator gegen Masse. Die Perle so wählen, dass sie beim tatsächlichen Gleichstrom noch genug Impedanz hat, und den Nennstrom mit Reserve auslegen.
- Differenzielle Schnittstellen (USB, CAN, Ethernet, RS-485): Gleichtaktdrossel. Eine Ferritperle in jeder Ader würde auch das Nutzsignal dämpfen und die Flanken verschleifen.
- Kabel mit mehreren Adern, deren Abstrahlung im Test auffällt: zuerst Gleichtaktdrossel oder Filter am Steckverbinder, erst dann über Schirmung nachdenken.

Begründung: Eine Ferritperle unterscheidet nicht zwischen Nutz- und Störsignal, eine Gleichtaktdrossel schon.

Risiken: Ferritperle und Kondensator bilden einen Schwingkreis, der bei der Resonanzfrequenz Störungen verstärken kann. Abhilfe: verlustbehaftete Perle wählen oder einen kleinen Dämpfungswiderstand vorsehen. Eine Ferritperle vor einem Schaltregler-Eingang kann zudem die Regelung instabil machen. Gleichtaktdrosseln können bei großem Gleichtaktstrom sättigen, und ihre Streuinduktivität wirkt auch auf das Nutzsignal; bei USB High-Speed nur Typen einsetzen, die für die Datenrate freigegeben sind. Nennstrom und Datenrate laut Datenblatt prüfen.

## Entscheidung: 2 oder 4 Lagen für EMV?
Die Frage, ob eine Platine aus EMV-Sicht 2 oder 4 Lagen braucht, entscheidet sich an Taktfrequenz, Flankensteilheit und Kabelanzahl.

Empfehlung: Ab Takten über etwa 20–50 MHz, bei schnellen Schnittstellen (USB High-Speed, Ethernet, DDR-Speicher, schnelles SPI) oder bei mehreren Schaltreglern auf engem Raum eine 4-Lagen-Platine mit durchgehender Masse-Innenlage wählen. Für einfache Schaltungen mit Mikrocontroller bis rund 20 MHz, wenig Kabeln und langsamen Schnittstellen reichen oft 2 Lagen, wenn die Unterseite weitgehend als Massefläche bleibt.

Begründung: Bei 4 Lagen liegt die Bezugslage typischerweise nur 0,1–0,2 mm unter der Signallage, bei 2 Lagen mit 1,6 mm Platine dagegen rund 1,5 mm. Die Schleifenfläche und damit die Abstrahlung ist bei 4 Lagen deutlich kleiner, oft 10–20 dB.

Alternativen: 2 Lagen mit sehr sorgfältiger Masseführung und Filtern; 6 Lagen bei hoher Dichte.

Risiken: 2 Lagen sparen Leiterplattenkosten, aber ein nicht bestandener EMV-Test mit Re-Design kostet meist mehr. Die genauen Lagenabstände beim Fertiger prüfen.

## Typische Fehler
Diese Fehler im EMV-Layout tauchen in Prüfberichten besonders häufig auf:
- Schlitz in der Massefläche unter einer schnellen Leitung, etwa durch eine quer verlegte Leiterbahn auf der Masselage.
- Abblockkondensator weit weg vom IC oder über lange, dünne Leiterbahnen angebunden. Schon 10 mm dünne Leitung ohne nahe Massefläche bringen rund 5–10 nH Induktivität.
- Filter am Steckverbinder, aber die gefilterte und die ungefilterte Leitung laufen parallel nebeneinander.
- TVS-Diode mit langer Masseverbindung; der Spannungsabfall an der Induktivität macht die Schutzwirkung zunichte.
- Taktleitung entlang der Platinenkante oder unter einem Steckverbinder.
- Schaltregler-Schleife (Eingangskondensator, Schalter, Diode) großflächig verlegt, Schaltknoten als große Kupferfläche.
- Kupferinseln ohne Masseanbindung, die als Antenne wirken.
- Massefläche in viele Teilflächen zerlegt, die nur an einem Punkt verbunden sind.
- Kabelschirm über ein langes Drähtchen („Pigtail“) statt rundum an Masse oder Gehäuse angebunden.

```quiz
F: Warum soll die Fläche einer Stromschleife mit schnellen Signalen klein sein?
E: antenne|abstrahl|strahlt|emission|einkopp|einfang
F: Wo platzierst du Filter und TVS-Diode für eine Leitung, die die Platine über ein Kabel verlässt, und in welcher Reihenfolge?
E: steckverbinder|stecker|buchse|anschluss ; tvs|schutz|esd
F: Was nimmst du zur Entstörung einer USB- oder CAN-Leitung, Ferritperle oder Gleichtaktdrossel, und warum?
E: gleichtaktdrossel|gleichtakt-drossel|common mode|common-mode ; nutzsignal|gegentakt|differenz|gegenphas
F: Welche Aufgabe haben Stitching-Vias entlang der Platinenkante?
E: masse|gnd ; abstrahl|feld|kante|rand
F: Welcher Serienwiderstand ist am Ausgang eines Takttreibers üblich, um Flanken zu dämpfen?
E: 22|33
F: Was passiert mit der Impedanz einer Ferritperle, wenn Gleichstrom durch sie fließt?
E: sinkt|kleiner|geringer|nimmt ab|fällt
F: Ab wann empfiehlt sich aus EMV-Sicht eine 4-Lagen-Platine statt 2 Lagen, und warum?
E: massefläche|masselage|masse-innenlage|gnd|bezugs ; schleife|abstand|abstrahl
```
