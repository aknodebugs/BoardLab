// Maße aus dem Namen einer Bauform. Drei Schreibweisen sind verbreitet:
//   KiCad      SOIC-8_3.9x4.9mm_P1.27mm · CP_Radial_D8.0mm_P3.50mm · CP_Elec_6.3x5.8 · R_0603_1608Metric
//   EasyEDA    SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL · CAP-SMD_BD8.0-L8.3-W8.3-LS9.0-FD · CAP-TH_D12.5-H20.0-P5.00
//   IPC-7351   SOIC127P600X175-8N · RESC1608X55N · CAPPRD500W60D1000H1250 (Hundertstel-Millimeter)
// Alle Ergebnisse in mm.

export interface NameDims {
  /** Körper: bei „L/W" ist l die Länge, bei „a x b" ist die Reihenfolge offen (ordered = false) */
  l?: number; w?: number
  ordered?: boolean
  /** Durchmesser (Becher, Scheibe, Linse) */
  d?: number
  h?: number
  pitch?: number
  /** Spanne über die Anschlüsse */
  span?: number
  /** Spanne in der zweiten Richtung (QFP mit rechteckigem Körper) */
  span2?: number
  /** Anzahl der Anschlüsse laut Name */
  n?: number
  /** Maße sind die Spanne samt Anschlussbeinen, nicht der Körper (IPC bei Gull-Wing) */
  leads?: boolean
}

const num = (s: string | undefined) => s === undefined ? undefined : parseFloat(s.replace(',', '.'))
const h100 = (s: string) => parseInt(s, 10) / 100

/** Namen vereinheitlichen: Großschreibung, Dezimalkomma zu Punkt. */
export const normName = (s: string) => s.toUpperCase().replace(/(\d),(\d)/g, '$1.$2')

