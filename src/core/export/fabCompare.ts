// Mehr-Fertiger-Preisvergleich als RICHTWERT (ersetzt kein Angebot). Das Modell ist eine reine Daten-Tabelle:
// je Fertiger eine Liste von Zeilen (Schlüssel, min–max, Einheit) – jede Zeile nennt entweder Quelle und Stand
// oder ist als „geschätzt“ gekennzeichnet. Geschätzte Werte sind Spannen (min–max), keine Punktwerte.
// Der Nutzer kann jede Zeile überschreiben (Board.fabCompare.overrides, wird mit dem Projekt gespeichert).
// Alle Preise in US-Dollar; Euro-Richtwerte sind mit etwa 1,10 $ je € umgerechnet (geschätzt).
import type { Board } from '../model'
import { padRing } from '../geom'
import { FAB_PROFILES, rulesOf } from '../rules'
import { assemblyKind } from './order'
import { JLC_PRICES } from './price'

export interface Range { min: number; max: number }
export interface FabRow extends Range {
  /** Schlüssel, z. B. "pcb.base.2" – siehe unten */
  key: string
  label: string
  unit: string
  /** Quelle (URL oder Preisliste) und Stand (JJJJ-MM-TT) – oder geschaetzt: true */
  quelle?: string
  stand?: string
  geschaetzt?: true
  note?: string
  /** vom Nutzer überschrieben */
  own?: true
}
export interface FabModel {
  id: string
  name: string
  region: 'china' | 'eu' | 'usa'
  /** bietet Bestückung an */
  assembly: boolean
  /** Hinweis zu Zoll/Steuer bei Lieferung nach Deutschland – nur Text, geschätzt */
  importNote: string
  rows: FabRow[]
}
export interface FabOverrides { [fabId: string]: { [key: string]: Range } }
/** Im Projekt gespeicherter Zustand (Board.fabCompare) */
export interface FabCompareState {
  overrides?: FabOverrides
  finish?: 'hasl' | 'enig'
  lead?: 'std' | 'fast' | 'express'
  assembly?: boolean
}

/*
Schlüssel der Zeilen
  lim.track / lim.space / lim.drill / lim.ring   Mindestmaße in mm (min = Grenze; max gleich); lim.ring = Lötauge bedrahteter Teile
  lim.viaRing                                    Ringbreite an Vias (dort lassen manche Fertiger weniger zu)
  … .ml / .2oz / .ml.2oz                         dieselbe Grenze ab 4 Lagen, bei 2 oz Kupfer, bei beidem
  lim.layers                                     höchste Lagenzahl
  lim.sizeLong / lim.sizeShort                   größte Platine, lange / kurze Seite in mm
  lim.thickMin / lim.thickMax (optional)         erlaubte Dicke in mm
  lim.cu2                                        2 oz Kupfer: 1 = möglich, 0 = nicht
  pcb.base.2/4/6                                 Grundbetrag je Bestellung, $
  pcb.m2.2/4/6                                   Flächenpreis je m² Platine (mal Stückzahl), $
  pcb.minQty / pcb.qtyStep                       Mindestmenge und Stufe der Stückzahl
  tier.10 / tier.50 / tier.100                   Faktor auf den Platinenpreis ab dieser Stückzahl
  pcb.enigFix / pcb.enigM2                       Aufschlag ENIG (fest je Bestellung, je m² und Stück)
  pcb.thick                                      Aufschlag Dicke ≠ 1,6 mm (fest)
  pcb.cu2f / pcb.cu2add                          2 oz Kupfer: Faktor und fester Aufschlag
  promo.<id>                                     Kleinformat-Aktion (Festpreis, Grenzen in PROMOS)
  lead.std / lead.fast / lead.express            Faktor auf den Platinenpreis; Lieferzeit in der Bezeichnung
  ship.base / ship.perKg                         Versandpauschale und Preis je kg
  asm.setup / asm.setup2                         Rüstgebühr Bestückung eine / beide Seiten
  asm.stencil / asm.stencil2                     Schablone eine / beide Seiten
  asm.joint                                      je SMD-Lötstelle und Platine
  asm.ext                                        je Extended-Teil (nur JLCPCB)
*/
/** Kleinformat-Aktionen: Schlüssel promo.<id> gilt bei dieser Lagenzahl, Kantenlänge ≤ dim und Stückzahl ≤ maxQty */
export const PROMOS: Record<string, { id: string; layers: number; dim: number; maxQty: number }[]> = {
  jlcpcb: [
    { id: '2a', layers: 2, dim: 100, maxQty: 5 }, { id: '2b', layers: 2, dim: 100, maxQty: 10 },
    { id: '4a', layers: 4, dim: 50, maxQty: 5 }, { id: '4b', layers: 4, dim: 100, maxQty: 5 }
  ]
}

const pt = (v: number): Range => ({ min: v, max: v })
const rg = (min: number, max: number): Range => ({ min, max })
type Src = { quelle?: string; stand?: string; geschaetzt?: true; note?: string }
const row = (key: string, label: string, unit: string, v: Range, s: Src): FabRow => ({ key, label, unit, ...v, ...s })
const est = (note?: string): Src => ({ geschaetzt: true, ...(note ? { note } : {}) })
const src = (quelle: string, stand: string, note?: string): Src => ({ quelle, stand, ...(note ? { note } : {}) })

const LEAD_TITLE = (a: string, b: string, c: string) => [['lead.std', `Lieferzeit Standard (${a})`], ['lead.fast', `Lieferzeit schnell (${b})`], ['lead.express', `Lieferzeit Express (${c})`]] as const

