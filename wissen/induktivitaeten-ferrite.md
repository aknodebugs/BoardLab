---
id: induktivitaeten-ferrite
titel: Induktivitäten und Ferrite: Speicherdrossel, Ferritperle, Gleichtaktdrossel
stand: 1
---
# Induktivitäten und Ferrite: Speicherdrossel, Ferritperle, Gleichtaktdrossel

## Speicherdrossel im Schaltregler
Eine Speicherdrossel speichert in einem Schaltregler (Buck, Boost, Buck-Boost) Energie im Magnetfeld und gibt sie im nächsten Schaltabschnitt wieder ab. Ihr Strom besteht aus einem Gleichanteil, dem Laststrom, und einem dreieckförmigen Rippelstrom.

Für einen Abwärtswandler (Buck) gilt näherungsweise: ΔI = (U_ein − U_aus) · D / (f · L) mit dem Tastverhältnis D = U_aus / U_ein und der Schaltfrequenz f. Daraus folgt L = (U_ein − U_aus) · D / (f · ΔI).

Faustregel: Den Rippelstrom auf etwa 20 bis 40 % des maximalen Laststroms auslegen, sofern das Regler-Datenblatt nichts anderes vorgibt. Beispiel: 12 V auf 5 V, 2 A, 500 kHz, Rippel 30 % = 0,6 A. D ≈ 0,42, also L ≈ 7 V · 0,42 / (500 kHz · 0,6 A) ≈ 9,8 µH; man wählt 10 µH.

Größere Induktivität bedeutet weniger Rippel und kleineren Ausgangsrippel, aber größere Bauform, höheren DCR und langsamere Reaktion auf Lastsprünge. Kleinere Induktivität reagiert schneller, erhöht aber Spitzenstrom und Verluste. Viele Regler-ICs geben einen Bereich vor, weil die interne Kompensation darauf abgestimmt ist.

## Sättigungsstrom und Nennstrom von Drosseln
Der Sättigungsstrom (I_sat) und der thermische Nennstrom (I_rms) sind die zwei wichtigsten Stromangaben einer Speicherdrossel und bedeuten Verschiedenes.

- I_sat: Strom, bei dem die Induktivität um einen festgelegten Anteil gefallen ist, je nach Hersteller oft 10, 20 oder 30 %. Der Kern ist dann teilweise gesättigt. Angaben verschiedener Hersteller sind deshalb nicht direkt vergleichbar.
- I_rms: Strom, bei dem sich die Drossel um einen festgelegten Wert erwärmt, oft 20 oder 40 K. Er beschreibt die Wärme durch Wicklungsverluste.

Der Spitzenstrom in der Drossel beträgt I_spitze = I_last + ΔI / 2. Dieser Spitzenstrom muss sicher unter I_sat liegen, und zwar bei der höchsten Betriebstemperatur, denn bei Ferrit sinkt I_sat mit steigender Temperatur. Zusätzlich sollte I_sat über der Strombegrenzung des Reglers liegen, damit die Drossel auch im Kurzschlussfall nicht hart sättigt.

Ferritkerne sättigen abrupt: Die Induktivität bricht scharf ein, der Strom steigt steil an und kann den Schalter zerstören. Pulverkern- und Metallkomposit-Drosseln sättigen weich, die Induktivität sinkt allmählich.

## DCR und Verluste in der Drossel
Der Gleichstromwiderstand (DCR) einer Drossel ist der ohmsche Widerstand ihrer Wicklung. Er verursacht Verluste P = I_rms² · DCR. Bei 2 A und 50 mΩ sind das 0,2 W, bei 3 A schon 0,45 W.

Zu den Wicklungsverlusten kommen Kernverluste durch das wechselnde Magnetfeld. Sie hängen vom Rippelstrom, von der Schaltfrequenz und vom Kernmaterial ab. Bei hoher Schaltfrequenz und großem Rippel können sie die DCR-Verluste übersteigen. Manche Hersteller bieten Rechentools für die Gesamtverluste an; deren Ergebnis ist aussagekräftiger als der DCR allein.

Zielkonflikt: Mehr Windungen bedeuten mehr Induktivität, aber auch mehr DCR. Bei gleicher Induktivität hat eine größere Bauform meist weniger DCR und mehr I_sat.

Faustregeln:
- DCR-Verluste auf etwa 1 bis 3 % der Ausgangsleistung begrenzen, wenn Wirkungsgrad wichtig ist.
- Drosselerwärmung im Betrieb unter etwa 40 K halten und die Umgebungstemperatur addieren.
- Bei Batteriegeräten mit kleinem Laststrom zählen Kernverluste und Ruhestrom des Reglers oft mehr als der DCR.

