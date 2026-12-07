---
id: widerstaende
titel: Widerstände: Bauformen, Belastbarkeit, Toleranz, TK, Puls, Shunts
stand: 1
---
# Widerstände: Bauformen, Belastbarkeit, Toleranz, TK, Puls, Shunts

## SMD-Bauformen von 0402 bis 2512
SMD-Widerstände werden nach dem Zollcode ihrer Abmessungen benannt: 0603 bedeutet etwa 0,06 × 0,03 Zoll, metrisch 1,6 × 0,8 mm (Bezeichnung 1608). Achtung: Der metrische Code 0603 (0,6 × 0,3 mm) entspricht dem Zollcode 0201. In Stücklisten immer angeben, welches System gemeint ist.

Typische Nennleistung von Standard-Dickschichtwiderständen bei 70 °C Umgebung (Datenblatt des Herstellers prüfen, es gibt Varianten mit erhöhter Leistung):
- 0402 (1005 metrisch): etwa 0,063 W, maximale Arbeitsspannung etwa 50 V
- 0603 (1608): etwa 0,1 W, etwa 50 bis 75 V
- 0805 (2012): etwa 0,125 W, etwa 150 V
- 1206 (3216): etwa 0,25 W, etwa 200 V
- 2010 (5025): etwa 0,5 bis 0,75 W, etwa 200 V
- 2512 (6332): etwa 1 W, etwa 200 V

Für Handlötung und Prototypen ist 0603 oder 0805 angenehm. 0402 spart Platz, ist aber für Handarbeit schwierig. Größere Bauformen nimmst du wegen Leistung, Spannung oder Pulsfestigkeit, nicht wegen der Optik.

## Belastbarkeit und Leistungsminderung mit der Temperatur
Die Belastbarkeit eines Widerstands ist die Leistung, die er dauerhaft in Wärme umsetzen darf. Die Nennleistung gilt nur bis zu einer bestimmten Umgebungstemperatur, meist 70 °C. Darüber sinkt die zulässige Leistung linear und erreicht bei der Höchsttemperatur, oft 155 °C, den Wert null. Bei 112 °C bleibt so nur etwa die Hälfte der Nennleistung übrig.

Die Wärme eines SMD-Widerstands fließt fast vollständig über die Lötpads in das Kupfer der Platine. Kleine Pads an dünnen Leiterbahnen führen zu deutlich höheren Temperaturen als im Datenblatt angenommen. Größere Kupferflächen an den Pads helfen spürbar.

Faustregeln:
- Dauerleistung höchstens 50 bis 60 % der Nennleistung.
- Leistung immer mit der höchsten Betriebsspannung oder dem höchsten Strom rechnen: P = U² / R oder P = I² · R.
- Benachbarte warme Bauteile (Regler, MOSFETs) erhöhen die lokale Umgebungstemperatur.
- Für höhere Leistung mehrere Widerstände parallel oder in Reihe verteilen, dabei Toleranzen beachten.

Eine Oberflächentemperatur von über 100 °C ist zwar oft zulässig, schädigt aber auf Dauer Lötstellen und benachbarte Bauteile.

## Toleranz und E-Reihen
Die Toleranz eines Widerstands gibt an, wie weit der tatsächliche Wert vom Nennwert abweichen darf. Die E-Reihen sind genormte Wertestufungen, bei denen sich benachbarte Werte so unterscheiden, dass sich die Toleranzbänder grob berühren.
- E12 (12 Werte pro Dekade): passt zu 10 % Toleranz
- E24 (24 Werte): passt zu 5 %, wird heute auch in 1 % gefertigt
- E48 (48 Werte): passt zu 2 %
- E96 (96 Werte): passt zu 1 %
- E192 (192 Werte): für 0,5 % und besser

In der Praxis sind 1-%-Dickschichtwiderstände kaum teurer als 5-%-Typen. Viele Entwickler nehmen deshalb standardmäßig 1 %. Werte aus E96 sind aber nicht bei jedem Bestücker als Lagerteil vorhanden; Werte aus E24 oder sogar E12 sind fast überall verfügbar und senken Rüstkosten bei der Bestückung.

