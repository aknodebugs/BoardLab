// Angaben eines Bauteils für Zeichnung, Hinweisfeld und Seitenleiste: Wert, Toleranz, Spannung, Dielektrikum, Leistung, Teilenummern.
// Gelesen wird nur, was in den Feldern oder in der Bestellnummer des Herstellers steht. Fehlt etwas, steht dort „unbekannt" – nie ein angenommener Wert.
import type { LibSymbol } from '@core/library/kicadLib'
import { fmtValue, partValue, readValue, type PartValue, type ValueUnit } from '@core/circuit/values'
import { lcscOf, manufacturerOf, mpnOf } from '@core/export/jlc'
import { partProps, type SchSymbol } from '@core/schematic/schematic'

export interface InfoRow { label: string; value: string | null; from: string }
export interface PartInfo {
  /** Wert, wie er in der Zeichnung steht */
  value: string
  /** Zusätze hinter dem Wert: Toleranz, Spannung, Dielektrikum, Leistung – nur, was belegt ist */
  specs: string[]
  mpn: string; lcsc: string; maker: string
  /** nur bei Widerstand, Kondensator und Spule: alle Angaben mit Herkunft, fehlende mit value null */
  rows: InfoRow[]
  /** Wertfeld und Bestellnummer widersprechen sich */
  conflict?: string
}
const unitOf = (ref: string): ValueUnit | null => /^(R|RN|RP|RV|VR)\d/i.test(ref) ? 'Ω' : /^C\d/i.test(ref) ? 'F' : /^L\d/i.test(ref) ? 'H' : null
const de = (v: number, n = 4) => String(+v.toPrecision(n)).replace('.', ',')
const DIEL = /(?<![A-Z0-9])(X[4-8][FPRSTUV]|Y5[VU]|Z5U|C0G|COG|NP0|NPO)(?![A-Z0-9])/i
const DIEL_KEY = /^(dielectric|dielektrikum|temperature coefficient|temp\.? ?co.*)$/i
/** Dielektrikum aus der Bestellnummer, wo es im Klartext (X7R) oder in Muratas Zeichen drei und vier der Kennlinie steht */
const MURATA: Record<string, string> = { R6: 'X5R', R7: 'X7R', C8: 'X6S', C7: 'X7S', D7: 'X7T', '5C': 'C0G' }
export function dielOfMpn(mpn: string): string {
  const m = /(X7R|X5R|X7S|X6S|X7T|X8R|Y5V|C0G|NP0|NPO)/i.exec(mpn)
  if (m) return /C0G|NP0|NPO/i.test(m[1]) ? 'C0G' : m[1].toUpperCase()
  const g = /^G[RCJ][MTJ]\d{2}.([0-9A-Z]{2})/i.exec(mpn)
  return g ? MURATA[g[1].toUpperCase()] ?? '' : ''
}
/** Kürzen nur, wenn jede Angabe im Feld verstanden ist und daneben wieder erscheint; sonst bleibt der Text, wie er ist („1M 500V" am Widerstand, „10k ?"). */
function clean(raw: string, v: PartValue, u: ValueUnit): boolean {
  let s = raw.replace(v.text, ' ')
  const own = u === 'F' ? 'V' : u === 'H' ? 'A' : 'W'
  s = s.replace(/±?\s*\d+([.,]\d+)?\s*%/, ' ').replace(new RegExp('\\d+([.,]\\d+)?\\s*(k|m)?' + own + '(?![A-Za-z])', 'i'), ' ').replace(/\b(0201|0402|0603|0805|1206|1210|1812|2010|2512)\b/, ' ')
  if (u === 'F') s = s.replace(DIEL, ' ')
  return !/[^\s,;/|Ω±–-]/.test(s)
}

