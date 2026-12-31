// Zwei LEDs: eine mit delay(), eine mit millis()
const int LED_A = 5, LED_B = 6;
unsigned long letzte = 0;
bool an = false;
void setup() {
  pinMode(LED_A, OUTPUT);
  pinMode(LED_B, OUTPUT);
  Serial.begin(9600);
  Serial.println("bereit");
}
void loop() {
  digitalWrite(LED_A, HIGH);
  delay(10);
  digitalWrite(LED_A, LOW);
  delay(15);
  if (millis() - letzte >= 40) {
    letzte = millis();
    an = !an;
    digitalWrite(LED_B, an);
  }
}
