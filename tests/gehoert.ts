// Kein Satzteil geht still verloren: Alltagssätze gegen die Liste „nicht zugeordnet", dazu Zuordnung durch den Assistenten und Freigabe.
//   npx tsx tests/gehoert.ts [--zeigen]
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtFacts, deviations } from '../src/core/design/built'
import { Session } from '../src/mcp/session'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
type Un = { quote: string; needs?: string; rejected?: string }
type Plan = { coverage: { open: string[]; assumed: string[]; unassigned: Un[]; complete: boolean; text: string }; blocks: { id: string }[]; next: string; notes?: string[]; assumptions?: { text: string }[]; warnings: string[] }
const plan = (text: string, more: object = {}, s = new Session()) => s.planDesign({ text, approval: 'decide', detail: true, ...more } as never) as unknown as Plan

/** Satz → was offen dastehen muss (Teilworte, in offenen Punkten oder „nicht zugeordnet"); leer = alles gebaut, jeder Eintrag wäre Fehlalarm */
export const SAETZE: [string, string[]][] = [
  // die fünf des Prüfers und seine Gegenproben
  ['Ich will meine Gartenpumpe mit 12 V und 3 A per Handy ein- und ausschalten, sie soll aus einem Bleiakku laufen', []],
  ['Kleiner Kasten der piept und blinkt wenn die Gefriertruhe zu warm wird, mit Batterie falls der Strom ausfällt', ['piept', 'blinkt', 'warm']],
  ['Rolladen mit 24 V Motor 1,5 A hoch und runter fahren, mit zwei Endschaltern und zwei Tastern', []],
  ['Lüftersteuerung für meinen Serverschrank, 4 PC-Lüfter 12 V mit je 0,3 A, Drehzahl nach Temperatur, Strom über USB-C', ['12 v', 'temperatur']],
  ['Ich möchte wissen wie viel Strom mein Wohnmobil-Kühlschrank zieht, 12 V bis 8 A, und das aufs Handy bekommen', []],
  ['Kasten der piept, wenn das Fenster offen ist', ['piept', 'fenster offen']],
  ['ich will wissen wie viel Strom mein Kühlschrank zieht, 12 V', []],
  // alles gebaut: hier darf nichts gemeldet werden
  ['Hallo, könntest du mir bitte eine kleine Platine bauen, mit der ich zwei Lampen mit 12 V übers Handy schalten kann? Danke!', []],
  ['Ich bräuchte mal was Einfaches: ESP32 mit USB-C und einem Taster, dazu eine LED', []],
  ['servus, mach mir eine platine für 4 ventile 24v im garten, jedes braucht 500 mA, gesteuert über wlan', []],
  ['Wir suchen eine Steuerung für unsere Heizkörperlüfter, 3 Stück mit 12 V und je 0,2 A, bedienbar per App', []],
  ['ein ESP32-C3 mit OLED-Display und BME280 für Temperatur und Luftfeuchte im Wohnzimmer, über USB-C versorgt', []],
  ['Kann man eine Platine machen die Temperatur und Feuchte im Keller misst und ans Handy schickt?', ['temperatur', 'feuchte']],
  ['Ich hätte gerne eine Wetterstation mit Display, Akku und WLAN', []],
  ['Zwei Motoren mit 6 V vorwärts und rückwärts fahren lassen, mit dem Handy gesteuert, 7,5 V Netzteil', []],
  ['LED-Streifen 24 V 2 A dimmen, per Handy, für das Schlafzimmer meiner Tochter', []],
  ['Ein CAN-Knoten mit ESP32 und 24 V Versorgung, der zwei Relais schaltet', []],
  ['Bitte eine Platine mit RS485 und vier Eingängen für 24 V, läuft im Schaltschrank', []],
  ['4 Relais auf der Platine, 24 V, ESP32, mit Status-LED je Kanal', []],
  ['Baue mir einen 5 V Regler von 12 V mit 2 A', []],
  ['Garagentor per Handy öffnen und schließen, 12 V Netzteil', []],
  ['Meine Oma soll mit einem großen Knopf das Licht einschalten können, 12 V Lampe mit 1 A', []],
  ['Drohne mit vier kleinen Motoren, gesteuert mit dem Handy, 1S LiPo', ['kurzschlussschutz']],
  ['Ich möchte einen Datenlogger für Temperatur mit SD-Karte und Akku', []],
  ['Eine einfache Bewässerung: Pumpe 12 V 2 A soll jeden Morgen für 10 Minuten laufen, WLAN ist vorhanden', []],
  ['Ne Schaltung mit nem ESP32 wo ich 2 Taster und 3 LEDs dran hab', []],
  ['Steurung fuer drei Lüfter mit 24 V, je 400 mA, übers Hendy bedienbar', []],
  ['Stromversorgung 3,3 V aus einem Li-Ion-Akku, aufladbar über USB-C', []],
  ['Ich will den Stromverbrauch meiner 12-V-Pumpe mit 3 A messen und die Pumpe schalten, WLAN', []],
  ['ESP32 der einen Summer und eine LED ansteuert, 5 V USB', []],
  ['Raspberry Pi Pico mit I2C-Stecker und 2 Tastern, klein und günstig', []],
  ['Platine für meinen Sohn: ein Taster, eine LED, USB-C', []],
  ['Türöffner mit RFID-Karte, 12 V, Relais auf der Platine', []],
  ['Der Lüfter im Bad soll angehen, wenn die Luftfeuchtigkeit zu hoch ist, 12 V, mit Sensor auf der Platine', []],
  ['WS2812 Streifen mit 60 LEDs, 5 V, über WLAN steuerbar', []],
  ['eine heizmatte 24v 2a fürs terrarium soll nach temperatur geschaltet werden, bme280 auf der platine, wlan', []],
  // etwas fehlt: muss dastehen
  ['Ein Gerät, das klingelt, wenn jemand vor der Haustür steht', ['jemand']],
  ['Futterautomat für die Katze, der zweimal am Tag eine Klappe öffnet und das Gewicht vom Futter wiegt', ['futterautomat', 'zweimal am tag', 'gewicht']],
  ['Ich will hören, wenn mein Teich überläuft, mit Batterie', ['hören', 'überläuft']],
  ['Die Lampe soll angehen, sobald es dunkel wird, 12 V 1 A', ['dunkel']],
  ['Alarmanlage fürs Boot, die mir eine SMS schickt, wenn einer einbricht', ['einbricht', 'signalton']],
  ['Hühnerstall-Klappe mit Motor 12 V 1 A, geht morgens auf und abends zu', ['morgens', 'abends']],
  ['Ein Zähler, der anzeigt wie oft die Tür aufgegangen ist', ['zähler', 'anzeigt']],
  ['Aquarium: Heizung 12 V 2 A und ein Fühler, der den pH-Wert überwacht', ['ph-wert']],
  ['Kaffeemaschine soll mir Bescheid sagen, wenn der Tank leer ist', ['bescheid', 'tank leer']],
  ['Ich brauch was, das den Abstand zur Garagenwand misst und rot leuchtet', ['abstand', 'leuchtet']],
  ['Musikbox für Kinder mit Lautsprecher und fünf Tasten', ['verstärker', 'taster']],
  ['Ventil 24 V 0,5 A öffnen, wenn der Boden zu trocken ist', ['trocken']],
  ['Uhr mit Zeigern, die sich per Funk stellt', ['zeigern', 'stellt']],
  ['Motor 12 V 1 A bremsen und die Drehzahl zählen, dazu einen Magnetkontakt am Deckel', ['bremsen', 'magnetkontakt']],
  ['Briefkasten, der eine E-Mail schickt, sobald Post drin ist', ['post']],
  ['LED 24 V 1 A, die flackert wie eine Kerze', ['flackert']],
  ['Bienenwaage mit Akku, die das Gewicht nach Hause funkt', ['bienenwaage', 'gewicht']],
  ['Kasten mit Kurbel zum Aufladen vom Handy', ['kurbel', 'aufladen']],
  ['Der Roboter soll einer Linie folgen, zwei Motoren 6 V, Akku', ['linie', 'folgen']],
  ['Klingel, die auch blinkt, für meinen schwerhörigen Opa, USB', ['blinkt']],
  ['Lüfter 12 V 0,5 A anschalten, wenn der Rauchmelder auslöst', ['rauch', 'auslöst']],
  ['Ich möchte mit Klatschen das Licht 12 V 1 A einschalten', ['klatschen']],
  ['ein Magnetrührer mit 12 V, Geschwindigkeit einstellbar', ['magnetrührer', 'geschwindigkeit']],
  ['Messgerät, das mir die Lautstärke im Klassenzimmer zeigt', ['lautstärke', 'zeigt']],
  ['Temperatur vom Grill auf dem Handy sehen, bis 300 Grad', ['temperatur', '300']],
  ['Pumpe 24 V 1 A abschalten, wenn der Schlauch platzt', ['schlauch']],
  // zweite Reihe: ungesehen gemessen, danach nachgebessert
  ['Guten Tag, ich hätte gern eine Schaltung, die über WLAN drei Magnetventile mit 24 V und 300 mA schaltet', []],
  ['Meine Frau möchte im Wohnzimmer zwei LED-Bänder 12 V mit je 1,5 A per Handy dimmen', []],
  ['Für den Campingbus: vier Verbraucher 12 V mit je 1 A übers Handy an und aus machen', []],
  ['ESP32-S3 mit SD-Karte, drei Tastern und OLED, Strom kommt aus USB-C', []],
  ['Bitte eine einfache Platine mit einem BME280, WLAN und USB-C, die alle zehn Minuten die Werte verschickt', []],
  ['Bau mir was, womit ich den Ventilator im Büro (12 V, 0,4 A) übers Internet ein- und ausschalten kann', []],
  ['Ich brauche 5 V und 3,3 V aus einem 24-V-Netzteil, jeweils bis 1 A', []],
  ['Modellbahn: acht Weichen mit 16 V und 1 A schalten, dazu CAN-Bus', []],
  ['Zwei Pumpen 24 V 1 A für mein Hochbeet, gesteuert vom Handy aus', []],
  ['mini board mit esp32-c3, akku, usb c laden und einer led', []],
  ['Relaiskarte mit vier Relais 230 V Kontakt fürs Labor, ESP32, 12 V', ['230', 'kontakt']],
  ['RS485-Knoten mit STM32 und zwei digitalen Eingängen 24 V für die Werkstatt', []],
  ['Meine Tochter wünscht sich ein Nachtlicht mit 12 WS2812-LEDs, USB-C und einem Knopf', []],
  ['Heizmatte 12 V 3 A für die Schildkröte, einschaltbar per App', []],
  ['Tür per RFID-Chip öffnen, elektrischer Türöffner 12 V 0,5 A', []],
  ['Ich wollte mal fragen, ob ihr mir ein Board mit einem ATmega328, USB und 4 LEDs machen könnt', []],
  ['Akkubetriebener Temperaturlogger mit SD-Karte und BME280', []],
  ['Zwei Gleichstrommotoren 12 V 1 A mit dem Handy vor und zurück steuern', []],
  ['Der Rasenmäher soll nicht losfahren, wenn es regnet', ['losfahren', 'regnet']],
  ['Ich will, dass die Heizung ausgeht, sobald ein Fenster offen steht', ['fenster offen']],
  ['Hundehütte: Lüfter 12 V 0,3 A geht bei Hitze an', ['hitze']],
  ['Rucksack mit Solarzelle, die mein Handy lädt', ['solar', 'rucksack', 'lädt']],
  ['Eine Fernbedienung mit sechs Tasten und Infrarot für den Fernseher', ['infrarot', 'taster']],
  ['Schreibtischlampe 24 V 1 A, Farbtemperatur soll sich verstellen lassen', ['farbtemperatur']],
  ['Fahrradblinker mit Akku, links und rechts je ein Knopf', ['blinker']],
  ['Weinkeller überwachen: Temperatur, Feuchte, und bei Problemen eine Nachricht aufs Handy', []],
  ['Ein Spielzeug, das lacht, wenn man es schüttelt', ['lacht', 'schüttelt']],
  ['Garagenlicht 12 V 2 A soll nach fünf Minuten von selbst ausgehen und bei Bewegung angehen', []],
  ['Akkuschrauber-Ladestation mit Anzeige, wie voll der Akku ist', ['anzeige', 'voll', 'ladestation']],
  ['Hydroponik: Pumpe 12 V 1 A und Düngerdosierung nach Leitwert', ['düngerdosierung nach leitwert']],
  ['Kühlbox, die Alarm schlägt, wenn der Deckel offen bleibt', ['signalton', 'deckel offen']],
  ['Mein Backofen soll mir sagen, wann das Brot fertig ist', ['brot']],
  ['Zähle die Besucher am Eingang und zeige die Zahl auf einem Display', ['zähl', 'besucher']],
  ['Ferngesteuertes Boot mit einem bürstenlosen Motor und Ruderservo, 2S LiPo', ['servo']],
  ['Lüfter 24 V 0,5 A, der leiser wird, wenn niemand im Raum ist', ['leiser', 'niemand']],
  ['Ein Taster, der meinem Nachbarn ein Lichtsignal gibt, 300 m entfernt', ['300 m']],
  ['Kaminofen: Zuluftklappe mit 12-V-Motor 0,5 A nach Abgastemperatur stellen', ['abgastemperatur']],
  ['Teichpumpe 12 V 2 A nur bei Sonne laufen lassen', ['sonne']],
  ['Alte Klingel durch was mit Kamera ersetzen', ['kamera']],
  ['Waschmaschine meldet per Handy, dass sie fertig geschleudert hat', ['geschleudert']],
  // dritte Reihe
  ['Schönen Abend, bitte baut mir ein Board, das per WLAN einen Heizstab mit 24 V und 2 A ein- und ausschaltet', []],
  ['Im Treppenhaus sollen drei Lampen 24 V mit je 0,8 A übers Handy angehen', []],
  ['Ein Steuergerät mit CAN-Bus, zwei Relais und USB-C für den Oldtimer meines Vaters', []],
  ['Pumpensteuerung fürs Gewächshaus: zwei Pumpen 12 V 1,5 A, Bedienung über eine Webseite', []],
  ['Kleiner Helfer für die Werkbank: ESP32, OLED, zwei Taster, USB-C', []],
  ['Ich benötige für ein Schulprojekt eine Platine mit RP2040 Pico, vier Status-LEDs und einem Taster', []],
  ['Drei Getriebemotoren 6 V mit je 0,6 A vorwärts und rückwärts, Fernbedienung per App, 7,4 V Akku', []],
  ['Bitte 5 V 2 A aus dem 12-V-Bordnetz vom Boot erzeugen', ['2 a']],
  ['Funkthermometer mit BME280 und Akku, das jede Stunde einen Messwert sendet', []],
  ['Wir bräuchten vier Eingänge für Lichtschranken und RS485, Versorgung 24 V', []],
  ['Weihnachtsbaum mit 100 WS2812-LEDs, 5 V Netzteil, bunte Muster übers WLAN', ['muster']],
  ['Zimmerspringbrunnen: Pumpe 5 V 0,5 A über USB, mit einem Taster an und aus', []],
  ['Ein Schloss mit Magnetspule 12 V 1 A, das sich mit einer RFID-Karte öffnet', []],
  ['LED Strip 24V 3A dimmbar mit ESP32-C3', []],
  ['esp32 board mit usb-c, bme280 und oled, möglichst klein und billig', []],
  ['Hallo zusammen, ich suche eine Lösung, um meine Markise mit 24-V-Motor 2 A per Smartphone auszufahren', []],
  ['Stromzähler für mein Balkonkraftwerk mit 48 V und 5 A, Werte im Browser', ['stromzähler', '48 v', '5 a']],
  ['Zwei Ventile 24 V 0,5 A, jedes mit eigenem Taster', []],
  ['Der Vogelkasten soll ein Foto machen, wenn ein Vogel landet', ['foto', 'landet']],
  ['Ein Handschuh, der beim Radfahren blinkt, wenn ich die Hand hebe, mit Akku', ['blinkt', 'hebe']],
  ['Matratze, die mich wachrüttelt', ['wachrüttelt']],
  ['Pflanzenlampe 24 V 2 A, die den Sonnenaufgang nachmacht', ['sonnenaufgang']],
  ['Ein Würfel, der beim Werfen eine Zufallszahl anzeigt', ['zufallszahl']],
  ['Mülltonne, die weiß, wann Abholung ist und dann rot leuchtet', ['abholung', 'leuchtet']],
  ['Spieluhr, die beim Öffnen des Deckels eine Melodie spielt', ['melodie']],
  ['Gurtwarner fürs Auto, der brummt, bis man angeschnallt ist', ['gurtwarner', 'brummt', 'angeschnallt']],
  ['Ventilator 12 V 0,5 A, der sich mit der Raumtemperatur schneller dreht', ['raumtemperatur']],
  ['Notstrom: Akku übernimmt, wenn das Netzteil ausfällt, und versorgt den Router mit 12 V 1 A', ['akku', 'ausfällt', 'router', '1 a']],
  ['Rückfahrwarner, der den Abstand misst und immer schneller piept', ['abstand', 'piept']],
  ['Schwimmbadpumpe 24 V 3 A, soll stoppen, wenn der Filter verstopft ist', ['filter verstopft']],
  ['Ameisenfarm mit Heizung 5 V 1 A und Befeuchter', ['befeuchter']],
  ['Lichterkette 12 V 1 A im Takt der Musik', ['musik']],
  ['Ein Gerät, das den Reifendruck vom Fahrrad anzeigt', ['reifendruck']],
  ['Türspion mit Gesichtserkennung', ['gesichtserkennung']],
  ['Kompressor 12 V 5 A abschalten, sobald 8 bar erreicht sind', ['kompressor', 'bar']],
  ['Babyphone, das den Ton aufs Handy überträgt', ['ton']],
  // vierte Reihe
  ['Moin, ich will meine Teichbeleuchtung mit 12 V und 1 A vom Sofa aus mit dem Handy schalten', []],
  ['Platine für zwei Zahnradpumpen 24 V, je 0,9 A, die sich übers WLAN einzeln schalten lassen', []],
  ['Wir betreiben einen kleinen Hofladen und möchten vier Lampen 12 V 0,5 A per App bedienen', []],
  ['Ein handliches Gerät mit OLED und BME280, das Temperatur und Luftfeuchtigkeit anzeigt, Akku mit USB-C', []],
  ['CAN-Bus-Knoten für mein Wohnmobil mit zwei Relais und 12 V Versorgung', []],
  ['Gibt es die Möglichkeit, ein Magnetventil 24 V 0,4 A mit einem ESP32 anzusteuern?', []],
  ['Zwei Rührwerke mit 12-V-Motoren, je 1 A, Drehzahl über das Handy einstellen', []],
  ['Ich habe einen alten Bagger aus der Spielzeugkiste und will die zwei Motoren 6 V 0,5 A mit dem Handy fahren', []],
  ['Steuerplatine mit ESP32-C3, drei Lastausgängen 24 V 1 A und RS485', []],
  ['Lichtleiste in der Küche dimmen, 24 V, 2 A, ein Taster an der Wand', []],
  ['Netzteilplatine: aus 24 V sollen 5 V mit 1,5 A werden', []],
  ['Der Verein braucht eine Anzeigetafel mit 200 WS2812-LEDs, gespeist mit 5 V, Bedienung per Handy', []],
  ['Meine Eltern hätten gern eine Heizdecke 12 V 2 A, die man per Knopfdruck einschaltet', []],
  ['ein kleines modul mit sd karte und rs485 das mit 12v läuft', []],
  ['USB-Seriell-Adapter mit CH340 zum Programmieren', []],
  ['Logger mit BME280, der alle fünf Minuten auf SD-Karte schreibt, Batteriebetrieb', []],
  ['Könntet ihr mir bitte eine Schaltung zeichnen, die vier Taster und vier LEDs an einen Pico hängt?', []],
  ['Eine Absauganlage in der Tischlerei: Schieber mit 24-V-Motor 1 A auf- und zufahren, zwei Endschalter', []],
  ['Relais mit WLAN fürs Hoftor, 12 V Netzteil, alles auf einer Platine', []],
  ['Brauche ne Platine mit nem ESP32 S3, USB C und paar Pins zum Anlöten', []],
  ['Zirkulationspumpe 24 V 0,8 A täglich um 6 Uhr für eine Viertelstunde einschalten, WLAN vorhanden', []],
  ['Zwei Heizpatronen mit 24 V und je 3 A für den 3D-Drucker schalten', []],
  ['Gartenhaus: Licht 12 V 1 A und Lüfter 12 V 0,3 A vom Handy aus steuern', []],
  ['Mit RFID-Karten soll sich die Vereinstür öffnen, Türöffner 12 V 0,8 A', []],
  // fünfte Reihe
  ['Mein Schwager hat eine Imkerei, dort sollen zwei Schleudermotoren 12 V mit je 2 A übers Handy laufen', []],
  ['Zwölf WS2812-LEDs als Deko im Regal, USB-C, Farbe per WLAN wählbar', []],
  ['Zwei Schwimmerschalter und eine Tauchpumpe 24 V 2 A in der Zisterne, dazu WLAN', ['schwimmerschalter']],
  ['Bitte erstelle eine Platine für ein Kellerlicht, 24 V 0,5 A, mit Taster und Handysteuerung', []],
  ['Schaltbox mit fünf Relais, ESP32, 24 V, je Relais eine Kontroll-LED', []],
  ['Wäre es machbar, vier Ventilatoren 24 V 0,2 A im Taubenschlag übers WLAN zu regeln?', []],
  ['Auf dem Dachboden soll ein BME280 die Luftfeuchte messen und das Ergebnis ins Netz stellen, USB', []],
  ['kannst du mir ne platine machen für 2 motoren 9v 1a und 2 taster', []],
  ['CAN und RS485 auf einem Board mit STM32, 24 V Eingang', ['stm32']],
  ['Beregnung für den Fußballplatz: sechs Magnetventile 24 V 0,3 A, Bedienung über Smartphone', []],
  ['Ein OLED soll die Temperatur vom BME280 anzeigen, Akku, laden über USB-C', []],
  ['Türschloss 12 V 1,2 A mit RFID und einem Notknopf innen', ['notknopf']],
  ['LED-Spots im Wintergarten, 24 V, zusammen 2 A, dimmbar übers Tablet', []],
  ['Aus 12 V bitte 3,3 V mit 1 A für meine Sensoren', []],
  ['Der Aufzug fürs Puppenhaus braucht einen Motor 5 V 0,3 A und zwei Endschalter', []],
  ['Förderband 24 V 1,5 A mit Start- und Stopptaster', ['1,5 a', 'förderband', 'start']],
  ['Pumpe 12 V 1 A, die sich meldet, wenn sie trocken läuft', ['trocken']],
  ['Lampe 24 V 1 A, die beim Pfeifen angeht', ['pfeifen']],
  ['Zwei Motoren 12 V 1 A, die sich gegenseitig verriegeln und bei Überlast abschalten', ['verriegeln', 'überlast']],
  ['Lüfter 12 V 0,3 A mit Filterwechselanzeige', ['filterwechselanzeige']],
  ['Katzenklappe, die nur meine Katze anhand vom Chip reinlässt', ['reinlässt']],
  ['Wasserhahn, der sich berührungslos öffnet, Ventil 12 V 0,5 A', ['berührungslos']],
  ['Relais 12 V, das bei Sturm die Markise einfährt', ['sturm']],
  ['Eieruhr mit Drehknopf', ['eieruhr', 'potentiometer']],
  ['Ofen mit Rührwerk 24 V 1 A und Thermoelement', ['rührwerk', 'thermoelement']],
  ['Kleiner Roboterarm mit fünf Gelenken, der Bälle sortiert', ['gelenk', 'sortiert']],
  ['Pegel vom Bach messen und bei Hochwasser anrufen', ['pegel', 'hochwasser']],
  ['Eine Lampe 12 V 1 A, die langsam heller wird', ['heller']],
  ['Gitarrenverstärker mit Batterie', ['verstärker']],
  ['Ventil 24 V 0,5 A öffnet nur, wenn beide Schlüssel stecken', ['schlüssel']],
  // Fachsprache und nur klein geschrieben
  ['pwm dimmer per esp8266, 4 unabhängige kanäle, max 6A pro strang. eine gemeinsame masse, 12V dc', []],
  ['ESP32-S3 mit CAN, 2 Lastausgänge 24 V je 2 A (Low-Side), I2C-Stecker, Status-LED, 4 Lagen, 60x40 mm', []],
  ['Buck 24 V auf 3,3 V, 1 A, Eingangsschutz mit TVS und Verpolschutz', []],
  ['Pico W, RS485 mit Abschlusswiderstand, 4 Optokoppler-Eingänge, Schraubklemmen', []],
  ['esp32 mit bme280 und oled für die werkstatt, usb-c, lipo laden', []],
  ['kleine platine für meinen hühnerstall, motor 12v 1a, zwei endschalter, wlan', []]
]
const low = (s: string) => s.toLowerCase()
export function messen(list: [string, string[]][], show = false) {
  const alarm: string[] = [], lost: string[] = []
  for (const [t, want] of list) {
    const c = plan(t).coverage, all = [...c.open, ...c.unassigned.map(u => u.quote)].map(low)
    const extra = c.unassigned.filter(u => !want.some(w => low(u.quote).includes(w) || w.includes(low(u.quote)))), gone = want.filter(w => !all.some(o => o.includes(w)))
    if (extra.length) alarm.push(`${t} → ${extra.map(u => `„${u.quote}"`).join(', ')}`)
    if (gone.length || want.length && c.complete) lost.push(`${t} → ${gone.join(', ')}`)
    if (show) console.log(`# ${t}\n    ${c.unassigned.map(u => `„${u.quote}"${u.needs ? ' (' + u.needs + ')' : ''}`).join(' · ') || '–'}   | offen: ${c.open.filter(o => !o.startsWith('Nicht zugeordnet')).join(' · ')}`)
  }
  return { alarm, lost }
}
const list = (l: string[]) => l.map(x => '\n         ' + x).join('')

if (process.argv.includes('--zeigen')) { const r = messen(SAETZE, true); console.log(`${SAETZE.length} Sätze, Fehlalarm ${r.alarm.length}, verloren ${r.lost.length}`, list(r.alarm), '\nverloren', list(r.lost)); process.exit(0) }

console.log('1. Alltagssätze')
{
  const { alarm, lost } = messen(SAETZE), leer = SAETZE.filter(([, w]) => !w.length).length
  ok(alarm.length === 0, `Fehlalarm: ${alarm.length} von ${SAETZE.length} Sätzen (${leer} davon vollständig baubar)${list(alarm)}`)
  ok(lost.length === 0, `verlorene Satzteile: ${lost.length} von ${SAETZE.length - leer} Sätzen mit Lücke${list(lost)}`)
}

console.log('2. Zuordnung durch den Assistenten')
{
  const T = SAETZE[1][0], s = new Session(), p = plan(T, {}, s), q = p.coverage.unassigned.map(u => u.quote)
  ok(q.join() === 'piept,blinkt,zu warm' && !p.coverage.complete, `Gefriertruhe: ${q.join(', ')} offen, nicht vollständig`)
  ok(/wish_notes/.test(p.next) && q.every(x => p.next.includes(x)), 'next nennt jeden Eintrag und den Weg über wish_notes')
  const bad = plan(T, { wish_notes: [{ quote: 'piept', as: 'umgesetzt', block: 'lowside', reason: 'Summer am Lastausgang' }, { quote: 'zu warm', as: 'umgesetzt', block: 'esp32s3', reason: 'misst der Controller' }, { quote: 'blinkt', as: 'unwichtig', reason: '' }] }, s)
  const r = bad.coverage.unassigned
  ok(r.length === 3 && /nicht im Plan/.test(r[0].rejected ?? '') && /leistet das nicht/.test(r[2].rejected ?? ''), 'Baustein fehlt im Plan, Controller statt Fühler, keine Begründung: alles bleibt offen')
  ok(!!bad.notes?.some(n => /Begründung/.test(n)), 'fehlende Begründung wird gemeldet')
  const good = plan(T, { wish_notes: [{ quote: 'piept', as: 'geht_nicht', reason: 'kein Summer eingeplant' }, { quote: 'zu warm', as: 'geht_nicht', reason: 'kein Fühler für die Truhe' }, { quote: 'blinkt', as: 'unwichtig', reason: 'Nutzer will nur den Ton' }] }, s)
  ok(!good.coverage.unassigned.length && good.coverage.open.some(o => /piept.*geht nicht/.test(o)), 'geht_nicht: offener Punkt')
  ok(!!good.assumptions?.some(a => /blinkt.*ohne Bedeutung.*nur den Ton/.test(a.text)), 'unwichtig: steht bei den Annahmen')
  ok(!new Session().planDesign({ text: 'ESP32 mit USB-C und einem Taster', approval: 'decide' } as never).coverage.unassigned.length, 'andere Wünsche bleiben unberührt')
}

console.log('3. Regler, Gefahren, Netzteil')
{
  const esc = (t: string) => plan(t).blocks.filter(b => /^j_esc\d/.test(b.id)).length
  const list: [string, number][] = [['Hexacopter mit bürstenlosen Motoren und ESC, ESP32-S3, 3S LiPo', 6], ['Drohne mit bürstenlosen Motoren, 3S LiPo', 4], ['Octocopter mit ESC, 4S LiPo', 8], ['Drohne mit sechs bürstenlosen Motoren, 3S LiPo', 6], ['Hexacopter mit 4 ESC, 3S LiPo', 4]]
  for (const [t, n] of list) ok(esc(t) === n, `${t}: ${esc(t)} ESC-Anschlüsse, soll ${n}`)
  ok(!!plan(list[0][0]).assumptions?.some(a => /6 ESC-Anschlüsse.*Bauart/.test(a.text)), 'Zahl steht bei den Annahmen')
  const open = (t: string) => plan(t).coverage.open.join(' | ')
  const blei = open(SAETZE[0][0]), drohne = open('Drohne: kleiner Quadrocopter mit ESP32-S3, 4 Bürstenmotoren, Bewegungssensor, 1S LiPo mit USB-C-Lader')
  ok(/Tiefentladung \(/.test(blei) && /Kurzschlussschutz am Akku/.test(blei), 'Bleiakku: Tiefentladung und Kurzschluss getrennt offen')
  ok(/Schmelzsicherung 15 A/.test(drohne) && !/Tiefentladung/.test(drohne), 'Drohne: Sicherung offen, Wächter vorhanden')
  ok(!/Tiefentladung|Kurzschluss/.test(open('ESP32-C3 am LiPo-Akku mit 1 Lastausgang 3 A')), 'Sicherung und Wächter auf der Platine: nichts offen')
  ok(!/Tiefentladung|Kurzschluss/.test(open('Pumpe 12 V 2 A per Handy schalten, Netzteil 12 V, ohne Akku')), 'Netzteil: keine Akkupunkte')
  ok(!/Antrieb/.test(open(SAETZE[2][0])), 'Rollladen mit Motortreiber: kein falscher offener Punkt')
  for (const a of ['2,5', '3,4', '3,5']) { const p = plan(`WS2812B-LED-Streifen mit ${a} A an ESP32, Versorgung über Netzteil 24 V`) as Plan & { blocking: string[]; requirements: { power: { vMax: number } } }; ok(p.requirements.power.vMax > 20 && !p.blocking.length && p.coverage.complete, `24-V-Netzteil, 5-V-Streifen ${a} A: Regler, keine Sperre`) }
}

console.log('4. Am gebauten Ergebnis')
{
  const s = new Session(); s.buildDesign({ text: 'Hexacopter mit bürstenlosen Motoren und ESC, ESP32-S3, 3S LiPo', approval: 'decide', route: false } as never)
  const b = s.board!, f = builtFacts(b), want = b.design!.want!
  ok(f.esc === 6 && want.some(w => w.key === 'esc' && w.n === 6) && !deviations(b, want).some(d => d.key === 'esc'), `6 ESC-Stecker am Controller (${f.esc})`)
  const less = { ...b, footprints: b.footprints.filter(x => x.value !== 'ESC 6') }
  ok(deviations(less, want).some(d => d.key === 'esc' && /6 ESC-Anschlüsse gewünscht, 5 gebaut/.test(d.text)), 'ein Stecker fehlt: Abweichung')
  const g = new Session(), built = g.buildDesign({ text: SAETZE[1][0], approval: 'decide', route: false } as never)
  ok(/Nicht zugeordnet/.test(JSON.stringify(built)) && g.board!.design!.open!.some(o => /piept/.test(o)), 'Bau mit offenem Satzteil: sichtbarer Hinweis')
  const rel = g.releaseCheck({}) as { verdict: string }
  ok(rel.verdict !== 'bestellfertig' && /piept/.test(JSON.stringify(rel)), 'Freigabe nennt den offenen Satzteil')
}
console.log(fails ? `${fails} Fehler` : 'gehoert: alles bestanden'); process.exit(fails ? 1 : 0)
