// Gegenproben: In eine saubere Musterplatine wird genau ein Fehler eingebaut, in einer Größe, wie er wirklich vorkommt. Dann muss
// genau der erwartete Befund dazukommen und sonst nichts. „neben" nennt Folgen, die zum selben Fehler gehören (eine Via-Hülse, die
// eine Bahn berührt, ist Kurzschluss und zu kleiner Bohrabstand). „luecke" steht bei Fehlern, die das Programm (noch) nicht findet.
import type { Board, Footprint, Pad, Track } from '../../src/core/model'
import { refillZones } from '../../src/core/edit/pour'
import { rulesOf, type DesignRules } from '../../src/core/rules'
import { toSheet } from '../../src/core/schematic/schematic'
import type { PartInfo } from '../../src/core/export/order'
import type { PackageFile } from '../../src/core/export/packageCheck'
import { cplKey } from '../../src/core/export/jlc'
import { form, type Katalog } from './kit'

export interface Fehler {
  auf: string; was: string
  tu?: (b: Board, k: Katalog) => Board | void
  /** Fehler im fertigen Fertigungspaket statt auf der Platine */
  datei?: (f: PackageFile[], b: Board) => PackageFile[]
  /** Befunde, die dazukommen müssen („-…" = fällt weg) */
  soll: string[]
  /** weitere Änderungen, die zum selben Fehler gehören */
  neben?: string[]
  /** wird nicht gefunden: zuständige Datei und was fehlt */
  luecke?: string
}

// ---------------------------------------------------------------- Werkzeuge
const fp = (b: Board, ref: string): Footprint => { const f = b.footprints.find(x => x.ref === ref); if (!f) throw Error(`Kein Bauteil ${ref}`); return f }
const pad = (b: Board, s: string): Pad => { const [r, n] = s.split('.'); const p = fp(b, r).pads.find(x => x.num === n); if (!p) throw Error(`Kein Pad ${s}`); return p }
const net = (b: Board, n: string) => { const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
const neuFuellen = (b: Board) => refillZones(b).board
const sym = (b: Board, ref: string) => b.schematic!.symbols.find(y => y.ref === ref)!
/** Stelle eines Pins im Schaltplan */
const pinAt = (b: Board, s: string) => { const [r, n] = s.split('.'), y = sym(b, r); return toSheet(y, b.schematic!.defs[y.def].pins.find(p => p.num === n)!.at) }
const labelAt = (b: Board, s: string) => { const at = pinAt(b, s); return b.schematic!.labels.find(l => Math.hypot(l.at.x - at.x, l.at.y - at.y) < 0.01)! }
/** Wert in Schaltplan und Platine ändern; kat: Katalogtext mitziehen (sonst fiele nur das bestellte Teil auf) */
const wert = (b: Board, ref: string, v: string, k?: Katalog, text = v) => {
  fp(b, ref).value = v; sym(b, ref).value = v
  if (k) { const alt = k[fp(b, ref).props.LCSC]!, code = 'C9900001'; k[code] = { ...alt, descr: (alt.descr ?? '').replace(/^\S+/, text) }; fp(b, ref).props = { ...fp(b, ref).props, LCSC: code }; sym(b, ref).props = { ...sym(b, ref).props, LCSC: code }; b.cplZero = { ...b.cplZero, [cplKey(fp(b, ref))]: 0 } }
}
/** Bauteil aus Schaltplan und Platine nehmen */
const ohne = (b: Board, ...refs: string[]) => {
  for (const ref of refs) {
    const y = sym(b, ref), pins = b.schematic!.defs[y.def].pins.map(p => toSheet(y, p.at)), an = (q: { x: number; y: number }) => pins.some(p => Math.hypot(p.x - q.x, p.y - q.y) < 0.01)
    b.schematic!.symbols = b.schematic!.symbols.filter(x => x !== y); b.schematic!.labels = b.schematic!.labels.filter(l => !an(l.at)); b.schematic!.nc = b.schematic!.nc.filter(n => !an(n))
    b.footprints = b.footprints.filter(f => f.ref !== ref)
  }
}
/** Zwei Pins im Schaltplan und auf der Platine vertauscht: Das Kupfer passt zum Schaltplan, das Bauteil sitzt falsch herum */
const tausch = (b: Board, ref: string, x: string, y: string) => {
  for (const p of fp(b, ref).pads) p.num = p.num === x ? y : p.num === y ? x : p.num
  const a = labelAt(b, `${ref}.${x}`), c = labelAt(b, `${ref}.${y}`), t = a.text; a.text = c.text; c.text = t
}
/** Symbol mit vertauschten Pin-Namen (falsche Vorlage gewählt) */
const namen = (b: Board, ref: string, x: string, y: string) => {
  const s = b.schematic!, o = sym(b, ref), d = structuredClone(s.defs[o.def]), p = d.pins.find(q => q.num === x)!, q = d.pins.find(z => z.num === y)!, n = p.name, t = p.type
  p.name = q.name; p.type = q.type; q.name = n; q.type = t; o.def += ':falsch'; s.defs[o.def] = d
}
const ruecke = (b: Board, ref: string, dx: number, dy: number) => {
  const f = fp(b, ref), m = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy })
  f.at = m(f.at); f.pads.forEach(p => { p.at = m(p.at) })
  f.graphics = f.graphics.map(g => ({ ...g, shape: g.shape.t === 'line' ? { ...g.shape, a: m(g.shape.a), b: m(g.shape.b) } : g.shape.t === 'poly' ? { ...g.shape, pts: g.shape.pts.map(m) } : g.shape.t === 'circle' ? { ...g.shape, c: m(g.shape.c) } : { ...g.shape, a: m(g.shape.a), b: m(g.shape.b), m: m(g.shape.m) } }))
}
/** Bahnstücke eines Netzes nahe einem Punkt */
const bahn = (b: Board, n: string, x: number, y: number): Track => {
  const d = (t: Track) => { const l = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) || 1, k = Math.max(0, Math.min(1, ((x - t.a.x) * (t.b.x - t.a.x) + (y - t.a.y) * (t.b.y - t.a.y)) / l / l)); return Math.hypot(t.a.x + (t.b.x - t.a.x) * k - x, t.a.y + (t.b.y - t.a.y) * k - y) }
  const l = b.tracks.filter(t => t.net === b.nets.indexOf(n)).sort((p, q) => d(p) - d(q)); if (!l.length) throw Error(`Keine Bahn ${n}`); return l[0]
}
const via = (b: Board, n: string, x: number, y: number, o: { d?: number; drill?: number } = {}) => { b.vias.push({ at: { x, y }, d: o.d ?? 0.6, drill: o.drill ?? 0.3, net: net(b, n) }) }
const ohneVia = (b: Board, x: number, y: number) => { const n = b.vias.length; b.vias = b.vias.filter(v => Math.hypot(v.at.x - x, v.at.y - y) > 0.05); if (b.vias.length !== n - 1) throw Error('Via nicht gefunden') }
const linie = (b: Board, layer: string, w: number, n: string, ...p: number[]) => { for (let i = 2; i < p.length; i += 2) b.tracks.push({ layer, w, net: net(b, n), a: { x: p[i - 2], y: p[i - 1] }, b: { x: p[i], y: p[i + 1] } }) }
/** Bahnstück im Hauptstrom auf die Unterseite legen, an jedem Ende ein Via: Der ganze Strom muss hindurch (ein Via zu einem Kondensator führt keinen) */
const tauchen = (b: Board, n: string, x: number, y: number) => { const t = bahn(b, n, x, y); t.layer = 'B.Cu'; via(b, n, t.a.x, t.a.y); via(b, n, t.b.x, t.b.y); return neuFuellen(b) }
const regel = (b: Board, r: Partial<DesignRules>) => { b.rules = { ...rulesOf(b), ...r } }
const strom = (b: Board, nets: string[], current: number) => { const r = rulesOf(b); regel(b, { classes: [...r.classes.filter(c => !c.nets.some(n => nets.includes(n))), { name: 'Strom', nets, current }] }) }
const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const teil = (k: Katalog, b: Board, ref: string, o: Partial<PartInfo>) => { const c = fp(b, ref).props.LCSC; k[c] = { ...k[c]!, ...o } }
const datei = (re: RegExp, f: (s: string, n: PackageFile) => string) => (l: PackageFile[]) => { if (!l.some(x => re.test(x.name))) throw Error(`Keine Datei ${re}: ${l.map(x => x.name)}`); return l.map(x => re.test(x.name) ? { ...x, content: f(x.content, x) } : x) }
const loch = (b: Board, x: number, y: number, d: number) => { b.footprints.push({ ...form('MountingHole_3_2mm', 'MountingHole'), ref: 'H9', value: 'Loch', at: { x, y }, graphics: [], localGraphics: [], texts: [], excludeFromBom: true, excludeFromPos: true, pads: [{ num: '', type: 'np_thru', shape: 'circle', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, size: { x: d, y: d }, rratio: 0, drill: { d }, layers: ['F.Mask', 'B.Mask'], net: 0 }] }) }
const text = (b: Board, t: string, x: number, y: number, size: number, thickness: number) => { b.texts.push({ layer: 'F.SilkS', text: t, at: { x, y }, rot: 0, size, thickness, mirror: false }) }

