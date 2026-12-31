// Echte 3D-Modelle: auspacken, Fundorte, mehrere und verborgene Modelle, Messen, gemessene Maße in Gehäuse und STEP-Export,
// Speichern im Projekt, Modelle neben der Platine (Hauptprozess) und die Liste der Bauteile ohne Modell. Nur selbst gebaute Daten.
//   npx tsx tests/models.ts
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { deflate, gzip } from 'pako'
import type { Board, Footprint, Model3D, ModelRef, Pad, Shape, Vec2 } from '../src/core/model'
import { add, rotate, sideView } from '../src/core/geom'
import { flipFootprint as flipAt, rotateFootprint as rotateAt } from '../src/core/edit/edit'
import { loadProject, saveProject } from '../src/core/edit/project'
import { classify, PKG_FROM } from '../src/core/packages'
import { bodyPrisms, bodySpan } from '../src/core/partBody'
import { bodySig, measuredBody, visibleModels } from '../src/core/modelBody'
import { isStep, isVrml, packingOf, stepText, unpackModel } from '../src/core/library/modelData'
import { measurePart, modelPath, modelScale, modelSpots, planModels, withBodies, type Box3 } from '../src/core/library/partModels'
import { deriveCase } from '../src/core/case/derive'
import { normalizeCase } from '../src/core/case/types'
import { boardStep } from '../src/core/export/step'
import { importBoard } from '../src/core/importBoard'
import { readNearModel } from '../src/main/nearModels'
import { quiet, rootOf, sameParts, sameState } from '../src/renderer/src/quiet'
import { styleOf } from '../src/renderer/src/boardStyle'
import { defaultTransform, libraryPlacement, type LibraryModel } from '../src/renderer/src/modelLibrary'
import { modelSummary, refReason, standCount } from '../src/renderer/src/modelRows'
import { autoKey, wantsModel, type AutoModel } from '../src/renderer/src/modelAuto'
import type { ModelFile } from '../src/renderer/src/modelLoad'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) <= e
const throws = (f: () => unknown): string => { try { f(); return '' } catch (e) { return (e as Error).message } }

// ---------- Baukasten ----------
const pad = (num: string, x: number, y: number, w = 0.8, h = 0.9, type: Pad['type'] = 'smd'): Pad =>
  ({ num, type, shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Paste', 'F.Mask'], net: 0 }) as Pad
const ref = (path: string, extra: Partial<ModelRef> = {}): ModelRef => ({ path, offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0], ...extra })
const part = (name: string, extra: Partial<Footprint> = {}): Footprint => ({ ref: name, value: '', lib: 'X:TEIL', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [pad('1', -1, 0), pad('2', 1, 0)], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...extra }) as Footprint
const box = (x0: number, y0: number, x1: number, y1: number): Shape[] => ([[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]] as const).map(([ax, ay, bx, by]) => ({ t: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by }, w: 0.1 }) as Shape)
const drawn = (layer: string, ...shapes: Shape[]) => shapes.map(shape => ({ layer, shape }))
const plate = (footprints: Footprint[], extra: Partial<Board> = {}): Board => ({ name: 'Test', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, nets: [''], outline: [[{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }]], bbox: { minX: -20, minY: -20, maxX: 20, maxY: 20 }, tracks: [], vias: [], zones: [], graphics: [], texts: [], warnings: [], footprints, ...extra }) as unknown as Board
const rotateFootprint = (f: Footprint, deg: number): Footprint => rotateAt(plate([f]), 0, deg).footprints[0], flipFootprint = (f: Footprint): Footprint => flipAt(plate([f]), 0).footprints[0]
/** Netzpunkte eines Quaders in Modellkoordinaten (y zeigt im Modell nach oben) */
const cuboid = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => Float32Array.from([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))))
const bytes = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
/** Kleinster gültiger Zstandard-Rahmen: ein ungepackter Block, Größe steht im Kopf */
const zstd = (d: Uint8Array) => { const h = 1 | d.length << 3; return Uint8Array.from([0x28, 0xb5, 0x2f, 0xfd, 0xa0, d.length & 255, d.length >> 8 & 255, d.length >> 16 & 255, 0, h & 255, h >> 8 & 255, h >> 16 & 255, ...d]) }
const STEP = "ISO-10303-21;\nHEADER;\nFILE_NAME('Geh\xe4use \x8a\x9f','',(''),(''),'','','');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n", step = bytes(STEP)

console.log('=== Auspacken')
{
  const forms: [string, Uint8Array, string | undefined][] = [['ungepackt', step, undefined], ['Zstandard (KiCad)', zstd(step), 'zstd'], ['zlib (Altium, BoardLab)', deflate(step), 'zlib'], ['zlib ohne Verdichtung', deflate(step, { level: 0 }), 'zlib'], ['gzip (.stpz)', gzip(step), 'gzip']]
  for (const [name, d, p] of forms) ok(packingOf(d) === p && stepText(d) === STEP, `${name}: am Dateianfang erkannt, Inhalt Byte für Byte derselbe`)
  ok(stepText(zstd(gzip(step))) === STEP, 'eingebettete .stpz: zweimal gepackt')
  ok(unpackModel(step) === step, 'Ungepacktes wird nicht kopiert')
  const big = new Uint8Array(200_000)
  ok(/zu groß/.test(throws(() => unpackModel(deflate(big), 100_000))) && throws(() => unpackModel(deflate(big), 300_000)) === '', 'zlib: Grenze für die ausgepackte Größe')
  ok(throws(() => unpackModel(zstd(big.subarray(0, 60_000)), 50_000)) !== '', 'Zstandard: dieselbe Grenze')
  for (const [name, d] of [['zlib', deflate(step)], ['gzip', gzip(step)], ['Zstandard', zstd(step)]] as const) ok(throws(() => unpackModel(d.subarray(0, d.length - 12))) !== '', `${name}, abgeschnitten: Fehler statt halber Datei`)
  const vrml = bytes('#VRML V2.0 utf8\nShape {}')
  ok(isVrml(vrml) && !isStep(vrml) && /kein STEP/.test(throws(() => stepText(vrml))), 'VRML wird erkannt und nicht als STEP ausgegeben')
  ok(isStep(bytes('/* Werkzeug X */\n' + STEP)) && isStep(bytes('\xef\xbb\xbf' + STEP)) && !isStep(bytes('Fehler 404')), 'STEP-Kopf auch nach Kommentar oder BOM; Fehlerseiten sind keine Modelle')
}

