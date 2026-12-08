// Architektur: aus den Anforderungen die Liste der Bausteine, die GPIO-Belegung und begründete Entscheidungen.
// Reine Regeln, keine Koordinaten: Bausteine verbinden sich über Netznamen (insertBlock), Steckverbinder und die
// erweiterte ESP32-Beschaltung entstehen hier als neue CircuitBlock-Objekte – BLOCKS selbst bleibt unverändert.
// Die Zahlen in den Texten kommen aus denselben Grenzen wie die Prüfung (LIMITS), damit Text und Schaltung zusammenpassen.
import { BLOCKS, type BlockNet, type CircuitBlock } from '../schematic/blocks'
import { checkRequirements, LIMITS, type Requirements } from './requirements'
import { busProtectBlock, buttonBlock, inputBlock, pickDivider, pickFuse, pickPtc, pickTvs, preampBlock, preampGain, protectBlock, PTC_MARGIN, PTC_MAX, pwrledBlock, signalBlock, signalSensitivity, smaBlock, vsenseBlock } from './extras'

export interface PlannedBlock { block: CircuitBlock; rename: Record<string, string>; why: string }
export interface Decision { topic: string; choice: string; why: string; alternatives: string[]; risks: string[] }
export interface DesignPlan {
  req: Requirements
  blocks: PlannedBlock[]
  gpio: { signal: string; pin: string; why: string }[]   // ESP32-Belegung
  decisions: Decision[]
  board: { w: number; h: number; layers: 2 | 4 }          // Startgröße (Schätzung aus Bauteilfläche)
  netCurrents: Record<string, number>                     // A je Netz (Versorgung, Lasten) → Leiterbahnbreite
  warnings: string[]
  /** Probleme, die eine Entscheidung des Nutzers brauchen (Teilmenge von warnings): Ist die Liste nicht leer, darf der
   *  Ablauf den Plan nicht als fertig behandeln, sondern legt diese Punkte dem Nutzer vor. */
  blocking: string[]
}

/** Sichere GPIOs in Vergabereihenfolge: ohne Strapping-Pins (IO0/3/45/46), ohne USB (IO19/20), ohne IO35–37 (Octal-PSRAM). */
export const SAFE_GPIO = ['IO4', 'IO5', 'IO6', 'IO7', 'IO8', 'IO9', 'IO10', 'IO11', 'IO12', 'IO13', 'IO14', 'IO15', 'IO16', 'IO17', 'IO18', 'IO21', 'IO38', 'IO39', 'IO40', 'IO41', 'IO42', 'IO1', 'IO2']

/** Alle frei verwendbaren Signal-Pins des ESP32-S3-WROOM-1 (Pinnamen aus dem KiCad-Symbol). */
const ESP_SPARE = [...SAFE_GPIO, 'IO3', 'IO35', 'IO36', 'IO37', 'IO45', 'IO46', 'IO47', 'IO48', 'RXD0', 'TXD0']
const blk = (id: string): CircuitBlock => { const b = BLOCKS.find(x => x.id === id); if (!b) throw new Error('Baustein fehlt: ' + id); return b }
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const POWER_NET = /^(GND|\+3V3|\+5V|VIN|VBUS|VBAT|VMOT)$/
const LOAD_UNFUSED = 'Die Last hängt ungesichert am Eingang – bei externen Geräten eine Sicherung vorsehen.'

// ---------- generierte Bausteine ----------

/**
 * Steckverbinder als Baustein: Klemme (5,08 mm, für Versorgung und Lasten) oder Stiftleiste (2,54 mm, Signale).
 * Pins über die Nummer – die Symbole heißen „Pin_1" …, die Footprint-Pads „1" …. Versorgungsnamen werden Versorgungssymbole,
 * der Rest Beschriftungen; beides verbindet über den Namen mit dem Rest des Schaltplans.
 */
export function connectorBlock(id: string, title: string, kind: 'terminal' | 'header', nets: string[], notes: string[] = []): CircuitBlock {
  const n = nets.length
  if (n < 1 || n > 9) throw new Error(`Steckverbinder mit ${n} Polen wird nicht unterstützt.`)
  const terminal = kind === 'terminal'
  const symbol = terminal ? `Connector:Screw_Terminal_01x0${n}` : `Connector_Generic:Conn_01x0${n}`
  const footprint = terminal ? `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${n}-5.08_1x0${n}_P5.08mm_Horizontal` : `Connector_PinHeader_2.54mm:PinHeader_1x0${n}_P2.54mm_Vertical`
  return {
    id, title,
    descr: terminal ? `Schraubklemme ${n}-polig, Raster 5,08 mm: ${nets.join(', ')}` : `Stiftleiste ${n}-polig, Raster 2,54 mm: ${nets.join(', ')}`,
    parts: [{ key: 'J', symbol, value: nets.join('/').slice(0, 40), footprint, at: [0, 0], board: [0, 0, 0] }],
    nets: nets.map((name, i): BlockNet => ({ name, kind: POWER_NET.test(name) ? 'power' : 'port', pins: [`J.${i + 1}`] })),
    notes
  }
}

/** ESP32-S3 mit zusätzlichen Anschlussnetzen für die vergebenen GPIOs (Pinname aus dem KiCad-Symbol, z. B. „IO4"). */
function esp32WithPorts(gpio: { signal: string; pin: string }[]): CircuitBlock {
  const b = blk('esp32s3')
  // Unbenutzte GPIOs bewusst offen markieren: Dann meldet die Netzliste nur noch echte Lücken, und der Nutzer kann
  // einen Pin später einfach wieder freigeben. IO0 hängt am BOOT-Taster, IO19/IO20 heißen im Symbol USB_D−/USB_D+.
  const used = new Set(gpio.map(g => g.pin))
  return {
    ...b,
    nets: [...b.nets, ...gpio.map((g): BlockNet => ({ name: g.signal, kind: 'port', pins: ['U.' + g.pin], descr: g.pin }))],
    nc: [...(b.nc ?? []), ...ESP_SPARE.filter(p => !used.has(p)).map(p => 'U.' + p)]
  }
}

/** Verpolschutz für Eingänge über 12 V: Z-Diode 10 V zwischen Source und Gate begrenzt UGS, Gate-Widerstand 47 kΩ. */
function revpolClamped(): CircuitBlock {
  const b = blk('revpol')
  return {
    ...b, id: 'revpol_z', title: b.title + ' mit Gate-Klemmung',
    descr: b.descr + ' Eine Z-Diode (10 V) begrenzt die Gate-Source-Spannung für Eingänge über 12 V.',
    parts: [
      // LCSC-Nummern geprüft gegen das JLC-Sortiment der Bibliothek: C25819 = 0603WAF4702T5E (47 kΩ, 0603),
      // C19077408 = BZT52C10 (10 V, SOD-123)
      ...b.parts.map(p => p.key === 'R' ? { ...p, value: '47k', lcsc: 'C25819' } : p),
      { key: 'D', symbol: 'Device:D_Zener', value: 'BZT52C10', footprint: 'Diode_SMD:D_SOD-123', lcsc: 'C19077408', at: [8, 4], rot: 90, board: [0, 3.8, 0] }
    ],
    nets: b.nets.map(n => n.name === 'GATE' ? { ...n, pins: [...n.pins, 'D.A'] } : n.name === 'VIN' ? { ...n, pins: [...n.pins, 'D.K'] } : n),
    notes: [...b.notes.filter(t => !/±12 V/.test(t)), 'Die Z-Diode hält UGS bei 10 V; der 47-kΩ-Widerstand begrenzt ihren Strom auf rund (UIN − 10 V) / 47 kΩ ≈ 0,3 mA bei 24 V.']
  }
}

/** DRV8833 mit nur einem Motor: Kanal B fest aus (Eingänge an Masse = Leerlauf), Ausgänge bewusst offen. */
function motorSingle(): CircuitBlock {
  const b = blk('motor')
  const nets = b.nets.filter(n => !['BIN1', 'BIN2', 'BOUT1', 'BOUT2'].includes(n.name)).map(n => n.name === 'GND' ? { ...n, pins: [...n.pins, 'U.BIN1', 'U.BIN2'] } : n)
  return { ...b, id: 'motor_1', title: b.title.replace('2 × 1,5 A', '1 × 1,5 A'), nets, nc: [...(b.nc ?? []), 'U.BOUT1', 'U.BOUT2'] }
}

/** 3,3 V aus einer Li-Ion-Zelle: AP2112K-3.3 (600 mA, rund 0,25 V Abfall) mit 10 µF an Ein- und Ausgang, EN fest an. */
function ldoLowDrop(): CircuitBlock {
  return {
    id: 'ldo3v3_lp', title: '3,3 V LDO mit kleinem Abfall (AP2112K, 600 mA)', descr: 'Längsregler für Akkubetrieb: volle 3,3 V ab etwa 3,55 V Eingang, darunter folgt der Ausgang dem Eingang.',
    parts: [
      // C51118 = AP2112K-3.3TRG1 (Diodes, SOT-25 = SOT-23-5, Pinfolge wie das Symbol): Extended-Teil, nicht im JLC-Sortiment
      { key: 'U', symbol: 'Regulator_Linear:AP2112K-3.3', value: 'AP2112K-3.3', footprint: 'Package_TO_SOT_SMD:SOT-23-5', lcsc: 'C51118', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF', footprint: 'Capacitor_SMD:C_0805_2012Metric', lcsc: 'C15850', at: [-8, 2], board: [-3.8, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF', footprint: 'Capacitor_SMD:C_0805_2012Metric', lcsc: 'C15850', at: [8, 2], board: [3.8, 0, 90] }
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['U.VIN', 'U.EN', 'C1.1'], descr: 'Eingang 2,5–6 V' },
      { name: '+3V3', kind: 'power', pins: ['U.VOUT', 'C2.1'], descr: 'Ausgang 3,3 V, 600 mA' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2'] }
    ],
    nc: ['U.NC'],
    notes: ['Beide Kondensatoren dicht an die Pins; Ruhestrom rund 55 µA.', 'EN liegt fest an VIN – zum Abschalten eigenen GPIO an EN legen.']
  }
}

// ---------- Fläche ----------

