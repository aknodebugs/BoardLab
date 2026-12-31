// Baut die Claude-Erweiterung dist/BoardLab-Claude-<Version>.mcpb:   node tools/mcpb.mjs [Zielordner]
// Eine .mcpb-Datei ist ein ZIP mit manifest.json (Beschreibung: github.com/modelcontextprotocol/mcpb, MANIFEST.md) und dem
// Server. Die Claude-Desktop-App installiert sie per Doppelklick und bringt ihr eigenes Node.js mit – der Nutzer braucht
// weder Node noch npm. Derselbe gebündelte Server liegt danach auch in dist/mcp: tools/dist.mjs legt ihn dem
// Windows-Programm bei (resources/mcp), src/main/claudeConnect.ts trägt ihn in Claude ein.
// Am Ende prüft sich der Bau selbst: auspacken in einen leeren Ordner, starten, Werkzeuge holen, Beispielplatine prüfen.
import { build } from 'esbuild'
import { unzipSync, zipSync } from 'fflate'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
/** Älteste Node-Fassung, mit der der Server laufen muss: die in Electron 33 (BoardLab.exe) */
const NODE_MIN = 20

/**
 * Läuft vor allem anderen im gebündelten Server:
 *  – Grundbibliothek und Beispiel liegen im Paket neben server/, im installierten Programm eine Ebene höher (resources/).
 *    process.resourcesPath zeigt sonst ins Leere oder – im Node der Claude-Desktop-App – auf deren eigene Dateien.
 *  – Lässt der Nutzer das Feld „Bauteilbibliothek" leer, kommt statt eines Ordners der Platzhalter selbst an.
 */
const BANNER = `import{createRequire as __cr}from'node:module';import{dirname as __dn,join as __jn}from'node:path';import{existsSync as __ex}from'node:fs';import{fileURLToPath as __fp}from'node:url';
const require=__cr(import.meta.url);{const p=__dn(__dn(__fp(import.meta.url)));Object.defineProperty(process,'resourcesPath',{value:[p,__dn(p)].find(d=>__ex(__jn(d,'grundbibliothek')))??p,configurable:true,writable:true});
const l=process.env.BOARDLAB_LIB;if(l!==undefined&&(!l.trim()||l.includes('\${')))delete process.env.BOARDLAB_LIB}`

/** Server samt allen Paketen in einen Ordner bündeln: <dir>/package.json, <dir>/server/index.js, <dir>/server/manifold.wasm, <dir>/demo.kicad_pcb */
export async function bundleServer(dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'server'), { recursive: true })
  await build({
    absWorkingDir: root, entryPoints: ['src/mcp/server.ts'], outfile: join(dir, 'server', 'index.js'), bundle: true, platform: 'node', format: 'esm',
    target: 'node' + NODE_MIN, minify: true, legalComments: 'none', charset: 'utf8', logLevel: 'warning', banner: { js: BANNER },
    define: { __BOARDLAB_VERSION__: JSON.stringify(pkg.version) }
  })
  // Leseprozess für Datenblätter (src/net/sheetRead.ts): eigene Datei, damit er ohne den ganzen Server startet
  await build({ absWorkingDir: root, entryPoints: ['src/net/sheetWorker.ts'], outfile: join(dir, 'server', 'sheetWorker.js'), bundle: true, platform: 'node', format: 'esm', target: 'node' + NODE_MIN, minify: true, legalComments: 'none', charset: 'utf8', logLevel: 'warning', banner: { js: BANNER } })
  writeFileSync(join(dir, 'demo.kicad_pcb'), readFileSync(join(root, 'resources', 'demo.kicad_pcb')))
  const demos = join(root, 'src', 'renderer', 'public', 'demos'); mkdirSync(join(dir, 'demos'))
  for (const f of readdirSync(demos)) if (f.endsWith('.gz')) copyFileSync(join(demos, f), join(dir, 'demos', f))
  // Geometrie-Bibliothek für das Gehäuse: lädt ihre WebAssembly-Datei zur Laufzeit, sie liegt neben dem Server
  writeFileSync(join(dir, 'server', 'manifold.wasm'), readFileSync(createRequire(import.meta.url).resolve('manifold-3d/manifold.wasm')))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'boardlab-mcp', version: pkg.version, private: true, type: 'module', main: 'server/index.js' }, null, 2) + '\n')
}

// ---------------------------------------------------------------- Symbol 512 × 512

