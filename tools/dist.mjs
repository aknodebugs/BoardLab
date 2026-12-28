// Baut den Windows-Installer: npm run dist
// Gebaut wird lokal unter %LOCALAPPDATA%\BoardLab\build (das Projekt liegt auf einem Netzlaufwerk),
// der fertige Installer wird nach release\ im Projektordner kopiert.
import { build, Platform } from 'electron-builder'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBridge } from './bruecke.mjs'
import { fileVersion, installerInclude } from './installer-nsh.mjs'
import { makeMcpb } from './mcpb.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const electronVersion = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version
const local = join(process.env.LOCALAPPDATA ?? root, 'BoardLab')
const out = join(local, 'build')
// Vorhandene Electron-Laufzeit verwenden (kein erneuter Download): lokale Kopie oder die aus node_modules.
const electronDist = [join(local, 'electron-' + electronVersion), join(root, 'node_modules/electron/dist')].find(d => existsSync(join(d, 'electron.exe')))
if (!existsSync(join(root, 'out/main/index.js'))) throw new Error('Erst bauen: npm run build')
// Grundbibliothek (nur die Teile der Bausteine): ohne sie scheitert „Neue Platine entwerfen" auf Rechnern ohne volle Bibliothek
const grund = join(root, 'resources', 'grundbibliothek')
if (!existsSync(join(grund, 'index', 'symbols.json')) || !existsSync(join(grund, 'grundbibliothek.json'))) throw new Error('Grundbibliothek fehlt: npx tsx tools/grundbibliothek.ts')
// Lizenz und Herkunft der KiCad-Bibliotheken (CC-BY-SA 4.0) gehören zur Weitergabe der Grundbibliothek
for (const f of ['kicad-symbols-master/LICENSE.md', 'kicad-footprints-master/LICENSE.md', 'LIESMICH.md']) {
  if (!existsSync(join(grund, f))) throw new Error(`Grundbibliothek unvollständig, ${f} fehlt: npx tsx tools/grundbibliothek.ts`)
}
// Lizenz von BoardLab und Hinweise zu den gebündelten Paketen (tools/notices.mjs erzeugt sie bei jedem Bau neu)
const license = join(root, 'LICENSE')
if (!existsSync(license)) throw new Error('LICENSE fehlt im Projektordner')
execFileSync(process.execPath, [join(root, 'tools', 'notices.mjs')], { cwd: root, stdio: 'inherit' })
const notices = join(root, 'resources', 'THIRD-PARTY-NOTICES.txt')
if (!existsSync(notices)) throw new Error('resources/THIRD-PARTY-NOTICES.txt fehlt: node tools/notices.mjs')
// Testvariante für den echten Update-Test (tools/update-install-test.ts): eigener Name, eigene appId und Version,
// keine Desktop-Verknüpfung, keine Dateizuordnung – berührt die installierte BoardLab-Anwendung nicht.
// BOARDLAB_DIST_VARIANT='{"name":"…","productName":"…","appId":"…","version":"…","out":"…"}'
const variant = process.env.BOARDLAB_DIST_VARIANT ? JSON.parse(process.env.BOARDLAB_DIST_VARIANT) : null
const version = variant?.version ?? pkg.version
const productName = variant?.productName ?? 'BoardLab'
// Ohne rcedit trägt die exe die Version von Electron: Der Installer könnte nicht mehr prüfen, ob sie ersetzt wurde
const plain = !!process.env.BOARDLAB_NO_RCEDIT
if (plain && !variant) throw new Error('BOARDLAB_NO_RCEDIT geht nur mit einer Testvariante: BoardLab.exe bekäme keine eigene Version')
const setup = `BoardLab-Setup-${version}.exe`
// was nach dem Bau dort liegt, ist auch in diesem Lauf entstanden
rmSync(join(variant?.out ?? out, setup), { force: true })
// MCP-Server für Claude: gebündelt und selbst geprüft (tools/mcpb.mjs), dazu das Paket zum Doppelklicken
const claude = await makeMcpb(variant ? join(variant.out, 'claude') : undefined)
console.log(`Claude-Erweiterung: ${claude.file}, ${claude.check.tools} Werkzeuge, Selbstprüfung bestanden`)

// Vermittler: hält Claudes Verbindung, während der Installer BoardLab.exe ersetzt
const bridge = buildBridge()
console.log(`Vermittler ${bridge.version} gebaut`)

