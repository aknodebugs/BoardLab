// Temperaturfühler am I²C-Bus, direkt über die Register: Adresse 0x48, zwei Bytes lesen
static uint8_t schritt(uint8_t twcr) { TWCR = _BV(TWINT) | _BV(TWEN) | twcr; while (!(TWCR & _BV(TWINT))) { } return TWSR & 0xf8; }
static void halt() { TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTO); while (TWCR & _BV(TWSTO)) { } }
void setup() { Serial.begin(115200); pinMode(8, OUTPUT); TWBR = 72; }
void loop() {
  schritt(_BV(TWSTA)); TWDR = 0x48 << 1 | 1;
  if (schritt(0) != 0x40) { halt(); Serial.println("keine Antwort"); digitalWrite(8, HIGH); delay(5); return; }
  schritt(_BV(TWEA)); int t = TWDR << 8; schritt(0); t |= TWDR; halt();
  digitalWrite(8, LOW); Serial.println((long)(t >> 8)); delay(5);
}