/** PNG (8 Bit RGBA, ohne Zeilensprung) in Bildpunkte */
function readPng(b) {
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20)
  if (b[24] !== 8 || b[25] !== 6 || b[28] !== 0) throw new Error('icon.png: erwartet 8 Bit RGBA ohne Zeilensprung')
  const idat = []
  for (let p = 8; p < b.length;) { const n = b.readUInt32BE(p); if (b.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + n)); p += 12 + n }
  const raw = inflateSync(Buffer.concat(idat)), s = w * 4, px = new Uint8Array(s * h)
  for (let y = 0; y < h; y++) for (let x = 0, f = raw[y * (s + 1)]; x < s; x++) {
    const v = raw[y * (s + 1) + 1 + x], a = x < 4 ? 0 : px[y * s + x - 4], u = y ? px[(y - 1) * s + x] : 0, c = x < 4 || !y ? 0 : px[(y - 1) * s + x - 4]
    const pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c)
    px[y * s + x] = v + (f === 1 ? a : f === 2 ? u : f === 3 ? (a + u) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? u : c) : 0)
  }
  return { w, h, px }
}
const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function writePng(w, h, px) {
  const chunk = (type, data) => { const o = Buffer.alloc(12 + data.length); o.writeUInt32BE(data.length, 0); o.write(type, 4, 'latin1'); data.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + data.length)), 8 + data.length); return o }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) raw.set(px.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
/** Das Programmsymbol (256 × 256) auf die von Claude gewünschten 512 × 512, bikubisch und mit Deckung gewichtet (kein dunkler Rand) */
export function icon512(png) {
  const { w, h, px } = readPng(png), W = 512, H = 512, out = new Uint8Array(W * H * 4)
  const at = (x, y, k) => { const i = (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4; return k === 3 ? px[i + 3] : px[i + k] * px[i + 3] / 255 }
  const cub = t => { t = Math.abs(t); return t < 1 ? 1.5 * t ** 3 - 2.5 * t * t + 1 : t < 2 ? -0.5 * t ** 3 + 2.5 * t * t - 4 * t + 2 : 0 }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = (x + 0.5) * w / W - 0.5, sy = (y + 0.5) * h / H - 0.5, ix = Math.floor(sx), iy = Math.floor(sy), v = [0, 0, 0, 0]
    for (let j = -1; j < 3; j++) for (let i = -1; i < 3; i++) { const g = cub(sx - ix - i) * cub(sy - iy - j); for (let k = 0; k < 4; k++) v[k] += g * at(ix + i, iy + j, k) }
    const a = Math.min(255, Math.max(0, v[3])), o = (y * W + x) * 4
    for (let k = 0; k < 3; k++) out[o + k] = a > 0 ? Math.min(255, Math.max(0, Math.round(v[k] * 255 / a))) : 0
    out[o + 3] = Math.round(a)
  }
  return writePng(W, H, out)
}

// ---------------------------------------------------------------- Server ansprechen

/** Hilfsordner löschen; Windows gibt ihn erst frei, wenn der Server ganz beendet ist. Ein Rest im Temp-Ordner ist kein Fehler. */
async function drop(dir) {
  for (let i = 0; i < 25; i++) { try { rmSync(dir, { recursive: true, force: true }); return } catch { await new Promise(r => setTimeout(r, 200)) } }
}
/** Nur die Grundumgebung und ein leeres Profil: so fällt auf, was der Server vom Rechner des Entwicklers borgt */
const bareEnv = profile => ({ SystemRoot: process.env.SystemRoot ?? '', TEMP: tmpdir(), TMP: tmpdir(), PATH: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), USERPROFILE: profile, HOME: profile, APPDATA: join(profile, 'Roaming'), LOCALAPPDATA: join(profile, 'Local') })
/** Server starten und verbinden; use bekommt eine Funktion zum Aufrufen der Werkzeuge */
export async function withServer(cmd, use) {
  const client = new Client({ name: 'boardlab-selbstpruefung', version: pkg.version })
  const transport = new StdioClientTransport({ command: cmd.command, args: cmd.args, env: cmd.env, cwd: cmd.cwd, stderr: 'pipe' })
  let err = ''
  transport.stderr?.on('data', d => { err += d })
  try {
    await client.connect(transport)
    return await use(client, async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 })
      if (r.isError) throw new Error(`${name}: ${r.content[0]?.text}`)
      return JSON.parse(r.content[0].text)
    })
  } catch (e) { throw new Error(`${e.message}${err ? '\n' + err.slice(-1500) : ''}`) } finally { await client.close().catch(() => {}) }
}

