---
id: dioden-schutz
titel: Dioden und Schutzbeschaltung
stand: 1
---
# Dioden und Schutzbeschaltung

## Schottky-Dioden: Eigenschaften und Einsatz
Schottky-Dioden haben einen Metall-Halbleiter-Übergang statt eines PN-Übergangs. Dadurch ist ihre Flussspannung niedrig, typisch etwa 0,3–0,6 V bei Nennstrom statt 0,7–1 V bei einer Silizium-PN-Diode, und sie schalten praktisch ohne Sperrverzögerung (keine Reverse-Recovery-Ladung). Deshalb sind sie erste Wahl als Freilaufdiode in nicht synchronen Schaltreglern, als Verpolschutz bei kleinen Strömen und für ODER-Verknüpfungen von Versorgungen.

Nachteile, die du einplanen musst:
- Hoher Sperrstrom, der mit der Temperatur stark steigt (grob Verdopplung alle 10 °C). Bei 100 °C können aus wenigen µA einige mA werden. Das stört bei Batteriegeräten und Präzisionsschaltungen.
- Begrenzte Sperrspannung, verbreitet 20–100 V; höhere Sperrspannung bringt höhere Flussspannung.
- Thermisches Weglaufen ist möglich: mehr Sperrstrom erwärmt die Diode, die dann noch mehr Sperrstrom zieht. Bei großer Sperrspannung und warmer Umgebung Datenblattkurven prüfen.

Faustregel: Sperrspannung mindestens 1,5- bis 2-fach über der höchsten auftretenden Spannung wählen, Strom mit Reserve und die Verlustleistung P = U_F · I_mittel gegen die Gehäusegrenze prüfen.

## Zener-Dioden: Spannungsreferenz und einfache Begrenzung
Zener-Dioden werden in Sperrrichtung betrieben und halten ab ihrer Zenerspannung die Spannung annähernd konstant. Sie eignen sich als einfache Referenz, als Pegelbegrenzung an Eingängen und zum Schutz eines MOSFET-Gates (z. B. 12–15 V Zener zwischen Gate und Source).

Wichtige Punkte:
- Die Zenerspannung ist bei einem bestimmten Teststrom spezifiziert (oft 1–5 mA bei kleinen Typen). Bei sehr kleinen Strömen ist der Knick weich, die Spannung liegt dann deutlich tiefer.
- Unter etwa 5 V ist die Kennlinie weich und der Temperaturkoeffizient negativ; um 5–6 V ist er nahe null, darüber positiv. Als genaue Referenz taugen kleine Zenerspannungen kaum, dafür gibt es Referenz-ICs (z. B. TL431).
- Ein Vorwiderstand ist Pflicht. Er begrenzt den Strom: R = (U_ein,max − U_Z) / I_Z,max, und die Zener muss P = U_Z · I_Z sicher abführen können.

Zener-Dioden sind keine guten Überspannungsschutz-Bauteile für energiereiche Pulse. Dafür sind TVS-Dioden gebaut, die kurzzeitig viel höhere Pulsleistung aufnehmen.

## TVS-Dioden: Arbeitsspannung und Klemmspannung richtig wählen
TVS-Dioden (Suppressordioden) begrenzen kurze Überspannungspulse, etwa durch Lastabwurf, Induktivitäten oder Surge. Drei Spannungen im Datenblatt sind entscheidend:
- Arbeitsspannung V_RWM (Stand-off): bis hierher leitet die TVS praktisch nicht, nur ein kleiner Leckstrom fließt.
- Durchbruchspannung V_BR: ab hier beginnt sie zu leiten, typisch 10–20 % über V_RWM.
- Klemmspannung V_C: die Spannung, die beim spezifizierten Pulsstrom tatsächlich anliegt. Sie beträgt bei verbreiteten Typen etwa das 1,5- bis 1,7-Fache von V_RWM, bei kleinen Arbeitsspannungen (unter 10 V) auch mehr.

