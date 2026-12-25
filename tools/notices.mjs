// Schreibt resources/THIRD-PARTY-NOTICES.txt: Name, Version, Lizenz, Repository und Lizenztext aller Pakete,
// die in den Installer gebündelt werden.   node tools/notices.mjs
// Wurzeln: alle "dependencies" aus package.json und dazu die "devDependencies", die der Quelltext unter src/ wirklich
// importiert (z. B. @modelcontextprotocol/sdk, zod) – electron-vite bindet sie in out/ ein, obwohl sie als
// Entwicklungsabhängigkeit eingetragen sind. Von dort aus werden die "dependencies" der Pakete transitiv über
// node_modules abgelaufen (Node-Auflösung: verschachteltes node_modules zuerst, dann die Elternordner).
// Nicht dabei: Electron selbst (electron-builder legt LICENSE.electron.txt und LICENSES.chromium.html bei) und
// optionale Abhängigkeiten (native Zusatzpakete wie @napi-rs/canvas von pdfjs-dist; der Installer enthält kein node_modules).
// Ergebnis ist deterministisch: sortiert, ohne Zeitstempel, Zeilenenden \n.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nm = join(root, 'node_modules')
const outFile = join(root, 'resources', 'THIRD-PARTY-NOTICES.txt')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const EXCLUDE = new Set(['electron', pkg.name])

const fail = msg => { console.error('FEHLER: ' + msg); process.exit(1) }
if (!existsSync(nm)) fail('node_modules fehlt – erst npm install')

/** Paketname aus einem Importpfad: "@scope/name/x.js?url" → "@scope/name", "three/examples/…" → "three" */
function packageOf(spec) {
  const s = spec.split('?')[0]
  if (s.startsWith('.') || s.startsWith('/') || s.startsWith('node:')) return null
  const parts = s.split('/')
  return s.startsWith('@') ? (parts.length > 1 ? parts[0] + '/' + parts[1] : null) : parts[0]
}

/** Module, die eine Quelldatei zur Laufzeit einbindet: import, export … from, import(), require() – ohne reine Typ-Importe */
function runtimeImports(name, text) {
  const found = [], add = n => { if (n && ts.isStringLiteralLike(n)) found.push(n.text) }
  const onlyTypes = list => list?.elements?.length > 0 && list.elements.every(e => e.isTypeOnly)
  const visit = n => {
    if (ts.isImportDeclaration(n)) { const c = n.importClause; if (!c || !(c.isTypeOnly || (!c.name && onlyTypes(c.namedBindings)))) add(n.moduleSpecifier) }
    else if (ts.isExportDeclaration(n)) { if (!n.isTypeOnly && !onlyTypes(n.exportClause)) add(n.moduleSpecifier) }
    else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) add(n.arguments[0])
    ts.forEachChild(n, visit)
  }
  visit(ts.createSourceFile(name, text, ts.ScriptTarget.Latest, false))
  return found
}

/** devDependencies, die src/ als Wert importiert (reine Typ-Importe zählen nicht) */
function importedDevDeps() {
  const dev = new Set(Object.keys(pkg.devDependencies ?? {}))
  const found = new Set()
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      const p = join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue }
      if (!/\.(m?[jt]sx?|cjs|cts|mts)$/.test(e.name) || /\.d\.ts$/.test(e.name)) continue
      for (const spec of runtimeImports(p, readFileSync(p, 'utf8'))) {
        const name = packageOf(spec)
        if (name && dev.has(name) && !EXCLUDE.has(name)) found.add(name)
      }
    }
  }
  walk(join(root, 'src'))
  return [...found].sort(cmp)
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
function cmpVersion(a, b) {
  const pa = a.split(/[.+-]/), pb = b.split(/[.+-]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? ''
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
    const c = nx && ny ? Number(x) - Number(y) : cmp(x, y)
    if (c) return c
  }
  return 0
}

