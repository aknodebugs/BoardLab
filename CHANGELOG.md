# Änderungen

Jede Version steht hier unter „## <Version>". Der Abschnitt wird beim Veröffentlichen (`npm run release -- <Version>`)
zum Text des Releases auf GitHub – und erscheint so im Update-Fenster der installierten BoardLab-Anwendungen.

## 0.25.0

„Bestellfertig“ heißt eine Platine erst, wenn eine KI sie geprüft hat. Die lokale KI ist ausgebaut.

### Prüfung durch eine KI ist Pflicht
- **Ohne KI-Prüfung höchstens „fast fertig":** Das gilt im Fenster, auf der Bestellseite, in `release_check`, `run_checks`, `score_design`, Bericht, Freigabe und Export gleich. Der offene Punkt heißt „KI-Prüfung fehlt: Noch nicht von einer KI geprüft" und lässt sich weder hinnehmen noch freigeben.
- **Der Weg steht daneben:** Unter dem Urteil stehen **KI verbinden …** und **Prüfauftrag kopieren**, bei verbundener KI **Prüfauftrag an … senden**. Über MCP nennt `release_check` den nächsten Aufruf, `review_board`.
- **Abgeschlossen heißt:** jede Zeile aus `review_board` beantwortet und begründet, jeder Fund mit Gegenprobe. Teilweise Geprüftes nennt, was fehlt. „Unklar" ohne Grund zählt nicht und wird noch einmal vorgelegt.
- **Nach einer Änderung an der Schaltung** sind die betroffenen Fragen neu zu beurteilen, nicht die ganze Platine. Bahnbreite, Flächen, Vias und Lage prüft BoardLab selbst mit seinen Regeln; die KI-Prüfung bleibt dabei meist gültig. Beschriftung, Farben, Prüfpunkte, nachgetragene Bestellnummern und Umnummerieren ändern nichts. Ein Teil irgendwo an Masse machte bisher fast alle Urteile ungültig, das ist behoben.
- **Kein Teil ohne Frage:** Teile, die in keinem Block vorkamen, etwa die Widerstände an den CC-Leitungen einer USB-Buchse, legt `review_board` jetzt unter „Übrige Teile" vor. Welches Teil elektrisch zählt, entscheiden seine Anschlüsse, nicht der Bezeichner: Stiftleisten mit H1 und Teile ohne Bezeichner kommen mit, Löcher, Passermarken und Prüfpunkte nicht.
- **Jeder Anschluss steht im Text:** Geprüft wird je Anschluss, ob Teil, Pin und Netz wirklich in einer Zeile stehen. Was nur als „15 Teile" zusammengefasst war, bekommt eine eigene Zeile. Große Stecker werden in „Teil 2, Teil 3" aufgeteilt statt gekürzt.
- **Vergessenes fällt auf:** Ein Baustein oder Stecker ohne jede Verbindung wird gefragt („gar nicht angeschlossen, ist das gewollt?"). Lötpunkte für Drähte, etwa „Akku +", zählen als Klemme, auch wenn ihre Bauform ein Prüfpunkt ist.
- **Doppelter Bezeichner:** Tragen zwei Bausteine denselben, sagt `review_board` das sofort, statt dieselben Schritte zu wiederholen.
- **3V3 und /3V3 sind zwei Netze:** Sähen zwei Netze in der Anzeige gleich aus, steht der volle Name da. Sind zwei Versorgungen oder Massen nur durch Schrägstrich, Blattpfad, Groß- und Kleinschreibung oder Leerzeichen verschieden, fragt BoardLab: „getrennte Netze, gewollt?"
- **Pole:** Elkos, Supercaps, Dioden und LEDs nennen in der Prüfung ihre Pins, auch mit falschem Buchstaben im Bezeichner. Kennt das Symbol den Pol nicht, steht das mit der Bauform dabei.
- **Beispielplatine Feldbus-Aufsatz:** Die LED D3 war an der Kathode offen und hätte nie geleuchtet. Sie liegt jetzt an Masse.
- **Auch die Regeln von BoardLab** übergehen Teile mit H, TP, MH oder FID nicht mehr, wenn sie an zwei oder mehr Netzen liegen. Eine Stiftleiste H1 zählt als Stecker; eine Klemme TP2 zählt als Last, zu schwache Vias davor werden jetzt gemeldet.
- **Offene Gegenprobe:** `review_board` legt sie wieder vor, auch in einer neuen Sitzung, und sagt erst „Fertig", wenn auch das Gesamturteil die Prüfung als abgeschlossen führt.
- **Dateien speichern geht weiter,** `Freigabe.txt`, Prüfbericht und Bericht sagen dann deutlich, dass keine KI fertig geprüft hat.
- **Ehrlich zur Grenze:** BoardLab zeigt den gemeldeten Namen der KI, kann aber nicht feststellen, wie gut sie ist. Empfohlen ist ein starkes, aktuelles Modell.
- Projekte ohne Prüfung öffnen wie bisher. Urteile aus 0.24 gelten weiter, solange die Stelle gleich ist.
- Beim Umnummerieren bleiben Typnamen wie „ESP32-C3" in Urteilen und Notizen stehen, auch wenn der Kondensator C3 einen neuen Namen bekommt.

### Geändert
- **Nur noch starke KI:** BoardLab bietet keine lokale KI mehr an. In einer Messung fand ein Modell auf dem eigenen Rechner 3 von 16 versteckten Fehlern und meldete 20 falsche. Der Assistent führt jetzt direkt zu **KI verbinden (MCP)**: ChatGPT, Claude, Gemini, Copilot und andere.
- **Was die KI gerade tut:** Ist ein Programm verbunden, steht im Assistenten sein Name und der laufende Schritt, zum Beispiel „Alle verlegen – Durchgang 1 von 3“.
- **Wissen des Assistenten:** Eigene Unterlagen und Korrekturen bleiben. Gesucht wird nach Wörtern; das Anlernen und das Suchmodell sind weg.
- **LM Studio** steht nicht mehr unter „KI verbinden“. Wer es schon verbunden hat, sieht den Eintrag weiter und kann ihn trennen.

### Entfernt
- Einrichten von Ollama und Modellen, Einlernen, Anlernen und der Umschalter „Lokal“.

### Gut zu wissen
- BoardLab löscht nichts von deinem Rechner: Ollama, geladene Modelle, Wissensdateien und alte Einstellungen bleiben liegen. Wer sie nicht mehr braucht, entfernt Ollama und die Modelle selbst.
- Ist Claude Code auf dem Rechner mit deinem Claude-Abo angemeldet, geht der Chat in BoardLab wie bisher.

## 0.24.0

Prüfen mit einer verbundenen KI geht jetzt mit viel weniger Umwegen, und kein Fund geht mehr verloren.

### Prüfen mit KI
- **Platine lesen, ohne zu antworten:** `review_board` liefert mit `read` einzelne Bausteine oder die ganze Platine: Pins mit Namen und Netzen, Lage, gerechnete Werte, Grenzen, Meldungen und Datenblattwerte mit Seite.
- **Funde gesammelt abgeben:** Die KI nennt Stelle, Ursache, Folge und Beleg in einem Aufruf. BoardLab setzt den Ist-Wert selbst ein, weist Widerlegtes zurück und legt jeden Fund einmal zur Gegenprobe vor. Was es nicht prüfen kann, steht als „Aussage der KI, nicht geprüft" da.
- **Kein Fund verschwindet von selbst:** Wird die Stelle geändert, heißt es „Stelle geändert, neu beurteilen". Bleibt die Gegenprobe unbeantwortet, bleibt der Fund offen. Auch Rückgängig, Zwischenstände, Sicherungen und der Abgleich mit EasyEDA löschen ihn nicht. Zurück geht er nur mit Beleg oder Grund, und der steht im Bericht.
- **„Erledigt" gilt nur für den Stand, an dem es erklärt wurde:** Kehrt der alte Zustand zurück oder änderst du die Stelle noch einmal, ist der Fund wieder offen.
- **Datei außerhalb von BoardLab geändert:** Ist sie noch als dasselbe Projekt zu erkennen, kommen die Funde mit. Sonst sagt BoardLab, dass es sie nicht übernommen hat, und du entscheidest.
- **„Unklar" ist keine Prüfung:** Hakt eine KI fast alles mit „unklar" ab, steht das im Bericht ganz oben.
- **Viele Netze in einem Aufruf:** `set_net_voltage` und `set_net_rules` nehmen viele Spannungen und Ströme auf einmal. Stimmt ein Eintrag nicht, ändert sich nichts.

### Behoben
- **Stille Kürzungen:** Listen in den Antworten an die KI sagen jetzt, wie viele Einträge es gibt, wie viele gezeigt sind und wie der Rest zu bekommen ist. Die Belastungsprobe verschwieg ab dem siebten zu heißen Bauteil die übrigen.
- **`power_thermal`** schlug bei mehrdeutigen Steckern Angaben vor, die es selbst ablehnte.
- **Abgebrochenes Verlegen in EasyEDA:** Wurde die Platine danach geändert, kommt das alte Ergebnis nicht mehr zurück.

### Gut zu wissen
- Vor einer Bestellung am besten eine starke KI mit BoardLab prüfen lassen. In eigenen Versuchen mit absichtlich eingebauten Fehlern fand sie deutlich mehr als BoardLab allein. Kleine lokale Modelle eignen sich dafür nicht.
- Hingenommene Punkte der KI aus älteren Projekten sind einmal neu zu bestätigen.
- Holst du nach einem Neustart eine ältere Sicherung zurück, kennt sie jüngere Funde der KI nicht.

## 0.23.0

Du trägst nur noch ein, was an den Steckern anliegt, und BoardLab leitet daraus die Ströme und Verluste auf der Platine ab. Werte aus den Datenblättern gehen jetzt in die Rechnungen ein, und das Gesamturteil übersieht weniger.

### Strom & Wärme: einfach eintragen
- **Drei Stufen:** *Einfach* fragt je Versorgung die Spannung und je Ausgang Ohm, Watt oder Ampere. *Fortgeschritten* nimmt Betriebsfälle, Ströme je Schiene und Kühlung dazu. *Experte* ist die bisherige Oberfläche. Projekte mit eigenen Angaben öffnen in *Experte*.
- **Anschlüsse erkannt:** BoardLab schlägt vor, was Versorgung, Last, Masse oder Signal ist, und sagt warum. Der Vorschlag lässt sich ändern.
- **Leistungsbaum:** Von der Last zurück zur Quelle steht jede Schiene, jeder Wandler und jede Endstufe mit Strom, Leistung und Herkunft da.
- **Ohne Raten:** Fehlt eine Angabe, steht „mind." vor dem Strom. Ein Mindestwert gilt nirgends als geprüft. Jede Eingabe wirkt sichtbar oder steht mit Grund als „nicht verwendet" da.
- **Für KI-Programme:** `power_thermal` nimmt Angaben je Stecker an, etwa `{"J1": "12 V", "J2": "8 Ohm"}`.

### Datenblattwerte in den Rechnungen
- **Prüfung, Wärme und Freigabe rechnen mit den gelesenen Werten,** Datenblatt und Seite stehen dabei. Eigene Werte am Bauteil gehen vor.
- **Grenzwert bleibt Grenzwert:** Ein typischer Wert gilt nie als Höchstwert. Eine vorhandene Grenze hebt ein Datenblatt nur an, wenn es Teilenummer und Bauform genau nennt.
- **Passend zur Schaltung:** Durchlasswiderstand und Dauerstrom kommen aus der Zeile mit deiner Gate-Spannung. Fehlt sie, bleibt die Erwärmung ungeprüft.
- **Widerspruch wird genannt,** gerechnet wird mit dem ungünstigeren Wert.
- **Fragen zusammengefasst:** Was BoardLab selbst belegen kann, fragt es nicht mehr. Was es weglässt, steht mit Grund unter der Liste.

### Gesamturteil
- **Auch ein einzelnes großes Teil zählt:** Ein großer Lastschalter, IGBT, Triac, Motortreiber oder Verstärkerbaustein ohne Angaben ergibt „Schaltung noch nicht beurteilt".
- **Kleine Schalter stören nicht mehr,** wenn belegt ist, dass sie wenig Strom führen.
- **Simulation zählt mit:** Überschrittene Werte stehen auch im Gesamturteil und verschwinden erst, wenn mit gleichen oder strengeren Werten neu gerechnet ist.

### Behoben
- **Belastungsprobe:** Fehlte der Strom an einer Klemme, konnte sie „hält" melden, obwohl nur die kleinen bekannten Verbraucher gerechnet waren. Jetzt steht dort „nicht geprüft".
- **Transistoren im Linearbetrieb:** Der Verlust war viel zu klein. Jetzt gilt Spannung mal Strom, oder er bleibt offen. Als Schalter zählt ein Transistor nur noch mit Beleg.
- **Drehstrombrücken mit Messwiderstand je Zweig:** Die unteren Transistoren zeigten nur den halben Verlust.
- **Akkuladung** zählt als Last.
- **Abbruch in EasyEDA:** Der Hinweis auf einen abgebrochenen Schritt ging verloren, wenn der Schritt im selben Moment fertig wurde.
- **Aufgesetzte Stromschiene:** Überbrückt sie nur einen Teil der Engstelle, entschuldigt sie die zu hohe Stromdichte nicht mehr.

### Gut zu wissen
- Ströme und Verluste vor der Bestellung gegenprüfen, besonders bei Akkuladung, Linearbetrieb und Motoren.
- Manche Platinen stellen mehr Fragen als vorher, weil geschätzte Werte nicht mehr als geprüft gelten.
- Nicht erkannt werden Brücken mit Filter für Peltier-Elemente, IGBT-Endstufen und Impulsströme von Zündspulen. Einschaltströme sind nicht gerechnet.
- Gescannte Datenblätter ohne Text liefern keine Werte.

## 0.22.0

Diese Version sagt ehrlicher, was geprüft ist und was nicht, beurteilt Anordnung und Verlegung und lädt Datenblätter selbst. Neu ist außerdem, dass fertige Firmware wirklich auf dem nachgebildeten Chip läuft.

### Neu
- **Datenblätter von selbst:** BoardLab sucht zu den verbauten Teilen das passende Datenblatt, legt es ab und liest Werte heraus. Hinaus gehen nur Teilenummern, nie Beschriftungen aus dem Projekt. Du kannst es ausschalten. In die Rechnungen gehen diese Werte noch nicht ein.
- **Firmware am Chip:** Fertige Programme (.hex, .elf, .uf2), Sketche, Ordner und Zip-Dateien lassen sich am Chip einfügen, hineinziehen oder öffnen. ATmega, ATtiny und RP2040 führen sie wirklich aus. Ist arduino-cli auf deinem Rechner, übersetzt BoardLab Sketche damit. Was nicht nachgebildet ist, steht mit der Folge dabei.
- **Prüfen mit jeder KI:** Die geführte Prüfung (`review_board`) kommt mit wenigen Werkzeugen aus. Gibt die KI einen Wert falsch an, weist BoardLab das zurück, denn den Ist-Wert setzt es selbst ein. Ein „in Ordnung" zählt nicht, wenn BoardLab an der Stelle eine Warnung hat. Was nur die KI sagt, steht getrennt da.
- **Anordnung und Verlegung beurteilen:** Versorgungswege, Schaltschleifen, Stützkondensatoren, Quarz, Antenne, Messleitungen, Wärme und Stecker. Lob gibt es nur mit Nachweis, und was nicht beurteilt werden konnte, steht mit Grund dabei.
- **Abstand aus der Spannung:** BoardLab rechnet den nötigen Abstand aus den bekannten Spannungen (IPC-2221) und warnt, auch wenn die eingestellte Regel weniger verlangt.
- **Weitere Schaltungsprüfungen:** Abgriff am Messwiderstand, Lage von Temperaturfühlern, Totzeit und Wirkrichtung von Treibern, Auslösestrom, Anlaufzeit und der Weg zur Antenne.

### Ehrlicheres Urteil
- **„Schaltung nicht beurteilt":** Eine Leistungsplatine ohne Angaben zu Strom und Spannung heißt nicht mehr „fast fertig". BoardLab nennt die wenigen Angaben, die am meisten bringen.
- **Kein Befund geht verloren:** Zu hohe Stromdichte und zu heiße Bauteile aus „Strom & Wärme" stehen auch im Gesamturteil. Nach einer Änderung bleibt der Punkt als „nicht neu gerechnet" stehen.
- **Kein altes Ergebnis:** Nach einer Änderung von Kupferdicke oder Lagenaufbau wird wirklich neu gerechnet.
- **„Nicht geprüft"** ist nach Themen gebündelt, Einzelheiten gibt es auf Abruf. Auf großen Platinen ist das Urteil deutlich schneller da.

### Behoben: Prüfung
- Engstellen auf Innenlagen wurden ohne Angabe der Kupferdicke zu kalt gerechnet.
- Verpolte Elkos an negativen Versorgungen, zu hohe Spannung direkt an Logikeingängen und Versorgungspins, die über 0 Ω an Masse liegen, werden gemeldet. Richtig eingebaute Elkos an negativen Versorgungen nicht mehr.
- Verluste von Teilen hinter Relaiskontakten, von Z-Dioden in Flussrichtung, Optokopplern ohne Vorwiderstand und Reglern mit falschem Vorzeichen.
- Ein nicht verlegtes Netz gilt in „Strom & Wärme" nicht mehr als „stabil".
- Netzspannung und Bauteilfestigkeit werden im Wunschsatz besser unterschieden. Im Zweifel fragt BoardLab nach.
- Der Katalogtext von Spannungsreglern ergibt keine falsche höchste Eingangsspannung mehr.

### Behoben: EasyEDA und KI-Verbindung
- **Abbruch beim Verlegen in EasyEDA:** Die Platine bleibt nicht mehr ohne Leiterbahnen zurück. Angefangene Schritte laufen zu Ende, oder der alte Stand kommt zurück. Hast du inzwischen selbst etwas geändert, fragt BoardLab vorher.
- Nummerierst du in EasyEDA Bauteile um oder benennst Netze neu, bleiben Klassen und Leitungspaare erhalten.
- Abgerissene Verbindungen und mehrere Fenster hinterlassen keine offenen Sitzungen und keinen zweiten Server.

### Behoben: Anordnung, 3D und Firmware
- Funkmodule werden nicht mehr in den Sperrbereich von Montagelöchern gestellt, solange Platz ist.
- Beschädigte Projektdateien bringen das Fenster nicht mehr zum Absturz. Nur das kaputte Stück fällt weg, mit Meldung.
- Gekippt gespeicherte 3D-Modelle werden richtig beurteilt, abgelehnte bleiben nicht mehr hängen.
- Zu dünner Bestückungsdruck kommt bei eigenen Platinen breit genug in die Fertigungsdateien.
- Pinnamen stimmen bei SAMD, STM32, nRF52 und CH32. Gespeicherte SAMD-Zuordnungen rechnet BoardLab beim Öffnen um.
- „Thread" und „Pico" im Wunschsatz werden nach ihrer Bedeutung verstanden.

### Gut zu wissen
- Urteile einer früheren geführten Prüfung werden einmal wieder offen, weil jetzt mehr Angaben verglichen werden.
- Einzelne große Schalter und Leistungsbausteine ohne Angaben beanstandet das Gesamturteil noch nicht.

## 0.21.0

Diese Version prüft die Schaltung deutlich gründlicher und schlägt seltener falsch Alarm. Neu ist außerdem ein geführter Prüfdurchgang, bei dem eine verbundene KI Block für Block gegen die Datenblätter vergleicht. „KI verbinden" kennt jetzt auch ChatGPT und Codex, Gemini, Copilot, Cursor und LM Studio, und in der 3D-Ansicht fehlt kein Bauteil mehr.

### Neu
- **Weniger Fragen bei Strom & Wärme:** BoardLab rechnet Verluste jetzt selbst aus der Schaltung, zum Beispiel für Regler, Gate-Treiber, Operationsverstärker, Komparatoren, Optokoppler, Gleichrichter und Widerstände. Steht nur eine Obergrenze fest, heißt es „grob geschätzt" mit Bereich. Eine solche Schätzung beantwortet eine Frage nur, wenn die Obergrenze belegt ist: Führt der Ausgang an eine Klemme oder ein unbekanntes Teil, bleibt die Frage stehen. Und sie bestätigt nie, dass eine Temperatur hält. Gefragt wird einmal je Bauteiltyp und nur, was die Temperatur dort um mindestens 10 K ändern kann, das Wichtigste zuerst. Fehlt eine Spannung, fragt BoardLab nach der Spannung und nicht nach Watt.
- **Nennwerte aus dem Katalog ohne Umweg:** Einschaltwiderstand, Drosselwiderstand und Nennströme holt BoardLab in Strom & Wärme selbst zu den Teilenummern der Platine, wie in der Stückliste. Bei ausgeschalteten Online-Abfragen gilt, was schon gespeichert ist.
- **Geführte Prüfung mit einer KI:** BoardLab legt je Baustein Anschlüsse, Werte, gerechnete Spannungen, Engstellen, Messabgriffe, Fühler und offene Punkte mit einer Frage vor (`guided_review`). Die KI trägt Urteil, Begründung und Quelle ein. Das steht getrennt von den Befunden von BoardLab im Gesamturteil und in der Freigabe. Ändert sich ein Teil, eine Spannung, ein Strom, das Kupfer oder der Abstand einer Wärmequelle zum Fühler, ist die Frage wieder offen. Widerspricht ein späteres Urteil einem früheren „Fehler", bleibt beides stehen, und du entscheidest. BoardLab ruft dafür selbst keine KI auf, und verlangt wird der Durchgang nicht.
- **Nennwerte des bestellten Teils:** Spannung und Leistung kommen jetzt auch aus Teilenummer und Katalogtext. Nennt der Wert 25 V und bestellt ist ein Teil für 16 V, fällt das auf.
- **Schwellen mit Toleranz:** Reglerausgang aus dem Teiler gegen die Verbraucher, Teiler am Freigabe-Eingang, Ansprechschwelle von Komparatoren und einstellbaren Referenzen (TL431), auch über einen Optokoppler, Überspannungsabschaltung mit Z-Diode.
- **Leistungspfad:** Verlust im Dämpfungsglied, Sperrspannung der Bootstrap-Diode, der Gleichrichter und des Kondensators der Ladungspumpe, Sicherung am Netzeingang, zwei Ausgänge gegeneinander.
- **Schutz und Pegel:** vertauschte Schalter am Zellenschutz, zu hohe Pegel an Logikeingängen über Pull-ups, falscher Temperaturfühler am Ladebaustein, zu großer Kondensator am Reset des ESP32, zu wenige Durchkontaktierungen unter dem Kühlpad.
- **Kühlkörper eintragen:** Das Feld „Kühlkörper" am Bauteil, zum Beispiel „2,5 K/W", geht in die Wärmerechnung ein.
- **Innenkupfer:** Im Lagenaufbau lassen sich 15, 35 oder 70 µm auch für die Innenlagen wählen.

### KI verbinden: jedes Programm, ein Klick
- **Alle gängigen KI-Programme:** „KI verbinden (MCP)" findet jetzt auch die ChatGPT-Desktop-App und Codex, die Gemini CLI, VS Code mit Copilot, Cursor und LM Studio, neben Antigravity, Claude Code und der Claude-Desktop-App. Eintragen, prüfen und herausnehmen geht je Programm mit einem Klick, **Alle verbinden** erledigt alle gefundenen auf einmal.
- **Deine Einstellungen bleiben:** Geändert wird nur der Eintrag „boardlab". Andere Server, eigene Angaben und Kommentare bleiben stehen, die alte Datei liegt mit Datum daneben. Schreibt ein anderes Programm im selben Augenblick in die Datei, nimmt BoardLab dessen neuen Stand als Grundlage. Ist eine Datei beschädigt, ändert BoardLab nichts und nennt die Stelle.
- **Ehrlicher Stand:** „verbunden" steht erst da, wenn sich das Programm wirklich über diesen Eintrag gemeldet hat, vorher „eingetragen". Kommt es auf einem anderen Weg, steht das dabei. Ein im Programm abgeschalteter Eintrag wird erkannt und lässt sich wieder einschalten.
- **ChatGPT im Browser und am Handy** kann kein Programm auf deinem Rechner starten. Das Fenster sagt das und nennt den Weg mit demselben Konto: die ChatGPT-App für den Rechner oder Codex.
- **Adresse statt Programmstart:** Für Programme, die eine Adresse verlangen, gibt es eine auf diesem Rechner. Sie ist aus, bis du sie einschaltest, gilt nur mit Zugangskennung und nur, solange BoardLab offen ist. Webseiten und andere Geräte kommen nicht heran. Sind mehrere BoardLab-Fenster offen und das mit der Adresse wird geschlossen, übernimmt ein anderes sie nach ein paar Sekunden.
- **Neutrale Texte:** Fenster, Hilfe und Werkzeuge sprechen von „der KI" oder nennen das Programm, das gerade arbeitet.
- Erprobt sind die Programme von Claude und Antigravity. Bei den übrigen folgt der Eintrag der Anleitung des Herstellers.

### 3D-Ansicht: alle Bauteile, und die richtigen
- Bauteile ohne 3D-Modell stehen als voller Körper auf der Platine statt als durchscheinender Drahtkasten. Ein oranger Rahmen kennzeichnet sie als **Ersatzdarstellung**. Das Schild unten rechts zählt echte Modelle und Ersatzdarstellungen.
- Ein geladenes Modell wird mit seinem Bauteil verglichen: Maße und Lage aus der Projektdatei, Beine gegen Bohrungen, Bauhöhe, Maßeinheit. Passt es deutlich nicht, erscheint es nicht. BoardLab fragt die nächste Quelle, sonst steht dort der Ersatzkörper, und die Liste unter **Ansicht → Modelle** nennt den Grund. Von Hand zugewiesene Modelle bleiben unangetastet.
- EasyEDA-Projekte: Bauhöhe, Warengruppe und die Angaben zum 3D-Modell werden aus der Datei gelesen, ebenso frei auf die Platine gezeichnete 3D-Körper.
- Eingelötete Schraubanschlüsse für hohe Ströme werden als Blechbügel mit Gewinde gezeichnet, Potis mit waagerechter Achse nicht mehr als Trimmer.
- SMD-Elkos und Drosseln über 3 mm bekommen das Modell des Herstellers statt eines ähnlichen aus der KiCad-Bibliothek.
- Ringkerndrosseln, Übertrager und Stromschienen, die nur im Bestückungsdruck stehen, erscheinen als Ersatzdarstellung, wenn Umriss und Schrift eindeutig sind (zum Beispiel „L3" und „T200-2, 25 Wdg." im Kreis). Das lässt sich unter **Ansicht → Modelle** abschalten. Die Prüfung weist darauf hin, dass solche Teile in Stückliste, Prüfung und Wärmerechnung fehlen.
- Bremst EasyEDA die Abfragen, sucht BoardLab weiter, solange noch Modelle dazukommen. Bisher war nach vier Versuchen Schluss.

### Geändert
- **Das Urteil nennt, wie viel geprüft ist:** Ist nur ein kleiner Teil der Grenzwerte bekannt, steht das neben dem Urteil. Bauteile, zu denen BoardLab keine Grenzwerte kennt, zählen als ungeprüft und stehen mit Namen da, auch Module und Teile mit ungewohntem Bezeichner. Netzspannung auf der Platine nennt es immer.
- **Eingetragene Spannung geht vor:** Eine Angabe für VSS, VEE oder den Neutralleiter schlägt den Netznamen. Negative Schienen werden erkannt, Elkos und Dioden dort nicht mehr falsch herum gemeldet. Pendelt ein Netz um 0 V, lässt sich das eintragen.
- **Netzstrom nur auf dem Laststromweg:** Messleitungen, Gate-Ansteuerung und Stiche zu Kondensatoren müssen nicht mehr so breit sein wie der Hauptweg. Eine dünne Bahn neben breitem Kupfer oder am Abzweig zu einem kleinen Verbraucher gilt nur dann nicht als Nadelöhr, wenn die gerechnete Stromaufteilung das zeigt; auch die Fläche daneben muss an ihrer engsten Stelle breit genug sein. Als kleiner Verbraucher gilt ein Teil nur, wenn sein Höchststrom feststeht; alles Unbekannte zählt mit dem vollen Strom. Die echte Engstelle geht so nicht mehr in Dutzenden Meldungen unter. Bei kurzen Engstellen zählt der Strom, der dort im ungünstigsten Fall fließt; die Meldung nennt ihn, dazu nötige Breite und Erwärmung.
- **Vias in Flächen und Stromschienen:** Ein Via zwischen Flächen wird nach seiner gerechneten Erwärmung bewertet, weil die Flächen es kühlen. Führt es mehr als das Doppelte seines Tabellenwerts, steht ein Hinweis da. Aufgelötete Stromschienen führen Strom, wenn ihr Wert sie so nennt, zum Beispiel „Stromschiene Cu 12 × 3 × 60 mm".
- **Strom & Wärme mit Urteil:** Zur engsten Stelle steht jetzt, ob die Stromdichte unauffällig, zu prüfen oder zu hoch ist, auch im Vergleich mit gleich belasteten Netzen.
- **Vorgaben bleiben beim EasyEDA-Projekt:** Spannungen, Ströme, Netzklassen und Lagenaufbau sind beim nächsten Öffnen wieder da. Vergibt EasyEDA einen Netznamen neu, findet BoardLab das Netz an seinen Anschlüssen wieder. Gelingt das nicht, wird die Vorgabe nicht angewendet und mit Namen genannt. Leitungspaare wandern mit. Sind zwei Netze jetzt verbunden und ihre Vorgaben widersprechen sich, nennt BoardLab beide.
- **Kürzere Werkzeugliste für KI-Programme:** Sie belegt rund 4300 Zeichen weniger, ohne dass ein Werkzeug oder eine Angabe fehlt. Einzelheiten liefert weiter `tool_help`.
- **Große Anfragen der KI:** Zu viele Netze oder Befunde auf einmal werden begrenzt und der Rest genannt, statt den Aufruf abzulehnen.

### Behoben
- **Datenblätter öffnen:** Auf vielen Rechnern hieß es „liegt nicht im öffentlichen Internet", obwohl die Adresse in Ordnung war.
- **Fertigungspaket:** Nach einer Änderung am Lagenaufbau meldete die Paketprüfung Abweichungen, die es nicht gab, und zählte Bohrungen doppelt.
- **Keine falsche Beruhigung:** „Schützt die Zelle" steht nur noch da, wenn die Schalter richtig angeschlossen sind. Vias im Kühlpad gelten nicht mehr pauschal als üblich.
- **Falsche Meldungen entfernt:** SPI3 am STM32G431, Messeingänge GPIO36 und GPIO39 am ESP32, Klemmen an Motorphasen als Einspeisung, LED gegen Plus an einem Startpin, Umschaltung zwischen zwei Quellen. Vertauschte CAN-Leitungen werden am Treiber gemeldet, wenn der Controller stimmt.
- **Komparatoren an einer Leitung:** Bausteine mit offenem Ausgang (LM393, LMV7235) dürfen sich eine Leitung teilen, auch wenn ihr Symbol nur „Ausgang" sagt.
- **Akkuhalter:** BoardLab erkennt sie auch ohne sprechenden Namen, die Probe mit verpoltem Akku fällt nicht mehr still weg.
- **Leistungsteile am Kühlkörper:** Stehen Transistoren in einer Reihe am Rand, heißt es ohne Angabe zum Kühlkörper „nicht geprüft" statt „zu heiß".
- **Simulation:** Ein TL431 oder TLV431, dessen Messeingang an der Versorgung hängt, schaltet jetzt an seiner Schwelle. Bisher rechnete BoardLab ihn als feste Z-Diode.
- **Dünne Bahn zwischen zwei Pads:** Die Erwärmung wurde zu klein gerechnet, wenn an keinem Ende breites Kupfer hängt.
- **Einstellbare Regler mit ADJ-Anschluss** (LM317, AMS1117-ADJ) werden wie die übrigen gegen den Betriebsbereich der Verbraucher geprüft.
- **Unvollständige Dateien:** Fehlen einem Bauteil die Zusatzangaben, bricht die Prüfung nicht mehr ab.
- **Gescheitertes Öffnen:** Die Meldung sagt, welche Platine offen bleibt, und die folgenden Aufrufe nennen den Grund.

## 0.20.1

### Behoben
- **Kernspannung am Controller:** Hängt beim RP2040 oder RP2350 der Pin für die Kernspannung (DVDD) an 3,3 V oder einer anderen höheren Schiene, meldet die Prüfung das als Fehler. Bisher blieb es still. Beim SAMD21 fällt am Pin VDDCORE jetzt auch eine fremde Schiene auf, etwa 5 V. Beim ESP32 gibt es diese Prüfung nicht.
- **Kein falscher Verdacht bei „DVDD":** Bei Bausteinen ohne eigenen Kern, etwa Wandlern mit getrennter Digitalversorgung, gilt DVDD wieder als normale Versorgung. Pegel, Ströme und Simulation rechnen dort mit der richtigen Spannung.
- **STM32G431:** Die Prüfung findet den Reset-Pin auch unter PG10 (beim STM32G0 unter PF2) und nennt für BOOT0 den richtigen Pin PB8. Drei Stützkondensatoren überlappten sich, jetzt haben sie Abstand.
- **RP2040, USB:** Die Prüfung folgt den Datenleitungen durch die Vorwiderstände und den Überspannungsschutz bis zur Buchse und prüft den Wert der Widerstände.
- **ESP32-C6:** Das Feld der Antenne reicht jetzt ganz bis zum Rand des Moduls, vorher fehlten dort 0,7 mm. IO4 und IO5 zählen zu den Startpins, der serielle Anschluss liegt an IO16/IO17, und der Takt ist mit 160 MHz angesetzt (auch beim ESP32-C3).
- **IO8 am ESP32-C3 und -C6:** Fehlen die Pinnamen, prüft BoardLab jetzt das richtige Pad des Moduls.
- **Wünsche:** „Matter over Thread" und „Thread und WLAN" werden verstanden. Ein „M3 Thread" am Gehäuse oder ein Thread im Programm gilt nicht als Funk. Wer den RP2040 „ohne Pico" schreibt, bekommt den Chip statt des Steckmoduls.
- **Spannungen im Wunsch:** „110 KV", „1 050 V" und Zahlen mit geschütztem Leerzeichen werden richtig gelesen, zum Beispiel aus einem Datenblatt kopiert. Sehr lange Zeichenreihen lassen BoardLab nicht mehr hängen.
- **Via-Stitching:** Passt mit dem neuen Raster kein einziges Via, bleiben die vorhandenen stehen. Bisher waren sie danach weg.
- **Abstand im Leitungspaar:** Macht nur die zweite Bahn einen Umweg, wird das jetzt genauso gemeldet wie bei der ersten. Stammt der Abstand nur aus einer Voreinstellung der Datei, gilt eine Abweichung als nicht beurteilt statt als „in Ordnung". Läuft ein schnelles Paar ganz getrennt, steht das auch dann da.
- **Rückstrom am Lagenwechsel:** Die EMV-Analyse erkennt auch Vias, die mitten auf einer Bahn sitzen, und kommt mit großen Aussparungen um das Via zurecht.
- **Freigabe:** Wird ein Sperrbereich verschoben, ergänzt oder entfernt, sind die Haken wieder offen. Unsichtbare Steuerzeichen im Namen fallen weg. Haken auf Platinen mit Sperrbereichen sind nach dem Update einmal neu zu setzen.
- **KI rechnet Strom & Wärme:** Die angegebenen Ströme gelten auch für die Verluste der Bauteile, etwa einer Diode im Strompfad. Bisher zählten dort nur die Ströme aus den Regeln.

### Geändert
- **Strom am MOSFET:** Bleibt ein SMD-Transistor nur mit viel Kupfer kühl genug, warnt die Prüfung. Bisher galt der Wert des Datenblatts, das meist auf einer großen Kupferfläche misst. Bei parallelen Transistoren rechnet sie mit dem Strom je Transistor.
- **Bestückungsdruck:** Fertige Entwürfe haben keine Striche unter 0,15 mm mehr. Dünnere drucken viele Fertiger unsauber oder gar nicht. Zeichnungen der Bauteile enden vor den Pads, außer es bliebe nichts davon übrig.
- **Antennenbuchse gewünscht:** BoardLab sagt bei den Annahmen, dass es das Modul mit Antenne auf der Platine nimmt.
- **Firmware-Prüfung:** Beispielprogramme lassen Pins für Quarz, USB und Programmierung frei. In der Werkbank lassen sich Pins auch als PB14 oder P0.13 eingeben.

## 0.20.0

### Neu
- **RP2040 als einzelner Chip:** Wer „RP2040" schreibt, bekommt jetzt den Chip direkt auf der Platine, beschaltet nach dem Mindestschaltplan von Raspberry Pi: 16 MB Flash, der empfohlene Quarz, BOOTSEL- und RESET-Taster, USB-C und SWD-Stiftleiste. Das Steckmodul gibt es weiter unter „Raspberry Pi Pico".
- **STM32G431:** schneller Controller mit 170 MHz, zwei Analogwandlern und CAN, zum Beispiel für Regelungen. Der CAN-Bus liegt an PA11/PA12: Am anderen möglichen Pin (PB8, zugleich BOOT0) würde der Chip beim Einschalten in den Bootloader springen.
- **ESP32-C6:** kleines Funkmodul mit WLAN, Bluetooth, Zigbee und Thread, zum Beispiel für Smart-Home-Geräte.

Alle drei kennen auch die Schaltplanprüfung, die Pinbelegung und die Firmware-Prüfung. Die Pins stammen aus den Datenblättern der Hersteller, die Teile waren Ende Dezember 2026 bei JLCPCB auf Lager.

### Geändert
- Wer Zigbee, Thread oder Matter wünscht, bekommt den ESP32-C6 vorgeschlagen. Bisher plante BoardLab still einen ESP32-S3, der Zigbee und Thread nicht kann.
- Fehlt ein gewünschter Controller im Baukasten, steht der ähnlichste jetzt zuerst: beim nRF52840 der ESP32-C6, beim STM32H7 der STM32G431.
- **Quarz näher am Chip:** Quarz, Vorwiderstand und Lastkondensatoren bekommen ihren Platz jetzt vor den großen Stützkondensatoren. Das gilt für alle Controller mit Quarz.
- **Kernspannung erkannt:** Hat ein Controller eine eigene Kernspannung (zum Beispiel 1,1 V beim RP2040), rechnen Prüfung und Simulation seine Ausgänge mit der richtigen Versorgung. Bisher meldete BoardLab dort, der MOSFET schalte nicht ein.
- **Firmware-Prüfung:** Pin-Namen der STM32 wie PB14 sind bekannt, und der ESP32-C6 hat seine eigenen Analogeingänge.
- Der Hinweis zum Pull-up an IO8 gilt jetzt auch für Platinen mit ESP32-C6.
- Meldungen zum USB-Anschluss nennen beim RP2040 nicht mehr „USB-Serial/JTAG", das hat nur der ESP32.

## 0.19.0

### Neu
- **Abstand im Leitungspaar:** Die Regelprüfung misst bei USB, Ethernet, CAN und anderen Paaren, ob die beiden Bahnen den eingetragenen Abstand halten. Bisher verglich sie nur die Längen.
- **Rückstrom am Lagenwechsel:** Wechselt ein schnelles Signal die Lage und damit seine Bezugsfläche, prüft die EMV-Analyse, ob daneben ein Masse-Via oder ein Kondensator sitzt.
- **KI kann nachmessen:** Claude und andere Programme bekommen echte Bahnbreiten, Längen, Abstände und den Spalt der Paare als Zahlen, statt sie aus dem Bild zu schätzen.
- **KI rechnet Strom & Wärme:** Spannungsabfall, engste Stelle, Strom je Via und Temperaturen, mit derselben Rechnung wie in der App.
- **KI macht den Feinschliff:** Klemmen beschriften, Masse-Vias im Raster, Paare auf gleiche Länge und Tropfen an Pads. Entstünden dabei Abstandsfehler, bleibt die Platine, wie sie war.

### Behoben
- **Via-Stitching:** Lag auf einer Innenlage eine Versorgungsfläche, fand BoardLab nirgends Platz. Jetzt weicht die Fläche den neuen Vias aus.
- **Strom am MOSFET:** Erlaubt das Datenblatt den Strom, wird der Transistor dabei aber zu heiß, steht dort eine Warnung statt „in Ordnung".
- **Typvarianten:** Prüft BoardLab ein Bauteil mit den Daten eines verwandten Typs, etwa AP63200 mit denen des AP63203, steht das jetzt dabei.

## 0.18.2

### Sicherheit
- **Spannungen über 60 V:** Nennt dein Wunsch zum Beispiel 480 V, 100 VAC, 72 V DC oder 1,5 kV, steht das jetzt immer unter „geht nicht". Bisher konnte BoardLab der KI vorschlagen, es von Hand zu ergänzen. Dasselbe gilt für sichere Trennung, zertifizierte und zweikanalige Sicherheitsfunktionen.
- **Netzspannung hinter Schaltern:** Die Prüfung verfolgt sie jetzt auch durch Netzschalter, Lötbrücken und erkennbar benannte Relaiskontakte. Vorher galt das Netz dahinter als harmlos.
- **Zwischenkreis über 250 V:** Die nötige Kriechstrecke gilt auch hinter Messwiderstand, Diode und Transistor und auf dem Weg über die Platinenkante. Die Meldung nennt die richtige Spannung (400 V statt 4 V).
- **Gate-Spannung:** Eine 0-Ω-Brücke vor dem Gate und mehrere Widerstände nach Masse rechnen jetzt richtig. Ist ein Wert unlesbar, steht dort „nicht geprüft" statt „in Ordnung".

### Behoben
- **Polung:** Das K und das Plus im Bestückungsplan gibt es ohne Pinnamen nur noch bei Bauformen aus der KiCad-Bibliothek. Ein ähnlicher Name aus EasyEDA oder Altium gilt als „unbekannt".
- **EasyEDA:** Bricht der Autorouter nach 20 Minuten ab, geht der Feinschliff mit dem nächsten Aufruf weiter. Vorher endete er mit einem Fehler. Beim Ausgleichen von Rundungsresten wird nur noch die Bahn schmaler, die zu dicht liegt.
- **Freigabe:** Ein Haken für mehrere Teile bleibt, wenn die Liste nur kürzer wird. Vertauschte Kathode, geänderter Schaltplan und geänderte Regeln oder Spannungen öffnen ihn wieder. Jeder Haken behält den Namen, unter dem er gesetzt wurde. Darum sind Haken aus älteren Versionen nach dem Update einmal neu zu setzen. Ohne Bauteile steht in Freigabe.txt nicht mehr, die Prüfung laufe noch.
- **Revision gibt es schon:** Ändert sich die Platine, während der Hinweis offen ist, lässt sich das alte Bündel nicht mehr speichern.
- **KI verbinden:** Nach einer Änderung am Eintrag steht da, dass das Programm noch neu starten muss. Ein Programm ohne Namen gilt nicht mehr als Claude, und die Verbindungsprüfung taucht nicht mehr als Name auf.
- **Auftrag an die KI:** Er geht nur noch an die Sitzung, deren Platine du gerade siehst.
- **Assistent:** Lässt sich ein Text nicht senden, steht er wieder im Eingabefeld. „KI verbinden (MCP) …" bleibt auch bei verbundener KI erreichbar.
- **Stückliste:** Ein Spannungsbereich wie „100nF (0-5V)" gilt nicht mehr als 0-Ω-Brücke, eine doppelt vergebene Bestellnummer fällt damit auf. Die interaktive Stückliste gibt es nur, wenn etwas zu bestücken ist.
- **Lagenzahl:** Wünschst du drei Lagen, rät BoardLab zu vier statt zu sechs.
- **EasyEDA, Nacharbeit:** Liegen zwei Bohrungen zu dicht, werden nur deren Netze neu verlegt. Antwortet die Teileabfrage nicht, läuft die Prüfung trotzdem durch und nennt den Bestand als nicht geprüft.

## 0.18.1

### Verbessert
- **Assistent in der Schrittleiste:** Der nächste Schritt steht jetzt immer ohne Rollen da, auch in niedrigen Fenstern. Statt der Anmeldung führt das Feld direkt zu **KI verbinden (MCP)**; ist Claude oder Antigravity verbunden, steht das dort. Ist Claude Code schon mit deinem Abo angemeldet, geht der Chat hier wie bisher. Das Eingabefeld erscheint, sobald du etwas senden kannst, und schon getippter Text bleibt erhalten.
- Der Kopf passt in eine Zeile. Claude und Lokal wählst du unten neben dem Modell. Gesperrtes „Senden" ist grau.

### Behoben
- Bei leerem Gespräch beginnt die Liste der Vorschläge oben.

## 0.18.0

### Neu
- **Offene Punkte an die KI geben:** Ein Klick macht aus den offenen Punkten einen kurzen Auftrag, getrennt nach Sperren, Ansehen, nicht geprüft und „musst du bestätigen". Ist eine KI verbunden, geht er direkt hin, sonst in die Zwischenablage.
- **Verbinden ohne Rätselraten:** Unter jedem Eintrag steht „Wartet auf …" oder „hat sich gemeldet" mit Uhrzeit. Für andere Programme gibt es einen Text zum Einfügen: Die KI dort zeigt die Änderung und trägt BoardLab nach deinem Ja selbst ein.
- **Freigabeseite:** Bild, offene Punkte, Teileverfügbarkeit mit Datum, deine Bestätigungen und alle Dateien auf einer Seite. Die Haken setzt nur du, und sie gelten nur für genau diesen Stand. Im Bündel liegt dazu `Freigabe.txt`.
- **Interaktive Stückliste:** Eine HTML-Datei zum Bestücken von Hand, ohne Internet. Position anklicken, die Stellen leuchten auf der Platine, abhaken.
- **Wünsche über den Baukasten hinaus:** Statt nur „nicht baubar" nennt der Entwurf eine Aufteilung: was BoardLab baut, was die KI danach ergänzt und was nicht geht. 6 Lagen entstehen nachträglich, 8 Lagen gehen nicht.

## 0.17.2

### Behoben
- **Gate-Spannung mit negativer Schiene:** Zieht ein Widerstand das Gate eines MOSFETs ins Negative, zählt jetzt der Betrag. Bisher stand bei −23,7 V an einem ±12-V-Typ „in Ordnung" da. Lässt sich die Spannung nicht sicher bestimmen, heißt es „nicht geprüft".
- **Komparatoren am Gate:** Die Ausgänge von LM393, LM2903, LM339, LM2901 und ihren Verwandten kommen aus den Pintabellen des Herstellers, passend zur Anschlusszahl. Bei anderen Gehäusen heißt es „nicht geprüft".
- **Gleicher Wert, falsches Teil:** Steht dieselbe Bestellnummer an einer Spule mit 10 µH und einem Kondensator mit 10 µF, wird das wieder gemeldet. 0-Ω-Brücken bleiben erlaubt.
- **Verlegen in EasyEDA:** BoardLab weiß auch nach einem Neustart, welche Differenzpaare es selbst angelegt hat. Bricht ein Schritt des Feinschliffs ab, wird er einmal wiederholt und sonst genannt. Sollen vorhandene Bahnen bleiben, gilt das auch für Netze, die nur Vias haben, und beim Verbreitern. Liegt das Kupfer nicht mehr so, wie BoardLab es gelesen hat, steht das Netz in der Antwort. Die Zeitgrenze für Paare zählt je Durchgang.
- **Stelle in EasyEDA zeigen:** Während BoardLab dort unsichtbar verlegt, geht kein zweites Fenster mit altem Stand mehr auf.
- **Nachladen aus EasyEDA und KiCad:** Wechselst du die Platine während der Prüfung, bleibt das Nachladen nicht mehr stehen. Halb geschriebene Dateien zählen nicht als Runde. Große EasyEDA-Projekte werden schneller gelesen.
- **Freigaben:** Freigaben zu Teilen gelten ohne abgerufene Teiledaten als nicht prüfbar, und der Bericht nennt den Grund.
- **GitHub-Schlüssel:** Ohne Verbindung ersetzt ein neuer, ungeprüfter Schlüssel nie den vorhandenen.
- **Meldungen:** Sind Online-Abfragen ausgeschaltet, sagt die Bestellprüfung das, statt auf die Verbindung zu verweisen.

## 0.17.1

### Behoben
- **Online-Abfragen ausschalten:** Der Schalter gilt jetzt auch für Claude aus dem Microsoft Store. Bisher sah Claude dort eine alte Kopie der Einstellungen und fragte über BoardLab weiter online ab. Ein laufender Download (Update, lokale KI) hört beim Ausschalten auf. Ist die Einstellungsdatei beschädigt, bleibt es im Zweifel aus. Ist bei einem KI-Programm noch ein älteres BoardLab eingetragen, steht das am Schalter.
- **Einzelne Bahnen und Vias in EasyEDA:** Zu schmale Bahnen, zu nahe Bohrungen und kurze, leicht schräge Stücke werden abgelehnt, bevor etwas geschrieben wird. Vias bekommen die Größe ihrer Netzklasse.
- **Bögen in EasyEDA:** Eine gerundete Leiterbahn wird beim Nachbessern wirklich entfernt. Findet BoardLab etwas in EasyEDA nicht wieder, steht es in der Antwort. Unveränderte Bögen bleiben unberührt.
- **Deine Differenzpaare bleiben:** Beim Verlegen löst BoardLab nur Paare, die es selbst angelegt hat, auch bei gleichem Namen. Geht eines von deinen nicht, wird es genannt.
- **Verlegen in EasyEDA:** Leere oder doppelt vergebene Netze werden abgelehnt, bevor sich etwas ändert. Sollen vorhandene Bahnen bleiben, lässt auch der Feinschliff sie in Ruhe.
- **Rundungsreste des Autorouters:** Unterschreitet EasyEDA seinen eigenen Abstand um wenige Tausendstel, gleicht BoardLab das jetzt auch an Bahnen aus, die genau auf Sollbreite liegen, etwa bei USB.
- **Zwei EasyEDA-Projekte nacheinander:** Angaben aus dem ersten wandern nicht mehr ins zweite.
- **Gate-Spannung hinter Komparatoren:** Ein Gatewiderstand wird nicht mehr als Teil des Spannungsteilers gerechnet. Ohne Pull-up oder mit negativer Versorgung steht „nicht geprüft" da.
- **Freigaben zu Bestand und auslaufenden Teilen** gelten ohne abgerufene Teiledaten als nicht prüfbar, nicht mehr als überholt.
- **Meldungen:** Endet eine Firmware-Simulation zu früh, steht der richtige Grund da. Fällt „Chip für Chip" aus, steht dabei, warum. Ohne Internet heißt es „nicht geprüft" statt „keine Antwort".
- Öffnest du ein anderes Projekt, während noch eines lädt, kommt das alte nicht mehr dazwischen.
- „LEDs+eine Lampe" ohne Leerzeichen, 0-Ω-Brücken auf Spulenplätzen und Netzpfade in langer Schreibweise werden richtig gelesen.

## 0.17.0

### Neu
- **EasyEDA und BoardLab von Hand im Wechsel:** Auf der Startseite steht die Kachel „EasyEDA Pro" mit den dort offenen Projekten. Ein Klick auf „Prüfen" genügt, ohne Export und ohne Einstellungen. Speicherst du danach in EasyEDA, lädt BoardLab den neuen Stand von selbst und zählt, was behoben, neu und noch offen ist.
- **In EasyEDA zeigen:** Am Befund steht ein Knopf. EasyEDA kommt nach vorn, springt an die Stelle und kreist sie ein. In dein Projekt schreibt BoardLab dabei nichts.
- **Änderungen im Bild:** Nach jeder Runde zeigt das Layout neue Bahnen grün, entfernte rot und verschobene Teile mit Pfeil.
- **KiCad, Altium, EAGLE:** Auch eine geöffnete Platine aus diesen Programmen lädt nach dem Speichern dort selbst nach und wird in Runden gezählt.
- **Hilfe (F1):** eigener Bereich „EasyEDA + BoardLab" ganz oben, mit Schaubildern, Bildern und geführtem Tutorial: von Hand, mit KI, Fragen und Probleme.
- **Mit KI:** Die Leiste im BoardLab-Fenster nennt Runde, behoben, neu und offen sowie den Fortschritt des Autorouters. Die KI kann dir eine Stelle in EasyEDA zeigen. Im Schritt „Prüfung" steht der Verlauf je Runde, mit Dauer, Fehlern, Note und Modell, falls die KI es nennt.

### Verbessert
- **Große Platinen in EasyEDA:** Ab 90 offenen Verbindungen legt EasyEDA erst alles in der schnellen Stufe und danach nur die fehlerhaften Netze gründlich. Zwei Testplatinen mit vier Lagen, die vorher nach über einer Stunde nicht fertig waren, brauchen jetzt etwa anderthalb bis drei Minuten. Die erste Innenlage mit Massefläche bleibt dabei möglichst frei. Schnelle Paare liegen auf diesem Weg als einzelne Bahnen; BoardLab nennt sie. Nach 20 Minuten ist Schluss, dann stehen die offenen Netze da.
- **Nach dem Verlegen in EasyEDA:** Massepads unter Bausteinen bekommen Vias, winzige Reststücke des Autorouters verschwinden.
- **Fehlalarme von EasyEDA:** Meldet EasyEDA nach dem Verlegen offene Verbindungen, die BoardLab als verbunden sieht, wird eine frisch geöffnete Kopie nachgeprüft.

### Behoben
- Sind mehrere Projekte in EasyEDA offen, kommt beim Zeigen das richtige Fenster nach vorn.
- **Gesperrte Leiterbahnen:** Sie bleiben beim Verlegen in EasyEDA, wie sie sind, und halten es nicht mehr auf.
- **Projekt lädt im EasyEDA-Fenster nicht fertig:** Hat BoardLab das Fenster selbst geöffnet, arbeitet es mit dem unsichtbar geöffneten Projekt weiter.
- **Gekürzte Prüflisten:** Liefert EasyEDA mehr Meldungen, als BoardLab auswertet, gilt die Platine als nicht vollständig geprüft.

## 0.16.0

### Neu
- **EasyEDA setzt um, BoardLab prüft:** Arbeitest du mit Claude oder einem anderen KI-Programm an einem EasyEDA-Projekt, entsteht und ändert sich die Platine jetzt nur noch in EasyEDA. BoardLab liest sie, prüft sie und nennt zu jedem Befund die passende Änderung dort. BoardLabs eigenes Anordnen und Verlegen gibt es für solche Projekte nur, wenn du es ausdrücklich verlangst. Reine BoardLab-Projekte arbeiten wie bisher.
- **Einzelne Leiterbahnen und Vias in EasyEDA:** Die KI bessert eine Stelle nach, ohne alles neu zu verlegen. Schräge Bahnen, Kurzschlüsse und zu kleine Abstände lehnt BoardLab ab, bevor etwas gezeichnet wird.

### Verbessert
- **Verlegen in EasyEDA:** EasyEDAs Autorouter läuft in der gründlichen Stufe, schnelle Paare kommen zuerst. Masse wird über Vias an die Kupferfläche angebunden, Versorgungsleitungen werden breiter, wo Platz ist. Bleibt etwas offen, wird es bis zu zweimal nachverlegt. Dicht belegte Platinen mit vielen schnellen Paaren können sehr lange dauern; der Fortschritt steht in der Antwort.
- **Schaltplan in EasyEDA:** Netznamen verdecken die Pinnummern nicht mehr.

### Behoben
- Ein Komparator mit offenem Ausgang (LM393, LM339) am Gate eines MOSFET: BoardLab rechnet mit der Spannung aus dem Widerstandsteiler statt mit der vollen Versorgung.
- Nach dem Speichern verlangte das Übertragen nach EasyEDA grundlos eine neue Prüfung.

## 0.15.2

### Neu
- **Online-Abfragen ausschalten:** Ein Klick auf die Versionsnummer oben rechts führt zum Schalter, mit Strg+K geht es über das Wort „offline". Danach fragt BoardLab weder Teiledaten, Preise, Datenblätter und 3D-Modelle ab, noch sucht es nach Updates. In der Kopfzeile steht „Offline". Schon Geladenes bleibt nutzbar, Preise und Bestand mit ihrem Datum. Was fehlt, steht mit dem Grund da.
- **Gilt auch für Claude und andere Programme,** die mit BoardLab arbeiten. Sie sehen, dass Bestand und Preise nicht geprüft sind, und können den Schalter nicht selbst umlegen. Diese Programme selbst und der Claude-Assistent nutzen das Internet weiter.

## 0.15.1

### Verbessert
- **Entwurf auf langsamen Rechnern:** Nach dem Anordnen bleibt Zeit zum Verlegen. Bisher kam dort oft eine Platine ganz ohne Leiterbahnen heraus.
- **Installer:** Hält ein anderes Programm BoardLab.exe offen, versucht er es mehrfach. Gelingt es nicht, meldet er einen Fehler, und BoardLab weist beim nächsten Start darauf hin. Bisher blieb still die alte Datei mit alter Versionsnummer liegen.
- **EasyEDA im Wechsel:** Geänderte Bestellnummern, Felder, „nicht bestücken" und Einstellungen vorhandener Kupferflächen nennt BoardLab, bevor sie verloren gingen. Werden Leiterbahnen übertragen, steht in der Antwort, ob die Regelprüfung noch Fehler findet.
- **Urteil im Gespräch:** Eine verfehlte Soll/Ist-Prüfung hält „bestellfertig" auch bei Claude und anderen Programmen auf, wie schon im Fenster. Prüfungen ohne aktuelles Ergebnis stehen als offen da.
- **Kupferflächen:** Auch einzelne lose Inseln einer sonst angeschlossenen Fläche werden gemeldet.
- **Antennenleitungen:** Der Abstand zu Nachbarn wird von Kante zu Kante gemessen. Verleger und Prüfung erkennen dieselben Netze, auch bei Klassen wie „Antenna" oder „50 Ohm".
- **Verlegen:** Eine Versorgung auf zwei Innenlagen wird je Pad nur noch mit einem Via angebunden. Vias halten den Abstand zu getrennten Netzklassen auch dicht an eigenen Pads.
- **Schnelle Paare über einzelne Koaxbuchsen** werden nach Längenunterschied und Vias bewertet. Die Beispielplatine „SFP+-Prüfadapter" ist dafür neu verlegt: Ihre Paare sind jetzt auf 0,1 mm gleich lang.
- **Platinenrand:** Kurze Kerben, die der Fräser nicht schafft, werden gemeldet. Lochfelder mitten auf der Platine gelten nicht mehr als Nutzen.
- **Entwurfsprüfung:** Ein unlesbarer Dämpfungswiderstand am Quarz steht als „nicht geprüft" da, ein viel zu kleiner als Hinweis. Der RP2350B wird auch an den Pinnamen im Schaltplan erkannt.
- **Wünsche:** Eine Power-LED neben adressierbaren LEDs bekommt ihren eigenen Schaltausgang. Mehr ausgeschriebene Zahlen und „12 volts" werden verstanden.
- **Zahlenfelder** nehmen das Komma unabhängig von der Sprache von Windows. Esc holt den vorigen Wert zurück, Pfeiltasten ändern ihn in Schritten.
- **Stückliste und Bestellung:** Dieselbe LCSC-Nummer an Widerstand und Kondensator wird gemeldet. „1kV" und „1000V" stehen in einer Zeile.

### Behoben
- Ein Loch, das im Umriss und als Bohrung vorhanden ist, wird nur einmal gebohrt.
- Die Firmware-Prüfung hält ihre Zeitgrenze auch bei sehr schnellen PWM-Signalen ein. Lange Ausgaben werden gekürzt, und das steht dabei.
- Mehrere Platinen: Der Strom in der Masseader hängt nicht mehr von der Reihenfolge der Versorgungen ab. Entfernte Platinen werden nicht weiter abgefragt, und ein stummes Netzlaufwerk hält nichts mehr auf.
- „Druck auf Pads aufräumen" hält auch bei breiten Linien Abstand, und beim Drehen mitgeführte Bögen halten ihn auf ganzer Länge.
- Wer während des Ladens einer Beispielplatine etwas anderes öffnet, behält das zuletzt Geöffnete.
- Bauteile mit einer Schutzart im Namen (IPX7) gelten nicht mehr als Koaxbuchse.
- Nach einem Absturz wartet das Speichern der Wissensbasis nicht mehr auf eine liegengebliebene Sperre.
- „Chip für Chip" nennt den Grund, wenn die Prüfung ausgefallen ist.

## 0.15.0

### Neu
- **Acht Beispielplatinen zum Wechseln:** „Demo-Platinen" oben in der Kopfzeile zeigt eine Auswahl mit Bild, Zweck und Eckdaten. Neben dem Motortreiber gibt es einen WLAN-Sensorknoten, eine CO₂-Anzeige in Wolkenform, einen Feldbus-Aufsatz für den Raspberry Pi, eine Akku-Notstromversorgung, einen HDMI-Umschalter, einen Prüfadapter für SFP+-Module und eine große Industriesteuerung mit Ethernet, CAN, RS-485, Relais und getrennten Eingängen. Alle sind vollständig verlegt, die sieben neuen haben auch einen Schaltplan. Auch über Strg+K und aus dem Gespräch mit Claude und anderen Programmen zu öffnen („demo steuerung").
- **Bauteile ausrichten, verteilen und festsetzen:** Ein Schloss zeigt festgesetzte Teile. Beim Drehen und Wenden folgen die Leiterbahnen, beim Ziehen bleiben Abzweige verbunden.
- **Freie Ausschnitte im Gehäuse** als Rechteck oder Kreis auf jeder Fläche. Anzeigen bekommen ein Fenster im Deckel, Stecker auf der Unterseite auf Wunsch eine Öffnung im Boden. Bauhöhen lassen sich je Bauteil aus dem Datenblatt eintragen.
- **Große Platinen prüft BoardLab im Hintergrund.** Du kannst weiterarbeiten, solange „Wird geprüft …" dasteht.
- **Bezeichner ordnen** direkt aus der Prüfliste, wenn sie auf Pads stehen.
- **Druck auf Pads aufräumen:** Ein Klick kürzt Zeichnungen vor den Pads und rückt Bezeichner daneben. Fehlende Passermarken bei feinem Raster setzt ein Klick direkt beim Befund.
- **Masse- und Versorgungsebenen bleiben ganz:** „Alles verlegen" führt andere Netze nur noch per Via durch innere Masseebenen und nutzt Versorgungsebenen erst, wenn es sonst keinen Weg gibt. Bleibt etwas offen, steht der Grund dabei. Unter „Regeln" lässt sich die Sperre aufheben.
- **Neue Prüfungen am Schaltplan:** Lässt sich der Controller programmieren und zurücksetzen? Hat der Quarz am RP2040 seinen Dämpfungswiderstand? Kommt das Funksignal beim Senden und Empfangen bis zur Antenne? Passt die Baugröße im Wert zur Bauform? Fehlen Kondensatoren an Motortreibern?
- **Firmware im Gespräch:** Claude und andere Programme können die Pinbelegung lesen und einen Sketch auf der Schaltung prüfen. Auf den Controller übertragen sie nichts.