Auswahl in dieser Reihenfolge:
1. V_RWM mindestens gleich der höchsten normalen Betriebsspannung, inklusive Toleranz (bei 24-V-Systemen oft 26–30 V V_RWM).
2. V_C beim erwarteten Pulsstrom muss unter der Absolutgrenze der geschützten Bauteile liegen. Das ist der Punkt, an dem viele Auslegungen scheitern.
3. Pulsleistung (z. B. 400 W, 600 W, 1500 W bei 10/1000 µs) passend zur Bedrohung wählen.
4. Unidirektional für Gleichspannung, bidirektional für Signale, die beide Polaritäten führen.

Die TVS gehört direkt an den Steckverbinder, mit kurzer, breiter Verbindung zur Masse. Eine unidirektionale TVS leitet bei negativer Spannung wie eine normale Diode und begrenzt dann auf etwa −1 V.

## ESD-Schutzdioden für Schnittstellen
ESD-Schutzdioden sind kleine TVS-Arrays für Signalleitungen wie USB, Taster, Sensorleitungen oder Debug-Stecker. Eine elektrostatische Entladung hat Anstiegszeiten unter 1 ns und hohe Spitzenströme: bei der Prüfung nach IEC 61000-4-2 mit 8 kV Kontaktentladung liegt die erste Stromspitze bei rund 30 A. Ohne Schutz gehen Eingänge von Mikrocontrollern dabei leicht kaputt oder werden vorgeschädigt.

Auswahlkriterien:
- Arbeitsspannung passend zum Signalpegel (z. B. 3,3 V oder 5 V).
- Kapazität je Leitung: für schnelle Signale wie USB 2.0 High-Speed unter etwa 1–2 pF, für langsame Signale unkritisch.
- Klemmspannung bei 8 A oder 16 A (TLP-Messung) möglichst niedrig.
- ESD-Festigkeit des Bauteils selbst mindestens 8 kV Kontakt.

Layout entscheidet über die Wirkung: Die ESD-Diode sitzt direkt am Stecker, die Leitung läuft vom Stecker zuerst über das Diodenpad und erst dann zum IC. Der Massepin bekommt eine kurze Verbindung mit eigener Durchkontaktierung zur Massefläche. Jede zusätzliche Leiterbahnlänge bringt Induktivität: schon 1 nH ergibt bei 30 A Anstieg in etwa 1 ns rund 30 V zusätzlich (U = L · di/dt).

## Entscheidung: TVS, Zener oder ESD-Diode?
Welche Schutzdiode du nimmst, hängt von Energie und Geschwindigkeit des Störereignisses ab.

Empfehlung:
- **Versorgungseingang (12 V, 24 V, Kfz):** TVS-Diode mit V_RWM knapp über der Maximalspannung und ausreichender Pulsleistung (400–600 W SMA/SMB-Klasse für Geräte mit kurzem Kabel, 1500 W SMC-Klasse bei Kfz oder langen Leitungen). Begründung: nur TVS sind für Pulsenergie spezifiziert.
- **Datenleitungen am Stecker:** ESD-Diodenarray mit niedriger Kapazität. Begründung: kleine Bauform, geringe Kapazität, für ESD-Pulse charakterisiert.
- **Spannungsbegrenzung mit Dauerstrom, z. B. Gate-Schutz oder Pegelbegrenzung mit Vorwiderstand:** Zener-Diode. Begründung: definierte Spannung bei kleinem Dauerstrom.

Alternativen und Risiken: Eine Zener anstelle einer TVS am Versorgungseingang brennt bei Surge durch. Eine TVS mit zu niedriger V_RWM leitet schon im Normalbetrieb, erwärmt sich und fällt aus. Eine ESD-Diode mit hoher Kapazität verschlechtert schnelle Signale. Bei langen Leitungen oder Außenbereich zusätzlich Serienwiderstand oder Ferrit vor dem IC vorsehen.

