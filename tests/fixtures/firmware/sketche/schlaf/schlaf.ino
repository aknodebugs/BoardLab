// Tiefschlaf, geweckt vom Watchdog nach 16 ms; danach hängt das Programm absichtlich, und der Watchdog startet neu
#include <avr/sleep.h>
#include <avr/wdt.h>
ISR(WDT_vect) { }
void setup() {
  uint8_t grund = MCUSR; MCUSR = 0; wdt_disable();
  Serial.begin(115200); pinMode(8, OUTPUT); pinMode(9, OUTPUT);
  if (grund & _BV(WDRF)) { digitalWrite(9, HIGH); Serial.println("Neustart"); }
  for (uint8_t i = 0; i < 3; i++) {
    digitalWrite(8, HIGH); delay(1); digitalWrite(8, LOW);
    cli(); WDTCSR = _BV(WDCE) | _BV(WDE); WDTCSR = _BV(WDIE); sei();
    set_sleep_mode(SLEEP_MODE_PWR_DOWN); sleep_enable(); sleep_cpu(); sleep_disable();
  }
  Serial.println((long)millis()); delay(2);
  wdt_enable(WDTO_15MS);
}
void loop() { }
