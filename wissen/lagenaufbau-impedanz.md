---
id: lagenaufbau-impedanz
titel: Lagenaufbau und Impedanz
stand: 1
---
# Lagenaufbau und Impedanz

## Was der Lagenaufbau festlegt
Der Lagenaufbau (Stackup) einer Leiterplatte legt fest, wie viele Kupferlagen es gibt, in welcher Reihenfolge sie Signale, Masse oder Versorgung tragen und wie dick die Isolierschichten dazwischen sind. Er bestimmt damit drei Dinge gleichzeitig: wie gut Signale eine Referenzebene haben, welche Impedanz eine Leiterbahn einer bestimmten Breite hat und wie viel die Platine kostet. Die Isolierschichten heißen Kern (Core, fertig gepresstes Laminat mit Kupfer beidseitig) und Prepreg (Glasgewebe mit Harz, das beim Verpressen aushärtet). Ihre Dicke und die Dielektrizitätszahl εr bestimmen die Impedanz. Standard-FR4 hat ein εr von etwa 4,2–4,6, abhängig von Glasgewebe, Harzanteil und Frequenz. Jeder Fertiger hat eigene Standardaufbauten mit festen Kern- und Prepregdicken. Diese Aufbauten sind günstig und schnell lieferbar; Sonderaufbauten kosten Aufpreis und Zeit. Deshalb gilt: Den Lagenaufbau des Fertigers vor dem Layout auswählen und die Bahnbreiten darauf abstimmen.

## Zweilagige Platinen
Eine zweilagige Platine mit 1,6 mm Dicke hat zwischen Ober- und Unterseite ca. 1,5 mm FR4. Ein Signal auf der Oberseite, das die Massefläche auf der Unterseite als Referenz nutzt, ist damit sehr weit von seiner Rückleitung entfernt. Folgen:
- Die Stromschleife aus Signal und Rückstrom ist groß, das erhöht Abstrahlung und Störempfindlichkeit.
- Eine 50-Ω-Leitung wäre bei 1,5 mm Abstand ca. 2,8–3 mm breit und damit kaum praktikabel.
- Kontrollierte Impedanz ist auf 2 Lagen nur mit dünnerem Material (z. B. 0,8 mm) oder mit koplanarer Führung (Masse neben der Bahn auf derselben Lage, mit Vias zur Unterseite) sinnvoll machbar.
Zweilagige Platinen eignen sich gut für langsame Digitalsignale, einfache Analogtechnik, Leistung und Bastelprojekte. Regeln dafür: die Unterseite möglichst als durchgehende Massefläche nutzen, Signale überwiegend oben führen, Verbindungen auf der Unterseite kurz halten und quer zur Hauptrichtung legen, damit die Massefläche nicht zerschnitten wird.

## Vierlagige Platinen
Ein vierlagiger Aufbau ist der übliche Schritt, sobald schnelle Signale, Mikrocontroller mit hohen Taktraten, USB, Ethernet oder Funk auf der Platine sind. Bei 1,6 mm Gesamtdicke liegt zwischen Außenlage und erster Innenlage typisch nur ca. 0,1–0,2 mm Prepreg, der Kern in der Mitte ist ca. 1,1–1,3 mm dick. Bewährte Belegung:
- Lage 1: Signale und Bauteile
- Lage 2: durchgehende Masse (GND)
- Lage 3: Versorgung oder zweite Masse, dazu wenige Signale
- Lage 4: Signale und Bauteile
Jede Außenlage hat damit eine nahe Referenzebene. Weil Lage 2 und 3 durch den dicken Kern getrennt sind, bilden sie kaum Kapazität; die Entkopplung übernehmen die Kondensatoren. Variante mit Masse auf Lage 2 und 3: noch bessere Referenz für beide Außenlagen, Versorgung wird dann als Flächen auf den Außenlagen oder als breite Bahnen geführt. Wichtig ist bei beiden Varianten, dass schnelle Signale auf Lage 4 eine durchgehende Ebene auf Lage 3 haben.

