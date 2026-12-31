// ATtiny85: Timer 1 mit 250 kHz aus der PLL an PB1, Dimmer an PB0 (Timer 0), Regler an PB2
void setup() {
  pinMode(0, OUTPUT); pinMode(1, OUTPUT); pinMode(3, OUTPUT);
  PLLCSR = _BV(PLLE); delay(1); while (!(PLLCSR & _BV(PLOCK))) { } PLLCSR |= _BV(PCKE);
  OCR1C = 255; OCR1A = 64; TCCR1 = _BV(PWM1A) | _BV(COM1A1) | _BV(CS10);
}
void loop() {
  ADMUX = 1; ADCSRA |= _BV(ADSC); while (ADCSRA & _BV(ADSC)) { }
  uint8_t v = ADC >> 2; OCR0A = v; TCCR0A |= _BV(COM0A1);
  digitalWrite(3, HIGH); delay(1); digitalWrite(3, LOW); delay(1);
}
