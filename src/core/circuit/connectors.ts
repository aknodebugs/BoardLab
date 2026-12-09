// Steckverbinder als Schnittstelle lesen: Art des Steckers (USB-C, USB, Stiftleiste, Klemme, Batterie) und
// Rolle jedes Pins (VBUS, CC1, D+, GND …) aus Pad-Namen, Netznamen und der Standardbelegung.
// Die Rollen dienen der Beschriftung im Messen-Tab und den Vorgaben für Quelle/Last – simuliert wird weiter je Netz bzw. je Pin.
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import { railVoltage } from '../parts/resolve'

export type ConnType = 'usb-c' | 'usb' | 'header' | 'terminal' | 'battery' | 'other'
export type PinRole = 'gnd' | 'shield' | 'vbus' | 'cc1' | 'cc2' | 'dp' | 'dn' | 'sbu1' | 'sbu2' | 'sstx' | 'ssrx' | 'id' | 'power' | 'bat' | 'signal' | 'nc'

export interface ConnPin {
  key: string            // "REF.PAD"
  ref: string; pad: string
  net: string            // '' = nicht angeschlossen
  gnd: boolean
  role: PinRole
  label: string          // Klartext: „VBUS", „CC1", „D+", „Versorgung 12 V" …
  how: 'pad' | 'net' | 'std' | 'type' | ''   // woher die Rolle kommt: Pad-Name, Netzname, Standardbelegung, Steckerart
  detail?: string        // z. B. „Rd 5,1 kΩ (R1) gegen GND" oder „über F1 an VBUS_5V"
  via?: string           // benanntes Netz hinter einem Längsglied (Sicherung, Ferrit …), z. B. „VBUS_5V"
}
export interface ConnInfo {
  ref: string; value: string
  type: ConnType
  title: string          // „USB-C-Buchse", „Stiftleiste 1×6" …
  pins: ConnPin[]
  notes: string[]        // Hinweise zur Schnittstelle (fehlendes Rd …)
  /** bekannte Nennspannung einer Batterie (aus Wert/Bibliothek), mit Begründung */
  battery?: { v: number; why: string }
}

const de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
/** Automatisch vergebene Netznamen ($1N162, Net-(R1-Pad1), N$3 …) sagen nichts über die Funktion. */
export const autoNet = (n: string) => !n || /^\$|^Net-|^N\$|^unconnected|^~/i.test(n)

/** USB-C-Pinbelegung der Buchse (USB Type-C Spec, Receptacle Pin Assignments): Nummer → Rolle je Seite A/B. */
function usbcRole(side: 'A' | 'B', n: number): { role: PinRole; label: string } | undefined {
  if (n === 1 || n === 12) return { role: 'gnd', label: 'GND' }
  if (n === 4 || n === 9) return { role: 'vbus', label: 'VBUS' }
  if (n === 5) return side === 'A' ? { role: 'cc1', label: 'CC1' } : { role: 'cc2', label: 'CC2' }
  if (n === 6) return { role: 'dp', label: 'D+' }
  if (n === 7) return { role: 'dn', label: 'D−' }
  if (n === 8) return side === 'A' ? { role: 'sbu1', label: 'SBU1' } : { role: 'sbu2', label: 'SBU2' }
  if (n === 2 || n === 3) return { role: 'sstx', label: `TX${side === 'A' ? 1 : 2}${n === 2 ? '+' : '−'}` }
  if (n === 10 || n === 11) return { role: 'ssrx', label: `RX${side === 'A' ? 2 : 1}${n === 11 ? '+' : '−'}` }
  return undefined
}

