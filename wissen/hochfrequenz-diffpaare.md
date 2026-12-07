---
id: hochfrequenz-diffpaare
titel: Schnelle Signale und Differenzpaare
stand: 1
---
# Schnelle Signale und Differenzpaare

## Wann eine Leitung als Wellenleiter zählt
Eine Leiterbahn muss als Wellenleiter mit definierter Impedanz behandelt werden, sobald ihre Laufzeit in die Größenordnung der Signalflanke kommt. Auf FR4 breitet sich ein Signal mit etwa 14–18 cm pro Nanosekunde aus, auf Außenlagen (Microstrip) etwas schneller als auf Innenlagen (Stripline, rund 14–15 cm/ns). Als Faustregel gilt: Ist die Leitung länger als etwa ein Sechstel der Strecke, die das Signal während der Anstiegszeit zurücklegt, treten Reflexionen sichtbar auf.

Beispiel: Bei einer Anstiegszeit von 1 ns legt das Signal rund 15 cm zurück. Ab etwa 2,5 cm Leitungslänge solltest du dann auf Impedanz und Terminierung achten. Maßgeblich ist also die Flankensteilheit, nicht die Taktfrequenz. Ein 1-MHz-Signal mit 1-ns-Flanken stellt dieselben Anforderungen an die Leitung wie ein 100-MHz-Signal.

Typische Zielimpedanzen:
- 50 Ω einzeln (Single-Ended) für HF und viele Logiksignale,
- 90 Ω differenziell für USB,
- 100 Ω differenziell für Ethernet, LVDS, HDMI und viele SerDes,
- 85 Ω differenziell für PCIe ab Gen 3 laut vielen Herstellervorgaben (teils auch 100 Ω, Vorgabe des Chipherstellers prüfen),
- 120 Ω differenziell für CAN und RS-485 auf Kabeln.

Leiterbahnbreite und Abstand für die Zielimpedanz hängen vom Lagenaufbau ab. Die Werte beim Fertiger mit seinem Impedanzrechner bzw. seinem Lagenaufbau prüfen und bei Bedarf Impedanzkontrolle bestellen.

## Differenzpaare: Aufbau und Kopplung
Ein Differenzpaar überträgt ein Signal als Spannungsdifferenz zwischen zwei Leitungen, die gegenphasig angesteuert werden. Der Empfänger wertet nur die Differenz aus. Störungen, die auf beide Leitungen gleich einkoppeln (Gleichtakt), heben sich auf. Gleichzeitig heben sich die Magnetfelder der beiden gegenläufigen Ströme weitgehend auf, was die Abstrahlung senkt.

Für die Verlegung gilt:
- Beide Leitungen mit gleicher Breite, gleichem Abstand und auf derselben Lage parallel führen.
- Der Abstand zwischen den Leitungen bestimmt zusammen mit Breite und Lagenabstand die differenzielle Impedanz. Enger Abstand bedeutet stärkere Kopplung und niedrigere Impedanz.
- Auf Leiterplatten ist die Kopplung meist nur mäßig; der Rückstrom fließt auch hier zum Teil über die Massefläche. Eine durchgehende Bezugsfläche unter dem Paar bleibt deshalb Pflicht.
- Abstand zu anderen Signalen mindestens drei- bis fünfmal den Abstand innerhalb des Paars, aber nicht weniger als drei Leiterbahnbreiten, damit fremde Signale nicht unsymmetrisch einkoppeln.
- Knicke mit 45° führen; in BoardLab sind nur 0°, 45° und 90° vorgesehen, für Differenzpaare immer die 45°-Variante nutzen. Beide Leitungen knicken parallel.
- Bauteile wie Koppelkondensatoren oder ESD-Dioden symmetrisch platzieren, für beide Leitungen gleich.

## Längenabgleich und Toleranzen
Längenabgleich sorgt dafür, dass die beiden Signale eines Differenzpaars gleichzeitig am Empfänger ankommen. Ein Längenunterschied innerhalb des Paars (Intra-Pair-Skew) wandelt einen Teil des Differenzsignals in Gleichtakt um. Das verschlechtert die Störfestigkeit und erhöht die Abstrahlung.

Richtwerte für Längenunterschiede innerhalb eines Paars (immer die Vorgabe der Schnittstelle oder des Chipherstellers vorziehen):
- USB 2.0 High-Speed (480 Mbit/s): etwa 1–2 mm,
- 100-Mbit-/1-Gbit-Ethernet: etwa 1–2 mm innerhalb eines Paars,
- schnelle SerDes ab einigen Gbit/s: oft unter 0,1–0,2 mm.

Zwischen verschiedenen Paaren (Inter-Pair-Skew) sind die Toleranzen meist viel größer, weil Empfänger das ausgleichen. Bei parallelen Bussen wie DDR-Speicher gelten dagegen enge Gruppenvorgaben.

