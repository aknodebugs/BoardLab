// Differenzpaare erkennen: Namen je Schnittstelle, Zielimpedanz, über den Übertrager hinweg, ohne sprechende Netznamen.
//   npx tsx tests/pairs.ts
import { hasEthernet, suggestPairs } from '../src/core/edit/lengths'
import { acrossMagnetics, guessPairs, jackWithMagnetics } from '../src/core/edit/pairGuess'
import { kindOfPair, noPair, pairKind, polarity } from '../src/core/edit/pairKinds'
import { addPair, pairFrom, pairOfNet, partnerOf } from '../src/core/edit/pairMark'
import { planPair } from '../src/core/edit/route/pair'
import { pairsOf } from '../src/core/quality/common'
import { sanitizeRules, rulesOf, skewLimit, type DiffPair } from '../src/core/rules'
import type { Board } from '../src/core/model'
import { schaltung, type P } from './golden/chips'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const nets = (...n: string[]) => ({ ...schaltung([]), nets: ['', ...n], footprints: [] }) as Board
const list = (l: DiffPair[]) => l.map(p => `${p.p}|${p.n}`).sort().join(' ')

console.log('Namen je Schnittstelle')
{
  const cases: [string, string, string, number][] = [
    ['TD+', 'TD-', 'ethernet', 100], ['RD_P', 'RD_N', 'ethernet', 100], ['TRD0+', 'TRD0-', 'ethernet', 100], ['TRD3P', 'TRD3N', 'ethernet', 100], ['MDI1+', 'MDI1-', 'ethernet', 100], ['MDI_P0', 'MDI_N0', 'ethernet', 100],
    ['MX2+', 'MX2-', 'ethernet', 100], ['BI_DA+', 'BI_DA-', 'ethernet', 100], ['BI_DD_P', 'BI_DD_N', 'ethernet', 100], ['ETH_TX+', 'ETH_TX-', 'ethernet', 100], ['ETH_RXP', 'ETH_RXN', 'ethernet', 100],
    ['USB_DP', 'USB_DM', 'usb2', 90], ['USB_DP', 'USB_DN', 'usb2', 90], ['D+', 'D-', 'usb2', 90], ['SSTX+', 'SSTX-', 'usb3', 90], ['USB_SSRXP', 'USB_SSRXN', 'usb3', 90],
    ['CANH', 'CANL', 'can', 120], ['CAN1_H', 'CAN1_L', 'can', 120], ['RS485_A', 'RS485_B', 'rs485', 120], ['RS422_TX+', 'RS422_TX-', 'rs485', 120],
    ['HDMI_D0+', 'HDMI_D0-', 'hdmi', 100], ['TMDS_CLK_P', 'TMDS_CLK_N', 'hdmi', 100], ['PCIE_TXP0', 'PCIE_TXN0', 'pcie', 85], ['LVDS_CLK+', 'LVDS_CLK-', 'lvds', 100], ['CSI_D0_P', 'CSI_D0_N', 'mipi', 100], ['DSI0_CLK_P', 'DSI0_CLK_N', 'mipi', 100], ['SATA_TX+', 'SATA_TX-', 'sata', 100], ['TXP', 'TXN', 'serial', 100]]
  const bad = cases.filter(([p, n, id, ohm]) => { const s = suggestPairs(nets(p, n)); return !(s.length === 1 && s[0].p === p && s[0].n === n && kindOfPair(s[0])?.id === id && kindOfPair(s[0])?.ohm === ohm) })
  ok(!bad.length, `${cases.length} Schreibweisen richtig zugeordnet${bad.length ? ': falsch ' + bad.map(b => b[0]).join(', ') : ''}`)
  const no = nets('LED+', 'LED-', 'MOTOR+', 'MOTOR-', 'VCAP', 'VCAN', 'OUT+', 'OUT-', 'BAT_P', 'BAT_N', 'TXD', 'RXD', 'UART_TX', 'UART_RX', 'STEP', 'STEN', 'GNDP', 'GNDN', 'TX+', 'HDMI_HPD', 'ETH_RST')
  ok(suggestPairs(no).length === 0, `keine falschen Paare: ${list(suggestPairs(no)) || 'keine'}`)
  const all = suggestPairs(nets(...new Set(cases.filter(c => c[1] !== 'USB_DN').flatMap(c => [c[0], c[1]])))); ok(all.length === cases.length - 1 && new Set(all.flatMap(p => [p.p, p.n])).size === 2 * all.length, 'alle auf einer Platine: jedes Netz in genau einem Paar')
  ok(list(suggestPairs(nets('/A/TX+', '/A/TX-', '/B/TX+', '/B/TX-'))) === 'A/TX+|A/TX- B/TX+|B/TX-', 'gleiche Namen auf zwei Blättern bleiben getrennt')
  ok(suggestPairs(nets('D+', 'D−')).length === 1 && polarity('VCAP').length === 0 && !pairKind('LED+'), 'typografisches Minus wird verstanden, LED+ ist keine Schnittstelle')
}