// ---------------------------------------------------------------- JLCPCB
const JLC_SRC = 'jlcpcb.com (Preisseite, Hilfe „PCB assembly price“) – wie in price.ts (JLC_PRICES)'
const JLC_CAP = 'https://jlcpcb.com/capabilities/pcb-capabilities'
const jlcModel = (): FabModel => {
  const P = JLC_PRICES, S = (note?: string) => src(JLC_SRC, P.checked + '-01', note), F = (id: string) => FAB_PROFILES.find(f => f.id === 'jlc-' + id)! // dieselben Zahlen wie in den Regeln
  const C = (note?: string) => src(JLC_CAP, '2026-12-09', note)
  return {
    id: 'jlcpcb', name: 'JLCPCB', region: 'china', assembly: true,
    importNote: 'Lieferung aus China nach Deutschland (geschätzt): Einfuhrumsatzsteuer 19 % auf Warenwert und Versand; Zoll auf Leiterplatten meist 0 %, Bauteile je nach Warennummer. JLCPCB rechnet im Bestellvorgang je nach Versandart die Steuer mit aus (DDP) – im Warenkorb nachsehen.',
    rows: [
      row('lim.track', 'kleinste Leiterbahnbreite (1–2 Lagen)', 'mm', pt(0.1), C('1 oz')),
      row('lim.track.ml', 'kleinste Leiterbahnbreite (Multilayer)', 'mm', pt(0.09), C('1 oz')),
      row('lim.space', 'kleinster Abstand (1–2 Lagen)', 'mm', pt(0.1), C('1 oz')),
      row('lim.space.ml', 'kleinster Abstand (Multilayer)', 'mm', pt(0.09), C('1 oz')),
      row('lim.drill', 'kleinste Bohrung', 'mm', pt(0.15), C()),
      row('lim.track.2oz', 'kleinste Leiterbahnbreite (1–2 Lagen, 2 oz)', 'mm', pt(F('2l-2oz').track), C('2 oz')),
      row('lim.track.ml.2oz', 'kleinste Leiterbahnbreite (Multilayer, 2 oz)', 'mm', pt(F('ml-2oz').track), C('2 oz')),
      row('lim.space.2oz', 'kleinster Abstand (1–2 Lagen, 2 oz)', 'mm', pt(F('2l-2oz').space), C('2 oz')),
      row('lim.space.ml.2oz', 'kleinster Abstand (Multilayer, 2 oz)', 'mm', pt(F('ml-2oz').space), C('2 oz')),
      row('lim.ring', 'kleinste Ringbreite Lötauge (1–2 Lagen)', 'mm', pt(F('2l-1oz').pthRing), C('absolutes Minimum; empfohlen 0,25')),
      row('lim.ring.ml', 'kleinste Ringbreite Lötauge (Multilayer)', 'mm', pt(F('ml-1oz').pthRing), C('absolutes Minimum; empfohlen 0,2')),
      row('lim.ring.2oz', 'kleinste Ringbreite Lötauge (2 oz)', 'mm', pt(F('2l-2oz').pthRing), C('2 oz')),
      row('lim.viaRing', 'kleinste Ringbreite an Vias', 'mm', pt(F('ml-1oz').viaRing), C('kleinstes Via 0,15 mm Bohrung mit 0,25 mm Durchmesser')),
      row('lim.layers', 'höchste Lagenzahl', 'Lagen', pt(32), C()),
      row('lim.sizeLong', 'größte Platine, lange Seite', 'mm', pt(663), C('Multilayer 4 Lagen; 2 Lagen bis 670')),
      row('lim.sizeShort', 'größte Platine, kurze Seite', 'mm', pt(593), C()),
      row('lim.cu2', '2 oz Kupfer möglich', '1/0', pt(1), C('Außenlagen 2 oz, Aufschlag siehe unten')),
      row('pcb.base.2', 'Grundbetrag 2 Lagen', '$', pt(P.base[2]), S('außerhalb der Kleinformat-Aktion')),
      row('pcb.base.4', 'Grundbetrag 4 Lagen', '$', pt(P.base[4]), S()),
      row('pcb.base.6', 'Grundbetrag 6 Lagen', '$', pt(P.base[6]), S()),
      row('pcb.m2.2', 'Flächenpreis 2 Lagen', '$/m²', pt(P.perM2[2]), S()),
      row('pcb.m2.4', 'Flächenpreis 4 Lagen', '$/m²', pt(P.perM2[4]), S()),
      row('pcb.m2.6', 'Flächenpreis 6 Lagen', '$/m²', pt(P.perM2[6]), S()),
      row('pcb.minQty', 'Mindestmenge', 'Stück', pt(5), src('https://jlcpcb.com/', '2026-12-09', 'Bestellformular bietet ab 5 Stück an')),
      row('pcb.qtyStep', 'Stückzahl-Stufe', 'Stück', pt(1), est()),
      row('tier.10', 'Staffelfaktor ab 10 Stück', '×', pt(1), S('JLCPCB rechnet hier mit der Fläche, keine eigene Staffel')),
      row('tier.50', 'Staffelfaktor ab 50 Stück', '×', pt(1), S()),
      row('tier.100', 'Staffelfaktor ab 100 Stück', '×', pt(1), S()),
      row('pcb.enigFix', 'Aufschlag ENIG, fest je Bestellung', '$', rg(3, 25), est('Aufschlag je nach Größe und Aktion; im Bestellformular nachsehen')),
      row('pcb.enigM2', 'Aufschlag ENIG je m² und Stück', '$/m²', rg(0, 300), est()),
      row('pcb.thick', 'Aufschlag Dicke ≠ 1,6 mm', '$', rg(0, 15), est('1,6 mm ist die Standarddicke')),
      row('pcb.cu2f', '2 oz Kupfer: Faktor', '×', rg(1.3, 1.8), est('wie price.ts: Faktor 1,6, geschätzt')),
      row('pcb.cu2add', '2 oz Kupfer: fester Aufschlag', '$', rg(5, 15), est('price.ts rechnet +10 $')),
      row('promo.2a', 'Kleinformat 2 Lagen ≤ 100 × 100 mm, bis 5 Stück', '$', pt(P.promo2L), S('Aktionspreis – jederzeit änderbar')),
      row('promo.2b', 'Kleinformat 2 Lagen ≤ 100 × 100 mm, bis 10 Stück', '$', pt(P.promo2L10), S('Aktionspreis')),
      row('promo.4a', 'Kleinformat 4 Lagen ≤ 50 × 50 mm, bis 5 Stück', '$', pt(P.promo4L), S('Aktionspreis')),
      row('promo.4b', '4 Lagen ≤ 100 × 100 mm, bis 5 Stück', '$', pt(P.small4L), S()),
      ...LEAD_TITLE('ca. 2–4 Arbeitstage Fertigung', 'ca. 1–2 Arbeitstage', '24 h').map(([k, l], i) => row(k, l, '×', [pt(1), rg(1.3, 2), rg(2, 4)][i], est(i ? 'Faktor auf den Platinenpreis' : undefined))),
      row('ship.base', 'Versandpauschale', '$', rg(10, 22), est('Express-Paket nach Deutschland; hängt von Gewicht und Dienst ab')),
      row('ship.perKg', 'Versand je kg', '$/kg', rg(5, 12), est()),
      row('asm.setup', 'Rüstgebühr Bestückung, eine Seite (Economic)', '$', pt(P.setupEconomic), S()),
      row('asm.setup2', 'Rüstgebühr Bestückung, beide Seiten (Standard)', '$', pt(P.setupStandardBoth), S()),
      row('asm.stencil', 'Schablone, eine Seite', '$', pt(P.stencil), S()),
      row('asm.stencil2', 'Schablone, beide Seiten', '$', pt(P.stencilStandard * 2), S()),
      row('asm.joint', 'je SMD-Lötstelle und Platine', '$', pt(P.joint), S()),
      row('asm.ext', 'je Extended-Teil und Bestellung', '$', pt(P.extendedFee), S())
    ]
  }
}

