# BoardLab — Feature-Feedback & Roadmap-Ideen aus der Praxis

> **Kontext:** Abgeglichen gegen den aktuellen Stand von [BoardLab (`aknodebugs/BoardLab-Releases`)](https://github.com/aknodebugs/BoardLab-Releases). Bereits vorhandene Stärken (EasyEDA-/KiCad-/Altium-Import, 3D-Ansicht, Layout-Editor, DRC, statische Strom-/Thermik-/EMV-Hinweise, JLCPCB-Export inkl. Bestellampel, lokaler/Claude-KI-Assistent) sind hier bewusst ausgeklammert.
>
> Die folgenden Punkte stammen direkt aus realen Fehlern, die bei einem komplexen 4-Lagen-ESP32-C3-Power-Board (USB-C, LiPo-Lader, Power-Mux, 3,3-V-Buck, 5,2-V-Boost, eFuses, CAN, WS2812B) erst durch tiefgehende SPICE- & Datenblatt-Prüfung aufgefallen sind.

---

## Teil 1: Was noch fehlt (Hoher Praxisnutzen für echte Hardware-Tests)

### 1. Echte Zeitbereichs- & Monte-Carlo-SPICE-Simulation (`-20 °C .. +65 °C`)
Statische DC-Prüfungen finden viele der teuersten Prototyp-Fehler nicht. Entscheidend sind:
- **Transienten-Simulation (Zeitverlauf):**
  - **Hot-Plug & Power-Mux-Umschaltung:** z. B. USB-C unter Vollast (`2–3 A`) abziehen — reicht der Pufferkondensator über die Umschaltzeit (`5 µs` vs. `100 µs`), oder fällt die Versorgung unter die MCU-Brownout-Schwelle?
  - **Einschalt- & Abschalt-Rampen:** Erkennt z. B. „Zombie-Reboots“ bei diskreten Power-Latches, wenn die MCU beim Abschalten bei `~1,85 V` in Reset geht (`Hi-Z`) und ein Pull-Up den Latch sofort wieder zündet.
  - **Soft-Start- & POR-Timing:** Prüft `CHIP_PU`-RC-Glieder gegen Datenblatt-Mindestzeiten.
- **Monte-Carlo- & Temperatur-Sweep (`-20 °C .. +65 °C`):**
  - Automatisches Durchrechnen über alle realen Bauteil-Toleranzen (`V_GS(th)` min/typ/max, `1 %` Widerstände, `10–20 %` Kondensatoren, NTC-Kennlinie) statt nur mit Ideal-/Nominalwerten.

### 2. Reale Bauteil-Physik & parasitäre Fallen
Genau diese 4 Effekte zerstören in der Praxis Prototypen oder saugen Akkus im „Aus“-Zustand leer:
- **Back-Powering über unversorgte IC-ESD-Dioden:** Erkennt automatisch, wenn ein IC auf `VCC = 0 V` liegt (Hard-Off / Blackout), aber an einem Signal- oder ADC-Pin Spannung anliegt — und berechnet den resultierenden Leckstrom (`µA` bis `mA`) durch die interne ESD-Klemmdiode.
- **MLCC DC-Bias-Derating:** Warnt automatisch, wenn z. B. ein `22 µF / 6,3 V`-MLCC an `5,2 V` real 70–80 % seiner Kapazität verliert (instabiler Schaltregler!).
- **Temperaturabhängiger Dioden-Sperrstrom (`I_R`):** Unterscheidet Schottky (`1N5819`, hoher Sperrstrom bei `65 °C`) von Silizium (`1N4148`, `< 25 nA`) — z. B. wenn eine Schottky-Diode im Power-Latch bei Sommerhitze ungewollt einen P-FET einschaltet.
- **Bauteil-Typ- & Impuls-Regeln:**
  - Warnung bei `MnO2`-Tantal-Kondensatoren an niederohmigen Hot-Plug-Eingängen (Polymer-Typ empfehlen).
  - Kurzzeit-Impuls-Check für `0603`-Widerstände (z. B. hinter PTC-Sicherungen) und Strombelastbarkeit von `0 Ω`-Trennjumpern (`0805` = max. `2 A`).

### 3. MCU-, Logikpegel- & ADC-Spezialprüfungen
- **Boot-Strapping-Prüfer (ESP32-C3/S3, STM32, RP2040):**
  - Prüft automatisch zum exakten Reset-Zeitpunkt (`CHIP_PU` + Hold-Time), ob Taster, Pull-Ups/Pull-Downs oder angeschlossene ICs einen Strapping-Pin in den falschen Boot-Modus (z. B. ROM-Download-Mode statt SPI-Boot) ziehen.
- **Exakte `V_IH` / `V_IL`-Pegel-Matrix:**
  - Prüft jeden Ausgang gegen jeden Eingang über die Versorgungsspannungs-Toleranzen (z. B. `3,3 V`-MCU an `5,2 V`-`WS2812B` ohne Pegelwandler → verletzt `V_IH ≥ 0,7 × VDD`).
- **ADC-Fenster- & Linearitäts-Check:**
  - Prüft Spannungsteiler und Kabelbruch-Erkennungen (Offen / Idle / Aktiv / Kurzschluss) auf sichere Sicherheitsabstände (`mV`-Gap) und MCU-ADC-Sättigungsgrenzen (z. B. `2,50 V` Linearitätsgrenze beim ESP32-C3).

### 4. Automatische Fehlerfall-Simulation (FMEA — „Was passiert, wenn…?“ )
Ein-Klick-Stresstest für typische Feld-Fehler:
- **Kurzschluss am Ausgang:** Löst die `eFuse` / `PTC` rechtzeitig aus, und überleben Serienwiderstände & Leiterbahnen den Spitzenstrom?
- **Verpolter Akku / Eingang:** Sperrt der Verpolschutz-FET sauber?
- **Kabelbruch & Doppel-Versorgung:** Was passiert, wenn USB-C und externer Akku/Bus gleichzeitig anliegen?

---

## Teil 2: Starke Zukunfts-Features für die Roadmap

| Feature | Nutzen für Entwickler |
| :--- | :--- |
| **Firmware-in-the-Loop (Co-Simulation via QEMU / Wokwi-Bridge)** | Echte `.bin`/`.elf`-Firmware direkt an den simulierten Schaltplan koppeln — im Tool Taster drücken oder USB ziehen und live sehen, wie die echte Software auf LEDs, Power-Latch & Busse reagiert. |
| **Multi-Board- & Stecker-Gegenstück-Check** | Zwei Projekte (z. B. Hauptplatine + aufsteckbares Adapter-/Sensormodul) virtuell zusammenstecken und Pin-für-Pin auf Verpolung, Spannungs-Konflikte und Bus-Kollisionen prüfen. |
| **1-Klick-JLCPCB-Basic-Optimierer** | Erkennt Extended-Teile in der BOM, für die es 1:1 **JLCPCB-Basic**-Alternativen gibt (z. B. `1N4148WS`, Standard-Widerstände, SMD-Taster), und zeigt direkt die gesparten `\$3`-Feeder-Gebühren an. |
| **3D-Gehäuse-Kollisionsprüfung (STEP-Import)** | Eigenes 3D-Druck-Gehäuse (`.step`) direkt über das PCB legen, um Kollisionen mit hohen Bauteilen (Spulen, USB-C, Taster, Schrauben) vor der Fertigung zu sehen. |
| **Automatischer Inbetriebnahme- & Test-Assistent** | Erzeugt aus dem Schaltplan automatisch eine Bring-Up-Checkliste (inkl. `0 Ω`-Trennjumper-Reihenfolge und erwarteten Soll-Spannungen an jedem Testpad `TP1–TPn`). |
| **EMV-Hot-Loop-Overlay im Layout** | Markiert im PCB-Editor automatisch die kritischen Hochstrom-Schaltkreise (`SW`-Node, Spule, Eingangs-/Ausgangs-Caps) und misst deren Schleifenfläche sowie GND-Plane-Schlitze darunter. |

---

## Einordnung (08.12.2026)

Was BoardLab heute schon hat, auf dem man aufbauen kann:
- Zeitbereichssimulation (`src/core/circuit/sim.ts`: Knotenanalyse, implizites Euler, nichtlineare Bauteile) mit Arduino-Co-Simulation (`src/core/firmware`).
- Entwurfsprüfung `src/core/review` mit Spannungsermittlung je Netz, ESP32-Pinregeln (Strapping), USB-C, I²C-Pull-ups, adressierbare LEDs, MOSFET-Gates, Reset/Enable.
- EMV-Auswertung (Rückstrom, Schleifen) und Strom-/Thermik-Rechnung.

Geplante Reihenfolge (nach Gehäuse und Gehäuse-Thermik):
1. **Bauteil-Physik als Prüfregeln** (wenig Aufwand, hoher Nutzen): MLCC-DC-Bias-Derating, Rückspeisung über ESD-Dioden unversorgter ICs, V_IH/V_IL-Pegelmatrix über Toleranzen, ADC-Fenster und Linearitätsgrenze, Strapping zum Reset-Zeitpunkt, Belastbarkeit von 0-Ω-Brücken und kleinen Widerständen, Schottky-Sperrstrom über Temperatur, Tantal-Typ an Hot-Plug-Eingängen.
2. **Inbetriebnahme-Assistent**: Bring-up-Checkliste mit Soll-Spannungen je Testpunkt aus der Netzspannungs-Ermittlung.
3. **JLCPCB-Basic-Optimierer** mit gesparten Feeder-Gebühren (Preisliste und Alternativen sind vorhanden).
4. **Fehlerfall-Simulation** (Kurzschluss, Verpolung, Doppelversorgung) auf dem vorhandenen Simulator.
5. **Transienten-Szenarien** (Hot-Plug, Power-Mux, Ein-/Abschaltrampen, POR-Timing) und **Monte-Carlo-/Temperatur-Sweep** – braucht Toleranz- und Temperaturdaten je Bauteil.
6. **Hot-Loop-Overlay** im Layout (Schaltknoten, Spule, Kondensatoren, Schleifenfläche, Schlitze in der Massefläche).
7. **Mehrplatinen-/Stecker-Gegenstück-Prüfung.**
8. **Gehäuse-Kollisionsprüfung mit eigener STEP** – wird Teil des Gehäuse-Studios.
9. **Firmware-in-the-Loop mit echter .bin/.elf** (QEMU/Emulator) – großer Aufwand, zuletzt.