console.log('Wortgrenzen und weitere Schreibweisen')
{
  const none = ['METHOD_P', 'SUPERPOWER_N', 'SCAN_L', 'BUSB_P', 'CLASS_RX', 'PCI_EN_P'].filter(n => ['ethernet', 'pcie', 'can', 'usb2', 'usb3'].includes(pairKind(n)?.id ?? ''))
  ok(!none.length && !suggestPairs(nets('SCANH', 'SCANL')).length, `Kürzel zählen nur als eigenes Wort${none.length ? ': ' + none.join(', ') : ''}`)
  const more: [string, string, string][] = [['TD0+', 'TD0-', 'ethernet'], ['RD1_P', 'RD1_N', 'ethernet'], ['USB_DP1', 'USB_DM1', 'usb2'], ['DP2', 'DM2', 'usb2'], ['RS485-A', 'RS485-B', 'rs485'], ['RS485A', 'RS485B', 'rs485'], ['RS422_Y', 'RS422_Z', 'rs485'], ['ETHTXP', 'ETHTXN', 'ethernet'], ['PET_P0', 'PET_N0', 'pcie'], ['PERP1', 'PERN1', 'pcie'], ['FDCAN1_H', 'FDCAN1_L', 'can']]
  const bad = more.filter(([p, n, id]) => { const s = suggestPairs(nets(p, n)); return !(s.length === 1 && s[0].p === p && s[0].n === n && kindOfPair(s[0])?.id === id) })
  ok(!bad.length, `${more.length} weitere Schreibweisen${bad.length ? ': falsch ' + bad.map(b => b[0]).join(', ') : ''}`)
  const hub = suggestPairs(nets('USB_DP1', 'USB_DM1', 'USB_DP2', 'USB_DM2')); ok(list(hub) === 'USB_DP1|USB_DM1 USB_DP2|USB_DM2' && hub[0].name !== hub[1].name, 'Anschlüsse eines Hubs bleiben auseinander')
  ok(!suggestPairs(nets('USB_PWR+', 'USB_PWR-', 'ETH_LED+', 'ETH_LED-', 'LAN_LED1+', 'LAN_LED1-', 'USB_SENSE+', 'USB_SENSE-')).length, 'Versorgung und LEDs mit USB oder ETH im Namen sind kein Paar')
  ok(suggestPairs(nets('HDMI_OUT+', 'HDMI_OUT-', 'LVDS_OUT_P', 'LVDS_OUT_N', 'USB_REMOTE_DP', 'USB_REMOTE_DM')).length === 3 && !noPair('LVDS_OUT_P') && noPair('OUT+'), 'HDMI_OUT und LVDS_OUT sind weiter Paare')
}

console.log('Schnell und langsam')
{
  const b = nets('CANH', 'CANL', 'TRD0+', 'TRD0-'), [can, eth] = ['CANH', 'TRD0+'].map(p => suggestPairs(b).find(x => x.p === p)!)
  ok(!!kindOfPair(can)?.slow && !kindOfPair(eth)?.slow && skewLimit(can) === 25 && skewLimit(eth) === 0.25 && skewLimit({ ...can, skew: 1 }) === 1, 'CAN darf 25 mm auseinander sein, Ethernet 0,25 mm; ein eigener Wert geht vor')
  ok(planPair({ ...b, pairTargets: { [eth.name]: { ohm: 95 } } } as Board, eth).target === 95 && planPair(b, eth).target === 100, 'eigene Zielimpedanz geht vor')
  const r = { ...rulesOf(b), diffPairs: [{ ...eth, kind: 'can' }] }, back = sanitizeRules(JSON.parse(JSON.stringify(r)))!; ok(back.diffPairs![0].kind === 'can' && !!kindOfPair(back.diffPairs![0])?.slow, 'eingetragene Schnittstelle bleibt im Projekt und geht vor')
  ok(sanitizeRules(JSON.parse(JSON.stringify({ ...r, diffPairs: [{ ...eth, kind: 7 }, { ...eth, name: 'x', kind: 'toString' }] })))!.diffPairs!.every(p => kindOfPair(p)?.id === 'ethernet'), 'unbrauchbare Angabe in der Datei wird überlesen')
}

