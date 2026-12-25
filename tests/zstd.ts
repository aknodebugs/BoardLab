// Prüft den Zstandard-Entpacker (eingebettete 3D-Modelle in KiCad-Dateien) gegen den Packer von Node.
import * as zlib from 'node:zlib'
import { unzstd } from '../src/core/zstd'

let fail = 0
const ok = (name: string, cond: boolean, info = '') => { console.log((cond ? 'ok   ' : 'FEHLER ') + name + (info ? ' – ' + info : '')); if (!cond) fail++ }
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0
const pack = (zlib as unknown as { zstdCompressSync?: (b: Uint8Array, o?: object) => Buffer }).zstdCompressSync
const enc = (s: string) => new TextEncoder().encode(s)

// feste Beispiele (mit `zstd` gepackt), damit die Prüfung auch ohne Packer im System läuft
const fixed: [string, string][] = [
  ['', '28b52ffd2000010000'],
  ['BoardLab', '28b52ffd2008410000426f6172644c6162']
]
for (const [text, hex] of fixed) ok(`fest: „${text}"`, same(unzstd(Uint8Array.from(Buffer.from(hex, 'hex'))), enc(text)))

let seed = 7
const rnd = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const samples: [string, Uint8Array][] = [
  ['eine Farbe', new Uint8Array(200000).fill(65)],
  ['Zufall', Uint8Array.from({ length: 70000 }, () => rnd() * 256)],
  ['wenige Zeichen', Uint8Array.from({ length: 300000 }, () => 48 + rnd() * rnd() * 10)],
  ['STEP-ähnlich', enc(Array.from({ length: 30000 }, (_, i) => `#${i}=CARTESIAN_POINT('',(${(rnd() * 20).toFixed(3)},${(rnd() * 5).toFixed(3)},${(i % 17) / 4}));`).join('\n'))],
  ['kurz', enc('ab')],
  ['Umlaute', enc('Größe Übergang Öffnung '.repeat(50))]
]
if (pack) {
  const C = zlib.constants as unknown as Record<string, number>
  for (const [name, data] of samples) for (const level of [1, 3, 9, 19]) {
    const z = pack(data, { params: { [C.ZSTD_c_compressionLevel]: level, [C.ZSTD_c_checksumFlag]: level === 3 ? 1 : 0 } })
    let good = false, why = ''
    try { good = same(unzstd(new Uint8Array(z)), data) } catch (e) { why = String(e) }
    ok(`${name}, Stufe ${level}`, good, why || `${z.length} → ${data.length} Byte`)
  }
  const two = Buffer.concat([pack(enc('eins ')), pack(enc('zwei'))])
  ok('zwei Abschnitte hintereinander', same(unzstd(new Uint8Array(two)), enc('eins zwei')))
  // beschädigt: eigener Fehler oder richtige Länge (ohne Prüfsumme fällt ein falscher Buchstabe nicht auf), nie ein Absturz
  const z = new Uint8Array(pack(samples[3][1])); let thrown = 0, odd = ''
  for (let k = 0; k < 60; k++) { const c = z.slice(); c[4 + Math.floor(rnd() * (c.length - 4))] ^= 1 + Math.floor(rnd() * 255); try { if (unzstd(c).length !== samples[3][1].length) odd = 'falsche Länge' } catch (e) { if (/Zstandard/.test(String(e))) thrown++; else odd = String(e) } }
  ok('beschädigte Daten: eigener Fehler oder richtige Länge', !odd && thrown > 15, odd || `${thrown} von 60 abgelehnt`)
  let cut = 0; for (const n of [3, 10, 200, z.length - 1]) try { unzstd(z.slice(0, n)) } catch { cut++ }
  ok('abgeschnittene Daten werden erkannt', cut === 4, `${cut} von 4`)
  let big = ''; try { unzstd(new Uint8Array(pack(samples[0][1])), 1000) } catch (e) { big = String(e) }
  ok('Größe ist begrenzt', /zu groß/.test(big))
} else console.log('Dieses Node kann nicht mit Zstandard packen – nur die festen Beispiele geprüft.')

if (fail) { console.error(fail + ' Fehler'); process.exit(1) }
console.log('Zstandard: alles in Ordnung')
