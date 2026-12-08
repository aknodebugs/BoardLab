# Härtetest: autonomer Entwurf mit 40 unbekannten Aufträgen

Stand 06.12.2026. Ziel war zu prüfen, wie gut „Neue Platine entwerfen" mit Aufträgen klarkommt, die beim Entwickeln niemand
gesehen hat: Umgangssprache, Dialekt, Tippfehler, Korrekturen im Satz, Verneinungen, Grenzfälle und Dinge, die der
Baukasten (noch) nicht bauen kann.

## Aufbau

- **40 Aufträge**, blind geschrieben von einem eigenen Agenten, der den Code nicht kannte ([tools/haertetest-faelle.json](../tools/haertetest-faelle.json)):
  24 normale, 10 Grenzfälle, 6 nicht baubare (230 V, Schrittmotor, BLDC-ESC, 20 A Heizpatrone, Lautsprecher, Video-Türklingel).
  Zu jedem Auftrag steht die erwartete Lesart (Versorgung, Spannung, Mikrocontroller, Funktionen, Anzahlen, Ströme).
- **Ganzer Lauf** je Auftrag mit Qwen3 14B lokal über Ollama ([tools/haertetest.ts](../tools/haertetest.ts)). Rückfragen beantwortet
  ein Skript aus der erwarteten Lesart, Rückfragen zu Nicht-Baubarem mit „Abbrechen".
- **Nur Verständnis** für alle installierten Modelle ([tools/haertetest-verstehen.ts](../tools/haertetest-verstehen.ts)):
  ein Modellaufruf je Auftrag, bewertet allein und mit dem Stichwort-Parser zusammengeführt.

## Ergebnis vorher → nachher (Qwen3 14B, RTX 5080)

| | vorher | nachher | mit Strompfad-Fix | mit Mitdenken (06.12.) |
|---|---|---|---|---|
| bestellfertig (≥ 85 Punkte, keine Sperre) | 11 | 19 | 21 | **24** |
| Ø Punkte der gebauten Platinen | 81,5 | 89,1 | – | **90,9** |
| Verständnis (Prüfpunkte, zusammengeführt) | 236 / 260 | **256 / 260** | – | 256 / 260 |
| Parser allein | 213 / 260 | 246 / 260 | – | 246 / 260 |
| Nicht-Baubares erkannt und angehalten | 2 von 6 | **6 von 6** | – | 6 von 6 |
| Ø Zeit je Lauf | 54,5 s | 31,0 s | – | **24,4 s** |