const PHY = (n: string[]): P => ['U1', 'LAN8720A', 'Package_DFN_QFN:QFN-24', `21/TXP:${n[0]} 20/TXN:${n[1]} 23/RXP:${n[2]} 22/RXN:${n[3]} 1/VDD2A:+3V3 25/VSS:GND`]
const TRAFO = (a: string[], b: string[]): P => ['T1', 'H1102NL', 'Transformer_SMD:Pulse_H1102', `1/TD+:${a[0]} 3/TD-:${a[1]} 6/RD+:${a[2]} 8/RD-:${a[3]} 16/TX+:${b[0]} 14/TX-:${b[1]} 11/RX+:${b[2]} 9/RX-:${b[3]}`]
const RJ = (b: string[]): P => ['J1', 'RJ45', 'Connector_RJ:RJ45_Amphenol', `1:${b[0]} 2:${b[1]} 3:${b[2]} 6:${b[3]} 4:SHLD 5:SHLD 7:SHLD 8:SHLD`]

console.log('Ethernet über den Übertrager')
{
  const chip = ['TXP', 'TXN', 'RXP', 'RXN'], line = ['TX+', 'TX-', 'RX+', 'RX-'], b = schaltung([PHY(chip), TRAFO(chip, line), RJ(line)]), s = suggestPairs(b)
  ok(hasEthernet(b) && s.length === 4 && s.every(p => kindOfPair(p)?.id === 'ethernet'), `vier Paare, alle Ethernet: ${list(s)}`)
  const m = acrossMagnetics(b, s), tx = s.find(p => p.p === 'TXP')!, out = s.find(p => p.p === 'TX+')!
  ok(new Set(s.map(p => p.name)).size === 4, `jedes Paar hat einen eigenen Namen: ${s.map(p => p.name).join(', ')}`)
  ok(m.size === 4 && m.get(tx.name)?.other === out.name && m.get(out.name)?.ref === 'T1', 'Paar vor und hinter dem Übertrager gehören zusammen')
  ok(guessPairs(b).length === 0, 'mit sprechenden Namen bleibt nichts zu vermuten')
}

console.log('Buchse mit eingebautem Übertrager')
{
  const c = ['N$1', 'N$2', 'N$3', 'N$4'], jack = (value: string, [a, b, d, e]: number[]): P => ['J1', value, 'Connector_RJ:' + value, `${a}:${c[0]} ${b}:${c[1]} ${d}:${c[2]} ${e}:${c[3]} 8:GND`], other = (n: string[]): P => ['U1', 'PHY', 'Package_SO:SO-8', n.map((x, i) => `${i + 1}:${x}`).join(' ')]
  const a = schaltung([jack('HR911105A', [1, 2, 3, 6]), other(c)]), g = guessPairs(a)
  ok(list(g.map(x => x.pair)) === 'N$1|N$2 N$3|N$4' && g.every(x => x.kind.id === 'ethernet') && jackWithMagnetics(a, g[0].pair) === 'J1' && !jackWithMagnetics(a, { p: 'GND1', n: 'X' }), `HR911105A: Paare an 1/2 und 3/6 vermutet (${g.map(x => x.why).join('; ')})`)
  const w = guessPairs(schaltung([jack('RJ45_Wuerth_7499010121A', [1, 3, 4, 6]), other(c)])); ok(list(w.map(x => x.pair)) === 'N$1|N$2 N$3|N$4', 'andere Bauform mit eigener Belegung')
  ok(!guessPairs(schaltung([jack('RJ45_MagJack_XY123', [1, 2, 3, 6]), other(c)])).length, 'unbekannte Belegung: keine Vermutung')
}