/** Belegte Fläche je Footprint (Gehäuse samt Pads, ungefähr Courtyard) in mm – für die Startgröße genügt das. */
const FP_SIZE: [RegExp, number, number][] = [
  [/ESP32-S3-WROOM-1/, 19, 26.5], [/USB_C_Receptacle/, 9.5, 8], [/SOT-223/, 8.4, 7.4], [/SOIC-16/, 7.4, 10.4], [/SOIC-8/, 7.4, 5.4],
  [/HTSSOP-16/, 7, 5.6], [/L_Cenker_CKCS5040/, 5.5, 4.5], [/D_SMA/, 6.5, 3.2], [/D_SOD-123/, 4.4, 2.2], [/SW_SPST_B3U/, 4, 3.4],
  [/Crystal_SMD_3225/, 4, 3.3], [/TSOT-23|SOT-23/, 3.6, 3.4], [/_0805_/, 3.4, 1.9], [/_0603_/, 3, 1.5]
]
export function fpArea(fp: string): number {
  const t = /MKDS-1,5-(\d)-5\.08/.exec(fp)
  if (t) return (5.08 * +t[1] + 0.6) * 10
  const h = /PinHeader_1x0(\d)_P2\.54mm/.exec(fp)
  if (h) return (2.54 * +h[1] + 0.5) * 3
  const s = FP_SIZE.find(([re]) => re.test(fp))
  return s ? s[1] * s[2] : 16
}

// ---------- Plan ----------

/** Verlust eines Längsreglers in W. */
const ldoLoss = (vin: number, i: number) => Math.max(0, vin - 3.3) * i

/** Sperrspannungen im Lastschalter (Datenblatt; in LIMITS steht nur der Strom): AO3400A UDS, Freilaufdiode SS14 URRM. */
const LOWSIDE_VDS = 30, SS14_VRRM = 40
type InputRating = { role: string; part: string; vmax: number }
/**
 * Spannungsgrenzen der Bauteile eines Bausteins, die mit einem Anschluss am Versorgungseingang hängen können (V, aus
 * LIMITS wie die Prüfung) – je Baustein alle betroffenen Bauteile, nicht nur das „Hauptbauteil". Im Lastschalter sieht
 * der AO3400A im ausgeschalteten Zustand über die Last die Eingangsspannung am Drain, und die Freilaufdiode SS14 liegt mit
 * der Kathode an V_LOAD (= Eingang): Bei eingeschaltetem Schalter sperrt sie die volle Eingangsspannung samt Spitzen.
 */
const INPUT_RATING: Record<string, InputRating[]> = {
  buck3v3: [{ role: 'Schaltregler', part: 'AP63203', vmax: LIMITS.buck3v3[1] }],
  buck5v: [{ role: 'Schaltregler', part: 'AP63205', vmax: LIMITS.buck5v[1] }],
  ldo3v3: [{ role: 'Längsregler', part: 'AMS1117', vmax: LIMITS.ams1117Max }],
  lipo: [{ role: 'Laderegler', part: 'MCP73831', vmax: LIMITS.mcp73831Max }],
  motor: [{ role: 'Motortreiber', part: 'DRV8833', vmax: LIMITS.drv8833[1] }],
  motor_1: [{ role: 'Motortreiber', part: 'DRV8833', vmax: LIMITS.drv8833[1] }],
  lowside: [{ role: 'Lastschalter', part: 'AO3400A', vmax: LOWSIDE_VDS }, { role: 'Freilaufdiode', part: 'SS14', vmax: SS14_VRRM }]
}
/** Übliche Spannungsklassen von MOSFETs und Reglern (V) – für die Empfehlung „mindestens … V". */
const VOLT_CLASS = [12, 20, 30, 40, 60, 100]
/** Aufzählung „a, b und c". */
const listDe = (a: string[]) => a.length > 1 ? a.slice(0, -1).join(', ') + ' und ' + a[a.length - 1] : a[0]
/** Bauteile an IN, deren Grenze unter der Klemmspannung vc liegt – gleiche Rolle und Grenze zusammengefasst, in Bausteinfolge. */
function overClamp(vc: number, IN: string, blocks: PlannedBlock[]): { role: string; parts: string[]; vmax: number }[] {
  const over = new Map<string, { role: string; parts: string[]; vmax: number }>()
  for (const b of blocks) {
    const rs = INPUT_RATING[b.block.id]
    if (!rs || !b.block.nets.some(n => (b.rename[n.name] ?? n.name) === IN)) continue
    for (const r of rs) {
      if (r.vmax >= vc) continue
      const key = r.role + '|' + r.vmax, g = over.get(key) ?? { role: r.role, parts: [], vmax: r.vmax }
      if (!g.parts.includes(r.part)) g.parts.push(r.part)
      over.set(key, g)
    }
  }
  return [...over.values()]
}
const ratingNames = (hit: { role: string; parts: string[]; vmax: number }[]) => hit.map(g => `${g.role} ${g.parts.join('/')}`)

/**
 * Risiko-Text zur TVS im Eingangsschutz: Bis zu ihrer Klemmspannung vc steigt die Spannung hinter ihr. Bei Verpolung
 * sperrt der Verpolschutz-MOSFET diese Spitze (bis LIMITS.revpolVds); bei richtiger Polung leitet er, und die Spitze
 * erreicht alles, was am Eingang (IN, nach dem Umbenennen) hängt. Genannt wird jedes Bauteil, dessen Grenze darunter
 * liegt, und eine Spannungsklasse über vc (10 % Reserve) als Abhilfe – oder ein Begrenzer unter der kleinsten Grenze.
 */
function inputSpikeRisk(tvs: { type: string; vbr: number; vc: number }, IN: string, blocks: PlannedBlock[]): string {
  const head = `Der AO3401A sperrt höchstens ${de(LIMITS.revpolVds)} V. Die TVS ${tvs.type} des Eingangsschutzes leitet ab etwa ${de(tvs.vbr)} V und fängt kurze Spitzen ab`
  const mos = tvs.vc > LIMITS.revpolVds, hit = overClamp(tvs.vc, IN, blocks)
  if (!mos && !hit.length) return head + '.'
  const names = ratingNames(hit)
  const where = [
    mos ? `über den ${de(LIMITS.revpolVds)} V des MOSFETs, der die Spitze bei Verpolung ganz sperren muss` : '',
    hit.length ? `über ${hit.length > 1 ? 'den Spannungsgrenzen' : 'der Spannungsgrenze'} von ${listDe(hit.map((g, i) => `${names[i]} (${de(g.vmax)} V)`))}: Bei richtiger Polung leitet der MOSFET, und die Spitze erreicht ${IN}` : ''
  ].filter(Boolean).join(', und ')
  const fix = [...(mos ? ['Verpolschutz-MOSFET'] : []), ...names]
  const rating = VOLT_CLASS.find(v => v >= tvs.vc * 1.1) ?? VOLT_CLASS[VOLT_CLASS.length - 1]
  const lowest = Math.min(...hit.map(g => g.vmax), ...(mos ? [LIMITS.revpolVds] : []))
  return `${head}; beim vollen Spitzenstrom klemmt sie aber erst bei rund ${de(tvs.vc, 0)} V. Das liegt ${where}. ` +
    `Bei harten Störungen (Bordnetz, lange Leitungen) ${listDe(fix)} durch ${fix.length > 1 ? 'Typen' : 'einen Typ'} mit mindestens ${rating} V ersetzen oder einen Überspannungsbegrenzer (Surge-Stopper) zwischen Klemme und Schaltung setzen, der die Spitzen unter ${de(lowest)} V hält.`
}

