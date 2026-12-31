// Drehregler an A0 stellt den Tastgrad an Pin 9
const int REGLER = A0, AUSGANG = 9;
void setup() {
  pinMode(AUSGANG, OUTPUT);
  Serial.begin(115200);
}
void loop() {
  int wert = analogRead(REGLER);
  int tastgrad = map(wert, 0, 1023, 0, 255);
  analogWrite(AUSGANG, tastgrad);
  Serial.println(tastgrad);
  delay(5);
}