/** Rolle aus dem Netznamen (unabhängig von der Steckerart). */
function netRole(net: string, usb: boolean): { role: PinRole; label: string } | undefined {
  const s = net.replace(/^\//, '').toUpperCase()
  if (/(^|[_\-.])(VBUS|VUSB)([_\-.]|\d|$)|^USB_?5V|^USB_?VBUS/.test(s)) return { role: 'vbus', label: 'VBUS' }
  if (/(^|[_\-.])(VBAT|BAT\+?|BATT\+?|VBATT)([_\-.]|$)/.test(s)) return { role: 'bat', label: 'Batterie +' }
  if (!usb) return undefined
  if (/(^|[_\-.])CC1$/.test(s)) return { role: 'cc1', label: 'CC1' }
  if (/(^|[_\-.])CC2$/.test(s)) return { role: 'cc2', label: 'CC2' }
  if (/(^|[_\-.])SBU1$/.test(s)) return { role: 'sbu1', label: 'SBU1' }
  if (/(^|[_\-.])SBU2$/.test(s)) return { role: 'sbu2', label: 'SBU2' }
  if (/(^|[_\-.])(D\+|DP|D_P|DPLUS)$|USB_?D?P$|USB_?D\+$/.test(s)) return { role: 'dp', label: 'D+' }
  if (/(^|[_\-.])(D-|DN|DM|D_N|DMINUS)$|USB_?D?[NM]$|USB_?D-$/.test(s)) return { role: 'dn', label: 'D−' }
  return undefined
}

/** Steckerart aus Gehäuseart, Referenz, Wert und Bibliothek. */
function connType(f: Footprint, pk: PkgInfo): ConnType {
  const txt = `${f.value} ${f.lib}`.toUpperCase()
  const ab = f.pads.some(p => /^[AB]\d{1,2}([AB]\d{1,2})?$/i.test(p.num))
  if ((pk.kind === 'usb' || /USB/.test(txt)) && (/TYPE-?C|USB-?C|USB_C|\bC-?TYPE/.test(txt) || ab)) return 'usb-c'
  if (pk.kind === 'usb' || /USB/.test(txt)) return 'usb'
  if (pk.kind === 'battery' || /^BT/i.test(f.ref) || /BATT|BATTERY|CR\d{4}|18650|LIPO|LI-?ION|AKKU/.test(txt)) return 'battery'
  if (pk.kind === 'terminal' || /TERMINAL|KLEMM|SCREW|KF\d{3}|DG\d{3}|WAGO/.test(txt)) return 'terminal'
  if (pk.kind === 'header' || pk.kind === 'socket' || /HDR|HEADER|PINHEADER|PIN_?HEADER|2\.54|1\.27/.test(txt)) return 'header'
  return 'other'
}

/** Nennspannung einer Batterie aus der Bezeichnung (nur eindeutige Zellchemien). */
function batteryVoltage(f: Footprint): { v: number; why: string } | undefined {
  const txt = `${f.value} ${f.lib}`.toUpperCase()
  // IEC 60086-1: Lithium-Primärzelle System C (CR…) Nennspannung 3,0 V
  if (/\bCR\d{4}\b|CR\d{4}/.test(txt)) return { v: 3, why: 'Knopfzelle CR…: Nennspannung 3,0 V (IEC 60086-1, System C)' }
  if (/18650|21700|LIPO|LI-?ION|LI-?PO/.test(txt)) return { v: 3.7, why: 'Li-Ionen-Zelle: 3,7 V Nennspannung (geschätzt, je nach Zelle 3,6–3,7 V; voll 4,2 V)' }
  return undefined
}

/**
 * Pins aller Steckverbinder mit Rolle beschreiben.
 * ohm: Widerstandswert aus dem Bauteilwert lesen (für die Rd-Erkennung an CC).
 */
export function describeConnectors(board: Board, list: { f: Footprint; pk: PkgInfo }[], isGnd: (net: number) => boolean, ohm: (v: string) => number | undefined): ConnInfo[] {
  // Pads je Netz (für Rd-Suche und „über F1 an …")
  const byNet = new Map<number, { f: Footprint; num: string }[]>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net) { const l = byNet.get(p.net) ?? []; l.push({ f, num: p.num }); byNet.set(p.net, l) }
  const two = (f: Footprint) => { const ps = f.pads.filter(p => p.type !== 'np_thru'); return ps.length === 2 ? ps : undefined }
  const prefixOf = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
  /** Rd gegen GND an einem Netz (5,1 kΩ ±20 % nach USB Type-C Spec 4.11.1) */
  const rdAt = (net: number): { ref: string; ohm: number } | undefined => {
    for (const { f } of byNet.get(net) ?? []) {
      const ps = two(f)
      if (!ps || prefixOf(f) !== 'R') continue
      const other = ps.find(p => p.net !== net)
      const r = ohm(f.value)
      if (other && isGnd(other.net) && r !== undefined && r >= 5100 * 0.8 && r <= 5100 * 1.2) return { ref: f.ref, ohm: r }
    }
    return undefined
  }
  /**
   * Bei automatisch benannten Netzen: über ein Längsglied (Sicherung, Ferrit, Drossel, Widerstand bis 1 kΩ, Diode) erreichtes
   * benanntes Netz – Schutzdioden gegen Masse zählen nicht. Sonst der erste Baustein (U, IC, Q) am Netz.
   */
  const ORDER = ['F', 'FB', 'L', 'R', 'D']
  const hop = (net: number, self: Footprint): { text: string; via?: string } | undefined => {
    const cands = (byNet.get(net) ?? []).filter(x => x.f !== self && two(x.f) && ORDER.includes(prefixOf(x.f))).sort((a, b) => ORDER.indexOf(prefixOf(a.f)) - ORDER.indexOf(prefixOf(b.f)))
    for (const { f } of cands) {
      const pre = prefixOf(f), other = two(f)!.find(p => p.net !== net)
      if (!other?.net || isGnd(other.net)) continue
      const name = board.nets[other.net]
      if (autoNet(name)) continue
      if (pre === 'R') { const r = ohm(f.value); if (r === undefined || r > 1000) continue }
      return { text: `über ${f.ref} (${f.value}) an ${name}`, via: name }
    }
    const icAt = (n: number) => (byNet.get(n) ?? []).find(x => x.f !== self && /^(U|IC|Q|T)$/.test(prefixOf(x.f)))
    const ic = icAt(net)
    if (ic) return { text: `an ${ic.f.ref}.${ic.num} (${ic.f.value})` }
    for (const { f } of cands) {
      const other = two(f)!.find(p => p.net !== net)
      const ic2 = other?.net && !isGnd(other.net) ? icAt(other.net) : undefined
      if (ic2) return { text: `über ${f.ref} (${f.value}) an ${ic2.f.ref}.${ic2.num} (${ic2.f.value})` }
    }
    return undefined
  }

  const out: ConnInfo[] = []
  for (const { f, pk } of list) {
    const type = connType(f, pk)
    const pads = f.pads.filter(p => p.type !== 'np_thru')
    const sig = pads.filter(p => !/^(S|SH|EH|MH|M|MP|SHIELD|0)\d*$/i.test(p.num)).sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
    const pins: ConnPin[] = []
    const numeric = sig.length > 0 && sig.every(p => /^\d+$/.test(p.num))
    const txt = `${f.value} ${f.lib}`.toUpperCase()
    // USB 2.0 Standardbelegung bei durchnummerierten Pads: USB-A/B 1 VBUS, 2 D−, 3 D+, 4 GND; Micro/Mini-B 1 VBUS, 2 D−, 3 D+, 4 ID, 5 GND
    const usbStd = type === 'usb' && numeric ? (/MICRO|MINI/.test(txt) && sig.length === 5 ? ['vbus', 'dn', 'dp', 'id', 'gnd'] : sig.length === 4 ? ['vbus', 'dn', 'dp', 'gnd'] : undefined) : undefined
    const STD_LABEL: Record<string, string> = { vbus: 'VBUS', dn: 'D−', dp: 'D+', id: 'ID', gnd: 'GND' }
    for (const p of [...pads].sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))) {
      const net = p.net ? board.nets[p.net] : ''
      const g = !!p.net && isGnd(p.net)
      let r: { role: PinRole; label: string } | undefined, how: ConnPin['how'] = ''
      if (type === 'usb-c') {
        const toks = p.num.toUpperCase().match(/[AB]\d{1,2}/g) ?? []
        const rs = toks.map(t => usbcRole(t[0] as 'A' | 'B', +t.slice(1))).filter(Boolean) as { role: PinRole; label: string }[]
        if (rs.length && rs.every(x => x.role === rs[0].role)) {
          r = rs[0]; how = 'pad'
        } else if (!toks.length && g) { r = { role: 'shield', label: 'Schirm (GND)' }; how = 'pad' }
      }
      if (!r && usbStd) {
        const k = sig.findIndex(q => q === p)
        if (k >= 0) { r = { role: usbStd[k] as PinRole, label: STD_LABEL[usbStd[k]] }; how = 'std' }
        else if (g) { r = { role: 'shield', label: 'Schirm (GND)' }; how = 'pad' }
      }
      // nicht angeschlossene Pads behalten ihre Funktion als Beschriftung
      if (!p.net) r = { role: 'nc', label: r ? `${r.label} (nicht angeschlossen)` : 'nicht angeschlossen' }
      if (!r && g) { r = { role: 'gnd', label: 'GND' }; how = 'net' }
      if (!r) { const nr = netRole(net, type === 'usb' || type === 'usb-c'); if (nr) { r = nr; how = 'net' } }
      if (!r && type === 'battery') { r = { role: 'bat', label: 'Batterie +' }; how = 'type' }
      if (!r) {
        const v = railVoltage(net)
        if (v !== undefined && v > 0) { r = { role: 'power', label: `Versorgung ${de(v)} V` }; how = 'net' }
        else { r = { role: 'signal', label: autoNet(net) ? 'Signal' : net }; how = autoNet(net) ? '' : 'net' }
      }
      const pin: ConnPin = { key: `${f.ref}.${p.num}`, ref: f.ref, pad: p.num, net, gnd: g, role: r.role, label: r.label, how }
      if (p.net && !g) {
        if (r.role === 'cc1' || r.role === 'cc2') {
          const rd = rdAt(p.net)
          pin.detail = rd ? `Rd ${de(rd.ohm / 1000)} kΩ (${rd.ref}) gegen GND – meldet eine Senke an, die Quelle schaltet VBUS ein` : 'kein Rd (5,1 kΩ gegen GND) gefunden'
        } else if (autoNet(net)) {
          const h = hop(p.net, f)
          if (h) { pin.detail = h.text; pin.via = h.via }
          // Versorgungseingang hinter einer Sicherung o. Ä.: Rolle aus dem Namen dahinter
          if (h?.via && pin.role === 'signal') {
            const v = railVoltage(h.via)
            if (v !== undefined && v > 0) { pin.role = 'power'; pin.label = `Versorgung ${de(v)} V`; pin.how = 'net' }
            else if (/PWR|POWER|VIN|VCC|VDD|SUPPLY|VBAT|BAT|VBUS/i.test(h.via)) { pin.role = 'power'; pin.label = 'Versorgung'; pin.how = 'net'; pin.detail += ' – Spannung unbekannt, bei Bedarf als Quelle eintragen' }
          }
        }
      }
      pins.push(pin)
    }
    const notes: string[] = []
    if (type === 'usb-c') {
      const cc = pins.filter(p => (p.role === 'cc1' || p.role === 'cc2'))
      const noRd = cc.filter(p => p.detail?.startsWith('kein'))
      if (!cc.length) notes.push('Keine CC-Pins angeschlossen: Eine USB-C-Quelle (Netzteil, Laptop) schaltet VBUS nur ein, wenn sie an CC1 oder CC2 ein Rd von 5,1 kΩ gegen GND sieht (USB Type-C Spec 4.11.1). Nur Adapterkabel USB-A auf USB-C liefern immer 5 V.')
      else if (noRd.length) notes.push(`${noRd.map(p => p.label).join(' und ')} ohne Rd 5,1 kΩ gegen GND (USB Type-C Spec 4.11.1, ±20 %): Eine USB-C-Quelle erkennt die Senke dann nicht und schaltet VBUS nicht ein.`)
      const ccNets = new Set(cc.map(p => p.net))
      if (cc.length >= 2 && ccNets.size === 1) notes.push('CC1 und CC2 liegen auf demselben Netz. Nach USB Type-C Spec braucht jede CC-Leitung ihr eigenes Rd; mit gemeinsamem Rd erkennen manche Quellen die Senke an E-Marker-Kabeln falsch (bekanntes Beispiel: Raspberry Pi 4, erste Revision).')
      if (!pins.some(p => p.role === 'vbus' && p.net)) notes.push('VBUS ist nicht angeschlossen.')
    }
    const counts = numeric ? `${sig.length} Pins` : `${pads.filter(p => p.net).length} von ${pads.length} Pads belegt`
    const title = type === 'usb-c' ? 'USB-C-Buchse' : type === 'usb' ? 'USB-Buchse' : type === 'battery' ? 'Batterie' : type === 'terminal' ? `Klemme ${sig.length}-polig` : type === 'header' ? `Stift-/Buchsenleiste ${sig.length}-polig` : `Steckverbinder ${sig.length}-polig`
    out.push({ ref: f.ref, value: f.value, type, title: `${title} · ${counts}`, pins, notes, battery: type === 'battery' ? batteryVoltage(f) : undefined })
  }
  return out
}