### Verbessert
- **Layoutnote:** Signale in einer Masseebene, Bahnen über einen Spalt, Kupferflächen ohne Anschluss, ungleiche Quarzleitungen und zu enge Antennenleitungen werden gemeldet und senken die Note. Ist sie begrenzt, steht der Grund dabei.
- **Keine falsche Entwarnung bei der Temperatur:** Fehlt von einem Baustein die Verlustleistung, steht „nicht geprüft" mit Namen da. Linearregler werden auch ohne Pinnamen am Typ erkannt und gerechnet.
- **Paare und Ecken:** Schlecht geführte Paare werden nachgebessert, Umwegschleifen zählen nicht mehr als Gewinn. Es gibt deutlich weniger spitze Winkel. Antennenleitungen bekommen mehr Abstand und einen Zaun aus Masse-Vias.
- **Automatisch anordnen:** Nichts landet mehr neben der Platine, und Stecker sitzen auch an runden und freien Umrissen an einer passenden Stelle der Kante.
- **EasyEDA Pro** wird auch auf anderen Laufwerken gefunden, und neuere Versionen werden genauso benutzt.
- **Verlegen:** Getrennte Eingänge bleiben nicht mehr offen, große Platinen bekommen mehr Versuche, und mehrere Bahnen zusammen halten ihren Abstand. Es entstehen nur noch waagerechte, senkrechte und 45°-Bahnen, auch beim Wegschieben.
- **Differenzpaare:** Mehr Schreibweisen und Buchsen mit eingebautem Übertrager werden erkannt. Ansicht, Prüfung und Note zeigen denselben Längenunterschied. HDMI-Leitungen bekommen 100 Ω als Ziel.
- **Regelprüfung:** meldet zu schmale Schlitze und Stege, überstehende Ausschnitte, Löcher zu nah an der Kante, Bauteile in Sperrbereichen und Pads ohne Netz, die zwei Netze verbinden. Bleibt ein Pad lose oder eine Fläche leer, steht der Grund dabei.
- **Prüfung der Schaltung:** Neu sind Relais, Motor oder Summer ohne Treiber am Controller, Optokoppler ohne Vorwiderstand, 5 V über einen Taster an 3,3-V-Pins, zu lange Einschaltzeiten am EN-Pin und fremde Bauteile unter Funkantennen. Mehrere falsche Meldungen entfallen.
- **Urteil:** „bestellfertig" steht nicht mehr da, wenn hinter einer Bestellnummer ein anderes Teil steckt, ein Teil ausläuft oder eine Teilprüfung abgebrochen ist. Not-Aus, Verpolung und Sicherung lassen sich nur einzeln und mit Begründung hinnehmen.
- **Bestellnummern:** Falsche Bauteilart, Leistung, Spannung, Bauform und Anschlusszahl fallen auf, auch bei bedrahteten Teilen.
- **Bibliothek:** Die Suche versteht übliche deutsche Wörter, Bindestriche dürfen fehlen, und ohne Treffer erscheinen ähnliche Teile. Baugrößen wie 0603 meinen das Zollmaß.
- **Stückliste:** Gleiche Teile mit verschieden geschriebenem Wert stehen in einer Zeile. Eine LCSC-Nummer mit zwei Werten wird gemeldet. Bestandsangaben zeigen, wenn sie veraltet sind.
- **Schaltplan:** Verbinden per Text versteht +3.3V, → und „GND: U1.GND". Kopien hängen nicht mehr über Namen wie 5V_LED zusammen. Masse an einer Versorgung ist ein Fehler.
- **Entwurf aus einem Wunsch:** Batterien, Mengen und Stromangaben werden besser verstanden. Fehlt die Aufgabe oder die Art der Batterie, fragt BoardLab nach.
- **Simulation:** Prüfstand und Firmware-Simulation erkennen Bauteile gleich. Taster mit vier Anschlüssen, Schiebe- und Umschalter lassen sich bedienen, viele gängige Regler und die TL431 werden mitgerechnet.
- **Rechner:** Luftstrecken bis 1000 V nach Norm, Teiler für sehr ungleiche Verhältnisse, Kupferdicke in der Bohrung passend zur Platine.
- **Firmware:** Messbereich des Analogeingangs je Controller, Hinweis bei zu wenig Arbeitsspeicher.
- **Gehäuse:** Öffnungen für überstehende Buchsen, liegende Schalter und Taster, abgewinkelte Leisten. Die Prüfliste zeigt auch die Wärme.
- **Mehrere Platinen:** Die Kabelrechnung zählt Steckkontakte und Rückstrom mit, die Stückliste fasst Teile zusammen und zeigt eine Gesamtsumme. Fehlende Dateien werden genannt.
- **EasyEDA im Wechsel:** Bevor etwas verloren ginge, hält BoardLab an und nennt es. Gesperrtes Kupfer bleibt stehen, große Schaltpläne entstehen in Etappen, und die Sicherung entsteht immer vor der ersten Änderung.
- **Import:** Festgesetzte Bauteile aus KiCad, Altium, EAGLE, EasyEDA Pro, PADS und P-CAD bleiben festgesetzt. Ausgeblendete Ebenen in SVG und DXF zählen nicht zum Umriss.
- **Bedienung:** Fenster lassen sich mit der Tastatur bedienen, Befundkarten und Assistent sind auch in schmalen Fenstern lesbar, Meldungen verdecken keine Knöpfe mehr. Nach dem Speichern steht da, welche Datei gespeichert wurde.
- **Start und Speichern:** BoardLab startet auch, wenn das Netzlaufwerk nicht antwortet, und wartet beim Speichern kurz, wenn ein anderes Programm die Datei liest.

