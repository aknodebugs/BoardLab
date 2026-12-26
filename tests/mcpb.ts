// Claude-Erweiterung (.mcpb): bauen, auspacken und so starten, wie es die Claude-Desktop-App und das installierte BoardLab tun –
// ohne node_modules, mit leerem Profil, in Ordnern mit Leerzeichen und Umlauten.
//   npx tsx tests/mcpb.ts
import './fixtures/heim'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { miniPdf, row } from './fixtures/minipdf'
import { Session } from '../src/mcp/session'
import { connectClaude, serverEntry, testClaude, type Places } from '../src/main/claudeConnect'
// @ts-expect-error Bauskript ohne Typen
import * as mcpb from '../tools/mcpb.mjs'

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>
type Tool = { name: string; description: string }
const { makeMcpb, unpack, launchOf, withServer, icon512, manifestOf } = mcpb as {
  makeMcpb: (dir: string) => Promise<{ file: string; stage: string; size: number; check: { tools: number; ready: number; drc: unknown } }>
  unpack: (file: string, dir: string) => void
  launchOf: (dir: string, profile: string, folders?: string[]) => { command: string; args: string[]; env: Record<string, string>; cwd: string; manifest: any }
  withServer: <T>(cmd: object, use: (client: any, call: Call) => Promise<T>) => Promise<T>
  icon512: (png: Uint8Array) => Buffer
  manifestOf: (tools: Tool[]) => any
}
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
if (!existsSync('resources/grundbibliothek/index/symbols.json')) { console.log('(Grundbibliothek fehlt – Test übersprungen)'); process.exit(0) }
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-erweiterung-'))), pkg = JSON.parse(readFileSync('package.json', 'utf8'))

