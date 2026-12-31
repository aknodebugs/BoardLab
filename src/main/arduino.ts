// Übersetzen mit dem arduino-cli, das der Nutzer installiert hat: Anfragen der Oberfläche an net/arduinoCli.ts. Gesucht und gestartet wird
// es erst, wenn der Nutzer im Bereich Firmware „Arduino-Umgebung" wählt; je Programm läuft höchstens eine Übersetzung.
import { app, ipcMain } from 'electron'
import { AVR_CHIPS, type AvrChip } from '../core/firmware/avrChips'
import { cliInfo, gehtNicht, uebersetze, type CliInfo } from '../net/arduinoCli'

export function registerArduino(): void {
  let info: Promise<CliInfo | null> | undefined, laeuft: AbortController | undefined
  const chipOf = (x: unknown): AvrChip | undefined => typeof x === 'string' && Object.hasOwn(AVR_CHIPS, x) ? x as AvrChip : undefined
  ipcMain.handle('arduino:stand', async (_e, chip: unknown) => {
    info = cliInfo(); const i = await info
    return i && { version: i.version, kern: i.kerne['arduino:avr'] ?? '', grund: gehtNicht(i, chipOf(chip)) }
  })
  ipcMain.handle('arduino:uebersetze', async (_e, a: { src?: unknown; chip?: unknown; takt?: unknown }) => {
    const nein = (t: string) => ({ ok: false, fehler: [t], warnungen: [], womit: 'arduino-cli' }), chip = chipOf(a?.chip), i = await (info ??= cliInfo())
    if (!i) return nein('Auf diesem Rechner ist keine Arduino-Umgebung (arduino-cli) gefunden.')
    if (!chip || typeof a.src !== 'string' || typeof a.takt !== 'number') return nein('Der Auftrag ist unvollständig.')
    if (laeuft) return nein('Es läuft schon eine Übersetzung.')
    laeuft = new AbortController()
    try { return await uebersetze(i, { src: a.src, chip, takt: a.takt, signal: laeuft.signal }) } finally { laeuft = undefined }
  })
  ipcMain.handle('arduino:abbrechen', () => { laeuft?.abort() })
  app.on('before-quit', () => laeuft?.abort())
}