### Behoben
- **Zapfenlöcher:** Buchsen, die aus dem Katalog neu gesetzt wurden, bekamen ihre Zapfenlöcher nicht in die Bohrdaten. Eingelesene Buchsen ließen sie beim Verschieben am alten Platz. Die Regelprüfung meldet jetzt, wenn solche Löcher fehlen.
- **Zielbreite für Strombahnen:** Der Hinweis nannte für Innenlagen die Breite der Außenlage.
- **Geteilte Ansicht:** Nach einem Projektwechsel blieb der alte Editor stehen, und Änderungen konnten im falschen Projekt landen.
- **LiFePO4-Zellen** landeten am Li-Ion-Lader. Ohne passenden Lader bleibt der Punkt jetzt offen.
- **Frei geformte Umrisse** wie Herz oder Wolke verformten sich beim Bearbeiten in der Skizze.
- **Zahlenfelder** ließen sich nicht normal beschreiben: Aus „100" wurde 500. Im Layout gelten Werte jetzt erst bei Enter oder beim Verlassen.
- **Schaltplan:** Verschieben konnte Verbindungen ändern. Beim Umbenennen gingen Freigaben, Leistungen, Lage und Leiterbahnen verloren.
- **Fertigungsdaten:** Platinen nur mit Unterseite kamen gespiegelt heraus, runde Ausschnitte im Umriss fehlten in der Bohrdatei.
- **Abgeschnittene Dateien** aus KiCad und Altium öffneten sich ohne Hinweis.
- **Regelprüfung** brach bei Bohrungen ohne Kupferring ab.
- **Autorouter-Programm:** Doppelte Bezeichner, Bindestriche und Anführungszeichen in Namen verfälschten das Ergebnis.
- **Inbetriebnahme:** Das Labornetzteil sollte auch an Reglerausgänge. Jetzt kommt es nur noch an echte Eingänge.
- **Eigene Eingaben und Firmware-Sketche** gingen verloren, wenn man an vielen Platinen arbeitete. Mehrere Fenster überschreiben sich nicht mehr.
- **STEP-Export:** Schmale Langlöcher am Rand fielen weg.
- **Assistent:** schreibt im Gespräch nur noch in freigegebene Ordner.
- **Beschädigte Dateien** mit einer verirrten Zahl ließen das Programm hängen.

## 0.14.0

### Neu
- **EasyEDA Pro und BoardLab im Wechsel:** Aus dem Gespräch mit Claude, Antigravity und anderen Programmen lässt sich eine Platine in EasyEDA Pro anlegen, in BoardLab prüfen, in EasyEDA verbessern und wieder prüfen, bis beide keine Fehler mehr melden. Jede Runde nennt, was behoben, neu und noch offen ist. Ein eigener Eintrag für EasyEDA ist nicht nötig: BoardLab findet das Programm selbst (EasyEDA Pro mit eingebautem MCP-Server, geprüft mit 4.1.128).
- **Zurück nach EasyEDA:** In BoardLab geänderte Anordnung, Leiterbahnen, Vias und Flächen gehen zurück ins EasyEDA-Projekt. BoardLab legt vorher eine Sicherung an, liest danach zurück und vergleicht. Wurde dort inzwischen gearbeitet, überträgt es nichts und sagt es.
- **Kupfer unter der Antenne:** Flächen, Leiterbahnen und Vias im Antennenfeld eines Funkmoduls werden gemeldet.
- **Lieferbarkeit im Gespräch prüfen:** Die KI-Werkzeuge fragen auf Wunsch Bestand und Preis bei JLCPCB ab, schon bei der Teilesuche. Zu wenig, knapp, nicht geführt und „keine Antwort" stehen getrennt da. Gesendet werden nur die LCSC-Nummern.

### Verbessert
- **Sauberere Leiterbahnen:** Nach dem Verlegen glättet BoardLab, was unfertig aussieht: Bahnen verlassen Pads durch die Mitte statt an der Kante, springen nicht mehr um weniger als ihre Breite zur Seite, und breite Versorgung läuft gerade an kleinen Pads vorbei. Fast gegenüberliegende Paare laufen in einer Flucht durch. Geändert wird nur, was alle Abstände einhält.
- **Unsaubere Stellen in der Bewertung:** Was sich nicht glätten ließ, zählt in der Layoutnote und steht mit Ort in den Hinweisen.
- **Bahnen vorab von Hand:** Liegen schon einzelne Bahnen, bindet „Alles verlegen" Masse und andere Flächen trotzdem an. Bisher blieben ihre Vias dann weg.
- **Viele Paare nebeneinander (HDMI, Ethernet):** Passt ein Paar nicht mehr hinein, probiert der Verleger andere Reihenfolgen und nimmt die beste.
- **Bestellnummern:** Rollenkürzel wie „-7" am Teilenamen gelten nicht mehr als anderes Teil. Was der Katalog bestätigt hat, steht nicht mehr als ungeprüft da.
- **Abstände aus EasyEDA:** Neue Leiterbahnen halten den größeren Abstand ein, den EasyEDA neben Vias und Pads verlangt.
- **Abstand zur Kante aus EasyEDA:** Neue Leiterbahnen halten zu Kante und Ausschnitten den größeren Wert ein, den EasyEDA für Bahnen verlangt.
- **SFP-Käfig:** Ein Steckkäfig über seinem Stecker gilt nicht mehr als Überlappung.
- **Leitungen an Koaxbuchsen:** Führt jede Leitung eines Paars zu ihrer eigenen SMA-Buchse, bewertet BoardLab nicht mehr, ob sie nebeneinander laufen. Die Länge zählt weiter. Buchsen für die Platinenkante gelten nicht mehr als falsch bestückt.
- **ESP32:** Ein ganz offener EN-Pin wird als Fehler gemeldet.
- **Eigene Abstände von Pads:** Unterschreitungen durch Bahnen, Vias und Pads fallen jetzt ab 0,002 mm auf, bisher erst ab 0,02 mm.
- **Funkmodule aus EasyEDA** heißen nach ihrem Typ statt „2.4GHz".
- **Stückliste & Export:** Eine Leiste oben springt zu Dateien, Ampel, Bestückung, Stückliste und Fertigern. Sie bleibt beim Rollen stehen.
- **Status-LEDs mit Aufdruck:** Neue Entwürfe drucken LED1, EIN oder LADEN neben die LED, wenn Platz ist.
- **Besser lesbar:** Blasse Texte haben in beiden Designs mehr Kontrast, sehr kleine Schrift ist größer.

## 0.13.1

