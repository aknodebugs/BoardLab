// Pinnamen aus dem EAGLE-Schaltplan. In der Platine stehen nur Bauformen und Pads; welcher Pin an welchem Pad liegt, steht im
// Schaltplan unter library → deviceset → device → connects.
import { overbar, PinTable } from '../pinNames'
import { all, parseXml, pick, type XmlNode } from './xml'

export interface SchPart { /** Bauform laut Schaltplan */ pkg: string; pins: PinTable }

/** Anzeigename eines Pins: „GND@2" heißt im Plan nur GND, „!RESET!/PC6" trägt über RESET einen Strich */
export const pinName = (raw: string) => overbar(raw.replace(/@.*$/, ''), '!')

/** Bezeichner → Bauform und Pinnamen je Pad; leer, wenn der Text kein EAGLE-Schaltplan ist */
export function schPins(text: string): Map<string, SchPart> {
  const out = new Map<string, SchPart>()
  let sch: XmlNode | undefined; try { sch = pick(parseXml(text), 'eagle/drawing/schematic') } catch { return out }
  // Bibliotheken aus der Cloud dürfen gleich heißen und unterscheiden sich dann in der Kennung (urn)
  const libs = all(pick(sch, 'libraries'), 'library'), cache = new Map<XmlNode, SchPart>()
  for (const p of all(pick(sch, 'parts'), 'part')) {
    const same = libs.filter(l => l.a.name === p.a.library), lib = same.find(l => (l.a.urn ?? '') === (p.a.library_urn ?? '')) ?? (same.length === 1 ? same[0] : undefined)
    const dev = all(pick(all(pick(lib, 'devicesets'), 'deviceset').find(d => d.a.name === p.a.deviceset), 'devices'), 'device').find(d => (d.a.name ?? '') === (p.a.device ?? ''))
    if (!p.a.name || !dev?.a.package) continue
    let s = cache.get(dev)
    if (!s) {
      cache.set(dev, s = { pkg: dev.a.package, pins: new PinTable() })
      // Ein Pin darf an mehreren Pads liegen: pad="5 6 7"
      for (const c of all(pick(dev, 'connects'), 'connect')) for (const pad of (c.a.pad ?? '').split(/\s+/)) s.pins.add(pad, pinName(c.a.pin ?? ''))
    }
    out.set(p.a.name, s)
  }
  return out
}
