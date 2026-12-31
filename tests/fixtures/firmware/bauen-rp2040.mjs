// Übersetzt die Probeprogramme für den RP2040 (rp2040/probe.rs) und legt sie als UF2 unter programme/ ab. Gebraucht wird nur ein installiertes
// rustc, kein Zielpaket und keine fremde Bibliothek:   node tests/fixtures/firmware/bauen-rp2040.mjs
// Die Startstufe besteht aus Nullen mit gültiger Prüfsumme: Für den Kern genügt das, auf einem echten Controller liefe sie nicht.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const hier = dirname(fileURLToPath(import.meta.url)), LISTE = process.argv.length > 2 ? process.argv.slice(2) : ['blinken', 'dimmer', 'taster', 'pinirq', 'pio', 'hund', 'rom', 'fliess', 'absturz', 'kern2']
const lauf = (p, a) => execFileSync(p, a, { env: { ...process.env, RUSTC_BOOTSTRAP: '1' }, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim()
const wirt = /host: (\S+)/.exec(lauf('rustc', ['-vV']))[1], lld = join(lauf('rustc', ['--print', 'sysroot']), 'lib/rustlib', wirt, 'bin', process.platform === 'win32' ? 'rust-lld.exe' : 'rust-lld')
const crc = b => { let c = 0xffffffff; for (let i = 0; i < 252; i++) { c ^= b[i] << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? c << 1 ^ 0x04c11db7 : c << 1 } return c >>> 0 }
const tmp = mkdtempSync(join(tmpdir(), 'proben-'))
try {
  for (const n of LISTE) {
    const o = join(tmp, n + '.o'), elf = join(tmp, n + '.elf')
    lauf('rustc', ['--target', 'thumbv6m-none-eabi', '--emit=obj', '--crate-type=lib', '--cfg', n, '-C', 'panic=abort', '-C', 'opt-level=s', '-C', 'relocation-model=static', '-A', 'warnings', join(hier, 'rp2040/probe.rs'), '-o', o])
    lauf(lld, ['-flavor', 'gnu', '-T', join(hier, 'rp2040/speicher.ld'), '--gc-sections', '-s', o, '-o', elf])
    // Prüfsumme der Startstufe in die ELF-Datei eintragen, dann in UF2 umpacken
    const e = readFileSync(elf), v = new DataView(e.buffer, e.byteOffset, e.length), teile = []
    for (let i = 0; i < v.getUint16(44, true); i++) { const p = v.getUint32(28, true) + i * v.getUint16(42, true); if (v.getUint32(p, true) === 1 && v.getUint32(p + 16, true)) teile.push({ off: v.getUint32(p + 4, true), adr: v.getUint32(p + 12, true), len: v.getUint32(p + 16, true) }) }
    const flash = teile.filter(t => t.adr >>> 24 === 0x10), ende = Math.max(...flash.map(t => t.adr + t.len)) - 0x10000000, bild = Buffer.alloc(Math.ceil(ende / 256) * 256)
    for (const t of flash) e.copy(bild, t.adr - 0x10000000, t.off, t.off + t.len)
    bild.writeUInt32LE(crc(bild), 252); const erste = flash.find(t => t.adr === 0x10000000); e.writeUInt32LE(crc(bild), erste.off + 252)
    const anzahl = bild.length / 256, uf2 = Buffer.alloc(anzahl * 512)
    for (let i = 0; i < anzahl; i++) { const p = i * 512; [0x0a324655, 0x9e5d5157, 0x2000, 0x10000000 + i * 256, 256, i, anzahl, 0xe48bff56].forEach((x, k) => uf2.writeUInt32LE(x, p + 4 * k)); bild.copy(uf2, p + 32, i * 256, i * 256 + 256); uf2.writeUInt32LE(0x0ab16f30, p + 508) }
    writeFileSync(join(hier, 'programme', `rp2040-${n}.uf2`), uf2)
    if (n === 'blinken') { writeFileSync(elf, e); copyFileSync(elf, join(hier, 'programme', 'rp2040-blinken.elf')) }
    console.log(n, ende)
  }
} finally { rmSync(tmp, { recursive: true, force: true }) }