### Verbessert
- **Aktuelles Grundgerüst:** BoardLab läuft jetzt auf Electron 45 statt 33, mit allen Sicherheitskorrekturen seitdem. An der Bedienung ändert sich nichts.
- **Prüfung am ULN2003:** Alle Ausgänge zusammen werden nach Strom und Wärme beurteilt. Fehlen eingetragene Ströme, steht „nicht geprüft".
- **Servos:** Ein Servo an 12 V oder 24 V wird als Fehler gemeldet, bisher fiel nur zu wenig Spannung auf.
- **Temperaturfühler:** auch die Schaltung mit dem Fühler oben und dem Widerstand nach Masse.
- **Akkulader BQ2407x:** Der Widerstand für die Zeitgrenze wird geprüft.

### Behoben
- Eine Leiste zu einem eigenen Servotreiber galt als Servo an zu wenig Spannung.
- Ein Fühler mit 10 kΩ an 1 kΩ wurde bemängelt, obwohl er sich gut messen lässt.
- Die Note für USB-Paare sprang bei 5 mm ungekoppelter Länge um bis zur Hälfte, jetzt gleitet sie.

## 0.13.0

### Neu
- **Mehrere Platinen zusammen messen:** Der Prüfstand rechnet alle verbundenen Platinen als eine Schaltung, vom Regler der einen bis zur Last auf der anderen. Steckkontakte und Kabel zählen mit ihrem Widerstand, und der Strom je Kontakt und Ader wird gegen einen Richtwert geprüft.
- **Gemeinsame Stückliste:** gleiche Teile aller Platinen in einer Zeile, mit Staffelpreis für die Zahl der Geräte und den Leiterplatten dazu. Als Tabelle zum Speichern.
- **Alles als ein Archiv:** ein ZIP mit dem Verbund, allen Platinen, Stückliste, Bericht und je Platine einem Ordner mit ihrem Bestellpaket. Entpackt lässt es sich wieder öffnen.
- **Abgewinkelte Steckverbinder:** Zwei abgewinkelte Leisten legen ihre Platinen von selbst Kante an Kante.

## 0.12.0

### Neu
- **Mehrere Platinen zusammenstecken:** Platinen in einer gemeinsamen 3D-Ansicht hinstellen und über ihre Stift- und Buchsenleisten verbinden. BoardLab richtet sie aus und zeigt, welcher Pin welchen trifft, samt Kurzschluss, vertauschter Versorgung oder Versatz.
- **Kabel zwischen Platinen:** mit Länge, Querschnitt und Belegung. BoardLab rechnet den Spannungsabfall und warnt bei zu viel Strom, fehlender Masse oder zu kurzem Kabel.
- **Zusammenstöße in 3D:** Bauteile, die eine andere Platine oder deren Bauteile berühren, werden gemeldet und gezeigt. Mit Platzhaltern oder geschätztem Abstand gilt der Fund als vermutet.
- **Netze über alle Platinen:** Kurzschlüsse, Spannungskonflikte und fehlende gemeinsame Masse fallen auch auf, wenn sie erst über eine dritte Platine entstehen.
- **Verbund als eigene Datei:** Sie enthält nur Verweise und Lagen. Änderst du eine Platine, zieht die Ansicht nach.

## 0.11.0

Enthält auch alles, was für 0.10.2 vorgesehen war; diese Version ist nicht erschienen.

### Neu
- **Platzhalter in 3D sind erkennbar:** Bauteile ohne echtes Modell sind durchscheinend und haben eine orange Kante; solange ein Modell lädt, steht dort nur ein Umriss. Ein Schild zählt echte Modelle und Platzhalter, „Nur Platzhalter hervorheben“ blendet die echten ab.
- **Differenzpaare für mehr Schnittstellen:** Ethernet, USB 3, HDMI, PCI Express, MIPI, LVDS, SATA und RS-485 werden am Namen erkannt, je mit Zielimpedanz. Ethernet auch über den Übertrager hinweg.
- **Vermutete Paare:** Ohne sprechende Netznamen schlägt BoardLab Paare nach Pinnamen und Buchsenbelegung vor. Übernommen wird nur, was du anklickst.
- **Paare von Hand:** zwei Leiterbahnen auswählen und eintragen; Schnittstelle und Zielimpedanz sind änderbar. CAN und RS-485 gelten als unkritisch, ihre Länge wird nicht mehr bemängelt.
- **Rechtsklick-Menü** in Schaltplan und Layout: zum selben Bauteil oder Netz in der anderen Ansicht springen, Netz hervorheben, Eigenschaften zeigen, als Differenzpaar eintragen. Beim Verlegen bricht der Rechtsklick weiter ab.
- **Schaltplan und Layout nebeneinander:** Was du auf einer Seite wählst, zeigt auch die andere.
- **Drei Arbeitsmodi:** „Prüfen & Bestellen“, „Entwickeln & Layout“ und „Experte / Alles“ blenden Schritte der linken Leiste aus. Beim ersten Start fragt BoardLab einmal; wer es schon benutzt, behält alles. Ein Schritt mit Fehlern bleibt immer sichtbar.
- **Alle Befunde an einer Stelle:** Häkchen und „Elektrik“ in der Kopfleiste zeigen nur noch den Stand und öffnen die Prüfung am passenden Bereich. Dort stehen jetzt auch Schaltplan-Befunde und jede einzelne Stelle der Regelprüfung, dazu ein Knopf zurück aus dem Layout.
- **Warnung vor dem Speichern** als STEP oder Bild, wenn Platzhalter dabei sind.
- **Was vor dem Bestellen noch fehlt, steht am Urteil:** Sind Bestand, Katalogabgleich oder Fertigungsdateien noch nicht geprüft, nennt „Bestellfertig“ das direkt mit.
- **Platinen mit mehr als 15 Kupferlagen** lassen sich verlegen; bisher brach der Verleger ab.

### Behoben
- **„Bestellfertig“ verschweigt nichts mehr:** Zu wenig Bestand, eine nicht erfüllte Soll/Ist-Prüfung, Warnungen der Fertigung, Regeln unter der Fertigungsgrenze und eine ausgefallene Belastungsprobe halten das Urteil auf. Während neu gerechnet wird, steht kein altes Grün mehr da.
- **Freigaben** gelten nur noch für genau die Teile, für die sie gegeben wurden. Fehlender Schutz, etwa eine Sicherung oder ein Verpolschutz, lässt sich nur einzeln freigeben.
- **Belastungsprobe:** Vias zählen als Engstelle mit. Der Strom der Relaisspule wird aus der Spannung an der Spule gerechnet, nicht aus der an den Kontakten.
- **Bestellnummern:** Die Baugröße in der Herstellernummer wird mit dem Platz auf der Platine verglichen. Fehlt die genaue Ausführung, heißt es „unbekannt“ statt „passt“. Teile mit 10 % und 1 % Toleranz gelten nicht mehr als dasselbe Teil.
- **Kosten:** Preise in anderer Währung werden nicht zu Dollar addiert, sondern als unbekannt gezählt.
- **Schaltungsprüfung:** Der 3,3-V-Ausgang des Pico wird ab 300 mA gemeldet, Akkus werden auch mit voller Ladespannung geprüft, Schaltleistungen im Namen eines Relais gelten nicht als Spulenspannung. Was sich nicht lesen lässt, steht als „nicht geprüft“ da.
- **Netze L1 und N** führen zur Rückfrage, ob dort Netzspannung liegt.
- **Unbrauchbarer Umriss:** Die Regelprüfung meldet „nicht geprüft“ und sperrt den Export; bisher sah es fehlerfrei aus.
- **Import:** Unlesbare Drehungen werden genannt, statt still zu einem falschen Winkel zu werden. Als nicht bestückt gelesene Teile stehen mit Grund unter „Bitte beachten“.
- **Verleger:** Bahnen und Vias halten Abstand zu getrennten Seiten auch dann, wenn beide dieselbe Netzklasse haben. Vorhandene Flächen, Bögen und Sacklöcher werden auf allen betroffenen Lagen beachtet, neue Vias halten den Bohrabstand ein.
- **Entwurf aus Text:** Angaben mit „je“, Relais neben Lasten und der Treiber TMC2208 werden richtig gelesen oder als offen genannt.
- **Gehäuse:** Ausschnitte in L- und U-Form werden richtig übernommen, und der STEP-Export gelingt auch bei Teilenamen mit Umlaut.
- **Sicherheit:** Riesige Archive, Verknüpfungen auf fremde Dateien und bestimmte Suchmuster mit vielen Platzhaltern können BoardLab nicht mehr aufhalten.
- **Tutorial:** Wer aus einem Tutorial ein zweites startet, bekommt sein Projekt danach trotzdem zurück.

## 0.10.1

### Neu
- **Google Antigravity verbinden:** ein Klick auf „Verbinden“ genügt, wie bei Claude. Der Eintrag gilt für das Programm, die IDE und die Kommandozeile; andere Einträge bleiben, die alte Datei wird gesichert.
- **Andere Programme mit MCP,** zum Beispiel Cursor: „Eintrag kopieren“ legt den fertigen Abschnitt in die Zwischenablage.
- **Leichter zu finden:** „KI verbinden (MCP)“ steht auf der Startseite, im Assistenten und unter Strg+K.
- Die Leiste nennt das Programm, das gerade mitarbeitet.

### Behoben
- Einige Werkzeuge waren so beschrieben, dass Gemini-Modelle sie ablehnen konnten.

## 0.10.0

Enthält auch alles, was für 0.9.0 vorgesehen war; diese Version ist nicht erschienen.

### Claude arbeitet in deinem Fenster
- **Einfach im Claude-Chat schreiben:** BoardLab geht von selbst auf, und du siehst die Platine beim Bauen, Anordnen und Verlegen wachsen. Ist schon ein Projekt offen, nimmt Strg+Z jeden Schritt von Claude zurück.
- **Du entscheidest:** Ist schon ein Projekt offen, fragt BoardLab vorher. „Eigene Kopie“ lässt es unberührt, „Mitarbeit beenden“ geht jederzeit. Danach schreibt Claude nicht mehr in deine Datei.
- **Deine Änderung gilt:** Änderst du etwas, während Claude rechnet, bleibt sie. Sein Ergebnis liegt als Zwischenstand bereit.
- **„Dreh dieses Bauteil“:** Claude weiß, was du ausgewählt hast.
- **Claude fragt noch einmal**, bevor er dein Projekt durch ein anderes ersetzt. Bevor er zum ersten Mal in deine Datei speichert, hebt BoardLab die alte Fassung auf.
- **Gehäuse aus dem Chat:** Claude kann das Gehäuse einstellen, prüfen, als Bild zeigen und als 3MF, STL oder STEP ausgeben.
- **Kürzere Werkzeugliste** für Claude, um gut ein Drittel. Einzelheiten holt er bei Bedarf nach.
- **Nichts geht verloren:** Änderst du die Platine, während der Assistent rechnet, gilt deine Änderung, und er meldet es. Baut er währenddessen ein neues Projekt, holt Strg+Z deinen Stand zurück. Wechselt Claude außerhalb der App das Projekt, hebt BoardLab die letzten acht ungespeicherten Stände auf, auch über das Ende des Gesprächs hinaus. Was der Assistent in ein leeres Fenster baut, gilt als ungespeichert und wird gesichert.
- **Stufen beim Zusehen:** Unter der Leiste stehen die zehn Stufen des Entwurfs. Fertige haben einen Haken, die laufende ist hervorgehoben. Wächst die Platine, passt sich der Ausschnitt an.
- **Hinweis, Pause, Anhalten:** Während Claude arbeitet, kannst du ihm etwas zurufen, ihn warten lassen oder den Schritt abbrechen.
- **Verbindung übersteht Updates:** Ein kleines Hilfsprogramm hält die Verbindung zu Claude und öffnet das Projekt danach wieder. Bei älteren Verbindungen fragt BoardLab einmal.

### Deine Arbeit ist besser geschützt
- **BoardLab fragt** vor dem Schließen und vor jedem anderen Projekt, ob gespeichert werden soll. Auch die Demo-Platine ersetzt nichts mehr ohne Frage.
- **Ablage:** Was du nicht speicherst, liegt dort zum Zurückholen, jederzeit über den Knopf neben „Öffnen“. Neu ist auch „Projekt schließen“.
- **Schließen wartet**, bis alles gespeichert ist, auch auf langsamen Netzlaufwerken. Antwortet das Laufwerk nicht, kannst du weiter warten, den Stand in die Ablage legen oder abbrechen.
- **Strg+S** speichert auch, während du in einem Eingabefeld stehst, und warnt immer, wenn ein anderes Programm die Datei geändert hat.
- **Fällt die Sicherung aus**, sagt BoardLab es, und das Fenster lässt sich trotzdem schließen.

### Vom Wunsch zur Platine
- **Fragen, die zum Gerät passen:** Vor dem Bauen fragt BoardLab nach, was wirklich zählt, zum Beispiel nach dem Motorstrom einer Drohne oder dem Einsatzort einer Wetterstation. Bei jeder Frage steht, warum sie kommt und was die Antwort ändert.
- **Annahmen sichtbar:** Was offen bleibt, nimmt der Entwurf an und zeigt es vor dem Bauen. „So bauen“ bestätigt die Liste. Hat Claude Annahmen selbst getroffen, bleibt die Platine „fast fertig“, bis du sie bestätigst.
- **Nachgezählt:** Nach dem Bau vergleicht BoardLab den Wunsch mit der Platine. Fehlt ein Relais, sperrt das die Bestellung. Ist es so gewollt, gibst du es in der Prüfung mit Begründung frei.
- **Neue Bausteine:** Relais auf der Platine, Akku mit Laderegler und Schutz, STM32F103, USB-Seriell-Wandler, Klima- und Lagesensor, OLED-Anschluss, microSD-Karte, Anschluss für ein RC522-Lesemodul, Strommessung, Ausgang für LED-Streifen, stärkere Motortreiber.
- **Noch mehr Bausteine:** Analogeingänge (Drehknopf, Bodenfeuchte, 0–10 V), NTC-Temperaturfühler, 4-polige PC-Lüfter mit Regelung und Tacho, Drehgeber, Schrittmotoren über steckbare Treibermodule, Anschlüsse für vier bis acht Motorregler (ESC).
- **Not-Aus:** Der Öffner sperrt die Ansteuerung von Motoren, Lasten und Relais über eine eigene Schaltung, nicht über die Firmware. Die Versorgung der Treiber bleibt dabei an. Das ist keine zertifizierte Sicherheitsfunktion. Verlangst du, dass der Motor stromlos wird, sperrt BoardLab die Bestellung und nennt den Weg über ein externes Sicherheitsrelais.
- **Nichts wird überhört:** Jeder Teil des Wunsches wird zugeordnet oder als offen genannt. Fehlt eine Hauptfunktion, etwa ein Motor oder der Not-Aus, heißt das Urteil „nicht fertig“.
- **Genannte Werte gelten:** Willst du 5 A und die Platine schafft weniger, gibt es keine Freigabe, bis du entscheidest. Dauer- und Anlaufstrom werden unterschieden, LEDs je Meter mit der Länge gerechnet.
- **Mengen richtig gezählt:** „8 galvanisch getrennte Eingänge“ ergibt acht statt vier, „je“, „pro“ und „jeder“ gelten für alle genannten Teile. Geht eine Zahl nicht auf, fragt BoardLab mit Vorschlag nach. „K1 bis K6“ und „144er Streifen“ werden verstanden, „Treppenlicht“ mit WS2812B zählt nicht mehr als zusätzlicher Ausgang. Ungewohnte Sätze kann es trotzdem falsch lesen, darum stehen die gelesenen Mengen vor dem Bauen bei den Annahmen. Bis zu vier LED-Streifen bekommen je einen eigenen Datenausgang.
- **Ersatz wird gefragt:** Ein Stecker für ein Sensormodul gilt nicht mehr als Temperatur- oder Feuchtesensor. BoardLab fragt, ob der Fühler auf die Platine soll.
- **Akku geschützt:** Die Schaltung geht bei leerer Zelle aus und erst wieder an, wenn sie spürbar geladen ist. Fehlt eine Sicherung in der Akkuleitung, steht das in der Freigabe.
- **Kleine Drohne:** Die Platine kann selbst der Rahmen sein, mit Armen und Haltern für vier Motoren.
- **RC522:** Es gibt zwei Steckerbelegungen, BoardLab fragt nach. Lader mit großen Akkus brechen nicht mehr vorzeitig ab.
- Alle Beispielwünsche der Oberfläche werden vollständig verlegt.
- **Startfeld:** Ohne Anmeldung öffnet „Bauen lassen“ jetzt den Entwurf mit deinem Text, statt ihn zu verwerfen.

### Anordnung und Verlegung
- **Neue Anordnung:** Zusammengehöriges steht beisammen, Stecker sitzen an der Kante, Kondensatoren am Pin, die Antenne bleibt frei. BoardLab baut mehrere Varianten und behält die beste.
- **Neuer Verleger:** Bahnen weichen einander aus, statt sich den Weg zu verbauen. USB und CAN laufen als Paar, Strompfade werden so breit wie nötig. Alle Bahnen bleiben bei 0°, 45° und 90°.
- **Handwerkzeuge für Claude:** Schaltplan, Anordnung, Umriss, Löcher und Netzregeln lassen sich gezielt ändern, einzelne Netze neu verlegen.
- Bausteine stehen in Reihen statt in einer langen Spalte und tragen verständliche Namen.

### Prüfen
- **Ein Urteil:** „nicht fertig“, „fast fertig“ oder „bestellfertig“ steht überall gleich, in der Prüfung, bei Stückliste & Export, im Entwurf und bei Claude. Vorher konnte die Prüfung grün sein, während Claude dieselbe Platine sperrte.
- **Freigeben mit Begründung:** Abweichungen vom Wunsch und Risiken gibst du einzeln frei und kannst das wieder zurücknehmen. Neben dem Urteil steht dann, dass Punkte nur hingenommen und nicht gelöst sind. Wird ein Wert später schlechter, fragt BoardLab neu. Kurzschlüsse, offene Verbindungen und Regelfehler lassen sich nicht freigeben.
- **Strom je Durchkontaktierung:** BoardLab rechnet, wie sich der Strom auf die Durchkontaktierungen verteilt, und verstärkt überlastete beim Verlegen.
- **Prüfung in vier Reitern:** Urteil, Befunde, Belastung und Chips. Gleiche Befunde an mehreren Bauteilen stehen nur noch einmal da.
- **Kritik mit Nummern:** Die schlechtesten Stellen stehen als Liste mit Abhilfe da und tragen im Layout dieselbe Nummer. Claude bekommt nur Vorschläge empfohlen, die auf einer Kopie der Platine nachgerechnet helfen, mit ihrer Wirkung auf die Note.
- **Belastungsprobe:** Kurzschluss, vertauschte Polung, höchste und niedrigste Spannung, volle Last, blockierter Motor und Einschalten, durchgerechnet je Platine.
- **Chip für Chip:** Jeder Anschluss eines Bausteins wird gegen die Regel für seine Aufgabe geprüft.
- **Spannungen eintragen:** Die Karte „Elektrik“ zeigt je Netz die Spannung und woher sie kommt. Stimmt sie nicht oder fehlt sie, trägst du sie dort ein.
- **Neue Layoutnote:** Sie misst nur noch das Layout, in sechs Teilen, und ist an von Menschen gezeichneten Platinen eingestellt. Noten aus älteren Versionen lassen sich nicht vergleichen.
- **Urteil nach Änderungen:** Änderst du eine fertige Platine, prüft BoardLab neu, ob alles zusammenpasst. Löcher oder Bauteile neben der Platine, Unterschiede zwischen Schaltplan und Platine und eine falsche Reglerspannung sperren die Bestellung. Nicht bestückte Teile, ungeprüfte Bestellnummern und Stecker mitten auf der Platine bestätigst du mit Begründung.
- **Warnungen zählen mit:** Eine Warnung der Entwurfsprüfung, die auf einen Fehler hindeutet, hält „bestellfertig“ auf, bis du sie behebst oder freigibst. Ratschläge und knappe Reserven stehen weiter nur bei den Befunden.
- **Falsche Werte und Typen:** Die Prüfung erkennt vertauschte P- und N-Kanal-MOSFETs, falsche Einstellwiderstände an Ladern, Reglern und Motortreibern, ungeeignete Freilaufdioden, zu kleine oder fehlende Kondensatoren, überlastete Optokoppler, falschen Busabschluss und Funkmodule auf dem falschen Footprint. Dazu kommen zu kleine Gate-Spannung, fehlende Freilaufdioden an Lastklemmen, Funktionen am falschen Controller-Pin (ADC, CAN, UART, I²C, SPI) und falsch gesetzte Betriebsart-Pins. Hängt ein Eingang oder Versorgungspin eines ICs in der Luft, heißt es nicht mehr „bestellfertig“. Jeder Befund nennt Bauteil, Istwert und Sollbereich.
- **Mehr Strom rechnet weiter:** Erhöhst du den Strom eines Ausgangs, zählt BoardLab ihn auch für Zuleitung, Sicherung und Freilaufdiode.
- **Neue Schaltungsprüfungen:** zu hohe Spannung an Pins des Raspberry Pi Pico, falsche Spulenspannung bei weiteren Relais, Bausteine an zu hoher Versorgung, vertauschte Lüfterstecker, Schrittmotormodule ohne Freigabesignal. Platinen mit Pico, die nur Taster oder LEDs haben, werden nicht mehr grundlos gesperrt.
- **Umgebungstemperatur:** Nimmt der Entwurf 55 oder 70 °C an, rechnet jetzt auch die Schlussprüfung damit. Das gilt auch für Angaben im Wunsch wie „Dachboden bis 55 °C“.
- **Klarere Urteile:** Verletzte Bedingungen sagen, was fehlt. Positionen zählen wie im Layout.

### Gehäuse
- **Gehäuse als STEP** speichern, zum Beispiel für Fusion 360. Rundungen sind darin ebene Facetten.
- Die Wärmerechnung im Gehäuse brach bei Schlitzen oder Lüfter manchmal ab.
- **Gehäuse bei L-, T- und U-förmigen Platinen:** Eine Steckeröffnung schnitt auch die Nachbarwand weg. Ungewollt offene Wände, schlecht erreichbare Stecker, zu große Schrift und unsinnige Maße meldet BoardLab jetzt.
- **Gehäusedeckel schließt** jetzt auch über Steckern, die über die Platinenkante ragen. Schnapphaken weichen Öffnungen aus, der Boden bleibt am Rand voll stehen. BoardLab misst das am fertigen Gehäuse nach, statt nur die Einstellungen zu prüfen. Alte und neue Schalen passen nicht zueinander: Unterschale und Deckel bitte beide neu drucken.
- Große Gehäuse verteilen sich auf mehrere Druckplatten. Netzspannung wird auch in der Ansicht „Gehäuse“ gemeldet.

### Behoben
- Strg+R lädt BoardLab nicht mehr neu; dabei ging das offene Projekt verloren.
- **Absturz der Oberfläche:** Sie lässt sich neu starten, und die Sicherung steht danach bereit. Mehrere BoardLab-Fenster sichern jetzt getrennt.
- **Strg+Z und Strg+Y** gelten in jedem Schritt, auch im Gehäuse.
- **Reglertemperatur:** AP63200 bis AP63205 wurden viel zu heiß gerechnet. Wird der Regler bei Dauerstrom knapp zu warm, warnt und fragt der Entwurf schon vor dem Bau.
- **Falsches Teil bestellt:** Nach einer Wertänderung blieb die alte Bestellnummer stehen, die Stückliste bestellte weiter das alte Bauteil. Jetzt fällt sie mit dem alten Wert weg. BoardLab vergleicht Wert, Bauform, Spannung, Toleranz und Dielektrikum der bekannten Nummern mit dem Bauteil; was es nicht belegen kann, heißt „nicht geprüft“. *Prüfen:* Platinen, auf denen du in 0.8.1 oder älter Werte oder Bauformen geändert hast.
- **Regler verwechselt:** Der TPS54302 wurde wie ein TPS5430 gerechnet, die Ausgangsspannung stimmte dann nicht. *Prüfen:* Platinen mit TPS54302.
- **Falsche Datei überschrieben:** Ein Zwischenstand aus einem anderen Projekt konnte beim Speichern in der offenen Datei landen, der Export über Claude das gespeicherte Projekt ersetzen. Der Export legt seinen Stand jetzt als „Name_Fertigung.boardlab“ ab und ersetzt keine Dateien anderer Projekte.
- **Regler mit fester Spannung** (AP63203, AP63205) hinter einem Teiler wurden wie einstellbare gerechnet.
- **Strom ging verloren:** Bekam ein Netz über Claude eine eigene Breite, vergaß BoardLab den Strom aus der alten Klasse und prüfte ihn nicht mehr.
- **Netze namens L1 und N** gelten nicht mehr von selbst als Netzspannung. Ist es unklar, fragt BoardLab und schreibt „nicht geprüft“.
- **Akku ungeregelt geladen:** Die Warnung blieb bei Schottky-Dioden aus. *Prüfen:* Platinen, auf denen eine Diode die Zelle direkt lädt.
- **Fertigungsprüfung:** Nach einem Wechsel der Lötstopp-Farbe oder Kupferdicke blieb das alte Ergebnis stehen. *Prüfen:* schwarze oder weiße Platinen mit feinen Pads.
- **Preisvergleich:** Ein unbekannter Preis zählte als 0 und konnte einen teureren Tausch als Ersparnis zeigen.
- **EasyEDA-Importe:** Kupferinseln in einer Aussparung, Regeln in Millimetern und beschädigte Dateien werden richtig behandelt.
- **Vias zum Vernähen** konnten in Langlöchern landen.
- **Stückliste:** Gleiche Taster mit verschiedener Beschriftung stehen in einer Bestellzeile.
- **Unbrauchbare Maße** in einer Datei werden beim Öffnen aussortiert und genannt, statt die Prüfung aufzuhängen oder an falscher Stelle zu landen.
- **Zwei Rechner, eine Datei:** Übernahmen beide im selben Augenblick eine alte Sperre, konnte der falsche Name dastehen.
- **Firmware-Simulation:** Ein fehlerhafter Sketch kann den Speicher nicht mehr volllaufen lassen; const gilt auch für Felder und Strukturen.
- **Start:** Selten gebrauchte Ansichten werden erst bei Bedarf geladen, BoardLab ist schneller bereit.
- **Freigaben:** Fehlende Spannung, Strom oder Hauptfunktionen lassen sich nur noch einzeln mit Begründung freigeben.
- **Überlastete Vias** bekommen auch bei wenig Platz zusätzliche Vias rundherum. Reicht das nicht, bleibt die Sperre.
- **Herauszoomen im Layout** ließ rund um die Platine Reste der vorigen Bilder stehen.

