---
id: analog-messtechnik
titel: Analoge Messtechnik auf der Leiterplatte
stand: 1
---
# Analoge Messtechnik auf der Leiterplatte

## ADC-Referenz: die Basis jeder Messung
Die Referenzspannung eines Analog-Digital-Wandlers (ADC) bestimmt direkt die Genauigkeit der Messung. Der ADC vergleicht das Eingangssignal mit seiner Referenz; jeder Fehler der Referenz geht eins zu eins in das Ergebnis ein. Ein Referenzfehler von 1 % ergibt 1 % Messfehler, unabhängig von der Auflösung des Wandlers.

Viele Mikrocontroller nutzen standardmäßig die Versorgungsspannung als Referenz. Die ist oft nur auf ±2–5 % genau, schwankt mit der Last und trägt Störungen des Digitalteils. Für bessere Ergebnisse:
- eine externe Referenzspannungsquelle verwenden, z. B. mit 0,1 % Anfangsgenauigkeit und geringer Temperaturdrift (unter 50 ppm/K, für Präzision unter 10 ppm/K),
- den Referenzpin mit dem im Datenblatt geforderten Kondensator abblocken, oft 100 nF plus 1–10 µF, direkt am Pin,
- Referenz und ADC-Masse sauber an die Analogmasse anbinden,
- bei ratiometrischen Messungen (Potentiometer, Brückensensor, NTC-Teiler) den Sensor aus derselben Spannung speisen wie die Referenz; dann kürzen sich Schwankungen heraus.

Die Referenz nicht neben Wärmequellen platzieren und keine großen Lasten aus ihr speisen. Zulässige Last und Stabilitätsbedingungen im Datenblatt prüfen.

## Anti-Aliasing-Filter
Ein Anti-Aliasing-Filter ist ein Tiefpass vor dem ADC, der Frequenzanteile oberhalb der halben Abtastrate unterdrückt. Nach dem Abtasttheorem werden Anteile über der halben Abtastrate (Nyquist-Frequenz) nicht einfach weggelassen, sondern als falsche, niedrigere Frequenzen ins Messergebnis gefaltet (Aliasing). Danach kann keine Software sie mehr entfernen.

Auslegung:
- Grenzfrequenz eines RC-Tiefpasses: f_g = 1 / (2π · R · C). Beispiel: 1 kΩ und 100 nF ergeben etwa 1,6 kHz.
- Ein einfaches RC-Glied dämpft nur mit 20 dB pro Dekade. Bei 12 Bit (Ziel etwa 72 dB Dämpfung) braucht man deshalb entweder eine deutlich höhere Abtastrate als die Signalbandbreite (Überabtastung, danach digital filtern) oder ein Filter höherer Ordnung.
- Den Kondensator direkt an den ADC-Eingang setzen. Er liefert zugleich die Ladung für den Abtastkondensator des ADC und stabilisiert die Messung. Damit die Ladungsteilung unter ½ LSB bleibt, braucht er bei 12 Bit grob das 8000-Fache der internen Abtastkapazität (bei 5–10 pF also einige 10 nF). Kleinere Werte gehen, wenn der Widerstand ihn zwischen zwei Messungen wieder nachladen kann.
- Den Widerstand so wählen, dass die Quellimpedanz die Vorgabe des ADC-Datenblatts einhält, sonst lädt der Abtastkondensator nicht vollständig.
- Für das Filter Kondensatoren mit stabiler Kennlinie verwenden (C0G/NP0), keine X7R oder Y5V im Signalweg, wenn es auf Genauigkeit ankommt.

## Kelvin-Anschluss am Shunt
Der Kelvin-Anschluss (Vierleitermessung) ist bei Strommessung mit einem Shunt-Widerstand Pflicht, sobald der Shunt klein ist. Bei einem Shunt von 10 mΩ und 5 A fallen nur 50 mV ab. Schon 1 mΩ Lotstelle oder Leiterbahn im Messpfad bringt 10 % Fehler, und Kupfer ändert seinen Widerstand um etwa 0,4 % je Kelvin.

So legst du den Kelvin-Anschluss aus:
- Der Laststrom fließt über breite Leiterbahnen oder Flächen in die äußeren Bereiche der Shunt-Pads.
- Die Messleitungen zweigen getrennt von den Lastleitungen an der Innenkante der Pads ab, möglichst mittig, dort wo der Spannungsabfall dem Shunt selbst entspricht.
- Beide Messleitungen eng nebeneinander als Paar zum Messverstärker führen, damit eingekoppelte Störungen auf beiden gleich sind und sich im Differenzverstärker aufheben.
- Keinen Laststrom über die Messleitungen fließen lassen und Messleitungen nicht an Masseflächen anschließen.
- Ein kleines RC-Filter (z. B. 10–100 Ω je Leitung und ein Kondensator dazwischen) direkt am Verstärker dämpft Störungen; Widerstände symmetrisch wählen. Eingangsströme des Verstärkers erzeugen an diesen Widerständen einen Fehler, deshalb die Höchstwerte im Datenblatt beachten.
- Viele Shunt-Hersteller geben empfohlene Pad-Layouts an, bei Vier-Pol-Shunts sind die Messanschlüsse separat herausgeführt.