/** Node-Auflösung: Paket "name" von Ordner "fromDir" (einem Paketordner) aus finden */
function resolvePkg(name, fromDir) {
  let dir = fromDir
  for (;;) {
    const cand = join(dir, 'node_modules', name, 'package.json')
    if (existsSync(cand)) return dirname(cand)
    if (resolve(dir) === resolve(root)) return null
    const up = dirname(dir)
    if (up === dir) return null
    dir = up
    // vom Paketordner …/node_modules/x bzw. …/node_modules/@s/x zum Ordner, der das node_modules enthält
    while (dir.endsWith('node_modules') || /[\\/]node_modules[\\/]@[^\\/]+$/.test(dir)) dir = dirname(dir)
  }
}

// ---------- Pakete sammeln ----------
const devRoots = importedDevDeps()
const roots = [...Object.keys(pkg.dependencies ?? {}).sort(cmp), ...devRoots].filter(n => !EXCLUDE.has(n))
const packages = new Map() // Ordner → { name, version, json, dir }
const missing = []
const queue = roots.map(n => ({ name: n, from: root, via: 'package.json' }))
while (queue.length) {
  const { name, from, via } = queue.shift()
  if (EXCLUDE.has(name)) continue
  const dir = resolvePkg(name, from)
  if (!dir) { missing.push(`${name} (benötigt von ${via})`); continue }
  if (packages.has(dir)) continue
  const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  packages.set(dir, { name: json.name ?? name, version: json.version ?? '?', json, dir })
  for (const dep of Object.keys(json.dependencies ?? {}).sort(cmp)) {
    // optionale Abhängigkeiten, die npm zusätzlich unter "dependencies" einträgt, bleiben draußen
    if (json.optionalDependencies && dep in json.optionalDependencies) continue
    queue.push({ name: dep, from: dir, via: `${json.name}@${json.version}` })
  }
}
if (missing.length) fail('In node_modules nicht gefunden:\n  ' + [...new Set(missing)].sort(cmp).join('\n  '))

// gleiche Version an mehreren Stellen nur einmal
const unique = new Map()
for (const p of packages.values()) {
  const key = `${p.name}@${p.version}`
  if (!unique.has(key) || cmp(relative(root, p.dir), relative(root, unique.get(key).dir)) < 0) unique.set(key, p)
}
const list = [...unique.values()].sort((a, b) => cmp(a.name, b.name) || cmpVersion(a.version, b.version))

// ---------- Angaben je Paket ----------
function licenseId(json) {
  const l = json.license ?? json.licenses
  if (typeof l === 'string') return l
  if (Array.isArray(l)) return l.map(x => (typeof x === 'string' ? x : x?.type)).filter(Boolean).join(' OR ') || 'UNBEKANNT'
  if (l && typeof l === 'object' && l.type) return l.type
  return 'UNBEKANNT'
}

function repoUrl(json) {
  let r = json.repository
  if (r && typeof r === 'object') r = r.url
  if (typeof r === 'string' && r) {
    let u = r.trim()
    const short = /^(github|gitlab|bitbucket):(.+)$/.exec(u)
    if (short) return `https://${short[1]}.${short[1] === 'bitbucket' ? 'org' : 'com'}/${short[2].replace(/\.git$/, '')}`
    if (/^[\w.-]+\/[\w.-]+$/.test(u)) return `https://github.com/${u}`
    u = u.replace(/^git\+/, '').replace(/^git@([^:/]+):/, 'https://$1/').replace(/^(git|ssh|http):\/\//, 'https://').replace(/^https:\/\/[^@/]+@/, 'https://')
    return u.replace(/\.git$/, '').replace(/#.*$/, '')
  }
  if (typeof json.homepage === 'string' && json.homepage) return json.homepage
  return '(keine Angabe)'
}

const norm = t => t.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\s+$/g, '')

function licenseFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isFile() && /^(licen[cs]e|copying)([-._ ].*)?$/i.test(e.name))
    .map(e => e.name).sort(cmp)
}