export function nameDims(name: string): NameDims {
  const s = normName(name)
  const o: NameDims = {}
  // --- IPC-7351 ---
  let m = s.match(/(?:^|[^A-Z])(SOIC|SOP|SOJ|SSOP|TSSOP|TSOP|MSOP|VSSOP|QSOP|SO|SOT|SOTFL|TO|SOPFL|CFP|SC|TSOT|DIP)(\d{2,3})P(\d{3,4})X(\d{2,3})(?:-(\d+))?/)
  if (m) return { pitch: h100(m[2]), span: h100(m[3]), h: h100(m[4]), n: m[5] ? +m[5] : undefined, leads: true }
  m = s.match(/(?:^|[^A-Z])([A-Z]{0,2}QFP|[A-Z]{0,2}QFJ|PLCC|CQFP)(\d{2,3})P(\d{3,4})X(\d{3,4})X(\d{2,3})(?:-(\d+))?/)
  if (m) return { pitch: h100(m[2]), span: h100(m[3]), span2: h100(m[4]), h: h100(m[5]), n: m[6] ? +m[6] : undefined, leads: true }
  m = s.match(/(?:^|[^A-Z])([A-Z]{0,3}(?:QFN|SON|DFN|LGA|LCC|MLF|OSCSC|XTALSC|FIL|SMN))(\d{2,3})P(\d{2,4})X(\d{2,4})X(\d{2,3})(?:-(\d+))?/)
  if (m) return { pitch: h100(m[2]), l: h100(m[3]), w: h100(m[4]), h: h100(m[5]), n: m[6] ? +m[6] : undefined }
  m = s.match(/BGA\d*[CN]?(\d{2,3})P\d+X\d+_(\d{3,4})X(\d{3,4})X(\d{2,3})/)
  if (m) return { pitch: h100(m[1]), l: h100(m[2]), w: h100(m[3]), h: h100(m[4]) }
  m = s.match(/(?:^|[^A-Z])CAPAE(\d{2})(\d{2})X(\d{2,4})/)
  if (m) return { l: +m[1] / 10, w: +m[2] / 10, h: m[3].length > 2 ? h100(m[3]) : +m[3] / 10 }
  m = s.match(/(?:^|[^A-Z])CAPAE(\d{3,4})X(\d{2,4})/)
  if (m) return { d: h100(m[1]), h: h100(m[2]) }
  m = s.match(/(?:^|[^A-Z])(?:RES|CAP|IND|LED|DIO|FUS|SOD|SODFL|XTAL|OSC|BEAD|VAR|THRM|TRX|TRAN)(?:SC|MELF|CC|C|MP|M|P|FL)?(\d{2})(\d{2})X(\d{2,3})/)
  if (m) return { l: +m[1] / 10, w: +m[2] / 10, h: h100(m[3]), ordered: true, leads: /DIOM|SOD/.test(m[0]) }
  // zöllig mit metrischer Angabe in Klammern: „CAPC1206(3216)110"
  m = s.match(/(?:^|[^A-Z])(?:RES|CAP|IND)C?\d{4}\((\d{2})(\d{2})\)X?(\d{2,3})(?![0-9])/)
  if (m) return { l: +m[1] / 10, w: +m[2] / 10, h: h100(m[3]), ordered: true }
  m = s.match(/(?:^|[^A-Z])(?:RES|DIO)MELF(\d{2})(\d{2})/)
  if (m) return { l: +m[1] / 10, w: +m[2] / 10, h: +m[2] / 10, ordered: true }
  m = s.match(/(?:^|[^A-Z])(?:CAPPRD|CAPRD|INDRD|CAPPRB|CAPPR|CAPRB|LEDRD|TRXRD|DIORD)(\d{3,4})W(\d{2,3})D(\d{3,4})(?:H(\d{3,4}))?/)
  if (m) return { pitch: h100(m[1]), d: h100(m[3]), h: m[4] ? h100(m[4]) : undefined }
  m = s.match(/(?:^|[^A-Z])(?:CAPRR|INDRR|RESRR|VARRR)(\d{3,4})W(\d{2,3})L(\d{3,4})T(\d{3,4})(?:H(\d{3,4}))?/)
  if (m) return { pitch: h100(m[1]), l: h100(m[3]), w: h100(m[4]), ordered: true, h: m[5] ? h100(m[5]) : undefined }
  m = s.match(/(?:^|[^A-Z])(?:RESAD|DIOAD|CAPAD|CAPPA|INDAD|FUSAD)(\d{3,4})W(\d{2,3})L(\d{3,4})D(\d{3,4})/)
  if (m) return { pitch: h100(m[1]), l: h100(m[3]), d: h100(m[4]) }

  // --- sprechende Namen: Angaben zu Kühlfläche, Pads und Rasterfeld gehören nicht zum Körper ---
  const t = s.replace(/(?:EP|MASK|PAD|DRILL|LAYOUT|DIE|CUTOUT|OVER)\d+(?:\.\d+)?X\d+(?:\.\d+)?(?:MM)?/g, ' ')
  const tag = (re: string) => num(t.match(new RegExp(`(?:^|[-_ (])${re}(\\d+(?:\\.\\d+)?)(?:MM)?(?=$|[-_ )X*])`))?.[1])
  o.pitch = tag('P(?:ITCH)?')
  const L = tag('L'), W = tag('W'), D = tag('(?:B?D|DIA|Ø)'), H = tag('H')
  o.span = tag('LS')
  if (L !== undefined && W !== undefined) { o.l = L; o.w = W; o.ordered = true }
  // „W10.0mm_H5.0mm" ohne Länge: Breite und Tiefe in der Draufsicht
  else if (W !== undefined && H !== undefined && D === undefined && L === undefined && /MM/.test(t)) { o.l = W; o.w = H; o.ordered = true; return o }
  else if (L !== undefined) o.l = L
  if (D !== undefined) o.d = D
  // LED-Namen nennen die Grundfläche als W × H: „LED_D1.8mm_W3.3mm_H2.4mm"
  if (H !== undefined && !(W !== undefined && L === undefined && /(?:^|[:_-])LED/.test(t))) o.h = H
  if (D !== undefined && W !== undefined && o.l === undefined) o.w = W
  m = t.match(/(?:CP?|CAP)_?ELEC_(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)/)
  if (m) return { d: num(m[1]), h: num(m[2]) }
  if (o.l === undefined && o.d === undefined) {
    m = t.match(/(?:^|[^A-Z0-9.])(\d+(?:\.\d+)?) ?(?:MM)? ?[X*] ?(\d+(?:\.\d+)?)(?: ?(?:MM)? ?[X*] ?(\d+(?:\.\d+)?))? ?MM/)
    if (m) { o.l = num(m[1]); o.w = num(m[2]); if (m[3]) o.h = num(m[3]); o.ordered = false }
    else if ((m = t.match(/(?:^|[^A-Z0-9.])(\d+\.\d+)X(\d+\.\d+)(?:X(\d+(?:\.\d+)?))?(?=$|[-_ )])/))) { o.l = num(m[1]); o.w = num(m[2]); if (m[3]) o.h = num(m[3]); o.ordered = false }
  }
  // EAGLE-Elkos: „E5-10,5" = Raster 5 mm, Durchmesser 10,5 mm
  if (o.d === undefined && (m = t.match(/^E(\d(?:\.\d)?)-(\d+(?:\.\d+)?)$/))) { o.pitch = num(m[1]); o.d = num(m[2]) }
  return o
}