export function partInfo(y: Pick<SchSymbol, 'ref' | 'value' | 'props'>, def: LibSymbol | undefined): PartInfo {
  const props = partProps(y as SchSymbol, def) ?? {}, raw = y.value.trim()
  const mpn = mpnOf(props).trim(), lcsc = lcscOf(props), maker = manufacturerOf(props).trim()
  const out: PartInfo = { value: raw, specs: [], mpn, lcsc, maker, rows: [] }
  const u = unitOf(y.ref)
  if (!u) { if (mpn && raw.toUpperCase().includes(mpn.toUpperCase())) out.mpn = ''; return out }
  const r = partValue({ ref: y.ref, value: y.value, props, descr: '' }, u), v = r.value
  const src = r.from ?? 'Wertfeld'
  let m = mpn ? readValue(mpn, u).value : undefined
  if (m && m.how !== 'bestellnummer') m = undefined
  if (v && m && !v.hz && Math.abs(m.v - v.v) > 0.02 * Math.max(m.v, v.v)) { out.conflict = `Wert ${fmtValue(v.v, u)}, die Bestellnummer ${mpn} steht für ${fmtValue(m.v, u)}`; m = undefined }
  const exact = (x: number) => Math.abs(+x.toPrecision(4) - x) <= 1e-9 * Math.abs(x)
  // Als Wert gelesen und nichts anderes im Feld: einheitliche Schreibweise. Zahlencodes („104") und alles Unklare bleiben im Wortlaut.
  if (v && v.how === 'wert' && !v.hz && !r.from && exact(v.v) && clean(raw, v, u)) out.value = v.v === 0 ? `0 ${u}` : fmtValue(v.v, u)
  const pick = (k: 'tol' | 'volts' | 'watts' | 'amps'): { x: number; from: string } | null => v?.[k] !== undefined ? { x: v[k]!, from: src } : m?.[k] !== undefined ? { x: m[k]!, from: 'Bestellnummer' } : null
  /** eigene Felder der Bibliothek („Voltage Rated", „Tolerance", „Power") */
  const field = (re: RegExp, unit: RegExp): { x: string; from: string } | null => { const e = Object.entries(props).find(([k, t]) => re.test(k.trim()) && unit.test(t)); return e ? { x: e[1].trim().replace(/^\+\/-/, '±').replace(/(\d)\.(\d)/g, '$1,$2').replace(/(\d)([A-Za-z%])/g, '$1 $2'), from: `Feld „${e[0]}"` } : null }
  const add = (label: string, a: { x: number; from: string } | null, f: (x: number) => string, b: { x: string; from: string } | null) => {
    const t = a ? f(a.x) : b?.x ?? null
    out.rows.push({ label, value: t, from: a?.from ?? b?.from ?? '' })
    if (t && !raw.replace(/\s/g, '').includes(t.replace(/\s|±/g, '')) || (t && out.value !== raw)) out.specs.push(t!)
  }
  out.rows.push({ label: 'Wert', value: v ? fmtValue(v.v, u) + (v.hz ? ` bei ${fmtValue(v.hz, 'Hz')}` : '') : null, from: v ? (v.how === 'code' ? 'Zahlencode im Wertfeld' : src) : r.why ?? '' })
  const abs = v?.tolAbs ?? m?.tolAbs
  add('Toleranz', pick('tol'), x => `±${de(x * 100)} %`, abs !== undefined ? { x: `±${fmtValue(abs, u)}`, from: v?.tolAbs !== undefined ? src : 'Bestellnummer' } : field(/^toleran/i, /\d/))
  if (u === 'F') {
    add('Spannung', pick('volts'), x => `${de(x)} V`, field(/^(voltage|rated voltage|voltage rated|spannung|nennspannung)/i, /\d\s*k?V/i))
    const own = DIEL.exec(raw)?.[1] ?? v?.diel, fd = Object.entries(props).find(([k, t]) => DIEL_KEY.test(k.trim()) && DIEL.test(t)), dm = dielOfMpn(mpn)
    const d = own ? { x: own.toUpperCase(), from: src } : fd ? { x: DIEL.exec(fd[1])![1].toUpperCase(), from: `Feld „${fd[0]}"` } : dm ? { x: dm, from: 'Bestellnummer' } : null
    add('Dielektrikum', null, String, d)
  } else if (u === 'Ω') add('Leistung', pick('watts'), x => fmtValue(x, 'W'), field(/^(power|leistung|power rating|power\(watts\))/i, /\d\s*m?W/i))
  else add('Strom', pick('amps'), x => fmtValue(x, 'A'), field(/^(current|rated current|strom|nennstrom)/i, /\d\s*m?A/i))
  return out
}