### Grenzen
- Belastungsprobe, Kritik und Urteil sind Rechnungen, keine Messungen. Was nicht geprüft werden konnte, steht als „nicht geprüft“ da.
- Ob eine Drohne fliegt, weist BoardLab nicht nach: Schub, Gewicht und Regelung gehören nicht zur Platine. Für größere Bürstenmotoren (8520) fehlt ein belegter Motortreiber.
- LoRa, 4–20-mA-Eingang, Solar, GPS, Ethernet, Lautsprecher und Netzspannung baut der Entwurf nicht. Er sagt es und fragt. Schrittmotor-Treibermodule kaufst du extra; ihre Wärme wird nicht gerechnet.
- Projekte aus 0.8 öffnen sich wie bisher. Ihr Schaltplan wird nicht neu geordnet.

## 0.8.1

- **Claude live zusehen:** Arbeitet Claude in der Claude-App oder in Claude Code mit BoardLab, zeigt das offene BoardLab-Fenster jeden Schritt mit, auch das Verlegen Netz für Netz. Ohne offenes Projekt beginnt das von selbst, sonst nach einem Klick auf „Live ansehen“. Nach dem Update Claude einmal neu starten; wer die Claude-Erweiterung als Datei installiert hat, installiert die neue Fassung.

## 0.8.0

### Bitte prüfen: Fehler, die schon bestellte Platinen oder gebaute Gehäuse betreffen
Diese Fehler sind behoben. Wer mit 0.7.3 oder älter bestellt oder gebaut hat, sollte die Punkte durchgehen, bevor er nachbestellt oder ein Gerät weitergibt.

- **Fehlendes Kupfer in den Gerber-Dateien:** Lag eine Kupferinsel in der Aussparung einer anderen Fläche, fehlte sie in der Datei. Die Verbindung war im Layout da, auf der gefertigten Platine nicht. *Prüfen:* Platinen mit Flächen verschiedener Netze ineinander (typisch: Versorgungsinsel in der Massefläche). Das alte ZIP unter „Fertiges Paket prüfen“ gegen die Platine vergleichen oder die Dateien neu erzeugen.
- **Lotpaste und Schablone:** Pads ohne Namen oder mit dem Namen „0“, zum Beispiel Haltelaschen von Steckern, konnten wie eine Wärmefläche behandelt werden. Sie bekamen dann ein Raster aus kleinen Öffnungen und zu wenig Lot. *Prüfen:* mechanisch belastete Stecker auf fertigen Platinen ansehen, für die nächste Schablone die Dateien neu erzeugen.
- **3D-Modelle auf der Unterseite, auch im STEP-Export:** Saß ein Bauteil der Unterseite um 90° oder schräg gedreht, stand sein Modell falsch über den Pads. *Prüfen:* Wer nach so einer STEP-Datei ein Gehäuse gebaut hat, erzeugt sie neu und vergleicht Stecker, Aussparungen und hohe Bauteile auf der Unterseite.
- **Bestückungsliste:** SMD-Bauteile mit zusätzlichen Durchsteck-Laschen (zum Beispiel USB-Buchsen) fehlten. Die Lage war der Bezugspunkt der Bibliothek statt der Mitte der Pads, bei unsymmetrischen Teilen bis zu 7 mm daneben. Drehungen auf der Unterseite wurden nicht umgerechnet. *Prüfen:* Liste vor jeder Nachbestellung neu erzeugen. Eigene Drehkorrekturen für die Unterseite einmal neu ansehen.
- **Pin 1 in der Bestückungsvorschau:** Heißt kein Pad „1“ oder „A1“, wurde irgendein Pad als Pin 1 markiert. Jetzt steht dort kein Punkt. *Prüfen:* Bausteine, deren Drehung du nach diesem Punkt freigegeben hast.
- **Stückliste fasste verschiedene Teile zusammen:** Gleicher Wert, aber verschiedene Hersteller-Teilenummer ergab eine gemeinsame Zeile ohne die Nummer. In einem Beispiel standen so 0,1 µF und 1 µF zusammen. *Prüfen:* Zeilen ohne LCSC-Nummer mit mehreren Bezeichnern.
- **Bauteilwerte aus EasyEDA:** Statt des Werts am Bauteil konnte der Wert aus der Bibliothek erscheinen, zum Beispiel 1K5 statt 120R oder „CAP_1“ statt 10 µF. *Prüfen:* Stückliste gegen das EasyEDA-Projekt vergleichen, die Datei neu einlesen.
- **Kupferflächen aus EasyEDA:** Sie waren ringsum etwa 0,1 mm zu klein. Schmale Stege konnten dadurch fehlen. *Prüfen:* Platinen neu einlesen, wenn eine Fläche nennenswerten Strom führt oder knapp verbunden ist.
- **Abstände bei Netzspannung, besonders 400 V:** Der Abstandsrechner nannte auch über 250 V die Kriechstrecken für 250 V, nur mit dem Hinweis, in der Norm nachzusehen. Für fest angeschlossene Geräte fehlten die größeren Werte. Richtig sind auf FR4 bei Verschmutzungsgrad 2 zwischen 400-V-Außenleitern 4,0 mm (Basis) und 8,0 mm (verstärkt) Kriechstrecke, im Schaltschrank an 230 V 3,0 und 5,5 mm. *Prüfen:* alle Entwürfe für 400 V oder Schaltschrank. Zu kleine Abstände vor dem Einsatz von einer Fachkraft beurteilen lassen.
- **Höchster Strom je Netz zu hoch:** Die Tabelle in der Prüfung nahm die schmalste Bahn, nicht die schwächste. Auf Platinen mit Bahnen auf Innenlagen stand dort bis zum 3,7-Fachen des richtigen Werts. *Prüfen:* mehrlagige Platinen, bei denen du dich auf diese Spalte verlassen hast.
- **Impedanz von Differenzpaaren:** Auf zwei Lagen konnte der Wert bis 45 % zu hoch sein. Dazu fehlte die Wirkung von Masse auf derselben Lage. *Prüfen:* USB-, Ethernet- und CAN-Paare neu rechnen, die nach dem Rechner ausgelegt sind.
- **Temperaturen:** Die Wärmerechnung ist neu gegen exakte Lösungen, Datenblätter und Messungen geprüft. Werte ändern sich in beide Richtungen. *Prüfen:* Platinen neu rechnen, bei denen ein Bauteil knapp unter der Grenze lag, und das obere Ende des Bereichs nehmen. Eine übernommene Kalibrierung neu bestimmen.
- **Simulation mit P-Kanal und PNP:** Viele P-Kanal-MOSFETs und PNP-Transistoren wurden als N-Kanal und NPN gerechnet, zum Teil auch umgekehrt. *Prüfen:* Verpolschutz, High-Side-Schalter und Lastschalter neu simulieren.

Nur wer Vorabstände nach 0.7.3 benutzt hat:

- **Kleinster Abstand bei EAGLE, PADS und P-CAD viel zu klein:** Als Grundregel galt der kleinste Abstand der Datei, oft der zwischen zwei SMD-Pads. Auf zwei Platinen wurde mit 0,025 statt 0,127 mm geprüft, zu enge Leiterbahnen fielen nicht auf. *Prüfen:* solche Dateien neu einlesen und die Regelprüfung ansehen.
- **Falsche Pin-Tabellen:** Für STM32F4 im LQFP64 (F401, F410 bis F413, F423, F446) und den ATmega328PB stimmte die hinterlegte Belegung nicht. *Prüfen:* Befunde zu diesen Bausteinen noch einmal ansehen.

### Neu
- **Import:** EAGLE (`.brd` ab Version 6), Fusion Electronics (`.fbrd`), PADS (`.asc`), P-CAD (`.pcb` als Text), das ältere EasyEDA-Pro-Format mit Platine und Zip-Archive mit einer Platine in jedem lesbaren Format. Liegen mehrere Platinen in einer Datei, fragt BoardLab. Große Dateien werden im Hintergrund gelesen.
- **Kopfleiste:** Freigaben für fünf Arbeitsschritte, vier Häkchen für Verbindungen, Schaltung, Regeln und Fertigung und die Karte „Elektrik“ mit Strom, Spannungsabfall, Erwärmung und Differenzpaaren.
- **„Nicht geprüft“ ist ein eigener Zustand** in Prüfung, Bestellampel und Prüfstand. Es sieht nirgends mehr wie „in Ordnung“ aus. Rechenwerte zeigen Bereich, Verfahren und Herkunft der Eingaben, fehlende Angaben werden erfragt.
- **Prüfstand im Schritt Messen:** Befunde mit Grenze und Herkunft, Einschalten, Lastsprung, Kennlinie, Frequenzgang, Streuung und Einzelfehler. Änderungen lassen sich ausprobieren, bevor sie ins Projekt kommen. Bericht als PDF, Kurven als CSV.
- **Entwurfsprüfung:** Startpins und Grundbeschaltung vieler Controller, Auslastung der Bauteile, Energiepfad, vertauschte Versorgungspins, falsche Reglerspannung, verpolte Dioden und weitere Fehlerbilder.
- **Fertigung und Bestückung:** 20 Prüfungen mit Grenze und Quelle, Freigabe je Stelle.
- **Dateien für die Fertigung:** Liste mit Zustand und Vorschau. Jede Datei wird zurückgelesen und verglichen. Fertige Pakete aus anderen Programmen lassen sich gegen die offene Platine prüfen. Das Freigabebündel legt einen Stand mit Prüfbericht, Prüfsummen und Unterschied zum vorigen ab.
- **Bestellampel:** vergleicht das bestellte Teil mit der Platine (Wert, Baugröße, Spannung, Kanal, Belegung) und die Drehung mit der Katalog-Bauform.
- **Strom und Wärme gemeinsam:** Warmes Kupfer hat mehr Widerstand, das wird bis zum Endzustand gerechnet. Jede Kupferlage hat eine eigene Temperatur. Typische Last und Volllast getrennt, Verluste im Betrieb je Bauteil.
- **Impedanz mit Feldrechnung**, Lötstopplack, Ätzprofil und Masse daneben. Leiterbahnen ohne Kupferfläche nach den Messungen der IPC-2152.
- **EMV:** Weg der Abblockkondensatoren im Kupfer, Lücken und Schlitze als Marken, Induktivität der Schaltschleife.
- **3D-Ansicht:** Röntgenbild, Lagen auseinander, Messen, Bestücken Schritt für Schritt, Beschriften, Bild in hoher Auflösung. Neue Bauteilkörper. Lack, Oberfläche und Aufbau wählbar, Liste aller aufgedruckten Texte.
- **Layout:** Tafel mit Eigenschaften, Anzeige und Netzen, Herkunft der Bahnbreite, Sprung zur nächsten offenen Verbindung, neue Tasten.
- **Schaltplan:** neu gezeichnet, Drucken und PDF auf A4 und A3, Übersichtskarte, Netz-Hervorhebung.
- **Gehäuse:** Schrift neben den Öffnungen, Auflagerippen für Platinen ohne Löcher, Taschen für Stecker, Kantenfase, Aufstellung in der Wärmerechnung.
- **Für KiCad speichern** schreibt jetzt auch die Projektdatei mit Regeln und Netzklassen. Pinnamen bleiben erhalten.
- **Firmware:** eigener Interpreter mit den Zahlenregeln des Controllers, Interrupts, Klassen und Zeigern.
- **Mit Claude verbinden:** ein Klick für die Claude-Desktop-App und Claude Code, dazu eine Erweiterung zum Doppelklicken. Claude kann die Platine als Bild ansehen.
- **Eigene Eingaben** (Leistungen, Ströme, Kühlkörper) gehören zum Inhalt der Platine und reisen in der Projektdatei mit. Der Quelltext der Firmware bleibt auf dem Rechner.

### Geändert
- **Deckel der Gehäuse:** Die Schraubsäulen stehen jetzt außerhalb der Platinenecken. Ein früher gedruckter Deckel passt nicht auf eine neu gespeicherte Unterschale: beide Teile neu drucken.
- **Impedanz:** Mit Lötstopplack und Ätzprofil ergeben 50 Ω auf dem Aufbau 7628 eine Breite von 0,35 mm statt 0,37 mm.
- **Regelprüfung** meldet neu: Löcher ohne Hülse, die fremdes Kupfer anschneiden, Kurzschlüsse innerhalb eines Bauteils, Kupfer neben der Platine oder im Ausschnitt, Pads ohne Öffnung im Lötstopp, sich kreuzende Umrisse.
- **Bestellampel:** Fehler der Entwurfsprüfung und Teile ohne LCSC-Nummer sperren die Bestellung. Für blanke Platinen gibt es einen eigenen Schalter.
- **Bewertung im Entwurf:** Punkte gibt es nur für Geprüftes.
- Die Wärmerechnung dauert länger (Demo-Platine etwa 6 statt 2 Sekunden).

### Behoben
- **Sicherheit:** Ein fremder Arduino-Sketch konnte in der Simulation beliebigen Programmcode ausführen. Das ist geschlossen. Datenblatt-Links ins eigene Netz werden nicht mehr abgerufen.
- Beim Seitenwechsel eines Bauteils bleibt die Beschriftung an der richtigen Stelle.
- Altium: Sacklöcher bis zu einer Versorgungsebene galten als durchgehend, schräge Langlöcher lagen falsch, Kupferringe um Löcher ohne Hülse fehlten.
- Aufwärtswandler und Linearregler wurden in manchen Schaltungen verkehrt herum gerechnet, Messwiderstände in Milliohm falsch gelesen.
- Netztausch zwischen Schaltplan und Platine berichtigt, Netzklassen gehen beim Umbenennen nicht mehr verloren.
- Ein beschädigter Schaltplan im Projekt verhindert das Öffnen nicht mehr. Unlesbare Einträge werden genannt.
- Umbenennen eines eigenen Bauteils nur in Groß- und Kleinschreibung löscht es nicht mehr.
- Das geführte Tutorial „Vom Schaltplan zur Platine“ übersprang einen Schritt, die Zeiger im Layout zeigten ins Leere.

### Grenzen, die du kennen solltest
- 87 % von 53 veröffentlichten Vergleichswerten liegen im angezeigten Temperaturbereich, die übrigen nicht. Große Innenflächen mit vielen Vias rechnet BoardLab bis 16 % zu kühl.
- Die Entwurfsprüfung findet bekannte Fehlerbilder, nicht jeden Fehler. Die Hilfe „Nicht geprüft: was das heißt und was offen bleibt“ nennt, was sie nicht sieht.
- Bei Teilen auf der Unterseite mit 0° oder 180° Drehung ist die Zählweise des Bestückers nicht bestätigt. In der Bestellvorschau ansehen.

## 0.7.3

### Neu
- **Schaltplan aus EasyEDA Pro:** Beim Öffnen eines EasyEDA-Pro-Projekts (`.epro2`, `.epru`, Zip, Ordnerprojekt `.eprj3`, Arbeitsdatei `.eprj2`) übernimmt BoardLab jetzt auch den Schaltplan: Bauteile mit Symbolzeichnung (auch mehrteilige Bauteile), Pins mit Nummer und Name, Drähte, Netznamen, Netzports, Versorgungs- und Massesymbole, „nicht angeschlossen“-Marken, am Bauteil geänderte Pin-Nummern und die Felder Wert, LCSC, Hersteller-Teilenummer, Hersteller, Footprint und „nicht bestücken“. Mehrere Blätter liegen nebeneinander mit Rahmen und Namen, freie Texte als Notiz. Nicht Übernommenes (Busgrafik, Zeichnungen auf dem Blatt) steht mit Anzahl in den Import-Hinweisen. Ein Projekt nur mit Schaltplan öffnet mit leerer Platine.
- **Abgleich Schaltplan ↔ Platine beim Import:** Nach dem Einlesen vergleicht BoardLab jedes Schaltplan-Netz Pin für Pin mit den Pad-Netzen der Platine und nennt Abweichungen je Pin (Pad in einem anderen Netz, Platinennetz verbindet zwei Schaltplan-Netze, Pin ohne Pad, Bauteil nur auf einer Seite). Selbst vergebene Netznamen von EasyEDA (`$1N34`) zählen nicht als Abweichung. Geprüft an vier eigenen Projekten: 114 Bauteile / 361 Pins und 69 Bauteile / 161 Pins ohne Abweichung, 135 Bauteile / 423 Pins mit einer Abweichung, die tatsächlich im Projekt steckt (Platine nicht aus dem aktuellen Schaltplan aktualisiert), dazu ein Projekt nur mit Schaltplan.
- **`.eprj2` direkt öffnen:** Die Arbeitsdatei der EasyEDA-Pro-Desktop-App (SQLite-Datenbank mit verschlüsseltem Änderungsprotokoll) liest BoardLab jetzt selbst – ohne Internet und ohne Umweg über den Export. Schreibt EasyEDA noch an der Datei, kann der jüngste Stand fehlen (Hinweis).
- **MCP:** `open_project` liest bei `.eprj3` den ganzen Projektordner (Platine und alle Schaltplanblätter) und öffnet `.eprj2`; `schematic_netlist` liefert zusätzlich `board_compare`, den Abgleich mit den Pads.
- **Wärme: Messung gegen Rechnung:** Im Schritt Strom & Wärme lassen sich gemessene Temperaturen eintragen (Bauteil oder Punkt, Seite, Temperatur, Umgebung, Betriebsdauer, Zeitpunkt, Betrieb, Strom, Emissionsgrad, Oberfläche – mit Warnung bei blankem Kupfer). BoardLab vergleicht sie mit der Rechnung (auf die Umgebung der Messung umgerechnet, bei Betriebsdauer mit dem Bild zu dieser Zeit) in K und Prozent der Erwärmung und bewertet gesamt (Richtwerte 3 K/10 % und 8 K/25 %, geschätzt). Ein Wärmebild (JPG/PNG) liegt, an zwei oder vier Ecken ausgerichtet, als Hintergrund über der Platine; ein Klick setzt den Messort – Temperaturen werden nicht aus den Farben gelesen. **Kalibrierung vorschlagen** sucht FR4 quer (k_z), den Faktor für Durchsteck-Pads und einen Konvektionsfaktor nach kleinsten Quadraten und zeigt die Abweichung vorher/nachher; übernommen wird nur auf Klick, je Projekt („kalibriert an n Messpunkten“). Messpunkte, Bild und Kalibrierung werden im Projekt gespeichert; ältere Projekte laden unverändert.
- **Schaltregler: heiße Schleife:** Die EMV-Analyse bestimmt bei Abwärts- und Aufwärtswandlern (auch synchron, z. B. TPS61088) die Schleife mit dem schnell geschalteten Strom aus dem Layout – Wege durchs Kupfer inklusive Rückweg über die Masselage, Lagenwechsel gezählt – mit Fläche, Länge, Hervorhebung im Layout und Hinweisen (Eingangskondensator zu weit vom VIN-Pin, zu wenige Vias im Leistungsweg, Masse des Leistungsteils verteilt). Grundlage TI AN-1149 (SNVA021C); die Flächengrenzen 25/75/150 mm² sind geschätzt. Lässt sich die Schleife nicht bestimmen, steht der Grund dabei. Die Befunde erscheinen auch in der Prüfung.
- **Steckverbinder zwischen Platinen:** Im Schritt Prüfung lassen sich weitere Platinen laden und je Seite ein Stecker wählen; Zuordnung gerade, gespiegelt, umgekehrt oder eigene. Pin für Pin geprüft werden Masse auf Versorgung, Spannungskonflikte (z. B. 5 V auf 3V3), zwei Quellen gegeneinander, Versorgung auf Signal, TX auf TX, unbelegte Gegenpins, Strom je Pin (Richtwert nach Raster, geschätzt) und die Mechanik (Pinzahl, Raster, Reihen, Stift/Buchse). Bericht als Markdown; im Projekt steht nur der Verweis (Pfad und Zuordnung).
- **MCP:** neue Werkzeuge `thermal_compare` (Messpunkte gegen die Wärmerechnung, Kalibrierung vorschlagen und übernehmen), `hot_loop` (Schleifen der Schaltregler) und `connector_check` (Stecker gegen eine zweite Platine prüfen, Verweis speichern).

### Behoben
- **Polung von Dioden und LEDs aus EasyEDA:** Die Simulation nahm für EasyEDA-Bauteile ohne Pad-Namen „Pad 1 = Kathode“ an. Das stimmt nicht immer – in einem geprüften Projekt ist bei der LED KT-0603R, der Schottky-Diode SS36 und der 1N4148W Pad 1 die Anode (Schaltplan-Pin 1 = A, an der Symbolzeichnung bestätigt). Mit Schaltplan gelten jetzt dessen Pinnamen (A/K, auch A/C wie in vielen LCSC-Symbolen) in Simulation, Spannungsverfolgung und Inbetriebnahme-Checkliste; dort steht dann „Pinname“ statt „Footprint-Konvention (geschätzt)“.
- **Verlustleistung im Expertenmodus:** Die automatische Verlustleistung (Strom & Wärme, Inbetriebnahme) übersah die Einstellungen einzelner Steckerpins aus dem Expertenmodus der Simulation. Jetzt legen Quelle, Signal und GND an einem Pin die Netzspannung fest, Lasten (Widerstand oder Konstantstrom) den Strom – und wie in der Simulation ruht dann die Vorgabe des Netzes.

## 0.7.2

### Neu
- **Strom je Via:** Die Stromverteilung rechnet jetzt für jedes Via und jedes Durchsteck-Pad den Strom durch die Hülse (größter Lagenübergang) und ihren Verlust I²·R; der Verlust geht als Wärme auf die beiden Lagen des Übergangs. Unter dem Ergebnis von „Strom & Wärme“ zeigt die Tabelle „Strom je Via“ die am stärksten ausgelasteten Vias (Strom, Verlust, Auslastung nach IPC-2221 bei 10 K), in der 3D-Ansicht trägt jedes Via mit Strom einen Ring nach Auslastung und das höchstbelastete ein Schild; über 80 % erscheint eine Warnung.
- **Wärme je Lage:** Die Wärmesimulation führt Ober- und Unterseite (ab vier Lagen zusätzlich die Innenlagen als ein Feld) mit eigener Temperatur, verbunden durch FR4 quer zur Platine (0,3 W/(m·K), geschätzt) und durch die Via-Hülsen; Durchsteck-Pads mit Lot und Draht leiten geschätzt viermal so gut. Bauteilwärme kommt auf der Bestückungsseite an, beide Seiten kühlen an der Luft. Im Wärmebild lässt sich die Lage wählen (heißeste Lage, Oberseite, Innenlagen, Unterseite); das Ergebnis zeigt am heißesten Bauteil Ober- gegen Unterseite und die Zahl der Vias darunter – so wird sichtbar, was Thermal-Vias bringen. Löser in Rust mit gleichwertigem Ersatz in TypeScript (bitgleich geprüft).
- **Hülse als Regel:** Unter „Regeln und Netzklassen“ stellt „Hülse (Via-Kupfer)“ die Kupferdicke in Vias und Durchsteck-Pads ein. Leer gilt der Wert des Fertigungsprofils: JLCPCB 18 µm Durchschnitt (jlcpcb.com/capabilities/pcb-capabilities, abgelesen 09.12.2026). Auch über die Befehle `get_rules` (mit Quelle) und `set_rules` (`via_plating_um`).
- **Strombelastbarkeit in `run_checks`:** Die Prüfung über die Befehlsschnittstelle nennt je Netz mit Stromangabe zu schmale und knappe Bahnen und die Via-Bewertung – mit Stromverteilung aus der Rechnung, sonst ausdrücklich als „Abschätzung, Worst Case“.

