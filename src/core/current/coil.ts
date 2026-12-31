// Leistung von Relaisspulen. Vollständig ist ein Spulenstrom nur, wenn die Reihe hier mit Datenblatt steht: Übliche Printrelais brauchen
// zwischen 0,1 W (Signalrelais) und etwa 1 W (30-A-Relais), ein mittlerer Wert für alle wäre für manche Platine dreimal zu klein.
/** Reihe am Typ → Nennleistung der Spule (W). Toleranz des Spulenwiderstands laut allen Blättern ± 10 %. Gelesen am 31.12.2026 */
const COILS: [RegExp, number, string][] = [
  // Songle SRD: Kennbuchstabe L hinter der Dichtungsart 0,36 W, D 0,45 W (48 V 0,51 W); fehlt er, gilt der größere Wert
  [/SRD\S*48V\S*-[SF]?D/, 0.51, 'Songle SRD, Coil Data Chart'], [/SRD\S*\d+V?(DC)?-?[SF]?L/, 0.36, 'Songle SRD, Coil Data Chart'], [/\bSRD-?(S-)?\d/, 0.45, 'Songle SRD, Coil Data Chart'],
  [/G2RL-?\d*A?\d?(-E)?-H/, 0.25, 'Omron G2RL (J117), Coil ratings'], [/G2RL/, 0.43, 'Omron G2RL (J117), Coil ratings, 0,40 bis 0,43 W'],
  [/G5V-?1/, 0.15, 'Omron G5V-1 (K046), Coil ratings'], [/G5V-?2-?H/, 0.3, 'Omron G5V-2-H1, Coil ratings, 0,15 bis 0,30 W'], [/G5V-?2/, 0.58, 'Omron G5V-2, Coil ratings, 0,50 bis 0,58 W'],
  [/G6K/, 0.11, 'Omron G6K (K106), Coil ratings, 0,10 bis 0,11 W'], [/G5Q-?1?4?A/, 0.2, 'Omron G5Q (J155), Coil ratings, Schließer'], [/G5Q/, 0.4, 'Omron G5Q (J155), Coil ratings']
]
/** Ohne Datenblatt: übliche Leistung und Größe der größten üblichen Printrelais (Richtwerte, W). Der Abstand bleibt als „nicht bekannt" stehen */
export const COIL_ANY: { typ: number; max: number } = { typ: 0.4, max: 1 }
export function coilOf(text: string): { w: number; src: string } | undefined {
  const t = text.toUpperCase(), k = COILS.find(([re]) => re.test(t)); if (k) return { w: k[1], src: `Datenblatt ${k[2]}` }
  // Eine Leistung bis 3 W im Wert („Relais 12V 0,4W") nennt die Spule, die Kontakte stehen in Ampere
  const m = /(?:^|[^\d.])(\d(?:\.\d+)?)\s*(M?)W(?![A-Z0-9])/.exec(t.replace(/(\d),(\d)/g, '$1.$2')) ?? /(?:^|[^\d.])(\d{2,3})\s*(M)W(?![A-Z0-9])/.exec(t), w = m ? +m[1] * (m[2] ? 1e-3 : 1) : 0
  return w >= 0.05 && w <= 3 ? { w, src: 'Leistung im Wert des Relais' } : undefined
}