/** Erster Satz einer Werkzeugbeschreibung – „z. B." beendet keinen Satz */
const firstSentence = s => (/^[\s\S]*?[\p{L}\d)"“]{3,}[.!?](?=\s+[\p{Lu}„"(]|$)/u.exec(s)?.[0] ?? s).trim()

/** tools: Werkzeuge mit Beschreibung; prompts: Der Server bietet fertige Aufgaben an (Claude fragt sie selbst ab) */
export function manifestOf(tools, prompts = false) {
  return {
    $schema: 'https://raw.githubusercontent.com/modelcontextprotocol/mcpb/main/schemas/mcpb-manifest-v0.3.schema.json',
    manifest_version: '0.3',
    name: 'boardlab',
    display_name: 'BoardLab',
    version: pkg.version,
    description: 'Platinen öffnen, prüfen, berechnen und entwerfen – auf dem eigenen Rechner.',
    long_description: 'Mit dieser Erweiterung arbeitet Claude mit deinen Platinen: Projekte von BoardLab, KiCad, Altium, EAGLE, EasyEDA und PADS öffnen, Regeln prüfen, Strom, Wärme und Impedanz rechnen, Schaltpläne anlegen, Bauteile setzen und Fertigungsdaten schreiben.\n\n' +
      'Der Server läuft auf deinem Rechner, ohne Konto und ohne zusätzliche Kosten. Dateien verlassen den Rechner nur so weit, wie Claude Ergebnisse der Werkzeuge im Gespräch liest. Gespeichert wird in eigene .boardlab-Dateien; die Originale von KiCad, Altium und anderen bleiben unverändert. Geschrieben wird nur in den Ordner des offenen Projekts und in die Ordner, die du freigibst.\n\n' +
      'Mitgeliefert ist eine kleine Bauteilbibliothek (KiCad, CC-BY-SA 4.0). Ist auf dem Rechner BoardLab mit der vollen Bibliothek eingerichtet, wird diese von selbst benutzt.\n\n' +
      'Zum Ausprobieren: „Öffne in BoardLab die Beispielplatine demo und prüfe sie."\n\n' +
      'Rechenwerte ersetzen keine Messung und keine Abnahme durch eine Fachkraft.',
    author: { name: pkg.author },
    license: 'Siehe LICENSE',
    icon: 'icon.png',
    icons: [{ src: 'icon.png', size: '512x512' }],
    keywords: ['Platine', 'PCB', 'KiCad', 'Elektronik', 'Leiterplatte'],
    server: {
      type: 'node', entry_point: 'server/index.js',
      mcp_config: { command: 'node', args: ['${__dirname}/server/index.js', '${user_config.folders}'], env: { BOARDLAB_LIB: '${user_config.library}' } }
    },
    tools, tools_generated: false, ...(prompts ? { prompts_generated: true } : {}),
    user_config: {
      folders: { type: 'directory', multiple: true, title: 'Ordner, in die Claude speichern darf (freiwillig)', description: 'Leer lassen: Dokumente\\BoardLab. In den Ordner einer geöffneten Platine darf Claude immer speichern; Platinen öffnen geht überall.', required: false },
      library: { type: 'directory', title: 'Bauteilbibliothek (freiwillig)', description: 'Nur nötig, wenn du die volle Bibliothek „BoardLab-Bibliothek" an einem eigenen Ort hast. Leer lassen: BoardLab nimmt die im Programm eingestellte oder die mitgelieferte kleine Bibliothek.', required: false }
    },
    compatibility: { platforms: ['win32'], runtimes: { node: `>=${NODE_MIN}.0.0` } }
  }
}

/** Alle Dateien eines Ordners als { 'pfad/im/zip': Inhalt } */
function filesOf(dir, prefix, into) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isDirectory()) filesOf(join(dir, e.name), `${prefix}${e.name}/`, into)
    else into[prefix + e.name] = readFileSync(join(dir, e.name))
  }
  return into
}

/** Paket in einen leeren Ordner auspacken – mit Leerzeichen und Umlauten im Pfad, weit weg von node_modules */
export function unpack(file, dir) {
  for (const [name, data] of Object.entries(unzipSync(readFileSync(file)))) {
    const to = resolve(dir, name)
    if (!to.startsWith(resolve(dir) + sep)) throw new Error('Pfad führt aus dem Paket: ' + name)
    if (name.endsWith('/')) continue
    mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, data)
  }
}
/** Startbefehl aus dem Manifest, wie ihn die Claude-Desktop-App bildet: je Ordner ein Argument; bei leeren Feldern bleibt der Platzhalter stehen */
export function launchOf(dir, profile, folders = ['${user_config.folders}']) {
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')), fill = s => s.replaceAll('${__dirname}', dir)
  const c = m.server.mcp_config
  return { command: process.execPath, args: c.args.flatMap(a => a === '${user_config.folders}' ? folders : [fill(a)]), env: { ...bareEnv(profile), ...Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, fill(v)])) }, cwd: profile, manifest: m }
}