Die Toleranz ist nicht der einzige Fehler: Temperaturkoeffizient, Alterung und Lötwärme verändern den Wert zusätzlich. Für Spannungsteiler an Reglern genügt meist 1 %. Für Messbrücken, Präzisionsverstärker oder Referenzteiler braucht es 0,1 % und einen kleinen Temperaturkoeffizienten.

## Temperaturkoeffizient (TK)
Der Temperaturkoeffizient (TK oder TCR) eines Widerstands gibt an, wie stark sich der Wert mit der Temperatur ändert, angegeben in ppm/K (Millionstel pro Kelvin). 100 ppm/K bedeuten 0,01 % pro Kelvin, also 0,5 % bei 50 K Temperaturänderung.

Typische Richtwerte (Datenblatt prüfen):
- Dickschicht (Standard-Chipwiderstand): ±100 bis ±200 ppm/K, bei sehr kleinen und sehr großen Werten oft schlechter
- Dünnschicht: ±25 ppm/K üblich, ±10 ppm/K und besser erhältlich
- Metallfolie (Präzision): etwa ±0,2 bis ±2 ppm/K
- Shunt-Legierungen (z. B. Manganin, Kupfer-Nickel): etwa ±20 bis ±100 ppm/K je nach Wert und Typ, sehr niederohmige Shunts eher schlechter, weil das Kupfer der Anschlüsse (etwa +3900 ppm/K) mitwirkt

Bei Spannungsteilern zählt oft nicht der absolute TK, sondern der Unterschied zwischen den beiden Widerständen. Haben beide denselben TK und dieselbe Temperatur, bleibt das Teilerverhältnis stabil. Deshalb gibt es Widerstandsnetzwerke mit sehr guter Gleichlauf-Eigenschaft (Tracking).

Praktischer Hinweis: Ein Widerstand, der durch die eigene Verlustleistung warm wird, verändert seinen Wert stärker als einer, der kalt bleibt. Bei Messwiderständen ist deshalb ein großzügig dimensioniertes Gehäuse doppelt sinnvoll.

## Pulsfestigkeit von Widerständen
Die Pulsfestigkeit eines Widerstands beschreibt, wie viel Energie er bei kurzen Impulsen aufnehmen kann, ohne Schaden zu nehmen. Kurze Spitzen können ein Vielfaches der Nennleistung erreichen, weil die Wärme nicht schnell genug abfließt und sich in der dünnen Widerstandsschicht konzentriert.

Typische Pulsbelastungen:
- Einschaltstrombegrenzung (Inrush) an Kondensatoren
- Entladewiderstände für Zwischenkreise
- Schutzwiderstände an Eingängen bei ESD oder Surge
- Gate-Widerstände und Snubber in Leistungsstufen

Standard-Dickschicht- und vor allem Dünnschichtwiderstände sind nur begrenzt pulsfest. Hersteller bieten sogenannte Anti-Surge- oder pulsfeste Varianten an, außerdem sind MELF-Bauformen, Drahtwiderstände und größere Gehäuse deutlich robuster. Maßgeblich ist das Pulsdiagramm im Datenblatt: Es zeigt die zulässige Spitzenleistung über der Pulsdauer und der Wiederholrate.

Vorgehen: Pulsenergie abschätzen, etwa E = ½ · C · U² beim Laden eines Kondensators über den Widerstand. Dann im Pulsdiagramm prüfen, ob die Spitzenleistung für die Pulsdauer zulässig ist. Im Zweifel eine größere Bauform oder einen ausdrücklich pulsfesten Typ wählen.

## Spannungsfestigkeit von Widerständen
Die Spannungsfestigkeit eines Widerstands ist neben der Leistung eine eigene Grenze. Jedes Datenblatt nennt eine maximale Arbeitsspannung (Working Voltage), oft auch eine kurzzeitige Überlastspannung. Die tatsächlich zulässige Spannung ist der kleinere Wert aus der Arbeitsspannung und der Spannung, die sich aus der Nennleistung ergibt: U = √(P · R).