const nsh = join(variant?.out ?? out, 'boardlab-installer.nsh')
mkdirSync(dirname(nsh), { recursive: true })
writeFileSync(nsh, '\ufeff' + installerInclude(version))

await build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget('nsis', 1 /* x64 */),
  config: {
    appId: variant?.appId ?? 'de.boardlab.app',
    productName,
    copyright: '© 2026 aknodebugs',
    electronVersion,
    buildVersion: fileVersion(version),
    ...(electronDist ? { electronDist } : {}),
    ...(variant ? { extraMetadata: { name: variant.name, productName, version } } : {}),
    directories: { output: variant?.out ?? out, buildResources: join(root, 'resources') },
    // Alles Nötige steckt gebündelt in out/ – node_modules werden zur Laufzeit nicht gebraucht.
    files: ['out/**', 'package.json', '!**/node_modules/**'],
    // Grundbibliothek als einfacher Ordner neben app.asar: <Programm>/resources/grundbibliothek = process.resourcesPath/grundbibliothek
    // (src/net/grundbibliothek.ts). Sie gilt nur, wenn keine volle Bibliothek gefunden wird.
    // LICENSE und THIRD-PARTY-NOTICES.txt liegen ebenfalls in <Programm>/resources (neben LICENSE.electron.txt und
    // LICENSES.chromium.html im Programmordner, die electron-builder selbst beilegt).
    extraResources: [
      { from: grund, to: 'grundbibliothek', filter: ['**/*'] },
      { from: license, to: 'LICENSE' },
      { from: notices, to: 'THIRD-PARTY-NOTICES.txt' },
      // <Programm>/resources/mcp: src/main/claudeConnect.ts trägt server/index.js in Claude ein, gestartet mit BoardLab.exe als
      // Node (ELECTRON_RUN_AS_NODE). Außerhalb von app.asar, damit der Server ohne Electron-Besonderheiten geladen wird.
      { from: claude.stage, to: 'mcp', filter: ['**/*'] },
      { from: claude.file, to: 'mcp/BoardLab-Claude.mcpb' },
      { from: bridge.exe, to: 'mcp/boardlab-bruecke.exe' }
    ],
    asar: true,
    npmRebuild: false,
    win: { icon: join(root, 'resources/icon.ico'), ...(plain ? { signAndEditExecutable: false } : {}) },
    nsis: {
      ...(plain ? {} : { include: nsh }),
      oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
      // Der Name muss zur Update-Funktion passen (src/update/core.ts: setupName)
      artifactName: 'BoardLab-Setup-${version}.${ext}', shortcutName: productName,
      createDesktopShortcut: !variant, createStartMenuShortcut: true, language: '1031', installerLanguages: ['de_DE'],
      installerIcon: join(root, 'resources/icon.ico'), uninstallerIcon: join(root, 'resources/icon.ico'), deleteAppDataOnUninstall: false
    },
    fileAssociations: variant ? [] : [{ ext: 'boardlab', name: 'BoardLab-Projekt', description: 'BoardLab-Projekt', icon: join(root, 'resources/icon.ico') }]
  }
})

if (!existsSync(join(variant?.out ?? out, setup))) throw new Error('Der Bau hat keinen Installer geliefert: ' + setup)
const exe = join(variant?.out ?? out, 'win-unpacked', productName + '.exe')
const stamp = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.FileVersion`], { encoding: 'utf8' }).trim()
if (!plain && stamp !== fileVersion(version)) throw new Error(`${productName}.exe trägt die Dateiversion ${stamp || '(keine)'} statt ${fileVersion(version)}`)
if (variant) { console.log('Testvariante: ' + join(variant.out, setup)); process.exit(0) }
const release = join(root, 'release')
mkdirSync(release, { recursive: true })
copyFileSync(join(out, setup), join(release, setup)) // nur dieser: „0.2.0-beta.1" im selben Ordner beginnt auch mit „0.2.0"
copyFileSync(claude.file, join(release, basename(claude.file)))
console.log('Installer: ' + join(release, setup))
console.log('Claude-Erweiterung: ' + join(release, basename(claude.file)))
console.log('Entpackte Anwendung zum Testen: ' + join(out, 'win-unpacked', 'BoardLab.exe'))
