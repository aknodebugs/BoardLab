// Sprachmodell-Teile des autonomen Entwurfs: Auftrag → Anforderungen (strukturiert) und Einschätzung (Text).
// Lokal über Ollama mit JSON-Schema als „format" (strukturierte Ausgabe, auch kleine Modelle halten sich daran),
// bei OpenAI-kompatiblen Servern über response_format. Claude (Abo) bekommt dieselbe Aufgabe als Text.
import type { LocalServer } from './local'
import { thinkFor } from './local'
import { REQUIREMENTS_SCHEMA } from '../core/design/requirements'

export const UNDERSTAND_PROMPT = [
  'Du bist Entwicklungsingenieur für Elektronik. Lies den Auftrag für eine Leiterplatte und gib die Anforderungen als JSON nach dem Schema aus.',
  'Regeln:',
  '- name: kurzer Projektname ohne Leerzeichen (z. B. "CAN-Relais").',
  '- power.source: "usb" bei USB/USB-C, "battery" nur bei einer einzelnen Li-Ion-/LiPo-Zelle, sonst "dc" (Netzteil, Klemme, Bordnetz, mehrzellige Akkus wie 2S = 7,4 V nominal, voll 8,4 V).',
  '- Nur Funktionen nennen, die im Auftrag stehen – nichts dazu erfinden (kein usb-serial oder i2c, wenn davon keine Rede ist).',
  '- power.vMin/vMax: Bereich der Eingangsspannung in Volt (Netzteil ±10 %, USB 4,5–5,5).',
  '- rails: welche Versorgungen auf der Platine gebraucht werden (3.3 für den ESP32; 5, wenn 5-V-Verbraucher genannt sind).',
  '- mcu: "esp32s3", wenn ein Mikrocontroller, WLAN, Bluetooth, „steuern", „App" oder Firmware gemeint ist; sonst "none" (z. B. reiner Spannungsregler). Ein anderer Mikrocontroller (STM32, ATmega, RP2040 …) gehört in missing.',
  '- features: nur, was ausdrücklich gemeint ist. Relais, Ventile, Pumpen, Lüfter, LED-Streifen = "load"; DC-Motoren = "motor"; Sensoren mit I2C = "i2c"; Status-LEDs = "led"; USB-Seriell-Wandler = "usb-serial"; Laden eines Li-Ion-Akkus = "lipo".',
  '- counts: Anzahl LEDs, Lastausgänge und Motoren (Spannungsangaben wie „12 V" sind keine Anzahl).',
  '- loadCurrent: Strom je Lastausgang in A, wenn genannt; motorVoltage: Motorspannung in V, wenn genannt.',
  '- qty: Stückzahl, sonst 5.',
  '- board: nur ausfüllen, wenn der Auftrag Maße oder Lagen nennt; sonst leer lassen.',
  '- missing: was der Auftrag verlangt, der Baukasten aber nicht bauen kann – je ein kurzer Eintrag „Stichwort: Grund" (z. B. "SD-Karte: kein Kartenhalter im Baukasten", "STM32: nur ESP32-S3 im Baukasten"). Der Baukasten kann nur: ESP32-S3 (WLAN/Bluetooth, USB), Versorgung über USB-C, Klemme oder eine Li-Ion-Zelle mit Laderegler, Regler für 3,3 V und 5 V, Status-LEDs, Lastausgänge (MOSFET, bis 3 A), Treiber für DC-Motoren, CAN, RS-485, I2C-Stecker für Sensoren, Taster, Optokoppler-Eingänge, einen Signaleingang. Nicht nennen: Gehäuse, Firmware, Kabel und Sensoren, die an den I2C-Stecker passen. Fehlt nichts: [].',
  'Gib nur das JSON aus.'
].join('\n')

/** JSON aus Modelltext holen: ganzer Text, ```json-Block oder das erste {...}. */
export function parseJsonLoose(t: string): unknown {
  const s = t.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(s)
  for (const c of [s, fence?.[1] ?? '', s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)]) {
    if (!c.trim()) continue
    try { return JSON.parse(c) } catch { /* nächster Versuch */ }
  }
  throw new Error('kein JSON in der Antwort')
}

async function localCall(o: { server: LocalServer; model: string; system: string; user: string; schema?: object; signal: AbortSignal; f?: typeof fetch; temperature?: number }): Promise<string> {
  const f = o.f ?? fetch, ollama = o.server.kind === 'ollama'
  const messages = [{ role: 'system', content: o.system }, { role: 'user', content: o.user }]
  const body = ollama
    ? { model: o.model, messages, stream: false, ...(o.schema ? { format: o.schema } : {}), options: { temperature: o.temperature ?? 0.1, num_ctx: 8192 }, keep_alive: '30m', ...thinkFor(o.model, false) }
    : { model: o.model, messages, stream: false, temperature: o.temperature ?? 0.1, ...(o.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'anforderungen', schema: o.schema } } } : {}) }
  const r = await f(o.server.base + (ollama ? '/api/chat' : '/v1/chat/completions'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: o.signal })
  if (!r.ok) throw new Error(`lokaler Server ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`)
  const j = await r.json() as { message?: { content?: string }; choices?: { message?: { content?: string } }[] }
  return (ollama ? j.message?.content : j.choices?.[0]?.message?.content) ?? ''
}

/** Auftrag → Anforderungen mit einem lokalen Modell. */
export async function localUnderstand(o: { server: LocalServer; model: string; text: string; signal: AbortSignal; f?: typeof fetch }): Promise<unknown> {
  return parseJsonLoose(await localCall({ ...o, system: UNDERSTAND_PROMPT, user: o.text, schema: REQUIREMENTS_SCHEMA }))
}
/** Einschätzung als Text mit einem lokalen Modell. */
export async function localAssess(o: { server: LocalServer; model: string; prompt: string; signal: AbortSignal; f?: typeof fetch }): Promise<string> {
  return (await localCall({ ...o, system: 'Antworte auf Deutsch, sachlich und knapp.', user: o.prompt, temperature: 0.3 })).replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}
/** Beliebige Aufgabe mit JSON-Schema (Mitdenken, Deutung von Nachträgen) mit einem lokalen Modell. */
export async function localJson(o: { server: LocalServer; model: string; prompt: string; schema: object; signal: AbortSignal; f?: typeof fetch }): Promise<unknown> {
  return parseJsonLoose(await localCall({ ...o, system: 'Du bist erfahrener Elektronikentwickler. Antworte nur mit JSON nach dem Schema, Texte auf Deutsch.', user: o.prompt, temperature: 0.2 }))
}
/** Dieselbe Aufgabe für Claude (ohne Werkzeuge): Schema im Text – nur einmal, wenn die Aufgabe es schon nennt (revisePrompt). */
export const claudeJsonPrompt = (prompt: string, schema: object) => {
  const s = JSON.stringify(schema)
  return prompt.includes(s) ? prompt : `${prompt}\n\nSchema der Antwort:\n${s}\n\nGib nur das JSON aus.`
}
/** Aufgabe für Claude (ohne Werkzeuge): Schema im Text, Antwort nur JSON. */
export const claudeUnderstandPrompt = (text: string) => `${UNDERSTAND_PROMPT}\n\nSchema:\n${JSON.stringify(REQUIREMENTS_SCHEMA)}\n\nAuftrag:\n${text}`
