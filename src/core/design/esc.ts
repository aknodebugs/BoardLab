// Anschlüsse für fertige Regler (ESC) bürstenloser Motoren: Die Platine liefert nur das Steuersignal und die gemeinsame Masse.
// Der Motorstrom läuft nie über die Platine – wie viel ein ESC zieht, steht erst mit Motor, Propeller und Akku fest.
import type { BlockNet, BlockPart, CircuitBlock } from '../schematic/blocks'

export const ESC_MAX = 8
/** Zahl der Regler aus dem Wunsch: „4 ESC", „6 bürstenlose Motoren"; Drohne ohne Zahl = 4 */
export function escCount(text: string, motors = 0): number {
  const t = text.toLowerCase(), m = /(?<![\wäöüß.,])(\d)\s*(?:x\s*)?(?:escs?\b|brushless|bürstenlos)/.exec(t)
  return Math.min(ESC_MAX, m && +m[1] > 0 ? +m[1] : motors > 0 ? motors : /hexa/.test(t) ? 6 : /drohne|drone|copter/.test(t) ? 4 : 1)
}

/**
 * Stecker eines Reglers, 2,54 mm, in der üblichen Folge des Servokabels: Signal, +5 V, Masse (Richtwert – die Folge am Kabel prüfen).
 * feed: Netz am mittleren Pin, wenn der 5-V-Ausgang (BEC) dieses Reglers die Platine speist; sonst bleibt der Pin offen.
 */
export function escPlugBlock(k: number, feed?: string): CircuitBlock {
  const nets: BlockNet[] = [
    { name: `ESC${k}`, kind: 'port', pins: ['J.1'], descr: 'Steuersignal 3,3 V' },
    ...(feed ? [{ name: feed, kind: 'port', pins: ['J.2'], descr: '5 V vom BEC des Reglers' } as BlockNet] : []),
    { name: 'GND', kind: 'power', pins: ['J.3'] }
  ]
  return {
    id: `j_esc${k}`, title: `ESC ${k} (Signal${feed ? ', 5 V vom BEC' : ''}, Masse)`, descr: `Stiftleiste 3-polig für einen fertigen Regler: 1 Signal, 2 +5 V (${feed ? 'speist die Platine' : 'nicht verbunden'}), 3 Masse.`,
    parts: [{ key: 'J', symbol: 'Connector_Generic:Conn_01x03', value: `ESC ${k}`, footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', at: [0, 0], board: [0, 0, 0] }],
    nets, ...(feed ? {} : { nc: ['J.2'] }),
    notes: ['Reihenfolge Signal, Plus, Masse: am Kabel des Reglers prüfen, sie ist nicht genormt.', feed ? 'Nur dieser eine Regler speist die Platine. Bei den anderen bleibt der mittlere Pin offen, sonst arbeiten mehrere BEC gegeneinander.' : 'Der mittlere Pin bleibt offen: Die 5 V mehrerer Regler dürfen nicht zusammengeschaltet werden, und die Platine hat eine eigene Versorgung.']
  }
}

/** 10 kΩ nach Masse an jeder Signalleitung: Solange der Controller startet, sieht kein Regler zufällige Impulse. */
export function escPullBlock(n: number): CircuitBlock {
  return {
    id: 'esc_pull', title: 'Ruhepegel der ESC-Signale', descr: 'Je Signal 10 kΩ nach Masse, damit die Regler beim Start keine Impulse sehen.',
    parts: Array.from({ length: n }, (_, i): BlockPart => ({ key: `R${i + 1}`, symbol: 'Device:R', value: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', lcsc: 'C25804', at: [i * 6, 0], rot: 90, board: [i * 2, 0, 90] })),
    nets: [...Array.from({ length: n }, (_, i): BlockNet => ({ name: `ESC${i + 1}`, kind: 'port', pins: [`R${i + 1}.1`] })), { name: 'GND', kind: 'power', pins: Array.from({ length: n }, (_, i) => `R${i + 1}.2`) }],
    notes: ['Ein Regler ohne gültiges Signal bleibt gesperrt; das ist am gewählten Typ zu prüfen, bevor Propeller montiert werden.']
  }
}
