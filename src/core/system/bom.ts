// Gemeinsame Stückliste eines Verbunds: gleiche Teile aller Platinen in einer Zeile, damit Staffelpreis und Bestellmenge für das ganze
// Gerät stimmen. Bestellt JLCPCB die Bestückung, zählt die Rüstgebühr je Platine: Jede ist dort ein eigener Auftrag.
import type { Board } from '../model'
import { bomLines, csvText, type BomLine } from '../export/jlc'
import { sameUnnumbered } from '../export/partNumber'
import { priceBom, type BomPrice, type PriceSource } from '../export/bomPrice'
import { boardPrice, JLC_PRICES } from '../export/price'
import { pathKey, safeName, type Cable, type System } from './system'

/** Eine Platinendatei im Verbund; count = wie oft sie im Gerät vorkommt */
export interface SysItem { key: string; name: string; ids: string[]; path: string; board: Board }
export const PCB_MIN = 5
/** Gleiche Datei mehrfach im Verbund ist ein Auftrag mit größerer Stückzahl. Ordnernamen sind eindeutig und als Dateiname erlaubt. */
export function systemItems(sys: Pick<System, 'boards'>, boards: ReadonlyMap<string, Board>): SysItem[] {
  const out: SysItem[] = [], names = new Set<string>()
  for (const b of sys.boards) {
    const board = boards.get(b.id), key = pathKey(b.path); if (!board) continue
    const old = out.find(x => x.key === key); if (old) { old.ids.push(b.id); continue }
    const raw = safeName((b.name || board.name || '').slice(0, 50), 'Platine')
    let name = raw, n = 2; while (names.has(name.toLowerCase())) name = `${raw} ${n++}`
    names.add(name.toLowerCase()); out.push({ key, name, ids: [b.id], path: b.path, board })
  }
  return out
}

export interface SysBomLine extends BomLine { /** Stück je Gerät */ count: number; per: { name: string; times: number; refs: string[] }[]; /** abweichende Werte unter derselben Bestellnummer */ also?: string[] }
export function systemBom(items: SysItem[]): SysBomLine[] {
  const m = new Map<string, SysBomLine>(), all = items.map(it => ({ it, lines: bomLines(it.board) }))
  // Dieselbe Hersteller-Teilenummer, auf einer Platine mit LCSC-Nummer, auf der anderen ohne: ein Teil. Bei zwei LCSC-Nummern bleibt es getrennt
  const code = new Map<string, Set<string>>(); for (const { lines } of all) for (const l of lines) if (l.lcsc && l.mpnInfo) { const k = l.mpnInfo.toUpperCase(); (code.get(k) ?? code.set(k, new Set()).get(k)!).add(l.lcsc) }
  const same = (l: BomLine) => { const s = l.mpn ? code.get(l.mpn.toUpperCase()) : undefined; return s?.size === 1 ? [...s][0] : '' }
  for (const { it, lines } of all) for (const x of lines) {
    const lcsc = same(x), l: BomLine = lcsc ? { value: x.value, refs: x.refs, footprint: x.footprint, lcsc, mpnInfo: x.mpn } : x
    const mpn = (l.mpn ?? '').toUpperCase(), alike = l.lcsc ? undefined : [...m].find(([, o]) => !o.lcsc && o.footprint === l.footprint && (o.mpn ?? '').toUpperCase() === mpn && sameUnnumbered(l.refs[0], o.value, l.value))?.[0]
    const key = l.lcsc || (alike ?? JSON.stringify([l.value, l.footprint, mpn])), n = it.ids.length, more = Array.from({ length: n }, (_, i) => l.refs.map(r => `${it.name}${n > 1 ? ` ${i + 1}` : ''}: ${r}`)).flat(), old = m.get(key)
    if (!old) { m.set(key, { ...l, refs: more, count: more.length, per: [{ name: it.name, times: n, refs: l.refs }] }); continue }
    old.refs.push(...more); old.count += more.length
    const p = old.per.find(x => x.name === it.name); if (p) p.refs = [...p.refs, ...l.refs]; else old.per.push({ name: it.name, times: n, refs: l.refs })
    if (l.value !== old.value && !old.also?.includes(l.value)) (old.also ??= []).push(l.value)
    if (!old.jlcClass && l.jlcClass) old.jlcClass = l.jlcClass
    if (!old.mpnInfo && l.mpnInfo) old.mpnInfo = l.mpnInfo
  }
  return [...m.values()]
}

export interface SysPrice { bom: BomPrice; /** Bauteile für alle Geräte */ parts: number; /** Rüstgebühr für Extended-Teile, je Platine */ fee: number; pcbs: { name: string; need: number; order: number; usd: number; note: string }[]; pcb: number }
export function priceSystem(items: SysItem[], lines: SysBomLine[], devices: number, lookup: (code: string) => PriceSource | undefined): SysPrice {
  const n = Math.max(1, Math.round(devices) || 1), bom = priceBom(lines, n, lookup)
  const fee = items.reduce((s, it) => s + new Set(bomLines(it.board).map(l => l.lcsc).filter(c => c && lookup(c)?.jlc === 'extended')).size * JLC_PRICES.extendedFee, 0)
  const pcbs = items.map(it => { const need = n * it.ids.length, order = Math.max(PCB_MIN, need), p = boardPrice(it.board, order); return { name: it.name, need, order, usd: p.usd, note: p.note } })
  return { bom, parts: bom.order, fee, pcbs, pcb: pcbs.reduce((s, p) => s + p.usd, 0) }
}

/** Strichpunkt und Anführungszeichen wie bei der Teileliste des Gehäuses: So öffnet Excel die Tabelle richtig */
const csv = (rows: (string | number)[][]) => rows.map(r => r.map(c => `"${csvText(String(c)).replace(/"/g, '""')}"`).join(';')).join('\r\n') + '\r\n'
const de = (v: number) => String(+v.toFixed(3)).replace('.', ',')
/** Tabelle zum Ansehen und Einkaufen: je Teil die Anzahl für ein Gerät und für alle, darunter Platinen und Kabel */
export function systemBomCsv(lines: SysBomLine[], items: SysItem[], devices: number, cables: { c: Cable; name: string; wires: number }[] = []): string {
  return csv([['Wert', 'Bauform', 'LCSC', 'Hersteller-Teilenummer', 'Stück je Gerät', `Stück für ${devices} ${devices === 1 ? 'Gerät' : 'Geräte'}`, ...items.map(i => i.ids.length > 1 ? `${i.name} (${i.ids.length}-mal)` : i.name)],
    ...lines.map(l => [[l.value, ...(l.also ?? [])].join(' / '), l.footprint, l.lcsc, l.mpn ?? l.mpnInfo ?? '', l.count, l.count * devices, ...items.map(i => l.per.find(p => p.name === i.name)?.refs.join(' ') ?? '')]),
    ...items.map(i => [`Leiterplatte ${i.name}`, '', '', '', i.ids.length, i.ids.length * devices, ...items.map(() => '')]),
    ...cables.map(k => [`Kabel ${k.name}`, `${k.wires} ${k.wires === 1 ? 'Ader' : 'Adern'} ${k.c.area > 0 ? `${de(k.c.area)} mm²` : 'ohne Querschnitt'}, ${k.c.len > 0 ? `${de(k.c.len)} mm` : 'Länge fehlt'}`, '', '', 1, devices, ...items.map(() => '')])])
}