Beispiel: Ein 0805-Widerstand mit 1 MΩ und 0,125 W könnte rechnerisch √(0,125 W · 1 MΩ) ≈ 354 V aushalten. Die maximale Arbeitsspannung liegt aber bei etwa 150 V. Hier begrenzt die Spannung, nicht die Leistung. Die Grenze liegt bei R = U_max² / P, für 0805 also bei etwa 150² / 0,125 ≈ 180 kΩ; darüber ist der Widerstand spannungsbegrenzt.

Für Netzspannung und Hochvolt gilt:
- Mehrere Widerstände in Reihe schalten, um die Spannung pro Bauteil zu teilen. Bei 230 V Wechselspannung beträgt der Spitzenwert etwa 325 V, dazu kommen Überspannungsspitzen.
- Ausdrücklich hochspannungsfeste Typen verwenden.
- Kriech- und Luftstrecken auf der Platine nach der zutreffenden Norm (etwa IEC 62368-1) einhalten; die Spannungsfestigkeit des Bauteils allein reicht nicht.

## Shunt-Widerstände zur Strommessung
Ein Shunt ist ein niederohmiger Widerstand, an dem die Spannung proportional zum Strom gemessen wird. Typische Werte liegen zwischen etwa 0,5 mΩ und 100 mΩ. Shunts bestehen meist aus Metalllegierungen mit kleinem Temperaturkoeffizienten und werden oft in 1206, 2010, 2512 oder größeren Spezialbauformen gefertigt.

Wichtige Punkte:
- Vierleiter-Anschluss (Kelvin): Die Messleitungen werden getrennt vom Hauptstrompfad direkt an den Innenkanten der Pads abgegriffen. Sonst misst du den Widerstand von Lötstellen und Kupfer mit. Es gibt auch Shunts mit vier Anschlüssen.
- Messleitungen eng nebeneinander als Paar zum Messverstärker führen, in BoardLab mit 0°-, 45°- und 90°-Segmenten, ohne große aufgespannte Fläche.
- Verlustleistung P = I² · R beachten. 10 mΩ bei 5 A ergeben 0,25 W, bei 10 A schon 1 W.
- Die Lötstellen und Kupferflächen am Shunt tragen den vollen Strom und führen die Wärme ab; großzügig dimensionieren.

Low-Side-Messung (Shunt in der Masse) ist einfach, verschiebt aber das Massepotenzial der Last. High-Side-Messung braucht einen Messverstärker mit passender Gleichtaktspannung.

## Entscheidung: Welchen Shunt-Wert wählst du?
Die Wahl des Shunt-Werts ist ein Kompromiss zwischen Messauflösung und Verlustleistung.

Empfehlung: Lege den Shunt so aus, dass beim maximalen Messstrom etwa 50 bis 100 mV abfallen, und prüfe dann Verlustleistung und Bauform. Bei hohen Strömen (über etwa 10 A) geht man oft auf 20 bis 50 mV herunter und nimmt einen Messverstärker mit kleinem Offset.

Begründung: Ein großer Spannungsabfall verbessert das Verhältnis zum Offset des Messverstärkers, kostet aber Leistung und Spannung an der Last. Ein zu kleiner Abfall geht im Offset und im Rauschen unter. Ein Offset von 100 µV ist bei 100 mV Vollausschlag nur 0,1 %, bei 10 mV schon 1 %.

Faustregeln:
- Shunt-Leistung höchstens 50 % der Nennleistung, wegen Drift durch Eigenerwärmung.
- Kleinen TK wählen, etwa ±50 ppm/K oder besser.
- Kelvin-Anschluss immer vorsehen.

Alternativen: Hall-Sensoren für galvanische Trennung oder sehr hohe Ströme, Stromspiegel in Treiber-ICs. Risiken: Zu großer Shunt erwärmt sich und verfälscht die Messung; ein falsch angeschlossener Messpfad liefert Werte, die mit der Lötqualität schwanken.

## Entscheidung: Dickschicht, Dünnschicht oder Spezialtyp?
Die Wahl der Widerstandstechnologie hängt von Genauigkeit, Stabilität und Belastung ab.

