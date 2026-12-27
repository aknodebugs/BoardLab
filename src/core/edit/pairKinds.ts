// Differenzpaare am Namen erkennen: welche zwei Namen gehören zusammen, welche Schnittstelle ist es, welche Zielimpedanz gilt,
// und zählen Länge und Impedanz auf der Platine überhaupt. Nur Namen, keine Platine – für Netze und Pins gleich.
import { netLeaf } from '../netNames'

export type PairKindId = 'usb2' | 'usb3' | 'ethernet' | 'hdmi' | 'pcie' | 'mipi' | 'lvds' | 'sata' | 'can' | 'rs485' | 'serial'
export interface PairKind {
  id: PairKindId; label: string
  /** Zielimpedanz in Ω und Toleranz; alt: zweiter üblicher Wert */
  ohm: number; tol: number; alt?: number
  trust: 'norm' | 'richtwert'; source: string
  /** langsamer Bus: Länge und Impedanz sind auf der Platine unkritisch */
  slow?: true
}
const RW = 'Richtwert; das Datenblatt des Bausteins geht vor'
export const PAIR_KINDS: Record<PairKindId, PairKind> = {
  usb2: { id: 'usb2', label: 'USB 2.0', ohm: 90, tol: 0.15, trust: 'norm', source: 'USB 2.0: 90 Ω ± 15 %' },
  usb3: { id: 'usb3', label: 'USB 3', ohm: 90, tol: 0.15, trust: 'richtwert', source: `USB 3 (SSTX/SSRX): üblich 90 Ω, ${RW}` },
  ethernet: { id: 'ethernet', label: 'Ethernet', ohm: 100, tol: 0.1, trust: 'richtwert', source: `Ethernet 10/100/1000BASE-T: üblich 100 Ω, ${RW}` },
  hdmi: { id: 'hdmi', label: 'HDMI/TMDS', ohm: 100, tol: 0.15, trust: 'richtwert', source: `HDMI/TMDS: üblich 100 Ω, ${RW}` },
  pcie: { id: 'pcie', label: 'PCI Express', ohm: 85, alt: 100, tol: 0.15, trust: 'richtwert', source: `PCI Express: üblich 85 oder 100 Ω, ${RW}` },
  mipi: { id: 'mipi', label: 'MIPI CSI/DSI', ohm: 100, tol: 0.15, trust: 'richtwert', source: `MIPI CSI/DSI: üblich 100 Ω, ${RW}` },
  lvds: { id: 'lvds', label: 'LVDS', ohm: 100, tol: 0.15, trust: 'richtwert', source: `LVDS: üblich 100 Ω, ${RW}` },
  sata: { id: 'sata', label: 'SATA', ohm: 100, tol: 0.15, trust: 'richtwert', source: `SATA: üblich 100 Ω, ${RW}` },
  can: { id: 'can', label: 'CAN', ohm: 120, tol: 0.15, trust: 'richtwert', source: 'CAN: 120 Ω gelten für das Kabel, auf der Platine unkritisch', slow: true },
  rs485: { id: 'rs485', label: 'RS-485/RS-422', ohm: 120, tol: 0.15, trust: 'richtwert', source: 'RS-485/RS-422: 120 Ω gelten für das Kabel, auf der Platine unkritisch', slow: true },
  serial: { id: 'serial', label: 'TX/RX, allgemein', ohm: 100, tol: 0.15, trust: 'richtwert', source: `üblich 100 Ω, ${RW}` }
}

/** typografisches Minus und Schrägstriche vereinheitlichen */
const norm = (name: string) => netLeaf(name).replace(/[−–]/g, '-').replace(/[~{}]/g, '')

/** Schnittstelle nach dem Namen einer der beiden Leitungen; undefined = kein bekanntes Paar */
export function pairKind(name: string): PairKind | undefined {
  const n = norm(name), is = (re: RegExp) => re.test(n), K = PAIR_KINDS
  // Kürzel nur als eigenes Wort: METHOD_P ist kein ETH, SUPERPOWER_N kein PE-R, SCAN_L kein CAN
  if (is(/(?<!S)CAN\d?[_-]?[HL]$/)) return K.can
  if (is(/RS-?_?4(85|22)/)) return K.rs485
  if (is(/(^|[^A-Z]|USB|C)SS_?(TX|RX)|(?<!B)USB_?(3|SS|C_?(TX|RX))|(^|_)STDA_?SS/)) return K.usb3
  if (is(/PCIE|PCI_E(?![A-Z])|(^|[^A-Z])PE[TR][XN]?(\d{0,2}_?[PN]|_?[PN]\d{1,2})$/)) return K.pcie
  if (is(/HDMI|TMDS|(^|_)DVI/)) return K.hdmi
  if (is(/SATA/)) return K.sata
  if (is(/MIPI|(^|_)(CSI|DSI)\d?(_|$)|(CSI|DSI)\d?_?(D|CLK|CK|LANE)/)) return K.mipi
  if (is(/LVDS/)) return K.lvds
  if (is(/(^|[^A-Z])G?B?ETH(?=$|[^A-Z]|ERNET|TX|RX|TD|RD|TRD|MDI|MX)|(^|[_-])(LAN|WAN|PHY|RJ45|GBE)\d?[_-]|(^|[_-])(TRD|MDI|MX)_?[PN+-]?\d|BI_?D[A-D]|(^|[_-])(TD|RD)\d{0,2}[_-]?[+PN-]\d?$/)) return K.ethernet
  if (is(/(?<!B)USB|(^|[^A-Z])U?\d?D[_-]?[+-]$|(^|[^A-Z])D[PMN]\d?$/)) return K.usb2
  if (is(/(^|[^A-Z])(TX|RX)\d?[_-]?[+PN-]\d?$/)) return K.serial
  return undefined
}