/** Sonderfälle; liefert { note, texts: [[Titel, Text], …] } */
function licenseTexts(p) {
  const read = rel => norm(readFileSync(join(p.dir, rel), 'utf8'))
  if (p.name === 'occt-import-js') {
    const files = ['dist/license.occt-import-js.txt', 'dist/license.occt.txt']
    for (const f of files) if (!existsSync(join(p.dir, f))) fail(`${p.name}: ${f} fehlt`)
    return {
      note: [
        'occt-import-js steht unter der GNU LGPL 2.1 (dist/license.occt-import-js.txt); die darin übersetzte',
        'Open CASCADE Technology (OCCT) steht ebenfalls unter der GNU LGPL 2.1, mit dem Lizenztext aus dem OCCT-Projekt',
        '(dist/license.occt.txt). Beide Texte stehen unten vollständig.',
        'Quelltext: https://github.com/kovacsv/occt-import-js (Version ' + p.version + ').',
        'Die übersetzte Bibliothek (OCCT samt occt-import-js) liegt als eigene, austauschbare WebAssembly-Datei',
        'occt-import-js-*.wasm bei (im Programmarchiv resources/app.asar unter out/renderer/assets/); nur der kleine',
        'JavaScript-Lader von occt-import-js ist in stepWorker-*.js eingebunden. Die .wasm-Datei kann durch eine selbst',
        'gebaute Fassung gleichen Namens ersetzt werden (app.asar lässt sich mit @electron/asar entpacken und wieder packen).'
      ].join('\n'),
      texts: files.map(f => [f, read(f)])
    }
  }
  if (p.name === 'jszip') {
    const f = licenseFiles(p.dir)[0]
    if (!f) fail('jszip: Lizenzdatei fehlt')
    const full = read(f), cut = full.search(/^GPL version 3\s*$/m)
    return {
      note: 'JSZip ist doppelt lizenziert (MIT oder GPLv3). BoardLab verwendet JSZip unter der MIT-Lizenz.',
      texts: [[f + (cut > 0 ? ' (MIT-Teil)' : ''), cut > 0 ? norm(full.slice(0, cut)) : full]]
    }
  }
  if (p.name === 'clipper-lib') {
    // keine Lizenzdatei: Urheber- und Lizenzvermerke stehen im Kopf von clipper.js (Clipper: BSL 1.0; enthält JSBN von Tom Wu)
    const src = readFileSync(join(p.dir, 'clipper.js'), 'utf8')
    const head = /^(?:\s*\/\*[\s\S]*?\*\/)+/.exec(src)?.[0]
    if (!head || !/Boost Software License/.test(head)) fail('clipper-lib: Lizenzkopf in clipper.js nicht gefunden')
    return {
      note: [
        'Das Paket enthält keine eigene Lizenzdatei. Clipper steht unter der Boost Software License 1.0 (Text unten).',
        'Der Kopf von clipper.js mit allen Urheber- und Lizenzvermerken ist unten unverändert wiedergegeben; die darin',
        'eingebundene JSBN-Bibliothek von Tom Wu steht unter deren eigener Lizenz (http://www-cs-students.stanford.edu/~tjw/jsbn/LICENSE).'
      ].join('\n'),
      texts: [['Kopf von clipper.js', norm(head)], ['Boost Software License 1.0', BSL_1_0]]
    }
  }
  const files = licenseFiles(p.dir)
  if (!files.length) {
    const id = licenseId(p.json)
    // ersatzweise der Lizenzabschnitt aus der README (z. B. isarray: MIT-Text samt Urheber nur dort)
    const readme = readdirSync(p.dir).filter(n => /^readme(\.(md|markdown|txt))?$/i.test(n)).sort(cmp)[0]
    const section = readme ? readmeLicense(read(readme)) : ''
    if (section) return { note: `Das Paket enthält keine eigene Lizenzdatei; der Lizenztext (${id}) stammt aus ${readme}.`, texts: [[`${readme}, Abschnitt License`, section]] }
    return { note: `Das Paket enthält keine eigene Lizenzdatei. Es gilt die angegebene Lizenz ${id}; maßgeblich ist das Repository.`, texts: [] }
  }
  return { note: '', texts: files.map(f => [f, read(f)]) }
}

