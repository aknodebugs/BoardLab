---
id: spannungsregler
titel: Spannungsregler – LDO und Schaltregler auswählen
stand: 1
---
# Spannungsregler – LDO und Schaltregler auswählen

## Linearregler und LDO: Funktionsprinzip
Ein Linearregler erzeugt eine stabile Ausgangsspannung, indem ein Durchlasstransistor die überschüssige Spannung als Wärme verbraucht. Der Eingangsstrom ist dabei praktisch gleich dem Ausgangsstrom plus einem kleinen Eigenbedarf. Ein LDO (Low-Dropout-Regler) ist ein Linearregler, der auch bei sehr kleiner Differenz zwischen Ein- und Ausgang noch regelt, typisch 0,1–0,5 V statt rund 2 V beim klassischen 7805 oder LM317.

Vorteile von Linearreglern:
- Sehr rauscharm und ohne Schaltfrequenz, gut für Analogteile, Sensoren, Referenzen, Funkmodule.
- Wenige externe Bauteile: meist nur je ein Eingangs- und Ausgangskondensator.
- Schnelle Reaktion auf Lastsprünge und gute Unterdrückung von Eingangsstörungen (PSRR) bei niedrigen Frequenzen; oberhalb von etwa 100 kHz lässt die PSRR bei vielen Typen deutlich nach.
- Kleine Fläche, niedriger Preis.

Der große Nachteil ist der Wirkungsgrad: er beträgt höchstens U_aus / U_ein. Von 12 V auf 3,3 V sind das nur etwa 27 %, der Rest wird Wärme.

## Verlustleistung eines Linearreglers berechnen
Die Verlustleistung eines Linearreglers oder LDO berechnet sich aus Spannungsdifferenz mal Strom:

P = (U_ein − U_aus) · I_aus + U_ein · I_q

Den Ruhestromanteil U_ein · I_q kann man bei Lastströmen über einige mA meist vernachlässigen.

Beispiele:
- 5 V auf 3,3 V bei 200 mA: P = 1,7 V · 0,2 A = 0,34 W. Unkritisch.
- 12 V auf 3,3 V bei 200 mA: P = 8,7 V · 0,2 A = 1,74 W. Kritisch.
- 12 V auf 5 V bei 500 mA: P = 3,5 W. Nur mit Kühlkörper.

Erwärmung abschätzen: ΔT = P · R_th,JA. Typische Werte für R_th,JA (Sperrschicht zu Umgebung) auf einer üblichen Platine: SOT-23 etwa 150–250 K/W, SOT-223 etwa 50–90 K/W mit Kupferfläche, DPAK etwa 30–60 K/W mit großer Kupferfläche. Die genauen Werte hängen stark von der Kupferfläche ab und stehen im Datenblatt. Beispiel: 1 W in SOT-223 mit 70 K/W gibt 70 K Erwärmung, bei 40 °C Umgebung also 110 °C Sperrschicht. Faustregel: Sperrschicht unter etwa 100–110 °C halten, auch wenn 125 °C erlaubt sind.

## Entscheidung: LDO oder Schaltregler?
Ob ein LDO oder ein Schaltregler passt, entscheidet vor allem die Verlustleistung.

Empfehlung:
- **LDO**, wenn die Verlustleistung (U_ein − U_aus) · I unter etwa 0,5 W im SOT-223 oder etwa 0,2–0,3 W im SOT-23 bleibt, wenn wenig Spannung zu verlieren ist (z. B. 5 V auf 3,3 V) oder wenn es auf Rauscharmut ankommt (ADC-Referenz, Analog, HF).
- **Schaltregler (Buck)**, wenn die Verlustleistung darüber liegt, bei großer Spannungsdifferenz (12 V oder 24 V auf 3,3 V) mit mehr als etwa 50–100 mA, oder bei Batteriebetrieb, wo jedes Prozent Wirkungsgrad Laufzeit bringt. Ein Buck-Regler erreicht bei mittlerer bis hoher Last typisch 85–95 %, bei sehr kleiner Last ohne Stromsparmodus deutlich weniger.
- **Kombination**: Schaltregler auf eine Zwischenspannung knapp über dem Ziel (z. B. 12 V → 3,8 V Buck, dann 3,3 V LDO) für rauscharme Versorgung mit gutem Wirkungsgrad. Dabei die PSRR des LDO bei der Schaltfrequenz prüfen, sie liegt dort oft nur bei 20–40 dB; sonst ein LC- oder Ferritfilter davor.

