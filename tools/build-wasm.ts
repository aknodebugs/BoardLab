// Rust-Rechenkerne (native/kernels) zu WebAssembly bauen und als TypeScript-Modul einbetten:
//   npx tsx tools/build-wasm.ts            bauen
//   npx tsx tools/build-wasm.ts --pruefen  nur nachsehen, ob das Modul zum Rust-Quelltext gehört (ohne Rust; Rückgabe 1 = nein)
// Das erzeugte src/core/native/kernels.wasm.gen.ts wird mit eingecheckt – so läuft BoardLab (Tests, App, Web-Vorschau,
// MCP-Server) auch auf Rechnern ohne Rust. Nach jeder Änderung an native/kernels neu bauen.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { isFile, onPath } from '../src/net/programs'

const root = join(import.meta.dirname, '..')
const crate = join(root, 'native', 'kernels')
const genFile = join(root, 'src', 'core', 'native', 'kernels.wasm.gen.ts')

/** Prüfsumme über alles, was das Ergebnis bestimmt – Zeilenenden zählen nicht (Git stellt sie je Rechner anders ein). */
export function kernelSource(dir = crate): string {
  const h = createHash('sha256')
  const add = (name: string) => h.update(name + '\0' + readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n') + '\0')
  for (const f of ['Cargo.toml', 'Cargo.lock', '.cargo/config.toml']) if (isFile(join(dir, f))) add(f)
  for (const f of (readdirSync(join(dir, 'src'), { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => f.endsWith('.rs')).sort()) add('src/' + f)
  return h.digest('hex').slice(0, 16)
}
/** Gehört das eingebettete WebAssembly zum Rust-Quelltext? Rückgabe: Meldung, '' = ja */
export function kernelsOutdated(gen = readFileSync(genFile, 'utf8'), dir = crate): string {
  const from = /WASM_SOURCE = '([0-9a-f]+)'/.exec(gen)?.[1]
  return from === kernelSource(dir) ? '' : `Die Rechenkerne (src/core/native/kernels.wasm.gen.ts) ${from ? 'gehören zu einem anderen' : 'nennen nicht ihren'} Stand von native/kernels – neu bauen: npm run build:wasm`
}

function build() {
  const name = process.platform === 'win32' ? 'cargo.exe' : 'cargo'
  const cargo = [process.env.CARGO_HOME, join(homedir(), '.cargo')].map(d => d ? join(d, 'bin', name) : '').find(isFile) ?? onPath([name])
  if (!cargo) throw new Error('Rust (cargo) nicht gefunden – von https://rustup.rs installieren, dann: rustup target add wasm32-unknown-unknown')
  const source = kernelSource(), target = join(crate, 'target') // fester Ort: CARGO_TARGET_DIR legte das Ergebnis sonst woandershin
  execFileSync(cargo, ['build', '--release', '--target', 'wasm32-unknown-unknown', '--target-dir', target], { cwd: crate, stdio: 'inherit' })
  const wasm = readFileSync(join(target, 'wasm32-unknown-unknown', 'release', 'boardlab_kernels.wasm'))
  const sha = createHash('sha256').update(wasm).digest('hex').slice(0, 16)
  writeFileSync(genFile,
    `// Erzeugt von tools/build-wasm.ts aus native/kernels – nicht von Hand ändern.\n` +
    `/** Stand des Rust-Quelltexts, aus dem es gebaut ist (tools/build-wasm.ts --pruefen) */\n` +
    `export const WASM_SOURCE = '${source}'\n` +
    `export const WASM_SHA = '${sha}'\n` +
    `export const WASM_B64 = '${wasm.toString('base64')}'\n`)
  console.log(`kernels.wasm: ${(wasm.length / 1024).toFixed(1)} KiB, sha ${sha}, Quelltext ${source}`)
}

// nicht, wenn tools/release.ts oder ein Test nur die Funktionen holt
if (/^build-wasm(\.ts)?$/i.test(basename(process.argv[1] ?? ''))) {
  if (process.argv.includes('--pruefen')) {
    const why = kernelsOutdated()
    console.log(why || 'Die Rechenkerne gehören zum aktuellen Rust-Quelltext.')
    process.exitCode = why ? 1 : 0
  } else build()
}