Nach Art: normale Aufträge 8 → 16 bestellfertig, Grenzfälle 2 → 3 (dazu einer „fast fertig"). Vorher wurden eine
230-V-Steckdosenleiste, ein Schrittmotortreiber, ein Bluetooth-Lautsprecher und eine Video-Türklingel stillschweigend
als Niedervoltplatine gebaut – eine davon sogar „bestellfertig". Jetzt meldet der Entwurf „Netzspannungs-Bausteine fehlen
noch" (bzw. Schrittmotor, BLDC, Audio, Kamera, Display) und fragt, ob die Anforderung geändert oder abgebrochen werden soll.

„Mit Strompfad-Fix" ist der Nachlauf der unfertigen Fälle, nachdem breite Strompfade bei 4 Lagen eine eigene Innenlage
bekommen: h22 (CAN im Auto) 85,9 → 91,7 und h31 (Magnetventile) 86,5 → 92,5 sind jetzt bestellfertig; h09 (8 Weichenspulen)
77,8 → 90,9, h25 81,8 → 89,3, h13 78,3 → 82,8.

## Was verbessert wurde

- **Verneinungen:** „ohne Status-LED", „kein CAN", „brauch ich nicht" – auch bei Zusammensetzungen. Das Modell darf eine
  verneinte Funktion nicht wieder hinzufügen.
- **Zahlwörter und Mengen:** „zwo", „ein Dutzend" = 12; „ein paar", „einige" setzen keine Zahl.
- **Zusammensetzungen:** Dosierpumpen, Schlauchpumpen, Türöffner, Heizband, LED-Strahler, Magnetventile zählen als Lasten;
  ohne Zahl zählt jede genannte Lastart.
- **Korrektur im Satz:** „12 V, äh nee, 24 V" nimmt die zweite Zahl.
- **Versorgung:** USB-Steckernetzteil und Powerbank sind USB, Akkus bis 14S.
- **Nachträge:** Eine zweite Nachricht während des Laufs („ach so, doch 24 V") plant ab der Architektur neu.
- **Was fehlt, wird gesagt:** 230/400 V, Schrittmotor, BLDC, Audio, Kamera und Display werden gemeldet, statt etwas anderes zu bauen.
- **Leiterbahnen:** Einschnürung nur am Pad statt auf dem ganzen Weg; GND ohne Stromklasse (die Fläche trägt den Strom);
  Stromnetze meiden zu dünne Innenlagen; bei 4 Lagen bekommt ein sehr breiter Strompfad die zweite Innenlage als Fläche.

## Verständnis je Modell (40 Aufträge, 260 Prüfpunkte)

| Modell | allein | mit Parser | Zeit je Auftrag |
|---|---|---|---|
| Qwen3 14B | 228 | **256** | ≈ 5 s |
| Qwen2.5 7B | 199 | 254 | 1,4 s |
| gpt-oss 20B | 215 | 253 | 3,5 s |
| Dolphin3 8B | 182 | 252 | 1,7 s |
| nur Parser (kein Modell) | – | 246 | – |

Der Parser fängt die Schwächen kleiner Modelle zum großen Teil ab: Zusammengeführt liegen alle Modelle zwischen 252 und
256. Die verbleibenden Abweichungen stecken fast nur in den nicht baubaren Fällen (z. B. 230 V als Spannung).

## Nachlauf mit Mitdenken und Masse-Fix (06.12.2026)

Derselbe Lauf mit dem neuen Stand ([tools/haertetest-mitdenken.txt](../tools/haertetest-mitdenken.txt),
[.json](../tools/haertetest-mitdenken.json)): Das Skript übernimmt bei „Ich habe mitgedacht" die empfohlenen Ergänzungen
(Eingangsschutz, Busschutz, Betriebs-LED …), die Platinen werden also eher größer und voller. Trotzdem **24 von 40
bestellfertig** (vorher 19, mit Strompfad-Fix 21), Ø 90,9 Punkte, 24,4 s je Lauf. Neu bestellfertig sind h01, h09, h22,
h25, h30, h31 und h34 – vor allem, weil GND nach dem Verlegen nicht mehr in Inseln zerfällt (Fanout zuerst, Neufüllen vor
der Schlussprüfung, Via zur Fläche der anderen Lage) und die Bausteine jetzt LCSC-Nummern haben. Knapp verloren gingen h08
und h32 (24 V, zwei Lastkanäle, Eingangsschutz, 4 Lagen): 88,5 Punkte, aber ein Leiterbahnbreiten-Fehler im 24-V-Pfad sperrt.
Verständnis und Parser sind unverändert (256 bzw. 246 von 260).

## Stand 0.7.0

Verständnis zusammengeführt **258 / 260**, Parser allein unverändert 246 / 260. Neu: Wünsche, für die ein Baustein
fehlt (SD-Karte, Ethernet, andere Mikrocontroller, NE555, LoRa, GPS …), meldet der Entwurf und hält an, statt sie
still wegzulassen; „Auftrag abgedeckt: x von y“ zeigt neben der Layout-Qualität, was vom Wunsch gebaut wurde. Von den
40 Aufträgen hält dabei keiner fälschlich an. Die Zahlen oben sind der Stand der jeweiligen Läufe und bleiben stehen.

## Was noch offen ist

- **Motoren über 5 V** (Robo-Auto 12 V, Linearantriebe, Rasenroboter): Treiberbaustein für 12–24 V fehlt (z. B. DRV8871). Diese Läufe halten an.
- **Weiter Eingang bis 36 V+** (E-Bike 10S, 9–36 V PKW/LKW): Schaltregler für hohe Eingangsspannung fehlt.
- **Hohe Ströme** (20 A Heizpatrone): MOSFET im DPAK mit Kupferfläche fehlt.
- **Netzspannung 230/400 V:** AC/DC-Modul mit Sicherung und Varistor, Relais/Schütz-Ansteuerung, Netzklemmen,
  Kriech- und Luftstrecken nach IEC 60664 – kommt als Nächstes.
- **Dichte Platinen** (h23, h13): einzelne offene Verbindungen oder Restring-Fehler; hier hilft eine weitere Verlegerunde
  oder 4 Lagen.

Seit dem Nachlauf behoben, aber noch nicht im Härtetest nachgemessen:

- **h08, h32:** Das „schmale Reststück" im 24-V-Pfad war die erlaubte Einschnürung am Pad. Die Regelprüfung hat sie nicht
  erkannt, weil Pad-Mitte und Bahnende sich nur im Rechenrauschen (10⁻¹⁴ mm) unterschieden. Jetzt wird mit Toleranz
  verglichen; beide Platinen haben keinen Regelfehler mehr.
- **USB-Paar am USB-C:** D+ und D− liegen dort im Wechsel in einer Reihe, die D−-Brücke schloss ein D+-Pad ein. Das Verlegen
  versucht jetzt zusätzlich kurze Stichleitungen mit Via auf die andere Lage (Dog-Bone) und behält sie nur, wenn danach
  weniger offen bleibt; ungenutzte Vias kommen wieder weg. Außerdem probiert es bei einem gescheiterten Weg andere
  Punktpaare zwischen den beiden Kupferinseln.

## Selbst nachmessen

```
npx tsx tools/haertetest.ts                         # ganzer Lauf, schreibt tools/haertetest-ergebnis.json
npx tsx tools/haertetest-verstehen.ts qwen3:14b qwen2.5:7b gpt-oss:20b
```