try {
  console.log('Bauen')
  const built = await makeMcpb(join(root, 'dist'))
  ok(existsSync(built.file) && built.file.endsWith(`BoardLab-Claude-${pkg.version}.mcpb`) && built.size < 8e6, `Paket ${(built.size / 1048576).toFixed(2).replace('.', ',')} MB, Selbstprüfung mit ${built.check.tools} Werkzeugen nach ${built.check.ready} ms`)

  console.log('Manifest')
  const dir = join(root, 'Meine Erweiterungen für Claude', 'boardlab'), profile = join(root, 'Prüf Profil')
  unpack(built.file, dir); mkdirSync(profile, { recursive: true })
  const run = launchOf(dir, profile), m = run.manifest
  ok(m.manifest_version === '0.3' && m.version === pkg.version && ['name', 'version', 'description', 'author', 'server'].every(k => m[k]) && m.author.name, 'Pflichtfelder und Version aus package.json')
  ok(m.server.type === 'node' && existsSync(join(dir, m.server.entry_point)) && m.server.mcp_config.args[0] === '${__dirname}/' + m.server.entry_point, 'Einstiegsdatei liegt im Paket')
  ok(m.tools.length === built.check.tools && m.tools.every((t: Tool) => t.name && t.description.length > 10) && new Set(m.tools.map((t: Tool) => t.name)).size === m.tools.length, `${m.tools.length} Werkzeuge mit Beschreibung, vom Server selbst gemeldet`)
  ok(Object.values(manifestOf([]).user_config as Record<string, { required: boolean }>).every(f => f.required === false) && JSON.stringify(m.compatibility.platforms) === '["win32"]', 'alle Einstellfelder sind freiwillig')
  const png = readFileSync(join(dir, 'icon.png'))
  ok(png.readUInt32BE(16) === 512 && png.readUInt32BE(20) === 512 && png.equals(icon512(readFileSync('resources/icon.png'))), 'Symbol 512 × 512')
  ok(['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'grundbibliothek/LIESMICH.md', 'grundbibliothek/kicad-symbols-master/LICENSE.md'].every(f => existsSync(join(dir, f))) && !existsSync(join(dir, 'node_modules')), 'Lizenzen dabei, keine node_modules')

  console.log('Gestartet wie von der Claude-Desktop-App')
  ok(run.env.BOARDLAB_LIB === '${user_config.library}' && run.args[1] === '${user_config.folders}', '(leere Felder: die Platzhalter kommen unverändert an)')
  const docs = join(profile, 'Documents', 'BoardLab'), more = join(root, 'Kunden Aufträge ß')
  mkdirSync(docs, { recursive: true }); mkdirSync(more)
  await withServer(run, async (_c, call) => {
    await call('open_project', { path: 'demo' })
    const s = new Session(); s.openProject({ path: join(process.cwd(), 'resources', 'demo.kicad_pcb') })
    const here = JSON.stringify((s as unknown as { runDrc: (a: object) => unknown }).runDrc({})), there = JSON.stringify(await call('run_drc'))
    ok(here === there, 'Regelprüfung der Beispielplatine wie aus dem Quelltext: ' + there.slice(0, 90))
    const lib = await call('search_library', { query: 'R_0603', kind: 'footprint', limit: 2 })
    ok(/Grundbibliothek/.test(JSON.stringify(lib)), 'Bibliothek: die mitgelieferte, ehrlich als solche benannt')
    // pdf.js lädt seinen Arbeitsteil erst zur Laufzeit – er muss im Bündel stecken
    const T = (x: number, y: number, s: string, size = 9) => ({ x, y, s, size })
    const pdf = join(docs, 'Datenblatt.pdf')
    writeFileSync(pdf, miniPdf([[T(60, 740, 'Absolute Maximum Ratings', 13), ...row(720, [[340, 'MIN'], [400, 'MAX'], [460, 'UNIT']]), ...row(700, [[60, 'VIN to GND'], [338, '-0.3'], [400, '40'], [460, 'V']])]] as never))
    const d = await call('datasheet_import', { path: pdf }).then(r => JSON.stringify(r), e => 'FEHLER ' + (e as Error).message)
    ok(!d.startsWith('FEHLER') && /40/.test(d), 'Datenblatt (PDF) gelesen: ' + d.slice(0, 120))
    await call('save_project', { path: join(docs, 'Größe.boardlab') })
    ok(existsSync(join(docs, 'Größe.boardlab')), 'ohne Angabe darf in Dokumente\\BoardLab gespeichert werden')
    ok(!!await call('save_project', { path: join(more, 'x.boardlab') }).then(() => '', e => (e as Error).message) && !existsSync(join(more, 'x.boardlab')), '… und nicht in einen anderen Ordner')
  })
  await withServer(launchOf(dir, profile, [more, docs]), async (_c, call) => {
    await call('open_project', { path: 'demo' }); await call('save_project', { path: join(more, 'x.boardlab') })
    ok(existsSync(join(more, 'x.boardlab')), 'zwei freigegebene Ordner aus den Einstellungen gelten')
  })

  console.log('Gestartet wie vom installierten BoardLab')
  // Aufbau wie im Programmordner (tools/dist.mjs): resources/mcp mit dem Server, resources/grundbibliothek daneben
  const exe = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
  if (process.platform !== 'win32' || !existsSync(exe)) console.log('  (Electron für Windows fehlt – übersprungen)')
  else {
    const res = join(root, 'Programme', 'BoardLab ü', 'resources')
    for (const f of ['package.json', 'server/index.js', 'server/manifold.wasm', 'demo.kicad_pcb']) { mkdirSync(join(res, 'mcp', 'server'), { recursive: true }); copyFileSync(join(built.stage, f), join(res, 'mcp', f)) }
    const want = serverEntry({ packaged: true, execPath: exe, resourcesPath: res, projectDir: '' })
    mkdirSync(join(profile, 'Claude'))
    const p: Places = { env: { ...process.env, APPDATA: profile, LOCALAPPDATA: join(profile, 'Local') }, home: profile, claudeExe: null, dataDir: profile }
    const c = await connectClaude('desktop', p, want, ''), t = await testClaude('desktop', p)
    ok(c.ok && t.ok && t.tools === built.check.tools, `eingetragener Befehl über Electron als Node: ${t.text}`)
  }
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
