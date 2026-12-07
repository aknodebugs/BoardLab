---
id: thermik
titel: Thermik auf der Leiterplatte
stand: 1
---
# Thermik auf der Leiterplatte

## Wärmewiderstand und Erwärmung abschätzen
Die Erwärmung eines Bauteils auf der Leiterplatte lässt sich mit dem Wärmewiderstand abschätzen. Der Wärmewiderstand R_th in K/W gibt an, um wie viel Kelvin die Temperatur je Watt Verlustleistung steigt. Die Grundformel lautet:

T_j = T_a + P · R_th,JA

Dabei ist T_j die Sperrschichttemperatur (Junction), T_a die Umgebungstemperatur und R_th,JA der Wärmewiderstand von der Sperrschicht zur Umgebung. Beispiel: Ein Linearregler setzt 0,5 W um, das Gehäuse hat laut Datenblatt R_th,JA = 60 K/W, die Umgebung im Gehäuse hat 50 °C. Dann ergibt sich T_j ≈ 50 °C + 0,5 W · 60 K/W = 80 °C.

Wichtig: R_th,JA aus dem Datenblatt gilt für eine bestimmte Testplatine, oft nach JEDEC mit definierter Kupferfläche. Auf der eigenen Platine kann der Wert deutlich besser oder schlechter sein. Genauer rechnet man mit einer Kette: R_th,JC (Sperrschicht zu Gehäuse bzw. Pad) plus Wärmewiderstand der Platine zur Umgebung. Die Widerstände in Reihe addieren sich, parallele Wärmepfade verhalten sich wie parallele elektrische Widerstände. Immer mit der höchsten zu erwartenden Umgebungstemperatur rechnen, nicht mit Raumtemperatur.

## Wärmeleitung über Kupferflächen
Kupferflächen auf der Leiterplatte verteilen Wärme seitlich und vergrößern die Fläche, die an die Luft abgibt. Kupfer leitet Wärme etwa 1000-mal besser als FR4 (rund 390 W/(m·K) gegenüber etwa 0,3 W/(m·K)). Weil die Kupferlage aber nur 35 µm dünn ist, ist auch ihre seitliche Wärmeleitung begrenzt.

Richtwerte und Zusammenhänge:
- Eine zusammenhängende Kupferfläche um ein Leistungsbauteil senkt den Wärmewiderstand zur Umgebung deutlich, aber mit abnehmendem Nutzen: Die ersten Quadratzentimeter bringen am meisten, ab etwa 10–25 cm² je Bauteil (35 µm, ruhende Luft) wächst der Effekt kaum noch, weil das dünne Kupfer die Wärme nicht weiter nach außen trägt.
- Als grobe Orientierung erreicht ein D-PAK-Gehäuse auf etwa 6 cm² Kupfer (35 µm, eine Lage) rund 50–70 K/W zur Umgebung; nur auf dem Minimal-Footprint eher 80–100 K/W. Genauen Wert im Datenblatt anhand der Kurve „R_th über Kupferfläche“ prüfen.
- 70 µm Kupfer verteilt die Wärme etwa doppelt so gut wie 35 µm.
- Innenlagen mit großen Masseflächen sind wertvolle Wärmeverteiler, wenn sie über thermische Vias angebunden sind.
- Lötstopplack stört die Wärmeabgabe kaum, er hilft sogar: Er hat im Infrarot einen hohen Emissionsgrad von etwa 0,9, fast unabhängig von seiner Farbe. Blankes oder verzinntes Kupfer strahlt dagegen kaum ab (Emissionsgrad meist unter 0,1). Kühlflächen deshalb mit Lötstopp bedeckt lassen.

Wärmefallen (Thermal Reliefs) an Pads verringern die Wärmeleitung zur Fläche. Für Leistungsbauteile die Pads daher voll anbinden.

## Thermische Vias
Thermische Vias leiten Wärme von der Bauteilseite durch die Leiterplatte zu Innenlagen oder zur Unterseite. FR4 selbst ist ein schlechter Wärmeleiter, die Kupferhülse des Vias dagegen ein guter. Ein einzelnes ungefülltes Via mit 0,3 mm Bohrung, etwa 20–25 µm Hülsendicke und 1,6 mm Platinendicke hat grob 150–200 K/W. Erst viele Vias parallel ergeben einen niedrigen Gesamtwert: 10 solche Vias liegen bei etwa 15–20 K/W. Mit Lot oder Kupfer gefüllte Vias liegen niedriger.