// ---------------------------------------------------------------- PCBWay
const pcbwayModel = (): FabModel => {
  const C = (note?: string) => src('https://www.pcbway.com/capabilities.html', '2026-12-09', note)
  return {
    id: 'pcbway', name: 'PCBWay', region: 'china', assembly: true,
    importNote: 'Lieferung aus China nach Deutschland (geschätzt): Einfuhrumsatzsteuer 19 % auf Warenwert und Versand; Zoll auf Leiterplatten meist 0 %. Ob die Steuer schon im Preis steckt, hängt vom Versanddienst ab – im Warenkorb nachsehen.',
    rows: [
      row('lim.track', 'kleinste Leiterbahnbreite', 'mm', pt(0.1), C()),
      row('lim.space', 'kleinster Abstand', 'mm', pt(0.1), C()),
      row('lim.drill', 'kleinste Bohrung', 'mm', pt(0.15), C('unter 0,2 mm mit Aufpreis')),
      row('lim.ring', 'kleinste Ringbreite (Lötauge)', 'mm', pt(0.15), C()),
      row('lim.viaRing', 'kleinste Ringbreite an Vias', 'mm', pt(0.15), C('„Min Width of Annular Ring", ohne Unterschied zwischen Via und Lötauge')),
      row('lim.layers', 'höchste Lagenzahl', 'Lagen', pt(14), C('darüber „Advanced PCB“')),
      row('lim.sizeLong', 'größte Platine, lange Seite', 'mm', pt(1150), C('Multilayer 560 × 1150 mm; 1–2 Lagen bis 600 × 1200')),
      row('lim.sizeShort', 'größte Platine, kurze Seite', 'mm', pt(560), C()),
      row('lim.cu2', '2 oz Kupfer möglich', '1/0', pt(1), est()),
      row('pcb.base.2', 'Grundbetrag 2 Lagen', '$', rg(3, 9), est('Die Preisseite nennt keine Preise (Rechner im Bestellformular)')),
      row('pcb.base.4', 'Grundbetrag 4 Lagen', '$', rg(15, 45), est()),
      row('pcb.base.6', 'Grundbetrag 6 Lagen', '$', rg(45, 110), est()),
      row('pcb.m2.2', 'Flächenpreis 2 Lagen', '$/m²', rg(50, 120), est()),
      row('pcb.m2.4', 'Flächenpreis 4 Lagen', '$/m²', rg(150, 350), est()),
      row('pcb.m2.6', 'Flächenpreis 6 Lagen', '$/m²', rg(350, 700), est()),
      row('pcb.minQty', 'Mindestmenge', 'Stück', pt(5), est('übliche Mindestmenge im Bestellformular')),
      row('pcb.qtyStep', 'Stückzahl-Stufe', 'Stück', pt(1), est()),
      row('tier.10', 'Staffelfaktor ab 10 Stück', '×', rg(0.9, 1), est()),
      row('tier.50', 'Staffelfaktor ab 50 Stück', '×', rg(0.7, 0.95), est()),
      row('tier.100', 'Staffelfaktor ab 100 Stück', '×', rg(0.6, 0.9), est()),
      row('pcb.enigFix', 'Aufschlag ENIG, fest je Bestellung', '$', rg(5, 30), est()),
      row('pcb.enigM2', 'Aufschlag ENIG je m² und Stück', '$/m²', rg(0, 300), est()),
      row('pcb.thick', 'Aufschlag Dicke ≠ 1,6 mm', '$', rg(0, 20), est()),
      row('pcb.cu2f', '2 oz Kupfer: Faktor', '×', rg(1.3, 2), est()),
      row('pcb.cu2add', '2 oz Kupfer: fester Aufschlag', '$', rg(5, 25), est()),
      ...LEAD_TITLE('ca. 3–5 Arbeitstage', 'ca. 2–3 Arbeitstage', '24 h').map(([k, l], i) => row(k, l, '×', [pt(1), rg(1.3, 2), rg(2, 4)][i], est())),
      row('ship.base', 'Versandpauschale', '$', rg(12, 30), est()),
      row('ship.perKg', 'Versand je kg', '$/kg', rg(5, 14), est()),
      row('asm.setup', 'Rüstgebühr Bestückung, eine Seite', '$', rg(25, 60), est('beim Bestücker meist inklusive Programmierung')),
      row('asm.setup2', 'Rüstgebühr Bestückung, beide Seiten', '$', rg(40, 110), est()),
      row('asm.stencil', 'Schablone, eine Seite', '$', rg(8, 30), est()),
      row('asm.stencil2', 'Schablone, beide Seiten', '$', rg(16, 55), est()),
      row('asm.joint', 'je SMD-Lötstelle und Platine', '$', rg(0.002, 0.01), est()),
      row('asm.ext', 'je Extended-Teil und Bestellung', '$', rg(0, 0), est('PCBWay kennt keine Extended-Gebühr; Teilebeschaffung kann Aufschläge haben (nicht modelliert)'))
    ]
  }
}

