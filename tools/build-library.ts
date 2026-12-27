// Baut den Suchindex der Bauteilbibliothek: npx tsx tools/build-library.ts [Bibliotheksordner]
// Erwartet darin die entpackten KiCad-Bibliotheken (kicad-footprints-*, kicad-symbols-*, kicad-packages3D-*)
// und schreibt index/footprints.json und index/symbols.json.
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baseOf, joinChain, kicadModelRel, parseKicadSymbols, type FpRow, type LibSymbol, type SymRow } from '../src/core/library/kicadLib'

const root = resolve(process.argv[2] ?? process.env.BOARDLAB_LIB ?? join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'BoardLab-Bibliothek'))
const sub = async (prefix: string) => (await readdir(root)).find(n => n.toLowerCase().startsWith(prefix))

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let k = 0
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const i = k++; out[i] = await fn(items[i]) } }))
  return out
}
const unesc = (s: string | undefined) => (s ?? '').replace(/\\(.)/g, '$1')

async function main() {
  if (!existsSync(root)) throw new Error('Bibliotheksordner nicht gefunden: ' + root)
  const t0 = Date.now()
  await mkdir(join(root, 'index'), { recursive: true })

  // 3D-Modelle
  const have3d = new Set<string>()
  const d3 = await sub('kicad-packages3d')
  if (d3) {
    const dirs = (await readdir(join(root, d3))).filter(d => d.endsWith('.3dshapes'))
    await pool(dirs, 16, async d => { for (const f of await readdir(join(root, d3, d))) if (/\.step$/i.test(f)) have3d.add(`${d}/${f.replace(/\.step$/i, '')}`) })
  }
  console.log(`3D-Modelle: ${have3d.size}`)

  // Footprints
  const fpRows: FpRow[] = []
  const dFp = await sub('kicad-footprints')
  if (dFp) {
    const libs = (await readdir(join(root, dFp))).filter(d => d.endsWith('.pretty'))
    const files = (await pool(libs, 16, async d => (await readdir(join(root, dFp, d))).filter(f => f.endsWith('.kicad_mod')).map(f => [d, f] as const))).flat()
    const rows = await pool(files, 24, async ([d, f]): Promise<FpRow> => {
      const t = await readFile(join(root, dFp, d, f), 'utf8')
      const nums = new Set<string>()
      for (const m of t.matchAll(/\(pad "([^"]*)" (\w+)/g)) if (m[1] && m[2] !== 'np_thru_hole') nums.add(m[1])
      const model = kicadModelRel(/\(model "([^"]+)"/.exec(t)?.[1] ?? '')
      return [d.replace(/\.pretty$/, ''), f.replace(/\.kicad_mod$/, ''), unesc(/\(descr "((?:[^"\\]|\\.)*)"/.exec(t)?.[1]), unesc(/\(tags "((?:[^"\\]|\\.)*)"/.exec(t)?.[1]),
        nums.size, /\(pad "[^"]*" thru_hole/.test(t) ? 1 : 0, model, model && have3d.has(model) ? 1 : 0]
    })
    fpRows.push(...rows)
  }
  fpRows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  await writeFile(join(root, 'index', 'footprints.json'), JSON.stringify({ v: 1, built: new Date().toISOString(), items: fpRows }))
  console.log(`Footprints: ${fpRows.length}, davon mit 3D-Modell: ${fpRows.filter(r => r[7]).length}`)

  // Symbole (je Symbol eine Datei in <Bibliothek>.kicad_symdir, ältere Stände: eine .kicad_sym je Bibliothek)
  const symRows: SymRow[] = []
  const dSym = await sub('kicad-symbols')
  let bad = 0
  if (dSym) {
    const top = await readdir(join(root, dSym))
    const files: (readonly [string, string, string])[] = []
    for (const f of top.filter(n => n.endsWith('.kicad_sym'))) files.push([f.replace(/\.kicad_sym$/, ''), join(root, dSym, f), ''])
    const dirs = top.filter(n => n.endsWith('.kicad_symdir'))
    files.push(...(await pool(dirs, 16, async d => (await readdir(join(root, dSym, d))).filter(f => f.endsWith('.kicad_sym')).map(f => [d.replace(/\.kicad_symdir$/, ''), join(root, dSym, d, f), f.replace(/\.kicad_sym$/, '')] as const))).flat())
    const parsed = await pool(files, 24, async ([lib, path, file]) => {
      try { return parseKicadSymbols(await readFile(path, 'utf8')).map(s => ({ lib, file, s })) } catch { bad++; return [] }
    })
    const all = parsed.flat()
    const byId = new Map(all.map(x => [`${x.lib}:${x.s.name}`, x.s]))
    // über alle Stufen der Ableitung (MAX485E → MAX481E → LTC2850xS8)
    const pinsOf = (lib: string, s: LibSymbol) => { const chain = [s]; try { for (let b = baseOf(chain, lib); b; b = baseOf(chain, lib)) { const p = byId.get(`${lib}:${b}`); if (!p) return 0; chain.push(p) } } catch { return 0 } return joinChain(chain).pins.length }
    for (const { lib, file, s } of all) {
      const p = s.props
      symRows.push([lib, s.name, p.Description ?? p.ki_description ?? '', p.ki_keywords ?? '', p.Footprint ?? '', /^(~|)$/.test(p.Datasheet ?? '') ? '' : p.Datasheet,
        pinsOf(lib, s), s.extends, file === '' ? '*' : file === s.name ? '' : file])
    }
  }
  symRows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  await writeFile(join(root, 'index', 'symbols.json'), JSON.stringify({ v: 1, built: new Date().toISOString(), items: symRows }))
  console.log(`Symbole: ${symRows.length}, davon mit Datenblatt-Link: ${symRows.filter(r => r[5]).length}${bad ? `, ${bad} Dateien nicht lesbar` : ''}`)
  console.log(`Fertig nach ${Math.round((Date.now() - t0) / 1000)} s → ${join(root, 'index')}`)
}
main().catch(e => { console.error(e.message); process.exit(1) })