## Verpolschutz mit Diode oder P-MOSFET
Verpolschutz verhindert Schaden, wenn die Versorgung falsch herum angeschlossen wird. Drei verbreitete Lösungen:

1. **Serien-Diode in der Plusleitung:** einfach und robust. Verlust P = U_F · I. Mit einer Schottky bei 2 A und 0,45 V sind das etwa 0,9 W, mit einer Siliziumdiode ca. 1,5–2 W. Zusätzlich fehlt die Flussspannung am Ausgang.
2. **P-Kanal-MOSFET in der Plusleitung:** Drain an den Eingang, Source zur Schaltung, Gate über Widerstand nach Masse. Bei richtiger Polung leitet zuerst die Body-Diode, dann schaltet der MOSFET voll durch. Verlust nur I² · R_DS(on): bei 2 A und 20 mΩ etwa 80 mW. Bei Eingangsspannung über der zulässigen V_GS (oft ±20 V) eine Zener von 10–15 V zwischen Gate und Source plus Gatewiderstand vorsehen.
3. **Parallel-Diode mit Sicherung:** Diode in Sperrrichtung über dem Eingang, bei Verpolung leitet sie und die Sicherung löst aus. Günstig, aber das Gerät braucht danach eine neue Sicherung bzw. muss ein PTC abkühlen.

Ein N-MOSFET in der Masseleitung funktioniert ebenfalls und ist günstiger, trennt aber die Masse auf, was bei geteilten Massen mit anderen Geräten (USB, Bus) Probleme macht.

## Entscheidung: Verpolschutz mit Diode oder P-MOSFET?
Für den Verpolschutz einer Gleichspannungsversorgung gilt folgende Empfehlung:

- **Bis etwa 0,5 A und wenn 0,3–0,5 V Spannungsverlust egal sind:** Schottky-Diode in Serie. Begründung: ein Bauteil, keine Gate-Probleme, schützt auch gegen Rückspeisung.
- **Ab etwa 1 A oder bei Batteriebetrieb:** P-Kanal-MOSFET. Begründung: der Spannungsabfall liegt nur im Millivoltbereich, die Verlustleistung sinkt um eine Größenordnung, kein Kühlkörper nötig. Auf Logic-Level-Ansteuerung achten, wenn die Eingangsspannung klein ist (z. B. 3,7 V Li-Ion): R_DS(on) muss bei der tatsächlich anliegenden V_GS spezifiziert sein.
- **Für hohe Ströme oder Kfz:** spezielle Ideal-Dioden-Controller mit N-MOSFET.

Risiken: Ein P-MOSFET sperrt keine Rückspeisung von der Ausgangsseite, wenn der Ausgang höher als der Eingang liegt, denn er leitet in beide Richtungen. Wird das gebraucht (z. B. Pufferkondensatoren oder ODER-Schaltung), ist eine Diode oder ein Ideal-Dioden-Controller besser. Ohne Gate-Zener kann eine Überspannung am Eingang das Gate zerstören.

## Sicherungen und PTC-Rückstellsicherungen
Sicherungen schützen gegen Überstrom, etwa bei Kurzschluss, Bauteilausfall oder ausgelöster Verpol-Paralleldiode. Zwei Arten sind auf Platinen üblich:

- **Schmelzsicherung (SMD oder Halter):** löst definiert aus und trennt sicher. Kennwerte: Nennstrom, Auslösecharakteristik (flink oder träge), Nennspannung und Ausschaltvermögen. Nennstrom etwa 1,25- bis 1,5-fach über dem normalen Betriebsstrom wählen; bei hohen Einschaltströmen (Kondensatoren, Motoren) träge Typen nehmen. Die Nennspannung muss mindestens der Versorgungsspannung entsprechen.
- **PTC-Rückstellsicherung (Polyfuse):** Widerstand steigt bei Überstrom stark an, nach Abkühlung wird sie wieder leitfähig. Kennwerte: Haltestrom I_hold (sicher kein Auslösen) und Auslösestrom I_trip, meist etwa 2× I_hold. Nachteile: Auslösezeit von Millisekunden bis Sekunden, im ausgelösten Zustand fließt ein Reststrom, der Kaltwiderstand verursacht Spannungsabfall, und I_hold sinkt bei Wärme deutlich (bei 60 °C oft nur noch 70–80 % des Wertes bei 25 °C).