export function planDesign(req: Requirements): DesignPlan {
  const blocks: PlannedBlock[] = [], decisions: Decision[] = []
  const issues = checkRequirements(req)
  const warnings = issues.map(i => i.text)
  // Was eine Entscheidung des Nutzers braucht, steht zusätzlich hier (und bleibt in warnings, wie bisher)
  const blocking = issues.filter(i => i.blocking).map(i => i.text)
  const stop = (text: string) => { warnings.push(text); blocking.push(text) }
  /** adc = braucht einen ADC1-Pin (IO1–IO10) */
  const signals: { signal: string; why: string; adc?: boolean }[] = []
  const x = new Set(req.extras ?? [])
  let protect = false
  // Entscheidungen, deren Risiken von der Sicherung im Eingangsschutz abhängen – die wird erst nach der Strombilanz
  // ausgelegt (unten), die Texte werden dann ergänzt
  let supplyDec: Decision | undefined, loadDec: Decision | undefined
  const currents: Record<string, number> = {}
  const f = new Set(req.features)
  const { source, vMin, vMax } = req.power
  const mcu = req.mcu === 'esp32s3'
  const add = (block: CircuitBlock, why: string, rename: Record<string, string> = {}) => blocks.push({ block, rename, why })
  let motorOnIn = 0
  const i3 = mcu ? 0.5 : 0.1     // 3,3-V-Spitzenstrom: das Modul zieht beim Senden kurz bis 0,5 A (für Leitungen und Grenzen)
  const i3avg = mcu ? 0.15 : 0.1 // 3,3-V-Mittelwert: WLAN-Betrieb im Mittel rund 0,15 A (für die Wärme)
  let logicIn = 0                // Strom, den die 3,3-V-Erzeugung am Eingang zieht (Spitze)
  let chargeIn = 0               // Ladestrom, der aus dem Eingangsnetz kommt

  // ----- Eingang -----
  let IN = 'VBUS', inMin = vMin, inMax = vMax, usbData = false
  if (source === 'usb') {
    add(blk('usbc'), 'Versorgung mit 5 V über USB-C' + (mcu ? ' und Programmieranschluss des ESP32-S3' : ''))
    usbData = true
    decisions.push({
      topic: 'Versorgung', choice: 'USB-C-Buchse (VBUS 5 V) mit 5,1-kΩ-Widerständen an CC1/CC2 und ESD-Schutz USBLC6-2SC6',
      why: 'Ein USB-C-Netzteil schaltet VBUS erst ein, wenn es an CC1/CC2 je 5,1 kΩ nach Masse sieht. Ohne Power Delivery liefert es je nach Kennung 0,5–3 A bei 5 V – für Logik, LEDs und Sensoren reichlich. Dieselbe Buchse dient zum Programmieren.',
      alternatives: ['Schraubklemme mit Netzteil 12/24 V, wenn Lasten oder Motoren mehr Leistung brauchen', 'Li-Ion-Zelle mit Laderegler für mobilen Betrieb'],
      risks: ['PC-Anschlüsse liefern oft nur 0,5 A – den Gesamtstrom dagegen prüfen.', 'VBUS kann beim Einstecken kurz überschwingen; nichts Empfindliches direkt an VBUS hängen.']
    })
  } else if (source === 'dc') {
    IN = 'VIN'
    add(connectorBlock('pwr_in', 'Versorgungseingang', 'terminal', [x.has('protect') ? 'VIN_EXT' : 'VIN_RAW', 'GND'], ['Pin 1 = Plus, Pin 2 = Masse – auf dem Bestückungsdruck kennzeichnen.']), `Gleichspannungseingang ${de(vMin)}–${de(vMax)} V über Schraubklemme`)
    // Eingangsschutz zwischen Klemme und Verpolschutz; die Sicherung wird nach der Strombilanz ausgelegt (unten ersetzt)
    if (x.has('protect')) { protect = true; add(protectBlock(vMax, 0.5), 'Sicherung und TVS-Diode direkt hinter der Klemme') }
    const clamp = vMax > LIMITS.revpolVgs
    add(clamp ? revpolClamped() : blk('revpol'), 'Verpolschutz zwischen Klemme und Schaltung' + (clamp ? ' (mit Z-Diode, da über 12 V)' : ''))
    // Risiken je nach Eingangsschutz: mit TVS an der Klemme keine Aufforderung, eine zu setzen – aber ehrlich sagen, was
    // ihre Klemmspannung trifft. Das hängt von allen Bausteinen am Eingang ab und steht deshalb erst am Ende fest
    // (inputSpikeRisk); ohne TVS gleich hier der Hinweis, eine zu setzen. Ohne Eingangsschutz der Hinweis auf fehlende Sicherung.
    const noTvsRisk = `Der AO3401A sperrt höchstens ${de(LIMITS.revpolVds)} V – Eingangsspitzen darüber zerstören ihn; bei Bordnetz oder langen Leitungen eine TVS-Diode an die Klemme setzen.`
    supplyDec = {
      topic: 'Versorgung', choice: `Schraubklemme 2-polig (5,08 mm) für ${de(vMin)}–${de(vMax)} V mit Verpolschutz durch P-Kanal-MOSFET AO3401A` + (clamp ? ' und 10-V-Z-Diode am Gate' : ''),
      why: `Eine Klemme nimmt Litzen bis 1,5 mm² sicher auf. Der MOSFET leitet bei richtiger Polung voll durch (rund 50 mΩ, bei 1 A also 0,05 W), eine Schottky-Diode würde etwa 0,4 V und 0,4 W verlieren.` + (clamp ? ` Bei ${de(vMax)} V am Eingang läge sonst die volle Spannung zwischen Gate und Source – erlaubt sind ±12 V, die Z-Diode begrenzt auf 10 V.` : ''),
      alternatives: ['Hohlstecker 5,5/2,1 mm für Steckernetzteile', 'Schottky-Diode (z. B. SS34) als einfacher Verpolschutz, wenn 0,4 V Abfall nicht stören'],
      // mit Eingangsschutz kommt der Sicherungs-Hinweis erst nach dessen Auslegung (PTC eingesetzt oder nicht)
      risks: x.has('protect') && pickTvs(vMax) ? [] : [noTvsRisk, ...(x.has('protect') ? [] : ['Keine Sicherung vorgesehen – bei Fremdversorgung eine Feinsicherung oder PTC in VIN_RAW ergänzen.'])]
    }
    decisions.push(supplyDec)
    if (mcu) {
      add(blk('usbc'), 'Nur Programmier- und Datenanschluss des ESP32-S3; VBUS versorgt die Schaltung nicht (keine Rückspeisung in den PC)')
      usbData = true
      decisions.push({
        topic: 'Programmieranschluss', choice: 'USB-C-Buchse nur für Daten (USB-Serial/JTAG des ESP32-S3), VBUS bleibt von der Versorgung getrennt',
        why: 'Der ESP32-S3 programmiert und debuggt direkt über USB (IO19/IO20), ein USB-Seriell-Wandler entfällt. Getrenntes VBUS verhindert, dass das Netzteil in den PC zurückspeist.',
        alternatives: ['Stiftleiste für UART0 (TXD0/RXD0, EN, IO0) mit externem Adapter – spart die Buchse', 'VBUS über eine Diode mit VIN verbinden, wenn die Platine auch nur am USB laufen soll'],
        risks: ['Ohne Netzteil läuft die Platine am USB nicht – zum Programmieren muss die Klemme versorgt sein.']
      })
    }
  } else {
    IN = 'VBAT'; inMin = LIMITS.cell[0]; inMax = LIMITS.cell[1]
    add(blk('usbc'), 'Ladeeingang 5 V' + (mcu ? ' und Programmieranschluss' : ''))
    usbData = true
  }
  // Laderegler: bei Akkubetrieb Pflicht, sonst auf Wunsch (Zelle als Pufferspeicher)
  if (source === 'battery' || f.has('lipo')) {
    const vbus = source === 'dc' ? (vMax <= LIMITS.mcp73831Max ? 'VIN' : '') : 'VBUS'
    if (vbus) {
      add(blk('lipo'), 'Lädt die Li-Ion-Zelle mit 500 mA', vbus === 'VBUS' ? {} : { VBUS: vbus })
      add(connectorBlock('j_bat', 'Akkuanschluss', 'terminal', ['VBAT', 'GND'], ['Pin 1 = Pluspol der Zelle.']), 'Anschluss der Zelle')
      currents.VBAT = 0.5
      if (vbus === IN) chargeIn = 0.5; else currents[vbus] = 0.5
      decisions.push({
        topic: 'Akku', choice: 'Eine Li-Ion-/LiPo-Zelle (3,0–4,2 V) an einer 2-poligen Klemme, Laden mit MCP73831 (500 mA, 4,2 V Ladeschluss)',
        why: 'Der MCP73831 lädt im CC/CV-Verfahren aus 5 V und braucht nur einen Programmierwiderstand (2 kΩ → 500 mA). 500 mA passen zu Zellen ab 500 mAh (höchstens 1 C).',
        alternatives: ['TP4056 als günstigerer Lader (1 A, SOP-8 mit Wärmepad)', 'Lader mit Lastpfad (z. B. BQ24074), wenn die Schaltung während des Ladens viel Strom zieht'],
        risks: ['Die Zelle braucht einen Tiefentlade- und Kurzschlussschutz, wenn sie keinen eingebaut hat.', 'Bis zu 1 W Verlust im SOT-23 – Kupferfläche an den Pins vorsehen.', 'Während des Ladens versorgt der Lader die Schaltung mit; der Ladeschluss kann sich dadurch verzögern.']
      })
    } else stop(`Der Laderegler MCP73831 verträgt höchstens 6 V; bei ${de(vMax)} V Eingang ist er nicht eingesetzt.`)
  }
  if (source === 'battery') decisions.unshift({
    topic: 'Versorgung', choice: 'Akkubetrieb aus einer Li-Ion-Zelle, Laden über USB-C',
    why: 'Mobiler Betrieb ohne Kabel; geladen wird aus jedem USB-Netzteil. Die Schaltung läuft direkt aus der Zelle (VBAT).',
    alternatives: ['Zwei Zellen in Reihe (7,4 V) mit Abwärtsregler, wenn Motoren mehr Spannung brauchen', 'Reiner USB-Betrieb ohne Akku'],
    risks: ['Die Laufzeit hängt am Ruhestrom: WLAN-Betrieb zieht im Mittel 80–150 mA, Tiefschlaf und ein sparsamer Regler sind für lange Laufzeit nötig.']
  })
  currents[IN] = 0.5
  if (source === 'dc') currents.VIN_RAW = 0.5

  // ----- 5 V und 3,3 V -----
  const want5 = req.rails.includes(5), want3 = req.rails.includes(3.3)
  let five = ''
  if (want5) {
    if (inMax <= LIMITS.ldoDirectMax && source !== 'battery') {
      five = IN
      decisions.push({ topic: '5-V-Versorgung', choice: `5 V direkt aus ${IN}`, why: `Der Eingang liefert bereits 5 V (${de(inMin)}–${de(inMax)} V); ein eigener Regler brächte nichts.`, alternatives: ['Eigener 5-V-Regler, wenn die Spannung enger toleriert sein muss'], risks: ['Die 5 V schwanken mit dem Eingang (USB: 4,5–5,5 V).'] })
    } else if (source !== 'battery' && inMin >= LIMITS.buck5v[0] - 0.01) {
      five = '+5V'
      add(blk('buck5v'), `5 V aus ${de(inMin)}–${de(inMax)} V`, IN === 'VIN' ? {} : { VIN: IN })
      currents['+5V'] = 0.5
      decisions.push({
        topic: '5-V-Versorgung', choice: `Abwärtsregler AP63205 (5,5–32 V → 5 V, 2 A) aus ${IN}`,
        why: `Bei ${de(inMax)} V Eingang würde ein Längsregler pro Ampere ${de(inMax - 5)} W verheizen; der Schaltregler arbeitet mit rund 85–90 % Wirkungsgrad.`,
        alternatives: ['Fertiges Reglermodul (z. B. TRACO TSR 1-2450) ohne Layoutrisiko', 'Längsregler 7805 nur bei sehr kleinem Strom'],
        risks: ['Das Netz SW schaltet hart – kurz und kompakt halten, Eingangskondensator direkt an IN/GND.', 'Unter 5,5 V Eingang folgt der Ausgang dem Eingang.']
      })
    } else stop('5 V lassen sich aus diesem Eingang mit den vorhandenen Bausteinen nicht erzeugen.')
  }
  if (want3) {
    let from = IN, lo = inMin, hi = inMax
    // 5 V vorhanden und Eingang hoch: 3,3 V entweder direkt per Schaltregler oder per Längsregler aus +5 V
    const viaFive = five === '+5V' && !mcu
    if (viaFive) { from = '+5V'; lo = 5; hi = 5; currents['+5V'] = (currents['+5V'] ?? 0) + i3 }
    if (from === 'VBAT') {
      logicIn = i3
      if (i3 > LIMITS.ap2112A) warnings.push(`AP2112K: ${de(i3)} A an +3V3 liegen über seinen ${de(LIMITS.ap2112A)} A.`)
      // Aus der Zelle: Der AMS1117 bräuchte 1,1 V Abstand und brächte nie 3,3 V – hier nur ein LDO mit kleinem Abfall
      add(ldoLowDrop(), '3,3 V aus der Zelle mit kleinem Spannungsabfall', { VIN: from })
      decisions.push({
        topic: '3,3-V-Versorgung', choice: 'LDO mit kleinem Abfall AP2112K-3.3 (600 mA, SOT-23-5) direkt aus VBAT',
        why: 'Der AP2112K braucht bei 600 mA nur rund 0,25 V Abstand (bei 100 mA etwa 0,05 V): Ab etwa 3,55 V Zellspannung liegen volle 3,3 V an. Darunter folgt die Schiene der Zelle, jeweils um diesen Abstand tiefer. Der ESP32-S3 braucht mindestens 3,0 V an seinem 3V3-Pin – die Zelle muss also bei kleinem Strom über etwa 3,05 V, bei Sendespitzen (0,5 A, rund 0,2 V Abstand) über etwa 3,2 V liegen; darunter löst der Brownout-Reset aus. Der AMS1117 bräuchte 1,1 V Abstand und käme aus einer Zelle nie auf 3,3 V.',
        alternatives: ['Buck-Boost-Wandler (z. B. TPS63020), um die Zelle bis 2,5 V voll auszunutzen', 'RT9080 mit nur 2 µA Ruhestrom für sehr lange Tiefschlafzeiten'],
        risks: ['600 mA Grenze: Die Sendespitzen des ESP32-S3 (bis 0,5 A) passen, weitere große Verbraucher an +3V3 nicht.', 'Ruhestrom rund 55 µA – im Tiefschlaf merklich; die Firmware sollte die Zellspannung überwachen (Spannungsteiler an einen ADC-Pin) und unter 3,3 V abschalten.']
      })
    } else if (hi <= LIMITS.ldoDirectMax) {
      add(blk('ldo3v3'), `3,3 V aus ${from}`, { '+5V': from })
      if (from === IN) logicIn = i3
      // Wärme aus dem Mittelwert (die Sendespitzen dauern nur Millisekunden, die Kühlfahne puffert sie); die Spitze extra
      // (hi ≤ 5,5 V in diesem Zweig – die 15-V-Grenze des AMS1117 kann hier nicht greifen)
      const p = ldoLoss(hi, i3avg), pPeak = ldoLoss(hi, i3)
      if (p > 1) warnings.push(`AMS1117: im Mittel ${de(p, 2)} W Verlust bei ${de(hi)} V und ${de(i3avg, 2)} A – große Kupferfläche an der Kühlfahne nötig.`)
      const peakText = i3 > i3avg ? ` Bei Sendespitzen bis ${de(i3)} A sind es kurzzeitig ${de(pPeak, 2)} W – zu kurz, um das Gehäuse merklich zu erwärmen.` : ''
      decisions.push({
        topic: '3,3-V-Versorgung', choice: `Längsregler AMS1117-3.3 (1 A) aus ${from}`,
        why: viaFive ? `Ohne Funkmodul ist der 3,3-V-Strom klein; aus +5 V verliert der Längsregler nur (5 − 3,3) V × ${de(i3avg, 2)} A = ${de(ldoLoss(5, i3avg), 2)} W und erzeugt kein Schaltrauschen.`
          : `Der Eingang liegt höchstens bei ${de(hi)} V. Im Mittel (${de(i3avg, 2)} A${mcu ? ', WLAN-Betrieb' : ''}) beträgt der Verlust (${de(hi)} − 3,3) V × ${de(i3avg, 2)} A = ${de(p, 2)} W – im SOT-223 mit Kupferfläche beherrschbar.${peakText} Wenige Bauteile, kein Schaltrauschen in der Nähe der Antenne.`,
        alternatives: ['Abwärtsregler AP63203, wenn mehr als etwa 0,8 A gebraucht werden oder die Wärme stört', 'LDO mit kleinem Abfall (AP2112K, RT9080), wenn der Eingang unter 4,5 V fallen kann'],
        risks: [`Mindestabfall rund 1,1 V: Bei ${de(lo)} V am Eingang bleiben knapp ${de(Math.min(3.3, lo - 1.1))} V – Spannungsabfall im USB-Kabel klein halten.`, 'Ausgangskondensator mindestens 22 µF dicht an Pin 2, sonst schwingt der Regler.']
      })
    } else {
      add(blk('buck3v3'), `3,3 V aus ${de(lo)}–${de(hi)} V`, from === 'VIN' ? {} : { VIN: from })
      if (lo < LIMITS.buck3v3[0]) stop(`AP63203: Eingang fällt bis ${de(lo)} V, braucht aber mindestens 3,8 V.`)
      const iin = 3.3 * i3 / (0.85 * Math.max(lo, 1))
      if (from === IN) logicIn = iin
      decisions.push({
        topic: '3,3-V-Versorgung', choice: `Abwärtsregler AP63203 (3,8–32 V → 3,3 V, 2 A) direkt aus ${from}`,
        why: `Ein Längsregler würde bei ${de(hi)} V schon im Mittel (${de(i3avg, 2)} A) ${de(ldoLoss(hi, i3avg), 1)} W verheizen, bei Spitzen von ${de(i3)} A ${de(ldoLoss(hi, i3), 1)} W – zu viel für SOT-223. Der Schaltregler arbeitet mit rund 85 % Wirkungsgrad und zieht am Eingang selbst bei der Spitze nur etwa ${de(iin, 2)} A.` + (five === '+5V' ? ' Direkt aus dem Eingang statt hinter dem 5-V-Regler: Die 3,3 V hängen so nicht an der 5-V-Schiene, und der ESP32 bekommt seine Sendespitzen ohne Umweg.' : ''),
        alternatives: five === '+5V' ? [`AMS1117 aus +5 V: weniger Bauteile; im Mittel (${de(i3avg, 2)} A) ${de(ldoLoss(5, i3avg), 2)} W Verlust, bei Sendespitzen ${de(i3)} A kurz ${de(ldoLoss(5, i3), 2)} W – dafür hängen die 3,3 V an der 5-V-Schiene`,'Fertiges Reglermodul (z. B. TRACO TSR 1-2433) ohne Layoutrisiko'] : ['Fertiges Reglermodul (z. B. TRACO TSR 1-2433) ohne Layoutrisiko', '5-V-Vorregler mit nachgeschaltetem Längsregler, wenn ohnehin 5 V gebraucht werden'],
        risks: ['Der Schaltknoten SW strahlt: Fläche klein halten, Abstand zur Antenne, Eingangskondensator unmittelbar an IN/GND.', 'Eingangskondensator mit Spannungsreserve – der eingesetzte 10 µF/50 V deckt den ganzen Bereich bis 32 V ab; unter Gleichspannung verliert er Kapazität, 0805 mit X7R wählen.']
      })
    }
  }

  // ----- Mikrocontroller -----
  if (mcu) {
    decisions.push({
      topic: 'Mikrocontroller', choice: 'ESP32-S3-WROOM-1 mit Reset-Glied, BOOT- und RESET-Taster, USB direkt am Modul',
      why: 'WLAN und Bluetooth LE, zwei Kerne mit 240 MHz und USB-Serial/JTAG eingebaut. Als zertifiziertes Modul (CE/FCC) bringt es Antenne, Quarz und Flash mit – die HF-Auslegung entfällt.',
      alternatives: ['ESP32-C3-MINI für einfachere Aufgaben (günstiger, weniger GPIOs)', 'RP2040, wenn kein Funk gebraucht wird'],
      risks: ['Die Antenne gehört an die Platinenkante; darunter auf allen Lagen kein Kupfer.', 'Sendespitzen bis 0,5 A: 10 µF und 100 nF dicht am 3V3-Pin.', 'IO0, IO3, IO45 und IO46 legen die Startart fest – sie bleiben frei.']
    })
    if (f.has('usb-serial')) decisions.push({
      topic: 'USB-Seriell', choice: 'Kein CH340 – Programmieren und serielle Ausgabe über das eingebaute USB-Serial/JTAG des ESP32-S3',
      why: 'Der ESP32-S3 meldet sich am PC selbst als serielle Schnittstelle (CDC) und kann darüber geflasht werden; ein zweiter Chip brächte nur Kosten und Fläche.',
      alternatives: ['CH340C an UART0, wenn die Firmware die USB-Pins anders nutzt oder ein automatischer Reset ohne Treiberwechsel nötig ist'],
      risks: ['Hängt die Firmware oder ist USB umkonfiguriert, hilft nur der BOOT-Taster (BOOT halten, RESET drücken).']
    })
    if (f.has('crystal')) decisions.push({ topic: 'Takt', choice: 'Kein zusätzlicher Quarz', why: 'Das Modul enthält den 40-MHz-Quarz bereits.', alternatives: ['32,768-kHz-Uhrenquarz an IO15/IO16 (XTAL_32K_P/N, fest vorgegeben), wenn eine genaue Echtzeituhr im Tiefschlaf gebraucht wird – beide Pins müssen dafür aus der GPIO-Vergabe genommen werden'], risks: [] })
  } else {
    if (f.has('usb-serial')) {
      if (usbData) {
        add(blk('usbuart'), 'USB auf UART für ein angeschlossenes Gerät')
        add(connectorBlock('j_uart', 'UART-Anschluss', 'header', ['GND', 'MCU_RX', 'MCU_TX', 'DTR', 'RTS']), 'Serielle Leitungen nach außen')
        decisions.push({
          topic: 'USB-Seriell', choice: 'CH340C (eingebauter Takt) mit Stiftleiste GND/RX/TX/DTR/RTS',
          why: 'Ohne eigenen Mikrocontroller braucht die USB-Seite einen Wandler; der CH340C kommt ohne Quarz aus und ist günstig.',
          alternatives: ['CP2102N für bessere Treiberunterstützung', 'FT232RL für industrielle Umgebungen'],
          risks: ['Aus 5 V versorgt haben TXD/RXD 5-V-Pegel – für 3,3-V-Geräte den CH340C aus 3,3 V versorgen (V3 an VCC).']
        })
      } else stop('USB-Seriell braucht eine USB-Buchse – bei diesem Eingang nicht eingesetzt.')
    }
    if (f.has('crystal')) warnings.push('Ein Quarz ist nur mit einem Mikrocontroller ohne eingebauten Takt sinnvoll – nicht eingesetzt.')
  }

  // ----- Funktionen -----
  for (let k = 1; k <= (f.has('led') ? req.counts.led : 0); k++) {
    add(blk('led'), `Anzeige-LED ${k}`, { LED: `LED${k}` })
    signals.push({ signal: `LED${k}`, why: `LED ${k} über 1 kΩ gegen Masse, leuchtet bei High (rund 1,3 mA)` })
  }
  if (f.has('led') && req.counts.led > 0) decisions.push({
    topic: 'LEDs', choice: `${req.counts.led} × LED 0603 mit 1-kΩ-Vorwiderstand, je ein GPIO`,
    why: 'Bei 3,3 V und rund 2 V Flussspannung fließen etwa 1,3 mA – für eine Anzeige hell genug, weit unter den 20 mA, die ein GPIO liefern darf.',
    alternatives: ['330 Ω für hellere Anzeige (≈ 4 mA)', 'Adressierbare LEDs (WS2812) an einem einzigen GPIO, wenn viele Farben gebraucht werden'],
    risks: ['Grüne und blaue LEDs haben 2,8–3,2 V Flussspannung und leuchten an 3,3 V mit 1 kΩ nur schwach.']
  })
  if (f.has('can')) {
    add(blk('can'), 'CAN-Transceiver am TWAI-Controller')
    add(connectorBlock('j_can', 'CAN-Anschluss', 'terminal', ['CANH', 'CANL', 'GND']), 'Busanschluss CANH/CANL/GND')
    signals.push({ signal: 'CAN_TX', why: 'TWAI-Sender → D des SN65HVD230 (frei über die GPIO-Matrix)' }, { signal: 'CAN_RX', why: 'R des SN65HVD230 → TWAI-Empfänger' })
    decisions.push({
      topic: 'CAN-Bus', choice: 'SN65HVD230 (3,3 V) am TWAI-Controller, Klemme CANH/CANL/GND, 120-Ω-Abschluss bestückt',
      why: 'Der ESP32-S3 hat einen CAN-2.0-Controller (TWAI) eingebaut, es fehlt nur der Transceiver. Der SN65HVD230 läuft direkt an 3,3 V – kein Pegelwandler, bis 1 Mbit/s.',
      alternatives: ['TJA1051T/3 für robustere Busseite (5 V Versorgung, 3,3-V-Logik)', 'Isolierter Transceiver (ISO1050), wenn die Geräte unterschiedliche Massen haben'],
      risks: ['Der 120-Ω-Abschluss gehört nur an die beiden Busenden – bei einem Gerät in der Mitte nicht bestücken.',
        // Busschutz wird unten für CAN immer eingesetzt, wenn er gewählt ist
        x.has('busprotect') ? 'TVS PSM712 an CANH/CANL vorgesehen (siehe Busschutz): Sie fängt ESD und Schaltspitzen, aber keinen dauerhaften Kurzschluss nach 24 V – dafür NUP2105L.' : 'Kein Überspannungsschutz auf CANH/CANL: bei Leitungen nach außen eine TVS (z. B. PESD2CAN) an die Klemme setzen.',
        'Gleichtaktbereich −2 bis +7 V: großer Masseversatz zwischen Geräten stört die Übertragung.']
    })
  }
  if (f.has('rs485')) {
    add(blk('rs485'), 'RS-485-Transceiver an einem UART')
    add(connectorBlock('j_rs485', 'RS-485-Anschluss', 'terminal', ['RS485_A', 'RS485_B', 'GND']), 'Busanschluss A/B/GND')
    signals.push({ signal: 'RS485_TX', why: 'UART-TX → DI' }, { signal: 'RS485_RX', why: 'RO → UART-RX' }, { signal: 'RS485_DE', why: 'Senderichtung: High = senden (DE und /RE gemeinsam)' })
    decisions.push({
      topic: 'RS-485', choice: 'SP3485 (3,3 V, Halbduplex) mit Richtungsumschaltung über RS485_DE, Klemme A/B/GND',
      why: 'Für Modbus RTU über Leitungen bis rund 1200 m; der 3,3-V-Typ hängt direkt am UART des ESP32-S3, die Richtung schaltet die Firmware (RTS-Modus des UART).',
      alternatives: ['Transceiver mit automatischer Richtungsumschaltung (z. B. MAX13487E)', 'Isolierter Transceiver (ADM2587E) bei getrennten Massen'],
      risks: ['Ohne Ruhepegel-Widerstände ist der Bus undefiniert, wenn niemand sendet – bei Bedarf 680 Ω ergänzen.', 'Abschluss nur an den Busenden.',
        x.has('busprotect') ? 'TVS PSM712 an A/B vorgesehen (siehe Busschutz): Sie fängt ESD und Schaltspitzen; verlassen die Leitungen das Gebäude, zusätzlich einen Grobschutz gegen Blitzeinkopplung oder einen isolierten Transceiver vorsehen.' : 'Kein Überspannungsschutz – SM712 an die Klemme, wenn Leitungen das Gebäude verlassen.']
    })
  }
  if (f.has('i2c')) {
    add(blk('i2c'), 'Pull-ups für den I²C-Bus')
    add(connectorBlock('j_i2c', 'I²C-Anschluss', 'header', ['+3V3', 'GND', 'SDA', 'SCL'], ['Reihenfolge 3V3, GND, SDA, SCL – vor dem Stecken gegen das Sensormodul prüfen.']), 'Stiftleiste für einen I²C-Sensor')
    signals.push({ signal: 'SDA', why: 'I²C-Daten, Pull-up 4,7 kΩ auf der Platine' }, { signal: 'SCL', why: 'I²C-Takt, Pull-up 4,7 kΩ auf der Platine' })
    decisions.push({
      topic: 'I²C', choice: 'Pull-ups 4,7 kΩ nach 3,3 V und Stiftleiste 4-polig (3V3, GND, SDA, SCL)',
      why: 'I²C braucht genau ein Paar Pull-ups je Bus; 4,7 kΩ passen für 100–400 kHz bei kurzen Leitungen. 3,3-V-Pegel passen ohne Wandler zum ESP32-S3.',
      alternatives: ['JST-SH 4-polig (Qwiic/STEMMA QT) für steckbare Sensoren', 'Sensor direkt auf die Platine setzen'],
      risks: ['Viele Sensormodule haben eigene Pull-ups – parallel werden die Widerstände zu klein.', 'Die Pinreihenfolge von Modulen ist nicht einheitlich (manche: VCC, GND, SCL, SDA).', 'Ab etwa 30 cm Leitung auf 2,2 kΩ und 100 kHz gehen.']
    })
  }
  const [drvMin, drvMax] = LIMITS.drv8833
  const inDrv = (lo: number, hi: number) => lo >= drvMin && hi <= drvMax
  const mvReq = req.motorVoltage
  if (f.has('motor') && req.counts.motor > 0 && mvReq !== undefined && (mvReq > drvMax || mvReq < drvMin)) {
    // Der DRV8833 verträgt an VM höchstens 10,8 V (absolut 11,8 V). Eine passende Versorgung lässt sich hier nicht ehrlich
    // erzeugen (der Baukasten hat keinen einstellbaren Regler; 5 V aus dem AP63205 wären nicht die gewünschte Spannung) –
    // also kein Treiber, keine Motorklemmen, keine Steuerpins. Der Nutzer entscheidet über Treiber oder Spannung.
    const why = mvReq > drvMax ? `über seinen ${de(drvMax)} V` : `unter seinen ${de(drvMin)} V`
    stop(`Motortreiber nicht eingesetzt: ${de(mvReq)} V Motorspannung liegen ${why} – der DRV8833 würde zerstört bzw. liefe nicht. Anderen Treiber wählen (z. B. DRV8871 bis 45 V) oder die Motorspannung auf ${de(drvMin)}–${de(drvMax)} V ändern.`)
    decisions.push({
      topic: 'Motoren', choice: `Kein Motortreiber eingesetzt – ${de(mvReq)} V passen nicht zum DRV8833 (${de(drvMin)}–${de(drvMax)} V)`,
      why: `Der einzige Motortreiber im Baukasten ist der DRV8833; an ${de(mvReq)} V wäre er außerhalb seines Datenblatts. Lieber keine Motorstufe als eine, die beim ersten Einschalten ausfällt.`,
      alternatives: ['DRV8871 (6,5–45 V, 3,6 A, ein Motor je Treiber) für 12/24-V-Motoren', `Motoren für ${de(drvMin)}–${de(drvMax)} V wählen, dann passt der DRV8833 (2 × 1,5 A)`],
      risks: [`Ohne Entscheidung fehlt die Motorstufe ganz – ${req.counts.motor} Motor${req.counts.motor > 1 ? 'en' : ''} gewünscht, keiner angeschlossen.`, `Der DRV8833 darf auch nicht „probeweise" an ${de(mvReq)} V: Seine absolute Grenze liegt bei 11,8 V.`]
    })
  } else if (f.has('motor') && req.counts.motor > 0) {
    const n = Math.min(req.counts.motor, 4), mv = mvReq
    // Motorspannung: aus dem Eingang, wenn er passt; 5 V von der 5-V-Schiene; sonst eigene Klemme. In jedem Zweig liegt
    // VM nachweislich im Bereich des DRV8833 – der Eingang wird nur genommen, wenn sein ganzer Bereich hineinpasst.
    let vmot = 'VMOT', vmotWhy = ''
    if ((mv === undefined || (mv >= inMin - 0.5 && mv <= inMax + 0.5)) && inDrv(inMin, inMax)) { vmot = IN; vmotWhy = `direkt aus ${IN} (${de(inMin)}–${de(inMax)} V, im Bereich des DRV8833)` }
    else if (mv !== undefined && Math.abs(mv - 5) < 0.3 && five) { vmot = five; vmotWhy = `aus der 5-V-Schiene ${five}` }
    else {
      add(connectorBlock('j_vmot', 'Motorversorgung', 'terminal', ['VMOT', 'GND'], ['Eigene Motorversorgung 2,7–10,8 V; Masse gemeinsam mit der Schaltung.']), 'Getrennte Motorversorgung')
      vmotWhy = 'über eine eigene Klemme (VMOT), weil der Eingang nicht zum DRV8833 passt'
      const text = `Die Motoren brauchen eine eigene Versorgung an der Klemme VMOT (2,7–10,8 V)${mv !== undefined ? `, gewünscht ${de(mv)} V` : ''}.`
      // ohne Angabe der Motorspannung ist die Versorgung an der Klemme eine offene Entscheidung
      if (mv === undefined) stop(text + ' Die Motorspannung ist nicht angegeben.'); else warnings.push(text)
    }
    for (let d = 1; d <= Math.ceil(n / 2); d++) {
      const a = 2 * d - 1, b = 2 * d, two = b <= n
      // SLEEP und FAULT teilen sich alle Treiber: ein Freigabe-Pin, Open-Drain-Fehler verdrahtet-ODER – spart GPIOs
      const rename: Record<string, string> = { VMOT: vmot, AIN1: `M${a}_IN1`, AIN2: `M${a}_IN2`, AOUT1: `M${a}_OUT1`, AOUT2: `M${a}_OUT2` }
      if (two) Object.assign(rename, { BIN1: `M${b}_IN1`, BIN2: `M${b}_IN2`, BOUT1: `M${b}_OUT1`, BOUT2: `M${b}_OUT2` })
      add(two ? blk('motor') : motorSingle(), two ? `H-Brücken für Motor ${a} und ${b}` : `H-Brücke für Motor ${a}`, rename)
      for (const m of two ? [a, b] : [a]) {
        add(connectorBlock(`j_m${m}`, `Motor ${m}`, 'terminal', [`M${m}_OUT1`, `M${m}_OUT2`]), `Anschluss Motor ${m}`)
        signals.push({ signal: `M${m}_IN1`, why: `Motor ${m} Eingang 1 (PWM: Drehzahl, mit IN2 die Richtung)` }, { signal: `M${m}_IN2`, why: `Motor ${m} Eingang 2` })
        currents[`M${m}_OUT1`] = 1.5; currents[`M${m}_OUT2`] = 1.5
      }
    }
    signals.push({ signal: 'MOT_SLEEP', why: 'High schaltet die Motortreiber ein (intern nach Masse gezogen = aus beim Start)' }, { signal: 'MOT_FAULT', why: 'Fehlermeldung Open-Drain, Low = Fehler; internen Pull-up des GPIO einschalten' })
    if (vmot === IN) motorOnIn = 1.5 * n; else currents[vmot] = (vmot === 'VMOT' ? 0 : currents[vmot] ?? 0) + 1.5 * n
    decisions.push({
      topic: 'Motoren', choice: `${Math.ceil(n / 2)} × DRV8833 (zwei H-Brücken, 1,5 A je Kanal, 2,7–10,8 V) für ${n} DC-Motor${n > 1 ? 'en' : ''}, Motorspannung ${vmotWhy}`,
      why: `Je Motor eine H-Brücke: Drehrichtung über IN1/IN2, Drehzahl per PWM. Der DRV8833 schützt sich selbst bei Unterspannung, Übertemperatur und Überstrom und meldet das über nFAULT.`,
      alternatives: ['DRV8871 (bis 45 V, 3,6 A, ein Motor) für 12/24-V-Motoren', 'TB6612FNG (bis 15 V, 1,2 A je Kanal)'],
      risks: ['Ohne Messwiderstände an AISEN/BISEN gibt es keine einstellbare Strombegrenzung – Anlauf- und Blockierstrom des Motors gegen 2 A Spitze prüfen.', 'Das Wärmepad flächig an Masse mit Vias zur Unterseite, sonst schaltet der Treiber thermisch ab.', 'Bürstenmotoren stören: 100 nF direkt an die Motorklemmen.']
    })
  }
  if (f.has('load') && req.counts.load > 0) {
    const lc = req.loadCurrent ?? 0.5
    for (let k = 1; k <= req.counts.load; k++) {
      add(blk('lowside'), `Lastausgang ${k} (bis ${de(lc)} A)`, { SW_IN: `LOAD${k}`, LOAD_N: `LOAD${k}_N`, V_LOAD: IN })
      add(connectorBlock(`j_load${k}`, `Last ${k}`, 'terminal', [IN, `LOAD${k}_N`], ['Pin 1 = Plus der Last (Eingangsspannung), Pin 2 = geschaltetes Minus.']), `Anschluss Last ${k}`)
      signals.push({ signal: `LOAD${k}`, why: `Lastausgang ${k}: High = ein; 10 kΩ hält den MOSFET beim Start aus` })
      currents[`LOAD${k}_N`] = lc
    }
    const relay = /relais|relay/i.test(req.summary)
    // der Hinweis „ungesichert" wird unten ersetzt, wenn eine PTC im Eingangsschutz die Lasten mit absichert
    loadDec = {
      topic: 'Lastausgänge', choice: `${req.counts.load} × Low-Side-Schalter AO3400A mit Freilaufdiode SS14, je eine 2-polige Klemme (${IN} / geschaltetes Minus)`,
      why: `Die Last${relay ? ' (Relaisspule)' : ''} liegt mit Plus an ${IN} und wird gegen Masse geschaltet. Der AO3400A schaltet schon mit 2,5 V am Gate voll durch (rund 50 mΩ), 3,3 V vom GPIO genügen. Bei ${de(lc)} A entstehen nur ${de(lc * lc * 0.05 * 1000, 0)} mW. Die SS14 fängt die Abschaltspitze induktiver Lasten ab.`,
      alternatives: [relay ? 'Relais direkt auf die Platine (z. B. HF46F) – bei Netzspannung Kriech- und Luftstrecken einhalten' : 'Relais statt MOSFET, wenn Wechselspannung oder potentialfrei geschaltet werden muss', 'High-Side-Schalter (P-MOSFET), wenn die Last einseitig an Masse liegen muss'],
      risks: [`Leiterbahnen für LOADn_N und ${IN} nach ${de(lc)} A je Ausgang auslegen.`, `Die SS14 sperrt bis ${SS14_VRRM} V – bei ${de(inMax)} V Lastspannung ${inMax <= SS14_VRRM * 0.75 ? 'ausreichend' : 'zu knapp'}.`, LOAD_UNFUSED]
    }
    decisions.push(loadDec)
  }

  // ----- Ergänzungen -----
  if (x.has('busprotect') && (f.has('can') || f.has('rs485'))) {
    if (f.has('can')) add(busProtectBlock(), 'TVS an CANH/CANL', { L1: 'CANH', L2: 'CANL' })
    if (f.has('rs485')) add(busProtectBlock(), 'TVS an A/B', { L1: 'RS485_A', L2: 'RS485_B' })
    decisions.push({
      topic: 'Busschutz', choice: `TVS-Doppeldiode PSM712 an ${[f.has('can') ? 'CANH/CANL' : '', f.has('rs485') ? 'RS485_A/RS485_B' : ''].filter(Boolean).join(' und ')}`,
      why: 'Busleitungen verlassen das Gehäuse: ESD beim Stecken, Einkopplung von Schaltspitzen auf langen Leitungen. Die PSM712 klemmt asymmetrisch (−7/+12 V) und deckt damit den Gleichtaktbereich von RS-485 ab; sie ist ein JLC-Basic-Teil.',
      alternatives: ['NUP2105L (±24 V) für CAN in 24-V-Fahrzeugen, wo ein Kurzschluss nach Plus möglich ist', 'Isolierter Transceiver (ISO1050, ADM2587E) bei getrennten Massen'],
      risks: ['Die TVS ersetzt keinen Abschluss und keine Gleichtaktdrossel; bei sehr langen Leitungen zusätzlich eine Drossel vorsehen.']
    })
  }
  if (x.has('pwrled') && want3) {
    add(pwrledBlock(), 'Zeigt an, dass die 3,3-V-Versorgung steht')
    decisions.push({ topic: 'Betriebs-LED', choice: 'Rote LED 0603 mit 1 kΩ an +3V3', why: 'Auf einen Blick sehen, ob die Platine versorgt ist – hilft bei der Inbetriebnahme und Fehlersuche vor Ort. Rund 1,3 mA.', alternatives: ['Über einen GPIO schalten, um im Akkubetrieb Strom zu sparen'], risks: ['Dauerstrom 1,3 mA – im Tiefschlafbetrieb mit Akku merklich.'] })
  }
  if (x.has('vsense')) {
    const vm = IN === 'VBAT' ? LIMITS.cell[1] : inMax, name = IN === 'VBAT' ? 'VBAT_SENSE' : IN === 'VBUS' ? 'VBUS_SENSE' : 'VIN_SENSE'
    const dv = pickDivider(vm * 1.15)
    add(vsenseBlock(vm), `Misst ${IN} über einen Spannungsteiler`, { VMEAS: IN, SENSE: name })
    signals.push({ signal: name, why: `Spannung von ${IN} geteilt durch ${de(1 / dv.ratio, 2)} (ADC1, 12 dB Dämpfung)`, adc: true })
    decisions.push({
      topic: 'Spannungsmessung', choice: `Teiler 100 kΩ / ${dv.r2 >= 1000 ? de(dv.r2 / 1000, 1) + ' kΩ' : dv.r2 + ' Ω'} mit 100 nF an einem ADC1-Pin, misst ${IN}`,
      why: IN === 'VBAT' ? 'Akkustand anzeigen und rechtzeitig abschalten, bevor die Zelle tiefentladen wird oder der ESP32 im Brownout hängt.' : 'Die Firmware erkennt Unterspannung, ein schwaches Netzteil oder Spannungseinbrüche beim Schalten von Lasten und kann warnen oder sicher abschalten.',
      alternatives: ['Strom- und Spannungsmessung mit INA219/INA226 über I²C (genauer, misst auch den Strom)', 'Externer ADC (ADS1115, 16 Bit), wenn ±1 % nicht reichen'],
      risks: ['ADC1 nutzen – ADC2 ist bei aktivem WLAN nicht verfügbar.', `Der Teiler zieht dauerhaft rund ${de(vm / (dv.r1 + dv.r2) * 1e6, 0)} µA.`]
    })
  }
  for (let k = 1; k <= (x.has('button') ? req.counts.button ?? 1 : 0); k++) {
    add(buttonBlock(), `Taster ${k}`, { BTN: `BTN${k}` })
    signals.push({ signal: `BTN${k}`, why: `Taster ${k}: gedrückt = Low (10 kΩ nach 3,3 V)` })
  }
  if (x.has('button')) decisions.push({ topic: 'Taster', choice: `${req.counts.button ?? 1} × Taster B3U-1000P gegen Masse mit 10 kΩ und 100 nF`, why: 'Bedienung vor Ort ohne App (Modus wechseln, quittieren, WLAN-Einrichtung starten). Der externe Pull-up hält den Pegel auch, wenn die Firmware den internen nicht einschaltet.', alternatives: ['Ohne Bauteile: interner Pull-up des ESP32 und Entprellung nur in Software', 'Drehgeber mit Taster für Menüs'], risks: ['Taster an die Platinenkante setzen, damit sie im Gehäuse erreichbar sind.'] })
  if (x.has('signal')) {
    const pre = x.has('preamp')
    if (x.has('sma')) add(smaBlock('SIG_IN'), 'Koaxbuchse für das Messsignal')
    else add(connectorBlock('j_sig', 'Signaleingang', 'header', ['SIG_IN', 'GND'], ['Pin 1 = Signal, Pin 2 = Masse.']), 'Anschluss für das Messsignal')
    // Empfindlichkeit und Verstärkung aus denselben Bauteilwerten wie die Bausteine (extras.ts)
    const gain = preampGain(), s1 = signalSensitivity(), sPre = signalSensitivity(gain.loaded)
    if (pre) add(preampBlock(), `Verstärkt kleine Signale rund ${de(gain.loaded, 0)}-fach vor dem Schmitt-Trigger`)
    add(signalBlock(), 'Formt das Signal zu einem sauberen Rechteck für den Impulszähler', pre ? { SIG_IN: 'AMP_OUT' } : {})
    signals.push({ signal: 'FREQ_IN', why: 'Rechteck vom Schmitt-Trigger → Impulszähler PCNT (Frequenz = Impulse je Torzeit)' })
    decisions.push({
      topic: 'Signaleingang', choice: `${x.has('sma') ? 'SMA-Buchse' : 'Stiftleiste'}${pre ? ', Vorverstärker MMBT3904 (≈ 20 dB)' : ''}, Koppelkondensator, Klemmdioden BAV99 und Schmitt-Trigger 74LVC1G14 an einen Zähleingang (PCNT)`,
      why: `Der ESP32 braucht für sichere Zählung steile Flanken; ein Sinus oder verrauschte Impulse direkt am GPIO würden an der Schaltschwelle mehrfach zählen. Der Schmitt-Trigger hat bei 3,3 V eine Hysterese von rund ${de(s1.hyst, 1)} V und macht daraus ein sauberes Rechteck; die Vorspannung von ${de(s1.bias, 2)} V liegt in der Mitte seines Schaltfensters, damit schaltet er ab etwa ${de(s1.stated, 2)} V Spitze-Spitze.${pre ? ` Der Vorverstärker (rund ${de(gain.loaded, 0)}-fach) senkt die nötige Signalgröße von etwa ${de(s1.stated, 2)} V auf rund ${de(sPre.stated, 2)} V Spitze-Spitze.` : ''} Der Impulszähler (PCNT) zählt in Hardware, die Torzeit liefert ein Timer.`,
      alternatives: ['Schneller Komparator (z. B. TLV3501) mit einstellbarer Schwelle für sehr kleine oder unsymmetrische Signale', 'Vorteiler (z. B. 74LVC1G74 ÷2 oder ein ÷64-Teiler) für Frequenzen über 20 MHz', 'Für hohe Genauigkeit einen TCXO als Zeitbasis an einen zweiten Zähleingang (reziprokes Zählen)'],
      risks: ['Die Genauigkeit hängt am Quarz des Moduls (±10 ppm, temperaturabhängig) – für Messgeräte abgleichen oder TCXO verwenden.', `Untere Grenzfrequenz rund ${de(s1.fLow, 0)} Hz` + (pre ? `, mit Vorverstärker etwa ${de(gain.fLowStated, 0)} Hz (gesetzt vom Kondensator am Emitter)` : '') + ' – für langsame Impulse den Koppelkondensator überbrücken' + (pre ? ' und den Vorverstärker umgehen.' : '.'), 'Eingangsspannung begrenzt (' + (pre ? '±5 V' : '±10 V') + ' Spitze); für Netzspannung oder hohe Pegel einen Abschwächer vorschalten.']
    })
  }
  if (x.has('inputs')) {
    const n = Math.min(req.counts.input ?? 4, 8), volts: 12 | 24 = source === 'dc' && inMax <= 16 ? 12 : 24
    for (let k = 1; k <= n; k++) {
      add(inputBlock(volts), `Eingang ${k} (${volts} V)`, { DI_IN: `DI${k}_IN`, DI: `DI${k}` })
      signals.push({ signal: `DI${k}`, why: `Eingang ${k} über Optokoppler: aktiv = Low` })
    }
    add(connectorBlock('j_di', 'Eingänge', 'terminal', [...Array.from({ length: n }, (_, i) => `DI${i + 1}_IN`), 'DI_COM'], [`Pins 1–${n} = Eingänge ${volts} V, Pin ${n + 1} = Bezug (0 V der Signalquelle).`]), `Klemme für ${n} Eingänge`)
    currents.DI_COM = 0.007 * n
    decisions.push({
      topic: 'Eingänge', choice: `${n} × Optokoppler LTV-817S für ${volts}-V-Signale, Klemme mit gemeinsamem Bezug DI_COM`,
      why: `Schalter, Endschalter, Näherungsschalter oder SPS-Ausgänge arbeiten meist mit ${volts} V – direkt am 3,3-V-Pin würden sie ihn zerstören. Der Optokoppler trennt galvanisch; ein Widerstand parallel zur LED setzt eine saubere Schaltschwelle${volts === 24 ? ' wie EN 61131-2 Typ 1 (aus unter 5 V, ein ab 15 V)' : ''}. Eine 1N4148W schützt bei Verpolung.`,
      alternatives: ['Mehrkanal-Optokoppler (LTV-847) spart Fläche ab 4 Eingängen', 'ISO1212/ISO1228 (Digitaleingang-IC mit Strombegrenzung) für Typ 3 und gleiche Schwellen über den ganzen Spannungsbereich'],
      risks: ['Getrennt nur, solange DI_COM nicht mit GND verbunden wird – Kriechstrecke zwischen Ein- und Ausgangsseite einhalten.', 'Schaltzeit einige 10 µs: nicht für schnelle Zählimpulse (dafür den Signaleingang).', 'Bei 2-Draht-Näherungsschaltern mit Reststrom ggf. einen Grundlastwiderstand vorsehen.']
    })
  }

  // ----- GPIO-Belegung -----
  const gpio: DesignPlan['gpio'] = []
  if (mcu) {
    // Analogsignale zuerst auf ADC1-Pins (IO1–IO10; ADC2 ist bei WLAN belegt), danach alles in der Reihenfolge der Bausteine
    const pool = [...SAFE_GPIO], adc1 = /^IO([1-9]|10)$/
    const pinOf = new Map<string, string>()
    for (const s of signals.filter(q => q.adc)) { const i = pool.findIndex(p => adc1.test(p)); if (i >= 0) pinOf.set(s.signal, pool.splice(i, 1)[0]) }
    for (const s of signals) if (!pinOf.has(s.signal) && pool.length && !s.adc) pinOf.set(s.signal, pool.shift()!)
    for (const s of signals) { const pin = pinOf.get(s.signal); if (pin) gpio.push({ signal: s.signal, pin, why: s.why }) }
    const lost = signals.filter(s => !pinOf.has(s.signal))
    if (lost.length) stop(`${signals.length} Signale, aber nur ${SAFE_GPIO.length} sichere GPIOs – ohne Pin: ${lost.map(s => s.signal).join(', ')}.`)
    // Das Modul steht vor den Peripherie-Bausteinen, aber nach der Versorgung – so liest sich der Schaltplan von links nach rechts
    const at = blocks.findIndex(b => !/^(usbc|pwr_in|revpol|revpol_z|lipo|j_bat|buck5v|buck3v3|ldo3v3|ldo3v3_lp)$/.test(b.block.id))
    const esp: PlannedBlock = { block: esp32WithPorts(gpio), rename: {}, why: `Steuerung mit WLAN/Bluetooth; ${gpio.length} GPIOs belegt` }
    blocks.splice(at < 0 ? blocks.length : at, 0, esp)
    if (gpio.length) decisions.push({
      topic: 'GPIO-Belegung', choice: gpio.map(g => `${g.signal} → ${g.pin}`).join(', '),
      why: 'Vergeben aus der sicheren Liste IO4–IO18, IO21, IO38–IO42, IO1, IO2 in der Reihenfolge der Bausteine. Über die GPIO-Matrix sind UART, I²C, TWAI und PWM an jeden dieser Pins legbar.',
      alternatives: ['Pins nach dem Platzieren tauschen, damit sich die Leitungen nicht kreuzen'],
      risks: ['IO0, IO3, IO45, IO46 (Startart) und IO19/IO20 (USB) bleiben frei; IO35–IO37 sind bei Modulen mit Octal-PSRAM belegt.', 'IO1–IO10 sind die ADC1-Eingänge – wird später ein Analogeingang gebraucht, dort einen frei lassen.']
    })
    currents['+3V3'] = i3
    // Uhrenquarz-Alternative: IO15/IO16 sind dafür fest – sagen, ob sie gerade belegt sind
    const xtal = decisions.find(d => d.topic === 'Takt'), busy = gpio.filter(g => g.pin === 'IO15' || g.pin === 'IO16')
    if (xtal && busy.length) xtal.risks.push(`IO15/IO16 sind im Plan belegt (${busy.map(g => `${g.signal} → ${g.pin}`).join(', ')}) – für einen Uhrenquarz diese Signale auf andere Pins verlegen.`)
  } else if (signals.length) {
    // ohne Mikrocontroller: Steuersignale auf eine Stiftleiste, damit nichts offen in der Luft hängt
    for (let i = 0; i < signals.length; i += 7) {
      const part = signals.slice(i, i + 7)
      add(connectorBlock(`j_ctrl${i / 7 + 1}`, 'Steuereingänge', 'header', [...part.map(s => s.signal), ...(want3 ? ['+3V3'] : []), 'GND']), 'Steuersignale nach außen (kein Mikrocontroller)')
    }
  }
  // ohne Mikrocontroller: die geregelten Spannungen auf eine Klemme – sonst endete der Regler ohne Anschluss. Gibt es
  // Steuersignale, liegen die 3,3 V schon auf der Stiftleiste; die +5 V des Reglers kommen trotzdem heraus.
  if (!mcu) {
    const outs = [...(five === '+5V' ? ['+5V'] : []), ...(want3 && !signals.length ? ['+3V3'] : [])]
    if (outs.length && !f.has('usb-serial')) add(connectorBlock('j_out', 'Ausgang', 'terminal', [...outs, 'GND'], [`Pin${outs.length > 1 ? 's' : ''} ${outs.map((_, i) => i + 1).join(', ')} = ${outs.join(', ')}, letzter Pin = Masse.`]), `Geregelte Spannung${outs.length > 1 ? 'en' : ''} (${outs.join(', ')}) nach außen`)
  }
  if (want3 && !mcu) currents['+3V3'] = i3
  // Eingang: Lastausgänge + Motoren am Eingang + was der 5-V-Regler (Wirkungsgrad 85 %, beim kleinsten Eingang) und die
  // 3,3-V-Erzeugung ziehen + Ladestrom. Mindestens 0,5 A, damit die Eingangsleitung den Einschaltstrom trägt.
  const loadSum = Object.entries(currents).filter(([k]) => /^LOAD\d+_N$/.test(k)).reduce((s, [, v]) => s + v, 0)
  let fiveIn = 0
  if (five === '+5V') fiveIn = 5 * (currents['+5V'] ?? 0) / (0.85 * Math.max(inMin, 1))
  else if (five && five === IN) fiveIn = 0.5   // 5-V-Verbraucher direkt am Eingang (angenommen wie beim Regler)
  currents[IN] = Math.max(loadSum + motorOnIn + fiveIn + logicIn + chargeIn, 0.5)
  if (source === 'dc') currents.VIN_RAW = currents[IN]
  // Masse führt alles zurück: Eingang, eigene Motorversorgung und – bei Akkubetrieb – den Ladestrom aus VBUS
  currents.GND = currents[IN] + (currents.VMOT ?? 0) + (IN !== 'VBUS' ? currents.VBUS ?? 0 : 0)
  // Grenzen der Bauteile im Strompfad (Dauerstrom, Annahme: alles gleichzeitig an)
  const iIn = currents[IN]
  if (source === 'dc' && iIn > LIMITS.revpolA) warnings.push(`Eingangsstrom bis ${de(iIn, 2)} A: Der Verpolschutz-MOSFET AO3401A (SOT-23) trägt dauerhaft etwa ${de(LIMITS.revpolA)} A – MOSFET im größeren Gehäuse (z. B. DPAK) wählen oder nicht alle Verbraucher gleichzeitig einschalten.`)
  if (IN === 'VBUS' && iIn > LIMITS.usbA) warnings.push(`Strom aus USB bis ${de(iIn, 2)} A: USB-C liefert ohne Power Delivery höchstens ${de(LIMITS.usbA)} A – Netzteil an einer Klemme vorsehen oder Verbraucher reduzieren.`)
  if (five === '+5V' && (currents['+5V'] ?? 0) > LIMITS.buckA) warnings.push(`+5V bis ${de(currents['+5V'], 2)} A: Der AP63205 liefert höchstens ${de(LIMITS.buckA)} A – die Motoren aus einer eigenen Versorgung speisen oder weniger gleichzeitig laufen lassen.`)

  // Eingangsschutz erst jetzt auslegen: Die Sicherung richtet sich nach dem ganzen Eingangsstrom
  // (über die Kennung suchen – seit dem Platzhalter sind Bausteine davor eingefügt worden, z. B. das Modul)
  const pi = protect ? blocks.findIndex(b => b.block.id === 'protect') : -1
  if (pi >= 0) {
    // Passt keine PTC (1,25 × Strom über der größten 1812-Stufe), bleibt sie weg statt zu klein eingesetzt zu werden:
    // Sie löste sonst schon im Normalbetrieb aus. Die TVS bleibt; die Klemme geht dann direkt auf VIN_RAW.
    const iTot = currents[IN], tvs = pickTvs(vMax), ptc = pickPtc(vMax, iTot), tvsType = tvs?.type ?? 'SMAJ36CA'
    blocks[pi] = { ...blocks[pi], block: protectBlock(vMax, iTot), why: ptc ? blocks[pi].why : 'TVS-Diode direkt hinter der Klemme; für eine PTC ist der Eingangsstrom zu groß (Schmelzsicherung im Halter vorsehen)' }
    currents.VIN_RAW = iTot
    if (ptc) currents.VIN_EXT = iTot
    else {
      const ci = blocks.findIndex(b => b.block.id === 'pwr_in')
      if (ci >= 0) blocks[ci] = { ...blocks[ci], rename: { ...blocks[ci].rename, VIN_EXT: 'VIN_RAW' } }
    }
    if (!tvs) stop(`Eingangsschutz: Für ${de(vMax)} V gibt es keine passende TVS im Sortiment (bis 36 V).`)
    const fuse = pickFuse(iTot)
    const fuseText = `eine Schmelzsicherung im Halter in die Zuleitung setzen${fuse ? ` (z. B. ${de(fuse, 2)} A träge, 5 × 20 mm)` : ''}`
    // Warnung, keine Sperre: Die Schaltung funktioniert, die Sicherung kommt von außen
    if (!ptc) warnings.push(`Eingangsschutz ohne PTC: ${de(iTot, 2)} A Eingangsstrom bräuchten mindestens ${de(iTot * PTC_MARGIN, 2)} A Haltestrom, PTC-Sicherungen im 1812-Gehäuse gibt es bis ${de(PTC_MAX)} A – die PTC ist weggelassen, ${fuseText}.`)
    const tvsWhy = `Die TVS (${de(tvs?.vrwm ?? 36)} V Sperrspannung, knapp über den ${de(vMax)} V Höchstspannung) fängt Spitzen beim Stecken und Schalten. Bidirektional, damit sie bei Verpolung nicht leitet – das übernimmt der MOSFET.`
    const tvsRisk = `Die TVS klemmt beim vollen Spitzenstrom erst bei rund ${de(tvs?.vc ?? 36 * 1.62, 0)} V – sie schützt vor kurzen Spitzen, nicht vor dauerhafter Überspannung.`
    decisions.push(ptc ? {
      topic: 'Eingangsschutz', choice: `PTC-Sicherung ${de(ptc.hold, 2)} A (1812, ≥ ${ptc.volts} V) und bidirektionale TVS ${tvsType} zwischen Klemme und Verpolschutz`,
      why: `Die Sicherung begrenzt den Strom bei Kurzschluss hinter der Klemme und setzt sich danach selbst zurück; ausgelegt auf ${de(PTC_MARGIN, 2)} × ${de(iTot, 2)} A Eingangsstrom. ${tvsWhy}`,
      alternatives: ['Schmelzsicherung im Halter (5 × 20 mm) bei höheren Strömen oder wenn ein Auslösen auffallen soll', 'SMBJ/SMCJ (600–1500 W) im Fahrzeug, wo Load-Dump-Impulse auftreten'],
      risks: [tvsRisk, 'Die PTC hat keine geprüfte LCSC-Nummer – passende Type (Haltestrom, Spannung) vor der Bestellung zuordnen.']
    } : {
      topic: 'Eingangsschutz', choice: `Bidirektionale TVS ${tvsType} an der Klemme, ohne PTC-Sicherung – Schmelzsicherung im Halter nötig`,
      why: `Eine PTC bräuchte bei ${de(iTot, 2)} A Eingangsstrom mindestens ${de(iTot * PTC_MARGIN, 2)} A Haltestrom (${de(PTC_MARGIN, 2)}-fach, warm lösen PTCs früher aus); im 1812-Gehäuse gibt es höchstens ${de(PTC_MAX)} A. Eine kleinere löste schon im Normalbetrieb aus – deshalb bleibt sie weg, und die Klemme geht direkt auf den Verpolschutz. ${tvsWhy}`,
      alternatives: ['Schmelzsicherung im Halter (5 × 20 mm) auf der Platine zwischen Klemme und Verpolschutz', 'Kfz-Flachsicherung im fliegenden Halter in der Zuleitung', 'SMBJ/SMCJ (600–1500 W) im Fahrzeug, wo Load-Dump-Impulse auftreten'],
      risks: [`Keine Sicherung auf der Platine: ${fuseText} – sonst verbrennt bei einem Kurzschluss oder einer durchlegierten TVS die Leitung.`, tvsRisk]
    })
    // Frühere Entscheidungen an die tatsächliche Sicherung anpassen
    if (!ptc) supplyDec?.risks.push(`Keine Sicherung auf der Platine (für ${de(iTot, 2)} A passt keine PTC, siehe Eingangsschutz) – ${fuseText}.`)
    if (ptc && loadDec) loadDec.risks = loadDec.risks.map(t => t === LOAD_UNFUSED ? `Die Lasten sichert nur die PTC ${de(ptc.hold, 2)} A des Eingangsschutzes gemeinsam ab, nicht jeder Ausgang einzeln – bei externen Geräten je Ausgang eine Sicherung vorsehen.` : t)
    // Spitzen bis zur Klemmspannung der TVS: Erst jetzt stehen alle Bausteine am Eingang fest – als erstes Risiko der Versorgung
    if (tvs && supplyDec) supplyDec.risks.unshift(inputSpikeRisk(tvs, IN, blocks))
    // Dieselbe Spitze bei den Lastausgängen: Deren Sätze zur Dauerspannung („ausreichend") gelten nicht für sie – die
    // betroffenen Bauteile des Lastschalters dort nennen, gleich hinter dem Satz zur Freilaufdiode
    const lowHit = tvs && loadDec ? overClamp(tvs.vc, IN, blocks.filter(b => b.block.id === 'lowside')) : []
    if (tvs && loadDec && lowHit.length) {
      const at = loadDec.risks.findIndex(t => /^Die SS14 sperrt/.test(t)) + 1 || loadDec.risks.length
      loadDec.risks.splice(at, 0, `Eingangsspitzen bis rund ${de(tvs.vc, 0)} V (Klemmspannung der TVS ${tvs.type}) liegen über ${lowHit.length > 1 ? 'den Spannungsgrenzen' : 'der Spannungsgrenze'} von ${listDe(ratingNames(lowHit).map((n, i) => `${n} (${de(lowHit[i].vmax)} V)`))} – Abhilfe siehe Versorgung.`)
    }
  }

  // ----- Größe und Lagen -----
  const parts = blocks.flatMap(b => b.block.parts)
  const area = parts.reduce((s, p) => s + fpArea(p.footprint), 0)
  const A = area * 2.5, aspect = 1.4
  const up5 = (v: number) => Math.ceil(v / 5) * 5
  let w = Math.max(30, up5(Math.sqrt(A * aspect) + 6)), h = Math.max(25, up5(A / Math.sqrt(A * aspect) + 6))
  if (req.board.w) w = req.board.w
  if (req.board.h) h = req.board.h
  const layers: 2 | 4 = req.board.layers ?? (parts.length > 60 ? 4 : 2)
  decisions.push({
    topic: 'Platine', choice: `Startgröße ${de(w)} × ${de(h)} mm, ${layers} Lagen`,
    why: `${parts.length} Bauteile mit rund ${Math.round(area)} mm² Fläche; × 2,5 für Abstände und Leitungen, Seitenverhältnis 1,4, auf 5 mm gerundet.` + (req.board.layers ? ' Lagenzahl wie gewünscht.' : layers === 2 ? ' Bis 60 Bauteile reichen 2 Lagen mit Massefläche unten.' : ' Über 60 Bauteile: 4 Lagen mit innerer Massefläche.'),
    alternatives: [layers === 2 ? '4 Lagen mit durchgehender Masselage – bessere EMV, bei Prototypen etwa doppelter Preis' : '2 Lagen, wenn die Platine größer werden darf'],
    risks: ['Die Größe ist eine Schätzung; die automatische Platzierung passt sie an.']
  })

  const netCurrents = Object.fromEntries(Object.entries(currents).map(([k, v]) => [k, Math.round(v * 100) / 100]))
  return { req, blocks, gpio, decisions, board: { w, h, layers }, netCurrents, warnings: [...new Set(warnings)], blocking: [...new Set(blocking)] }
}

/** Entscheidung im Entscheidungsformat (Empfehlung / Warum / Alternativen / Risiken), für Bericht und Assistent. */
export function decisionText(d: Decision): string {
  const list = (a: string[]) => a.length ? a.map(x => '\n- ' + x).join('') : ' –'
  return `**${d.topic}**\n**Empfehlung:** ${d.choice}\n**Warum:** ${d.why}\n**Alternativen:**${list(d.alternatives)}\n**Risiken:**${list(d.risks)}`
}