console.log('=== Wo liegt die Datei zu einem Verweis?')
{
  const spots = (p: string, extra: Partial<ModelRef> = {}) => modelSpots(ref(p, extra)).map(s => s.at + ':' + ('rel' in s ? s.rel : 'id' in s ? s.id : ''))
  ok(spots('${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.wrl').join() === 'kicad:Resistor_SMD.3dshapes/R_0603_1608Metric', 'KiCad-Bibliothek, statt .wrl die STEP-Datei')
  ok(spots('${KIPRJMOD}/3d/teil.step').join() === 'folder:3d/teil.step' && spots(':KIPRJMOD:3d/teil.step').join() === 'folder:3d/teil.step', 'Ordner der Platine, auch in alter Schreibweise')
  ok(spots('../libs/teil.stp').join() === 'folder:../libs/teil.stp', 'relativer Verweis: ab dem Ordner der Platine (ob er darin bleibt, prüft der Hauptprozess)')
  ok(spots('C:\\Users\\x\\teil.STEP').join() === 'folder:C:/Users/x/teil.STEP', 'absoluter Pfad: gilt nur, falls er in den Ordner der Platine zeigt')
  ok(!spots('${EASYEDA2KICAD}/x.3dshapes/USB.wrl').some(s => s.startsWith('folder')) && !spots('${KICAD9_3RD_PARTY}/y/USB.stp').some(s => s.startsWith('folder')), 'Pfadvariable eines anderen Rechners: hier nicht auffindbar')
  ok(spots('kicad-embed://a.step').join() === 'board:embed:a.step' && !spots('kicad-embed://a.wrl').length, 'eingebettet: STEP ja, VRML nicht')
  ok(!spots('teil.igs').length && !spots('').length, 'andere Formate und leere Verweise: nichts zu holen')
  ok(modelPath('$(KISYS3DMOD)/a/b.wrl').root === 'KISYS3DMOD' && modelPath('$(KISYS3DMOD)/a/b.wrl').rest === 'a/b.wrl', 'Schreibweise mit runden Klammern')
  ok(modelScale(ref('a.wrl', { scale: [0.3937, 0.3937, 0.3937] })) === undefined && modelScale(ref('a.step', { scale: [1, 1, 2] }))?.join() === '1,1,2', 'alte .wrl in Zehntelzoll sind 1:1, echte Skalierung zählt')
  const s1 = modelSpots(ref('${KICAD8_3DMODEL_DIR}/C.3dshapes/C.step', { scale: [1, 1, 2] }))[0], s0 = modelSpots(ref('${KICAD8_3DMODEL_DIR}/C.3dshapes/C.step'))[0]
  ok(s1.key !== s0.key && s1.scale?.join() === '1,1,2', 'dieselbe Datei in anderer Größe ist ein eigenes Netz')
}

console.log('=== Welche Modelle zeigt ein Bauteil?')
{
  const A = ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/A.step'), B = ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/B.step', { offset: [0, 0, 2] }), H = ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/H.step', { hide: true }), W = ref('${EASYEDA2KICAD}/x.3dshapes/W.wrl')
  // „im Paket" ist nur, was unter M.3dshapes liegt – ein Verweis mit fremder Pfadvariable wird dort auch gesucht, aber nicht gefunden
  const all = (k: string) => !/W$/.test(k), none = () => undefined
  const two = part('U1', { models: [H, A, B] }), p = planModels(plate([two]), all).parts[0]
  ok(p.use.map(m => m.name).join() === 'A.step,B.step' && p.use[1].dz === 2 && p.from === 'kicad', 'alle sichtbaren Modelle, das verborgene nicht – auch wenn es als erstes steht')
  ok(visibleModels({ models: [A, { path: 'x' } as unknown as ModelRef, H] }).length === 1, 'unvollständige Verweise aus einer kaputten Projektdatei stören nicht')
  const open = planModels(plate([two]), none)
  ok(open.parts[0].open && open.want.size === 2, 'noch nicht geladen: beide Dateien werden angefordert')
  const dead = planModels(plate([part('U2', { models: [W] })]), all).parts[0]
  ok(!dead.use.length && !dead.open && dead.missing[0] === W, 'Verweis ins Leere: gilt als „kein Modell", steht aber noch da')
  const gone = planModels(plate([part('U2', { models: [A] })]), () => false).parts[0]
  ok(!gone.use.length && gone.missing[0] === A, 'Datei fehlt in der Bibliothek: ebenso')
  const found = { ...ref('easyeda:' + 'a'.repeat(32)), src: 'easyeda' as const }
  ok(planModels(plate([part('U3', { models: [W], found })]), all).parts[0].from === 'auto', 'dann gilt das automatisch gefundene Modell')
  ok(planModels(plate([part('U3', { models: [A], found })]), all).parts[0].use.map(m => m.name).join() === 'A.step', '… aber nie anstelle eines vorhandenen')
  const lib = (f: Footprint): Model3D => ({ key: 'lib:TEIL', name: 'eigen.step', at: f.at, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: f.side, ref: f.ref })
  ok(planModels(plate([two]), all, lib).parts[0].from === 'own' && planModels(plate([two]), k => k !== 'lib:TEIL', lib).parts[0].from === 'kicad', 'eigenes Modell geht vor; ist es unlesbar, zählt wieder das der Bauform')
  // eingebettet (Altium) und derselbe Bezeichner zweimal: zwei gleiche Kanäle auf einer Platine
  const m3 = (key: string, x: number): Model3D => ({ key, name: key, at: { x, y: 0 }, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: 'top', ref: 'R1' })
  const twin = planModels(plate([part('R1', { at: { x: 0, y: 0 } }), part('R1', { at: { x: 10, y: 0 } })], { models3d: [m3('k1', 10.2), m3('k2', 0.1)], stepData: { k1: step, k2: step } }), all)
  ok(twin.parts[0].use[0]?.key === 'k2' && twin.parts[1].use[0]?.key === 'k1', 'gleicher Bezeichner zweimal: jedes Bauteil bekommt das Modell an seiner Stelle')
  const free = planModels(plate([], { models3d: [{ ...m3('k1', 1), ref: '' }], stepData: { k1: step } }), all)
  ok(free.loose.length === 1, 'freier Körper ohne Bauteil bleibt erhalten')
}