// ---------------------------------------------------------------- Europa-Klasse
const euModel = (): FabModel => ({
  id: 'europa', name: 'Europa-Klasse (Eurocircuits-/Würth-artig)', region: 'eu', assembly: true,
  importNote: 'Innerhalb der EU keine Einfuhrabgaben (geschätzt); die deutsche Umsatzsteuer 19 % kommt wie bei allen Händlern auf den Nettopreis, falls nicht gewerblich ohne Steuer bezogen.',
  rows: [
    row('lim.track', 'kleinste Leiterbahnbreite', 'mm', pt(0.15), est('Standardklasse üblicher EU-Prototypenanbieter (6 mil); Feinklassen kosten Aufpreis; bitte in der Preisliste/den Klassen des Anbieters prüfen')),
    row('lim.space', 'kleinster Abstand', 'mm', pt(0.15), est()),
    row('lim.drill', 'kleinste Bohrung', 'mm', pt(0.2), est()),
    row('lim.ring', 'kleinste Ringbreite (Lötauge)', 'mm', pt(0.125), est()),
    row('lim.viaRing', 'kleinste Ringbreite an Vias', 'mm', pt(0.125), est()),
    row('lim.layers', 'höchste Lagenzahl', 'Lagen', pt(16), est()),
    row('lim.sizeLong', 'größte Platine, lange Seite', 'mm', pt(500), est()),
    row('lim.sizeShort', 'größte Platine, kurze Seite', 'mm', pt(400), est()),
    row('lim.cu2', '2 oz Kupfer möglich', '1/0', pt(1), est()),
    row('pcb.base.2', 'Grundbetrag 2 Lagen', '$', rg(25, 55), est('Richtwert aus Erfahrung mit Prototypen-Konfiguratoren; keine Preisliste abgelesen')),
    row('pcb.base.4', 'Grundbetrag 4 Lagen', '$', rg(60, 120), est()),
    row('pcb.base.6', 'Grundbetrag 6 Lagen', '$', rg(120, 220), est()),
    row('pcb.m2.2', 'Flächenpreis 2 Lagen', '$/m²', rg(400, 1000), est()),
    row('pcb.m2.4', 'Flächenpreis 4 Lagen', '$/m²', rg(1000, 2000), est()),
    row('pcb.m2.6', 'Flächenpreis 6 Lagen', '$/m²', rg(1800, 3200), est()),
    row('pcb.minQty', 'Mindestmenge', 'Stück', pt(1), est()),
    row('pcb.qtyStep', 'Stückzahl-Stufe', 'Stück', pt(1), est()),
    row('tier.10', 'Staffelfaktor ab 10 Stück', '×', rg(0.85, 1), est()),
    row('tier.50', 'Staffelfaktor ab 50 Stück', '×', rg(0.55, 0.8), est()),
    row('tier.100', 'Staffelfaktor ab 100 Stück', '×', rg(0.45, 0.7), est()),
    row('pcb.enigFix', 'Aufschlag ENIG, fest je Bestellung', '$', rg(10, 40), est()),
    row('pcb.enigM2', 'Aufschlag ENIG je m² und Stück', '$/m²', rg(100, 600), est()),
    row('pcb.thick', 'Aufschlag Dicke ≠ 1,6 mm', '$', rg(0, 30), est()),
    row('pcb.cu2f', '2 oz Kupfer: Faktor', '×', rg(1.3, 2), est()),
    row('pcb.cu2add', '2 oz Kupfer: fester Aufschlag', '$', rg(10, 40), est()),
    ...LEAD_TITLE('ca. 8–10 Arbeitstage', 'ca. 5 Arbeitstage', '2–3 Arbeitstage').map(([k, l], i) => row(k, l, '×', [pt(1), rg(1.3, 1.9), rg(2, 3.5)][i], est())),
    row('ship.base', 'Versandpauschale', '$', rg(8, 25), est('innerhalb der EU')),
    row('ship.perKg', 'Versand je kg', '$/kg', rg(2, 8), est()),
    row('asm.setup', 'Rüstgebühr Bestückung, eine Seite', '$', rg(80, 300), est('Prototypen-Bestückung in Europa: deutlich teurer als in Asien')),
    row('asm.setup2', 'Rüstgebühr Bestückung, beide Seiten', '$', rg(150, 500), est()),
    row('asm.stencil', 'Schablone, eine Seite', '$', rg(60, 200), est()),
    row('asm.stencil2', 'Schablone, beide Seiten', '$', rg(110, 350), est()),
    row('asm.joint', 'je SMD-Lötstelle und Platine', '$', rg(0.02, 0.08), est()),
    row('asm.ext', 'je Extended-Teil und Bestellung', '$', rg(0, 0), est('keine Extended-Gebühr; Bauteilbeschaffung nicht modelliert'))
  ]
})