Die Sicherung sitzt am Eingang, vor TVS und Verpolschutz, damit sie auch deren Ausfallströme abfängt. Sie muss dann den Surge-Puls der TVS aushalten, ohne auszulösen: Schmelzintegral I²t der Sicherung mit dem Pulsstrom vergleichen. Für Geräte mit Sicherheitsanforderungen (IEC 62368-1) Sicherungstyp und Zulassung beim Prüfer klären.

## Typische Fehler bei Dioden und Schutzbeschaltung
Diese Fehler treten bei Schutzschaltungen immer wieder auf:

- TVS nur nach Arbeitsspannung ausgewählt, Klemmspannung nicht geprüft: bei 24-V-Systemen klemmt eine TVS mit 26 V Arbeitsspannung beim vollen Pulsstrom erst bei rund 42 V, was einen Regler mit 36 V oder 40 V Absolutgrenze zerstören kann.
- Schutzdiode weit vom Stecker entfernt oder mit dünner, langer Masseverbindung: der Puls erreicht den IC, bevor die Diode wirksam wird.
- Zener-Diode ohne Vorwiderstand oder mit zu kleiner Verlustleistung.
- Schottky-Sperrstrom bei Hitze vergessen: Batterie wird über die Diode entladen.
- P-MOSFET-Verpolschutz mit vertauschtem Drain und Source eingebaut: im Normalbetrieb scheint alles zu funktionieren, bei Verpolung leitet aber die Body-Diode und der Schutz wirkt nicht. Richtig ist Drain zum Eingang, Source zur Schaltung.
- Kein Gate-Schutz beim P-MOSFET bei Eingangsspannungen über 20 V.
- PTC mit I_hold bei 25 °C dimensioniert, im warmen Gehäuse löst er im Normalbetrieb aus.
- Sicherung hinter der TVS platziert: ein TVS-Kurzschluss nach Überlast wird nicht abgesichert.

```quiz
F: Welche drei Spannungen aus dem Datenblatt einer TVS-Diode sind für die Auswahl wichtig, und welche muss unter der Absolutgrenze der geschützten Schaltung liegen?
E: arbeitsspannung|stand-off|standoff|v_rwm|vrwm ; klemm|clamp|v_c|vc
F: Was nimmst du als Verpolschutz für eine Versorgung mit 2 A Laststrom, und warum?
E: p-mosfet|p-kanal|pmos|p-fet|mosfet ; verlust|r_ds(on)|rds|spannungsabfall|millivolt|wärme|waerme|wirkungsgrad
F: Wie groß ist die Verlustleistung einer Schottky-Verpolschutzdiode mit 0,45 V Flussspannung bei 2 A?
E: 0,9 w|0,9w|0.9 w|0.9w|900 mw|900mw
F: Wo wird eine ESD-Schutzdiode auf der Platine platziert, und wie wird ihre Masse angebunden?
E: stecker|buchse|anschluss ; kurz|direkt|via|durchkontakt
F: Welcher Nachteil von Schottky-Dioden wird bei hoher Temperatur kritisch?
E: sperrstrom|leckstrom
F: Warum ist eine Zener-Diode am Versorgungseingang kein Ersatz für eine TVS-Diode?
E: puls|surge|energie|leistung|brennt
F: Warum kann eine PTC-Rückstellsicherung im warmen Gehäuse im Normalbetrieb auslösen?
E: haltestrom|i_hold|ihold|hold ; temperatur|wärme|waerme|warm|heiß|heiss
```