## Entscheidung: Wie wählst du die Speicherdrossel für einen Buck-Wandler?
Die Auswahl einer Speicherdrossel folgt am besten einer festen Reihenfolge.

Empfehlung:
1. Induktivität aus dem Regler-Datenblatt oder aus der Rippelformel mit 20 bis 40 % Rippel bestimmen.
2. Spitzenstrom berechnen: I_last + ΔI / 2.
3. I_sat mindestens 20 bis 30 % über dem Spitzenstrom wählen, besser über der Strombegrenzung des Reglers, bei höchster Betriebstemperatur.
4. I_rms mindestens 20 % über dem Effektivstrom.
5. Geschirmte Bauform wählen, wenn Platz und Budget es erlauben.
6. DCR für den Wirkungsgrad vergleichen.

Begründung: Eine gesättigte Drossel lässt den Strom unkontrolliert ansteigen und gefährdet den Schalter. Eine ungeschirmte Drossel strahlt ihr Magnetfeld in die Umgebung und stört benachbarte Leitungen und Sensoren.

Alternativen: Metallkomposit-Drosseln (geformte, geschirmte Bauform) sättigen weich und sind robust gegen Stromspitzen, haben aber oft etwas höhere Kernverluste. Ferritdrosseln sind verlustarm, sättigen aber hart.

Risiken: I_sat-Angaben unterschiedlicher Hersteller beziehen sich auf verschiedene Induktivitätsabfälle; immer die Definition im Datenblatt lesen.

## Ferritperlen: Impedanz über der Frequenz
Eine Ferritperle (Ferrite Bead) ist ein Bauteil, das hochfrequente Störungen in Wärme umwandelt. Sie besteht aus einem Leiter in verlustbehaftetem Ferritmaterial. Bei niedrigen Frequenzen verhält sie sich wie eine kleine Induktivität, im Bereich ihrer Wirkfrequenz überwiegt der ohmsche, also dämpfende Anteil.

Datenblätter nennen die Impedanz meist bei 100 MHz, etwa „600 Ω bei 100 MHz“. Dieser Einzelwert sagt wenig über das Verhalten bei anderen Frequenzen. Maßgeblich ist die Impedanzkurve mit ihren Anteilen R (Widerstand, dämpfend) und X (Reaktanz, speichernd). Im Bereich, in dem R überwiegt, filtert die Perle verlustbehaftet; dort ist sie am nützlichsten.

Typische Werte: Bei 1 MHz haben viele Perlen nur wenige Ohm Impedanz. Gegen Schaltregler-Rippel bei einigen hundert kHz wirken sie deshalb kaum. Ihr Einsatzbereich liegt typisch zwischen etwa 10 MHz und einigen hundert MHz.

Weitere Angaben: DCR (meist einige 10 bis einige 100 mΩ) und Nennstrom. Der DCR verursacht einen Spannungsabfall, der bei höheren Strömen und niedrigen Versorgungsspannungen stören kann.

## DC-Abhängigkeit und Resonanz von Ferritperlen
Die Impedanz einer Ferritperle hängt stark vom Gleichstrom ab, der durch sie fließt. Der Gleichstrom magnetisiert das Ferrit vor, und die wirksame Permeabilität sinkt. Eine Perle mit 600 Ω bei 100 MHz ohne Strom kann bei ihrem Nennstrom nur noch einen Bruchteil davon haben, je nach Typ deutlich weniger als die Hälfte. Viele Hersteller zeigen Kurven für verschiedene Gleichströme; nur diese gelten für den Betrieb.

Faustregel: Ferritperle so wählen, dass der Betriebsstrom deutlich unter dem Nennstrom liegt, etwa bei 20 bis 50 %, und die Impedanzkurve bei diesem Strom prüfen.

Resonanz: Die Ferritperle bildet mit dem nachfolgenden Abblockkondensator einen LC-Tiefpass. Bei niedrigen Frequenzen, wo die Perle induktiv und kaum dämpfend ist, entsteht eine Resonanz, oft im Bereich von einigen 10 kHz bis wenigen MHz. Dort kann die Störspannung sogar verstärkt statt gedämpft werden, besonders bei Lastsprüngen.

Abhilfe: Resonanz berechnen, f = 1 / (2π · √(L · C)), und dämpfen, etwa durch einen Elko oder Polymer mit etwas ESR parallel zum Keramikkondensator oder einen kleinen Serienwiderstand. Alternativ eine Perle mit niedrigerer Induktivität im kritischen Bereich wählen.