## Sechslagige Platinen
Ein sechslagiger Aufbau lohnt sich bei dichter Bestückung, vielen schnellen Signalen, BGA-Bauteilen oder strengen EMV-Anforderungen. Er bietet Platz für innenliegende Signallagen zwischen zwei Ebenen. Eine verbreitete Belegung bei 1,6 mm:
- Lage 1: Signale, Bauteile
- Lage 2: Masse
- Lage 3: Signale (Streifenleitung)
- Lage 4: Versorgung
- Lage 5: Masse
- Lage 6: Signale, Bauteile
Schnelle oder störende Signale kommen auf Lage 3, wo sie zwischen Masse und Versorgung eingeschlossen sind und kaum abstrahlen. Alternative mit mehr Signalfläche: Signal, Masse, Signal, Signal, Masse, Signal; dann laufen die Bahnen auf Lage 3 und 4 möglichst rechtwinklig zueinander, damit sie sich wenig übersprechen. Ein Aufbau mit Masse und Versorgung dicht nebeneinander (dünnes Prepreg) bildet eine kleine, sehr induktivitätsarme Ebenenkapazität. Die genauen Dicken legt der Fertiger fest; Aufbau vorab beim Fertiger prüfen.

## Mikrostreifenleitung und Streifenleitung
Für Leitungen mit kontrollierter Impedanz gibt es zwei Grundformen. Die Mikrostreifenleitung (Microstrip) liegt auf einer Außenlage über einer Referenzebene; das Feld verläuft teils im FR4, teils in Luft und Lötstopplack. Die Streifenleitung (Stripline) liegt in einer Innenlage zwischen zwei Referenzebenen; das Feld bleibt vollständig im Dielektrikum. Eigenschaften im Vergleich:
- Mikrostreifen: einfach, zugänglich, etwas schneller (geringeres effektives εr), strahlt aber mehr ab und ist störempfindlicher. Lötstopplack senkt die Impedanz um ca. 1–3 Ω.
- Streifenleitung: gut geschirmt, gleichmäßigere Impedanz, braucht aber schmalere Bahnen für dieselbe Impedanz und Vias für den Lagenwechsel.
Die Signallaufzeit in FR4 liegt bei ca. 6–7 ps je mm, also etwa 15 cm je Nanosekunde. Kontrollierte Impedanz wird wichtig, wenn die Leitung länger ist als ungefähr ein Sechstel der Strecke, die das Signal während seiner Anstiegszeit zurücklegt. Bei 1 ns Anstiegszeit sind das ca. 2,5 cm.

## Wovon die Impedanz abhängt
Die Impedanz einer Leiterbahn hängt von ihrer Geometrie und dem Material ab, nicht von der Länge. Die wichtigsten Einflüsse:
- Bahnbreite: breiter bedeutet niedrigere Impedanz.
- Abstand zur Referenzebene (Dielektrikumsdicke): größer bedeutet höhere Impedanz.
- Dielektrizitätszahl εr: höher bedeutet niedrigere Impedanz.
- Kupferdicke: dickeres Kupfer senkt die Impedanz leicht.
- Bei Differenzpaaren der Abstand zwischen den beiden Bahnen: enger bedeutet niedrigere Differenzimpedanz.
Richtwert für eine 50-Ω-Mikrostreifenleitung auf FR4 mit εr ca. 4,3 und 35 µm Kupfer: bei 0,2 mm Prepreg ca. 0,33–0,37 mm breit, bei 0,1 mm Prepreg ca. 0,15–0,18 mm (ohne Lötstopplack gerechnet). Übliche Sollwerte: 50 Ω einzeln, 90 Ω differenziell für USB, 100 Ω differenziell für Ethernet und viele LVDS-Schnittstellen. Fertiger fertigen Impedanz typisch mit ±10 % Toleranz. Die genaue Breite immer mit dem Impedanzrechner des Fertigers für dessen Aufbau bestimmen, nicht mit allgemeinen Formeln.