// ---------------------------------------------------------------- OSHPark
const oshModel = (): FabModel => {
  const P = (note?: string) => src('https://oshpark.com/', '2026-12-09', note)
  const D = (note?: string) => src('https://docs.oshpark.com/services/two-layer/', '2026-12-09', note)
  const in2 = 0.0254 * 0.0254
  return {
    id: 'oshpark', name: 'OSH Park', region: 'usa', assembly: false,
    importNote: 'Lieferung aus den USA nach Deutschland (geschätzt): Einfuhrumsatzsteuer 19 % auf Warenwert und Versand; Zoll auf Leiterplatten meist 0 %; je nach Sendung Bearbeitungsgebühr des Zustellers.',
    rows: [
      row('lim.track', 'kleinste Leiterbahnbreite', 'mm', pt(0.1524), D('6 mil')),
      row('lim.space', 'kleinster Abstand', 'mm', pt(0.1524), D('6 mil')),
      row('lim.drill', 'kleinste Bohrung', 'mm', pt(0.254), D('10 mil')),
      row('lim.ring', 'kleinste Ringbreite (Lötauge)', 'mm', pt(0.127), D('5 mil')),
      row('lim.viaRing', 'kleinste Ringbreite an Vias', 'mm', pt(0.127), D('5 mil, ohne Unterschied zwischen Via und Lötauge')),
      row('lim.layers', 'höchste Lagenzahl', 'Lagen', pt(4), P('Angebot: 2 und 4 Lagen')),
      row('lim.sizeLong', 'größte Platine, lange Seite', 'mm', pt(558.8), D('22 in (2 Lagen)')),
      row('lim.sizeShort', 'größte Platine, kurze Seite', 'mm', pt(406.4), D('16 in')),
      row('lim.thickMin', 'kleinste Dicke', 'mm', pt(1.6), D('1,6 mm nominal; 0,8 mm nur als eigener 2-Lagen-2-oz-Dienst')),
      row('lim.thickMax', 'größte Dicke', 'mm', pt(1.6), D()),
      row('lim.cu2', '2 oz Kupfer möglich', '1/0', pt(0), P('nur als eigener 2-Lagen-Dienst „2oz-0.8mm“ (0,8 mm dick)')),
      row('pcb.base.2', 'Grundbetrag 2 Lagen', '$', pt(0), P('Preis nur nach Fläche')),
      row('pcb.base.4', 'Grundbetrag 4 Lagen', '$', pt(0), P()),
      row('pcb.base.6', 'Grundbetrag 6 Lagen', '$', pt(0), P('6 Lagen nicht im Angebot')),
      row('pcb.m2.2', 'Flächenpreis 2 Lagen', '$/m²', pt(Math.round(5 / 3 / in2)), P('5 $ je Quadratzoll für 3 Stück, hier je Stück und m² umgerechnet')),
      row('pcb.m2.4', 'Flächenpreis 4 Lagen', '$/m²', pt(Math.round(10 / 3 / in2)), P('10 $ je Quadratzoll für 3 Stück')),
      row('pcb.m2.6', 'Flächenpreis 6 Lagen', '$/m²', pt(Math.round(10 / 3 / in2)), P('nicht im Angebot, Wert wie 4 Lagen (nur Platzhalter)')),
      row('pcb.minQty', 'Mindestmenge', 'Stück', pt(3), P('immer 3 Kopien')),
      row('pcb.qtyStep', 'Stückzahl-Stufe', 'Stück', pt(3), P('Bestellung in 3er-Päckchen')),
      row('tier.10', 'Staffelfaktor ab 10 Stück', '×', pt(1), est()),
      row('tier.50', 'Staffelfaktor ab 50 Stück', '×', rg(0.6, 1), est('Seite nennt „Bulk Order“ mit 40 % Nachlass, die Mindestmenge steht dort nicht – daher Spanne')),
      row('tier.100', 'Staffelfaktor ab 100 Stück', '×', rg(0.6, 0.6), est('40 % Nachlass laut Seite (Bulk Order); ab welcher Menge, ist nicht angegeben')),
      row('pcb.enigFix', 'Aufschlag ENIG, fest je Bestellung', '$', pt(0), P('ENIG ist immer enthalten')),
      row('pcb.enigM2', 'Aufschlag ENIG je m² und Stück', '$/m²', pt(0), P()),
      row('pcb.thick', 'Aufschlag Dicke ≠ 1,6 mm', '$', pt(0), P('nicht möglich, siehe Grenzen')),
      row('pcb.cu2f', '2 oz Kupfer: Faktor', '×', pt(1), P()),
      row('pcb.cu2add', '2 oz Kupfer: fester Aufschlag', '$', pt(0), P()),
      row('lead.std', 'Lieferzeit Standard (Versand nach 9–12 Tagen, 4 Lagen 9–14)', '×', pt(1), P()),
      row('lead.fast', 'Lieferzeit schnell (Super Swift, 4–5 Arbeitstage)', '×', pt(2), P('Super Swift: 10 $ statt 5 $ je Quadratzoll (2 Lagen), 20 $ statt 10 $ (4 Lagen)')),
      row('lead.express', 'Lieferzeit Express (nicht angeboten, wie schnell)', '×', pt(2), P()),
      row('ship.base', 'Versandpauschale', '$', rg(5, 25), est('Die Seite nennt keine Versandkosten; in die USA kostenlos, international geschätzt')),
      row('ship.perKg', 'Versand je kg', '$/kg', rg(0, 6), est())
    ]
  }
}