### Geändert
- **Vias in „Strom je Leiterbahn“:** Ist das Netz in „Strom & Wärme“ gerechnet, zählt der tatsächliche Strom je Via. Ohne Stromverteilung heißt es „Abschätzung, Worst Case“, und ein Via gilt erst als zu schwach, wenn auch alle Vias des Netzes im Umkreis von 2,5 mm zusammen den Strom nicht tragen – bisher wurde jedes einzelne Via eines Via-Felds angemahnt. Die Entwurfsbewertung sperrt nur noch in diesem Fall.
- **Eine Hülsendicke überall:** Stromverteilung (bisher 25 µm), Via-Belastbarkeit (bisher 20 µm) und Wärme rechnen mit demselben Wert (Standard 18 µm). Alte Projekte laden unverändert und rechnen mit dem Profilwert.
- **Wärme ohne Thermal-Vias wärmer:** Das bisherige Modell nahm die Platine über die Dicke gleich warm an und war ohne Vias zu optimistisch. Mit dem Lagenmodell liegen Bauteile ohne Vias zur Rückseite spürbar höher. Das alte Modell bleibt unter „Umgebung und Kühlung → Wärmemodell → 2D“ zum Vergleich wählbar. Die Rechnung dauert etwas länger (Beispielprojekt mit vier Lagen: rund 1,7 statt 0,7 Sekunden).

## 0.7.1

### Neu
- **Schaltungsanalyse – Verlauf, Streuung, Fehler:** Im Schritt Messen rechnet „Schaltungsanalyse“ die Schaltung aus dem Schaltplan lokal als Modell (R, C, L, Dioden/LEDs, MOSFET als Schalter, Linear- und Schaltregler, Einspeisungen): Gleichstrom-Arbeitspunkt oder Zeitverlauf mit angepasster Schrittweite, Monte-Carlo über die Bauteiltoleranzen (Verteilung, Perzentile, Einfluss je Bauteil) und eine Einzelfehler-Liste (Unterbrechung, Kurzschluss, Wert ± Toleranz). Der Rechenkern läuft in Rust (WebAssembly) mit bitgleichem TypeScript-Ersatz. Bausteine ohne Modell (ICs, Schutzdioden, Bipolartransistoren) stehen als „nicht simuliert“ in der Liste, geschätzte Werte und Toleranzen sind gekennzeichnet; SPICE-Netzliste als Textdatei (mit ngspice nicht geprüft). Ein Modell mit idealisierten Bauteilen, kein Ersatz für Messung oder SPICE. Auch per MCP: `sim_run`, `sim_montecarlo`, `sim_faults`, `sim_spice`.
- **Fertiger vergleichen – Preis-Richtwert:** Unter der Stückliste vergleicht BoardLab JLCPCB, PCBWay, eine Europa-Klasse (Eurocircuits-/Würth-artig) und OSH Park für 1, 5, 10, 50 und 100 Stück: Platine, Bestückung, Versand und Summe als Spanne (US-Dollar, ohne Bauteile), mit Oberfläche (HASL/ENIG), Lieferzeit-Klasse und Bestückung zum Umschalten. Die Preise stehen als Tabelle (`fabCompare.ts`); jede Zeile nennt Quelle und Stand oder ist als „geschätzt“ gekennzeichnet. Belegt sind die Fertigungsgrenzen von JLCPCB, PCBWay und OSH Park (Seiten der Fertiger, 09.12.2026), die JLCPCB-Preise (wie bisher in der Preisschätzung) und die OSH-Park-Flächenpreise; die Preise von PCBWay und der Europa-Klasse, Versand, Aufschläge und Lieferzeiten sind geschätzte Spannen. Fertigungsgrenzen (Leiterbahn, Regelabstand, Bohrung, Ringbreite, Lagen, Größe, Dicke, 2 oz) werden gegen die Platine geprüft; Inkompatibilitäten erscheinen als Warnung. Zoll und Steuer nur als Text (geschätzt). Jede Zeile lässt sich mit eigenen Werten überschreiben (z. B. aus einem Angebot); sie stehen im Projekt. „Richtwert, ersetzt kein Angebot.“ KI-Werkzeug: `price_compare`. Test: tests/fabCompare.ts.
- **Datenblätter lokal lesen, mit Seitenzitaten:** Im Schritt Messen liest „Datenblätter“ ein PDF-Datenblatt ohne KI und ohne Internet (pdf.js, Apache-2.0): Absolute Maximum Ratings, empfohlene Betriebsbedingungen, Pinbeschreibung, Referenzspannung, Ein-/Ausgangsspannung, Ruhestrom und Schaltfrequenz – jeder Wert mit Seite, Zitat und Lesung (hoch/mittel/niedrig), immer als „automatisch gelesen – bitte prüfen“. Volltextsuche (deutsch/englisch), Seitenansicht und Markdown-Export für das eigene Wiki. Im Projekt steht nur der Auszug mit Dateiname und Prüfsumme. Die Absolute-Maximum-Spannungen gehen in die Entwurfsprüfung ein (Warnung ab 80 % als Faustregel), die Referenzspannung ersetzt in der Inbetriebnahme-Checkliste den Tabellenwert. KI-Werkzeuge: `datasheet_import`, `datasheet_search`, `datasheet_list`.
- **Prüfungen mit Sollwert und Warnungen freigeben:** Im Schritt Messen listet „Prüfungen“ Soll/Ist-Prüfungen – Spannung, Strom oder Leistung an einem Netz, Pin oder Bauteil, mit Sollwert ± Toleranz (absolut oder Prozent) oder Grenzen. Der Ist-Wert kommt aus der Schaltungssimulation (Mittel über das letzte Viertel; Leistung sonst aus Strom & Wärme, fehlt beides steht „unbekannt“ mit Grund). Jede Prüfung zeigt ✓/✗, den Ist-Wert und den Abstand zur Grenze, rechnet nach jeder Änderung entprellt im Hintergrund neu und steht im Projekt (alte Projekte laden unverändert). „Aus der Inbetriebnahme-Checkliste übernehmen“ legt Prüfungen für alle Sollspannungen mit Toleranzband an. Eine nicht erfüllte Prüfung erscheint in der Bestellampel als Warnung. Jede Warnung in Prüfung, Regelprüfung, Schaltplanprüfung und Bestellampel lässt sich mit „Freigeben …“ und Pflichtbegründung bewusst hinnehmen; Fehler nie. Die Freigabe hängt an Art und Objekten (sonst an der Position, Toleranz 1 mm), überlebt Verschieben und Neuprüfung, wird bei Wegfall als verwaist angezeigt und lässt sich per „Rückgängig“ zurücknehmen. Freigegebene Warnungen zählen nicht mehr gegen „bestellfertig“, bleiben grau mit Begründung sichtbar und stehen im Exportbericht. Ergebnisse von Strom & Wärme und EMV heißen nach einer Änderung einheitlich „veraltet“ statt „fehlt noch“. MCP: `list_checks`, `set_check`, `accept_warning`; `run_checks` berücksichtigt Freigaben und Prüfungen, `export_fab` legt Freigaben.md bei. Tests: tests/checks.ts, tests/waivers.ts.
- **Inbetriebnahme-Checkliste:** Im Schritt Messen schaltet „Inbetriebnahme“ auf eine Schritt-für-Schritt-Liste für das erste Einschalten der bestückten Platine – je Schritt was tun, wo messen (Prüfpunkt, Kondensator- oder Bauteilpin wie „C12 Pin 1“ gegen „C12 Pin 2 (GND)“), Sollwert mit Toleranz und Herkunft und was bei Abweichung zu tun ist. 1. Sichtprüfung: Polung jeder Diode, LED, jedes Elkos und Tantals (Kathode bzw. Plus mit Netz; aus Pinnamen, Masseseite, Netzspannung oder Footprint-Konvention – Letzteres als geschätzt), Pin 1 jedes Bausteins und Steckers mit Lage, Lötbrücken bei Raster ≤ 0,65 mm und verdecktem Pad, nicht bestückte Teile. 2. Widerstand jedes Versorgungsnetzes gegen GND, mit dem Höchstwert, den allein die Widerstände der Platine ergeben (Richtwert). 3. Labornetzteil: Einspeisung, Spannung und Strombegrenzung mit Herleitung – Strom der Gleichspannungssimulation und Summe der Verbraucher aus Strom & Wärme (I = P / U, über die Regler bis zur Einspeisung getragen, Schaltregler über den Wirkungsgrad), Begrenzung 2 × erwarteter Strom, mindestens 50 mA (Richtwert), höchstens der Netzstrom der Netzklasse. 4. Spannungen Regler für Regler in Versorgungsreihenfolge: einstellbare Regler über ihren Teiler an FB bzw. ADJ mit der Bezugsspannung aus dem Datenblatt (LM317, AMS1117-ADJ, TPS54360, TLV62568/9, MP1584, LM2596-ADJ, MT3608), Festspannungsregler, Netzname (± 5 % Richtwert), USB-VBUS 4,75–5,25 V (USB 2.0 Spec), dazu der Wert der Simulation. 5. Wärmeprüfung der Bauteile mit der höchsten erwarteten Verlustleistung (Wärmesimulation oder P · RθJA). 6. Funktion je Schnittstelle: USB (VBUS, Rd an CC1/CC2, Anmeldung am PC), Programmierschnittstellen SWD/JTAG/UART/USB am Controller (aus den Netznamen), Taster mit Pegeln, LEDs als Betriebsanzeige oder gesteuert, übrige Stecker – ohne Annahmen über die Firmware. Je Schritt ✓ / ! / – und ein eigener Messwert; der Stand wird im Projekt gespeichert. Ein Klick auf einen Messort zeigt ihn in der Ansicht. Ausgabe als Markdown mit Kästchen, zum Drucken und als A4-PDF mit Spalte „Ist“. Auch als MCP-Werkzeug `bringup_checklist`. Beim 2-Lagen-Projekt mit KL30-Bolzen ergibt sich +5V = 4,98 V aus dem Teiler an U6 (TPS54360) und +3V3 = 3,32 V aus dem Teiler an U7 (TLV62569), Reihenfolge KL30 → V_IN_LOGIK → +5V → +3V3; die Eingangsspannung am Bolzen steht nicht im Projekt und ist daher selbst festzulegen.
- **Schneller verlegen – Rechenkerne in Rust:** Wegsuche (A*) und Kupferanalyse des Autorouters laufen jetzt als Rust-Kerne (WebAssembly). Vor jeder Suche prüft BoardLab, ob Start und Ziel überhaupt zusammenhängen (eingeschlossene Pads kosten Millisekunden statt einer Suche über die ganze Platine), und die offenen Verbindungen eines Netzes werden nur noch aus dessen Kupfer bestimmt statt aus der ganzen Platine. Auch das Sperrraster, das der Router für jedes Netz neu aufbaut, entsteht jetzt im Rust-Kern – direkt im Speicher der Wegsuche, ohne Umkopieren (gut doppelt so schnell). Ergebnis bitgenau wie bisher (Vergleichstest). Komplett verlegen: 4-Lagen-Platine mit 114 Bauteilen 12,1 s → 3,7 s, 4-Lagen-Platine mit 135 Bauteilen 31,8 s → 8,4 s. Kupferflächen füllen merkt sich die letzten Füllungen: Eine Fläche, deren Umgebung sich nicht geändert hat (z. B. alle Flächen der anderen Lagen nach dem Verlegen einer Bahn oben), wird nicht neu gerechnet, und Inseln werden nur noch gegen Kupfer in ihrer Nähe geprüft – gleiche Füllung, bei 12 Flächen 0,6 s → 0,5 s beim ersten Füllen, nach einer Änderung oben 0,3 s, unverändert unter 0,01 s. Fehlt das Modul, rechnet BoardLab wie bisher in TypeScript.
- **Strom & Wärme schneller – Löser in Rust:** Die Zeitschritte der Wärmesimulation und der Gleichungslöser der Stromverteilung laufen jetzt ebenfalls im Rust-Kern. Gewonnen wird über das Speicherlayout (mehrere Zeilen bzw. Spalten gemeinsam, zwei Werte je SIMD-Register, weniger Durchläufe über den Speicher), nicht über eine andere Rechnung: Temperaturen, Ströme, Zwischenbilder und Fortschrittsanzeige sind bitgenau dieselben wie in TypeScript (Vergleichstest). Wärmesimulation (80 Bilder + stationär): 2-Lagen-Platine mit 114 Bauteilen 2,7 s → 0,65 s, 4-Lagen-Platine mit 135 Bauteilen 2,7 s → 0,57 s; Stromverteilung im größten Versorgungsnetz der 2-Lagen-Platine 1,4 s → 0,74 s. Fehlt das Modul, rechnet BoardLab wie bisher in TypeScript.
- **Echte 3D-Modelle für EasyEDA-Projekte:** In der Ansicht lädt „Echte Modelle von EasyEDA laden“ zu jedem Bauteil mit LCSC-Nummer das 3D-Modell aus der EasyEDA-Bibliothek (Internet nötig, einmal geladene Modelle bleiben zwischengespeichert). Das Modell wird nur übernommen, wenn die Pads des Bibliotheks-Footprints zum Bauteil passen – auch um 90° gedreht –, und über die Padmitte ausgerichtet. Die Zuordnung wird im Projekt gespeichert. Die Modellkennungen aus EasyEDA Pro selbst kennt der Modellserver nicht, daher der Weg über die LCSC-Nummer.
- **Verlustleistung automatisch vorbelegt:** Die Bauteilliste im Schritt Strom & Wärme ist aus der Schaltung gefüllt und je Zeile nach Herkunft gekennzeichnet – Simulation (falls gelaufen), berechnet oder typisch, alles als geschätzt markiert. Gerechnet wird Linearregler (Uein − Uaus) · I, Schaltregler/Netzteil Paus · (1/η − 1), Widerstand U²/R bei bekannten Spannungen sonst I²·R, LED und Diode Uf · I, MOSFET I² · Rds(on) (heiß, × 1,5). Spannungen kommen aus der Spannungsverfolgung, Ströme aus den Stromvorgaben je Netz in den Regeln; der LED-Strom aus dem Vorwiderstand. Wo Strom oder Spannung fehlen oder ein Bauteil an einem Stecker ohne Lastvorgabe hängt, bleibt der Wert „offen“ mit Grund. Ein eigener Eintrag gilt vor dem geschätzten und bleibt gespeichert; „auf berechnet zurücksetzen“ je Zeile oder für alle. Je Zeile umschaltbar zwischen W und A – BoardLab rechnet über Spannung, Widerstand oder Uf in W um und zeigt beides. Liegt ein Wert über der Grenze aus den Datenblattwerten (Ptot, Nennleistung des Widerstands, RθJA · (Tj,max − Tamb)), erscheint eine Warnung.
- **Strom & Wärme in einem Schritt:** Thermik und Strom sind zu einem Schritt „Strom & Wärme“ (Ströme, Verluste, Erwärmung) zusammengelegt; die Schritte danach rücken eine Nummer vor. Alte Sitzungen, Befehle und Hilfe-Verweise auf Thermik oder Strom landen dort in der passenden Ansicht. Eine Liste „Was fließt wo“ nimmt alles auf: je Bauteil W oder A, je Pin Quelle (V) oder Last (A). Eine Angabe speist beides – der Strom eines Bauteils wird Last in seinem Versorgungsnetz (bei Schaltreglern Eingangsstrom Uaus · I / (η · Uein)), seine Leistung geht in die Wärmerechnung; Ströme aus P/U oder typischen Werten sind als „geschätzt“ markiert. Ein Pad in der Ansicht anklicken öffnet dieselbe Auswahl (Quelle V / Last A / Bauteil-Leistung W oder A / offen). Gerechnet werden alle Netze mit Quelle und Last auf einmal, die Kupferwärme (I²R) fließt standardmäßig in die Wärme ein. Umschalter Ströme / Wärme / Beides; Bahnen je Netz nach A/mm², A oder Spannungsabfall gefärbt, mit Legende; Lagenwahl einschließlich Innenlagen. Mit der Maus über einer Bahn: Netz, Strom, Stromdichte, Breite und IPC-2221-Belastbarkeit bei 10 K samt geschätzter Erwärmung; ein Klick hebt das Netz hervor. Die Tabelle zeigt je Netz Strom, größten Abfall und Kupferverlust sowie die am stärksten belasteten Bahnen. Gespeicherte Projekte bleiben lesbar (Leistungen und Pinvorgaben im bisherigen Format).
- **Messen: Stecker als Schnittstelle, Expertenmodus je Pin:** Unter „Anschlüsse“ steht jeder Stecker als Schnittstelle mit seinen Pins nach Rolle – bei USB-C VBUS, CC1/CC2, D+/D−, SBU, GND und Schirm aus den Pad-Namen (auch kombinierte wie A4B9), bei Micro-USB und USB-A aus der Standardbelegung, sonst aus dem Netznamen oder dem Netz hinter Sicherung, Widerstand oder Baustein („über F2 an PWR_IN_RAW“). VBUS bekommt 5 V als Einspeisung (USB 2.0 Spec 7.2.1: 4,75–5,25 V), an CC wird das Rd von 5,1 kΩ gegen GND gesucht (USB Type-C Spec 4.11.1) und ein fehlendes gemeldet; D+/D− und SBU bleiben offen. Knopfzellen CR… bekommen 3,0 V (IEC 60086-1), Li-Ionen-Zellen 3,7 V (geschätzt). Ein Netz hinter einer Sicherung, deren Eingang schon versorgt wird, bekommt keine zweite Einspeisung mehr. Der Schalter „Expertenmodus: jeden Steckerpin einzeln“ stellt jeden Pin für sich ein: Spannungsquelle mit Innenwiderstand, Last in Ω oder als Konstantstrom in A (ab 0,5 V, darunter wie ein Widerstand – geschätzt), Rechtecksignal mit Pegeln, Frequenz und Tastgrad oder mit GND verbunden; je Pin „in Ansicht zeigen“. Eine Pin-Einstellung gilt vor der Netz-Vorgabe; widersprüchliche Vorgaben am selben Netz werden gewarnt. Gespeicherte Einstellungen ohne Pin-Angaben bleiben gültig.
- **JLC-Optimierer – Rüstgebühr sparen:** Unter der Stückliste schlägt BoardLab für jedes Extended-Teil gleichwertige Teile aus dem Basic- und Preferred-Sortiment von JLCPCB vor; ein Tausch spart die Rüstgebühr von 3 $ je Extended-Teil und Bestellung. Widerstände: gleicher Wert und gleiche Baugröße, Toleranz gleich oder enger, Leistung gleich oder höher. Keramikkondensatoren: Nennspannung mindestens wie bisher (unbekannt: Netzspannung × 1,5), Dielektrikum gleich oder besser (C0G vor X7R vor X5R), Y5V nie. Tantal, Spulen und Ferrite mit Gehäuse, Strom, Gleichstromwiderstand bzw. ESR. Halbleiter und ICs nur mit derselben Teilenummer im selben Gehäuse. „gleichwertig“ steht nur, wenn jedes Kriterium aus den JLCPCB-Daten belegt ist; fehlt eine Angabe oder weicht der Hersteller ab, heißt der Vorschlag „prüfen“. Je Vorschlag: bisher → neu, Begründung je Kriterium, Preisunterschied je Stück und Ersparnis für die gewählte Zahl Platinen samt wegfallender Gebühr, oben die Gesamtersparnis. **Tauschen** je Zeile bzw. **Alle gleichwertigen tauschen** setzt LCSC-Nummer, Hersteller-Teilenummer, Hersteller und JLC-Klasse in Schaltplan und Platine (ein Rückgängig-Schritt); „prüfen“-Vorschläge werden nie automatisch getauscht. Beim EasyEDA-Pro-Projekt mit 20 Extended-Teilen findet das Sortiment keinen gleichwertigen Ersatz (fast nur ICs und Spezialteile) und einen „prüfen“-Vorschlag: die TVS-Diode SMF6.0A desselben Typs von einem anderen Hersteller.
- **Inbetriebnahme: Aufwärtswandler TPS61088 und Umschalter TPS2121:** Der Ausgang eines TPS61088 kommt aus dem Rückkopplungsteiler am FB-Pin (VREF typ. 1,204 V laut Datenblatt, Toleranz als Richtwert gekennzeichnet) – auch hinter einer 0-Ω-Brücke, einer Sicherung oder einem Ferrit. Beim TPS2121 folgt der Ausgang der höheren Eingangsspannung (bzw. nach Priorität) abzüglich eines geschätzten Abfalls von 0,05 V (Quelle: Funktionsbeschreibung, Abfall geschätzt); Eingänge ohne bekannte Spannung werden in der Herkunft genannt. Ein Aufwärtswandler wird in der Versorgungsreihenfolge hinter seinem Eingang eingereiht, nicht davor. Beim Projekt ares bekommen damit 5V2_BOOST und V_MUX Sollwerte mit Herkunft statt nur den Netznamen bzw. gar keinen. Weicht der Netzname hinter dem Regler um mehr als 5 % vom Wert des Teilers ab, steht ein Hinweis in der Checkliste.
- **Prüfungen: erwarteter Ruhestrom aus der Checkliste:** „Aus der Inbetriebnahme-Checkliste übernehmen“ legt jetzt auch für den erwarteten Strom an der Einspeisung eine Prüfung an – als Obergrenze 2 × erwarteter Strom (Richtwert der Checkliste: ab Faktor 2 sofort ausschalten), ausdrücklich als geschätzt gekennzeichnet. Labornetzteil-Einstellung, Strombegrenzung, Temperaturen und Widerstände bleiben draußen: dafür gibt es keine belegte Toleranz bzw. keine Größe bei den Prüfungen.

### Geändert
- **Platinenansichten auch im hellen Design hell:** Layout, Schaltplan, Skizze, 3D, Bauteilvorschau (Symbol, Footprint) und Datenblattvorschau folgen jetzt Hell/Dunkel (auch bei „System“, ohne Neuladen beim Umschalten). Die Canvas-Farben (Hintergrund, Raster, Lagenfarben, Pads, Vias, Druck, Umriss, Auswahl, Luftlinien, Beschriftungen, Schaltplan) kommen aus einer Palette (`palette.ts`); Dunkel ist unverändert (Bildvergleich der Demo-Platine in allen Schritten: bis auf Rauschen des 3D-Renderers pixelgleich). In Hell sind Hintergrund, Platinenfläche, Bestückungsdruck, Hervorhebungen (statt Weiß fast Schwarz), Luftlinien und Beschriftungen für hellen Grund abgedunkelt; Kupfer in den Lagenfarben, Lötstopplack und 3D-Bauteile bleiben farbtreu. Kontrastwerte sind Richtwerte nach Augenmaß, nicht gemessen. Die 3D-Beleuchtung bleibt unverändert, nur der Hintergrund wird hell. Das Hilfebild der Stückliste mit Preisen ist neu aufgenommen (der Aufnahmeschritt in tools/help-shots.cjs nutzt jetzt den JLC-Optimierer).
- **Neues Designsystem, Hell und Dunkel:** Alle Farben, Abstände, Radien, Schatten und Schriftgrößen stehen jetzt als Variablen an einer Stelle (`styles.css`); Knöpfe (primär, sekundär, gefährlich, nur Symbol), Eingaben, Segmente, Karten, Status-Marken, Tabellen und Aufklappbereiche sehen überall gleich aus. Ruhigeres dunkles Design mit besserem Kontrast (WCAG AA), dazu ein helles Design. Das Sonnen-/Mondsymbol oben rechts wechselt zwischen System (Vorgabe, folgt dem Betriebssystem), Hell und Dunkel; die Wahl steht auch in der Befehlspalette. Tastaturfokus ist jetzt überall sichtbar, und bei „Animationen reduzieren“ im Betriebssystem laufen keine Übergänge mehr.
- **Orientierung:** Jeder Schritt in der Schrittleiste zeigt einen Statuspunkt (grün in Ordnung, gelb Warnung, rot Fehler, Ring noch offen, z. B. „Noch nicht gerechnet“) aus denselben Prüfungen wie der Schritt Prüfung; der Tooltip nennt den Grund. Die Kopfleiste hat Symbole, ist nach Datei, Werkzeug und Ansicht gegliedert und bekommt ein sichtbares Suchfeld für die Befehlspalette (Strg+K, mit Tastenhinweisen unten). Kurze Rückmeldungen am Fensterrand („Gespeichert“, „Design: Hell“, „Demo-Platine geladen“). Die Startseite zeigt die wichtigsten Tastenkürzel.
- **Fenstergrößen:** Von 375 Pixel Breite (Web-Vorschau) bis 2560 Pixel. Die rechte Seitenleiste lässt sich mit dem Symbol oben rechts oder Strg+B ein- und ausblenden und klappt in schmalen Fenstern von selbst zu und legt sich dann über die Arbeitsfläche; die Schrittleiste wird unter 1180 Pixel von selbst schmal. Die Werkzeugleiste über Schaltplan und Layout bricht bei wenig Platz um, statt Knöpfe abzuschneiden; Reiter wie im Schritt Messen brechen ebenfalls um. Die Stückliste in der Seitenleiste läuft nicht mehr über.
- **Kleine Texte und Fehler:** Die Bestellampel schreibt „0 Sperren, 1 Punkt zum Ansehen“ statt „Sperre(n)“ und „Punkt(e)“; die beiden Verweise „Freigeben …“ und „In der Tabelle eintragen“ standen ohne Abstand nebeneinander. Die Hilfe beschreibt die Statuspunkte, Hell/Dunkel und Strg+B.
- **Teilevorschläge nur noch im JLC-Optimierer:** Die ältere Suche „Günstigere Teile“ in der Bestellampel ist im Optimierer aufgegangen (Abschnitt „Rüstgebühr sparen und günstigere Teile“ unter der Stückliste); es gibt jetzt eine Antwort mit denselben strengen Kriterien (Wert, Baugröße, Toleranz, Leistung, Spannung, Dielektrikum, Strom …). Neu im Optimierer: Nummernvorschlag für SMD-Widerstände und -Kondensatoren ohne LCSC-Nummer (immer „prüfen“, Spannung aus dem Wert wie „10µF/16V“ wird eingehalten; „Alle fehlenden Nummern eintragen“) und gleichwertige, deutlich günstigere Teile ohne Klassenwechsel (mindestens 0,10 $ und 10 % der Position; Basic wird nie durch Preferred ersetzt – eigene Schwelle gegen Rauschen, kein JLC-Wert). Der Tausch setzt außer der LCSC-Nummer jetzt auch Teilenummer, Hersteller und Klasse. Die Wert-Parser (`parseOhms`, `parseFarads`) wohnen in `passiveValues.ts`.
- **Inbetriebnahme: Sollwert hinter dem Regler:** Ein benanntes Netz hinter einer 0-Ω-Brücke, Sicherung oder einem Ferrit am Reglerausgang (z. B. 3V3_SYS hinter dem Teiler-Regler) zeigt den Wert aus dem Regler (Netzname bleibt in der Herkunft) statt nur den Wert aus dem Netznamen.

