/* Aufteilung des RP2040: Startstufe, Vektoren und Programm im Flash, Daten im Arbeitsspeicher */
MEMORY { FLASH (rx) : ORIGIN = 0x10000000, LENGTH = 64K RAM (rwx) : ORIGIN = 0x20000000, LENGTH = 264K }
ENTRY(anfang)
SECTIONS {
  .start : { FILL(0) BYTE(0) . = ORIGIN(FLASH) + 256; } > FLASH
  .vektoren : { KEEP(*(.vektoren)) } > FLASH
  .text : { *(.text .text.*) *(.rodata .rodata.*) } > FLASH
  .data : { *(.data .data.*) *(.bss .bss.*) } > RAM
  /DISCARD/ : { *(.ARM.exidx*) *(.ARM.attributes) *(.comment) }
}
