// Kleinster Ersatz für den Arduino-Kern: nur, was die Probesketche brauchen. Selbst geschrieben, damit die Testdateien im Repo
// ausschließlich eigenen Code enthalten. Pin-Nummern wie bei Uno, Mega 2560, Leonardo; ATtiny85: PB0 … PB5 = 0 … 5.
#pragma once
#include <stdint.h>
#include <avr/io.h>
#include <avr/interrupt.h>
typedef uint8_t byte;
typedef bool boolean;
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#if defined(__AVR_ATmega2560__)
#define A0 54
#elif defined(__AVR_ATmega32U4__)
#define A0 18
#elif defined(__AVR_ATtiny85__)
#define A0 5
#else
#define A0 14
#endif
void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t v);
int digitalRead(uint8_t pin);
int analogRead(uint8_t pin);
void analogWrite(uint8_t pin, int v);
unsigned long millis();
void delay(unsigned long ms);
long map(long x, long a, long b, long c, long d);
struct Seriell {
  void begin(unsigned long baud);
  void print(const char *s);
  void print(long n);
  void println(const char *s) { print(s); print("\r\n"); }
  void println(long n) { print(n); print("\r\n"); }
};
extern Seriell Serial;
void setup();
void loop();
