#include "Arduino.h"
#include <avr/pgmspace.h>
#include <util/delay.h>

// ---------- Pins: Port (A = 0) und Bit je Nummer ----------
#define P(port, bit) (uint8_t)(((port) - 'A') << 3 | (bit))
static const uint8_t PINS[] PROGMEM = {
#if defined(__AVR_ATmega2560__)
  P('E',0),P('E',1),P('E',4),P('E',5),P('G',5),P('E',3),P('H',3),P('H',4),P('H',5),P('H',6),P('B',4),P('B',5),P('B',6),P('B',7)
#elif defined(__AVR_ATmega32U4__)
  P('D',2),P('D',3),P('D',1),P('D',0),P('D',4),P('C',6),P('D',7),P('E',6),P('B',4),P('B',5),P('B',6),P('B',7),P('D',6),P('C',7)
#elif defined(__AVR_ATtiny85__)
  P('B',0),P('B',1),P('B',2),P('B',3),P('B',4),P('B',5)
#else
  P('D',0),P('D',1),P('D',2),P('D',3),P('D',4),P('D',5),P('D',6),P('D',7),P('B',0),P('B',1),P('B',2),P('B',3),P('B',4),P('B',5)
#endif
};
/** Adresse von PINx */
static volatile uint8_t *basis(uint8_t port) {
#if defined(__AVR_ATtiny85__)
  return &PINB;
#else
  if (port >= 7) return (volatile uint8_t *)(0x100 + 3 * (port - (port > 8 ? 8 : 7)));
  return (volatile uint8_t *)(0x20 + 3 * port);
#endif
}
struct Ort { volatile uint8_t *pin; uint8_t mask; };
static Ort ort(uint8_t nr) { uint8_t p = pgm_read_byte(&PINS[nr]); Ort o = { basis(p >> 3), (uint8_t)(1 << (p & 7)) }; return o; }
void pinMode(uint8_t nr, uint8_t mode) {
  Ort o = ort(nr); uint8_t s = SREG; cli();
  if (mode == OUTPUT) o.pin[1] |= o.mask; else { o.pin[1] &= ~o.mask; if (mode == INPUT_PULLUP) o.pin[2] |= o.mask; else o.pin[2] &= ~o.mask; }
  SREG = s;
}
static void pwmAus(uint8_t nr) {
#if defined(__AVR_ATmega2560__)
  if (nr == 9) TCCR2A &= ~_BV(COM2B1);
#elif defined(__AVR_ATmega32U4__) || defined(__AVR_ATmega328P__)
  if (nr == 9) TCCR1A &= ~_BV(COM1A1);
#else
  if (nr == 1) TCCR0A &= ~_BV(COM0B1);
#endif
}
void digitalWrite(uint8_t nr, uint8_t v) {
  Ort o = ort(nr); uint8_t s = SREG; pwmAus(nr); cli();
  if (v) o.pin[2] |= o.mask; else o.pin[2] &= ~o.mask;
  SREG = s;
}
int digitalRead(uint8_t nr) { Ort o = ort(nr); return *o.pin & o.mask ? HIGH : LOW; }
void analogWrite(uint8_t nr, int v) {
  pinMode(nr, OUTPUT);
  if (v <= 0) { digitalWrite(nr, LOW); return; }
  if (v >= 255) { digitalWrite(nr, HIGH); return; }
#if defined(__AVR_ATmega2560__)
  if (nr == 9) { OCR2B = v; TCCR2A |= _BV(COM2B1); return; }
#elif defined(__AVR_ATmega32U4__) || defined(__AVR_ATmega328P__)
  if (nr == 9) { OCR1A = v; TCCR1A |= _BV(COM1A1); return; }
#else
  if (nr == 1) { OCR0B = v; TCCR0A |= _BV(COM0B1); return; }
#endif
  digitalWrite(nr, v >= 128);
}
int analogRead(uint8_t nr) {
#if defined(__AVR_ATmega32U4__)
  static const uint8_t KANAL[] = { 7, 6, 5, 4, 1, 0 };
#elif defined(__AVR_ATtiny85__)
  static const uint8_t KANAL[] = { 0 };
#else
  static const uint8_t KANAL[] = { 0, 1, 2, 3, 4, 5, 6, 7 };
#endif
#if defined(__AVR_ATtiny85__)
  ADMUX = KANAL[nr - A0];
#else
  ADMUX = _BV(REFS0) | KANAL[nr - A0];
#endif
  ADCSRA |= _BV(ADSC);
  while (ADCSRA & _BV(ADSC)) { }
  return ADC;
}

// ---------- Uhr: Timer 0 läuft alle 256 Zähltakte über ----------
static volatile unsigned long ms = 0; static volatile uint16_t rest = 0;
static const uint16_t US = 64UL * 256UL / (F_CPU / 1000000UL);
ISR(TIMER0_OVF_vect) { rest += US % 1000; ms += US / 1000; if (rest >= 1000) { rest -= 1000; ms++; } }
unsigned long millis() { uint8_t s = SREG; cli(); unsigned long m = ms; SREG = s; return m; }
void delay(unsigned long n) { while (n--) _delay_ms(1); }
long map(long x, long a, long b, long c, long d) { return (x - a) * (d - c) / (b - a) + c; }

// ---------- Serielle Ausgabe, wartend ----------
Seriell Serial;
#if defined(__AVR_ATmega32U4__)
#define U(x) x##1
#define UB(x, y) x##1##y
#else
#define U(x) x##0
#define UB(x, y) x##0##y
#endif
void Seriell::begin(unsigned long baud) {
#if !defined(__AVR_ATtiny85__)
  uint16_t t = (F_CPU / 4 / baud - 1) / 2; UB(UCSR, A) = 2; U(UBRR) = t; UB(UCSR, B) = 0x18;
#endif
}
static void zeichen(char c) {
#if !defined(__AVR_ATtiny85__)
  while (!(UB(UCSR, A) & 0x20)) { }
  U(UDR) = c;
#endif
}
void Seriell::print(const char *s) { while (*s) zeichen(*s++); }
void Seriell::print(long n) { char b[12], *p = b + 11; *p = 0; bool neg = n < 0; unsigned long u = neg ? -n : n; do *--p = '0' + u % 10; while (u /= 10); if (neg) *--p = '-'; print(p); }

int main() {
#if defined(__AVR_ATtiny85__)
  TCCR0A = _BV(WGM01) | _BV(WGM00); TCCR0B = _BV(CS01) | _BV(CS00); TIMSK = _BV(TOIE0);
#else
  TCCR0A = _BV(WGM01) | _BV(WGM00); TCCR0B = _BV(CS01) | _BV(CS00); TIMSK0 = _BV(TOIE0);
  TCCR1A = _BV(WGM10); TCCR1B = _BV(CS11) | _BV(CS10);
#if defined(__AVR_ATmega2560__)
  TCCR2A = _BV(WGM20); TCCR2B = _BV(CS22);
#endif
#endif
  ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | (F_CPU > 8000000UL ? _BV(ADPS0) : 0);
  sei();
  setup();
  for (;;) loop();
}
