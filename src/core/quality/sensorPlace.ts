// Temperaturfühler, der ein Leistungsteil überwachen soll, aber weit davon entfernt sitzt. Wie viel von der Übertemperatur bei ihm ankommt, folgt aus der
// Wärmeausbreitung im Kupfer der Platine: θ(r) ~ K0(r / L) mit L = √(k·t / 2h) (dünne Platte, Kühlung an beiden Seiten).
import { isPin, type Board, type Footprint } from '../model'
import { ownSink } from '../parts/heatsink'
import { polyArea } from '../geom'
import { isInner } from '../edit/layers'
import { isFet, prefix, type LimitCtx } from '../review/derating'
import { judged } from '../review/outcome'
import { namedSensors, sensorWords } from '../review/subjects'
import { switchesOf } from '../review/switches'
import { regulatorNets } from '../review/voltages'
import { de } from '../review/valueRules'

/** Kupfer 385 W/(m·K), FR4 0,3 W/(m·K), Kühlung an freier Luft je Seite 10 W/(m²·K) (Richtwerte) */
const K_CU = 385, K_FR4 = 0.3, H = 10
/** Anteil der Übertemperatur, der beim Fühler ankommen muss: darunter warnen bzw. hinweisen (Richtwerte). Bei einem Drittel steht der Transistor bei
 *  120 °C, wenn der Fühler in 40 °C Umgebung erst 67 °C sieht; eine übliche Abschaltschwelle von 80 bis 90 °C kommt dann zu spät */
const WARN = 1 / 3, NOTE = 0.45
/** Was der Name meint → welche Bauteile. Nur eindeutige Kürzel; steht der Bezeichner eines Teils im Namen (TEMP_Q1), ist es genau dieses. Jeder andere sprechende Name bleibt offen */
const isReg = (c: LimitCtx, f: Footprint) => /^(U|IC|VR|PS)$/.test(prefix(f)) && !!regulatorNets(c.board, f, c.gnd, c.roles(f)), word = (t: string) => new RegExp(`(^|[_\\-. ])(${t})\\d*([_\\-. ]|$)`)
const MEANS: { re: RegExp; what: string; pick: (c: LimitCtx, f: Footprint, fet: boolean) => boolean; /** Die Wärme kommt über einen Kühlkörper, nicht über die Platine */ sink?: true }[] = [
  { re: word('FETS?|MOS(FETS?)?|T?IGBT|BR(I|UE)DGE|BR(Ü|UE)CKE|ENDSTUFEN?|POWER_?STAGE|PWR_?STAGE'), what: 'den Leistungstransistoren', pick: (_, _f, fet) => fet },
  { re: word('REG|LDO|BUCK|BOOST|DCDC|WANDLER|REGLER'), what: 'dem Regler', pick: (c, f) => isReg(c, f) },
  { re: word('TRAFO|XFMR|TRANSFORMER'), what: 'dem Übertrager', pick: (_, f) => /^(T|TR)$/.test(prefix(f)) }, { re: word('COIL|CHOKE|DROSSEL|SPULE'), what: 'der Spule', pick: (_, f) => /^L$/.test(prefix(f)) },
  { re: word('K(UE|Ü)HLK(OE|Ö)RPER|HEAT_?SINK|HS|SINK'), what: 'den Teilen am Kühlkörper', pick: (_, f, fet) => ownSink(f) !== undefined || fet, sink: true }, { re: word('LEISTUNG|POWER|PWR'), what: 'den Leistungsteilen', pick: (c, f, fet) => fet || isReg(c, f) }
]
/** Modifizierte Besselfunktion K0 (Abramowitz/Stegun 9.8.5 und 9.8.6) */
export function k0(x: number): number {
  if (x <= 2) { const t = x * x / 4, i = (x / 3.75) ** 2, i0 = 1 + i * (3.5156229 + i * (3.0899424 + i * (1.2067492 + i * (0.2659732 + i * (0.0360768 + i * 0.0045813))))); return -Math.log(x / 2) * i0 - 0.57721566 + t * (0.4227842 + t * (0.23069756 + t * (0.0348859 + t * (0.00262698 + t * (0.0001075 + t * 0.0000074))))) }
  const y = 2 / x; return Math.exp(-x) / Math.sqrt(x) * (1.25331414 + y * (-0.07832358 + y * (0.02189568 + y * (-0.01062446 + y * (0.00587872 + y * (-0.0025154 + y * 0.00053208))))))
}
/** Ausbreitungslänge (mm) aus Kupferdicke und Bedeckung der Lagen */
export function spreadLength(b: Board): number {
  const area = Math.max(1, (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY)), cu = b.copperLayers.reduce((s, l) => {
    const fill = Math.min(1, b.zones.filter(z => z.layer === l).reduce((q, z) => q + z.polys.reduce((p, o) => p + Math.abs(polyArea(o)), 0), 0) / area); return s + (b.copperThickness?.[l] ?? (isInner(l) ? 0.0152 : 0.035)) * fill
  }, 0)
  return Math.sqrt((K_CU * cu + K_FR4 * 1.6) * 1e-3 / (2 * H)) * 1e3
}

