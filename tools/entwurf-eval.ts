// Entwurfs-Aufgabensatz für lokale Modelle: Wie gut versteht ein Modell Aufträge für eine Platine?
// Je Auftrag werden die Anforderungen des Modells (strukturierte Ausgabe) mit dem Sollwert verglichen –
// einmal allein, einmal zusammengeführt mit dem Stichwort-Parser, so wie der Entwurfsablauf sie nutzt.
//   npx tsx tools/entwurf-eval.ts [modell] [server-url]
import { localUnderstand } from '../src/assistant/entwurfModel'
import { mergeRequirements } from '../src/assistant/entwurf'
import { coerceRequirements, parseRequirements, type Feature, type Requirements } from '../src/core/design/requirements'

interface Case { text: string; want: { source: Requirements['power']['source']; vMax?: [number, number]; mcu: Requirements['mcu']; features: Feature[]; counts?: Partial<Requirements['counts']>; loadCurrent?: number; motorVoltage?: number } }
const CASES: Case[] = [
  { text: 'ESP32 Steuerung mit CAN und 2 Relais, 24 V Versorgung', want: { source: 'dc', vMax: [24, 30], mcu: 'esp32s3', features: ['can', 'load'], counts: { load: 2 } } },
  { text: 'USB-C betriebene LED-Anzeige mit ESP32 und I2C Sensor', want: { source: 'usb', mcu: 'esp32s3', features: ['led', 'i2c'] } },
  { text: 'Ich brauche eine kleine Platine, die über WLAN zwei Ventile schaltet. Netzteil hab ich mit 12 Volt, die Ventile ziehen je 1,5 A.', want: { source: 'dc', vMax: [12, 15], mcu: 'esp32s3', features: ['wifi', 'load'], counts: { load: 2 }, loadCurrent: 1.5 } },
  { text: 'Motorsteuerung für zwei 6-V-Getriebemotoren, Akku 2S LiPo, Steuerung per Bluetooth', want: { source: 'dc', vMax: [8, 9.5], mcu: 'esp32s3', features: ['motor'], counts: { motor: 2 }, motorVoltage: 6 } },
  { text: 'Modbus RTU Knoten (RS-485) mit ESP32, 24 V Hutschiene, ein Status-LED', want: { source: 'dc', vMax: [24, 30], mcu: 'esp32s3', features: ['rs485', 'led'], counts: { led: 1 } } },
  { text: 'Batteriebetriebener Sensor mit einer 18650-Zelle, Laden über USB-C, I2C-Temperatursensor, ESP32', want: { source: 'battery', mcu: 'esp32s3', features: ['lipo', 'i2c'] } },
  { text: 'USB-Seriell-Adapter ohne Mikrocontroller, USB-C, mit Stiftleiste für RX TX', want: { source: 'usb', mcu: 'none', features: ['usb-serial'] } },
  { text: 'Lüftersteuerung: 4 PWM-Lüfter 12 V, Netzteil 12 V, ESP32 mit App', want: { source: 'dc', vMax: [12, 15], mcu: 'esp32s3', features: ['load'], counts: { load: 4 } } },
  { text: 'Gartenbewässerung: drei Magnetventile 24 V AC... nein DC, gesteuert übers Handy, Versorgung 24 Volt Gleichspannung', want: { source: 'dc', vMax: [24, 30], mcu: 'esp32s3', features: ['load'], counts: { load: 3 } } },
  { text: 'Ein Board das per CAN mit dem Auto redet, Bordnetz 12V, plus eine LED', want: { source: 'dc', vMax: [12, 16], mcu: 'esp32s3', features: ['can', 'led'], counts: { led: 1 } } },
  { text: 'Kleiner Roboter, zwei Motoren mit 5 Volt, versorgt über eine Powerbank per USB', want: { source: 'usb', mcu: 'esp32s3', features: ['motor'], counts: { motor: 2 } } },
  { text: 'I want a USB-C powered board with an ESP32 that drives a 12 V LED strip via a MOSFET; the strip has its own 12 V supply', want: { source: 'usb', mcu: 'esp32s3', features: ['load'], counts: { load: 1 } } }
]

function grade(r: Requirements, w: Case['want']): { pts: number; max: number; miss: string[] } {
  const miss: string[] = []
  let pts = 0, max = 0
  const chk = (ok: boolean, what: string) => { max++; if (ok) pts++; else miss.push(what) }
  chk(r.power.source === w.source, `Quelle ${r.power.source}≠${w.source}`)
  if (w.vMax) chk(r.power.vMax >= w.vMax[0] && r.power.vMax <= w.vMax[1], `vMax ${r.power.vMax}`)
  chk(r.mcu === w.mcu, `mcu ${r.mcu}`)
  for (const f of w.features) chk(r.features.includes(f), `fehlt ${f}`)
  const extra = r.features.filter(f => !w.features.includes(f) && f !== 'wifi' && f !== 'led')
  chk(extra.length === 0, `zu viel ${extra.join(',')}`)
  for (const [k, v] of Object.entries(w.counts ?? {})) chk(r.counts[k as keyof Requirements['counts']] === v, `${k}=${r.counts[k as keyof Requirements['counts']]}`)
  if (w.loadCurrent) chk(Math.abs((r.loadCurrent ?? 0) - w.loadCurrent) < 0.05, `loadCurrent ${r.loadCurrent}`)
  if (w.motorVoltage) chk(Math.abs((r.motorVoltage ?? 0) - w.motorVoltage) < 0.05, `motorVoltage ${r.motorVoltage}`)
  return { pts, max, miss }
}

const model = process.argv[2] ?? 'qwen3:14b', base = process.argv[3] ?? 'http://127.0.0.1:11434'
const server = { id: 'ollama', name: 'Ollama', kind: 'ollama' as const, base }
let sum = { parser: 0, model: 0, merged: 0, max: 0 }, secs = 0
console.log(`Modell ${model}\n`)
for (const c of CASES) {
  const p = parseRequirements(c.text)
  const t0 = Date.now()
  let m: Requirements | null = null, err = ''
  try { m = coerceRequirements(await localUnderstand({ server, model, text: c.text, signal: AbortSignal.timeout(180000) }), p.req) } catch (e) { err = (e as Error).message }
  const s = (Date.now() - t0) / 1000; secs += s
  const gp = grade(p.req, c.want), gm = m ? grade(m, c.want) : { pts: 0, max: gp.max, miss: ['Fehler: ' + err] }, gx = m ? grade(mergeRequirements(m, p.req, p.known), c.want) : gp
  sum = { parser: sum.parser + gp.pts, model: sum.model + gm.pts, merged: sum.merged + gx.pts, max: sum.max + gp.max }
  console.log(`${c.text.slice(0, 70)}\n  Parser ${gp.pts}/${gp.max} ${gp.miss.join('; ')}\n  Modell ${gm.pts}/${gm.max} ${gm.miss.join('; ')} (${s.toFixed(1)} s)\n  zusammen ${gx.pts}/${gx.max} ${gx.miss.join('; ')}`)
}
console.log(`\nSumme: Parser ${sum.parser}/${sum.max}, Modell ${sum.model}/${sum.max}, zusammen ${sum.merged}/${sum.max}; ${(secs / CASES.length).toFixed(1)} s je Auftrag`)