## Entscheidung: Ferritperle, RC-Filter, LDO oder gar nichts?
Die Frage stellt sich, wenn eine empfindliche Versorgung (ADC, PLL, Audio, HF) von einer gestörten Versorgung getrennt werden soll.

Empfehlung:
- Ferritperle mit Abblockkondensator dahinter: gegen hochfrequente Störungen oberhalb von etwa 10 MHz bei kleinen bis mittleren Strömen, etwa für die Analogversorgung eines Mikrocontrollers oder einer PLL. Impedanzkurve beim Betriebsstrom prüfen und Resonanz dämpfen.
- RC-Filter: bei sehr kleinen Strömen (einige mA), wenn ein Spannungsabfall akzeptabel ist. Einfach, ohne Resonanzproblem.
- LDO mit guter Unterdrückung (PSRR): gegen niederfrequente Störungen und Schaltregler-Rippel im Bereich bis einige 100 kHz, wo eine Ferritperle kaum wirkt. PSRR bei der Schaltfrequenz im Datenblatt prüfen: Bei vielen LDOs fällt sie oberhalb von etwa 100 kHz deutlich ab, dann LC-Vorfilter plus LDO.
- LC-Filter mit richtiger Drossel: gegen Schaltregler-Rippel bei größeren Strömen.
- Nichts: Ausgänge von Schaltreglern für Prozessorkerne mit schnellen Lastsprüngen. Eine Ferritperle dort verschlechtert die Regelung und kann schwingen.

Begründung: Ferritperlen sind breitbandige Dämpfer für Hochfrequenz, keine Allzweckfilter. Ihr Nutzen hängt von Frequenz, Strom und Kondensator ab.

Risiken: Resonanzüberhöhung, Spannungsabfall am DCR, Sättigung durch Gleichstrom.

## Gleichtaktdrosseln
Eine Gleichtaktdrossel (Common Mode Choke) besteht aus zwei oder mehr Wicklungen auf einem gemeinsamen Kern. Sie unterscheidet zwischen Gegentakt- und Gleichtaktströmen.

- Gegentaktstrom (Nutzsignal): Hin- und Rückstrom fließen entgegengesetzt, ihre Magnetfelder heben sich im Kern auf. Die Drossel ist für das Signal fast unsichtbar.
- Gleichtaktstrom (Störung): Auf beiden Leitungen fließt der Strom in dieselbe Richtung, etwa über Streukapazitäten zur Erde. Die Felder addieren sich, die Drossel wirkt mit hoher Impedanz.

Einsatz:
- Netzeingänge von Schaltnetzteilen, zusammen mit X- und Y-Kondensatoren als Netzfilter.
- Differenzielle Datenleitungen wie USB, CAN, RS-485 und Ethernet gegen Gleichtaktstörungen und zur Senkung der Abstrahlung.
- Gleichspannungseingänge mit langen Kabeln.

Auswahl: Gleichtaktimpedanz bei der Störfrequenz, Nennstrom, DCR und bei Datenleitungen die differenzielle Grenzfrequenz, die deutlich über der Signalfrequenz liegen muss. Die Streuinduktivität wirkt als kleine Gegentaktdrossel; bei Netzfiltern ist das teils erwünscht, bei schnellen Datenleitungen verschlechtert sie das Signal.

## Entscheidung: Gleichtaktdrossel auf Datenleitungen ja oder nein?
Die Frage, ob eine Gleichtaktdrossel auf einer Datenleitung nötig ist, lässt sich an Kabellänge, Umgebung und EMV-Anforderung festmachen.

Empfehlung: Bei USB 2.0 Full-Speed und High-Speed auf kurzen internen Verbindungen meist weglassen, aber einen Footprint vorsehen, der mit 0-Ω-Brücken bestückt werden kann. Bei CAN, RS-485 oder Ethernet mit langen Kabeln außerhalb des Gehäuses eine Gleichtaktdrossel einplanen; bei Ethernet ist sie oft im Übertrager oder in der Buchse bereits enthalten.

Begründung: Die Drossel reduziert Gleichtaktabstrahlung des Kabels und verbessert die Störfestigkeit. Sie bringt aber Streuinduktivität und Fehlanpassung in die Leitung, was bei schnellen Signalen das Augendiagramm verschlechtert.

Alternativen: Gute Masseführung, geschirmte Kabel mit sauber angebundenem Schirm, Abschlusswiderstände und ESD-Schutz lösen viele Probleme ohne Drossel.

Risiken: Drossel mit zu niedriger differenzieller Grenzfrequenz verfälscht das Nutzsignal. Drossel ohne Rückstrompfad-Konzept bringt wenig, weil die Störung einen anderen Weg findet.

