// Taster gegen Masse schaltet um, entprellt; eine Statusleitung folgt dem Taster direkt
const int TASTER = 2, RELAIS = 7, STATUS = 8;
int ruhe = HIGH, stand = HIGH;
unsigned long seit = 0;
bool ein = false;
void setup() {
  pinMode(TASTER, INPUT_PULLUP);
  pinMode(RELAIS, OUTPUT);
  pinMode(STATUS, OUTPUT);
}
void loop() {
  int jetzt = digitalRead(TASTER);
  digitalWrite(STATUS, !jetzt);
  if (jetzt != stand) { stand = jetzt; seit = millis(); }
  if (stand != ruhe && millis() - seit > 5) {
    ruhe = stand;
    if (ruhe == LOW) { ein = !ein; digitalWrite(RELAIS, ein); }
  }
}
