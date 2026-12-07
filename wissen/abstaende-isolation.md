---
id: abstaende-isolation
titel: Abstände und Isolation auf Leiterplatten
stand: 1
---
# Abstände und Isolation auf Leiterplatten

## Luftstrecke und Kriechstrecke
Bei Abständen für Isolation auf Leiterplatten unterscheidet man zwei Größen. Die Luftstrecke ist der kürzeste Weg durch die Luft zwischen zwei leitenden Teilen; feste Isolierteile muss dieser Weg umgehen, über Lücken und Schlitze hinweg zählt aber die direkte Linie. Sie schützt vor Überschlag durch Spannungsspitzen und richtet sich vor allem nach der Stoßspannung, die auftreten kann. Die Kriechstrecke ist der kürzeste Weg entlang der Oberfläche des Isolierstoffs, also über die Platine hinweg, um Kanten und durch Nuten. Sie schützt vor Kriechströmen, die bei Feuchte und Schmutz auf der Oberfläche entstehen und das Material über Jahre verkohlen können. Die Kriechstrecke richtet sich nach der Effektivspannung im Dauerbetrieb, dem Verschmutzungsgrad und der Kriechstromfestigkeit des Materials. Auf einer ebenen Platine ohne Schlitz sind beide Strecken gleich lang; dann ist meist die Kriechstrecke die strengere Anforderung. Normen wie IEC 62368-1 (Geräte der Informations- und Kommunikationstechnik) und IEC 60664-1 (Isolationskoordination) legen die Werte fest; für ein Produkt gilt die jeweils zuständige Produktnorm.

## Isolationsarten: Funktions-, Basis- und verstärkte Isolierung
Isolierungen werden nach ihrer Schutzaufgabe eingeteilt:
- Funktionsisolierung: nur für die Funktion nötig, z. B. zwischen Phase und Neutralleiter vor dem Gleichrichter. Ein Versagen führt zu Fehlfunktion oder Brand, nicht direkt zu Stromschlag.
- Basisisolierung: eine einzelne Schutzschicht gegen elektrischen Schlag. Sie reicht nur, wenn ein zweiter Schutz vorhanden ist, z. B. ein geerdetes Metallgehäuse (Schutzklasse I).
- Doppelte Isolierung: Basisisolierung plus zusätzliche, unabhängige Isolierung.
- Verstärkte Isolierung: eine einzige Isolierung, die so gut ist wie die doppelte. Sie wird zwischen Netzspannung und berührbaren Kleinspannungskreisen (SELV) gebraucht, wenn kein Schutzleiter vorhanden ist, z. B. bei Steckernetzteilen (Schutzklasse II).
Verstärkte Isolierung bedeutet ungefähr doppelte Kriech- und Luftstrecke gegenüber der Basisisolierung sowie höhere Prüfspannungen. Bauteile, die die Grenze überbrücken (Übertrager, Optokoppler, Y-Kondensatoren), müssen für dieselbe Isolationsart zugelassen sein.

## Einflussgrößen: Spannung, Verschmutzungsgrad, Material, Höhe
Die nötigen Abstände für Isolation hängen von mehreren Einflussgrößen ab:
- Arbeitsspannung: der Effektiv- bzw. Gleichspannungswert im Betrieb bestimmt die Kriechstrecke; der Spitzenwert der Arbeitsspannung fließt in die Luftstrecke ein.
- Überspannungskategorie: Geräte am normalen Haushaltsnetz liegen meist in Kategorie II; die daraus folgende Stoßspannung (bei 230 V ca. 2,5 kV) bestimmt die Luftstrecke.
- Verschmutzungsgrad: 1 bedeutet trocken und sauber (versiegelt oder vergossen), 2 ist der Normalfall in Wohn- und Büroumgebung mit nur gelegentlicher Betauung, 3 bedeutet leitfähige Verschmutzung oder häufige Betauung, etwa in Industrie oder Außenbereich.
- Materialgruppe: Sie folgt aus der Kriechstromfestigkeit (CTI-Wert). Standard-FR4 liegt meist in Gruppe IIIa oder IIIb; Material mit höherem CTI erlaubt kürzere Kriechstrecken. Den CTI-Wert beim Fertiger prüfen.
- Aufstellhöhe: Oberhalb von 2000 m müssen Luftstrecken vergrößert werden, weil dünnere Luft schlechter isoliert.
Eine Schutzlackierung kann den Verschmutzungsgrad auf der Platine senken, zählt aber nur, wenn sie normgerecht ausgeführt und geprüft ist.