console.log('Ohne sprechende Netznamen')
{
  const a = ['N$1', 'N$2', 'N$3', 'N$4'], c = ['N$5', 'N$6', 'N$7', 'N$8'], b = schaltung([PHY(a), TRAFO(a, c), RJ(c)]), g = guessPairs(b)
  ok(suggestPairs(b).length === 0 && list(g.map(x => x.pair)) === 'N$1|N$2 N$3|N$4 N$5|N$6 N$7|N$8' && g.every(x => x.kind.id === 'ethernet' && /^Pins/.test(x.why)), `aus Pinnamen und Übertrager: ${g.map(x => `${x.pair.p}/${x.pair.n} (${x.why})`).join('; ')}`)
  const only = guessPairs(schaltung([RJ(c), ['U9', 'Unbekannt', 'Package_SO:SO-8', c.map((n, i) => `${i + 1}:${n}`).join(' ')]])); ok(list(only.map(x => x.pair)) === 'N$5|N$6 N$7|N$8', 'nur die Buchse: Adern 1/2 und 3/6, die zusammengelegten übrigen nicht')
  const usb = schaltung([['J1', 'USB-C', 'Connector_USB:USB_C', '1/D+:N$1 2/D+:N$1 3/D-:N$2 4/D-:N$2 5/GND:GND'], ['R1', '22', 'Resistor_SMD:R_0603', '1:N$1 2:N$3'], ['R2', '22', 'Resistor_SMD:R_0603', '1:N$2 2:N$4'], ['U1', 'MCU', 'Package_QFP:LQFP-48', '1/PA12:N$3 2/PA11:N$4 3/VSS:GND']]), gu = guessPairs(usb)
  ok(list(gu.map(x => x.pair)) === 'N$1|N$2 N$3|N$4' && gu.every(x => x.kind.id === 'usb2') && /hinter R1 und R2/.test(gu[1].why), 'USB über zwei Serienwiderstände hinweg')
  const bus = guessPairs(schaltung([['U1', 'MAX3485', 'Package_SO:SOIC-8', '6/A:N$1 7/B:N$2 5/GND:GND 8/VCC:+3V3'], ['J1', 'Bus', 'TerminalBlock:TB_1x02', '1:N$1 2:N$2']])); ok(bus.length === 1 && !!bus[0].kind.slow, 'RS-485-Transceiver: A und B, als langsam eingestuft')
  const op = guessPairs(schaltung([['U1', 'LM358', 'Package_SO:SOIC-8', '3/+:N$1 2/-:N$2 1/OUT:N$3 4/V-:GND 8/V+:+5V'], ['R1', '10k', 'Resistor_SMD:R_0603', '1:N$1 2:N$4'], ['R2', '10k', 'Resistor_SMD:R_0603', '1:N$2 2:N$3'], ['LED1', 'LED', 'LED_SMD:LED_0603', '1/K:N$4 2/A:N$3']])); ok(op.length === 0, 'Operationsverstärker, LED: kein Verdacht')
  const taken = { ...b, rules: { ...rulesOf(b), diffPairs: [g[0].pair] } } as Board; ok(guessPairs(taken).length === 3 && pairsOf(taken).some(x => x.listed && x.pair.kind === 'ethernet'), 'übernommenes Paar wird nicht noch einmal vorgeschlagen')
}
console.log('Von Hand eintragen')
{
  const s = nets('/USB_DP', '/USB_DM', '/SPI/A', '/SPI/B'), q = pairFrom(s, 'SPI/A', '/SPI/B'); ok(partnerOf(s, '/USB_DP')?.n === 'USB_DM' && !!q && pairOfNet(addPair(s, q), '/SPI/B')?.name === q.name && q.n === 'SPI/B', 'Netznamen mit führendem Schrägstrich')
  const b = nets('USB_DP', 'USB_DM', 'A', 'B', 'GND', '+5V')
  const u = pairFrom(b, 'USB_DM', 'USB_DP'); ok(u?.p === 'USB_DP' && u.n === 'USB_DM' && kindOfPair(u)?.id === 'usb2', 'bekannte Namen: Rolle und Schnittstelle stimmen, egal was zuerst gewählt war')
  const x = pairFrom(b, 'A', 'B')!; ok(x.p === 'A' && x.n === 'B' && !kindOfPair(x), 'fremde Namen: Paar ohne erfundene Schnittstelle')
  ok(!pairFrom(b, 'A', 'A') && !pairFrom(b, 'A', 'GND') && !pairFrom(b, '', 'A'), 'kein Paar mit sich selbst, mit Masse oder ohne Netz')
  const c = addPair(b, x); ok(pairOfNet(c, 'b')?.name === x.name && !pairFrom(c, 'A', 'USB_DP') && !partnerOf(c, 'A') && partnerOf(c, 'USB_DP')?.n === 'USB_DM' && !b.rules?.diffPairs?.length, 'vergebene Netze werden nicht noch einmal angeboten, der Partner am Namen schon')
}
console.log(failed ? `\n${failed} Fehler` : '\nDifferenzpaare: alles in Ordnung'); process.exit(failed ? 1 : 0)