## Trennung von Analog und Digital
Die Trennung von analogen und digitalen Schaltungsteilen auf einer Leiterplatte erfolgt am besten durch Platzierung, nicht durch geschlitzte Masseflächen. Digitale Ströme mit steilen Flanken erzeugen Spannungsabfälle auf gemeinsamen Masseabschnitten; liegen analoge Messpfade auf demselben Abschnitt, messen sie diese Störungen mit.

Bewährtes Vorgehen:
- Eine durchgehende Massefläche für die ganze Platine verwenden.
- Bauteile nach Funktion gruppieren: Analogteile auf eine Seite, Digitalteile und Schaltregler auf die andere, der ADC an der Grenze.
- Digitale Leitungen nicht durch den Analogbereich führen, analoge nicht durch den Digitalbereich. So bleiben die Rückströme in ihrem Bereich.
- Die Analogversorgung über eine Ferritperle oder ein RC-Glied bzw. einen eigenen LDO aus der Digitalversorgung ableiten und lokal abblocken.
- Die Pins AGND und DGND eines ADC laut Datenblatt meist beide auf die gemeinsame Massefläche direkt unter dem Baustein legen.

Getrennte Masseflächen, die an einem Punkt verbunden sind (Sternpunkt), sind nur sinnvoll, wenn keine Signale über die Trennung laufen. Bei Mikrocontrollern mit integriertem ADC ist das praktisch nie der Fall.

## Rauschen: Quellen und Gegenmaßnahmen
Rauschen in analogen Messschaltungen setzt die untere Grenze dessen, was du noch auflösen kannst. Die wichtigsten Quellen auf der Leiterplatte sind:
- Thermisches Rauschen von Widerständen: Rauschdichte etwa 4 nV/√Hz bei 1 kΩ und Raumtemperatur, steigt mit der Wurzel aus dem Widerstandswert. Hochohmige Teiler rauschen also mehr.
- Spannungs- und Stromrauschen des Operationsverstärkers laut Datenblatt; Stromrauschen wirkt an hohen Quellwiderständen.
- Funkelrauschen (1/f) bei tiefen Frequenzen, wichtig bei Gleichspannungsmessungen.
- Eingekoppelte Störungen: Schaltreglerfrequenz, Netzbrummen 50 Hz, digitale Takte.
- Quantisierungsrauschen des ADC.

Gegenmaßnahmen:
- Bandbreite auf das Nötige begrenzen. Rauschen steigt mit der Wurzel der Bandbreite; ein Filter, das die Bandbreite auf ein Hundertstel senkt, verringert das Rauschen auf ein Zehntel.
- Mittelwertbildung über N Messungen senkt unkorreliertes (weißes) Rauschen um den Faktor √N; gegen 1/f-Rauschen und Drift hilft sie kaum.
- Niedrige Widerstandswerte im Signalpfad, soweit Stromverbrauch und Belastung der Quelle es zulassen.
- Bei 50 Hz: Messzeit als ganzes Vielfaches von 20 ms wählen.
- Analogeingänge mit hoher Impedanz kurz halten und mit Masse umgeben.

## Operationsverstärker-Grundbeschaltung
Operationsverstärker (OPV) werden in der Messtechnik meist als Impedanzwandler, nichtinvertierender oder invertierender Verstärker oder Differenzverstärker beschaltet. Die Verstärkung legen die externen Widerstände fest:
- Spannungsfolger (Impedanzwandler): Ausgang direkt auf den invertierenden Eingang, Verstärkung 1. Entkoppelt hochohmige Quellen vom ADC.
- Nichtinvertierender Verstärker: V = 1 + R_f / R_g. Hoher Eingangswiderstand.
- Invertierender Verstärker: V = −R_f / R_in. Eingangswiderstand gleich R_in.
- Differenzverstärker mit vier Widerständen: Gleichtaktunterdrückung hängt stark von der Gleichheit der Widerstände ab. 1 % Toleranz begrenzt sie auf grob 30–40 dB, deshalb 0,1 % oder ein integrierter Instrumentenverstärker.

Praxispunkte:
- Rail-to-Rail-Typen wählen, wenn das Signal nahe an die Versorgung heranreicht; trotzdem erreicht der Ausgang die Schienen nur bis auf einige mV bis 100 mV.
- Den Versorgungspin direkt mit 100 nF abblocken.
- Kapazitive Last am Ausgang (lange Leitung, großer Filterkondensator) kann Schwingen verursachen. Abhilfe: Serienwiderstand 10–100 Ω vor dem Kondensator.
- Unbenutzte OPVs in Mehrfachgehäusen als Spannungsfolger auf eine definierte Spannung legen.
- Widerstände des Rückkopplungsnetzwerks dicht an die Eingänge setzen, die Leitung zum invertierenden Eingang kurz halten.

