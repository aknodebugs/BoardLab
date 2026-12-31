// Leistungsstufe: Timer 1 mit 20 kHz an Pin 9 (30 %) und 10 (gegenphasig), Abschalten durch Pin-Interrupt an Pin 2
volatile bool notaus = false;
ISR(INT0_vect) { TCCR1A = 0; PORTB &= ~(_BV(1) | _BV(2)); notaus = true; }
void setup() {
  pinMode(9, OUTPUT); pinMode(10, OUTPUT); pinMode(2, INPUT_PULLUP); pinMode(4, OUTPUT);
  ICR1 = 799; OCR1A = 239; OCR1B = 239;
  TCCR1A = _BV(COM1A1) | _BV(COM1B1) | _BV(COM1B0) | _BV(WGM11); TCCR1B = _BV(WGM13) | _BV(WGM12) | _BV(CS10);
  EICRA = _BV(ISC01); EIMSK = _BV(INT0);
}
void loop() { digitalWrite(4, notaus); }
