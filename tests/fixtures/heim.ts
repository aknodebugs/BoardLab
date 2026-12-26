// Als Erstes einbinden, wenn ein Test den MCP-Server startet: Auch einzeln aufgerufen darf er nichts nach %USERPROFILE%\.boardlab
// schreiben und sich nicht an einem offenen BoardLab-Fenster melden.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (!process.env.BOARDLAB_HOME) {
  const dir = process.env.BOARDLAB_HOME = mkdtempSync(join(tmpdir(), 'boardlab-heim-'))
  process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }) } catch { /* noch offen */ } })
}
process.env.BOARDLAB_LIVE_FILE ||= 'aus'
// Kein Test öffnet je das installierte BoardLab
process.env.BOARDLAB_APP ??= 'aus'