## Layout von Drosseln und Ferriten
Das Layout von Induktivitäten entscheidet mit über EMV und Funktion. Für die Verlegung gilt in BoardLab: Leiterbahnen nur in 0°-, 45°- und 90°-Richtung.

Speicherdrossel im Schaltregler:
- Den Schaltknoten (SW) zwischen Schalter und Drossel so klein wie möglich halten, aber breit genug für den Strom. Er führt schnelle Spannungsflanken und strahlt kapazitiv ab.
- Ist der Wicklungsanfang der Drossel markiert (Punkt), ihn an den Schaltknoten legen; die äußere Wicklung liegt dann am ruhigen Ausgang und schirmt etwas.
- Die Hochstromschleife aus Eingangskondensator, Schalter und Diode bzw. Low-Side-Schalter kompakt halten.
- Keine empfindlichen Leitungen (Feedback, Analog) unter oder direkt neben einer ungeschirmten Drossel führen.
- Feedback-Abgriff am Ausgangskondensator, nicht am Schaltknoten.

Ferritperle: direkt am Übergang zwischen gestörtem und sauberem Versorgungsbereich platzieren, den Abblockkondensator unmittelbar dahinter, mit kurzer Anbindung an Masse.

Gleichtaktdrossel: direkt am Steckverbinder platzieren, damit die Störung vor der Verteilung auf der Platine abgefangen wird. Differenzielle Leitungen symmetrisch und als Paar hinein- und herausführen.

## Typische Fehler mit Induktivitäten und Ferriten
Typische Fehler mit Drosseln und Ferritperlen zeigen sich oft erst unter Last oder im EMV-Test:
- Drossel nur nach I_rms ausgewählt; der Spitzenstrom liegt über I_sat, die Drossel sättigt, und der Strom steigt unkontrolliert.
- I_sat bei Raumtemperatur geprüft, obwohl er bei Ferrit mit steigender Temperatur sinkt.
- Ferritperle nach dem Wert bei 100 MHz ausgewählt, ohne die DC-Abhängigkeit zu beachten; beim Betriebsstrom bleibt kaum Impedanz übrig.
- Ferritperle gegen Schaltregler-Rippel von einigen 100 kHz eingesetzt, wo sie nahezu wirkungslos ist.
- Resonanz zwischen Ferritperle und Keramikkondensator übersehen; Störungen werden verstärkt.
- Ferritperle in den Ausgang eines Kernspannungsreglers gesetzt; die Spannung bricht bei Lastsprüngen ein.
- Ungeschirmte Drossel direkt neben Feedback-Leitung oder Sensoreingang platziert.
- Gleichtaktdrossel mit zu niedriger differenzieller Grenzfrequenz auf eine schnelle Datenleitung gesetzt.
- Gleichtaktdrossel weit weg vom Steckverbinder platziert, sodass Störungen vorher schon auf der Platine verteilt sind.

```quiz
F: Auf welchen Anteil des Laststroms legst du den Rippelstrom einer Buck-Speicherdrossel typischerweise aus?
E: 20|30|40
F: Welcher Strom muss unter dem Sättigungsstrom der Drossel liegen, und was ist zusätzlich zu beachten?
E: spitze|peak|maximal|höchst ; temperatur|warm|heiß|strombegrenzung|begrenz|current limit|kurzschluss
F: Was passiert mit der Impedanz einer Ferritperle, wenn Gleichstrom durch sie fließt?
E: sinkt|fällt|nimmt ab|geringer|kleiner|bruchteil|reduz
F: Was nimmst du gegen Schaltregler-Rippel von einigen 100 kHz vor einer empfindlichen Analogversorgung: Ferritperle oder LDO, und warum?
E: ldo|linearregler ; psrr|unterdrück|niederfrequen|wirkungslos|kaum|wenig|niedrig|gering
F: Warum kann eine Ferritperle mit einem Keramikkondensator Störungen verstärken, und was hilft?
E: resonanz|schwingkreis|überhöh ; dämpf|esr|elko|polymer|serienwiderstand|widerstand
F: Warum lässt eine Gleichtaktdrossel das Nutzsignal einer differenziellen Leitung fast ungehindert durch?
E: gegentakt|entgegengesetzt|gegenläufig|gegensinnig|umgekehrt|differenz ; heben sich|aufheb|kompens|neutralis
F: Wo platzierst du eine Gleichtaktdrossel auf der Platine?
E: stecker|steckverbinder|buchse|anschluss|connector|kabel
```