export const FEHLER: Fehler[] = [
  // ---------- Regelprüfung ----------
  { auf: 'led', was: 'Masse-Via liegt 0,05 mm auf einer Signalbahn', soll: ['drc:error:short'], neben: ['drc:error:holeCu'], tu: b => { via(b, 'GND', 22, 7.4); return neuFuellen(b) } },
  { auf: 'lagen4', was: 'zwei Flächen auf der Innenlage überlappen um 0,05 mm', soll: ['drc:error:short'], tu: b => { b.zones.push({ layer: 'In2.Cu', net: net(b, 'GND'), polys: [box(59.45, 10, 59.7, 20)], filled: true }) } },
  { auf: 'unten', was: 'Via zur Unterseite fehlt', soll: ['drc:error:open'], neben: ['platine:info:lose-enden'], tu: b => { ohneVia(b, 23, 12.635); return neuFuellen(b) } },
  { auf: 'lagen4', was: 'Signal 6 mm weit in der inneren Masseebene', soll: ['platine:warn:ebene-zerschnitten'], neben: ['platine:info:lose-enden'], tu: b => { linie(b, 'In1.Cu', 0.2, 'LED', 10, 35, 16, 35); return neuFuellen(b) } },
  { auf: 'lagen4', was: 'Via zur Versorgungslage fehlt', soll: ['drc:error:open'], neben: ['platine:info:lose-enden'], tu: b => { ohneVia(b, pad(b, 'R3.2').at.x + 1.2, pad(b, 'R3.2').at.y); return neuFuellen(b) } },
  { auf: 'plan', was: 'Bahnstück vergessen', soll: ['drc:error:open'], tu: b => { const t = bahn(b, 'EIN', 9, 16.54); b.tracks = b.tracks.filter(x => x !== t); return neuFuellen(b) } },
  { auf: 'led', was: 'Masseinsel ohne Anschluss (Bahnen schließen die Fläche ein, Via fehlt)', soll: ['drc:error:open'], neben: ['drc:warn:open'], tu: b => { ohneVia(b, pad(b, 'D2.1').at.x + 2, 15); b.tracks = b.tracks.filter(t => !(t.net === net(b, 'GND') && Math.abs(t.a.y - 15) < 0.1)); linie(b, 'F.Cu', 0.3, 'LED_2', 26.5, 15, 26.5, 13, 31, 13, 31, 17, 26.5, 17, 26.5, 15); return neuFuellen(b) } },
  { auf: 'usbc', was: 'Bahn um 0,2 mm zu breit: 0,1 mm Abstand im Datenpaar', soll: ['drc:error:clearance'], tu: b => { bahn(b, 'USB_DN', 20, 14.25).w = 0.6; return neuFuellen(b) } },
  { auf: 'blind', was: 'Via 0,1 mm neben einer fremden Bahn', soll: ['drc:error:clearance'], tu: b => { via(b, 'GND', 14, 15.81 + 0.125 + 0.1 + 0.3); return neuFuellen(b) } },
  { auf: 'led', was: 'Bahn 0,08 mm breit', soll: ['drc:error:width'], tu: b => { bahn(b, 'LED_1', 22, 7).w = 0.08; return neuFuellen(b) } },
  { auf: 'motor', was: 'Steuerleitung nur 0,07 mm breit', soll: ['drc:error:width'], tu: b => { bahn(b, 'IN2', 15, 16).w = 0.07; return neuFuellen(b) } },
  { auf: 'plan', was: 'Via mit 0,1-mm-Bohrung', soll: ['drc:error:via'], neben: ['dfm:warn:holes'], tu: b => { b.vias[0].drill = 0.1; b.vias[0].d = 0.45 } },
  { auf: 'unten', was: 'Via-Durchmesser 0,35 mm bei 0,3-mm-Bohrung', soll: ['drc:error:ring'], neben: ['drc:error:via'], tu: b => { b.vias[0].d = 0.35; return neuFuellen(b) } },
  { auf: 'led', was: 'Stiftleiste mit 1,2-mm-Pads um 1,0-mm-Löcher', soll: ['drc:error:ring'], tu: b => { for (const p of fp(b, 'J1').pads) p.size = { x: 1.2, y: 1.2 }; return neuFuellen(b) } },
  { auf: 'plan', was: 'Befestigungsloch 0,4 mm zu klein für den Fräser', soll: ['drc:error:drill'], tu: b => { loch(b, 38, 20, 0.4); return neuFuellen(b) } },
  { auf: 'motor', was: 'Loch 6,8 mm: größer als der größte Bohrer', soll: ['drc:warn:drill'], tu: b => { loch(b, 45, 7, 6.8); return neuFuellen(b) } },
  { auf: 'nutzen', was: 'Perforation mit 0,3 mm Steg zwischen den Löchern', soll: ['drc:error:holes'], tu: b => { const f = fp(b, 'MB2'); f.at = { x: 27, y: 16.3 }; f.pads[0].at = { ...f.at } } },
  { auf: 'unten', was: 'zwei Vias fast ineinander', soll: ['drc:error:holes'], tu: b => { via(b, 'GND', 2.4, 2); return neuFuellen(b) } },
  { auf: 'funk', was: 'Befestigungsloch 0,1 mm neben einer Bahn', soll: ['drc:error:holeCu'], neben: ['dfm:warn:screw'], tu: b => { loch(b, 43.5 - 0.25 - 0.1 - 1.6, 25, 3.2); return neuFuellen(b) } },
  { auf: 'blind', was: 'Regel 0,1 mm eingehalten, für 60 V zu eng', soll: ['drc:error:volt'], neben: ['entwurf:error:resistor-power', 'entwurf:warn:i2c-pullup', 'waerme:warn:grenze'], tu: b => { regel(b, { clearance: 0.1 }); const t = b.tracks.find(t => Math.abs(t.a.y - 15.81) < 0.01 && Math.abs(t.b.y - 15.81) < 0.01)!; b.netVolts = { [b.nets[t.net]]: { min: 55, nom: 60, max: 60, source: 'nutzer' } }; via(b, 'GND', 14, 15.81 + 0.125 + 0.12 + 0.3); return neuFuellen(b) } },
  { auf: 'pixel', was: 'Via-Bohrung 0,15 mm neben fremder Bahn', soll: ['drc:error:holeCu'], neben: ['drc:error:clearance'], tu: b => { via(b, 'GND', 58 - 0.4 - 0.15 - 0.17, 20); return neuFuellen(b) } },
  { auf: 'led', was: 'Bahn 0,1 mm neben der Platinenkante', soll: ['drc:error:edge'], neben: ['platine:info:lose-enden'], tu: b => { linie(b, 'F.Cu', 0.35, '+5V', 14, 15, 14, 29.725) ; return neuFuellen(b) } },
  { auf: 'plan', was: 'Masse-Via 0,1 mm neben der Kante', soll: ['drc:error:edge'], tu: b => { via(b, 'GND', 43.6, 14); return neuFuellen(b) } },
  { auf: 'plan', was: 'Bauteil neben der Platine abgelegt', soll: ['drc:warn:outside', 'drc:error:open'], tu: b => { ruecke(b, 'C1', 40, 0); return neuFuellen(b) } },
  { auf: 'led', was: 'Bahn ragt über die Kante', soll: ['drc:error:edge'], neben: ['platine:info:lose-enden'], tu: b => { linie(b, 'F.Cu', 0.3, 'LED_1', 27, 7, 27, -1); return neuFuellen(b) } },
  { auf: 'lagen4', was: 'Kondensator 0,5 mm zu nah am Quarz', soll: ['drc:warn:overlap'], tu: b => { ruecke(b, 'C7', -0.5, 0); return neuFuellen(b) } },
  { auf: 'buck', was: 'Elko 0,6 mm zu nah an der Drossel', soll: ['drc:warn:overlap'], tu: b => { ruecke(b, 'C3', -0.6, 0); return neuFuellen(b) } },
  { auf: 'usbc', was: 'Lötstoppsteg zwischen den USB-Pads fehlt (Öffnung 0,08 mm je Seite)', soll: ['drc:warn:mask'], tu: b => { for (const n of ['A6', 'A7']) pad(b, `J1.${n}`).maskGrow = 0.08 } },
  { auf: 'lagen4', was: 'Lötstoppsteg am Mikrocontroller 0,02 mm', soll: ['drc:warn:mask'], tu: b => { for (const n of ['27', '28']) pad(b, `U2.${n}`).maskGrow = 0.115 } },
  { auf: 'funk', was: 'SMD-Pad ohne Lotpaste', soll: ['drc:warn:paste'], tu: b => { const p = pad(b, 'R4.1'); p.layers = p.layers.filter(l => l !== 'F.Paste') } },
  { auf: 'motor', was: 'Lotpaste fehlt am ganzen Treiber', soll: ['drc:warn:paste'], tu: b => { for (const p of fp(b, 'U1').pads) p.layers = p.layers.filter(l => l !== 'F.Paste') } },
  { auf: 'plan', was: 'Lötstopp-Öffnung an einem Pad fehlt', soll: ['drc:error:mask'], tu: b => { const p = pad(b, 'R1.2'); p.layers = p.layers.filter(l => l !== 'F.Mask') } },
  { auf: 'unten', was: 'Schrift 0,5 mm hoch', soll: ['drc:warn:silk'], tu: b => { text(b, 'REV A', 15, 20, 0.5, 0.08) } },
  { auf: 'led', was: 'Beschriftung liegt auf einem Pad', soll: ['drc:warn:silk'], tu: b => { text(b, 'LED', 28.9, 7, 1, 0.15) } },
  { auf: 'plan', was: 'Umriss fehlt', soll: ['drc:error:board'], neben: ['bestellung:stop:gesperrt'], tu: b => { b.outline = [] } },
  { auf: 'led', was: 'Umriss schneidet sich selbst', soll: ['drc:error:board'], neben: ['drc:error:edge'], tu: b => { b.outline = [[{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 29.2 }, { x: 39.2, y: 30 }, { x: 40, y: 30 }, { x: 39.2, y: 29.2 }, { x: 39.2, y: 30 }, { x: 0, y: 30 }]] } },
  { auf: 'led', was: 'Regel 0,05 mm Abstand: unter der Fertigungsgrenze', soll: ['bestellung:warn:below-fab', 'drc:warn:rules'], tu: b => { regel(b, { clearance: 0.05 }) } },
  { auf: 'plan', was: 'Regel 0,1 mm Via-Bohrung: unter der Fertigungsgrenze', soll: ['bestellung:warn:below-fab', 'drc:warn:rules'], tu: b => { regel(b, { viaDrill: 0.1 }) } },
  { auf: 'usbc', was: 'Netzklasse zeigt auf ein Netz, das es nicht gibt', soll: ['drc:warn:rules'], tu: b => { regel(b, { classes: [{ name: 'Versorgung', nets: ['+5V_ALT'], trackWidth: 0.5 }] }) } },
  { auf: 'usbc', was: 'Datenpaar mit 3 mm Längenunterschied', soll: ['drc:warn:length'], tu: b => { regel(b, { diffPairs: [{ name: 'USB', p: 'USB_DP', n: 'USB_DN', gap: 0.3, width: 0.2 }] }); const t = bahn(b, 'USB_DN', 25, 14.25), e = { ...t.b }, s = { ...t.a }; const l = s.x < e.x ? [s, e] : [e, s]; b.tracks = b.tracks.filter(x => x !== t); linie(b, 'F.Cu', 0.2, 'USB_DN', l[0].x, 14.25, 27, 14.25, 27, 12.2, 28.5, 12.2, 28.5, 14.25, l[1].x, 14.25); return neuFuellen(b) } },
  { auf: 'lagen4', was: 'Längengruppe SDA/SCL: 1 mm erlaubt, 3 mm Unterschied', soll: ['drc:warn:length'], tu: b => { regel(b, { lengthGroups: [{ name: 'Bus', nets: ['SDA', 'SCL'], tol: 0.5 }] }) } },
  { auf: 'led', was: 'Bahn unter 30°', soll: ['drc:warn:angle'], tu: b => { linie(b, 'B.Cu', 0.4, 'GND', 5, 25, 12, 25 + 7 * Math.tan(Math.PI / 6) * 0.4) } },
  { auf: 'motor', was: 'Bahnende 2° aus dem Raster gezogen', soll: ['drc:warn:angle'], tu: b => { const t = bahn(b, 'IN1', 12, 18.3); t.b = { x: t.b.x, y: t.b.y + 0.3 }; return neuFuellen(b) } },
  { auf: 'netz', was: 'Kleinspannungsfläche 0,3 mm zu nah an der Netzspannung (4,7 statt 5,0 mm)', soll: ['drc:warn:mains', 'emv:warn:netz-abstand'], tu: b => { for (const p of b.pours!) p.outline = p.outline.map(q => q.x < 47 ? { ...q, x: 31.25 + 4.7 } : q); return neuFuellen(b) } },
  { auf: 'netz', was: 'L und N 2,2 mm auseinander', soll: ['drc:warn:mains', 'drc:error:clearance'], neben: ['platine:info:lose-enden'], tu: b => { linie(b, 'F.Cu', 2, 'N', 2.6, 30, 11, 30, 19 - 1.4 - 2.2 - 1 + 0, 33.4); linie(b, 'F.Cu', 2, 'N', 14.4, 33.4, 14.4, 41.25) } },
  { auf: 'netz', was: 'Schutzkleinspannung über Widerstand mit dem Außenleiter verbunden', soll: ['drc:warn:mains', 'drc:error:mains', 'emv:warn:nicht-getrennt', 'emv:error:netz-abstand', 'entwurf:error:derate-rvolt', 'entwurf:error:derate-rpower'], neben: ['drc:error:clearance', 'drc:warn:overlap', 'vergleich:error:nur-platine', 'bestellung:stop:no-lcsc'], tu: b => { b.footprints.push({ ...structuredClone(fp(b, 'R1')), ref: 'R9', props: {}, pads: structuredClone(fp(b, 'R1')).pads.map((p, i) => ({ ...p, net: net(b, i ? 'GND' : 'L_F') })) }); ruecke(b, 'R9', 38 - 70, 38.25 - 42.95); linie(b, 'F.Cu', 0.5, 'L_F', 30, 38.25, 37.2, 38.25); linie(b, 'F.Cu', 0.5, 'GND', 38.8, 38.25, 46, 38.25, 46.8, 38.25); return neuFuellen(b) } },
  { auf: 'funk', was: 'Via im Antennenfeld', soll: ['drc:error:keepout'], tu: b => { via(b, 'GND', 20, 2.5); return neuFuellen(b) } },
  { auf: 'funk', was: 'Bahn quer durch das Antennenfeld', soll: ['drc:error:keepout'], tu: b => { linie(b, 'B.Cu', 0.4, 'GND', 8, 3.5, 36, 3.5); return neuFuellen(b) } },

  // ---------- Entwurfsprüfung ----------
  { auf: 'usbc', was: 'CC-Widerstand 10 kΩ statt 5,1 kΩ', soll: ['entwurf:warn:usbc-cc'], tu: (b, k) => wert(b, 'R1', '10k', k, '10kΩ') },
  { auf: 'usbc', was: 'CC-Widerstand fehlt', soll: ['entwurf:error:usbc-cc'], neben: ['platine:info:lose-enden', 'entwurf:info:single-pin', 'plan:warn:ein-anschluss'], tu: b => ohne(b, 'R2') },
  { auf: 'lagen4', was: 'I²C-Pull-up 330 Ω', soll: ['entwurf:warn:i2c-pullup'], tu: (b, k) => wert(b, 'R2', '330R', k, '330Ω') },
  { auf: 'lagen4', was: 'I²C-Pull-up fehlt', soll: ['entwurf:warn:i2c-pullup', 'plan:warn:i2c'], neben: ['platine:info:lose-enden'], tu: b => ohne(b, 'R3') },
  { auf: 'plan', was: 'LED-Vorwiderstand 100 Ω an 12 V', soll: ['entwurf:warn:led-resistor'], neben: ['waerme:warn:grenze', 'pruefstand:error:heat'], tu: (b, k) => wert(b, 'R3', '100R', k, '100Ω') },
  { auf: 'led', was: 'LED ohne Vorwiderstand an 5 V', soll: ['entwurf:error:led-resistor', 'plan:warn:led'], neben: ['platine:warn:engstelle'], tu: b => { ohne(b, 'R1'); const i = b.nets.indexOf('LED_1'), v = net(b, '+5V'); for (const t of b.tracks) if (t.net === i) t.net = v; pad(b, 'D1.2').net = v; labelAt(b, 'D1.2').text = '+5V'; linie(b, 'F.Cu', 0.4, '+5V', 17, 7, 19, 7); return neuFuellen(b) } },
  { auf: 'pixel', was: 'LED-Kette ohne Stützkondensatoren', soll: ['entwurf:warn:aled-cap'], neben: ['platine:info:lose-enden', 'entwurf:warn:supply-cap', 'emv:warn:abblock-fehlt', 'plan:warn:abblock'], tu: b => ohne(b, 'C3', 'C4', 'C5') },
  { auf: 'pixel', was: 'Pegelwandler eingespart: 3,3-V-Signal direkt an den LEDs', soll: ['entwurf:warn:aled-level'], neben: ['platine:info:lose-enden'], tu: b => { ohne(b, 'U2'); const i = net(b, 'DATA_5V'), z = net(b, 'DATA'); for (const t of b.tracks) if (t.net === i) t.net = z; pad(b, 'R2.1').net = z; labelAt(b, 'R2.1').text = 'DATA'; linie(b, 'F.Cu', 0.25, 'DATA', 17.8, 29.5, 18.75, 30.45, 21.64, 30.45); return neuFuellen(b) } },
  { auf: 'lagen4', was: 'ein Quarzkondensator fehlt', soll: ['entwurf:warn:xtal-caps'], neben: ['platine:info:lose-enden'], tu: b => ohne(b, 'C7') },
  { auf: 'lagen4', was: 'beide Quarzkondensatoren fehlen', soll: ['entwurf:warn:xtal-caps'], neben: ['platine:info:lose-enden'], tu: b => ohne(b, 'C6', 'C7') },
  { auf: 'usbc', was: 'Regler ohne Ausgangskondensator', soll: ['entwurf:warn:reg-caps'], tu: b => ohne(b, 'C2') },
  { auf: 'funk', was: 'Regler ohne Eingangskondensator', soll: ['entwurf:warn:reg-caps'], neben: ['plan:warn:abblock'], tu: b => ohne(b, 'C4') },
  { auf: 'pixel', was: 'Gate ohne Ableitwiderstand', soll: ['entwurf:info:gate-bleed'], neben: ['platine:info:lose-enden', 'entwurf:info:review-offen'], tu: b => ohne(b, 'R4') },
  { auf: 'lagen4', was: 'Reset ohne Pull-up: Der ATmega hat ihn eingebaut, gemeldet wird nur die lose Leitung', soll: ['entwurf:info:single-pin'], neben: ['platine:info:lose-enden', 'plan:warn:ein-anschluss'], tu: b => ohne(b, 'R1') },
  { auf: 'usbc', was: 'Regler: Symbol mit GND und Ausgang vertauscht', soll: ['entwurf:error:pinout', 'entwurf:error:power-pin'], tu: b => namen(b, 'U1', '1', '2') },
  { auf: 'plan', was: 'MOSFET: Symbol mit Gate und Source vertauscht', soll: ['entwurf:error:pinout'], tu: b => namen(b, 'Q1', '1', '2') },
  { auf: 'kante', was: 'Netzname vertippt: benanntes Netz mit einem Anschluss', soll: ['entwurf:info:single-pin'], neben: ['plan:warn:ein-anschluss'], tu: b => { pad(b, 'J2.3').net = net(b, 'AUX'); const at = pinAt(b, 'J2.3'); b.schematic!.nc = b.schematic!.nc.filter(p => Math.hypot(p.x - at.x, p.y - at.y) > 0.01); b.schematic!.labels.push({ at, text: 'AUX' }) } },
  { auf: 'funk', was: 'ESP32: EN ohne Pull-up', soll: ['entwurf:warn:esp32-en'] /* der allgemeine Hinweis reset-pull zur selben Leitung entfällt: ein Fehler, eine Meldung */, neben: ['platine:info:lose-enden'], tu: b => ohne(b, 'R1') },
  { auf: 'funk', was: 'ESP32: Strapping-Pin IO8 ohne Pull-up', soll: ['entwurf:info:esp32-strap'], neben: ['platine:info:lose-enden', 'entwurf:info:single-pin', 'plan:warn:ein-anschluss'], tu: b => ohne(b, 'R2') },
  { auf: 'funk', was: 'ESP32: Strapping-Pin IO2 nach GND gezogen', soll: ['entwurf:error:esp32-strap'], tu: b => { pad(b, 'R4.2').net = net(b, 'GND'); labelAt(b, 'R4.2').text = 'GND'; b.tracks = b.tracks.filter(t => !(t.net === b.nets.indexOf('+3V3') && Math.max(t.a.x, t.b.x) < 39.1 && t.a.x > 34 && t.a.y > 8 && t.a.y < 11)); return neuFuellen(b) } },
  { auf: 'funk', was: 'ESP32: Pull-up von EN an 5 V statt 3,3 V', soll: ['entwurf:warn:pull-level'], neben: ['platine:info:lose-enden', 'dfm:warn:maskCopper', 'drc:error:short', 'drc:error:open'], tu: b => { pad(b, 'R1.1').net = net(b, '+5V'); labelAt(b, 'R1.1').text = '+5V' } },
  { auf: 'plan', was: 'Tantal-Kondensator 16 V am 12-V-Steckereingang', soll: ['entwurf:warn:tantal-hotplug'], neben: ['-entwurf:info:mlcc-dc-bias', 'dfm:warn:polarity'], tu: (b, k) => { wert(b, 'C1', 'Tantal 10uF 16V', k, '10uF 16V Tantalum'); fp(b, 'C1').lib = 'Muster:CP_EIA-3216-18_Kemet-A'; b.cplZero = { ...b.cplZero, [cplKey(fp(b, 'C1'))]: 0 } } },
  { auf: 'plan', was: 'Kondensator 10 V an 12 V', soll: ['entwurf:error:derate-keramik', 'pruefstand:error:stress'], tu: (b, k) => wert(b, 'C1', '10uF 10V', k, '10uF 10V') },
  { auf: 'buck', was: 'Elko 10 V an 12 V', soll: ['entwurf:error:derate-elko', 'entwurf:warn:hotplug-voltage'], tu: (b, k) => wert(b, 'C1', '220uF 10V', k, '220uF 10V') },
  { auf: 'buck', was: 'Freilaufdiode als langsame Gleichrichterdiode', soll: ['entwurf:warn:catch-diode'], neben: ['bestellung:warn:part-mpn'], tu: (b, k) => wert(b, 'D1', '1N4007', k, '1N4007') },
  { auf: 'motor', was: 'Strombegrenzung des Treibers mit 1 kΩ', soll: ['entwurf:warn:motor-limit'], tu: (b, k) => wert(b, 'R1', '1k', k, '1k') },
  { auf: 'lagen4', was: 'Abblockkondensatoren 18 pF statt 100 nF', soll: ['entwurf:warn:decap-near'], tu: (b, k) => { wert(b, 'C3', '18pF 16V', k, '18pF 16V'); wert(b, 'C5', '18pF 16V', k, '18pF 16V') } },
  { auf: 'buck', was: 'Elko verpolt', soll: ['entwurf:error:cap-polarity'], tu: b => tausch(b, 'C1', '1', '2') },
  { auf: 'led', was: 'LED verpolt', soll: ['entwurf:error:diode-polarity'], tu: b => tausch(b, 'D1', '1', '2') },
  { auf: 'pixel', was: 'Freilaufdiode verpolt', soll: ['entwurf:error:relay-diode'], tu: b => tausch(b, 'D1', '1', '2') },
  { auf: 'usbc', was: 'Regler verkehrt angeschlossen: Eingang und Ausgang getauscht', soll: ['entwurf:error:reg-swapped'], tu: b => tausch(b, 'U1', '2', '3') },
  { auf: 'lagen4', was: 'Ausgangskondensator 22 µF 6,3 V in 0402', soll: ['entwurf:warn:mlcc-dc-bias'], neben: ['bestellung:stop:part-package'], tu: (b, k) => { wert(b, 'C2', '22uF 6.3V', k, '22uF 6.3V'); fp(b, 'C2').lib = 'Muster:C_0402_1005Metric' } },

  // ---------- Schaltplan ----------
  { auf: 'pixel', was: 'zwei Ausgänge auf einem Netz', soll: ['plan:error:pin-arten'], tu: b => { b.schematic!.defs['Muster:PEGEL'].pins.find(p => p.num === '2')!.type = 'output'; b.schematic!.defs['Muster:MCU'] = structuredClone(b.schematic!.defs['Muster:MCU']); b.schematic!.defs['Muster:MCU'].pins.find(p => p.num === '12')!.type = 'output' } },
  { auf: 'funk', was: 'zweiter Reglerausgang auf derselben Versorgung', soll: ['plan:error:pin-arten'], tu: b => { b.schematic!.defs['Muster:WROOM'].pins.find(p => p.num === '1')!.type = 'power_out' } },
  { auf: 'funk', was: 'Pin „nicht verbinden" ist beschaltet', soll: ['plan:error:nc-beschaltet'], tu: b => { b.schematic!.defs['Muster:WROOM'].pins.find(p => p.num === '16')!.type = 'no_connect' } },
  { auf: 'blind', was: 'Versorgungsstecker fehlt', soll: ['plan:warn:ohne-quelle'], neben: ['vergleich:error:nur-platine'], tu: b => { const y = sym(b, 'J1'), pins = b.schematic!.defs[y.def].pins.map(p => toSheet(y, p.at)); b.schematic!.symbols = b.schematic!.symbols.filter(x => x !== y); b.schematic!.labels = b.schematic!.labels.filter(l => !pins.some(p => Math.hypot(p.x - l.at.x, p.y - l.at.y) < 0.01)) } },
  { auf: 'motor', was: 'zwei Eingänge ohne Treiber zusammengelegt', soll: ['plan:warn:pegel-offen'], neben: ['vergleich:error:pin'], tu: b => { labelAt(b, 'U1.2').text = 'IN1'; labelAt(b, 'J3.2').text = 'GND'; labelAt(b, 'J3.3').text = 'GND' } },
  { auf: 'lagen4', was: 'Mikrocontroller ohne Abblockkondensatoren', soll: ['emv:warn:abblock-weit', 'entwurf:warn:decap-near'], neben: ['-emv:info:abblock-weit'], tu: b => ohne(b, 'C3', 'C5') },
  { auf: 'motor', was: 'Treiber ohne 100 nF', soll: ['emv:warn:abblock-gross', 'entwurf:warn:decap-near'], tu: b => ohne(b, 'C2') },
  { auf: 'plan', was: 'zwei Netznamen am selben Pin', soll: ['plan:warn:netze-verbunden'], neben: ['vergleich:error:pin'], tu: b => { b.schematic!.labels.push({ at: pinAt(b, 'R2.1'), text: 'EIN' }) } },
  { auf: 'plan', was: 'Tippfehler im Netznamen am Pin', soll: ['plan:warn:ein-anschluss', 'vergleich:error:pin'], tu: b => { labelAt(b, 'R1.1').text = 'EINN' } },
  { auf: 'motor', was: 'Marke „nicht angeschlossen" an beschaltetem Pin', soll: ['plan:warn:nc-marke'], tu: b => { b.schematic!.nc.push(pinAt(b, 'U1.4')) } },
  { auf: 'plan', was: 'Draht ohne Anschluss', soll: ['plan:warn:draht-lose'], tu: b => { b.schematic!.wires.push({ a: { x: 5.08, y: 5.08 }, b: { x: 15.24, y: 5.08 } }) } },
  { auf: 'plan', was: 'Beschriftung hängt in der Luft', soll: ['plan:warn:beschriftung-lose'], tu: b => { b.schematic!.labels.push({ at: { x: 5.08, y: 5.08 }, text: 'GATE1' }) } },
  { auf: 'kante', was: 'Pin vergessen (weder Netz noch Marke)', soll: ['plan:warn:pin-offen'], tu: b => { b.schematic!.nc = [] } },
  { auf: 'pixel', was: 'zwei Marken „nicht angeschlossen" fehlen', soll: ['plan:warn:pin-offen'], tu: b => { b.schematic!.nc.splice(0, 2) } },
  { auf: 'led', was: 'Bezeichner im Schaltplan doppelt', soll: ['plan:error:doppelt'], neben: ['vergleich:error:pin', 'vergleich:error:nur-platine'], tu: b => { sym(b, 'R2').ref = 'R1' } },
  { auf: 'buck', was: 'Netz im Schaltplan geändert, Platine nicht nachgezogen', soll: ['vergleich:error:pin'], tu: b => { labelAt(b, 'U1.5').text = '+12V' } },
  { auf: 'pixel', was: 'zwei Netze im Schaltplan getauscht (Ringtausch)', soll: ['vergleich:error:pin'], tu: b => { const a = labelAt(b, 'U1.12'), c = labelAt(b, 'U1.23'); a.text = 'LUEFTER'; c.text = 'DATA' } },
  { auf: 'motor', was: 'Bauteil fehlt auf der Platine', soll: ['vergleich:error:nur-plan'], neben: ['emv:warn:abblock-gross', 'entwurf:warn:decap-near'], tu: b => { b.footprints = b.footprints.filter(f => f.ref !== 'C2') } },
  { auf: 'led', was: 'Bauteil nur auf der Platine', soll: ['vergleich:error:nur-platine'], neben: ['drc:error:open'], tu: b => { b.footprints.push({ ...structuredClone(fp(b, 'R1')), ref: 'R9' }); ruecke(b, 'R9', 0, 3); fp(b, 'R9').pads[1].net = net(b, 'GND'); return neuFuellen(b) } },

  { auf: 'unten', was: 'I²C-Pull-up nur an einer der beiden Leitungen', soll: ['entwurf:warn:i2c-pullup'], neben: ['platine:info:lose-enden', 'plan:warn:i2c'], tu: b => ohne(b, 'R2') },
  { auf: 'led', was: 'Polungszeichen an einer LED fehlt', soll: ['dfm:warn:polarity'], tu: b => { fp(b, 'D2').graphics = [] } },

  // ---------- Bestellung ----------
  { auf: 'led', was: 'Bauteil ohne Teilenummer', soll: ['bestellung:stop:no-lcsc'], tu: b => { fp(b, 'R2').props = {} } },
  { auf: 'pixel', was: 'falscher Wert bestellt (1 kΩ statt 330 Ω)', soll: ['bestellung:stop:part-value'], tu: (b, k) => { fp(b, 'R2').props = { LCSC: 'C9900002' }; k.C9900002 = { ...k[fp(b, 'R3').props.LCSC]!, descr: '1kΩ ±1% 100mW 0603 Chip Resistor' } } },
  { auf: 'lagen4', was: 'falsche Teilenummer: 22 nF statt 22 pF', soll: ['bestellung:stop:part-value'], tu: (b, k) => teil(k, b, 'C6', { descr: '22nF 50V ±10% X7R 0603 MLCC' }) },
  { auf: 'led', was: 'falsche Baugröße bestellt (0805 statt 0603)', soll: ['bestellung:stop:part-package'], tu: (b, k) => teil(k, b, 'R1', { pkg: '0805', descr: '1kΩ ±1% 125mW 0805 Chip Resistor' }) },
  { auf: 'unten', was: 'Speicher als SOT-23-5 bestellt', soll: ['bestellung:stop:part-package'], tu: (b, k) => teil(k, b, 'U1', { pkg: 'SOT-23-5', descr: 'AT24C02C EEPROM SOT-23-5' }) },
  { auf: 'plan', was: 'Kondensator mit 25 V bestellt, 50 V verlangt', soll: ['bestellung:stop:part-voltage'], tu: (b, k) => teil(k, b, 'C1', { descr: '10uF 25V ±10% X7R 1206 MLCC' }) },
  { auf: 'usbc', was: 'Kondensator mit 6,3 V bestellt, 25 V verlangt', soll: ['bestellung:stop:part-voltage'], tu: (b, k) => teil(k, b, 'C1', { descr: '10uF 6.3V ±10% X5R 0805 MLCC' }) },
  { auf: 'led', was: 'Widerstand mit 5 % bestellt, 1 % verlangt', soll: ['bestellung:warn:part-grade'], tu: (b, k) => { for (const r of ['R1', 'R2', 'R3']) { fp(b, r).value = '1k 1%'; sym(b, r).value = '1k 1%' } teil(k, b, 'R1', { descr: '1kΩ ±5% 100mW 0603 Chip Resistor' }) } },
  { auf: 'led', was: 'Bestand reicht nicht (auf zwei Positionen verteilt)', soll: ['bestellung:warn:stock-short'], tu: (b, k) => { teil(k, b, 'R1', { stock: 12 }); fp(b, 'R3').value = '1kΩ' } },
  { auf: 'motor', was: 'Teil nicht lieferbar', soll: ['bestellung:stop:nicht-lieferbar'], tu: (b, k) => teil(k, b, 'U1', { stock: 0 }) },
  { auf: 'plan', was: 'Teil abgekündigt', soll: ['bestellung:warn:part-lifecycle'], tu: (b, k) => teil(k, b, 'Q1', { cycle: 'stop_product' }) },
  { auf: 'plan', was: 'Teilenummer gibt es nicht', soll: ['bestellung:stop:lcsc-missing'], tu: (b, k) => { k[fp(b, 'R2').props.LCSC] = null } },
  { auf: 'plan', was: 'teures Extended-Teil', soll: ['bestellung:info:extended'], tu: (b, k) => teil(k, b, 'Q1', { jlc: 'extended' }) },
  { auf: 'led', was: 'Bezeichner auf der Platine doppelt', soll: ['bestellung:stop:doppelt', 'platine:error:doppelt'], neben: ['vergleich:error:pin', 'vergleich:error:nur-plan'], tu: b => { fp(b, 'R2').ref = 'R1' } },
  { auf: 'motor', was: 'Platine 120 mm breit', soll: ['bestellung:info:format', 'platine:info:format'], tu: b => { b.outline[0] = box(0, 0, 120, 36); b.bbox = { minX: 0, minY: 0, maxX: 120, maxY: 36 } } },
  { auf: 'led', was: 'SMD-Teil auf der Rückseite vergessen (zweite Seite)', soll: ['bestellung:warn:both-sides', 'platine:warn:ohne-netz'], tu: b => { b.footprints.push(...structuredClone([fp(b, 'R1')]).map(f => ({ ...f, ref: 'R9', side: 'bottom' as const, pads: f.pads.map(p => ({ ...p, net: 0, layers: ['B.Cu', 'B.Mask', 'B.Paste'] })), graphics: [], localGraphics: [] }))); return neuFuellen(b) } },

  // ---------- EMV ----------
  { auf: 'led', was: 'Masseflächen fehlen', soll: ['emv:warn:keine-massefläche', 'emv:error:aufbau-masse', 'drc:error:open', 'emv:error:ohne-bezug', 'emv:warn:schleife', 'emv:info:verlaesst-bezug'], tu: b => { b.zones = []; b.pours = [] } },
  { auf: 'pixel', was: 'Datenleitung kreuzt einen Schlitz in der Massefläche', soll: ['emv:info:schlitz'], tu: b => { b.pourCutouts = [{ layer: 'B.Cu', poly: box(44.2, 13, 44.8, 39.2) }, { layer: 'F.Cu', poly: box(41.3, 24, 47.5, 32.6) }]; return neuFuellen(b) } },
  { auf: 'usbc', was: 'keine Massefläche unter und neben dem Datenpaar', soll: ['emv:warn:ohne-bezug', 'emv:info:verlaesst-bezug'], tu: b => { b.pourCutouts = ['F.Cu', 'B.Cu'].map(layer => ({ layer, poly: box(16.2, 13.2, 36, 21) })); return neuFuellen(b) } },
  { auf: 'plan', was: 'Fläche nicht gefüllt', soll: ['emv:info:ungefuellt', 'bestellung:stop:gesperrt'], neben: ['drc:error:open'], tu: b => { b.zones.forEach(z => { z.filled = false }) } },
  { auf: 'buck', was: 'Eingangskondensator am Regler fehlt, nur der ferne Elko bleibt', soll: ['emv:warn:hotloop'], neben: ['platine:warn:modul-kondensator', '-emv:info:hotloop', '-entwurf:info:mlcc-dc-bias'], tu: b => ohne(b, 'C2') },
  { auf: 'netz', was: 'Kleinspannungsbahn 3 mm neben der Netzspannung', soll: ['emv:warn:netz-abstand', 'drc:warn:mains'], neben: ['platine:info:lose-enden', 'emv:warn:ohne-bezug', 'emv:info:verlaesst-bezug'], tu: b => { linie(b, 'F.Cu', 0.4, '+5V', 50, 38.25, 36, 38.25, 34.4, 38.25); return neuFuellen(b) } },

  // ---------- Strom und Wärme ----------
  { auf: 'motor', was: 'Motorleitung auf 5 mm Länge nur 0,4 mm breit', soll: ['strom:warn:weak', 'platine:warn:bahn-schmal'], neben: ['-strom:info:tight'], tu: b => { bahn(b, 'OUT1', 33, 18.635).w = 0.4; return neuFuellen(b) } },
  { auf: 'buck', was: '5 A statt 2 A am Eingang', soll: ['strom:warn:weak', 'platine:warn:bahn-schmal'], neben: ['entwurf:info:review-offen', 'strom:info:tight' /* +12V: kurzer Hals am Anschluss, gerechnet unter 10 K */], tu: b => strom(b, ['+12V', 'SW'], 5) },
  { auf: 'pixel', was: '4 A über ein einzelnes Via', soll: ['platine:warn:zu-wenig-vias'], neben: ['platine:warn:versorgung-duenn', 'strom:warn:weak', 'platine:warn:bahn-schmal'], tu: b => { strom(b, ['+5V'], 4); return tauchen(b, '+5V', 58, 20) } },
  { auf: 'plan', was: 'Versorgungsbahn 0,15 mm schmal', soll: ['platine:warn:engstelle'], tu: b => { bahn(b, '+12V', 18, 6.5).w = 0.15; return neuFuellen(b) } },
  { auf: 'funk', was: 'Funkmodul an 0,2-mm-Bahn', soll: ['platine:warn:engstelle'], tu: b => { bahn(b, '+3V3', 10, 6).w = 0.2; return neuFuellen(b) } },
  { auf: 'plan', was: 'Vorwiderstand verheizt 1 W', soll: ['entwurf:warn:led-resistor', 'waerme:warn:grenze', 'pruefstand:error:heat'], tu: (b, k) => wert(b, 'R3', '82R', k, '82Ω') },

  // ---------- weitere Gegenproben zu denselben Prüfungen ----------
  { auf: 'led', was: 'Vorwiderstand 47 Ω: rund 64 mA', soll: ['entwurf:warn:led-resistor', 'waerme:warn:grenze'], tu: (b, k) => wert(b, 'R2', '47R', k, '47Ω') },
  { auf: 'pixel', was: 'Leitungsrest ganz außerhalb der Platine', soll: ['drc:error:outside'], neben: ['platine:info:lose-enden'], tu: b => { linie(b, 'F.Cu', 0.4, 'GND', 30, 45, 34, 45) } },
  { auf: 'nutzen', was: 'Kontur: Schlitz ragt in die Platine einer Baugruppe und schneidet Kupfer an', soll: ['drc:error:edge'], tu: b => { b.outline[1] = box(24.6, 8, 29, 14.5) } },
  { auf: 'pixel', was: 'Abblockkondensatoren des Mikrocontrollers fehlen ganz', soll: ['entwurf:warn:mcu-decoupling', 'plan:warn:abblock', 'emv:error:abblock-fehlt'], neben: ['platine:info:lose-enden'], tu: b => ohne(b, 'C1', 'C2', 'C6') },
  { auf: 'plan', was: 'Masse am Stecker im Schaltplan vergessen', soll: ['vergleich:error:pin', 'plan:warn:pin-offen'], tu: b => { const l = labelAt(b, 'J1.2'); b.schematic!.labels = b.schematic!.labels.filter(x => x !== l) } },
  { auf: 'unten', was: 'I²C-Pull-ups 47 kΩ', soll: ['entwurf:info:i2c-pullup'], tu: (b, k) => { wert(b, 'R1', '47k', k, '47kΩ'); wert(b, 'R2', '47k', k, '47kΩ') } },
  { auf: 'unten', was: 'Teil abgekündigt und nur Restbestand', soll: ['bestellung:warn:part-lifecycle', 'bestellung:warn:stock-short'], tu: (b, k) => teil(k, b, 'U1', { cycle: 'stop_product', stock: 3 }) },
  { auf: 'motor', was: 'Teilenummer vergessen am Treiber', soll: ['bestellung:stop:no-lcsc'], tu: b => { fp(b, 'U1').props = {} } },
  { auf: 'motor', was: 'Teilenummer mit Zahlendreher: gibt es nicht', soll: ['bestellung:stop:lcsc-missing'], tu: (b, k) => { fp(b, 'R1').props = { LCSC: 'C9912399' }; k.C9912399 = null } },
  { auf: 'pixel', was: 'Teil mit anderer Pinzahl bestellt (SOT-23 statt SOT-23-5 ist möglich, umgekehrt nicht)', soll: ['bestellung:stop:part-package'], tu: (b, k) => teil(k, b, 'Q1', { pkg: 'SOT-23-6' }) },
  { auf: 'led', was: 'Netz hat 1 A eingetragen, die Bahn trägt 0,9 A', soll: ['strom:warn:weak', 'platine:warn:bahn-schmal'], tu: b => { strom(b, ['LED_1'], 1) } },
  { auf: 'motor', was: 'Paket: Lötstoppdatei der Unterseite ist die der Oberseite', soll: ['paket:fail:Lötstopp', 'paket:fail:Dateiname', 'paket:fail:Gerber-Jobdatei'], datei: f => { const o = f.find(x => /\.GTS$/.test(x.name))!; return f.map(x => /\.GBS$/.test(x.name) ? { ...x, content: o.content } : x) } },
  { auf: 'motor', was: 'Paket: Stückliste mit anderem Wert', soll: ['paket:fail:Stückliste'], datei: datei(/BOM/i, s => s.replace('33k', '330k')) },
  { auf: 'unten', was: 'Paket: Bohrdatei abgeschnitten', soll: ['paket:fail:Bohrungen'], neben: ['paket:fail:Verbindungen'], datei: datei(/PTH\.DRL$/i, s => s.slice(0, Math.floor(s.length * 0.6))) },
  { auf: 'motor', was: 'Paket: Kontur fehlt', soll: ['paket:fail:Platinenkontur'], neben: ['paket:fail:Gerber-Jobdatei'], datei: f => f.filter(x => !/\.GKO$/.test(x.name)) },
  { auf: 'pixel', was: 'Paket: Bauteil in der Bestückungsliste 1 mm versetzt', soll: ['paket:fail:Bestückungsliste'], datei: datei(/CPL/i, s => s.replace(/^(U2,.*,)([\d.]+)mm,(-[\d.]+mm,)/m, (_, a, x, y) => `${a}${(+x + 1).toFixed(4)}mm,${y}`)) },

  // ---------- jede Prüfung möglichst zweimal ----------
  { auf: 'pixel', was: 'Datenleitung kreuzt den Schlitz genau an ihrem Knick', soll: ['emv:info:schlitz'], tu: b => { b.pourCutouts = [{ layer: 'B.Cu', poly: box(43, 13, 43.6, 39.2) }, { layer: 'F.Cu', poly: box(41.3, 24, 47.5, 32.6) }]; return neuFuellen(b) } },
  { auf: 'led', was: 'LED ohne Vorwiderstand, weitere LEDs mit Widerstand an derselben Versorgung', soll: ['plan:warn:led'], neben: ['entwurf:error:led-resistor', 'platine:warn:engstelle'], tu: b => { ohne(b, 'R3'); const i = b.nets.indexOf('LED_3'), v = net(b, '+5V'); for (const t of b.tracks) if (t.net === i) t.net = v; pad(b, 'D3.2').net = v; labelAt(b, 'D3.2').text = '+5V'; linie(b, 'F.Cu', 0.4, '+5V', 17, 23, 19, 23); return neuFuellen(b) } },
  { auf: 'led', was: 'Via-Bohrung 0,12 mm', soll: ['drc:error:via'], neben: ['dfm:warn:holes'], tu: b => { b.vias[0].drill = 0.12; b.vias[0].d = 0.45 } },
  { auf: 'lagen4', was: '16-MHz-Quarz an 3,3 V: zu schnell für die Spannung', soll: ['entwurf:error:mcu-undervoltage'], tu: (b, k) => { wert(b, 'Y1', '16MHz', k, '16MHz'); teil(k, b, 'Y1', { mpn: 'QUARZ-16MHz' }) } },
  { auf: 'funk', was: 'Schraubklemme ohne Verpolschutz und Schutzdiode', soll: ['entwurf:warn:reverse-polarity', 'entwurf:warn:cable-tvs'], tu: b => { fp(b, 'J1').lib = 'Muster:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal' } },
  { auf: 'netz', was: 'Sicherung T2A bei 3 A Dauerstrom', soll: ['entwurf:error:fuse-load'], tu: b => { regel(b, { classes: rulesOf(b).classes.map(c => ({ ...c, current: 3 })) }) } },
  { auf: 'netz', was: 'Sicherung für 32 V am Stromnetz', soll: ['entwurf:error:fuse-voltage'], tu: b => wert(b, 'F1', 'T2A 32V') },
  { auf: 'funk', was: 'Regler an 24 V statt 5 V (höchstens 15 V)', soll: ['entwurf:error:derate-vin'], neben: ['entwurf:warn:hotplug-voltage', 'entwurf:warn:derate-keramik', 'entwurf:warn:mlcc-dc-bias'], tu: b => { b.nets[b.nets.indexOf('+5V')] = '+24V'; for (const l of b.schematic!.labels) if (l.text === '+5V') l.text = '+24V' } },
  { auf: 'plan', was: 'Versorgung 48 V statt 12 V: Kondensator ohne Reserve', soll: ['entwurf:warn:derate-keramik'], neben: ['entwurf:warn:led-resistor', 'waerme:warn:grenze'], tu: b => { b.nets[b.nets.indexOf('+12V')] = '+48V'; for (const l of b.schematic!.labels) if (l.text === '+12V') l.text = '+48V'; b.bench = undefined } },
  { auf: 'plan', was: 'Prüfstand: Einspeisung 24 V statt 12 V', soll: ['pruefstand:error:heat'], tu: b => { b.bench = { sources: { '+12V': 24, EIN: 5 } } } },
  { auf: 'usbc', was: 'Passermarken fehlen beim Feinraster', soll: ['bestellung:info:passermarken'], tu: b => { b.footprints = b.footprints.filter(x => x.role !== 'fiducial') } },
  { auf: 'pixel', was: 'Drehung in der Bestellvorschau nie nachgesehen', soll: ['bestellung:warn:rotation-check'], tu: b => { b.cplZero = undefined } },
  { auf: 'buck', was: 'Drehung einer Bauform nicht belegt', soll: ['bestellung:warn:rotation-check'], tu: b => { b.cplZero = Object.fromEntries(Object.entries(b.cplZero!).filter(([x]) => !/D_SMA/.test(x))) } },
  { auf: 'plan', was: 'MOSFET mit anderer Pinbelegung bestellt', soll: ['bestellung:stop:part-pinout'], tu: (b, k) => teil(k, b, 'Q1', { footprint: form('SOT-23'), pins: [{ num: '1', name: 'S' }, { num: '2', name: 'G' }, { num: '3', name: 'D' }] }) },
  { auf: 'unten', was: 'Speicher im bedrahteten Gehäuse bestellt', soll: ['bestellung:stop:part-mount'], tu: (b, k) => teil(k, b, 'U1', { pkg: 'DIP-8', descr: 'AT24C02C EEPROM DIP-8' }) },
  { auf: 'unten', was: 'anderer Speicher bestellt (AT24C64D statt AT24C02C)', soll: ['bestellung:warn:part-mpn'], tu: (b, k) => { fp(b, 'U1').props = { ...fp(b, 'U1').props, MPN: 'AT24C02C-SSHM-T' }; teil(k, b, 'U1', { mpn: 'AT24C64D-SSHM-T' }) } },
  { auf: 'usbc', was: 'Regler für 5 V statt 3,3 V bestellt', soll: ['bestellung:stop:part-value'], tu: (b, k) => teil(k, b, 'U1', { mpn: 'AMS1117-5.0', descr: 'AMS1117-5.0 1A LDO SOT-223' }) },
  { auf: 'pixel', was: 'zwei Teile ausverkauft', soll: ['bestellung:stop:nicht-lieferbar'], tu: (b, k) => { teil(k, b, 'U2', { stock: 0 }); teil(k, b, 'D1', { stock: 0 }) } },
  { auf: 'pixel', was: 'Extended-Teile', soll: ['bestellung:info:extended'], tu: (b, k) => teil(k, b, 'U1', { jlc: 'extended' }) },
  { auf: 'plan', was: 'Kondensator Y5V statt X7R bestellt', soll: ['bestellung:warn:part-grade'], neben: ['-entwurf:info:mlcc-dc-bias'], tu: (b, k) => { fp(b, 'C1').value = '10uF 50V X7R'; sym(b, 'C1').value = '10uF 50V X7R'; teil(k, b, 'C1', { descr: '10uF 50V Y5V 1206 MLCC' }) } },
  { auf: 'led', was: 'Import meldet nicht übernommene Angaben', soll: ['platine:warn:import'], tu: b => { b.warnings.push('Drei Texte ohne Schriftart übernommen') } },
  { auf: 'pixel', was: 'Bauteil als „nicht bestücken" markiert', soll: ['platine:info:nicht-bestuecken'], tu: b => { fp(b, 'J2').dnp = true; sym(b, 'J2').dnp = true } },
  { auf: 'led', was: '0,8 A auf einer Bahn für rund 1 A', soll: ['strom:info:tight'], tu: b => strom(b, ['LED_1'], 0.8) },
  { auf: 'pixel', was: 'Pin „nicht verbinden" am Pegelwandler beschaltet', soll: ['plan:error:nc-beschaltet'], tu: b => { b.schematic!.defs['Muster:PEGEL'].pins.find(p => p.num === '1')!.type = 'no_connect' } },
  { auf: 'pixel', was: 'Draht hängt lose', soll: ['plan:warn:draht-lose'], tu: b => { b.schematic!.wires.push({ a: { x: 5.08, y: 5.08 }, b: { x: 5.08, y: 12.7 } }) } },
  { auf: 'motor', was: 'Beschriftung neben dem Pin abgelegt', soll: ['plan:warn:beschriftung-lose', 'plan:warn:pin-offen', 'vergleich:error:pin'], neben: ['plan:warn:ein-anschluss'], tu: b => { const l = labelAt(b, 'R1.1'); l.text = 'ILIM2'; l.at = { x: l.at.x - 1.27, y: l.at.y + 1.27 } } },
  { auf: 'pixel', was: 'Marke „nicht angeschlossen" am Dateneingang', soll: ['plan:warn:nc-marke'], tu: b => { b.schematic!.nc.push(pinAt(b, 'LED2.4')) } },
  { auf: 'buck', was: 'zwei Netze im Schaltplan verbunden (+12V und SW)', soll: ['plan:warn:netze-verbunden', 'plan:warn:ausgang-fest'], neben: ['vergleich:error:pin'], tu: b => { b.schematic!.labels.push({ at: pinAt(b, 'D1.1'), text: '+12V' }) } },
  { auf: 'buck', was: 'Masse im Schaltplan mit +12V verbunden', soll: ['plan:error:netze-verbunden'], neben: ['vergleich:error:pin', 'plan:warn:abblock'], tu: b => { b.schematic!.labels.push({ at: pinAt(b, 'J1.1'), text: 'GND' }) } },
  { auf: 'plan', was: 'Bezeichner R2 zweimal vergeben', soll: ['plan:error:doppelt'], neben: ['vergleich:error:pin', 'vergleich:error:nur-platine'], tu: b => { sym(b, 'R3').ref = 'R2' } },
  { auf: 'usbc', was: 'Bauteil im Schaltplan ergänzt, nicht auf der Platine', soll: ['vergleich:error:nur-plan'], neben: ['plan:warn:pin-offen'], tu: b => { const y = structuredClone(sym(b, 'R1')); y.ref = 'R9'; y.at = { x: y.at.x, y: y.at.y + 254 }; b.schematic!.symbols.push(y) } },
  { auf: 'lagen4', was: 'Symbolzeichnung verloren', soll: ['plan:error:symbol-fehlt'], neben: ['vergleich:error:pin', 'plan:warn:ein-anschluss'], tu: b => { b.schematic!.symbols.find(y => y.ref === 'R4')!.def = 'Alt:R_weg' } },
  { auf: 'motor', was: 'Prüfnetzliste: Treiberpin fehlt', soll: ['paket:fail:Prüfnetzliste'], datei: datei(/\.ipc$/i, s => s.replace(/^327ILIM.*\r?\n/m, '')) },
  { auf: 'motor', was: 'Paket: Pastenöffnung fehlt', soll: ['paket:fail:Lotpaste'], datei: datei(/\.GTP$/i, s => s.replace(/^X.*D03\*\r?\n/m, '')) },
  { auf: 'motor', was: 'Paket: Bestückungsdruck nur zur Hälfte', soll: ['paket:fail:Bestückungsdruck'], datei: datei(/\.GTO$/i, s => s.split('\n').filter((l, i, a) => i < a.length / 2 || /^(M02|%|G04)/.test(l)).join('\n')) },
  { auf: 'lagen4', was: 'Paket: zwei Innenlagen vertauscht', soll: ['paket:fail:Dateiname'], neben: ['paket:fail:Gerber-Jobdatei'], datei: f => { const a = f.find(x => /\.G(2L?|1L?|L2|L3|2|P1)$/i.test(x.name) || /In1/i.test(x.name)), c = f.find(x => x !== a && (/\.G(3L?|2L?|L3|3)$/i.test(x.name) || /In2/i.test(x.name))); if (!a || !c) throw Error('Innenlagen: ' + f.map(x => x.name).join(' ')); return f.map(x => x === a ? { ...x, content: c.content } : x === c ? { ...x, content: a.content } : x) } },

  { auf: 'motor', was: 'Pufferelko verpolt', soll: ['entwurf:error:cap-polarity'], tu: b => tausch(b, 'C1', '1', '2') },
  { auf: 'motor', was: 'Pufferelko 10 V an 12 V', soll: ['entwurf:error:derate-elko', 'entwurf:warn:hotplug-voltage'], tu: (b, k) => wert(b, 'C1', '470uF 10V', k, '470uF 10V') },
  { auf: 'usbc', was: '1 A über die 500-mA-Sicherung', soll: ['entwurf:error:fuse-load'], tu: b => strom(b, ['+5V', 'VBUS'], 1) },
  { auf: 'led', was: '4 A über einen Stift der Stiftleiste', soll: ['entwurf:warn:contact-current', 'strom:warn:weak', 'platine:warn:bahn-schmal'], tu: b => strom(b, ['+5V'], 4) },
  { auf: 'usbc', was: '100 µF am USB-Eingang (höchstens 10 µF erlaubt)', soll: ['entwurf:warn:usb-inrush'], neben: ['entwurf:info:mlcc-dc-bias'], tu: (b, k) => wert(b, 'C1', '100uF 10V', k, '100uF 10V') },
  { auf: 'funk', was: 'Regler 3,3 V aus 4 V: Spannungsreserve fehlt', soll: ['entwurf:warn:reg-headroom', 'entwurf:warn:mcu-undervoltage'], tu: b => { b.nets[b.nets.indexOf('+5V')] = '+4V'; for (const l of b.schematic!.labels) if (l.text === '+5V') l.text = '+4V' } },
  { auf: 'funk', was: 'Prüfstand: Einspeisung nur 4 V', soll: ['pruefstand:error:rail'], tu: b => { b.bench = { sources: { '+5V': 4 } } } },
  { auf: 'pixel', was: 'Katalogabfrage für ein Teil kam nicht zurück', soll: ['bestellung:info:ohne-katalog'], tu: (b, k) => { delete k[fp(b, 'U2').props.LCSC] } },
  { auf: 'pixel', was: 'zwei Kondensatoren mit demselben Bezeichner', soll: ['bestellung:stop:doppelt', 'platine:error:doppelt'], neben: ['vergleich:error:nur-plan'], tu: b => { fp(b, 'C5').ref = 'C4' } },
  { auf: 'pixel', was: 'Platine 101 mm breit', soll: ['bestellung:info:format', 'platine:info:format'], tu: b => { b.outline[0] = box(0, 0, 101, 40); b.bbox = { minX: 0, minY: 0, maxX: 101, maxY: 40 } } },
  { auf: 'usbc', was: 'Regler mit anderer Pinfolge bestellt', soll: ['bestellung:stop:part-pinout'], tu: (b, k) => teil(k, b, 'U1', { footprint: form('SOT-223-3_TabPin2'), pins: [{ num: '1', name: 'VIN' }, { num: '2', name: 'GND' }, { num: '3', name: 'VOUT' }] }) },
  { auf: 'led', was: 'Widerstand bedrahtet bestellt', soll: ['bestellung:stop:part-mount'], tu: (b, k) => teil(k, b, 'R1', { pkg: 'DO-41', descr: '1kΩ ±1% Through Hole Resistor' }) },
  { auf: 'unten', was: '2 A über ein Via zur Unterseite', soll: ['platine:warn:zu-wenig-vias', 'strom:warn:weak'], neben: ['platine:warn:bahn-schmal'], tu: b => { strom(b, ['+3V3'], 2); return tauchen(b, '+3V3', 15, 7.5) } },
  { auf: 'lagen4', was: 'innere Massefläche fehlt', soll: ['emv:warn:aufbau-signallage'], tu: b => { const i = b.pours!.findIndex(p => p.layer === 'In1.Cu'); b.pours!.splice(i, 1); b.zones = []; return neuFuellen(b) } },
  { auf: 'pixel', was: 'Kondensator am Analogteil fehlt, der nächste ist weit weg', soll: ['emv:warn:abblock-weit'], neben: ['platine:info:lose-enden'], tu: b => ohne(b, 'C2') },
  { auf: 'unten', was: 'Speicher ohne Abblockkondensator', soll: ['entwurf:warn:supply-cap', 'emv:error:abblock-fehlt', 'plan:warn:abblock'], tu: b => ohne(b, 'C1') },
  { auf: 'led', was: 'Fläche der Unterseite nicht gefüllt', soll: ['emv:info:ungefuellt', 'bestellung:stop:gesperrt'], tu: b => { for (const x of b.zones) if (x.layer === 'B.Cu') x.filled = false } },
  { auf: 'motor', was: 'Bauteil im Schaltplan gelöscht, auf der Platine geblieben', soll: ['vergleich:error:nur-platine'], tu: b => { const f = b.footprints; ohne(b, 'C2'); b.footprints = f } },
  { auf: 'led', was: 'zwei getrennte Umrisse', soll: ['drc:error:board'], tu: b => { b.outline.push(box(45, 0, 60, 30)) } },
  { auf: 'unten', was: 'Paket: Bohrung des Signal-Vias fehlt', soll: ['paket:fail:Bohrungen', 'paket:fail:Verbindungen'], datei: datei(/PTH\.DRL$/i, x => { const l = x.split('\n'), i = l.findIndex(q => /^X23(\.0+)?Y-12\.635/.test(q)); if (i < 0) throw Error('Bohrung nicht gefunden: ' + l.filter(q => /^X2/.test(q)).slice(0, 5).join(' ')); l.splice(i, 1); return l.join('\n') }) },
  { auf: 'motor', was: 'Paket: Bestückungsdruck der Oberseite leer', soll: ['paket:fail:Bestückungsdruck'], datei: datei(/\.GTO$/i, x => x.split('\n').filter(l => !/^X.*D0[123]\*/.test(l)).join('\n')) },

  { auf: 'pixel', was: 'Gate-Beschaltung ganz vergessen', soll: ['entwurf:warn:gate-open'], neben: ['platine:info:lose-enden', 'entwurf:warn:single-pin', 'plan:warn:ein-anschluss', 'entwurf:info:review-offen'], tu: b => { ohne(b, 'R3', 'R4') } },
  { auf: 'pixel', was: 'Freigabe-Eingang des Pegelwandlers offen', soll: ['entwurf:warn:input-open'], neben: ['plan:warn:pin-offen'], tu: b => { const l = labelAt(b, 'U2.1'); b.schematic!.labels = b.schematic!.labels.filter(x => x !== l); pad(b, 'U2.1').net = 0; return neuFuellen(b) } },

  // ---------- Fertigungspaket ----------
  { auf: 'led', was: 'Paket: Kupferdatei der Unterseite fehlt', soll: ['paket:fail:Kupfer', 'paket:fail:Gerber-Jobdatei'], neben: ['paket:unknown:Verbindungen'], datei: f => f.filter(x => !/B_?Cu|\.GBL$/i.test(x.name)) },
  { auf: 'plan', was: 'Paket: eine Bahn fehlt im Kupferbild', soll: ['paket:fail:Kupfer'], neben: ['paket:fail:Verbindungen'], datei: datei(/F_?Cu|\.GTL$/i, s => { const l = s.split('\n'), i = l.findIndex((x, n) => /D01\*/.test(x) && /D02\*/.test(l[n - 1] ?? '') && !/G3[67]/.test(l.slice(Math.max(0, n - 3), n).join())); if (i < 0) throw Error('keine Bahn'); l.splice(i, 1); return l.join('\n') }) },
  { auf: 'plan', was: 'Paket: Lötstopp-Öffnung fehlt', soll: ['paket:fail:Lötstopp'], datei: datei(/F_?Mask|\.GTS$/i, s => s.replace(/^X.*D03\*\r?\n/m, '')) },
  { auf: 'plan', was: 'Paket: Pastenöffnung um 0,3 mm verschoben', soll: ['paket:fail:Lotpaste'], datei: datei(/F_?Paste|\.GTP$/i, s => s.replace(/^X(-?\d+)(.*D03\*)/m, (_, x, r) => `X${+x + 300000}${r}`)) },
  { auf: 'plan', was: 'Paket: eine Bohrung fehlt', soll: ['paket:fail:Bohrungen'], datei: datei(/PTH.*\.drl$|\.drl$|\.xln$/i, (s, f) => /NPTH/i.test(f.name) ? s : s.replace(/^X[-\d.]+Y[-\d.]+\r?\n/m, '')) },
  { auf: 'plan', was: 'Paket: Bohrdurchmesser 0,5 statt 1,0 mm', soll: ['paket:fail:Bohrungen'], datei: datei(/\.drl$|\.xln$/i, s => s.replace(/^(T\d+C)1\.0+/m, '$10.500')) },
  { auf: 'led', was: 'Paket: Kontur 0,5 mm zu schmal', soll: ['paket:fail:Platinenkontur'], datei: datei(/Edge|\.GKO$|\.GM1$|Profile/i, s => s.replace(/X40000000/g, 'X39500000')) },
  { auf: 'led', was: 'Paket: Stücklistenzeile fehlt', soll: ['paket:fail:Stückliste'], datei: datei(/BOM/i, s => s.split('\n').filter(l => !/D1/.test(l)).join('\n')) },
  { auf: 'plan', was: 'Paket: Bauteil in der Bestückungsliste um 90° gedreht', soll: ['paket:fail:Bestückungsliste'], datei: datei(/CPL/i, s => s.replace(/^(Q1,.*,)(\d+),(top)/m, (_, a, w, e) => `${a}${(+w + 90) % 360},${e}`)) },
  { auf: 'unten', was: 'Paket: Bauteil auf der falschen Seite in der Bestückungsliste', soll: ['paket:fail:Bestückungsliste'], datei: datei(/CPL/i, s => s.replace(/^(R1,.*,)bottom/m, '$1top')) },
  { auf: 'plan', was: 'Paket: Prüfnetzliste mit vertauschtem Netz', soll: ['paket:fail:Prüfnetzliste'], datei: datei(/\.ipc|356/i, s => s.replace(/^(3[12]7)GATE( +)/m, (_, a, r) => `${a}EIN ${r}`)) }
]