Risiken: Ein Schaltregler bringt Schaltrauschen und braucht sorgfältiges Layout; ein LDO an zu großer Spannungsdifferenz überhitzt und geht in die thermische Abschaltung. Ein Buck-Regler kann außerdem nicht über seine Eingangsspannung hinaus aufwärts wandeln, dafür ist ein Boost oder Buck-Boost nötig.

## Dropout-Spannung
Die Dropout-Spannung ist die kleinste Differenz zwischen Eingangs- und Ausgangsspannung, bei der ein Linearregler die Ausgangsspannung noch hält. Unterhalb davon folgt der Ausgang einfach dem Eingang minus dem Spannungsabfall am Durchlasstransistor.

Wichtige Eigenschaften:
- Der Dropout ist stromabhängig: das Datenblatt nennt ihn meist beim Nennstrom. Bei halbem Strom ist er bei MOSFET-LDOs etwa halb so groß, weil er sich wie ein Widerstand verhält.
- Er steigt mit der Temperatur und streut zwischen Exemplaren. Für die Auslegung den Maximalwert, nicht den typischen Wert nehmen.
- Klassische Regler mit Darlington-Durchlassstufe (7805, LM317) brauchen etwa 2–2,5 V Differenz, LDOs mit PNP-Transistor etwa 0,3–0,7 V, LDOs mit P-MOSFET oder N-MOSFET mit Hilfsspannung oft etwa 0,1–0,3 V beim Nennstrom.

Praxisbeispiel Li-Ion-Akku auf 3,3 V: Der Akku sinkt gegen Entladeende auf etwa 3,4–3,0 V. Ein LDO mit 0,25 V Dropout regelt nur bis etwa 3,55 V Eingang sauber, darunter sinkt der Ausgang mit. Ob das reicht, hängt von der Mindestspannung der Verbraucher ab. Sonst einen Buck-Boost verwenden oder die Schaltung für etwa 3,0 V auslegen.

## Stabilität und Ausgangskondensator (ESR)
Ein LDO ist ein Regelkreis, und seine Stabilität hängt oft vom Ausgangskondensator ab. Ältere LDOs mit PNP-Durchlasstransistor brauchen einen Ausgangskondensator mit einem ESR (Ersatzserienwiderstand) in einem bestimmten Fenster, zum Beispiel 0,1–5 Ω. Mit einem modernen Keramikkondensator mit sehr kleinem ESR (wenige mΩ) können sie schwingen. Früher löste man das mit Tantal-Kondensatoren oder einem kleinen Serienwiderstand.

Die meisten aktuellen LDOs sind ausdrücklich "Keramik-stabil" und brauchen nur eine Mindestkapazität, oft 1 µF oder 2,2 µF. Im Datenblatt nachsehen, welche Kapazität und welcher ESR-Bereich zulässig sind.

Wichtig bei Keramikkondensatoren (X5R, X7R): Die wirksame Kapazität sinkt mit der anliegenden Gleichspannung stark (DC-Bias-Effekt). Ein 10-µF-Kondensator in 0603 mit 6,3 V Nennspannung hat bei 5 V oft nur noch 2–5 µF (Herstellerkurve prüfen). Deshalb Nennspannung und Bauform großzügig wählen und die effektive Kapazität im Herstellertool prüfen.

Auch am Eingang gehört ein Kondensator dicht an den Regler, typisch 1–10 µF, besonders wenn die Zuleitung lang ist.

## Ruhestrom (Quiescent Current)
Der Ruhestrom I_q ist der Strom, den ein Regler für sich selbst verbraucht, auch wenn keine Last angeschlossen ist. Bei netzversorgten Geräten spielt er kaum eine Rolle, bei Batteriegeräten mit langen Schlafphasen ist er oft der wichtigste Kennwert.

Größenordnungen:
- Klassische Regler wie 7805 oder LM317: einige mA.
- Standard-LDOs: etwa 50–500 µA.
- Low-I_q-LDOs: etwa 0,5–5 µA.
- Schaltregler: im Leerlauf oft 10–100 µA, spezielle Low-Power-Typen mit Burst- oder PFM-Modus etwa 1–20 µA, einzelne auch unter 1 µA.

Rechenbeispiel: Ein Gerät schläft mit 5 µA Eigenbedarf an einer 1000-mAh-Zelle. Mit einem Regler mit 50 µA Ruhestrom fließen insgesamt 55 µA, Laufzeit ca. 760 Tage. Mit einem Regler mit 1 µA sind es 6 µA, rechnerisch über 19 Jahre, real begrenzt durch die Selbstentladung der Zelle.

