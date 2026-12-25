// Baut den Vermittler zwischen Claude und dem MCP-Server (native/bruecke, Rust ohne fremde Pakete):   node tools/bruecke.mjs
// tools/dist.mjs legt ihn dem Installer bei (resources/mcp/boardlab-bruecke.exe); eingerichtet wird er erst, wenn der Nutzer
// Claude verbindet oder seine Verbindung haltbar macht (src/main/claudeConnect.ts).
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const crate = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'native', 'bruecke')
/** cargo.exe oder '' */
export const cargo = () => [process.env.CARGO_HOME, join(homedir(), '.cargo')].filter(Boolean).map(d => join(d, 'bin', 'cargo.exe')).concat((process.env.PATH ?? '').split(delimiter).filter(Boolean).map(d => join(d, 'cargo.exe'))).find(f => existsSync(f)) ?? ''

/** Bauen und einmal starten; Rückgabe: Pfad der exe. Wirft, wenn Rust fehlt oder etwas nicht stimmt. */
export function buildBridge({ quiet = false } = {}) {
  if (process.platform !== 'win32') throw new Error('Den Vermittler gibt es nur für Windows.')
  const exe = cargo()
  if (!exe) throw new Error('Rust (cargo) nicht gefunden – von https://rustup.rs installieren.')
  // fester Ort und die Einstellungen aus .cargo/config.toml: eine CARGO_TARGET_DIR oder RUSTFLAGS aus der Umgebung änderten das Ergebnis
  const { CARGO_TARGET_DIR: _t, RUSTFLAGS: _r, CARGO_ENCODED_RUSTFLAGS: _e, ...env } = process.env, target = join(crate, 'target')
  execFileSync(exe, ['build', '--release', '--locked', '--target-dir', target], { cwd: crate, env, stdio: quiet ? 'pipe' : 'inherit' })
  const out = join(target, 'release', 'boardlab-bruecke.exe')
  const version = execFileSync(out, ['--version'], { encoding: 'utf8', timeout: 20000 }).trim()
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Der Vermittler startet nicht richtig: ' + version.slice(0, 200))
  return { exe: out, version }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { const b = buildBridge(); console.log(`Vermittler ${b.version}: ${b.exe}`) }
