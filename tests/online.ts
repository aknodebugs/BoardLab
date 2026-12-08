// Online-Bauteilquellen: Auswertung der Antworten von JLCPCB, LCSC, EasyEDA und DigiKey. Start: npx tsx tests/online.ts [--live]
// Die Beispiele unter tests/fixtures sind echte Antworten (Stand 2026-12-03). Mit --live wird zusätzlich der
// Netzzugriff (src/net/ext.ts) gegen die echten Server geprüft.
import { readFileSync, mkdtempSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { rotate } from '../src/core/geom'
import { easyedaKey, easyedaPlacements, matchEasyedaModel, parseDigikeySearch, parseEasyeda, parseJlcSearch, parseLcscPart, svgArcMid } from '../src/core/library/online'
import { previewBoard } from '../src/core/library/kicadLib'
import { classify } from '../src/core/packages'
import { handleExt } from '../src/net/ext'

let failed = 0
const ok = (c: boolean, msg: string) => { console.log(`  ${c ? 'ok  ' : 'FEHL'} ${msg}`); if (!c) failed++ }
const near = (a: number, b: number, e = 0.01) => Math.abs(a - b) < e
const fx = (n: string) => JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', n), 'utf8'))

async function main() {
  console.log('=== EasyEDA: SOT-223 (C6186)')
  const a = parseEasyeda(fx('easyeda-C6186.json').result)
  const fp = a.lf!.footprint
  ok(fp.pads.length === 4 && fp.pads.every(p => p.type === 'smd') && !fp.tht, 'vier SMD-Pads')
  const p1 = fp.pads.find(p => p.num === '1')!, p4 = fp.pads.find(p => p.num === '4')!
  ok(near(p1.at.x, 2.97) && near(p1.at.y, 2.30) && near(p1.size.x, 2.5) && near(p1.size.y, 1.1), `Pad 1 bei ${p1.at.x.toFixed(2)}/${p1.at.y.toFixed(2)} mm, ${p1.size.x.toFixed(2)} × ${p1.size.y.toFixed(2)} mm (10-mil-Raster → mm)`)
  ok(near(p4.at.x, -2.97) && near(p4.size.y, 3.6) && p4.layers.includes('F.Paste'), 'Kühlfahne (Pad 4) gegenüber, 3,6 mm hoch')
  ok(a.pins.length === 4 && a.pins.find(p => p.num === '1')?.name === 'GND' && a.pins.find(p => p.num === '3')?.name === 'VIN' && a.pins.find(p => p.num === '4')?.name === a.pins.find(p => p.num === '2')?.name, `Pinnamen aus dem Symbol: ${a.pins.map(p => p.num + ' = ' + p.name).join(', ')}`)
  ok(!!a.model && a.model.uuid.length === 32 && a.model.rot[2] === 180 && near(a.model.center.x, -0.1, 0.02) && near(a.model.center.y, 0, 0.02) && a.model.z === 0, `3D-Modell: Lage aus dem Umriss (${a.model?.center.x.toFixed(2)}/${a.model?.center.y.toFixed(2)} mm), nicht aus dem irreführenden Ursprungswert`)
  ok(fp.graphics.some(g => g.layer === 'F.Fab' && g.shape.t === 'poly') && fp.graphics.some(g => g.layer === 'F.SilkS'), 'Körperumriss und Bestückungsdruck übernommen')
  const pb = previewBoard(a.lf!)
  ok(pb.footprints[0].ref === 'U1' && classify(pb.footprints[0]).kind !== undefined, `Vorschau-Platine: U1, Bauform ${classify(pb.footprints[0]).kind}`)
  const key = easyedaKey(pb.footprints[0].models[0])
  const pl = easyedaPlacements(pb, k => k === key, new Set())
  ok(pl.length === 1 && near(pl[0].at.x, -0.1, 0.02) && pl[0].rz === 0 && pl[0].dz === 0 && key.endsWith('|0,0,180'), 'Modellplatzierung: Mitte auf dem Umriss, Drehung steckt im Schlüssel')

  console.log('=== EasyEDA: USB-C (C165948) und Stiftleiste 1×40 (C2337)')
  const u = parseEasyeda(fx('easyeda-C165948.json').result), uf = u.lf!.footprint
  ok(uf.pads.filter(p => p.type === 'np_thru').length === 2 && uf.pads.filter(p => p.num).length === 16, 'USB-C: 16 Pads und 2 Positionierlöcher')
  const slots = uf.pads.filter(p => p.drill?.w)
  ok(slots.length === 4 && slots.every(p => p.type === 'thru'), `USB-C: ${slots.length} Laschen mit Langloch, durchkontaktiert`)
  ok(near(u.model!.z, -0.85) && near(u.model!.center.y, 1.10, 0.02), 'USB-C: Modell 0,85 mm unter die Oberfläche versenkt (Zapfen), Mitte 1,10 mm versetzt')
  const h = parseEasyeda(fx('easyeda-C2337.json').result), hf = h.lf!.footprint
  ok(hf.pads.length === 40 && hf.tht && hf.pads.every(p => p.type === 'thru' && near(p.drill!.d, hf.pads[0].drill!.d)), `Stiftleiste: 40 bedrahtete Pads, Bohrung ${hf.pads[0].drill!.d.toFixed(2)} mm`)
  ok(near(hf.pads[1].at.x - hf.pads[0].at.x, 2.54) || near(hf.pads[0].at.x - hf.pads[1].at.x, 2.54), 'Stiftleiste: Raster 2,54 mm')
  ok(near(h.model!.z, -3.0) && near(h.model!.center.x, 0, 0.02), 'Stiftleiste: Stifte ragen 3 mm unter die Platine, Modell mittig über den Pads')
  ok(parseEasyeda({}).lf === null && parseEasyeda(null).notes.length > 0, 'leere Antwort: kein Footprint, aber ein Hinweis')

  console.log('=== Echtes Modell für ein eingelesenes Bauteil (EasyEDA Pro) über die LCSC-Nummer')
  {
    const m0 = fp.models[0]
    // Bauteil wie aus EasyEDA Pro: gleiche Pads, aber um (1, 2) mm verschoben gegenüber dem Bibliotheks-Footprint
    const shifted = { ...fp, models: [], pads: fp.pads.map(p => ({ ...p, local: { x: p.local.x + 1, y: p.local.y + 2 } })) }
    const m = matchEasyedaModel(shifted, fp)
    ok(!!m && m.path === m0.path && near(m.offset[0], m0.offset[0] + 1) && near(m.offset[1], m0.offset[1] - 2) && m.rotate[2] === m0.rotate[2], 'verschobener Footprint: Modell wandert mit den Pads mit')
    // um 90° gedreht abgelegter Footprint: Pads passen erst gedreht, das Modell dreht mit
    const turned = { ...fp, models: [], pads: fp.pads.map(p => ({ ...p, local: rotate(p.local, 90) })) }
    const mt = matchEasyedaModel(turned, fp)
    const c = rotate({ x: m0.offset[0], y: -m0.offset[1] }, 90)
    ok(!!mt && near(mt.offset[0], c.x) && near(-mt.offset[1], c.y) && mt.rotate[2] === m0.rotate[2] - 90, 'um 90° gedrehter Footprint: Lage und Drehung des Modells folgen')
    const other = { ...fp, models: [], pads: fp.pads.slice(1) }
    ok(matchEasyedaModel(other, fp) === null, 'andere Pads: kein Modell (lieber erzeugter Körper als ein schiefes Modell)')
  }

  console.log('=== Bogen')
  const m = svgArcMid({ x: 1, y: 0 }, { x: 0, y: 1 }, 1, 1, false, true)
  ok(near(m.x, Math.SQRT1_2) && near(m.y, Math.SQRT1_2), 'Viertelkreis: Mittelpunkt des Bogens')
  const m2 = svgArcMid({ x: 1, y: 0 }, { x: 0, y: 1 }, 1, 1, true, false)
  ok(near(m2.x, -Math.SQRT1_2) && near(m2.y, -Math.SQRT1_2), 'Dreiviertelkreis in Gegenrichtung')

  console.log('=== Kataloge')
  const s = parseJlcSearch(fx('jlc-search-ams1117.json'))
  const hit = s.hits.find(x => x.code === 'C6186')!
  ok(s.total > 100 && s.hits.length > 3 && !!hit, `JLCPCB-Suche: ${s.hits.length} von ${s.total} Treffern, C6186 dabei`)
  ok(hit.mpn === 'AMS1117-3.3' && hit.jlc === 'basic' && hit.pkg === 'SOT-223' && hit.stock > 0 && hit.price > 0 && hit.datasheet.endsWith('.pdf'), 'Treffer: Typ, Basic-Teil, Gehäuse, Bestand, Preis, Datenblatt')
  const l = parseLcscPart(fx('lcsc-C6186.json').result)!
  ok(l.mpn === 'AMS1117-3.3' && l.manufacturer.startsWith('Advanced') && l.params.some(p => p.name === 'Output Voltage' && p.value === '3.3V') && l.params.some(p => p.name === 'Output Current' && p.value === '1A'), 'LCSC: Hersteller und Kennwerte (3,3 V, 1 A)')
  ok(l.prices.length >= 3 && l.prices[0].qty < l.prices[1].qty && l.prices[0].price > l.prices[1].price && /^https:\/\/datasheet\.lcsc\.com\/.+\.pdf/.test(l.datasheet), 'LCSC: fallende Preisstaffel, Datenblatt-Adresse')
  ok(parseLcscPart(null) === null && parseJlcSearch({}).hits.length === 0, 'leere Antworten werden vertragen')
  // DigiKey: Aufbau laut Dokumentation der Product Information API v4 (ohne Zugang nicht gegen echte Daten geprüft)
  const d = parseDigikeySearch({ ProductsCount: 1, Products: [{ Description: { ProductDescription: 'IC REG LINEAR 3.3V 1A SOT223', DetailedDescription: 'Linear Voltage Regulator IC' }, Manufacturer: { Name: 'AMS' }, ManufacturerProductNumber: 'AMS1117-3.3', UnitPrice: 0.42,
    ProductUrl: 'https://www.digikey.de/x', DatasheetUrl: '//example.org/a.pdf', QuantityAvailable: 1200, Category: { Name: 'PMIC' }, Parameters: [{ ParameterText: 'Package / Case', ValueText: 'SOT-223' }, { ParameterText: 'Leer', ValueText: '-' }],
    ProductVariations: [{ DigiKeyProductNumber: '123-ND', StandardPricing: [{ BreakQuantity: 1, UnitPrice: 0.42 }, { BreakQuantity: 10, UnitPrice: 0.37 }] }] }] })
  ok(d.total === 1 && d.hits[0].code === '123-ND' && d.hits[0].pkg === 'SOT-223' && d.hits[0].datasheet === 'https://example.org/a.pdf' && d.hits[0].prices.length === 2 && d.hits[0].params.length === 1, 'DigiKey: Aufbau laut Dokumentation (nicht gegen echte Daten geprüft)')

  console.log('=== Netzzugriff: Eingaben')
  const ctx = { libDir: mkdtempSync(join(tmpdir(), 'boardlab-ext-')), settingsFile: join(mkdtempSync(join(tmpdir(), 'boardlab-set-')), 'settings.json') }
  const st = async (route: string, method = 'GET', body = '') => { const r = await handleExt(method, route, body, ctx); return { status: r.status, json: r.type === 'application/json' ? JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) : null, bytes: typeof r.body === 'string' ? 0 : r.body.length } }
  ok((await st('/part?code=../../x')).status === 400 && (await st('/model?uuid=../x')).status === 400 && (await st('/search?q=a')).status === 400, 'unzulässige Nummern und zu kurze Suche werden abgelehnt')
  ok((await st('/status')).json.digikey === false && (await st('/digikey?q=ams1117')).json.error.includes('nicht eingerichtet'), 'DigiKey ohne Zugang: klare Meldung statt Abfrage')
  ok((await st('/gibtsnicht')).status === 404, 'unbekannte Anfrage → 404')

  if (process.argv.includes('--live')) {
    console.log('=== Netzzugriff gegen die echten Server')
    const se = await st('/search?q=ams1117-3.3')
    ok(se.status === 200 && parseJlcSearch(se.json).hits.some(x => x.code === 'C6186'), 'Suche liefert C6186')
    const pa = await st('/part?code=C6186')
    const ee = pa.status === 200 ? parseEasyeda(pa.json.easyeda) : null
    ok(!!ee?.lf && ee.lf.footprint.pads.length === 4 && parseLcscPart(pa.json.lcsc)?.mpn === 'AMS1117-3.3', 'Bauteildaten: LCSC und EasyEDA')
    ok(existsSync(join(ctx.libDir, 'online', 'parts', 'C6186.json')), 'Bauteildaten liegen im Zwischenspeicher')
    const mo = await st('/model?uuid=' + ee!.model!.uuid)
    ok(mo.status === 200 && mo.bytes > 100000 && existsSync(join(ctx.libDir, 'online', 'models', ee!.model!.uuid + '.step')), `STEP-Modell geladen (${Math.round(mo.bytes / 1024)} kB) und abgelegt`)
    const ds = await st('/datasheet?code=C6186')
    ok(ds.status === 200 && ds.bytes > 10000 && existsSync(join(ctx.libDir, 'datasheets', 'C6186.pdf')), `Datenblatt als PDF geladen (${Math.round(ds.bytes / 1024)} kB) und abgelegt`)
  }
  console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
  process.exit(failed ? 1 : 0)
}
main()