Achtung: Manche LDOs haben bei Dropout einen deutlich erhöhten Ruhestrom, und viele Schaltregler sind nur im Burst-Modus sparsam; im erzwungenen PWM-Modus steigt der Eigenverbrauch auf mA.

## Auswahlkriterien für einen Spannungsregler
Bei der Auswahl eines Spannungsreglers gehst du am besten diese Punkte der Reihe nach durch:

1. **Eingangsspannungsbereich** inklusive Spitzen, Lastabwurf und Toleranzen. Der Absolutwert des Reglers braucht Abstand zur höchsten Eingangsspannung, sonst TVS-Diode vorschalten.
2. **Ausgangsspannung und Genauigkeit** (z. B. ±1 % oder ±2 %), fest oder einstellbar.
3. **Ausgangsstrom** mit Reserve von etwa 30–50 % über dem Spitzenstrom.
4. **Verlustleistung und Gehäuse:** beim LDO (U_ein − U_aus) · I gegen R_th prüfen, beim Schaltregler Wirkungsgrad im relevanten Lastbereich.
5. **Dropout** beim Maximalstrom und niedrigster Eingangsspannung.
6. **Ruhestrom**, wenn das Gerät aus einer Batterie lebt.
7. **Rauschen und PSRR** für Analog-, Audio- und HF-Versorgungen.
8. **Zusatzfunktionen:** Enable-Pin, Power-Good, Softstart, Strombegrenzung, Übertemperaturschutz, Entladung des Ausgangs.
9. **Verfügbarkeit und Zweitquellen**, bei Bestückung durch einen Fertiger auch die Lagerverfügbarkeit dort prüfen.

## Typische Fehler bei Spannungsreglern
Diese Fehler bei der Auslegung von Spannungsreglern sind besonders häufig:

- LDO von 12 V auf 3,3 V für ein Funkmodul mit 300 mA Spitzen: rund 2,6 W Verlust, der Regler geht in die thermische Abschaltung.
- Typischen statt maximalen Dropout angesetzt: die Schaltung fällt bei leerem Akku oder Wärme aus.
- Ausgangskondensator zu klein, weil die DC-Bias-Abnahme bei Keramik übersehen wurde, oder ein alter LDO mit Keramik statt dem verlangten ESR betrieben: der Regler schwingt.
- Kondensatoren weit vom Regler entfernt platziert: Leitungsinduktivität macht die Stütze wirkungslos.
- Kühlfläche am Tab des SOT-223 oder DPAK vergessen oder durch Lötstopplack und dünne Anbindung entwertet.
- Ruhestrom im Batteriebetrieb ignoriert: das Gerät leert den Akku im Schlaf in Wochen statt Jahren.
- Rückspeisung: Ausgang liegt höher als Eingang (z. B. bei abgeschalteter Versorgung und geladenen Kondensatoren), Strom fließt rückwärts durch den Regler. Manche Typen vertragen das nicht, dann Diode oder Typ mit Rückstromschutz wählen.
- Maximale Eingangsspannung ohne Reserve gewählt: Einschaltspitzen bei Steckernetzteilen oder langen Kabeln überschreiten sie.

```quiz
F: Wie groß ist die Verlustleistung eines LDO, der 12 V auf 3,3 V bei 200 mA regelt?
E: 1,74|1.74|1,7 w|1.7 w|1,7w|1.7w|1740
F: Was nimmst du für die Versorgung von 24 V auf 3,3 V bei 500 mA, und warum?
E: schaltregler|buck|abwärtswandler|abwaertswandler ; verlust|wirkungsgrad|wärme|waerme
F: Was ist die Dropout-Spannung eines Linearreglers?
E: differenz|unterschied|abstand ; eingang|ausgang
F: Warum kann ein älterer LDO mit einem Keramikkondensator am Ausgang schwingen?
E: esr|ersatzserienwiderstand
F: Warum hat ein 10-µF-Keramikkondensator an 5 V oft deutlich weniger Kapazität als aufgedruckt?
E: bias|gleichspannung|spannungsabhängig|spannungsabhaengig|anliegende spannung
F: Welcher Kennwert eines Reglers ist bei Batteriegeräten mit langen Schlafphasen besonders wichtig?
E: ruhestrom|quiescent|i_q|iq|eigenverbrauch|eigenbedarf
```