/** Chip-Baugrößen (zöllige Kennung): Länge, Breite, Höhe Widerstand, Höhe Kondensator, Höhe LED.
 *  Höhen: übliche Dickschicht-Widerstände bzw. größte gängige MLCC-Bauhöhe der Baugröße. */
export const CHIPS: Record<string, [number, number, number, number, number]> = {
  '01005': [0.4, 0.2, 0.13, 0.22, 0.2], '0201': [0.6, 0.3, 0.23, 0.33, 0.3], '0402': [1.0, 0.5, 0.35, 0.55, 0.5],
  '0603': [1.6, 0.8, 0.45, 0.87, 0.7], '0805': [2.0, 1.25, 0.5, 1.35, 1.1], '1008': [2.5, 2.0, 0.6, 1.8, 1.1], '1206': [3.2, 1.6, 0.6, 1.7, 1.1],
  '1210': [3.2, 2.5, 0.6, 2.6, 1.1], '1218': [3.2, 4.6, 0.6, 2.5, 1.1], '1225': [3.2, 6.3, 0.6, 2.5, 1.1], '1808': [4.5, 2.0, 0.6, 2.0, 1.5], '1812': [4.5, 3.2, 0.6, 2.6, 1.5],
  '1825': [4.5, 6.4, 0.6, 2.5, 1.5], '2010': [5.0, 2.5, 0.6, 2.5, 1.5], '2220': [5.7, 5.0, 0.6, 2.9, 1.5], '2225': [5.7, 6.4, 0.6, 3.4, 1.5],
  '2512': [6.3, 3.2, 0.6, 2.8, 2.0], '2816': [7.1, 4.2, 0.65, 2.8, 2.0], '2817': [7.1, 4.4, 0.8, 2.8, 2.0], '4020': [10.2, 5.1, 0.65, 2.8, 2.0], '3640': [9.1, 10.2, 0.65, 2.5, 2.0],
  '0306': [0.8, 1.6, 0.45, 0.6, 0.5], '0612': [1.6, 3.2, 0.45, 0.9, 0.7], '1020': [2.5, 5.0, 0.6, 1.2, 1.1], '1225R': [3.2, 6.4, 0.6, 1.2, 1.1]
}
const METRIC: Record<string, string> = {
  '0402': '01005', '0603': '0201', '1005': '0402', '1608': '0603', '2012': '0805', '2125': '0805', '2520': '1008', '3216': '1206', '3225': '1210', '3246': '1218',
  '4520': '1808', '4532': '1812', '4564': '1825', '5025': '2010', '5750': '2220', '5664': '2225', '6332': '2512', '6432': '2512', '7142': '2816', '1632': '0612', '0816': '0306', '2550': '1020'
}

/** Chip-Kennung im Namen; „0603" wird zöllig gelesen, außer der Name sagt „Metric". */
export function chipCode(name: string): string | undefined {
  const s = normName(name)
  const metric = s.match(/(?:^|[^0-9])(\d{4})(?: ?|_)METRIC/)
  if (metric && METRIC[metric[1]]) return METRIC[metric[1]]
  for (const m of s.matchAll(/(?:^|[^0-9.])(01005|\d{4})(?![0-9.])/g)) if (CHIPS[m[1]]) return m[1]
  for (const m of s.matchAll(/(?:^|[^0-9.])(\d{4})(?![0-9.])/g)) if (METRIC[m[1]] && !/^0/.test(m[1])) return METRIC[m[1]]
  return undefined
}

/** Namen der KiCad-Bibliotheken samt Doppelpunkt: Nur dort ist Pad 1 die Kathode bzw. der Pluspol. „LED_0603" oder „CP_Elec_5x5" allein kann aus jeder Quelle stammen */
export const KICAD_K = /^(?:Diode|LED)_(?:SMD|THT):/
export const KICAD_CP = /^Capacitor_(?:SMD|THT|Tantalum_SMD):CP_/