Empfehlung:
- Dickschicht für alles Allgemeine: Pull-ups, LED-Vorwiderstände, Spannungsteiler für Regler-Rückführung mit 1 %. Günstig, überall verfügbar, ausreichend stabil.
- Dünnschicht für Präzision: Messverstärker, Referenzteiler, Filter mit engen Toleranzen. Typisch 0,1 % und ±25 ppm/K oder besser, rauschärmer.
- Pulsfeste oder Anti-Surge-Typen, MELF oder Drahtwiderstände für Einschaltstrombegrenzung, Entladung und Eingangsschutz.
- Metallische Shunts für Strommessung im Milliohm-Bereich.
- Hochspannungstypen oder Reihenschaltungen bei Netzspannung.

Begründung: Dünnschicht ist präziser, verträgt aber oft weniger Pulsenergie als Dickschicht gleicher Größe. Ein Präzisionswiderstand an einer Stelle mit Überspannungspulsen kann also schlechter abschneiden als ein Standardwiderstand.

Bauform: Standard 0603 oder 0805; größere Bauform, sobald Leistung, Spannung oder Puls es verlangen. In schwefelhaltiger Umgebung (Industrie, Gummi, Heizöl) schwefelfeste Typen (Anti-Sulfur) wählen, weil die Silberelektroden sonst korrodieren und der Widerstand hochohmig wird. Risiken: Exotische Werte und Technologien sind schlechter verfügbar; beim Bestücker Lagerteile prüfen.

## Typische Fehler mit Widerständen
Typische Fehler bei Widerständen entstehen meist aus übersehenen Grenzwerten, nicht aus falschen Widerstandswerten:
- Nur die Leistung geprüft, nicht die maximale Arbeitsspannung. Besonders hochohmige Widerstände an Netz- oder Hochvolt-Spannungen schlagen über.
- Leistungsminderung oberhalb von 70 °C Umgebung ignoriert.
- Zollcode und metrischen Code verwechselt (0603 Zoll ist nicht 0603 metrisch).
- Standard-Chipwiderstand als Einschaltstrombegrenzer oder Entladewiderstand eingesetzt, ohne das Pulsdiagramm zu prüfen.
- Shunt ohne Kelvin-Anschluss verdrahtet, sodass Lötstellen und Kupfer mitgemessen werden.
- Präzisionsteiler aus 1-%-Dickschicht mit ±200 ppm/K aufgebaut und dann über Temperatur Abweichungen gesucht.
- Pull-up-Werte zu hoch gewählt, sodass langsame Flanken oder Störungen auftreten, oder zu niedrig, sodass unnötig Strom fließt.
- Exotische E96-Werte gewählt, obwohl ein E24-Wert genügt hätte; das erhöht Kosten und Rüstaufwand bei der Bestückung.

```quiz
F: Bis zu welcher Umgebungstemperatur gilt die Nennleistung eines Standard-Chipwiderstands typischerweise, und was passiert darüber?
E: 70 ; sinkt|linear|minder|reduz|abnimmt|nimmt ab|weniger|geringer|derating
F: Welche Nennleistung hat ein Standard-Dickschichtwiderstand der Bauform 2512 etwa?
E: 1 w|1w|1,0 w|1 watt|ein watt
F: Ein 1-MΩ-Widerstand in 0805 soll an 300 V betrieben werden. Was begrenzt hier, und was tust du?
E: arbeitsspannung|spannungsfest|spannung ; reihe|serie|hochspannung|hochvolt
F: Wie schließt du einen Shunt zur Strommessung richtig an?
E: kelvin|vierleiter|4-leiter|vierdraht|4-draht|vier anschl|4 anschl
F: Welchen Spannungsabfall am Shunt wählst du beim maximalen Messstrom, und warum?
E: 50|100 ; offset|rausch|auflös|verlust|leistung
F: Was nimmst du für einen präzisen Referenzspannungsteiler: Dickschicht oder Dünnschicht, und warum?
E: dünnschicht|dünnfilm|thin film ; tk|temperaturkoeffizient|ppm|stabil|toleranz|genau|präzi|drift
F: Welche Toleranz passt zur E24-Reihe ursprünglich?
E: 5 %|5%|5 prozent
```
