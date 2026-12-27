// Beim Laden der Rechenkerne schaltet BoardLab eine Einstellung der JavaScript-Maschine um. In Node ist das nötig, in Electron
// (App und MCP-Server) reißt es ab Version 45 das Programm mit. Geprüft wird je ein eigener Prozess.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
let bad = 0
const ok = (c: boolean, t: string) => { console.log((c ? 'ok      ' : 'FEHLER  ') + t); if (!c) bad++ }
const file = pathToFileURL(join(import.meta.dirname, '..', 'src', 'core', 'native', 'kernels.ts')).href
const run = (electron: boolean) => execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
  ${electron ? `Object.defineProperty(process.versions, 'electron', { value: '45.0.0' })` : ''}
  const v8 = process.getBuiltinModule('v8'); let n = 0; const old = v8.setFlagsFromString; v8.setFlagsFromString = f => { n++; old(f) }
  const { kernels } = await import(${JSON.stringify(file)}); console.log((kernels() ? 'kern' : 'kein') + ' ' + n)`], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' }).trim()
const node = run(false), el = run(true)
ok(node === 'kern 1', 'Node: Kerne geladen, Einstellung umgeschaltet (' + node + ')')
ok(el === 'kern 0', 'Electron: Kerne geladen, Einstellung bleibt unberührt (' + el + ')')
console.log(bad ? `${bad} Fehler` : 'Einstellung der Rechenkerne: alles in Ordnung'); process.exit(bad ? 1 : 0)