### Behoben
- **Prüfungen bearbeiten: falsche Herkunft:** Beim Speichern einer bearbeiteten Prüfung blieb der Verweis auf den Checklistenschritt immer erhalten, die Kennzeichnung „geschätzt“ ging immer verloren. Jetzt bleiben beide nur, wenn Größe, Ziel und Band unverändert sind; sonst entfallen sie samt dem Quelltext der Checkliste (ein selbst geschriebener bleibt).
- **Spannungsverfolgung: VBUS an kombinierten USB-C-Pads:** Pads wie „A4B9“ (VBUS beider Seiten in einem Pad) werden jetzt als VBUS erkannt; bisher bekam das Netz dahinter keine 5 V.
- **Messen: Dioden in EasyEDA-Projekten verpolt, Schutzdioden simuliert:** Bei EasyEDA-Projekten galt Pad 1 als Anode; in der LCSC-Bibliothek ist Pad 1 die Kathode (wie bei KiCad und in der Spannungsverfolgung). TVS- und ESD-Schutzdioden (SMF…, SMAJ…, PESD… usw.) werden nicht mehr als Gleichrichter gerechnet – sie leiten im Normalbetrieb nicht. Mit 5 V an VBUS zeigte die Simulation im EasyEDA-Projekt mit USB-C-Eingang sonst rund 150 W in Sicherung und TVS-Diode.
- **Stückliste: nicht alle Preise erkannt:** Teile, die weder im JLC-Sortiment noch in der Preistabelle stehen (typisch: Extended-Teile), blieben ohne Preis, bis man „bei LCSC online abfragen“ klickte – und einige auch danach, weil der LCSC-Katalog sie nicht liefert und sie dann sogar als „unbekannt bei LCSC“ galten. Jetzt fragt die Stückliste beim Öffnen selbst: zuerst JLCPCB (JLC-Staffel, Lager, Klasse), gebündelt und Nummer für Nummer mit Pause, eine Woche zwischengespeichert; LCSC nur noch für den Rest. Ein Teil, das JLCPCB führt, gilt nie als unbekannt. Bleibt eine Position ohne Preis, steht der Grund in der Zeile. Ohne JLC-Sortiment gilt die Klasse aus dem Import („JLCPCB Part Class“ von EasyEDA) statt „unbekannt“. Beim EasyEDA-Pro-Projekt mit 135 Bauteilen: vorher 25 von 45 Positionen mit Preis, jetzt 45 von 45.
- **EasyEDA-Import: nicht bestückte Teile:** Was in EasyEDA am Bauteil mit „Add into BOM: no“ aus der Stückliste genommen ist, gilt jetzt als nicht bestückt – es fehlt in Stückliste, Bestückungsdaten und in der 3D-Ansicht der fertigen Platine (nur Pads und Bohrungen bleiben). Bisher wurde nur die Angabe am Bauteiltyp gelesen.
- **EasyEDA-Import: 3D-Körper:** Kleine Gehäuse wie SOT-23 saßen schief über den Pads (ungleich lange Beine) oder wurden als QFN ohne Beine gezeigt, weil die EasyEDA-Kontur die Pin-1-Markierung enthält. Jetzt gelten die Maße aus dem Footprint-Namen, mittig über den Pads. WiFi-Module erscheinen als Modul mit Abschirmblech, Tantal-Gehäuse (CASE-A…E) als Tantal, USB-Buchsen nicht mehr 7 mm hoch. Auf dem Bauteil steht die Teilenummer statt der chinesischen LCSC-Beschreibung.
- **Lokale KI einrichten:** Der rund 2 GB große Ollama-Installer wird nach einem Verbindungsabbruch fortgesetzt statt neu begonnen, und am Ende wird die Größe geprüft. Die Signaturprüfung darf jetzt bis zu 10 Minuten dauern (Windows und der Virenscanner lesen dafür die ganze Datei); vorher brach sie nach 15 Sekunden ab und meldete fälschlich „nicht signiert“. Scheitert die automatische Installation, zeigt BoardLab den Weg über ollama.com/download – ein von Hand installiertes Ollama wird erkannt.
- **Update-Suche:** bleibt nicht mehr endlos bei „Suche nach Updates …“ stehen, wenn der Zugangsschlüssel nicht gelesen werden kann.

## 0.7.0

Weniger Warten, sichereres Speichern, ehrlichere Entwürfe.

### Neu
- **EasyEDA-Pro-Ordnerprojekte (`.eprj3`):** BoardLab öffnet die `.eprj3` direkt aus dem Projektordner und liest die Platine aus dem Unterordner `pcb` (`.epcb2`). Einzelne `.epcb2`-Dateien und der ganze Projektordner als Zip lassen sich ebenfalls öffnen. Der Schaltplan wird – wie bei `.epro2` – noch nicht übernommen.
- **Verlegen im Hintergrund:** „Alle Netze verlegen“, „verlegen“ je Netz und „Lagen übernehmen + neu verlegen“ rechnen jetzt im Hintergrund; die Oberfläche friert nicht mehr ein. Ein Fenster zeigt Schritt, Netz, Durchgang und den bisher besten Durchgang. **Abbrechen** (auch Esc) lässt die Platine unverändert. **Stoppen und behalten** übernimmt den besten Zwischenstand, sobald es einen gibt. Die Platine ist während der Rechnung gesperrt; Hilfe, Befehlspalette, Rechner und Assistent bleiben bedienbar. Wer das Layout verlässt, bricht die Rechnung ab – die Platine bleibt unverändert, eine Meldung weist darauf hin. Gemessen: Demo-Platine ohne Bahnen, 23 Netze, 2 Durchgänge, 3,3 s, danach keine Regelverletzung.
- **Strg+S speichert direkt:** Ein geöffnetes oder einmal gespeichertes `.boardlab`-Projekt wird ohne Dialog in seine Datei geschrieben. Der Tooltip am Speichern-Knopf zeigt, wohin. **Speichern unter …** (Strg+Umschalt+S, in der Kopfzeile und in der Seitenleiste von Schaltplan und Layout) wählt einen neuen Ort; danach speichert Strg+S dorthin.
- **Sicher auch auf langsamen Laufwerken:** Geschrieben wird wie bisher erst in eine Zwischendatei, jetzt zusätzlich auf den Datenträger gezwungen und dann getauscht. Bricht Netz oder Strom mittendrin ab, bleibt die alte Datei heil; liegengebliebene Zwischendateien räumt das nächste Speichern weg. Dauert das Schreiben, steht neben dem Knopf „Speichert …“; ein weiteres Strg+S wird vorgemerkt und danach nachgeholt. Hängt das Laufwerk, sichert „Speichern unter …“ sofort an einen anderen Ort.
- **Sperrdatei für Netzlaufwerke:** Neben einem geöffneten Projekt liegt eine kleine `.~<Dateiname>.lock` mit Rechner, Benutzer und Zeit; sie wird beim Speichern und stündlich aufgefrischt und beim Schließen entfernt. Ist dasselbe Projekt schon auf einem anderen Rechner offen, erscheint ein Hinweis. Strg+S fragt dann nach, „Speichern unter …“ schlägt den bisherigen Namen mit „(Kopie)“ vor und fragt, bevor es eine anderswo geöffnete Datei überschreibt. Eine fremde Sperre wird nie gelöscht. Liegengebliebene Sperren übernimmt BoardLab auf demselben Rechner sofort, von anderen Rechnern nach 24 Stunden ohne Lebenszeichen.
- **Assistent und Dateibezug:** Ersetzt der Assistent das Projekt durch ein neues, gehört die bisherige Datei nicht mehr dazu – Strg+S fragt dann nach dem Ort, statt die alte Datei zu überschreiben. Strg+Z zurück zum alten Projekt stellt auch den Dateibezug wieder her.
- **Projektformat mit Versionierung:** Projektdateien tragen die App-Version mit (Feld `app`), und das Laden kann ältere Formate Schritt für Schritt umstellen. Dateien aus einer neueren BoardLab-Version und beschädigte Dateien melden einen verständlichen deutschen Fehler.