export const FAB_MODELS: FabModel[] = [jlcModel(), pcbwayModel(), euModel(), oshModel()]
export const FAB_COMPARE_NOTE = 'Richtwert, ersetzt kein Angebot. Preise ändern sich laufend und gelten nur mit Quelle und Stand; als „geschätzt“ gekennzeichnete Werte sind Spannen aus Erfahrung, nicht aus einer Preisliste. Bauteilkosten sind nicht enthalten.'
export const QTYS = [1, 5, 10, 50, 100]

/** Modell mit den Werten des Nutzers (Überschreibungen); überschriebene Zeilen heißen „eigener Wert“ und gelten weder als belegt noch als geschätzt. */
export function applyOverrides(model: FabModel, ov?: FabOverrides): FabModel {
  const o = ov?.[model.id]
  if (!o) return model
  return { ...model, rows: model.rows.map(r => {
    const v = o[r.key]
    if (!v || !Number.isFinite(v.min) || !Number.isFinite(v.max)) return r
    const { quelle: _q, stand: _s, geschaetzt: _g, ...rest } = r
    return { ...rest, min: Math.min(v.min, v.max), max: Math.max(v.min, v.max), own: true as const }
  }) }
}
/** Zeilen ohne Quelle+Stand und ohne „geschätzt“ (außer eigene Werte) – darf es nicht geben */
export function unsourcedRows(models: FabModel[] = FAB_MODELS): string[] {
  return models.flatMap(m => m.rows.filter(r => !r.own && !(r.geschaetzt || (r.quelle && r.stand))).map(r => `${m.id}:${r.key}`))
}

// ---------------------------------------------------------------- Platine
export interface BoardFabStats {
  layers: number
  long: number; short: number; thickness: number
  /** dünnste Leiterbahn; undefined = keine Bahnen */
  minTrack?: number
  /** kleinster Regelabstand (aus den Entwurfsregeln, nicht gemessen) */
  minSpace: number
  minDrill?: number
  /** schmalste Ringbreite an Lötaugen (auch am Ende von Langlöchern) und an Vias */
  minRing?: number; minViaRing?: number
  cu2: boolean
  areaM2: number
  smdParts: number; joints: number; bothSides: boolean
}
const least = (a: number[]) => a.length ? a.reduce((m, v) => Math.min(m, v), Infinity) : undefined
export function boardFabStats(board: Board): BoardFabStats {
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  const drills: number[] = [], rings: number[] = [], viaRings: number[] = []
  for (const v of board.vias) { if (v.drill > 0) drills.push(v.drill); if (v.drill > 0 && v.d > 0) viaRings.push((v.d - v.drill) / 2) }
  for (const f of board.footprints) for (const p of f.pads) {
    if (!p.drill || p.drill.d <= 0) continue
    const d = p.drill.w ? Math.min(p.drill.d, p.drill.w) : p.drill.d
    drills.push(d)
    if (p.type === 'thru') rings.push(padRing(p))
  }
  const rules = rulesOf(board)
  const space = Math.min(rules.clearance, ...rules.classes.flatMap(c => [c.clearance, c.inner].filter((x): x is number => typeof x === 'number' && x > 0)))
  const smd = board.footprints.filter(f => assemblyKind(f) === 'smd')
  const top = smd.filter(f => f.side === 'top').length
  return {
    layers: board.copperLayers.length, long: Math.max(w, h), short: Math.min(w, h), thickness: board.thickness,
    minTrack: least(board.tracks.map(t => t.w)),
    minSpace: space,
    minDrill: least(drills),
    minRing: least(rings), minViaRing: least(viaRings),
    cu2: Math.max(0, ...board.copperLayers.map(l => board.copperThickness[l] ?? 0.035)) >= 0.06,
    areaM2: Math.max(0, w * h) * 1e-6,
    smdParts: smd.length,
    joints: smd.reduce((s, f) => s + f.pads.filter(p => p.type === 'smd').length, 0),
    bothSides: top > 0 && top < smd.length
  }
}

const get = (m: FabModel, key: string): FabRow => m.rows.find(r => r.key === key) ?? { key, label: key, unit: '', min: 0, max: 0, geschaetzt: true }
const has = (m: FabModel, key: string) => m.rows.some(r => r.key === key)
const mm = (v: number) => (Math.round(v * 1000) / 1000).toString().replace('.', ',')

/** Zeile einer Grenze, wie sie für Lagenzahl und Kupferdicke gilt */
const limitRow = (m: FabModel, s: BoardFabStats, k: string): FabRow => {
  const ml = s.layers > 2, v = [...(s.cu2 ? ml ? ['.ml.2oz', '.2oz'] : ['.2oz'] : []), ...(ml ? ['.ml'] : []), ''].find(x => has(m, k + x))
  return get(m, k + (v ?? ''))
}
/** Was sich gegen diesen Fertiger nicht prüfen lässt – das darf nicht wie „passt" aussehen. */
export function uncheckedLimits(m: FabModel, s: BoardFabStats): string[] {
  const out: string[] = []
  if (s.cu2 && get(m, 'lim.cu2').min >= 1 && !m.rows.some(r => r.key.startsWith('lim.') && r.key.endsWith('.2oz'))) out.push(`Bahnbreite, Abstand und Ringbreite bei 2 oz Kupfer: Grenzen von ${m.name} nicht hinterlegt, verglichen ist mit 1 oz`)
  if (s.minViaRing !== undefined && !has(m, 'lim.viaRing')) out.push('Ringbreite an Vias: keine Grenze hinterlegt')
  return out
}