So gleichst du aus:
- Den Ausgleich nahe der Stelle setzen, an der der Unterschied entsteht, etwa direkt hinter einem Knick, nicht am anderen Ende der Leitung.
- Mäander mit kleiner Amplitude und 45°-Segmenten bauen, Abstand der Mäanderschleifen mindestens dreimal die Leiterbahnbreite, sonst koppeln sie mit sich selbst.
- Impedanztoleranz des Fertigers einplanen, typisch ±10 %.

## Rückweg bei Lagenwechsel
Wechselt eine schnelle Leitung über ein Via die Lage, muss auch ihr Rückstrom die Bezugsfläche wechseln. Der Rückstrom fließt auf der Bezugslage direkt unter bzw. über der Leitung. Liegt die Leitung vorher über der Masse-Innenlage 2 und danach über der Versorgungslage 3, muss der Rückstrom von Lage 2 nach Lage 3 gelangen.

Fälle und Abhilfe:
- Beide Bezugslagen sind Masse: Ein Masse-Via (Stitching-Via) direkt neben dem Signal-Via, höchstens etwa 1–2 mm entfernt, gibt dem Rückstrom einen kurzen Weg. Bei Differenzpaaren je ein Masse-Via neben jedem Signal-Via oder symmetrisch zwischen beiden.
- Eine Bezugslage ist Versorgung, die andere Masse: Der Rückstrom muss über einen Kondensator wechseln. Einen Abblockkondensator, etwa 10–100 nF, nahe an den Lagenwechsel setzen. Besser: so verlegen, dass beide Bezugslagen Masse sind.
- Ohne Rückweg sucht sich der Strom einen Umweg über weit entfernte Vias oder Kondensatoren. Die Schleife wird groß, es entstehen Abstrahlung und Übersprechen.

Lagenwechsel bei schnellen Signalen generell möglichst vermeiden; bei Differenzpaaren beide Leitungen an derselben Stelle und mit gleich vielen Vias wechseln lassen.

## Stichleitungen und Via-Stubs
Eine Stichleitung (Stub) ist ein Leitungsstück, das vom eigentlichen Signalweg abzweigt und offen oder an einem hochohmigen Eingang endet. An ihrem Ende wird das Signal reflektiert, und die Reflexion überlagert sich mit dem Signal auf der Hauptleitung. Stichleitungen wirken bei der Frequenz, bei der sie eine Viertelwellenlänge lang sind, wie ein Kurzschluss und erzeugen dort tiefe Einbrüche im Frequenzgang.

Typische Stichleitungen:
- Abzweige zu Testpunkten, Bestückungsoptionen oder Steckbrücken,
- Abzweige bei Bus-Topologien (mehrere Empfänger an einer Leitung),
- Via-Stubs: Wechselt ein Signal von Lage 1 nur auf Lage 3, ist der Rest der Via-Hülse bis Lage 4 eine Stichleitung.

Faustregeln:
- Stichleitungen kürzer halten als etwa ein Zehntel der Strecke, die das Signal während der Anstiegszeit zurücklegt. Bei 100 ps Anstiegszeit sind das nur gut 1,5 mm.
- Testpunkte direkt auf die Leitung setzen statt über einen Abzweig.
- Bei Bus-Topologien eine Kette (Daisy Chain, Fly-by) mit kurzen Abzweigen bevorzugen.
- Bei Signalen über etwa 5 Gbit/s Via-Stubs vermeiden: Lagenwechsel möglichst über die ganze Platinendicke, Rückbohren (Backdrilling) oder Blind-Vias; Möglichkeiten und Kosten beim Fertiger prüfen.

## Terminierung
Terminierung bedeutet, die Leitung an einem Ende mit ihrer Wellenimpedanz abzuschließen, damit keine Reflexionen entstehen. Eine Reflexion tritt überall dort auf, wo die Impedanz springt, also besonders am hochohmigen Empfängereingang.

Gängige Arten:
- Serienterminierung an der Quelle: ein Widerstand direkt am Treiberausgang, so dass Treiber-Innenwiderstand plus Widerstand ungefähr der Leitungsimpedanz entsprechen. Bei 50-Ω-Leitungen sind 22–33 Ω üblich. Kein Ruhestrom, gut für Punkt-zu-Punkt-Verbindungen.
- Parallelterminierung am Ende: Widerstand gleich der Leitungsimpedanz nach Masse oder auf eine Terminierungsspannung. Sehr wirksam, verbraucht aber dauerhaft Strom.
- Differenzielle Terminierung: ein Widerstand zwischen beiden Leitungen am Empfänger, z. B. 100 Ω bei LVDS, 120 Ω bei CAN (dort an beiden Busenden). Viele Empfänger haben ihn intern, dann keinen zweiten extern setzen.
- AC-Terminierung: RC-Glied am Ende, spart Gleichstrom, für Takte geeignet.

Terminierungswiderstände direkt an den Empfänger bzw. Treiber setzen, Abstand nur wenige Millimeter. Ob intern terminiert wird, im Datenblatt prüfen.

## Entscheidung: Serien- oder Parallelterminierung?
Die Wahl der Terminierung hängt von der Topologie, dem Stromverbrauch und der Schnittstelle ab.

