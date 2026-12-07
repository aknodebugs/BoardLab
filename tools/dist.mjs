// Baut den Windows-Installer: npm run dist
// Gebaut wird lokal unter %LOCALAPPDATA%\BoardLab\build (das Projekt liegt auf einem Netzlaufwerk),
// der fertige Installer wird nach release\ im Projektordner kopiert.
import { build, Platform } from 'electron-builder'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
// Testvariante für den echten Update-Test (tools/update-install-test.mjs): eigener Name, eigene appId und Version,
// keine Desktop-Verknüpfung, keine Dateizuordnung – berührt die installierte BoardLab-Anwendung nicht.
// BOARDLAB_DIST_VARIANT='{"name":"…","productName":"…","appId":"…","version":"…","out":"…"}'
const variant = process.env.BOARDLAB_DIST_VARIANT ? JSON.parse(process.env.BOARDLAB_DIST_VARIANT) : null
const version = variant?.version ?? pkg.version
const productName = variant?.productName ?? 'BoardLab'

await build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget('nsis', 1 /* x64 */),
  config: {
    appId: variant?.appId ?? 'de.boardlab.app',
    productName,
    copyright: '© 2026 aknodebugs',
    electronVersion,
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
      { from: notices, to: 'THIRD-PARTY-NOTICES.txt' }
    ],
    asar: true,
    npmRebuild: false,
    win: { icon: join(root, 'resources/icon.ico'), ...(process.env.BOARDLAB_NO_RCEDIT ? { signAndEditExecutable: false } : {}) },
    nsis: {
      oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
      // Der Name muss zur Update-Funktion passen (src/update/core.ts: setupName)
      artifactName: 'BoardLab-Setup-${version}.${ext}', shortcutName: productName,
      createDesktopShortcut: !variant, createStartMenuShortcut: true, language: '1031', installerLanguages: ['de_DE'],
      installerIcon: join(root, 'resources/icon.ico'), uninstallerIcon: join(root, 'resources/icon.ico'), deleteAppDataOnUninstall: false
    },
    fileAssociations: variant ? [] : [{ ext: 'boardlab', name: 'BoardLab-Projekt', description: 'BoardLab-Projekt', icon: join(root, 'resources/icon.ico') }]
  }
})

if (variant) { console.log('Testvariante: ' + join(variant.out, `BoardLab-Setup-${version}.exe`)); process.exit(0) }
const release = join(root, 'release')
mkdirSync(release, { recursive: true })
for (const f of readdirSync(out).filter(f => f.startsWith('BoardLab-Setup-' + pkg.version) && f.endsWith('.exe'))) {
  copyFileSync(join(out, f), join(release, f))
  console.log('Installer: ' + join(release, f))
}
console.log('Entpackte Anwendung zum Testen: ' + join(out, 'win-unpacked', 'BoardLab.exe'))