/** Grenzen des Fertigers gegen die Platine: Liste der Verstöße (leer = passt) */
export function checkLimits(m: FabModel, s: BoardFabStats): string[] {
  const out: string[] = [], of = (k: string) => limitRow(m, s, k), lim = (k: string) => of(k).min
  const why = (k: string) => { const r = of(k); return r.own ? 'eigener Wert' : r.geschaetzt ? 'Grenze geschätzt' : `Stand ${r.stand}` }
  if (s.layers > lim('lim.layers')) out.push(`${s.layers} Lagen – ${m.name} fertigt höchstens ${lim('lim.layers')} (${why('lim.layers')})`)
  if (s.minTrack !== undefined && s.minTrack < lim('lim.track') - 1e-9) out.push(`Leiterbahn ${mm(s.minTrack)} mm – ${m.name} braucht mindestens ${mm(lim('lim.track'))} mm (${why('lim.track')})`)
  if (s.minSpace < lim('lim.space') - 1e-9) out.push(`Regelabstand ${mm(s.minSpace)} mm – ${m.name} braucht mindestens ${mm(lim('lim.space'))} mm (${why('lim.space')}; Abstand aus den Entwurfsregeln, nicht gemessen)`)
  if (s.minDrill !== undefined && s.minDrill < lim('lim.drill') - 1e-9) out.push(`Bohrung ${mm(s.minDrill)} mm – ${m.name} bohrt ab ${mm(lim('lim.drill'))} mm (${why('lim.drill')})`)
  if (s.minRing !== undefined && s.minRing < lim('lim.ring') - 1e-9) out.push(`Ringbreite am Lötauge ${mm(s.minRing)} mm – ${m.name} braucht mindestens ${mm(lim('lim.ring'))} mm (${why('lim.ring')})`)
  if (s.minViaRing !== undefined && has(m, 'lim.viaRing') && s.minViaRing < lim('lim.viaRing') - 1e-9) out.push(`Ringbreite an Vias ${mm(s.minViaRing)} mm – ${m.name} braucht mindestens ${mm(lim('lim.viaRing'))} mm (${why('lim.viaRing')})`)
  if (s.long > lim('lim.sizeLong') + 1e-6 || s.short > lim('lim.sizeShort') + 1e-6) out.push(`Platine ${mm(s.long)} × ${mm(s.short)} mm – größtes Maß bei ${m.name} ${mm(lim('lim.sizeLong'))} × ${mm(lim('lim.sizeShort'))} mm (${why('lim.sizeLong')})`)
  if (has(m, 'lim.thickMin') && (s.thickness < lim('lim.thickMin') - 0.05 || s.thickness > get(m, 'lim.thickMax').min + 0.05)) out.push(`Dicke ${mm(s.thickness)} mm – ${m.name} fertigt nur ${mm(lim('lim.thickMin'))}–${mm(get(m, 'lim.thickMax').min)} mm (${why('lim.thickMin')})`)
  if (s.cu2 && lim('lim.cu2') < 1) out.push(`2 oz Kupfer – bei ${m.name} nicht im Standardangebot (${why('lim.cu2')})`)
  return out
}

// ---------------------------------------------------------------- Rechnung
export interface CompareOptions { finish: 'hasl' | 'enig'; lead: 'std' | 'fast' | 'express'; assembly: boolean; /** verschiedene Extended-Teile (nur JLCPCB berechnet sie) */ extended: number }
export interface FabResult {
  qty: number
  /** tatsächlich bestellte Stückzahl (Mindestmenge, Stufe) */
  ordered: number
  pcb: Range
  assembly?: Range
  shipping: Range
  total: Range
  perPiece: Range
  notes: string[]
}
const add = (...r: Range[]): Range => ({ min: r.reduce((s, x) => s + x.min, 0), max: r.reduce((s, x) => s + x.max, 0) })
const mul = (r: Range, f: Range): Range => ({ min: r.min * f.min, max: r.max * f.max })
const scale = (r: Range, k: number): Range => ({ min: r.min * k, max: r.max * k })
const round2 = (r: Range): Range => ({ min: Math.round(r.min * 100) / 100, max: Math.round(r.max * 100) / 100 })
const rowRange = (r: FabRow): Range => ({ min: r.min, max: r.max })

/** Preis bei einer Stückzahl als Spanne. Geht von bestehenden Annahmen aus: umschließendes Rechteck, FR4-Dichte 1850 kg/m³ für das Versandgewicht. */
export function fabPrice(m: FabModel, s: BoardFabStats, qty: number, o: CompareOptions): FabResult {
  const notes: string[] = []
  const g = (k: string) => rowRange(get(m, k))
  const step = Math.max(1, get(m, 'pcb.qtyStep').min), minQty = Math.max(1, get(m, 'pcb.minQty').min)
  const ordered = Math.max(minQty, Math.ceil(qty / step) * step)
  if (ordered !== qty) notes.push(`bestellt werden ${ordered} Stück (Mindestmenge/Stufe)`)
  const layerKey = s.layers <= 2 ? '2' : s.layers <= 4 ? '4' : '6'
  if (s.layers > 6) notes.push('mehr als 6 Lagen: Preis wie 6 Lagen, Aufschlag nicht modelliert')
  const area = s.areaM2 * ordered
  // Kleinformat-Aktion
  const promo = (PROMOS[m.id] ?? []).find(p => p.layers === (s.layers <= 2 ? 2 : s.layers <= 4 ? 4 : 0) && s.long <= p.dim + 1e-3 && ordered <= p.maxQty && !s.cu2 && has(m, 'promo.' + p.id))
  let pcb: Range
  if (promo) { pcb = g('promo.' + promo.id); notes.push('Kleinformat-Aktionspreis') }
  else {
    const tiers = [10, 50, 100].filter(t => ordered >= t)
    const tier = tiers.length ? g('tier.' + tiers[tiers.length - 1]) : pt(1)
    pcb = mul(add(g('pcb.base.' + layerKey), scale(g('pcb.m2.' + layerKey), area)), tier)
    if (s.cu2) { pcb = add(mul(pcb, g('pcb.cu2f')), g('pcb.cu2add')); notes.push('2 oz Kupfer mit Aufschlag') }
  }
  if (o.finish === 'enig') pcb = add(pcb, g('pcb.enigFix'), scale(g('pcb.enigM2'), area))
  if (Math.abs(s.thickness - 1.6) > 0.05) pcb = add(pcb, g('pcb.thick'))
  pcb = mul(pcb, g('lead.' + o.lead))
  // Bestückung
  let assembly: Range | undefined
  if (o.assembly && m.assembly && s.smdParts > 0) {
    const both = s.bothSides
    assembly = add(g(both ? 'asm.setup2' : 'asm.setup'), g(both ? 'asm.stencil2' : 'asm.stencil'), scale(g('asm.joint'), s.joints * ordered), scale(g('asm.ext'), o.extended))
  }
  if (o.assembly && !m.assembly) notes.push('keine Bestückung im Angebot')
  // Versand: Gewicht aus Fläche, Dicke und FR4-Dichte plus 150 g Verpackung (geschätzt)
  const kg = s.areaM2 * ordered * (s.thickness / 1000) * 1850 + 0.15
  const shipping = add(g('ship.base'), scale(g('ship.perKg'), kg))
  const total = add(pcb, assembly ?? pt(0), shipping)
  return { qty, ordered, pcb: round2(pcb), assembly: assembly && round2(assembly), shipping: round2(shipping), total: round2(total), perPiece: round2(scale(total, 1 / Math.max(1, qty))), notes }
}