Empfehlung:
- Punkt-zu-Punkt mit einem Treiber und einem Empfänger, z. B. Takt zu einem Baustein oder SPI: Serienterminierung mit 22–33 Ω direkt am Treiber. Sie kostet keinen Ruhestrom und ist einfach.
- Mehrere Empfänger entlang einer Leitung oder lange Busse: Parallelterminierung am fernen Ende, weil bei Serienterminierung die mittleren Empfänger ein Zwischenniveau sehen.
- Differenzielle Schnittstellen: differenzielle Terminierung am Empfänger nach Vorgabe der Norm bzw. des Datenblatts.

Begründung: Die Serienterminierung lässt die Welle mit halber Amplitude laufen; erst die Reflexion am offenen Ende ergibt den vollen Pegel. Das klappt nur am Leitungsende sauber.

Alternativen: Treiber mit einstellbarer Ausgangsimpedanz (On-Die-Termination) bei Speicher und FPGAs; bei kurzen Leitungen keine Terminierung.

Risiken: Zu großer Serienwiderstand verschleift Flanken und verletzt Timing. Parallelterminierung kann den Treiber überlasten und erhöht die Verlustleistung. Werte am Prototyp mit dem Oszilloskop prüfen, Tastkopf mit kurzer Masse verwenden.

## Entscheidung: 45°-Knicke oder Bögen bei schnellen Signalen?
Bei der Richtungsänderung schneller Leitungen stellt sich die Frage, ob 90°-Ecken, 45°-Knicke oder Bögen verwendet werden.

Empfehlung: In BoardLab alle Leitungen mit 0°, 45° und 90° verlegen und Richtungsänderungen schneller Signale und Differenzpaare immer als zwei 45°-Knicke ausführen. Bei Differenzpaaren knicken beide Leitungen parallel; die innere Leitung wird dabei etwas kürzer. Gleichen sich Links- und Rechtsknicke nicht gegenseitig aus, den Unterschied nahe am Knick mit einem kleinen Mäander ausgleichen.

Begründung: An einer 90°-Ecke ist die Leiterbahn an der Diagonale etwa 1,4-mal so breit, die Impedanz sinkt dort kurz. Bis in den unteren Gigahertzbereich ist der Effekt klein, aber 45°-Knicke kosten nichts, sparen Länge und sehen professionell aus. Spitze Winkel unter 90° (etwa bei Abzweigen) vermeiden, weil dort Ätzmittel stehen bleiben kann. Bögen bringen gegenüber 45°-Knicken bei üblichen Datenraten keinen messbaren Vorteil.

Alternativen: Bögen nur bei sehr hohen Frequenzen (z. B. HF-Leitungen ab etwa 10 GHz) oder auf Vorgabe des Chipherstellers.

Risiken: Wichtiger als die Knickform sind durchgehende Bezugsfläche, gleichbleibender Abstand im Paar und kurze Stichleitungen.

## Typische Fehler
Diese Fehler bei schnellen Signalen und Differenzpaaren treten häufig auf:
- Differenzpaar über einen Schlitz oder eine Lücke in der Massefläche geführt, z. B. über die Trennung zweier Versorgungsflächen.
- Lagenwechsel ohne Masse-Via in der Nähe, der Rückstrom macht einen großen Umweg.
- Paar wird vor dem Steckverbinder auseinandergezogen, um ein Bauteil herum geführt oder nur eine Leitung wechselt die Lage.
- Längenausgleich am falschen Ende oder mit eng gekoppelten Mäandern.
- Leiterbahnbreite nach Gefühl statt nach Lagenaufbau des Fertigers; die Impedanz kann dann leicht 20–30 % danebenliegen.
- Doppelte Terminierung, weil der Empfänger intern schon terminiert.
- Testpunkte oder Bestückungsoptionen als lange Abzweige.
- Andere Signale zu dicht neben dem Paar, sodass nur eine Leitung Störungen aufnimmt.
- 90°-Ecken bei schnellen Signalen statt 45°-Knicke.

```quiz
F: Welche differenzielle Impedanz ist für USB und welche für Ethernet üblich?
E: 90 ; 100
F: Was tust du, wenn ein schnelles Signal die Lage wechselt und beide Bezugslagen Masse sind?
E: via ; masse|gnd|stitching|rückstrom
F: Warum ist ein Längenunterschied innerhalb eines Differenzpaars schädlich?
E: gleichtakt|common mode|common-mode|skew|gleichzeitig|zeitversatz|versatz
F: Für eine Punkt-zu-Punkt-Taktleitung: Serien- oder Parallelterminierung, und warum?
E: serie ; ruhestrom|strom|einfach
F: Wo im Signalweg und mit welchem Wert setzt du eine Serienterminierung an einer 50-Ω-Leitung?
E: treiber|quelle|ausgang|sender ; 22|33
F: Warum sind Stichleitungen bei schnellen Signalen problematisch?
E: reflex
F: Wie führst du Richtungsänderungen eines Differenzpaars in BoardLab aus?
E: 45
```
