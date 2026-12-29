// Kurzname eines Schaltungsbausteins für den Rahmen im Schaltplan, auch für Bausteine, die nur der Entwurf einsetzt (ohne eigenen Eintrag in BLOCKS)
import { blockById } from '../schematic/blocks'

const OWN: Record<string, string> = {
  buckboost3v3: '3,3 V Auf-/Abwärtsregler', ldo3v3_lp: '3,3 V Längsregler', vsys_feed: 'Modulspeisung', bat_rev: 'Verpolschutz der Zelle', lipo: 'Li-Ion-Laderegler', loadcap: 'Pufferkondensator',
  protect: 'Eingangsschutz', pwr_in: 'Versorgungseingang', revpol_z: 'Verpolschutz', tvs: 'Überspannungsschutz', busprotect: 'Busschutz', env: 'Klimasensor', imu: 'Lagesensor', vsense: 'Spannungsmessung', isense: 'Strommessung', input: 'Eingang mit Optokoppler',
  signal: 'Signaleingang', preamp: 'Vorverstärker', button: 'Taster', led: 'LED', pwrled: 'Betriebs-LED', ledstrip: 'Datenausgang für LED-Streifen', motor_ls: 'Motorschalter', motor_1: 'Motortreiber', motor_hv: 'Motortreiber',
  motor_big: 'Motortreiber', lowside: 'Lastschalter', highside: 'High-Side-Schalter', relay: 'Relais', usbuart: 'USB-Seriell-Wandler', sdcard: 'microSD-Karte', rfid: 'Lesemodul', stm32f103: 'STM32F103 Grundbeschaltung', stm32g431: 'STM32G431 Grundbeschaltung', rp2040: 'RP2040 Grundbeschaltung', esp32c6: 'ESP32-C6 Grundbeschaltung',
  ana_in: 'Analogeingang', ana_feed: 'Speisung der Fühler', ntc_in: 'NTC-Eingang', fan4: 'Lüfteranschluss', encoder: 'Drehgeber', stepper: 'Schrittmotortreiber', estop: 'Not-Aus-Eingang', gate_estop: 'Not-Aus-Gatter',
  di_feed: 'Speisung der Eingänge', esc_pull: 'Ruhepegel der ESC-Signale', mot_pull: 'Fehlermeldung der Motortreiber', bat_watch: 'Akkuwächter', bat_fuse: 'Akkusicherung', j_bat: 'Akkuanschluss', j_oled: 'Anzeige', j_qwiic: 'I²C-Stecker', sma: 'SMA-Buchse'
}
/** Unbekannte Stecker heißen nach ihrem Netz („j_m1" → „Anschluss M1"); jede andere unbekannte Kennung bleibt stehen */
export function blockTitle(id: string): string {
  const t = blockById(id)?.title.replace(/ \([^)]*\)$/, '') ?? OWN[id]
  const strip = /^j_pixel(\d*)$/.exec(id); if (strip) return `LED-Streifen${strip[1] && ` ${strip[1]}`}`
  return t ?? (/^j_\w+$/.test(id) ? `Anschluss ${id.slice(2).replace(/_/g, ' ').toUpperCase()}` : id)
}