Praxisregeln:
- Bohrung 0,2–0,4 mm, Raster etwa 1,0–1,2 mm, möglichst direkt unter der Wärmequelle.
- Mehr kleine Vias sind meist besser als wenige große, weil die Hülsenfläche zählt.
- Die Vias müssen auf der Gegenseite in eine ausreichend große Kupferfläche münden, sonst staut sich die Wärme dort.
- Offene Vias im Lötpad können Lot absaugen. Abhilfe: kleine Bohrungen (0,2–0,3 mm), Vias auf der Gegenseite mit Lötstopp abdecken (Tenting), verschließen bzw. füllen (Plugging, Filling) oder das Pastenmuster aufteilen. Was der Fertiger anbietet und was es kostet, beim Fertiger prüfen.
- Gefüllte und überkupferte Vias (Via-in-Pad, gefüllt und überplattiert) leiten besser und vermeiden Lotverlust, kosten aber mehr.

## Exposed Pad richtig anbinden
Das Exposed Pad (freiliegendes Wärmepad an der Gehäuseunterseite, z. B. bei QFN, QFP-EP, DFN oder PowerPAD) ist bei vielen ICs der Hauptweg der Wärme in die Leiterplatte. Ohne korrekte Anbindung kann der Wärmewiderstand um ein Vielfaches schlechter sein als im Datenblatt angegeben, weil der Datenblattwert ein angelötetes Pad mit Vias voraussetzt.

So bindest du ein Exposed Pad an:
- Das Pad im Footprint vollflächig als Kupfer vorsehen und mit dem im Datenblatt genannten Netz verbinden, meist Masse. Bei manchen ICs liegt es auf einem anderen Potenzial, deshalb Datenblatt prüfen.
- Ein Raster thermischer Vias ins Pad setzen, typisch 0,3 mm Bohrung bei etwa 1,0–1,2 mm Abstand, und auf eine große Masse-Innenlage bzw. Unterseitenfläche führen.
- Die Lotpastenöffnung im Pad in mehrere kleine Fenster teilen, zusammen etwa 50–80 % der Padfläche. Zu viel Paste lässt das Bauteil aufschwimmen, sodass die Randpins schlecht benetzen, und begünstigt Lunker durch ausgasendes Flussmittel; zu wenig verschlechtert die Wärmeanbindung.
- Das Pad nicht mit Thermal Reliefs an die Fläche anbinden.
- Die Empfehlungen des Herstellers im Datenblatt oder in der Anwendungsnotiz zum Gehäuse beachten.

## Derating: Bauteile nicht am Limit betreiben
Derating bedeutet, Bauteile bewusst unterhalb ihrer Grenzwerte zu betreiben, damit sie bei Temperatur, Alterung und Toleranzen zuverlässig bleiben. Viele Grenzwerte im Datenblatt gelten nur bei 25 °C und sinken bei höherer Temperatur.

Gängige Richtwerte (konservativ, je nach Branche und Anforderung anpassen):
- Widerstände: Nennleistung gilt meist bis 70 °C Umgebung und fällt darüber linear ab. Im Betrieb höchstens 50–60 % der Nennleistung nutzen.
- Halbleiter: Sperrschicht im Dauerbetrieb mindestens 20–25 K unter dem Maximum halten, z. B. bei T_j,max = 150 °C höchstens etwa 125 °C.
- Elektrolytkondensatoren: Die Lebensdauer halbiert sich ungefähr je 10 K Temperaturerhöhung. Ein 2000-h-Typ bei 105 °C hält bei 65 °C rechnerisch etwa 32 000 h. Spannung auf etwa 80 % der Nennspannung begrenzen.
- Keramikkondensatoren (X5R, X7R): Kapazität sinkt mit Gleichspannung und Temperatur. Spannungsfestigkeit etwa doppelt so hoch wie die Betriebsspannung wählen.
- Leiterbahnen: Erwärmung nach IPC-2152 abschätzen, typisch 10–20 K Temperaturanstieg zulassen.

Konkrete Derating-Kurven stehen im Datenblatt; Herstellerangaben gehen vor Faustregeln.

## Bauteilabstand zu heißen Teilen
Der Abstand zwischen heißen Bauteilen und temperaturempfindlichen Bauteilen entscheidet oft über die Lebensdauer der Baugruppe. Heiße Teile sind zum Beispiel Linearregler, Leistungs-MOSFETs, Shunts, Speicherdrosseln, Lastwiderstände und Schaltregler-ICs. Empfindlich sind Elektrolytkondensatoren, Referenzspannungsquellen, Quarze, Temperatursensoren, Batterien und Optokoppler.