/** Selbstprüfung: auspacken, mit einfachem Node starten, Werkzeuge holen, Beispielplatine öffnen und prüfen */
export async function selfCheck(file) {
  const tmp = mkdtempSync(join(tmpdir(), 'boardlab-mcpb-')), dir = join(tmp, 'Erweiterung für Claude'), profile = join(tmp, 'Profil')
  try {
    unpack(file, dir); mkdirSync(profile, { recursive: true })
    const l = launchOf(dir, profile), t0 = Date.now()
    return await withServer(l, async (client, call) => {
      const tools = (await client.listTools()).tools, ready = Date.now() - t0
      const names = tools.map(t => t.name).sort().join(), listed = l.manifest.tools.map(t => t.name).sort().join()
      if (names !== listed) throw new Error('Die Werkzeugliste im Manifest passt nicht zum Server')
      await call('open_project', { path: 'demo' })
      const summary = await call('project_summary'), drc = await call('run_drc')
      const found = await call('search_library', { query: 'R_0603', kind: 'footprint', limit: 3 })
      if (!JSON.stringify(found).includes('R_0603')) throw new Error('Die mitgelieferte Bibliothek antwortet nicht')
      const box = await call('enclosure', { action: 'info' })
      if (!(box.parts?.length >= 2) || box.checks?.errors?.length) throw new Error('Das Gehäuse der Beispielplatine lässt sich nicht rechnen')
      return { tools: tools.length, ready, summary, drc }
    })
  } finally { await drop(tmp) }
}

/** Baut Server und Paket nach outDir. Rückgabe: Datei, Größe, Ergebnis der Selbstprüfung */
export async function makeMcpb(outDir = join(root, 'dist')) {
  const need = f => { if (!existsSync(join(root, f))) throw new Error(`${f} fehlt`); return join(root, f) }
  const lib = need('resources/grundbibliothek'), stage = join(outDir, 'mcp')
  need('resources/grundbibliothek/index/symbols.json'); need('resources/demo.kicad_pcb')
  await bundleServer(stage)
  // Die Werkzeugliste kommt vom laufenden Server, nicht aus einer zweiten Liste, die veralten könnte
  const tmp = mkdtempSync(join(tmpdir(), 'boardlab-mcpb-'))
  let tools, prompts
  try {
    [tools, prompts] = await withServer({ command: process.execPath, args: [join(stage, 'server', 'index.js')], env: bareEnv(tmp), cwd: tmp }, async client =>
      [(await client.listTools()).tools.map(t => ({ name: t.name, description: firstSentence(t.description ?? '') })), !!client.getServerCapabilities()?.prompts])
  } finally { await drop(tmp) }
  if (!tools.length) throw new Error('Der Server meldet keine Werkzeuge')
  const files = {
    'manifest.json': Buffer.from(JSON.stringify(manifestOf(tools, prompts), null, 2)),
    'icon.png': icon512(readFileSync(need('resources/icon.png'))),
    ...filesOf(stage, '', {}),
    ...filesOf(lib, 'grundbibliothek/', {}),
    LICENSE: readFileSync(need('LICENSE')),
    'THIRD-PARTY-NOTICES.txt': readFileSync(need('resources/THIRD-PARTY-NOTICES.txt'))
  }
  const file = join(outDir, `BoardLab-Claude-${pkg.version}.mcpb`)
  // feste Zeit: gleicher Inhalt ergibt die gleiche Datei
  const zip = zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) })
  writeFileSync(file, zip)
  return { file, stage, size: zip.length, check: await selfCheck(file) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await makeMcpb(process.argv[2] ? resolve(process.argv[2]) : undefined)
  console.log(`Claude-Erweiterung: ${r.file} (${(r.size / 1048576).toFixed(2).replace('.', ',')} MB)`)
  console.log(`Selbstprüfung: ${r.check.tools} Werkzeuge nach ${r.check.ready} ms, Beispielplatine geöffnet und geprüft: ${JSON.stringify(r.check.drc).slice(0, 220)} …`)
}