## Richtwerte für 230-V-Netzspannung
Richtwerte für Abstände an 230 V Netzspannung gelten unter folgenden Annahmen: Überspannungskategorie II, Verschmutzungsgrad 2, Standard-FR4 (Materialgruppe IIIa/IIIb), Aufstellhöhe unter 2000 m. Die verbindlichen Werte stehen in der für das Produkt zuständigen Norm.
- Funktionsisolierung, z. B. Phase zu Neutralleiter: Kriechstrecke ca. 2,5 mm, als konservativer Wert vor der Sicherung gern 3 mm.
- Basisisolierung Netz zu geerdeten Teilen: Luftstrecke ca. 2 mm, Kriechstrecke ca. 2,5 mm.
- Verstärkte Isolierung Netz zu SELV-Kleinspannung: Luftstrecke ca. 4 mm, Kriechstrecke ca. 5 mm; in der Praxis plant man 6 mm oder mehr, um Toleranzen, Lötstellen und Bauteilbeinchen abzudecken.
Diese Werte gelten zwischen den äußersten Kupferkanten einschließlich Pads, Lötstellen und Bauteilgehäusen, nicht zwischen den Mittellinien von Bahnen. Bei Netzteilen mit höheren internen Spannungen (z. B. ca. 400 V Zwischenkreis oder Spitzen am Schalttransistor) gelten größere Abstände für diese Bereiche. Zwischen reinen Kleinspannungsnetzen (unter ca. 50 V) gibt es meist keine Isolationsanforderung; dort bestimmen die Fertigungsgrenzen des Fertigers den Mindestabstand.

## Fräsungs-Schlitze zur Verlängerung der Kriechstrecke
Ein gefräster Schlitz in der Leiterplatte verlängert die Kriechstrecke, weil der Weg über die Oberfläche nun um den Schlitz herum oder durch ihn hindurch führt. Die Luftstrecke wird dadurch nicht kürzer, aber auch nicht länger, solange die direkte Linie durch die Luft frei bleibt. Schlitze werden oft unter Optokopplern, Übertragern und zwischen Primär- und Sekundärseite von Netzteilen gesetzt, wenn die Bauteil-Pads selbst zu dicht liegen. Wichtige Grundsätze:
- Ein Schlitz zählt erst ab einer Mindestbreite als Unterbrechung; bei Verschmutzungsgrad 2 liegt diese bei ca. 1 mm. Schmalere Nuten gelten als überbrückt.
- Praktisch 1,5–2 mm breit fräsen lassen, weil kleine Fräser beim Fertiger teurer oder nicht verfügbar sind; Mindestfräserbreite beim Fertiger prüfen.
- Der Schlitz muss lang genug sein, sodass der Weg außen herum nicht kürzer ist als der geforderte Abstand.
- Ein Schlitz verlängert nur die Kriechstrecke. Ist die Luftstrecke zwischen den Pads zu kurz, hilft er nicht; dann müssen die Teile weiter auseinander.
- Kein Kupfer und keine Bahn über den Schlitz führen.
In BoardLab werden Schlitze als Fräskontur mit 0°-, 45°- und 90°-Kanten gezeichnet.

## Innenlagen, Lötstopplack und Bauteile
Abstände in Innenlagen einer Mehrlagenplatine verhalten sich anders als auf der Oberfläche. Kupfer in Innenlagen ist vollständig vom Laminat umschlossen; dort gibt es keine Kriechstrecke an Luft, sondern eine Isolation durch festen Isolierstoff. Die Anforderungen an feste Isolierung sind in den Normen eigens geregelt und teils an Prüfungen geknüpft. Als Faustregel: Netz- und SELV-Kupfer auch in Innenlagen nie übereinander anordnen und mindestens dieselben seitlichen Abstände wie außen einhalten, solange keine geprüfte Auslegung vorliegt. Lötstopplack zählt normalerweise nicht als Isolierung, weil er dünn ist, Fehlstellen haben kann und nicht für Isolation geprüft ist. Er verbessert aber den Schutz vor Verschmutzung. Bei Bauteilen zählt der Abstand zwischen den äußersten leitenden Teilen: Pads, Anschlussbeinchen, Schraubenköpfe, Kühlkörper. Ein Kühlkörper an einem Netz-Transistor ist oft selbst netzführend und braucht denselben Abstand zur Kleinspannung. Bohrungen für Befestigungsschrauben brauchen Abstand zu Netzkupfer, wenn die Schraube berührbar ist.