console.log('=== Am Modell gemessene Maße')
/** Körper 4 × 2 × 1,5 mm, um 0,5/0,25 mm (Draufsicht, y nach oben) neben dem Ursprung der Bauform */
const M = ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/M.step', { offset: [0.5, 0.25, 0] }), mesh = cuboid(-2, -1, -0.1, 2, 1, 1.5)
const points = (key: string) => key.includes('M.step') || key.startsWith('kicad:') || key.startsWith('lib:') || key.startsWith('easyeda:') ? [mesh] : undefined
const measured = (f: Footprint) => withBodies(plate([f]), planModels(plate([f]), () => true), points, new Map<string, Box3 | undefined>()).footprints[0]
{
  const base = part('U1', { lib: 'X:Unbekannt', models: [M], pads: [1, 2, 3, 4, 5].map(i => pad(String(i), i * 2 - 6, 0)) })
  const same = (f: Footprint, what: string) => {
    const b = measuredBody(measured(f)), want = sideView(f, { x: 0.5, y: -0.25 })
    ok(!!b && near((b.minX + b.maxX) / 2, want.x) && near((b.minY + b.maxY) / 2, want.y) && near(b.maxX - b.minX, 4) && near(b.maxY - b.minY, 2) && near(b.z1, 1.5) && near(b.z0, -0.1), what)
  }
  same(base, 'Oberseite: Mitte, Länge × Breite und Höhe wie im Modell')
  same(rotateFootprint({ ...base, at: { x: 7, y: 3 } }, 90), 'um 90° gedreht und verschoben: im Bauteilsystem unverändert')
  same(rotateFootprint({ ...base, at: { x: 7, y: 3 } }, 37), 'um 37° gedreht: ebenso, ohne aufgeblähte Hülle')
  same(flipFootprint(rotateFootprint({ ...base, at: { x: 7, y: 3 } }, 90)), 'Unterseite: gespiegelt wie die Pads, Höhe zählt von der Platine weg')
  // zwei Modelle übereinander (Sockel und Baustein)
  const tall = part('U2', { models: [M, ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/M2.step', { offset: [0, 0, 3] })] })
  ok(near(measuredBody(measured(tall))!.z1, 4.5), 'zwei Modelle: die Höhe geht bis zum oberen')
  const half = plate([part('U8', { models: [M, ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/X.step')] })])
  ok(withBodies(half, planModels(half, k => !/X$/.test(k)), points, new Map()) === half, 'eines von zwei Modellen fehlt: keine gemessene Höhe, sie wäre zu klein')
  // Kennung: gilt nur zu diesen Modellen in dieser Lage
  const m = measured(base)
  ok(measuredBody({ ...m, models: [{ ...M, offset: [0, 0, 1] }] }) === undefined && measuredBody({ ...m, side: 'bottom' }) === undefined && measuredBody({ ...m, body: { ...m.body!, z1: NaN } }) === undefined, 'andere Lage, andere Seite oder kaputte Werte: Messung verfällt')
  ok(measuredBody({ ...m, at: { x: 5, y: 5 }, rot: 45, ref: 'U9' })?.z1 === m.body!.z1, 'Verschieben, Drehen und Umbenennen lassen sie gelten')
  const b1 = plate([m]), plan = planModels(b1, () => true)
  ok(withBodies(b1, plan, points, new Map()) === b1, 'nichts Neues: dieselbe Platine (keine Endlosschleife)')
  ok(withBodies(b1, planModels(b1, () => false), points, new Map()).footprints[0].body !== undefined, 'Datei hier nicht vorhanden: eine frühere Messung bleibt')
  const own = (f: Footprint): Model3D => ({ key: 'lib:X', name: 'eigen.step', at: f.at, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: f.side, ref: f.ref })
  const bare = plate([part('U5')]), with1 = withBodies(bare, planModels(bare, () => true, own), points, new Map())
  ok(with1.footprints[0].body?.sig.endsWith('+') === true && !!measuredBody(with1.footprints[0]), 'eigenes Modell des Nutzers: gemessen, obwohl es nicht in der Bauform steht')
  ok(withBodies(with1, planModels(with1, () => true), points, new Map()).footprints[0].body === undefined, '… und mit ihm verschwinden auch die Maße')
  let runs = 0
  const cache = new Map<string, Box3 | undefined>(), count = (k: string) => { runs++; return points(k) }
  for (let i = 0; i < 50; i++) measurePart(planModels(plate([{ ...base, ref: 'U' + i, at: { x: i, y: 2 * i }, rot: 90 }]), () => true).parts[0], count, cache)
  ok(runs === 1, 'fünfzig gleiche Bauteile an verschiedenen Stellen: einmal gerechnet')
}

console.log('=== Gemessene Maße in Gehäuse, STEP und Gehäuseerkennung')
{
  // unbekannter Stecker, 9 mm hoch: Schätzung und Messung liegen weit auseinander
  const lines = (n: number) => Array.from({ length: n }, (_, i) => pad(String(i + 1), i * 2 - n + 1, 0))
  const Q = ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/M.step'), high = cuboid(-6, -4, -3, 6, 4, 9), pts = (k: string) => k ? [high] : undefined
  const f0 = part('J1', { lib: 'Connector_X:Spezialteil', pads: lines(5), models: [Q] }), b0 = plate([f0]), f = withBodies(b0, planModels(b0, () => true), pts, new Map()).footprints[0]
  const k0 = classify(f0), k = classify(f)
  ok(k.h === 9 && k.l === 12 && k.w === 8 && k.hFrom === 'model' && k.from === 'model' && PKG_FROM[k.hFrom] === 'aus 3D-Modell' && k0.hFrom !== 'model', `Höhe und Umriss aus dem Modell (${k.l} × ${k.w} × ${k.h} mm statt ${k0.l.toFixed(1)} × ${k0.w.toFixed(1)} × ${k0.h.toFixed(1)} mm)`)
  const sp = bodySpan(f, k)!
  ok(near(sp.z1, 9) && near(sp.z0, 0) && near(sp.l, 12), 'Hülle für Prüfungen: ab der Platine, Anschlussdrähte in den Bohrungen zählen nicht')
  const lv = (x: Footprint) => deriveCase(plate([x]), normalizeCase(undefined)).levels
  ok(lv(f).zTop - lv(f0).zTop > 0.5 && Math.max(...bodyPrisms(f, k).map(p => p.z1)) <= 9.001, `Gehäuse rechnet mit 9 mm Bauhöhe (Deckel ${(lv(f).zTop - lv(f0).zTop).toFixed(1)} mm höher)`)
  const st = boardStep(plate([f]))
  ok(st.boxes === 1 && !st.embedded, 'STEP-Export ohne Modelle: ein Ersatzkörper')
  // Beinchen: Die Hülle misst mehr als den Körper
  const soic = part('U1', { lib: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', models: [Q], pads: [1, 2, 3, 4].map(i => pad(String(i), -2.7, -1.905 + (i - 1) * 1.27, 1.5, 0.6)).concat([5, 6, 7, 8].map(i => pad(String(i), 2.7, 1.905 - (i - 5) * 1.27, 1.5, 0.6))) })
  const ks = classify({ ...soic, body: { sig: bodySig(soic), minX: -3, maxX: 3, minY: -2.5, maxY: 2.5, z0: 0, z1: 1.6 } })
  ok(ks.h === 1.6 && ks.hFrom === 'model' && ks.l < 5.1 && Math.min(ks.l, ks.w) < 4.1, 'SOIC: nur die Höhe – seine Beinchen gehören nicht zum Körper')
  // nur über die Pads gefunden: widerlegt keine Angabe aus dem Namen
  const cap = part('C1', { lib: 'Capacitor_SMD:CP_Elec_6.3x5.4', found: { ...Q, src: 'kicad' }, pads: [pad('1', -2.7, 0, 3.5, 1.6), pad('2', 2.7, 0, 3.5, 1.6)] }), body = { sig: bodySig(cap), minX: -3.3, maxX: 3.3, minY: -3.3, maxY: 3.3, z0: 0, z1: 7.7 }
  ok(classify({ ...cap, body }).h === 5.4 && classify({ ...cap, found: { ...Q, path: 'easyeda:' + 'b'.repeat(32), src: 'easyeda' }, body: { ...body, sig: bodySig({ ...cap, found: { ...Q, path: 'easyeda:' + 'b'.repeat(32), src: 'easyeda' } }) } }).h === 7.7, '„6.3x5.4" im Namen schlägt ein nur über die Pads gefundenes Modell, nicht aber das des Herstellers')
  const below = { ...f0, body: { sig: bodySig(f0), minX: -6, maxX: 6, minY: -1, maxY: 1, z0: -9, z1: 0.1 } }
  ok(classify(below).hFrom !== 'model' && bodySpan(below, classify(below))!.z0 === -9, 'Körper auf der Gegenseite (durchgesteckte Leiste): keine Bauhöhe auf dieser Seite, aber Platzbedarf dort')
}

console.log('=== Gehäuseerkennung: Ergänzungen')
{
  const two = (d: number, w: number, h: number) => [pad('1', -d, 0, w, h), pad('2', d, 0, w, h)]
  // IPC-Generatoren zeichnen Platzbedarf und Körper auf dieselbe Lage
  const nested = part('D1', { lib: 'X:SOD2512X80N', pads: two(1.15, 1.1, 0.5), localGraphics: drawn('F.Fab', ...box(-1.98, -1.15, 1.98, 1.15), ...box(-0.85, -0.63, 0.85, 0.63)) as Footprint['localGraphics'] }), k = classify(nested)
  ok(near(k.l, 1.7, 0.02) && near(k.w, 1.26, 0.02), `zwei Rechtecke ineinander: innen der Körper (${k.l.toFixed(2)} × ${k.w.toFixed(2)} mm)`)
  const shroud = classify(part('J1', { lib: 'X:Wannenstecker', pads: [0, 1, 2, 3, 4].flatMap(i => [pad(String(2 * i + 1), i * 2.54 - 5.08, -1.27, 1.7, 1.7, 'thru'), pad(String(2 * i + 2), i * 2.54 - 5.08, 1.27, 1.7, 1.7, 'thru')]), localGraphics: drawn('F.Fab', ...box(-10.2, -4.4, 10.2, 4.4), ...box(-8.9, -3.2, 8.9, 3.2)) as Footprint['localGraphics'] }))
  ok(near(Math.max(shroud.l, shroud.w), 20.4, 0.1), 'Wannenstecker: außen der Körper, innen seine Öffnung')
  const xfl = classify(part('L1', { lib: 'X:L_Hersteller-XFL4020', value: '2u2', pads: two(1.19, 1, 3.4), localGraphics: drawn('F.SilkS', ...box(-2.4, -2.4, 2.4, 2.4)) as Footprint['localGraphics'] }))
  ok(xfl.kind === 'chipL' && xfl.l > 3.8 && xfl.w > 3.8, `„XFL4020" ist eine 4 × 4-mm-Drossel, kein Chip 4020 (${xfl.l.toFixed(1)} × ${xfl.w.toFixed(1)} mm)`)
  const kind = (value: string, lib = 'X:D', props: Record<string, string> = {}) => classify(part('D3', { lib, value, props, pads: two(1, 1, 1.4) })).kind
  ok(kind('VCCLED') === 'chipLED' && kind('GRN', 'X:LTST-S220') === 'chipLED' && kind('APTD1608', 'X:D', { Description: 'Standard LEDs; SMD 0609 Dome Lens' }) === 'chipLED', 'Leuchtdiode an Wert, Baureihe oder Beschreibung erkannt')
  ok(classify(part('CHG', { lib: 'X:CHIPLED_0603_NOOUTLINE', pads: two(0.8, 0.8, 0.8) })).kind === 'chipLED', '„CHIPLED_0603" ist eine Leuchtdiode, auch wenn das Bauteil CHG heißt')
  const pins = [0, 1, 2, 3, 4, 5].map(i => pad(String(i + 1), i * 2.54 - 6.35, 0, 1.8, 1.8, 'thru')), squares = [0, 1, 2, 3, 4, 5].flatMap(i => box(i * 2.54 - 6.6, -0.25, i * 2.54 - 6.1, 0.25))
  const strip = classify(part('X1', { lib: 'X:SIP-6', pads: pins, localGraphics: drawn('F.Fab', ...squares) as Footprint['localGraphics'] }))
  ok(Math.min(strip.l, strip.w) > 1.5, `nur die Pins gezeichnet: kein 0,5 mm dünner Körper (${strip.l.toFixed(1)} × ${strip.w.toFixed(1)} mm)`)
  ok(classify(part('1N4148-1', { value: 'CD4148WP', lib: 'EasyEDA:D1206-RD', pads: two(1.34, 1.79, 1.62) })).kind === 'diode', '„D1206" ist eine Diode in Baugröße 1206, wie „R1206" ein Widerstand ist')
  const chip = (lib: string, l: number, w: number, d = 0.79) => classify(part('C1', { lib, pads: two(d, 0.97, 0.76), localGraphics: drawn('F.Fab', ...box(-l / 2, -w / 2, l / 2, w / 2)) as Footprint['localGraphics'] }))
  ok(near(chip('X:0603', 3.56, 1.78).l, 1.6) && near(chip('X:0603', 3.56, 1.78).h, 0.87), 'Druck um beide Pads eines Chips: Es gilt die Baugröße aus dem Namen, nicht das doppelt so große Rechteck')
  ok(near(chip('X:0603', 1.7, 0.9).l, 1.7) && near(chip('X:KASTEN', 3.56, 1.78).l, 3.56) && near(chip('X:MSS1812T', 18.3, 18.3, 5).l, 18.3), '… ein Umriss zwischen den Pads, ohne Baugröße im Namen oder mit unpassenden Pads bleibt')
  const none = (lib: string, pads: Pad[], extra: Partial<Footprint> = {}) => { const f = part('X9', { lib, pads, ...extra }); return classify(f).kind === 'none' && !wantsModel(f) }
  ok(none('X:ARDUINO_UNO', pins, { noBody: true }) && none('X:1X07_CASTEL', pins) && none('X:PAD_MTG_7R0_DRL3R5', [pad('1', 0, 0, 7, 7, 'thru')]) && none('X:MTHOLEAAAB', [pad('1', 0, 0, 6, 6, 'thru')]), 'Vorlage der ganzen Platine, Randkontakte und Befestigungslöcher: kein Körper, keine Modellsuche')
  ok(kind('SS14') === 'diode' && kind('SS14', 'X:D', { Description: 'Schottky diode for LED driver' }) === 'diode' && kind('INSTALLED') === 'diode', 'eine Diode „für LED-Treiber" bleibt eine Diode')
}

console.log('=== Speichern im Projekt')
{
  const f = part('U1', { models: [ref('kicad-embed://a.step')], found: { ...ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/M.step'), src: 'kicad' }, drawn: true })
  const b = plate([{ ...f, body: { sig: bodySig(f), minX: -1, maxX: 1, minY: -1, maxY: 1, z0: 0, z1: 2 } }], { stepData: { 'embed:a.step': zstd(step), 'case-addon:x': deflate(step), 'folder:3d/b.stpz': gzip(step) }, look: { mask: 'blue', finish: 'hasl' } })
  const r = loadProject(saveProject(b)), g = r.footprints[0]
  ok(Object.values(r.stepData ?? {}).length === 3 && Object.values(r.stepData!).every(d => stepText(d) === STEP), 'Modelle in jeder Packung überstehen Speichern und Laden')
  ok(r.look?.mask === 'blue' && r.look.finish === 'hasl' && styleOf(r.look).mask === 'blue', 'Lackfarbe und Oberfläche ebenso')
  ok(g.found?.src === 'kicad' && g.drawn === true && measuredBody(g)?.z1 === 2, 'gefundenes Modell, angenommener Körper und gemessene Maße ebenso')
  ok(styleOf(undefined).mask === 'green' && styleOf(undefined).finish === 'enig' && styleOf({ mask: 'constructor' }).mask === 'green' && styleOf({ mask: 'türkis' }).mask === 'green', 'ohne Angabe oder mit unbekannter Farbe: grün und vergoldet')
}

console.log('=== Stille Ergänzungen')
{
  const a = plate([part('R1'), part('R2')]), b = quiet(a, { ...a, footprints: a.footprints.map(f => ({ ...f, drawn: true })) }), c = quiet(b, { ...b }), d = { ...c, name: 'neu' }
  ok(rootOf(c) === a && sameState(c, a) && sameState(b, c) && !sameState(d, a), 'gefundene Modelle und Maße sind keine Änderung, eine Bearbeitung danach schon')
  ok(quiet(a, a) === a && !sameState(a, null) && sameState(null, null), 'ohne Ergänzung bleibt es dieselbe Platine')
  ok(sameParts(a.footprints, b.footprints) && !sameParts(a.footprints, a.footprints.map(f => ({ ...f, value: '1k' }))) && !sameParts(a.footprints, a.footprints.slice(1)), 'nur Modelle anders: Die Ansicht muss die Platine nicht neu aufbauen')
}

console.log('=== Eigene Modellbibliothek auf beiden Seiten')
{
  // Das eigene Modell ist um dx/dy verschoben und soll genau über Pad 7 sitzen – oben wie unten, gedreht wie ungedreht
  const at = { x: 1.5, y: -0.75 }, base = part('U1', { pads: [pad('7', at.x, at.y)] })
  const lib: Record<string, LibraryModel> = { TEIL: { key: 'TEIL', file: 'eigen.step', bytes: step, tf: { ...defaultTransform(), dx: at.x, dy: -at.y } } }
  const over = (f: Footprint) => { const p = libraryPlacement(f, lib)!.at, q: Vec2 = f.pads[0].at; return near(p.x, q.x) && near(p.y, q.y) && near(q.x, add(rotate(f.pads[0].local, f.rot), f.at).x) }
  ok(over(base) && over(rotateFootprint({ ...base }, 90)) && over(flipFootprint(base)) && over(flipFootprint(rotateFootprint(base, 30))), 'Verschiebung zählt in der Draufsicht der Bauform, auch auf der Unterseite')
}

console.log('=== Modelle neben der Platine (Hauptprozess)')
{
  const root = mkdtempSync(join(tmpdir(), 'boardlab-nah-')), dir = join(root, 'Projekt'), out = join(root, 'Fremd')
  mkdirSync(join(dir, '3d'), { recursive: true }); mkdirSync(out)
  const board = join(dir, 'platine.kicad_pcb')
  writeFileSync(board, ''); writeFileSync(join(dir, '3d', 'teil.step'), step); writeFileSync(join(dir, '3d', 'alt.stp'), step); writeFileSync(join(dir, 'geheim.txt'), 'x'); writeFileSync(join(out, 'fremd.step'), step)
  const got = async (rel: unknown, max?: number) => { const r = await readNearModel(board, rel, max); return !r ? 'nein' : 'error' in r ? 'Fehler: ' + r.error : 'ja' }
  ok(await got('3d/teil.step') === 'ja' && await got('./3d/../3d/teil.step') === 'ja' && await got(join(dir, '3d', 'teil.step')) === 'ja', 'im Ordner der Platine: relativ, mit Umweg und mit vollem Pfad')
  ok(await got('3d/alt.wrl') === 'ja' && await got('3d/nix.wrl') === 'nein', 'statt der .wrl die STEP-Datei gleichen Namens')
  ok(await got('../Fremd/fremd.step') === 'nein' && await got(join(out, 'fremd.step')) === 'nein' && await got('..\\Fremd\\fremd.step') === 'nein', 'außerhalb: nie, auch nicht mit vollem Pfad')
  ok(await got('geheim.txt') === 'nein' && await got('platine.kicad_pcb') === 'nein' && await got('3d') === 'nein', 'nur STEP-Dateien')
  ok(await got('3d/teil.step:strom') === 'nein' && await got('3d/teil.step:strom.step') === 'nein' && await got('\\\\rechner\\freigabe\\x.step') === 'nein' && await got('3d/te*l.step') === 'nein' && await got('') === 'nein' && await got(5) === 'nein', 'Nebenströme, Netzwerkpfade, Platzhalter und Unsinn: nein')
  ok(/zu groß/.test(await got('3d/teil.step', 20)), 'Größengrenze mit Klartext')
  let linked = true
  try { symlinkSync(out, join(dir, 'link'), 'junction') } catch { linked = false }
  if (linked) ok(await got('link/fremd.step') === 'nein', 'Verknüpfung, die aus dem Ordner herausführt: nein')
  else console.log('  –   Verknüpfungen lassen sich hier nicht anlegen (Prüfung ausgelassen)')
  rmSync(root, { recursive: true, force: true })
}

console.log('=== Holen und Einlesen')
{
  // Statt Netz und Hintergrund-Leser: Antworten nach Drehbuch
  const g = globalThis as unknown as Record<string, unknown>, asked: string[] = []
  let crash = '', workers = 0
  class FakeReader {
    onmessage: ((e: { data: unknown }) => void) | null = null
    onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null
    dead = false
    constructor() { workers++ }
    terminate() { this.dead = true }
    postMessage(m: { models: { key: string; data: Uint8Array }[] }) {
      setTimeout(() => {
        if (this.dead) return
        const { key, data } = m.models[0]
        if (key === crash) this.onerror?.({ message: 'Speicher', preventDefault() {} })
        else this.onmessage?.({ data: isStep(unpackModel(data)) ? { type: 'model', key, meshes: [{ position: mesh, index: new Uint32Array(3), color: [1, 1, 1], groups: [] }] } : { type: 'model', key, error: 'Das ist keine STEP-Datei.' } })
      }, 1)
    }
  }
  const files: Record<string, () => { status: number; body?: Uint8Array; json?: unknown }> = {
    '/lib/kicad-packages3D-master/M.3dshapes/A.step': () => ({ status: 200, body: step }), '/lib/kicad-packages3D-master/M.3dshapes/B%23.step': () => ({ status: 200, body: step }),
    '/lib/kicad-packages3D-master/M.3dshapes/X.step': () => ({ status: 200, body: bytes('<html>') }), ['/ext/model?uuid=' + 'c'.repeat(32)]: () => ({ status: 502, json: { error: 'EasyEDA bremst gerade' } }), ['/ext/model?uuid=' + 'd'.repeat(32)]: () => ({ status: 404, json: { error: 'keine Datei' } })
  }
  Object.assign(g, { window: globalThis, Worker: FakeReader, fetch: async (u: string) => { asked.push(u); const r = files[u]?.() ?? { status: 404 }; return { ok: r.status === 200, status: r.status, arrayBuffer: async () => r.body!.slice().buffer, json: async () => r.json } } })
  g.boardlab = { nearModel: async (base: string, rel: string) => base === 'P' && rel === '3d/n.step' ? { bytes: step } : rel === '3d/gross.step' ? { error: 'Die Modelldatei ist zu groß.' } : null }
  const { ModelStore, keepModels } = await import('../src/renderer/src/modelLoad')
  const K = (n: string) => ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/' + n), all = [K('A.step'), K('B#.step'), K('X.step'), K('fehlt.step'), ref('${KIPRJMOD}/3d/n.step'), ref('${KIPRJMOD}/3d/gross.step'), ref('easyeda:' + 'c'.repeat(32)), ref('kicad-embed://e.step'), ref('easyeda:' + 'd'.repeat(32))]
  const board = plate(all.map((m, i) => part('U' + i, { models: [m] })), { stepData: { 'embed:e.step': zstd(step) } })
  let told = 0
  const store = new ModelStore(() => { told++ }), src = { board, lib: {}, base: 'P' }, settle = async () => { for (let i = 0; i < 200 && store.count('fetch', 'read'); i++) await new Promise(r => setTimeout(r, 5)); await new Promise(r => setTimeout(r, 120)) }
  store.want(planModels(board, store.have).want.values(), src); store.want(planModels(board, store.have).want.values(), src)
  await settle()
  const st = (i: number) => store.files.get(modelSpots(all[i])[0].key)!
  ok(st(0).state === 'ok' && st(1).state === 'ok' && new Set(asked).size === asked.length, 'Bibliothek: geladen, Sonderzeichen im Namen kodiert, nichts doppelt geholt')
  ok(st(2).state === 'bad' && /keine STEP/.test(st(2).why ?? '') && st(3).state === 'missing', 'keine STEP-Datei und fehlende Datei werden unterschieden')
  ok(st(4).state === 'ok' && st(5).state === 'bad' && /zu groß/.test(st(5).why ?? ''), 'Modell aus dem Ordner der Platine, mit Grund bei Ablehnung')
  ok(st(6).state === 'bad' && st(6).retry === true && st(6).why === 'EasyEDA bremst gerade', 'EasyEDA bremst: unlesbar mit Grund, wird später erneut versucht')
  ok(st(8).state === 'missing' && !st(8).retry, 'EasyEDA hat die Datei nicht: endgültig, kein neuer Versuch')
  ok(st(7).state === 'ok' && told >= 1, 'eingebettetes, mit Zstandard gepacktes Modell')
  const plan = planModels(board, store.have)
  ok(plan.parts.filter(p => p.use.length).length === 4 && !plan.want.size, 'vier von neun Bauteilen haben ein Modell, mehr ist nicht zu holen')
  // Speichern: Das Modell aus dem Ordner kommt mit in die Datei und gilt danach auch ohne den Ordner
  const kept = keepModels(board, store.files, deflate), back = loadProject(saveProject(kept))
  ok(kept !== board && !!kept.stepData!['folder:3d/n.step'] && Object.keys(kept.stepData!).length === 2 && stepText(back.stepData!['folder:3d/n.step']) === STEP, 'Modelle neben der Platine werden ins Projekt gelegt, andere nicht')
  ok(keepModels(kept, store.files, deflate) === kept, '… und nur einmal')
  const alone = new ModelStore(() => undefined); alone.want(planModels(back, alone.have).want.values(), { board: back, lib: {}, base: null })
  for (let i = 0; i < 200 && alone.count('fetch', 'read'); i++) await new Promise(r => setTimeout(r, 5))
  ok(alone.have('folder:3d/n.step') === true, 'das gespeicherte Projekt zeigt sie auch an einem anderen Ort')
  // Absturz des Lesers an einer Datei: Die übrigen werden trotzdem gelesen
  crash = modelSpots(all[0])[0].key; store.drop(); workers = 0
  store.want(planModels(board, store.have).want.values(), src); await settle()
  ok(st(0).state === 'bad' && st(1).state === 'ok' && st(7).state === 'ok' && workers >= 2, 'Leser stürzt an einer Datei ab: neuer Leser, der Rest wird gelesen')
  crash = ''; store.drop((_, f) => f.state === 'bad'); store.want(planModels(board, store.have).want.values(), src); await settle()
  ok(st(0).state === 'ok', '„Erneut suchen" holt sie noch einmal')
  store.drop(); store.want(planModels(board, store.have).want.values(), src); store.drop(); await new Promise(r => setTimeout(r, 60))
  ok(store.files.size === 0, 'anderes Projekt: Späte Antworten des bisherigen kommen nicht mehr an')
  store.dispose(); alone.dispose()
}

console.log('=== Liste der Bauteile ohne echtes Modell')
{
  const W = ref('${EASYEDA2KICAD}/x.3dshapes/W.wrl'), A = ref('${KICAD8_3DMODEL_DIR}/M.3dshapes/A.step')
  const fs = [part('R1', { models: [A] }), part('R2', { models: [W], lib: 'X:Fremd' }), part('R10', { models: [W], lib: 'X:Fremd' }), part('R3', { lib: 'X:Ohne' }), part('R4', { dnp: true }), part('TP1', { role: 'test', pads: [pad('1', 0, 0)] }), part('R5', { lib: 'X:Gut', drawn: true }), part('R6', { found: { ...A, src: 'kicad' }, models: [W] }), part('R7', { models: [ref('kicad-embed://c.wrl')], lib: 'X:Innen' })]
  const plan = planModels(plate(fs), k => k.includes('A')), known = new Map<string, AutoModel>([[autoKey(fs[1]), { model: null, src: 'none', detail: '', miss: ['noMatch', 'noNumber'] }], [autoKey(fs[3]), { model: null, src: 'none', detail: '', miss: ['noMatch', 'paused'], retry: true }]])
  const files = new Map<string, ModelFile>(), s = modelSummary(plan, known, files, false)
  ok(s.total === 7 && s.real === 2 && s.auto.kicad === 1 && s.from.kicad === 1, `${s.real} von ${s.total}: nicht bestückte Teile und Prüfpunkte zählen nicht`)
  const row = (lib: string) => s.without.find(g => g.lib === lib)
  ok(s.without[0].lib === 'X:Fremd' && s.without[0].refs.join() === 'R2,R10', 'nach Bauform zusammengefasst, häufigste zuerst, Bezeichner in Zählfolge')
  ok(row('X:Fremd')!.why.length === 3 && /auf diesem Rechner nicht/.test(row('X:Fremd')!.why[0]) && /passt keine Bauform/.test(row('X:Fremd')!.why[1]) && /Teilenummer/.test(row('X:Fremd')!.why[2]), 'mit Gründen: Pfad fehlt, kein Treffer, keine Nummer')
  ok(row('X:Ohne')!.why.some(w => /angehalten/.test(w)) && row('X:Innen')!.why.some(w => /VRML/.test(w)), 'angehaltene Suche und eingebettetes .wrl werden genannt')
  ok(s.drawn.length === 1 && s.drawn[0].refs.join() === 'R5' && !row('X:Gut'), 'angenommener Körper steht nicht mehr in der Liste')
  const n = standCount(s), at = (r: string) => s.bare.get(fs.findIndex(f => f.ref === r))
  ok(at('R2') === 'stand' && at('R5') === 'drawn' && at('R1') === undefined && at('R4') === undefined && at('TP1') === undefined && n.stand === s.without.reduce((k, g) => k + g.refs.length, 0) + 1 && n.real + n.stand + n.load === s.total && n.text === '2 echte Modelle · 5 Ersatzdarstellungen (nicht maßgetreu)', `Zustand je Bauteil, Schild und Liste zählen gleich: ${n.text}`)
  ok([...modelSummary(plan, new Map(), files, true).bare.values()].filter(x => x === 'load').length > 0 && /laden noch|lädt noch/.test(standCount(modelSummary(plan, new Map(), files, true)).text), 'solange gesucht wird, heißt es „lädt", nicht „Ersatzdarstellung"')
  ok(modelSummary(plan, new Map(), files, true).without.find(g => g.lib === 'X:Fremd')!.open, 'solange gesucht wird, ist nichts endgültig')
  const poor = part('R8', { models: [A], lib: 'X:Arm' }), alone = modelSummary(planModels(plate([poor]), () => false), new Map([[autoKey(poor), { model: null, src: 'none', detail: '', miss: ['noLibrary', 'noNumber'] } as AutoModel]]), files, false).without[0]
  ok(alone.why.length === 2 && /nicht eingerichtet/.test(alone.why[0]), 'ohne KiCad-Bibliothek: ein Grund für alle, statt jeder fehlenden Datei einzeln')
  ok(/enthält dieses 3D-Modell nicht/.test(refReason(A, files)) && /nicht im Ordner/.test(refReason(ref('${KIPRJMOD}/a.step'), files)), 'fehlende Datei der KiCad-Bibliothek und des Projektordners')
  const E = ref('easyeda:' + 'd'.repeat(32)), eKey = modelSpots(E)[0].key
  ok(refReason(E, files) === 'EasyEDA hat zum 3D-Modell dieser Bauform keine Datei.' && /ließ sich nicht holen: gebremst/.test(refReason(E, new Map([[eKey, { spot: modelSpots(E)[0], state: 'bad', why: 'gebremst' }]]))), 'EasyEDA: „keine Datei" und „nicht erreichbar" werden unterschieden, ohne Nummernsalat')
  ok(/ist nicht zu verwenden: kaputt/.test(refReason(A, new Map([['kicad:M.3dshapes/A', { spot: modelSpots(A)[0], state: 'bad', why: 'kaputt' }]]))), 'unlesbare Datei nennt den Grund')
}

console.log('=== KiCad-Datei mit eingebettetem Modell und Farbe')
{
  // so schreibt KiCad 9 eingebettete Dateien: Zstandard, Base64 zwischen zwei Strichen
  const b64 = Buffer.from(zstd(step)).toString('base64')
  const pcb = `(kicad_pcb (version 20241229) (generator "test") (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
  (setup (stackup (layer "F.Mask" (type "Top Solder Mask") (color "Blue")) (layer "B.Mask" (type "Bottom Solder Mask") (color "Blue")) (copper_finish "HAL lead-free")))
  (net 0 "")
  (footprint "T:U" (layer "F.Cu") (at 10 10) (property "Reference" "U1") (property "Value" "X") (attr smd)
    (pad "1" smd rect (at -1 0) (size 1 1) (layers "F.Cu")) (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu"))
    (embedded_files (file (name "teil.step") (type model) (data |${b64}|) (checksum "0")))
    (model "kicad-embed://teil.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))
    (model "kicad-embed://teil.wrl" (hide yes) (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))
  (gr_rect (start 0 0) (end 20 20) (stroke (width 0.1) (type solid)) (fill no) (layer "Edge.Cuts")))`
  const b = importBoard('x.kicad_pcb', new TextEncoder().encode(pcb)), again = loadProject(saveProject(b))
  for (const [x, name] of [[b, 'eingelesen'], [again, 'gespeichert und geladen']] as const) {
    const p = planModels(x, k => k === 'embed:teil.step').parts[0]
    ok(p.use.length === 1 && !p.missing.length && stepText(x.stepData!['embed:teil.step']) === STEP && styleOf(x.look).mask === 'blue' && styleOf(x.look).finish === 'hasl', `${name}: eingebettetes Modell lesbar, das verborgene zählt nicht, blauer Lack mit Zinn`)
  }
}

console.log(failed ? `\n${failed} FEHLER` : '\nEchte 3D-Modelle: alles in Ordnung')
process.exit(failed ? 1 : 0)
