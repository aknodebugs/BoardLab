// Bauteilart für beide Schaltungssimulationen (sim/translate.ts für den Prüfstand, circuit/build.ts für Firmware, Inbetriebnahme und Prüfungen):
// Widerstand, Kondensator, Spule, Ferrit, Sicherung, Schalter, Brücke, Schutzbauteil. Eine Stelle, damit beide dieselben Teile rechnen.
// Die Kennung ist nur ein Hinweis: RS1, CIN1 oder FU1 sind Widerstand, Kondensator und Sicherung, wenn Wert oder Gehäuse dazu passen.
import type { Footprint } from '../model'
import type { PkgInfo, PkgKind } from '../packages'
import type { SimPart } from '../sim/translate'
import { parseOhm, readValue } from './values'

export type Passive = 'R' | 'C' | 'L' | 'FB' | 'F'
export const refPrefix = (ref: string) => (ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
type Pad = SimPart['pads'][number]
const inOrder = (p: SimPart) => [...p.pads].sort((x, y) => x.num.localeCompare(y.num, undefined, { numeric: true }))

/** Zweipol: zwei Anschlüsse, oder mehrere an genau zwei Netzen (Messwiderstand mit vier Lötflächen). Zuerst der mit der kleinsten Nummer. */
export function twoEnds(p: SimPart): [Pad, Pad] | undefined {
  const l = inOrder(p)
  if (l.length === 2) return [l[0], l[1]]
  return l.length > 2 && l.every(q => q.net) && new Set(l.map(q => q.net)).size === 2 ? [l[0], l.find(q => q.net !== l[0].net)!] : undefined
}

const BY_KIND: Partial<Record<PkgKind, Passive>> = { chipR: 'R', chipC: 'C', elecSMD: 'C', elecTHT: 'C', tantal: 'C', chipL: 'L', chipF: 'F', fuseTHT: 'F' }
/** Kennungen mit R, C, L oder F am Anfang, die etwas anderes heißen (Relais, Stecker, Diode, LED, Temperaturfühler …) */
const OTHER = /^(RT|RV|RY|RLY|REL(AY|AIS)?|RST|RESET|RJ|RGB|RX|CN|CON\w*|CR|CARD|LED|LD|LS|LCD|LOGO|FID|FAN|FL(ASH)?)$/
/** Wert mit ausgeschriebener Einheit: Er allein nennt die Bauteilart */
const F_UNIT = /\d\s*[pnuµμ]F/i, H_UNIT = /\d\s*[nuµμm]H(?![A-Za-z])/

/** Passives Bauteil, das nicht R, C, L, FB oder F heißen muss; undefined = keines (oder nicht zu erkennen) */
export function passiveOf(p: SimPart): Passive | undefined {
  const pre = refPrefix(p.ref)
  if (pre === 'R' || pre === 'RES') return 'R'
  if (pre === 'C' || pre === 'L' || pre === 'FB' || pre === 'F') return pre
  if (/^(FU|FUSE|FS)$/.test(pre)) return 'F'
  // Unter diesen Kennungen steht nie ein passives Bauteil; Steckbrücken und Netzverbinder haben eigene Regeln
  if (p.seed || !twoEnds(p) || /^(J|P|X|CN|USB|BT|BAT|U|IC|Q|T|VT|D|ZD|VD|DZ|TVS|TP|H|MH|FID|LOGO|G|MK|K|SW|S|JP|SJ|SB|NT|Y|XTAL|QZ)$/.test(pre)) return undefined
  const has = (unit: 'Ω' | 'F' | 'H') => readValue(p.value, unit).value, kind = p.kind ? BY_KIND[p.kind] : undefined
  if (F_UNIT.test(p.value) && has('F')) return 'C'
  if (H_UNIT.test(p.value) && has('H')) return 'L'
  const ohm = has('Ω')
  if (/^(FL|LB|BEAD)$/.test(pre) && (ohm || kind === 'L')) return 'FB'
  if (OTHER.test(pre)) return undefined
  if (/^R/.test(pre) && ohm && !ohm.hz && kind !== 'C' && kind !== 'L') return 'R'
  if (/^(C|EC$|TC$)/.test(pre) && has('F') && (!kind || kind === 'C')) return 'C'
  if (kind === 'R') return ohm ? 'R' : undefined
  if (kind === 'C') return has('F') ? 'C' : undefined
  if (kind === 'L') return has('H') ? 'L' : ohm ? 'FB' : undefined
  return kind
}

/** Vier getrennte Widerstände im Gehäuse (Chip-Array mit 8 Anschlüssen, Pin 1 gegenüber 8 usw.): Paare nach der Lage der Pads. */
export function arrayPairs(pads: Footprint['pads'], pk: Pick<PkgInfo, 'kind' | 'style'>): [Footprint['pads'][number], Footprint['pads'][number]][] | undefined {
  if (pads.length !== 8 || pads.some(p => p.type !== 'smd') || !/^chip/.test(pk.kind) && pk.style !== 'array') return undefined
  const by = [1, 2, 3, 4, 5, 6, 7, 8].map(n => pads.find(p => p.num === String(n)))
  if (by.some(p => !p)) return undefined
  const d = (a: number, b: number) => Math.hypot(by[a]!.local.x - by[b]!.local.x, by[a]!.local.y - by[b]!.local.y)
  for (const k of [0, 1, 2, 3]) if (![4, 5, 6, 7].every(j => d(k, 7 - k) <= d(k, j) + 1e-6)) return undefined
  return [0, 1, 2, 3].map(k => [by[k]!, by[7 - k]!])
}

/** Gleichstromwiderstand aus einem eigenen Datenfeld („DC Resistance (DCR)") oder als „DCR=0.03R" im Text. */
export function partDcr(f: { props?: Record<string, string> }): number | undefined {
  for (const [k, v] of Object.entries(f.props ?? {})) {
    if (/\bDCR\b|^DC RESISTANCE/i.test(k)) { const r = parseOhm(v); if (r !== undefined) return r }
    const m = /\bDCR\s*[=:]?\s*(?:max\.?\s*)?([\d.,]+\s*(?:[mu]?\s*(?:R|Ω|ohms?)))/i.exec(v) ?? /([\d.,]+\s*[mu]?\s*(?:Ω|ohms?))\s*DCR\b/i.exec(v)
    if (m) { const r = parseOhm(m[1]); if (r !== undefined) return r }
  }
  return undefined
}
/** Gleichstromwiderstand, wenn keiner genannt ist: Sicherung und Ferrit (geschätzt) */
export const R_FUSE = 0.05, R_FERRITE = 0.1

// ---------------------------------------------------------------- Taster und Schalter
/** Taster/Schalter mit einem Kontakt (a–b) oder Umschalter: Stellung 1 verbindet com mit a, Stellung 2 com mit b */
export type SwitchPart = { type: 'taster' | 'schalter'; a: Pad; b: Pad } | { type: 'umschalter'; com: Pad; a: Pad; b: Pad; /** Annahme über die Belegung */ how?: string }
const SW_TEXT = /(?:^|[:_ -])(SW|KEY|SWITCH|BUTTON|TACT\w*|TASTER|SCHALTER)(?=[-_ \d]|$)|TS-?1\d{3}|MSK-?12/i
const SLIDE = /SLIDE|SPDT|DPDT|TOGGLE|SCHIEBE|KIPP|UMSCHALT|MSK-?12|\bSS-?12|\bSK-?12|MK-?1\dC/i
export const isSwitchPart = (p: SimPart) => p.kind === 'switch' || !p.seed && /^(SW|S|SWITCH|BTN|TAST|TASTER|KEY)$/.test(refPrefix(p.ref))
  || !p.kind && !p.seed && !/^(J|P|X|CN|CON|U|IC|Q|D)$/.test(refPrefix(p.ref)) && SW_TEXT.test(`${p.value} ${p.lib ?? ''}`)
/** Kein Drücken, sondern Umlegen: Schiebe-, Kipp- und Drehschalter */
export const isLatching = (p: SimPart) => /^(slide|toggle|rotary|dipSwitch)$/.test(p.style ?? '') || SLIDE.test(`${p.value} ${p.lib ?? ''}`)
export function switchOf(p: SimPart): SwitchPart | undefined {
  if (!isSwitchPart(p)) return undefined
  const role = (q: Pad) => (p.roles?.[q.num] ?? '').toUpperCase(), l = inOrder(p), latch = isLatching(p)
  const com = l.filter(q => /^(COM|C|COMMON)$/.test(role(q))), rest = l.filter(q => /^(A|B|NO|NC|1|2|L1|L2)$/.test(role(q)))
  if (com.length === 1 && rest.length === 2 && l.length === 3) return { type: 'umschalter', com: com[0], a: rest[0], b: rest[1] }
  // Einpoliger Umschalter ohne Pinnamen: Anschlüsse 1–3 in einer Reihe, der mittlere ist der gemeinsame; alles Weitere sind Befestigungen am Gehäuse
  const n = (k: string) => l.find(q => q.num === k), more = l.filter(q => !/^[123]$/.test(q.num))
  if (latch && n('1') && n('2') && n('3') && new Set(more.map(q => q.num)).size <= 2 && new Set(more.map(q => q.net)).size <= 1 && (n('2')!.net !== n('1')!.net && n('2')!.net !== n('3')!.net))
    return { type: 'umschalter', com: n('2')!, a: n('1')!, b: n('3')!, how: 'geschätzt: Der mittlere Anschluss (2) ist der gemeinsame; Stellung 1 verbindet ihn mit Anschluss 1, Stellung 2 mit Anschluss 3' }
  const nets = [...new Set(l.map(q => q.net).filter(Boolean))]
  if (nets.length !== 2) return undefined
  return { type: latch ? 'schalter' : 'taster', a: l.find(q => q.net === nets[0])!, b: l.find(q => q.net === nets[1])! }
}

// ---------------------------------------------------------------- Brücken
/**
 * Lötbrücke, Steckbrücke oder Netzverbinder. join = verbundene Pads (Zustand steht im Bibliotheksnamen: „SolderJumper-3_Bridged12_Open",
 * „NetTie-2"), open = laut Bibliothek offen, beides leer = Zustand unbekannt.
 */
export function jumperOf(p: Pick<SimPart, 'ref' | 'value' | 'lib' | 'kind'> & { pads: { num: string }[] }): { join?: string[]; open?: boolean; why: string } | undefined {
  const lib = p.lib ?? '', prefix = refPrefix(p.ref), t = `${lib} ${p.value}`, nums = [...new Set(p.pads.map(q => q.num))]
  if (p.kind === 'switch') return undefined
  if (/NET[-_ ]?TIE|\bNT\d*$/i.test(lib) || prefix === 'NT') return { join: nums, why: 'Netzverbinder: die Netze sind auf der Platine fest verbunden' }
  // BR mit vier Anschlüssen ist ein Brückengleichrichter
  if (nums.length > 4 || !/^(JP|SJ|SB|JMP|LB)$/.test(prefix) && !(prefix === 'BR' && nums.length === 2) && !/SOLDER[-_ ]?(JUMPER|BRIDGE)|L(Ö|OE)TBR/i.test(t)) return undefined
  const b = /BRIDGED(\d*)/i.exec(lib)
  if (b) return { join: b[1] ? [...b[1]] : nums, why: 'Lötbrücke, laut Bauform ab Werk geschlossen' }
  if (/SOLDER[-_ ]?JUMPER.*OPEN/i.test(lib)) return { open: true, why: 'Lötbrücke, laut Bauform ab Werk offen' }
  return { why: '' }
}

// ---------------------------------------------------------------- Schutzbauteile
/** ESD-Schutzdioden mit mehreren Leitungen im Gehäuse (Baureihen von TI, ST, NXP, onsemi, Semtech, Littelfuse, Amazing): im Betrieb gesperrt, ohne eigene Funktion */
const ESD_ARRAY = /(?<![A-Z0-9])(TPD\d{1,2}E\d|TPD4S0(09|10)|USBLC\d|HDMIULC|DVIULC|ESDA|ESD\d|PESD|PUSBM?\d|PRTR5V|IP42\d\d|NUP\d{4}|NSPM?\d{4}|P?SM712|CDSOT|SRV05|SRDA|SP05\d|SP30\d\d|SP1003|R?CLAMP\d|UCLAMP|LESD|LC03|AZC\d{3}|AZ1\d{3}|USB6B\d|CM1213|D5V0|DT1042|TVS\d{4})/i
/** ESD-Schutzarray an der Typnummer. Nur Wert, Bestellname und Bauform zählen: „mit ESD-Schutz“ steht in der Beschreibung vieler anderer Bausteine. */
export const isEsdArray = (p: { value: string; lib?: string; props?: Record<string, string> }) => ESD_ARRAY.test(p.value) || ESD_ARRAY.test(p.props?.LibRef ?? '')