const what = 'Platz des Temperaturfühlers'
export const sensorPlace = judged([{ what, rules: ['sensor-place'], of: namedSensors }], x => {
  const { limits: c, add, open, prove } = x, board = c.board, sensors = namedSensors(x); if (!sensors.length) return
  let L: number | undefined
  for (const s of sensors) {
    const said = sensorWords(c, s), own = c.parts.filter(f => f !== s && said.some(q => q.words.includes(f.ref))), names = said.map(q => q.text), known = MEANS.find(q => names.some(n => q.re.test(n.replace(/^(NTC|TEMP|T|TH|RT)(?=[A-Z]{3})/, '$1_')))), m = own.length ? { what: own.map(f => f.ref).join(' und '), pick: (_: LimitCtx, f: Footprint) => own.includes(f), sink: undefined } : known
    if (!m) { open.push({ what, why: `„${said[0].words[0]}“ lässt sich keinem Teil auf der Platine zuordnen`, ref: s.ref }); continue }
    // Leistungstransistoren: mit Last am Drain, nicht die kleinen Schalter für Gates und LEDs
    const hot = c.parts.filter(f => f !== s && f.pads.some(isPin) && m.pick(c, f, isFet(c, f) && switchesOf(c).some(q => q.f === f && !!q.d) && c.pk(f).l * c.pk(f).w >= 12)); if (!hot.length) { open.push({ what, why: `${m.what.replace(/^(den|dem|der) /, '')} zum Namen nicht gefunden`, ref: s.ref }); continue }
    if (hot.some(f => ownSink(f) !== undefined)) { open.push({ what, why: 'die Teile sitzen auf einem Kühlkörper, der Wärmeweg läuft nicht über die Platine', ref: s.ref }); continue }
    if (!board.outline.length || [s, ...hot].some(f => !Number.isFinite(f.at.x))) { open.push({ what, why: 'Platinenumriss oder Lage der Teile fehlt', ref: s.ref }); continue }
    L ??= spreadLength(board)
    const r = hot.map(f => ({ f, d: Math.hypot(f.at.x - s.at.x, f.at.y - s.at.y), a: Math.sqrt(c.pk(f).l * c.pk(f).w / Math.PI) })).sort((p, q) => p.d - q.d)[0]; if (r.d <= r.a + 3) { prove(s.ref, []); continue }
    const share = Math.min(1, k0(r.d / L) / k0(Math.max(0.5, r.a) / L)); if (share >= NOTE) { prove(s.ref, []); continue }
    if (m.sink) { open.push({ what, why: `${de(r.d, 0)} mm bis ${r.f.ref}; nach dem Namen misst er am Kühlkörper, dieser Wärmeweg ist nicht gerechnet`, ref: s.ref }); continue }
    add(share < WARN ? 'warn' : 'info', 'sensor-place', `${s.ref} (${names[0]}): ${de(r.d, 0)} mm bis ${r.f.ref}, dort kommt nur etwa ${de(100 * share, 0)} % der Erwärmung an`, `Dem Namen nach soll ${s.ref} an ${m.what} messen. Das nächste solche Teil ist ${r.f.ref} (${r.f.value}) in ${de(r.d, 1)} mm. Mit dem Kupfer dieser Platine kommen dort im eingeschwungenen Zustand rund ${de(100 * share, 0)} % der Übertemperatur an, bei einer kurzen Überlast noch weniger. Eine Abschaltung nach diesem Fühler kommt zu spät. Den Fühler dicht neben ${r.f.ref} setzen, am besten auf dieselbe Kupferfläche oder daneben auf Masse mit Vias.`, `Wärmeausbreitung in einer dünnen Platte, Ausbreitungslänge ${de(L, 0)} mm aus dem Kupfer der Platine, Kühlung ${H} W/(m²·K) je Seite (Richtwert)`, [s.ref, r.f.ref], s.at)
  }
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const SENSOR_INFO: Record<string, [checked: string, limit: string]> = {
  'sensor-place': ['Abstand des Temperaturfühlers zu dem Leistungsteil, das sein Name nennt', 'mindestens ein Drittel der Erwärmung kommt an, Hinweis unter 45 % (Richtwert)']
}