export interface FabColumn { fab: FabModel; warnings: string[]; /** nicht prüfbar, siehe uncheckedLimits */ unchecked: string[]; results: FabResult[]; /** Anteil geschätzter Zeilen im Modell */ estimatedRows: number; ownRows: number }
export interface FabComparison { stats: BoardFabStats; options: CompareOptions; columns: FabColumn[]; note: string }

export function defaultOptions(state?: FabCompareState, extended = 0): CompareOptions {
  return { finish: state?.finish ?? 'hasl', lead: state?.lead ?? 'std', assembly: state?.assembly ?? true, extended }
}

/** Gesamtvergleich: je Fertiger Warnungen (Grenzen) und Preisspannen für die Stückzahlen */
export function compareFabs(board: Board, state?: FabCompareState, extended = 0, qtys: number[] = QTYS): FabComparison {
  const stats = boardFabStats(board), options = defaultOptions(state, extended)
  const columns = FAB_MODELS.map(base => {
    const fab = applyOverrides(base, state?.overrides)
    return { fab, warnings: checkLimits(fab, stats), unchecked: uncheckedLimits(fab, stats), results: qtys.map(q => fabPrice(fab, stats, q, options)), estimatedRows: fab.rows.filter(r => r.geschaetzt).length, ownRows: fab.rows.filter(r => r.own).length }
  })
  return { stats, options, columns, note: FAB_COMPARE_NOTE }
}

export const fmtRange = (r: Range, unit = '$') => (Math.abs(r.max - r.min) < 0.005 ? r.min.toFixed(2) : `${r.min.toFixed(2)}–${r.max.toFixed(2)}`).replaceAll('.', ',') + (unit && ' ' + unit)

/** Gespeicherten Zustand lesen: kaputte Einträge fallen weg, unbekannte Schlüssel auch */
export function sanitizeFabCompare(raw: unknown): FabCompareState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>, out: FabCompareState = {}
  if (r.finish === 'hasl' || r.finish === 'enig') out.finish = r.finish
  if (r.lead === 'std' || r.lead === 'fast' || r.lead === 'express') out.lead = r.lead
  if (typeof r.assembly === 'boolean') out.assembly = r.assembly
  if (r.overrides && typeof r.overrides === 'object') {
    const ov: FabOverrides = {}
    for (const m of FAB_MODELS) {
      const src = (r.overrides as Record<string, unknown>)[m.id]
      if (!src || typeof src !== 'object') continue
      for (const row of m.rows) {
        const v = (src as Record<string, unknown>)[row.key] as Record<string, unknown> | undefined
        if (v && typeof v.min === 'number' && typeof v.max === 'number' && Number.isFinite(v.min) && Number.isFinite(v.max) && v.min >= 0 && v.max >= 0)
          (ov[m.id] ??= {})[row.key] = { min: Math.min(v.min, v.max), max: Math.max(v.min, v.max) }
      }
    }
    if (Object.keys(ov).length) out.overrides = ov
  }
  return Object.keys(out).length ? out : undefined
}

/** Markdown-Tabelle für Werkzeuge und Export */
export function fabCompareMarkdown(c: FabComparison): string {
  const L: string[] = ['# Fertiger vergleichen (Richtwert)', '', `> ${c.note}`, '']
  const head = `| Fertiger | ${c.columns[0].results.map(r => r.qty + ' Stk.').join(' | ')} |`
  L.push(head, '|---|' + c.columns[0].results.map(() => '---').join('|') + '|')
  for (const k of c.columns) L.push(`| ${k.fab.name}${k.warnings.length ? ' ⚠' : ''} | ${k.results.map(r => fmtRange(r.total)).join(' | ')} |`)
  for (const k of c.columns) {
    L.push('', `## ${k.fab.name}`)
    for (const r of k.results) L.push(`- ${r.qty} Stück: Platine ${fmtRange(r.pcb)}, Bestückung ${r.assembly ? fmtRange(r.assembly) : '–'}, Versand ${fmtRange(r.shipping)}, Summe ${fmtRange(r.total)}${r.notes.length ? ' (' + r.notes.join('; ') + ')' : ''}`)
    for (const w of k.warnings) L.push(`- WARNUNG: ${w}`)
    for (const w of k.unchecked) L.push(`- NICHT GEPRÜFT: ${w}`)
    L.push(`- Zoll/Steuer (geschätzt): ${k.fab.importNote}`)
  }
  return L.join('\n')
}