/** Stämme, hinter denen ein bloßes P oder N die Polung nennt (TXP/TXN); sonst passte es auf zu viel (VCAP/VCAN) */
const STEM = /(TX|RX|TD|RD|TRD|MDI|MX|CLK|CK|REFCLK|BI_?D[A-D]|LANE|PER|PET)\d?$/
/** Polung eines Namens: Stamm (mit der Kanalnummer) und Vorzeichen. Mehrere Deutungen, wahrscheinlichste zuerst. */
export function polarity(name: string): { base: string; other: string; positive: boolean }[] {
  const n = norm(name), out: { base: string; other: string; positive: boolean }[] = []
  const put = (base: string, other: string, positive: boolean) => { if (!out.some(o => o.other === other)) out.push({ base, other, positive }) }
  const end = (p: string, m: string, ok: (base: string) => boolean = () => true) => {
    for (const [a, b, pos] of [[p, m, true], [m, p, false]] as const) if (n.endsWith(a)) { const base = n.slice(0, -a.length); if (ok(base)) put(base.replace(/[_\-.]+$/, '') || (/^D/.test(a) ? 'D' : ''), base + b, pos) }
  }
  // „D+" nur allein oder nach Trennzeichen, Ziffer oder USB (sonst wäre LED+ ein „D+")
  const free = (b: string) => !b || /([_\-.\d]|USB|HS|FS)$/.test(b)
  end('_DP', '_DM'); end('_DP', '_DN'); end('DP', 'DM', b => free(b) || /[A-Z]$/.test(b)); end('DP', 'DN', free)
  end('_P', '_N'); end('D+', 'D-', free); end('+', '-', b => !!b)
  // Anschluss eines Hubs: USB_DP1/USB_DM1
  const port = /^(.*?)D([PM])(\d{1,2})$/.exec(n)
  if (port && free(port[1])) put(port[1] + 'D' + port[3], `${port[1]}D${port[2] === 'P' ? 'M' : 'P'}${port[3]}`, port[2] === 'P')
  // Kanalnummer hinter der Polung: TX_P0/TX_N0, TRD+0, TXP1/TXN1
  const tail = /^(.*?)([_-]?)([PN+-])(\d{1,2})$/.exec(n)
  if (tail && (tail[2] && tail[1] || /[+-]/.test(tail[3]) && tail[1] || STEM.test(tail[1]) || /(^|[_-])D$/.test(tail[1]))) { const pos = /[P+]/.test(tail[3]), flip = { P: 'N', N: 'P', '+': '-', '-': '+' }[tail[3]]!; put(tail[1] + tail[4], tail[1] + tail[2] + flip + tail[4], pos) }
  end('H', 'L', b => /(?<!S)CAN\d?[_-]?$/.test(b))
  end('P', 'N', b => /[_\-.\d]$/.test(b) || STEM.test(b))
  // RS-485 heißt A/B – das allein sagt zu wenig, darum nur mit „485" oder „422" im Namen
  if (/4(85|22)/.test(n)) for (const [a, b] of [['A', 'B'], ['Y', 'Z']]) end(a, b, x => /(4(85|22)|[_\-. ])\d?$/.test(x))
  return out.filter(o => o.other !== n)
}

/** Namen, die wie ein Paar enden (LOAD1_P/LOAD1_N, MOTOR+/MOTOR−, LED+/LED−), aber Leistungsanschlüsse sind */
export const NO_PAIR = /LOAD|LAST|MOT|OUT\d*[_+-]?[PN]?$|LED|LAMP|BAT|SPK|SPEAK|LS\d|COIL|RELAY|RELAIS|PWR|POWER|VIN|VOUT|VBUS|HEAT|FAN|PUMP|PUMPE|SHUNT|SENSE|ISENS/i
/** Dasselbe als eigenes Wort: So ausgeschrieben ist es auch mit USB, ETH oder HDMI davor kein Signalpaar (USB_PWR+, ETH_LED−). OUT steht nicht dabei: HDMI_OUT und LVDS_OUT sind Paare. */
const POWER_WORD = /(^|[^A-Z])(LOAD|LAST|MOTOR|LEDS?|LAMP|BAT|SPK|SPEAKER|COIL|RELAY|RELAIS|PWR|POWER|VIN|VOUT|VBUS|HEAT|HEATER|FAN|PUMP|PUMPE|SHUNT|SENSE|ISENS|ISENSE)(?![A-Z])/i
/** Name, der wie ein Paar endet, aber keins sein kann */
export const noPair = (name: string): boolean => pairKind(name) ? POWER_WORD.test(norm(name)) : NO_PAIR.test(norm(name))
/** Schnittstelle eines Paars: eingetragen (auch bei Netzen ohne sprechenden Namen) oder am Namen */
export const kindOfPair = (p: { kind?: string; p: string; n: string }): PairKind | undefined => (p.kind && Object.prototype.hasOwnProperty.call(PAIR_KINDS, p.kind) ? PAIR_KINDS[p.kind as PairKindId] : undefined) ?? pairKind(p.p) ?? pairKind(p.n)