## Entscheidung: Breiter Abstand, Schlitz oder fertiges Modul?
Bei einer Platine mit Netzspannung musst du entscheiden, wie die Trennung zur Kleinspannung erreicht wird. Möglichkeiten:
- Großzügiger Abstand auf der Platine (6–8 mm Trennzone ohne Kupfer zwischen Netz und SELV): die einfachste und robusteste Lösung, kostet nur Fläche.
- Fräsungs-Schlitz: wenn Bauteile wie Optokoppler oder Übertrager die Trennung mit zu kurzen Pad-Abständen überbrücken. Kostet beim Fertiger meist wenig, schwächt aber die Platine mechanisch.
- Fertiges, zertifiziertes AC/DC-Modul: die Isolation ist im Modul geprüft, die Platine muss nur noch die Abstände rund um die Modulanschlüsse einhalten.
Empfehlung: Für Einzelstücke und Kleinserien ein zertifiziertes Netzteilmodul oder externes Steckernetzteil verwenden und auf der eigenen Platine nur Kleinspannung führen. Muss Netzspannung auf die Platine, eine klar markierte Trennzone von mindestens 6 mm einplanen und Schlitze nur dort ergänzen, wo Bauteile die Zone überbrücken. Risiko: Ohne Konformitätsbewertung nach Niederspannungsrichtlinie und zuständiger Produktnorm darf ein netzbetriebenes Gerät nicht in Verkehr gebracht werden; bei Unsicherheit eine Fachkraft oder Prüfstelle einbeziehen.

## Typische Fehler bei Abständen und Isolation
Häufige Fehler bei Isolationsabständen auf Leiterplatten:
- Abstand zwischen Bahnen geprüft, aber nicht zwischen Pads, Lötaugen und Bauteilbeinchen, die näher beieinander liegen.
- Kupferfläche (Polygon) der Kleinspannungsseite füllt bis an die Netzbahnen heran, weil keine Sperrfläche gesetzt wurde.
- Vias, Testpunkte oder Montagelöcher mit Kupferring in der Trennzone.
- Y-Kondensator oder Optokoppler ohne passende Zulassung für verstärkte Isolierung (über verstärkte Isolierung gehört ein Y1-, kein Y2-Kondensator).
- Schlitz zu schmal (unter ca. 1 mm), sodass er nicht zählt.
- Lötstopplack als Isolierung angerechnet.
- Netzseitiger Kühlkörper oder Schraube zu dicht an Kleinspannung oder am berührbaren Gehäuse.
- Verschmutzungsgrad 2 angenommen, obwohl das Gerät in Werkstatt, Stall oder im Freien betaut wird.
- Netz- und SELV-Kupfer in verschiedenen Lagen übereinander gelegt.
Abhilfe: In BoardLab eine eigene Netzklasse mit großem Mindestabstand für alle netzführenden Netze anlegen und eine Sperrfläche für Kupfer in der Trennzone setzen.

```quiz
F: Was ist der Unterschied zwischen Luftstrecke und Kriechstrecke?
E: luft|direkt ; oberfläche|oberflaeche|entlang|isolierstoff
F: Welche Isolationsart brauchst du zwischen Netzspannung und berührbarer SELV-Kleinspannung ohne Schutzleiter?
E: verstärkt|verstaerkt|doppelt
F: Welche Kriechstrecke planst du in der Praxis zwischen 230-V-Netz und SELV bei Verschmutzungsgrad 2 mindestens ein?
E: 6 mm|6mm|5 mm|5mm|6 bis|6–8|6-8|6,0|6 millimeter|sechs
F: Ab welcher Breite zählt ein Fräsungs-Schlitz bei Verschmutzungsgrad 2 als Unterbrechung der Kriechstrecke?
E: 1 mm|1mm|1,0|1.0|1 millimeter|einem millimeter
F: Was bedeutet Verschmutzungsgrad 2?
E: betau|kondens|feucht ; gelegentlich|normal|wohn|büro|buero|nicht leitfähig|nicht leitend
F: Wie löst du die Netzversorgung für ein Kleinserien-Gerät am besten, und warum?
E: modul|steckernetzteil|zertifiz ; prüf|pruef|zulass|isolation
F: Zählt Lötstopplack als Isolierung?
E: nein|nicht|zählt nicht
```