## Entscheidung: Interner ADC des Mikrocontrollers oder externer ADC?
Ob du den integrierten ADC eines Mikrocontrollers nutzt oder einen externen ADC einsetzt, entscheidet sich an der geforderten Genauigkeit und dem Störumfeld.

Empfehlung:
- Interner ADC (typisch 10–12 Bit) mit externer Referenz und gutem Layout: ausreichend für Messaufgaben bis etwa 0,5–1 % Genauigkeit, z. B. Batteriespannung, Temperatur mit NTC, Potentiometer.
- Externer ADC (16–24 Bit, z. B. Sigma-Delta-Typen, oft mit eingebautem programmierbarem Verstärker): bei Anforderungen besser als etwa 0,1 %, bei kleinen Signalen im Millivolt-Bereich wie Wägezellen und Thermoelementen oder wenn mehrere Kanäle gleichzeitig abgetastet werden müssen und der Mikrocontroller das nicht kann.

Begründung: Der interne ADC sitzt auf einem Chip mit schnell schaltender Digitallogik; sein effektiver Rauschabstand liegt oft 1–3 Bit unter der Nennauflösung. Ein externer ADC kann im Analogbereich platziert werden und hat eine bessere Referenzanbindung.

Alternativen: Überabtastung und Mittelung mit dem internen ADC gewinnt bei ausreichendem Rauschen etwa 1 Bit je Faktor 4 an Abtastungen; vorgeschalteter OPV zur Anpassung des Messbereichs.

Risiken: Ein 24-Bit-Wandler bringt nichts, wenn Referenz, Layout oder Sensor nur 0,1 % hergeben. Erst die Fehlerkette abschätzen, dann den Wandler wählen.

## Typische Fehler
Diese Fehler in analogen Messschaltungen auf Leiterplatten treten besonders häufig auf:
- Versorgungsspannung als ADC-Referenz, obwohl eine genaue Messung gefordert ist.
- Kein Kondensator direkt am ADC-Eingang, dazu hochohmiger Spannungsteiler (z. B. 1 MΩ): Der Abtastkondensator lädt nicht voll, das Ergebnis schwankt.
- Shunt ohne Kelvin-Anschluss, Messleitungen zweigen irgendwo von der Stromleitung ab.
- Massefläche in AGND und DGND geschlitzt, aber Digitalsignale laufen über den Schlitz.
- Schaltregler und seine Drossel direkt neben dem Messeingang oder der Referenz.
- Kein Anti-Aliasing-Filter, obwohl der Schaltregler mit einigen 100 kHz ins Signal einkoppelt.
- X7R- oder Y5V-Kondensatoren im Filter einer Präzisionsmessung.
- OPV mit großer kapazitiver Last ohne Serienwiderstand, der Ausgang schwingt.
- Differenzverstärker mit 1-%-Widerständen und Erwartung einer hohen Gleichtaktunterdrückung.
- Temperaturdrift ignoriert: Referenz, Shunt und Widerstände ändern ihren Wert mit der Temperatur.

```quiz
F: Warum ist die Versorgungsspannung des Mikrocontrollers als ADC-Referenz für genaue Messungen ungeeignet?
E: ungenau|toleranz|schwank|stör|rausch
F: Wozu dient ein Anti-Aliasing-Filter vor dem ADC?
E: tiefpass|filter|dämpf|unterdrück ; nyquist|halbe abtast|halben abtast|alias|falt|spiegel
F: Wie schließt du die Messleitungen an einen Shunt mit 10 mΩ an?
E: kelvin|vierleiter|4-leiter|vier-leiter ; getrennt|separat|eigene|innenkante|abzweig
F: Wie trennst du Analog- und Digitalteil auf einer Platine mit Mikrocontroller und integriertem ADC?
E: platzierung|platzier|gruppier|bereich|seite ; durchgehend|eine massefläche|gemeinsame|einzige|nicht schlitz|keine schlitz|ungeteilt
F: Wie berechnest du die Verstärkung eines nichtinvertierenden Verstärkers?
E: 1 +|1+|eins plus ; r_f|rf|r_g|rg|r2|r1|rückkopp
F: Was nimmst du für eine Wägezellenmessung, den internen ADC des Mikrocontrollers oder einen externen ADC, und warum?
E: extern|sigma-delta|24 bit|24-bit ; rausch|klein|genau|auflös
F: Was hilft gegen Schwingen eines OPV-Ausgangs mit großer kapazitiver Last?
E: serienwiderstand|widerstand in reihe|reihenwiderstand|vorwiderstand
```