/** Abschnitt „License"/„Licence" einer README bis zur nächsten Überschrift gleicher oder höherer Ebene – nur mit echtem Lizenztext */
function readmeLicense(md) {
  const lines = md.split('\n')
  const i = lines.findIndex(l => /^#{1,6}\s+licen[cs]e\s*$/i.test(l))
  if (i < 0) return ''
  const level = /^#+/.exec(lines[i])[0].length
  let j = i + 1
  while (j < lines.length && !(/^#{1,6}\s/.test(lines[j]) && /^#+/.exec(lines[j])[0].length <= level)) j++
  const text = norm(lines.slice(i + 1, j).join('\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
  return /permission is hereby granted|redistribution and use|permission to use, copy/i.test(text) ? text : ''
}

const BSL_1_0 = `Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization
obtaining a copy of the software and accompanying documentation covered by
this license (the "Software") to use, reproduce, display, distribute,
execute, and transmit the Software, and to prepare derivative works of the
Software, and to permit third-parties to whom the Software is furnished to
do so, all subject to the following:

The copyright notices in the Software and this entire statement, including
the above license grant, this restriction and the following disclaimer,
must be included in all copies of the Software, in whole or in part, and
all derivative works of the Software, unless such copies or derivative
works are solely in the form of machine-executable object code generated by
a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.`

// ---------- Datei schreiben ----------
const rule = '='.repeat(78), thin = '-'.repeat(78)
const head = [
  'BoardLab – Hinweise zu Software von Drittanbietern',
  rule,
  '',
  'BoardLab enthält die unten aufgeführten Open-Source-Pakete (im Programmarchiv app.asar gebündelt). Für jedes Paket',
  'stehen hier Name, Version, Lizenz, Repository und der Lizenztext aus dem Paket. Die Lizenz von BoardLab selbst steht',
  'in LICENSE. Electron und Chromium bringen ihre Lizenzen selbst mit (LICENSE.electron.txt, LICENSES.chromium.html',
  'im Programmordner). Die mitgelieferte KiCad-Grundbibliothek steht unter CC-BY-SA 4.0, siehe',
  'resources/grundbibliothek/LIESMICH.md.',
  '',
  `Erzeugt mit tools/notices.mjs aus package.json und node_modules. ${list.length} Pakete.`,
  `Wurzeln: dependencies (${Object.keys(pkg.dependencies ?? {}).filter(n => !EXCLUDE.has(n)).sort(cmp).join(', ')})` +
    (devRoots.length ? `; im Quelltext eingebundene devDependencies (${devRoots.join(', ')})` : '') + '; jeweils mit allen transitiven Abhängigkeiten.',
  '',
  'Übersicht:',
  ...list.map(p => `  ${p.name} ${p.version} – ${licenseId(p.json)}`),
  ''
]
const body = list.map(p => {
  const { note, texts } = licenseTexts(p)
  return [
    rule,
    `${p.name} ${p.version}`,
    `Lizenz: ${licenseId(p.json)}`,
    `Repository: ${repoUrl(p.json)}`,
    ...(note ? ['', note] : []),
    ...texts.flatMap(([title, text]) => ['', thin, `Lizenztext (${title}):`, thin, '', text]),
    ''
  ].join('\n')
})
const text = head.join('\n') + '\n' + body.join('\n') + '\n'
const before = existsSync(outFile) ? readFileSync(outFile, 'utf8') : null
if (before !== text) writeFileSync(outFile, text)
const noText = list.filter(p => !licenseTexts(p).texts.length).map(p => p.name)
console.log(`Drittanbieter-Hinweise: ${relative(root, outFile)} – ${list.length} Pakete, ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB` +
  (before === text ? ' (unverändert)' : '') + (noText.length ? `; ohne Lizenzdatei: ${noText.join(', ')}` : ''))
