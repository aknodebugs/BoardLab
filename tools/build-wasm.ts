// Rust-Rechenkerne (native/kernels) zu WebAssembly bauen und als TypeScript-Modul einbetten:
//   npx tsx tools/build-wasm.ts
// Das erzeugte src/core/native/kernels.wasm.gen.ts wird mit eingecheckt – so läuft BoardLab (Tests, App, Web-Vorschau,
// MCP-Server) auch auf Rechnern ohne Rust. Nach jeder Änderung an native/kernels neu bauen.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'

const root = join(import.meta.dirname, '..')
const crate = join(root, 'native', 'kernels')
const cargoHome = join(homedir(), '.cargo', 'bin')
const cargo = existsSync(join(cargoHome, 'cargo.exe')) ? join(cargoHome, 'cargo.exe') : 'cargo'
execFileSync(cargo, ['build', '--release', '--target', 'wasm32-unknown-unknown'], { cwd: crate, stdio: 'inherit' })
const wasm = readFileSync(join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'boardlab_kernels.wasm'))
const sha = createHash('sha256').update(wasm).digest('hex').slice(0, 16)
writeFileSync(join(root, 'src', 'core', 'native', 'kernels.wasm.gen.ts'),
  `// Erzeugt von tools/build-wasm.ts aus native/kernels – nicht von Hand ändern.\n` +
  `export const WASM_SHA = '${sha}'\n` +
  `export const WASM_B64 = '${wasm.toString('base64')}'\n`)
console.log(`kernels.wasm: ${(wasm.length / 1024).toFixed(1)} KiB, sha ${sha}`)