### Gehäuse zum Drucken
- **Neuer Schritt „Gehäuse"** nach „Ansicht": Unterschale und Deckel werden aus Umriss (auch rund oder frei geformt), Befestigungslöchern und Bauteilhöhen abgeleitet. Links die Merkmale, in der Mitte das Gehäuse geschlossen, offen oder durchsichtig mit Platine, rechts Einstellungen, Prüfungen und Stückliste. Gerechnet wird im Hintergrund mit einem echten Volumenmodell (manifold-3d, Apache-2.0); die Demo-Platine braucht rund 0,2 s.
- **Startwerte mit Herkunft:** Wand 2,25 mm (5 Linien à 0,45 mm), Boden und Deckel 2 mm, 0,5 mm Spiel. Gewindeeinsätze aus der Maßtabelle von CNC Kitchen (M2, M2,5, M3, M3 kurz); Ruthex-Bohrungen, Tasche, Fase und Bodenstärke sind als Startwert markiert. Schraubenköpfe nach ISO 4762, Durchgangslöcher nach ISO 273, Schraubenlänge aus Normlängen; gewindeformende Schrauben mit Kernloch 0,8 × d als Alternative.
- **Deckel** verschraubt (Säulen in den Ecken, Senkung für den Kopf) oder mit Schnapphaken, beide mit Falz und ohne Stützmaterial druckbar.
- **Öffnungen automatisch:** USB, Hohlbuchse, RJ45, Karten, Klemmen und Stecker an der Kante; Stiftleisten, LEDs (Lichtloch oder Lichtleiter) und Taster (Durchbruch oder Tastenkappe) im Deckel. Jede Öffnung einzeln schaltbar, mit eigener Beschriftung und eigenem Spiel; verschobene Bauteile nehmen ihre Öffnung mit.
- **Merkmale:** Lüftungsschlitze (Vorschlag über warmen Bauteilen), Lüfter-Ausschnitt 25/30/40 mm, Strichschrift erhaben, vertieft oder als Einlage für Mehrfarbdruck, Gummifuß-Mulden, Wandlaschen, Clip für Hutschiene TS 35, Zugentlastung an Klemmen.
- **STEP-Anbauteile** auf eine Gehäusefläche setzen (Fläche anklicken, verschieben, in 90°-Schritten drehen), vereinigt oder als eigenes Teil, mit Kollisionsprüfung. **Eigenes Gehäuse als STEP** über die Platine legen: Bauteile, die es schneiden, werden rot markiert.
- **Prüfungen:** dichter Körper, Abstand der Bauteile zu Wand, Deckel und Domen, Sitz und Halt der Platine, Mindestwand, grobe Druckbarkeit in Drucklage, Platinenloch ↔ Schraube, Kopf und Dom frei von Bauteilen und Kupfer, Schraubenlänge, Stecker ohne Öffnung. Was sich nicht prüfen lässt, steht als „nicht geprüft" da statt als Fehler.
- **Ausgabe:** 3MF mit allen Teilen (Namen, Farben, Drucklage, auf der Druckplatte verteilt), STL je Teil und ein **Passstück** (Dom, Einsatzbohrung, Ausschnitt des ersten Steckers) zum Ausprobieren am eigenen Drucker. Die Stückliste nennt Schrauben, Einsätze, Füße und das geschätzte Filamentgewicht.
- Die Einstellungen werden im Projekt gespeichert; ältere Projektdateien laden unverändert.
- **Wärme im Gehäuse:** neues Merkmal mit einfachem, nachvollziehbarem Wärmenetz (kein CFD): Bauteil → Platine (die vorhandene Platinen-Thermik, mit der Innenluft als Umgebung) → Innenluft → Wand (Wärmeleitung durch den Kunststoff, Wandstärke aus dem Gehäuse) → Umgebung (freie Konvektion je Fläche und Lage, Strahlung mit ε = 0,9); dazu Strahlung der Platine an Deckel und Boden, Leitung über die Dome und ein direkter Weg Bauteil → Wand bei kleinem Luftspalt. Gerechnet im Hintergrund, die Demo braucht rund 0,4 s.
- **Ergebnis:** Satz wie „Mit Deckel und ohne Öffnungen erreicht die Innenluft 64 °C; PETG wird ab ca. 68 °C weich", Temperatur jedes warmen Bauteils mit seiner Grenze (Datenblatt/Bauteilbibliothek oder Schätzwert der Bauform, Quelle steht dabei), Wand-, Deckel- und Domtemperaturen, Vergleich **geschlossen / mit Schlitzen / mit Lüfter** und eine Wärmekarte auf Platine und Gehäuse im 3D-Bild.
- **Material mit Quelle:** PLA, PETG, ABS, ASA und neu PC mit Wärmeleitfähigkeit (Messwerte gedruckter Proben bzw. Datenblatt; ASA als Schätzung gekennzeichnet), Glasübergang und HDT bei 0,45 MPa aus Herstellerdatenblättern. Warnung, wenn Wand, Deckel oder Dom näher als 15 K (einstellbar) an die Erweichung kommen. Wandfüllung einstellbar, Standard massiv.
- **Lüftung:** Durchsatz der Schlitze über den Kamineffekt (wirksame Fläche aus Zu- und Abluft, Höhenunterschied, ΔT, Ausflusszahl 0,6 als Annahme). Lüfter 25/30/40/**50/60 mm** mit Richtung, Spannung und Drehzahlklasse: Kennlinie aus einer Tabelle mit je einem belegten Lüfter pro Baugröße (Noctua-Datenblätter, Sunon-Händlerangaben), andere Klassen über die Ähnlichkeitsgesetze geschätzt, mit Datenblatt eigene Werte; Arbeitspunkt gegen den Widerstand der Öffnungen. Warnungen bei Kurzschluss-Strömung, Lüfter ohne Zu-/Abluft und zu kleinen Öffnungen.
- **Vorschläge:** wie viel Öffnungsfläche (in Schlitzen 1,6 × 14 mm) für ein einstellbares Ziel der Innenluft nötig ist, welcher Lüfter reicht und wo Schlitze am meisten bringen. Umgebung 25 °C oder „Schaltschrank" 40 °C, Betriebsfall Volllast oder typisch – fehlende Leistungen werden erfragt, nicht geraten. Alle Annahmen stehen aufklappbar in der Tafel.
- Gehäuse-Rechnung in der gebauten Desktop-App geprüft: Worker und `manifold.wasm` laden (der Build-Hinweis „node:module externalized" betrifft nur den Node-Zweig von manifold-3d, der im Fenster nicht läuft).

### Entwurf: mehr Controller, echte Leistungsausgänge
- **Sieben Controller statt einem:** ESP32-S3, ESP32-C3 (WROOM-02), ESP32 (WROOM-32E), ESP8266 (ESP-12F), Raspberry Pi Pico und Pico W als Steckmodul sowie ATmega328P (3,3 V, 8 MHz). Jeder mit Boot-, Reset- und Strapping-Beschaltung, Programmierweg (USB im Chip, UART-Stiftleiste oder ISP) und einer Pin-Tabelle nach Fähigkeiten (PWM, ADC, nur Eingang, Strapping). Symbole und Footprints stammen aus der KiCad-Bibliothek und liegen in der Grundbibliothek, gebaut werden kann also auch ohne volle Bibliothek. Was ein Controller nicht kann (CAN am ESP8266, WLAN am Pico/ATmega, zu wenige freie Pins), meldet der Entwurf mit Grund.
- **Controller wählbar, eigene Antworten zählen:** Der Controller steht im Auftrag oder wird erfragt. Freie Antworten wie „esp 8266“ oder „Pico“ werden gelesen; versteht der Entwurf eine Antwort nicht, sagt er das und fragt noch einmal, statt still weiterzumachen. Das Sprachmodell bekommt über das neue Werkzeug `list_capabilities` die echte Liste der Controller und Bausteine.
- **Plus schalten (High-Side) und PWM:** „gemeinsame Masse“, „Plus schalten“, „P-Kanal“, „Dimmer“ und „PWM“ werden verstanden. Bis 3 A je Kanal gibt es wie bisher den N-MOSFET gegen Masse, darüber bzw. für High-Side den P-MOSFET SUD50P04-08 mit Gate-Treiber (PWM) oder NPN-Pegelwandler. Strom pro Kanal, Leit- und Schaltverluste und Erwärmung werden gerechnet und im Entscheidungstext begründet; die Freilaufdiode kommt nur bei induktiver oder unbekannter Last.
- **Leistungsteil an der Kante:** Erkennt der Entwurf hohe Ströme, stehen Schalter und Klemmen als eigene Zone an einer Platinenkante, Schiene und Ausgänge werden Kupferflächen mit Regelabstand statt überlappender Bahnen; bei Bedarf wird 70 µm Kupfer gewählt. Nach dem Bau wird die freie Kupferbreite jedes Strompfads (auch der Masse-Rückweg) nachgemessen. Beispiel 4 × 6 A an 12 V mit Plus schalten: 0 offene Verbindungen, 0 Regelverstöße, „bestellfertig“.
- **Woher kommt welche Spannung:** Jeder Plan hat einen Versorgungsbaum (Quelle → Schutz → Regler → Schienen → Verbraucher) im Dialog, im Bericht und in `plan_design`. Die Spannungsmessung rechnet ihren Teiler aus der echten Höchstspannung und der ADC-Grenze des gewählten Controllers. Wechselspannung („12 V AC“, Trafo) wird erkannt und erfragt, statt sie als Gleichspannung zu behandeln.
- **Bewerten ehrlich:** Die Phase zeigt z. B. „87 Punkte – Layout bestellfertig, Auftrag teilweise (3 von 4)“. Der Knopf „Neuer Auftrag“ erscheint nur noch einmal.

### Entwurf: ehrlich statt still
- **Anhalten statt still bauen:** Wünsche außerhalb des Baukastens – SD-Karte, Ethernet, Solar, E-Paper, Mikrocontroller, die es im Baukasten nicht gibt (STM32, Arduino-Steckmodule, ATtiny, RP2350 …), ein Raspberry Pi als Steuerung, Aufsteckplatinen (Shield, HAT), NE555 und Transistorstufen, LoRa, GPS, RFID/NFC – hält der Entwurf jetzt an, statt eine ESP32-Platine ohne sie zu bauen. Auch das Sprachmodell kann fehlende Punkte melden. Verneinungen („ohne SD-Karte“, „kein STM32, sondern ESP32“) schlagen nicht an.
- **Ohne das weiterbauen:** Neue Antwort auf so eine Meldung, bei mehreren Punkten auch **Ohne alle N Punkte weiterbauen**. Als „nicht umgesetzt“ bleibt nur stehen, was so weggelassen wurde; wer den Wunsch per Änderung zurücknimmt, bekommt wieder volle Abdeckung.
- **Auftrag abgedeckt: x von y** steht im Dialog, im Bericht und in den MCP-Ausgaben, mit der Liste, was umgesetzt ist und was nicht. Die Note heißt jetzt **Layout-Qualität**, denn sie bewertet nur das Layout. „Bestellfertig“ gibt es nur noch bei vollständig abgedecktem Auftrag, sonst z. B. „Layout bestellfertig, Auftrag nur teilweise umgesetzt (fehlt: SD-Karte)“.
- **Kein ESP32 mehr ungefragt:** Sagt das Sprachmodell „kein Mikrocontroller“, bleibt es dabei. Ohne Modell fragt der Assistent nach, statt still einen ESP32 einzusetzen. Funktionen, die nur das Modell erkannt hat, werden übernommen, wenn der Text einen Anhalt gibt, sonst erfragt.
- **Versorgungsplatinen ohne Controller:** „5-V-Regler von 12 V“, „Spannungsregler 5 V“ und Bereiche wie „12-24 V“ werden verstanden. Fehlt die Ausgangsspannung, fragt der Entwurf danach. Stehen 5 V im Auftrag, ohne dass klar ist, wozu, fragt er, ob die Platine eine 5-V-Versorgung bereitstellen soll.
- **Genauer gelesen:** „Lauflicht“ und „Blinklicht“ sind LEDs, keine Lastausgänge (ohne Zahl fragt der Entwurf nach der Anzahl); „Lichtsteuerung“ und „Beleuchtung schalten“ sind Lasten. „W-LAN“ und „Wireless LAN“ gelten als WLAN, nicht als Ethernet. Ein Arduino oder Raspberry Pi als Verbraucher („5 V für den Raspberry Pi“) ist kein Hindernis. Die Lagenzahl kommt nur noch aus dem Text, nicht aus einer Schätzung des Modells.
- **Dialog:** Nach einem fertigen Entwurf steht über dem unteren Feld „Änderung an diesem Entwurf“; für eine andere Platine gibt es den Knopf **Neuer Auftrag …**. Nach Abbruch oder Fehler startet **Auftrag erneut starten** denselben Auftrag noch einmal.
- **Härtetest Auftragsverständnis** (40 unbekannte Aufträge): zusammengeführt 256 → 258 von 260 Prüfpunkten; keiner der 40 Aufträge hält fälschlich an.

### Entwurfsprüfung: Bauteil-Physik
Neue Regeln in der Kategorie „Schaltung“. Sie melden nur, was sich aus Wert, Footprint, Feldern, Pin-Namen und Netzspannungen sicher ableiten lässt; jede nennt ihre Quelle, Schätzungen stehen als „Richtwert“ im Text.
- **MLCC unter Gleichspannung:** wirksame Kapazität von X5R/X7R/X6S/X7S/X7T in 0402–1210 ab 100 nF bei der anliegenden Spannung, nach einem an Murata- und AVX-Kennlinien angepassten Modell (Richtwert). Unter 50 % Warnung am Regler, sonst Hinweis, jeweils mit Wert für die nächstgrößere Bauform. Dielektrikum aus Wert, Feldern oder Teilenummer (Murata, Samsung, TDK); fehlt es, wird X5R angenommen und genannt.
- **Rückspeisung über Schutzdioden:** IC an einer schaltbaren Versorgung (Regler mit getriebenem EN, P-Kanal-High-Side-Schalter), dessen Pins ein dauerversorgter Baustein treibt oder ein Pull-up an die Dauerversorgung zieht – mit oberer Stromgrenze U/R.
- **Logikpegel:** Ausgang, dessen Versorgung unter VIH des Empfängers liegt (z. B. 3,3 V an 74HC bei 5 V), und Eingänge über VCC + 0,5 V. Nur für Empfänger mit Datenblattschwellen: 74HC/HCT/AHC/AHCT/LVC, CMOS 4000B, ATmega328P-Familie.
- **ESP32-ADC-Bereich:** Spannungsteiler an ADC-Pins von ESP32, -S3 und -C3 gegen den nutzbaren Bereich der höchsten Dämpfung (ESP-IDF: 2,45 / 3,1 / 2,5 V), mit Vorschlag für den unteren Widerstand.
- **Strapping beim Reset:** Pulls über einen Serienwiderstand (Gate-Vorwiderstand plus Ableitwiderstand) zählen mit; Pull-up und Pull-down am selben Pin werden als Teiler gegen 0,75/0,25 · VDD bewertet statt pauschal als Fehler.
- **0-Ω-Brücken und Widerstandslast:** Nennstrom der Brücke je Bauform und Verlustleistung U²/R bzw. I²·R gegen die Nennleistung (Yageo RC_L), Auslastung über 50 % als Richtwert-Warnung.
- **Schottky-Sperrstrom:** Schottky an hochohmigem MOSFET-Gate-Knoten (Warnung) oder mit der Kathode am Akku (Hinweis), Temperaturanstieg als Richtwert.
- **Tantal am Stecker:** MnO2-Tantal direkt hinter einer Buchse ohne Polymer-Kennung und mit mehr als 50 % der Nennspannung (KEMET, AVX).
- Hilfe: neues Thema „Bauteil-Physik“, ESP32-Thema ergänzt. Tests: `tests/physics.ts`.

### Verbessert
- **Regelprüfung rund 8× schneller:** Auf einer großen Altium-Platine sinkt die Prüfung von 820 auf etwa 100 ms, die Demo-Platine liegt bei 20 ms. Das Ergebnis ist dasselbe. Das Neu-Verlegen einer großen Platine dauert 17 statt 25 s.
- **Dialoge hängen am Fenster:** Solange „Öffnen“ oder „Speichern unter …“ offen ist, lässt sich BoardLab nicht nebenher bedienen – so kann währenddessen kein anderes Projekt geöffnet werden.
- **Code aufgeräumt:** Der Layout-Editor ist in 16 Dateien unter `src/renderer/src/layout/` aufgeteilt (Hauptdatei 142 → 58 KB), ohne Verhaltensänderung.

### Behoben
- **„Keine Rückmeldung“ beim Entwurf und im Assistenten:** Bauen, Verlegen, Bewerten und „Selbst verbessern“ rechnen jetzt in einem eigenen Thread. Das Fenster bleibt bedienbar (gemessen: Antwortzeit unter 100 ms statt bis zu 11 s), Abbrechen wirkt sofort.
- **Bauteil blinkte beim Öffnen von „Layout“ oder bei Klick daneben:** Das Layout zeigt eine alte Auswahl nicht mehr bei jedem Öffnen neu an, und ein Klick wählt ein Bauteil nur noch über Pads oder Körper – nicht mehr über die Antennen-Sperrfläche eines Funkmoduls, die über die Platine hinausragt.
- **Gestapelte Pins der KiCad-9-Symbole** (z. B. mehrere GND-Pins auf einer Nummer) wurden als ein Pin gelesen; die Masse-Pads des ESP32-WROOM-32E blieben dadurch ohne Netz.
- **„BoardLab starten.bat“ baut neu, wenn die Quellen neuer sind** als der Build – vorher startete die App nach einem Update der Quellen mit altem Stand.
- **Gespeicherte Projekte ließen sich nicht wieder öffnen:** BoardLab schreibt `.boardlab`-Dateien mit UTF-8-Kennung (BOM) am Anfang, die Formaterkennung beim Öffnen übersah sie und meldete „Dieses Format wird noch nicht unterstützt“. Betroffen waren auch mit 0.6.0 gespeicherte Projekte; sie öffnen jetzt wieder. Das gilt ebenso für andere Dateien mit BOM.
- **Regler-Auftrag wurde ESP32-Platine:** „einfacher 5-V-Spannungsregler von 12 V“ ergab eine Platine mit 4,5–5,5 V Eingang, ESP32 und LED. Jetzt entsteht eine Reglerplatine ohne Controller mit Eingang 10,8–13,2 V und Ausgangsklemme.
- **Neuer Auftrag lief als Nachtrag:** Wer nach einem fertigen Entwurf eine andere Platine ins untere Feld schrieb, änderte damit versehentlich den alten Entwurf.
- **Fehlender 3,3-V-Regler:** Sagte das Modell „kein Controller“ und 5 V, und der ESP32 kam doch dazu, fehlte sein 3,3-V-Regler.

### Tests
- `npm test` startet jetzt **alle** rund 75 Testdateien, je in einem eigenen Prozess, 8 gleichzeitig und mit Zeitlimit; Tests, die das Internet brauchen, nur mit `--alle`. Die schnellen Kern-Tests gibt es weiter als `npm run test:kern`, Laufzeiten misst `npm run perf`.
- Vor jedem Release laufen Typprüfung und alle Tests; `npm run release` bricht bei einem Fehler ab.
- GitHub Actions führt Typprüfung und Tests bei jedem Push und Pull Request aus (`.github/workflows/tests.yml`).

## 0.6.0

### Neu
- **Beschriftung direkt bearbeiten:** Texte, Bezeichner (R1, U3 …) und Logos auf der Platine anklicken und ziehen, mit dem Eckgriff skalieren, mit R drehen (Umschalt+R: freier Winkel), mit W auf die andere Seite (gespiegelt), per Doppelklick umschreiben. Rechts Höhe, Strich, Winkel, Seite, Lage (Druck, Kupfer, Lötstopp frei), Ausrichtung und Sperre, auch für mehrere zugleich. **Bezeichner ordnen** setzt alle neben ihr Bauteil, ohne Pads zu überdecken.
- **Ecken runden wie in Fusion:** Ecke anklicken, „nur diese" oder „alle", Radius ins Maßfeld an der Ecke tippen oder am Griff ziehen, weitere Ecken dazuklicken, Strg+Klick wählt ab, Enter übernimmt.
- **Leiterbahnen frei ziehen:** Eine Bahn kann jetzt überall beginnen – im Freien, auf einem Pad oder einer Bahn ohne Netz. Sie bekommt ein eigenes Netz „Frei-1", „Frei-2" … (die Regelprüfung prüft sie sofort gegen alles andere Kupfer). Endet sie auf Kupfer mit Netz, übernimmt der ganze Zug dieses Netz; endet eine normale Bahn auf einer frei gezogenen, geht diese im Netz auf.
- **Genaue Koordinaten:** Bauteile, Vias, Texte und Logos per X/Y (und Drehung) setzen, Gewähltes um einen festen Weg verschieben; Nullpunkt wählbar (Platine links unten wie Fusion, links oben oder absolut).
- **Entwurf denkt mit:** Nach dem Klären der Anforderungen schlägt der Assistent passende Ergänzungen vor – Eingangsschutz (PTC + TVS), Busschutz für CAN/RS-485, Digitaleingänge mit Optokoppler, Spannungs-/Akkumessung, Betriebs-LED, Taster, Schmitt-Trigger-Eingang, Vorverstärker, SMA-Buchse – und Hinweise ohne fertigen Baustein (galvanische Trennung, TCXO, 16-Bit-ADC, Echtzeituhr, Prüfpunkte …). Jede mit Begründung, Nutzen, „wann weglassen“ und **Mehrkosten je Platine** aus den JLC-Preisen der Bauteile (Plan mit und ohne Ergänzung verglichen, inklusive Rüstgebühr für neue Extended-Teile). Anhaken, „Sonstiges“ frei dazuschreiben, übernehmen. Das Sprachmodell darf nur aus der Liste wählen; neue Bausteine sind gebaut, verdrahtet und geprüft.
- **Nachträge nach dem Ende:** Ist der Entwurf fertig, arbeitet ein Nachtrag („noch zwei Taster und ohne Relais“, „statt USB-C lieber 24 V“) die Änderung in den Entwurf ein und baut neu – ohne erneute Plan-Freigabe, mit Änderungsprotokoll, und er schlägt nur noch neue Ergänzungen vor. Auch im Chat: Klingt eine Nachricht nach Änderung, bietet der Assistent „In den Entwurf einarbeiten“ an.
- **Stückliste mit Preisen:** Je Position Stückpreis (mit der Staffel für die ganze Bestellung), Summe je Platine (Anzahl × Stückpreis) und Summe der Bestellung; oben Bauteile je Platine, Bestellung, Rüstgebühr und Gesamtsumme, Stückzahl wählbar. Preise aus der eingebauten JLC-Preistabelle, dem JLC-Sortiment der Bibliothek oder auf Knopfdruck von LCSC; Basic/Extended und zu wenig Lagerbestand sind markiert.
- MCP-Werkzeug `suggest_design` (Ergänzungen mit Kosten vorschlagen und übernehmen); `plan_design` liefert die Vorschläge mit.
- **Grundbibliothek mitgeliefert:** Ohne eingerichtete KiCad-Bibliothek arbeitet BoardLab jetzt mit einer kleinen Grundbibliothek (177 Symbole, 61 Footprints – alles, was Bausteine, „Neue Platine entwerfen", Prüfpunkte und Passermarken brauchen). Damit laufen Entwurf, Bausteine und Schaltplan direkt nach der Installation. Das Bibliotheksfenster zeigt an, wenn nur die Grundbibliothek aktiv ist, und bietet die Wahl der vollen Bibliothek an.

### Dokumentation
- README mit Schnellstart (Installer, Demo in fünf Minuten, Entwurf ohne KI), Stand und Grenzen, Aufbau des Codes als Tabelle, Anleitung für die volle Bauteilbibliothek, Voraussetzungen zum Bauen aus dem Quellcode sowie Entstehung und Lizenz. Planungsnotizen liegen jetzt unter `docs/entwicklung/`.
- Lizenz: Quellcode einsehbar, alle Rechte vorbehalten (`LICENSE`). Der Installer enthält die Lizenz und eine Liste der gebündelten Open-Source-Pakete mit ihren Lizenztexten (`THIRD-PARTY-NOTICES.txt`).

### Verbessert
- **Autonomer Entwurf, Härtetest mit 40 unbekannten Aufträgen:** bestellfertig 11 → 24 (mit Mitdenken und Masse-Fix), Ø 81,5 → 90,9 Punkte, Verständnis 236 → 256 von 260. Verneinungen („ohne Status-LED", „kein CAN"), Zahlwörter („ein Dutzend"), Korrekturen im Satz, Zusammensetzungen (Dosierpumpen, Türöffner) werden erkannt. Was der Baukasten noch nicht kann (230/400 V, Schrittmotoren, BLDC, Audio, Kamera, Display), meldet er, statt still etwas anderes zu bauen. Nachträge während des Laufs planen ab der Architektur neu. Bericht: [docs/HAERTETEST.md](docs/HAERTETEST.md).
- **Breite Strompfade:** Bei 4 Lagen bekommt ein Netz, das über 1 mm Bahn bräuchte, die zweite Innenlage als Fläche; Einschnürung nur noch am Pad; GND ohne Stromklasse (die Fläche trägt den Strom).

### Behoben
- **Masse-Inseln nach dem Verlegen:** Nach dem automatischen Verlegen blieb GND an einzelnen Pads offen (z. B. am EN-Kondensator des ESP32), weil das Verlegen Netze mit Massefläche übersprang, solange die Fläche vor dem Verlegen noch alles verband. Jetzt kommt bei neuen Entwürfen das Fanout zuerst, die Flächen werden vor der Schlussprüfung neu gefüllt, und eine abgeschnittene Insel bekommt ein Via zur Fläche der anderen Lage. Fertige Platinen bekommen dabei keine zusätzlichen Vias; erst wenn die Reparatur nicht reicht, wird für das Netz ein Fanout gesetzt. Mit den empfohlenen Ergänzungen ist der Entwurf jetzt schon in der ersten Runde ohne offene Masse.
- **LCSC-Nummern ergänzt (live bei LCSC geprüft):** CAN-/RS-485-Abschluss 120 Ω (C22787), 5-V-Schaltregler AP63205WU (C2071056) mit Spule 4,7 µH (C354606, wie im Datenblatt empfohlen, statt 6,8 µH mit zu knappem Sättigungsstrom), LDO AP2112K-3.3 (C51118), Schmitt-Trigger 74LVC1G14 (C7835), Quarz 8 MHz X32258MOB4SI (C2682775, CL 12 pF – die Lastkondensatoren sind jetzt passend 18 pF, C1647) und die Kondensatoren am Motortreiber (C23630, C57112). Die PTC-Sicherung bleibt bewusst ohne Nummer. Ein Test prüft jede Nummer gegen das JLC-Sortiment bzw. die LCSC-Daten (Gehäuse, Wert, Spannung, Spulenwert, Lager).
- **Nachträge verstehen mehr:** doppelte Verneinungen („keine LEDs entfernen", „vergiss die Relais nicht", „auf keinen Fall die LEDs und Relais entfernen"), „nicht X, sondern Y entfernen", „nicht alle LEDs weg, sondern nur 2", Begründungen mit „da …" („ohne Relais, da die LEDs reichen"), „keine Relais, nur Taster", gleiche Teile mit „auch" („2 Pumpen dazu, die Pumpen brauchen auch 1 A").
- **Freigabe im Entwurf:** „Ja, bitte bauen", „leg los", „Ja, das sieht gut aus", „Ja 👍" gelten als Freigabe und gehen nicht mehr als Änderungswunsch ans Sprachmodell; ein Wunsch nach dem Ja („Ja, Verpolschutz", „Ja, je 3 A") geht dagegen nicht mehr verloren.
- **Mitdenken bei Frequenzzählern:** „Frequenzzähler für Funkfernbedienungen 433 MHz", „Messung der Frequenz von Quarzen 25 MHz" schlagen wieder Vorteiler und SMA-Buchse vor; der Funk des Geräts selbst („Zähler für Bluetooth-Beacons"), ein CPU-Takt in der Aufzählung oder eine andere Messgröße („Messung der Sendeleistung von Funkgeräten") nicht. „ESP32 erzeugt das Schaltsignal" gilt nicht mehr als Signalgenerator.
- **Einschnürung am Pad als Breitenfehler gemeldet:** Die Regelprüfung hat die erlaubte schmale Stelle einer breiten Bahn direkt am Pad nicht erkannt, wenn Pad-Mitte und Bahnende sich nur im Rechenrauschen unterschieden (z. B. 42,33749999 statt 42,3375 mm), und meldete einen Leiterbahnbreiten-Fehler. Das sperrte breite 24-V-Pfade bei 4 Lagen.
- **USB-Paar am USB-C blieb offen:** Am USB-C-Stecker liegen D+ und D− im Wechsel in einer Reihe; die Verbindung des einen Netzes schloss ein Pad des anderen ein. Das automatische Verlegen setzt in so einem Fall versuchsweise kurze Stichleitungen mit Via auf die andere Lage (versetzt, damit sie nichts einschließen), behält sie nur, wenn danach weniger offen bleibt, und entfernt ungenutzte Vias wieder. Scheitert ein Weg zwischen den nächstgelegenen Punkten zweier Kupferinseln, probiert es andere Punktpaare.

## 0.5.0

### Neu
- **Neue Platine entwerfen – vom Wunsch bis zu den Fertigungsdaten:** Im Assistenten **Neue Platine entwerfen …** öffnen, in eigenen Worten beschreiben, was die Platine können soll. Der Assistent fragt nach, was fehlt, zeigt den Plan zur Freigabe und baut dann selbst Schaltplan und Platine, platziert, verlegt, bewertet sich, verbessert in Runden und legt Gerber-ZIP, Projekt und Bericht in einem Ordner ab. Geht mit Claude, mit einem lokalen Modell und ohne Sprachmodell (dann nach Stichworten).
- **Selbstbewertung 0–100** mit harten Sperren (offen, Kurzschluss, Regelprüfung, Pinbelegung, Netzliste, Fertigung) und Teilnoten für Verlegung, Regelprüfung, Entwurfsprüfung, Bestellampel/LCSC, EMV, Kompaktheit/Kosten und Strombelastbarkeit. „Bestellfertig“ erst ab 85 Punkten ohne Sperre.
- **Automatisch platzieren:** Teilschaltungen bleiben als Gruppe zusammen, Steckverbinder kommen an die passende Kante, die ESP32-Antenne nach außen mit Sperrfläche für Kupfer und Bahnen.
- **Bahnbreiten aus den Strömen:** Netzklassen „Strom X A“ nach IPC-2221; Strompfade bleiben auf den Außenlagen, wenn die Innenlage dafür zu dünn ist. Bei 4 Lagen liegt GND auf beiden Innenlagen.
- MCP-Werkzeuge `plan_design`, `build_design`, `auto_place`, `add_pour`, `score_design` und `export_fab`.

### Behoben
- Sperrflächen werden beim automatischen Verlegen beachtet.
- Bauteile mit gestuftem Bestückungsrahmen (z. B. ESP32-Modul mit Antenne) melden keine Überlappung mehr, wo der Rahmen nur eine Einbuchtung hat.
- Mehrere Pads desselben Netzes, die sich auf einem Bauteil überlappen (z. B. VBUS an USB-C), gelten als verbunden – keine Luftlinie der Länge null mehr.
- Dateinamen in Stückliste und Bestückungsdatei ohne Sonderzeichen.

## 0.4.0

### Neu
- **Lokale KI:** Oben im Assistenten zwischen **Claude** und **Lokal** umschalten. Lokal läuft der Assistent ganz auf deinem Rechner – ohne Internet (z. B. im Flugzeug), ohne Anmeldung, ohne Kosten – mit denselben Werkzeugen und Rückgängig-Schritten.
- **Einrichten mit einem Klick:** BoardLab prüft Grafikkarte, Arbeitsspeicher und freien Platz, zeigt je Modell, ob es flüssig läuft, und empfiehlt das passende (gpt-oss 20B, Qwen3 14B, 8B oder 4B). Ein Klick installiert Ollama (signaturgeprüft, ohne Administratorrechte), lädt das Modell mit Fortschritt und misst die Geschwindigkeit.
- Laufende Server von **LM Studio**, **llama.cpp** und **Jan** werden ebenfalls erkannt.
- **Modell einlernen:** Das lokale Modell löst im Hintergrund 20 feste Aufgaben auf einer Kopie der Demo-Platine, BoardLab probiert dabei Einstellungen durch (weniger Werkzeuge, Beispiele, Nachdenken, Zufall) und behält die beste – je Modell und Rechner. Fortschritt, Restzeit und Ergebnis im Fenster; es darf zu, eine Leiste im Chat zeigt den Stand.
- **Wissen des Assistenten:** 24 geprüfte Themen Grundwissen (Bauteile, Regler, Schnittstellen, Leiterbahnbreite, Abstände, Lagenaufbau, Masse, EMV, Thermik, Vias, Fertigung, Bestückung …) plus die ganze Hilfe. Bei jeder Frage schlägt der Assistent nach – lokal und bei Claude (Werkzeug search_knowledge). Eigene Unterlagen (auch PDF-Datenblätter) aufnehmen, Antworten mit **Korrigieren und merken** dauerhaft berichtigen.
- **Fachwissen anlernen – kurz, gründlich oder im Dauerlauf:** Das lokale Modell beantwortet 162 Prüffragen mit der Wissensbasis; was nicht sitzt, wird als Frageweg gelernt und gleich noch einmal gefragt. Der Dauerlauf formuliert Fragen immer neu um, bis du stoppst. Alles liegt im Benutzerordner und übersteht Updates; nach einem Update lernt „Kurz“ nur das Neue nach.
- **Entscheidungen gegliedert:** Fragen wie „LDO oder Schaltregler?“ beantwortet der Assistent mit Empfehlung, Warum, Alternativen, Risiken und nächstem Schritt.
- **Assistent fragt nach**, wenn etwas unklar ist (Knöpfe zum Antworten), kann einen **Zwischenstand** sichern und zurückholen und mit **Alles prüfen** Regelprüfung, Layout, Schaltplan und Entwurfsprüfung in einem Schritt ausführen.
- **Befehlspalette (Strg+K):** jede Ansicht, jeder Befehl und jedes Hilfethema über die Tastatur; mit „?" davor geht die Frage an den Assistenten.
- **Befunde anklicken:** In der Prüfung springt ein Klick auf einen Befund zur Stelle im Layout; F8 / Umschalt+F8 gehen durch alle Befunde.
- **Als KiCad-Platine speichern (.kicad_pcb):** Lagen, Bauteile mit allen Feldern, Pads, Bahnen (auch Bögen), Vias, Kupferflächen mit Füllung, Sperrflächen und Kontur. Ein Bericht sagt, was übernommen, angenähert oder nicht übertragbar ist.
- **Fertigungsdaten vollständiger:** Prüfnetzliste für den elektrischen Test (IPC-D-356A), Gerber-Jobdatei (.gbrjob) mit Lagenaufbau und Entwurfsregeln, X2-Attribute mit Datum in jeder Gerber-Datei. Große Wärmepads (QFN, DPAK …) bekommen ein Pastenfenster-Gitter mit ca. 57 % Bedeckung. Beides wird wie die übrigen Dateien gegengeprüft.
- Eingabefelder im Assistenten wachsen mit dem Text mit; schmale, unauffällige Bildlaufleisten in der ganzen App.

### Geändert
- **Updates ohne Konto:** Neue Versionen kommen aus dem öffentlichen Repository *BoardLab-Releases* (nur Installer, kein Quellcode). Ein Zugangsschlüssel ist nicht mehr nötig – BoardLab lässt sich so einfach weitergeben.
- Temperaturen (Erwärmung im Rechner, Thermik, Prüfung) stehen jetzt in °C statt in K.

- Bauteile lassen sich vom Assistenten auch relativ verschieben („2 mm nach rechts") und nur drehen; Werte von Bauteilen, die nur auf der Platine stehen, werden dort geändert.

### Behoben
- Speichern schreibt erst in eine Hilfsdatei und ersetzt dann – ein Absturz mitten im Speichern hinterlässt keine halbe Projektdatei.
- Die Layoutprüfung des Assistenten (`check_layout`, Projektübersicht) nahm 0,15 mm als Abstand statt der Projektregeln und meldete so Verletzungen, die die Regelprüfung nicht kennt.

## 0.3.0

### Neu
- **Netzübersicht im Layout** (Knopf *Netze* oder Taste N): alle Netze mit Klasse, Pads, Bahnlänge (auch je Lage), Vias und Stand. Suchen, filtern, sortieren; ein Klick hebt das Netz hervor – auch in der 3D-Ansicht.
- **Netz- und Klassenfarben:** Bahnen, Flächen und Luftlinien eines Netzes oder einer Klasse in eigener Farbe, mit Vorschau in der Palette. Reine Anzeige, wird im Projekt gespeichert.
- **Bauteiltabelle:** Wert, Footprint, LCSC-Nummer, Hersteller-Teilenummer, Hersteller, eigene Felder und *nicht bestücken* für viele Bauteile auf einmal bearbeiten – aus Schaltplan, Stückliste oder Bestellampel. Nicht bestückte Teile fehlen in Stückliste, Bestückungsliste und Preis.
- **Rechner:** Leiterbahnbreite, Via-Strom, Impedanz und Differenzpaar (mit JLCPCB-Lagenaufbau), Abstand nach Spannung, E-Reihen und Spannungsteiler. Das Ergebnis lässt sich mit Vorschau als Regel übernehmen.
- **Prüfpunkte und Passermarken:** *Prüfpunkt an Netz* sucht einen freien Platz auf Bahn, Fläche oder kurzem Stich; *Passermarken vorschlagen* setzt drei je bestückter Seite. Beide stehen nur auf der Platine; Flächen, Autorouter und Regelprüfung halten den Hof um Passermarken frei.
- **Assistent:** neue Werkzeuge für alle vier Punkte (Netzübersicht und -farben, Bauteiltabelle, Rechner, Prüfpunkte und Passermarken).

### Behoben
- „Mit Reserve“ im Regel-Editor verwarf Netzströme, Längengruppen und Differenzpaare.
- Beim Übernehmen auf die Platine gewann eine LCSC-Nummer am Footprint unter anderer Schreibweise (z. B. „JLCPCB Part #“) gegen die Nummer im Schaltplan.
- Eigene Abstände und Lötstopp-Ränder an Pads aus KiCad-Dateien werden jetzt eingelesen und beim Füllen, Verlegen und Prüfen beachtet.

## 0.2.0

### Neu
- **Updates von GitHub:** BoardLab sucht bei jedem Start nach einer neuen Version, sofern Internet da ist. Gibt es eine, fragt eine kurze Meldung mit den Änderungen, ob du aktualisieren möchtest. Danach lädt BoardLab den Installer mit Fortschrittsanzeige, prüft ihn (SHA-512 und die Prüfsumme von GitHub), sichert ungespeicherte Arbeit, installiert still und startet neu. Alternativ wird das Update erst beim Beenden installiert, oder du überspringst eine Version.
- **Neue Oberfläche:** Arbeitsschritte links in einer Leiste (Entwurf → Prüfen und Simulieren → Fertigen), Inhalte in Karten.
- **Assistent ohne API-Kosten:** Das Chatfenster arbeitet über Claude Code mit deinem Claude-Abo direkt am offenen Projekt. Jede Änderung ist ein Rückgängig-Schritt.
- **Schaltplan-Prüfung nach Pin-Arten** wie in KiCad: Ausgänge gegeneinander, Versorgung ohne Quelle, Netze nur aus Eingängen. PWR_FLAG-Symbole braucht es dafür nicht.
- **Bezeichner neu nummerieren** (R1, R2 … nach Lage im Schaltplan), mit Vorschau.
- **Automatische Sicherung:** ungespeicherte Arbeit wird im Hintergrund gesichert und nach Absturz oder versehentlichem Schließen zum Wiederherstellen angeboten.
- **Leiterbahnen:** ganzen Pfad markieren, Breite mit +/−, Einschnürung am Pad, Via aufs Bahnende, Ansicht drehen und von unten.
- **Schaltplan:** vom Pin ziehen, Verbinden per Text, Bausteine ×N kopieren, Netz-Fähnchen.

### Behoben
- Das Speichern der DigiKey-Zugangsdaten löschte andere Einstellungen (z. B. den gemerkten Bibliotheksordner).
- Hilfsprogramme (Java für den Autorouter, Claude Code) werden nur noch an festen Orten gesucht, nie im Ordner eines geöffneten Projekts.

## 0.1.0

- Erste Fassung als Windows-Installer.
