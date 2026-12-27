// Beispielplatinen zum Ausprobieren: welche es gibt und wo sie liegen (src/renderer/public/demos). Alle sind eigene Entwürfe,
// in EasyEDA Pro mit lieferbaren Teilen angelegt und in BoardLab verlegt und geprüft; tests/demos.ts prüft jede bei jedem Lauf.
import { loadProject } from './edit/project'
import type { Board } from './model'

export interface Demo {
  id: string; name: string
  /** wofür man sie braucht, ein Satz */
  what: string
  /** woran man in BoardLab damit gut ausprobiert */
  shows: string
  size: string; layers: number; parts: number
  level: 'klein' | 'mittel' | 'groß' | 'sehr groß'
  /** weitere Suchwörter */
  words: string
}
/** Die erste ist die Platine der Tutorials; sie steckt im Programm (demo.ts) und liegt nicht im Ordner */
export const DEMOS: readonly Demo[] = [
  { id: 'motor', name: 'Motortreiber', what: 'Schaltet zwei kräftige Lasten über MOSFETs, gesteuert von einem STM32.', shows: 'Wärme, Strompfade und die Tutorials', size: '72 × 46 mm', layers: 2, parts: 36, level: 'mittel', words: 'tutorial mosfet' },
  { id: 'sensorknoten', name: 'WLAN-Sensorknoten', what: 'Liest einen angesteckten I²C-Sensor aus und meldet die Werte per WLAN.', shows: 'Funkmodul, USB-C und eine kleine, übersichtliche Schaltung', size: '50 × 35 mm', layers: 2, parts: 15, level: 'klein', words: 'esp32 wlan wifi temperatur feuchte i2c' },
  { id: 'co2-wolke', name: 'CO₂-Wolke', what: 'Misst CO₂, Temperatur und Feuchte im Raum und zeigt die Luftgüte mit fünf Leuchten.', shows: 'freie Umrisse, Gehäuse und Bestückungsdruck', size: '86 × 56 mm', layers: 2, parts: 36, level: 'mittel', words: 'co2 luft led form wolke esp32' },
  { id: 'pi-feldbus', name: 'Feldbus-Aufsatz für Raspberry Pi', what: 'Rüstet einen Raspberry Pi mit CAN FD, RS-485 und einer Uhr nach.', shows: 'Paare, Steckverbinder und genormte Maße', size: '65 × 56,5 mm', layers: 2, parts: 38, level: 'mittel', words: 'raspberry hat can rs485 uhr' },
  { id: 'akku-notstrom', name: 'Akku-Notstrom', what: 'Lädt einen Lithium-Akku über USB-C und hält 3,3 V auch bei Stromausfall.', shows: 'Schaltregler, Ladeschaltung und Stromversorgung', size: '60 × 40 mm', layers: 4, parts: 42, level: 'mittel', words: 'akku lipo laden usb usv' },
  { id: 'hdmi-umschalter', name: 'HDMI-Umschalter', what: 'Schaltet zwischen zwei HDMI-Quellen um.', shows: 'viele schnelle Paare, Impedanz und Längen', size: '60 × 50 mm', layers: 4, parts: 22, level: 'mittel', words: 'hdmi video schnell impedanz' },
  { id: 'sfp-pruefadapter', name: 'SFP+-Prüfadapter', what: 'Führt die 10-Gbit-Leitungen eines SFP+-Moduls auf vier Messbuchsen.', shows: 'Hochfrequenz, 4 Lagen und Lagenaufbau', size: '66 × 50 mm', layers: 4, parts: 37, level: 'mittel', words: 'sfp glasfaser 10g sma messen hf' },
  { id: 'steuerung', name: 'Industriesteuerung', what: 'Kleine SPS mit Ethernet, CAN, RS-485, acht getrennten Eingängen und vier Relais an 24 V.', shows: 'eine große, dicht belegte 4-Lagen-Platine mit galvanischer Trennung', size: '130 × 96 mm', layers: 4, parts: 157, level: 'sehr groß', words: 'sps plc ethernet relais optokoppler 24v esp32 komplex' }
]
export const demoFile = (id: string) => `${id}.boardlab.gz`
export const demoImage = (id: string) => `${id}.png`
/** „demo", „demo steuerung", „demo:Industriesteuerung" → Demo; '' = keine Beispielplatine, null = unbekannter Name */
export function findDemo(text: string): Demo | null | '' {
  const m = /^demo(?:[\s:/-]+(.+))?$/i.exec(text.trim()); if (!m) return ''
  if (!m[1]) return DEMOS[0]
  const key = (s: string) => s.toLowerCase().replace(/₂/g, '2').replace(/[^a-z0-9äöüß]/g, ''), k = key(m[1])
  return DEMOS.find(d => key(d.id) === k || key(d.name) === k) ?? DEMOS.find(d => key(d.id + d.name).includes(k)) ?? DEMOS.find(d => d.words.split(' ').includes(k)) ?? null
}
/** Gepackte Projektdatei auspacken und lesen (Browser und Node) */
export async function readDemo(bytes: Uint8Array): Promise<Board> {
  return loadProject(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).text())
}