Faustregeln für die Platzierung:
- Elektrolytkondensatoren mindestens 5–10 mm von Bauteilen mit mehr als etwa 0,5 W Verlustleistung entfernt platzieren und nicht oberhalb davon bei senkrechtem Einbau (Wärme steigt nach oben).
- Spannungsreferenzen und präzise Analogteile thermisch getrennt halten; Temperaturgradienten erzeugen Drift und Thermospannungen.
- Temperatursensoren, die die Umgebung messen sollen, nicht neben Wärmequellen setzen und bei Bedarf mit Schlitzen in der Platine thermisch entkoppeln.
- Heiße Bauteile über die Fläche verteilen statt zu bündeln, damit sich die Wärmefelder nicht überlagern.
- Bei Konvektion: heiße Bauteile in Strömungsrichtung hinten bzw. oben platzieren, damit sie die anderen nicht vorwärmen.
- Keine Kunststoffteile, Steckverbinder oder Kabel direkt an Kühlflächen führen; deren Temperaturgrenzen beim Hersteller prüfen.

## Entscheidung: Kupferfläche, Vias oder Kühlkörper?
Welche Entwärmung du brauchst, hängt von der Verlustleistung je Bauteil und der zulässigen Temperatur ab. Erst die Verlustleistung berechnen, dann mit T_j = T_a + P · R_th die nötige Maßnahme bestimmen.

Empfehlung als Faustregel für SMD-Bauteile bei bis zu etwa 50 °C Umgebung:
- Bis etwa 0,2 W: normale Anbindung reicht meist; bei SOT-23 (R_th,JA oft 200–350 K/W) trotzdem kurz nachrechnen.
- Etwa 0,2–1 W: Gehäuse mit Wärmepad wählen (SOT-223, D-PAK, QFN mit Exposed Pad) und eine Kupferfläche von einigen cm² vorsehen.
- Etwa 1–2 W: Exposed Pad oder Kühllasche mit thermischen Vias auf Innen- und Unterseitenflächen, 4 Lagen bevorzugen; erreichbar sind so etwa 20–40 K/W.
- Über etwa 2 W je Bauteil: meist aufgesetzter Kühlkörper, Wärmeleitpad zum Gehäuse oder Konzeptwechsel.

Begründung: Kupferfläche und Vias kosten fast nichts, ein Kühlkörper kostet Bauteil, Platz und Montage.

Alternativen: Verlustleistung senken, etwa Schaltregler statt Linearregler, MOSFET mit kleinerem R_DS(on), Last auf mehrere Bauteile verteilen.

Risiken: Datenblattwerte gelten für Testplatinen. Bei knapper Rechnung den Prototyp mit Wärmebildkamera oder Thermoelement unter Volllast und höchster Umgebungstemperatur messen.

## Typische Fehler
Diese Fehler in der thermischen Auslegung von Leiterplatten führen besonders oft zu Ausfällen:
- Mit R_th,JA aus dem Datenblatt gerechnet, obwohl die eigene Platine viel weniger Kupfer hat als die Testplatine.
- Mit 25 °C Umgebung gerechnet, obwohl das Gerät in einem geschlossenen Gehäuse 50–60 °C erreicht.
- Exposed Pad nicht verlötet, ohne Vias oder nur mit Thermal Reliefs angebunden.
- Thermische Vias offen im Pad, sodass Lot durchläuft und das Bauteil hohl liegt.
- Thermische Vias münden auf der Unterseite in eine winzige Fläche ohne Anbindung.
- Massefläche um das heiße Bauteil durch Leiterbahnen zerschnitten, sodass sich die Wärme nicht verteilt.
- Linearregler mit großer Eingangs-Ausgangs-Differenz: z. B. 12 V auf 3,3 V bei 200 mA ergibt schon rund 1,7 W.
- Elektrolytkondensator direkt neben Drossel oder Regler platziert.
- Temperatursensor neben dem Prozessor, der dann die Eigenerwärmung misst.

```quiz
F: Wie schätzt du die Sperrschichttemperatur eines Bauteils ab?
E: t_a|umgebung|ta ; r_th|wärmewiderstand|rth ; p|leistung|verlust
F: Welchen Wärmewiderstand hat grob ein einzelnes thermisches Via mit 0,3 mm Bohrung in einer 1,6 mm Platine?
E: 150|160|170|180|190|200 ; k/w|kelvin pro watt|kelvin je watt
F: Wie bindest du das Exposed Pad eines QFN-ICs thermisch an?
E: via ; paste|pastenöffnung|fenster|lot
F: Um wie viel sinkt die Lebensdauer eines Elektrolytkondensators je 10 K höherer Temperatur?
E: halb|hälfte|50 %|50%|faktor 2|faktor zwei
F: Ein SMD-Bauteil setzt etwa 1,5 W um. Was nimmst du zur Entwärmung, Kühlkörper oder Kupferfläche mit Vias, und warum?
E: via ; kupferfläche|fläche|innenlage|lage ; kost|günstig|billig|platz|montage
F: Warum sollen Leistungsbauteile nicht über Thermal Reliefs an die Kupferfläche angebunden werden?
E: wärme|thermisch
F: Wie weit sollte ein Elektrolytkondensator mindestens von einem Bauteil mit mehr als 0,5 W entfernt sein?
E: 5|10 ; mm
```