## Entscheidung: 2, 4 oder 6 Lagen?
Die Lagenzahl ist eine Abwägung zwischen Kosten und Signal- bzw. EMV-Qualität. Empfehlung:
- 2 Lagen: für langsame Schaltungen, Leistung, einfache Sensorik, Mikrocontroller mit wenigen MHz und ohne schnelle Schnittstellen. Unterseite möglichst als Massefläche.
- 4 Lagen: Standard, sobald USB, Ethernet, schnelle SPI-Busse, Funkmodule, Schaltregler mit schnellen Flanken oder Prozessoren mit externem Speicher dabei sind. Der Aufpreis gegenüber 2 Lagen ist bei Prototypen-Fertigern heute gering, während sich Layoutzeit und EMV-Risiko deutlich verringern.
- 6 Lagen: bei BGA mit vielen Kugeln, DDR-Speicher, sehr dichter Bestückung oder wenn schnelle Signale innen zwischen Ebenen laufen sollen, um EMV-Grenzwerte sicher einzuhalten.
Begründung: Jedes schnelle Signal braucht eine nahe, durchgehende Referenzebene; auf 2 Lagen ist das kaum erreichbar. Risiko bei zu wenig Lagen: EMV-Probleme, die erst beim Test auffallen und ein Redesign erzwingen. Risiko bei zu vielen Lagen: unnötige Kosten. Im Zweifel bei Schaltungen mit Schnittstellen ab einigen zehn MHz direkt 4 Lagen nehmen.

## Typische Fehler beim Lagenaufbau
Häufige Fehler bei Lagenaufbau und Impedanz:
- Bahnbreiten für Impedanz berechnet, ohne den Aufbau des Fertigers zu kennen; danach passt die Prepregdicke nicht.
- Impedanzkontrolle nicht bei der Bestellung angegeben; ohne diese Option fertigt der Fertiger nur nach Geometrie ohne Messung.
- Zwei Signallagen direkt nebeneinander ohne Ebene dazwischen und mit parallel laufenden Bahnen: starkes Übersprechen.
- Schnelles Signal wechselt die Lage und damit die Referenzebene, ohne dass ein Masse-Via oder Kondensator den Rückstrom mitnimmt.
- Versorgungsebene als Referenz für schnelle Signale genutzt, ohne ausreichende Entkopplung zur Masse.
- Unsymmetrischer Aufbau (Ebenen oder viel Kupfer nur auf einer Seite der Mitte): die Platine kann sich beim Löten verziehen. Kupferverteilung und Dicken spiegelbildlich zur Mitte halten.
- Lötstopplack bei der Impedanzrechnung der Außenlagen vergessen.
- Differenzpaar mit wechselndem Abstand geführt; in BoardLab das Paar durchgehend parallel mit gleichen 45°-Knicken verlegen.

```quiz
F: Welche Lagenbelegung ist bei einer vierlagigen Platine üblich und warum?
E: masse|gnd ; referenz|nah|rückstrom|rueckstrom|ebene
F: Wodurch unterscheiden sich Mikrostreifenleitung und Streifenleitung?
E: außen|aussen|äuß|aeuss|oberfläche|oberflaeche|oben|top ; zwei|zwischen|innen|eingebettet
F: Wie ändert sich die Impedanz einer Leiterbahn, wenn du sie breiter machst?
E: niedrig|sinkt|kleiner|geringer|fällt|faellt|weniger|abnimm|nimmt ab|verringert
F: Welche Größen bestimmen die Impedanz einer Leiterbahn?
E: breit ; abstand|dicke|höhe|hoehe ; dielektri|εr|epsilon|permittiv|material
F: Welche differenzielle Impedanz brauchen USB und Ethernet?
E: 90 ; 100
F: Wie viele Lagen nimmst du für eine Platine mit USB, Funkmodul und schnellem SPI, und warum?
E: 4|vier ; referenz|ebene|masse|emv|rückstrom|rueckstrom|abstrahl
F: Womit bestimmst du die genaue Bahnbreite für 50 Ω?
E: fertiger|rechner|aufbau
```
