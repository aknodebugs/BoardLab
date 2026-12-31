// Fertigstellen: was eine Platine zum Bauen, Anschließen und Messen auf dem Kupfer und im Druck braucht – Bezeichner neben ihren Bauteilen,
// Klemmenbelegung, Name mit Version und Datum, Prüfpunkte, Passermarken. build_design setzt das von selbst (finish: false lässt es weg).
// Von selbst Gesetztes ist gekennzeichnet (TextItem.auto, Zusatzangabe Auto) und wird vor dem Umräumen entfernt und danach neu gesetzt;
// eigene Texte und Prüfpunkte des Nutzers bleiben unberührt. Rein: Das Datum kommt von außen.
import type { Board, Footprint, Side, TextItem, Vec2 } from '../model'
import { applyFiducials, fiducialNeed, fiducialPlan } from '../edit/fiducials'
import { bodyBox, footprintBox } from '../edit/edit'
import { newText } from '../edit/finish'
import { tidySilk } from '../edit/silkTidy'
import { printableSilk } from '../edit/silkWidth'
import { arrangeRefs, hideLabels, isRefText, textBox, type Box, type SideBox } from '../edit/labels'
import { applyTestPoint, testPointPlan } from '../edit/testpoints'
import { padOutline } from '../geom'
import { GND_RE } from '../netNames'
import { keyWord as keyWordOf, padWords, readAt } from './labels'
import { labelVolts } from './netVolts'
import { netVoltages } from '../review/voltages'
import { boxInOutline, isConnector, mouthOf } from './place'
import { isRectBoard } from '../schematic/toBoard'
import { hasArms, motorPlugs } from './layout/keep'
import { bodyPoly, isSlanted, overlaps, slantTexts, textPoly } from './slantText'

export interface FinishParts { texts?: boolean; testpoints?: boolean; fiducials?: boolean }
export interface FinishReport { texts: string[]; testpoints: string[]; fiducials: number; missing: string[] }
/** Prüfpunkte, die beim Einschalten und Programmieren gebraucht werden, höchstens so viele */
const TP_MAX = 8
const de = (v: number) => (Math.round(v * 10) / 10).toString().replace('.', ',')
const bare = (n: string) => n.replace(/^\//, '')

/** Aufdruck der Eingangsspannung: Nennspannung; ist nur ein weiter Bereich bekannt (12–24 V), der Bereich statt des Höchstwerts */
function printVolts(board: Board, v: number): string {
  const x = Object.values(board.netVolts ?? {}).find(x => x.nom === v && x.max > x.min)
  if (!x || x.nom < x.max) return `+${de(v)}V`
  const n = labelVolts(x.min, x.max); return n ? `+${de(n)}V` : `${de(x.min)}-${de(x.max)}V`
}
/** Kurzer Aufdruck für einen Anschluss: „+24V", „GND", „AUS1 +", „CANH", „A", „E3". */
export function pinText(board: Board, net: number, volts = netVoltages(board)): string {
  const n = bare(board.nets[net] ?? '')
  if (!net || !n) return ''
  if (GND_RE.test(n)) return 'GND'
  let m: RegExpExecArray | null
  if ((m = /^LOAD(\d+)_([NP])$/.exec(n))) return `AUS${m[1]}${m[2] === 'N' ? '-' : '+'}`
  if ((m = /^M(\d+)_(?:OUT)?([AB12])$/.exec(n))) return `M${m[1]}${m[2] === '1' ? 'A' : m[2] === '2' ? 'B' : m[2]}`
  if ((m = /^DI(\d+)_IN$/.exec(n))) return `E${m[1]}`
  if (n === 'DI_COM') return 'COM'
  // Anschlüsse aus io.ts: Wort statt Netzname
  if (n === 'ESTOP_IN') return 'NOT-AUS'
  if (n === 'ANA_3V3') return '+3V' // hinter PTC und Schottky-Diode bleiben rund 3 V, siehe io.ts
  if ((m = /^AIN(\d+)_X$/.exec(n))) return `ANA${m[1]}`
  if ((m = /^NTC(\d+)_X$/.exec(n))) return `NTC${m[1]}`
  if ((m = /^ST(\d+)_([AB])([12])$/.exec(n))) return `MOT${m[1]} ${m[2]}${m[3]}`
  if ((m = /^FAN\d+_(12V|CTRL)$/.exec(n))) return m[1] === '12V' ? '+12V' : 'PWM'
  if (/^FAN_SENSE(?:_\d+)?$/.test(n)) return 'TACHO'
  if ((m = /^REL\d+_(COM|NO|NC)$/.exec(n))) return m[1]
  if ((m = /^RS485_([AB])$/.exec(n))) return m[1]
  if ((m = /^\+?(\d+)V(\d*)$/.exec(n))) return `+${m[1]}${m[2] ? ',' + m[2] : ''}V`
  // Nennwert, nicht der Höchstwert, mit dem die Prüfungen rechnen; am Netz vor Sicherung und Verpolschutz gilt der von VIN
  const nom = (k: string) => Object.entries(board.netVolts ?? {}).find(([x]) => bare(x) === k)?.[1].nom
  if (/^(VIN|VIN_RAW|VIN_EXT|DI_FUSED)$/.test(n)) { const v = nom(n) ?? nom('VIN') ?? nom('VIN_RAW') ?? nom('VIN_EXT') ?? volts.get(net)?.v; return v ? printVolts(board, v) : n === 'DI_FUSED' ? 'E+' : 'VIN' }
  if (n === 'VBUS') return '+5V'
  if (/^(VBAT|V_BAT_RAW|V_BAT_IN)$/.test(n)) return 'BAT+'
  if (n === 'BAT_N') return 'BAT-'
  if ((m = /^LED_DATA(\d*)$/.exec(n))) return `DATA${m[1]}`
  if (n === 'VMOT_RAW') return 'VMOT'
  if ((m = /^M(\d+)_N$/.exec(n))) return `M${m[1]}-`
  return n.replace(/^(ESP|MCU|AVR|RFID|USB|SIG)_/, '').slice(0, 9)
}

/** Von selbst Gesetztes wieder entfernen (vor dem Umräumen) */
export function stripFinish(b: Board): Board {
  const auto = (f: Footprint) => f.props.Auto === 'finish'
  if (!hasFinish(b)) return b
  return { ...b, texts: b.texts.filter(t => !t.auto), footprints: b.footprints.filter(f => !auto(f)), edited: true }
}
export const hasFinish = (b: Board): boolean => b.texts.some(t => t.auto) || b.footprints.some(f => f.props.Auto === 'finish')

const hit = (a: Box, b: Box, m = 0) => a.minX < b.maxX + m && a.maxX > b.minX - m && a.minY < b.maxY + m && a.maxY > b.minY - m
const boxOf = (pts: Vec2[], m = 0): Box => ({ minX: Math.min(...pts.map(p => p.x)) - m, minY: Math.min(...pts.map(p => p.y)) - m, maxX: Math.max(...pts.map(p => p.x)) + m, maxY: Math.max(...pts.map(p => p.y)) + m })
/** Körper mit etwas Rand: Unter dem Bauteil wäre Druck verdeckt, in seinem Hof nicht (das Antennenfeld eines Moduls ist frei bedruckbar) */
const solid = (f: Footprint): Box => { const [minX, minY, maxX, maxY] = bodyBox(f); return { minX: minX - 0.2, minY: minY - 0.2, maxX: maxX + 0.2, maxY: maxY + 0.2 } }
const fpBox = (f: Footprint): Box => { const [minX, minY, maxX, maxY] = footprintBox(f); return { minX, minY, maxX, maxY } }

/** Was auf einer Seite im Weg ist: Pads, Bohrungen und Vias ohne Lack, Bauteile, Beschriftung. */
function obstacles(b: Board, side: Side, vias = true, refs = true) {
  const s = side === 'top' ? 'F' : 'B', pads: Box[] = [], bodies: { box: Box; ref: string }[] = [], texts: Box[] = []
  for (const f of b.footprints) {
    for (const p of f.pads) if (p.type === 'np_thru' || p.type === 'thru' || p.layers.some(l => l === `${s}.Cu` || l === `${s}.Mask`)) pads.push(boxOf(padOutline(p), 0.15))
    if (f.side === side) bodies.push({ box: solid(f), ref: f.ref })
    if (refs) for (const t of f.texts) if (t.layer === `${s}.SilkS` && t.text.trim()) texts.push(textBox(t))
  }
  // Vias liegen unter Lack: Druck darüber ist nur die zweite Wahl
  if (vias) for (const v of b.vias) pads.push({ minX: v.at.x - v.d / 2, minY: v.at.y - v.d / 2, maxX: v.at.x + v.d / 2, maxY: v.at.y + v.d / 2 })
  for (const t of b.texts) if (t.layer === `${s}.SilkS` && t.text.trim()) texts.push(textBox(t))
  const frame = b.bbox, plain = isRectBoard(b)
  return {
    // freier Umriss (Rahmen mit Armen, Ausschnitte): der ganze Text muss auf der Platine liegen
    free: (x: Box, own?: string) => (plain || boxInOutline([x.minX - 0.3, x.minY - 0.3, x.maxX + 0.3, x.maxY + 0.3], b.outline)) && x.minX > frame.minX + 0.3 && x.minY > frame.minY + 0.3 && x.maxX < frame.maxX - 0.3 && x.maxY < frame.maxY - 0.3
      && !pads.some(q => hit(x, q)) && !texts.some(q => hit(x, q, 0.15)) && !bodies.some(q => q.ref !== own && hit(x, q.box)),
    add: (x: Box) => { texts.push(x) },
    /** steht zwischen Anschluss und Text ein anderes Bauteil, liest man den Text an diesem */
    between: (own: string, a: Box, x: Box) => { const c: Box = a.maxX < x.minX || x.maxX < a.minX ? { minX: Math.min(a.maxX, x.maxX), maxX: Math.max(a.minX, x.minX), minY: (x.minY + x.maxY) / 2 - 0.05, maxY: (x.minY + x.maxY) / 2 + 0.05 } : { minY: Math.min(a.maxY, x.maxY), maxY: Math.max(a.minY, x.minY), minX: (x.minX + x.maxX) / 2 - 0.05, maxX: (x.minX + x.maxX) / 2 + 0.05 }; return bodies.some(q => q.ref !== own && hit(c, q.box)) }
  }
}
const text = (t: string, at: Vec2, size: number, layer: string, rot = 0): TextItem => ({ ...newText(t, at, size, layer, rot), thickness: Math.max(0.15, size * 0.15), justify: 'center', auto: true })

/** Belegung an jeden Anschluss drucken: neben das Bauteil, auf der Höhe seines Pins. Ohne Platz bleibt der Anschluss offen (missing). */
function terminalTexts(b0: Board, rep: FinishReport, only?: Set<string>): Board {
  let b = b0
  const volts = netVoltages(b)
  // Klemmen zuerst, Lötbrücken danach: Deren Aufdruck darf nicht neben einem Anschluss landen, zu dem er nicht gehört
  // Taster für Neustart und Programmieren: Wer die Platine in Betrieb nimmt, muss sie auseinanderhalten
  const keyWord = (f: Footprint) => keyWordOf(b0, f), words = padWords(b0, n => pinText(b0, n, volts)), own = (t: TextItem) => readAt(words, t)?.word === t.text
  const cellNote = b0.footprints.some(f => /BQ2407|MCP7383|TP405/i.test(f.value)) ? 'Li-Ion 4,2V' : ''
  const isJumper = (f: Footprint) => !!keyWord(f) || /SolderJumper/i.test(f.lib) || /^JP\d/.test(f.ref)
  for (const f of [...b0.footprints.filter(f => !isJumper(f)), ...b0.footprints.filter(isJumper)]) {
    if (only && !only.has(f.ref)) continue
    const jumper = isJumper(f)
    if (!jumper && (!isConnector(f) || /USB|^Module:|RaspberryPi|Connector_Card/i.test(f.lib + (f.props.FootprintId ?? '')))) continue
    const side = f.side, layer = side === 'top' ? 'F.SilkS' : 'B.SilkS', ob = obstacles(b, side, true, false), box = fpBox(f), c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    if (jumper) {
      const w = keyWord(f) || f.value || f.ref
      let done = false
      // waagerecht oder gedreht an jede der vier Seiten, auch an ein Ende gerückt; Vias unter Lack erst, wenn es sonst nicht passt
      for (const o2 of [ob, obstacles(b, side, false, false)]) for (const size of [0.9, 0.8]) for (const rot of [0, 90]) for (const g of [0.3, 0.8, 1.4]) for (const slide of [0, -0.7, 0.7]) for (const s of ['top', 'bottom', 'left', 'right']) {
        if (done) continue
        const q = textBox(text(w, { x: 0, y: 0 }, size, layer, rot)), hw = (q.maxX - q.minX) / 2, hh = (q.maxY - q.minY) / 2, up = s === 'top' || s === 'bottom'
        const at = up ? { x: c.x + slide * hw, y: s === 'top' ? box.minY - g - hh : box.maxY + g + hh } : { x: s === 'left' ? box.minX - g - hw : box.maxX + g + hw, y: c.y + slide * hh }
        const t = text(w, at, size, layer, rot); if ((words.some(x => x.word === w) && !own(t)) || !o2.free(textBox(t), f.ref) || o2.between(f.ref, box, textBox(t))) continue
        b = { ...b, texts: [...b.texts, t], edited: true }; ob.add(textBox(t)); done = true
      }
      if (done) rep.texts.push(`${f.ref}: ${w}`); else rep.missing.push(`${f.ref}: kein Platz für den Aufdruck „${w}"`)
      continue
    }
    const pins = f.pads.filter(p => p.net > 0 && p.type !== 'np_thru' && p.num).filter((p, i, a) => a.findIndex(q => q.num === p.num) === i)
    const labels = pins.map(p => ({ at: p.at, t: pinText(b, p.net, volts) })).filter(p => p.t)
    if (labels.length < 1 || labels.length > 24) continue
    if (isSlanted(f)) {
      const got = slantTexts(b, b.footprints.findIndex(g => g.ref === f.ref), labels, f.pads.some(p => p.type === 'thru') ? [side, side === 'top' ? 'bottom' : 'top'] : [side], text, t => isRefText(f.ref, t) || b.footprints.some(g => isRefText(g.ref, t)))
      b = { ...b, texts: [...b.texts, ...got.filter((t): t is TextItem => !!t)], edited: true }
      if (got.some(Boolean)) rep.texts.push(`${f.ref}: ${labels.flatMap((p, n) => got[n] ? [p.t + (got[n]!.layer === layer ? '' : ' (Rückseite)')] : []).join(' ')}`)
      if (!got.every(Boolean)) rep.missing.push(`${f.ref}: ohne Aufdruck ${labels.filter((_, n) => !got[n]).map(p => p.t).join(', ')} (kein Platz im Druck)`)
      continue
    }
    const spanX = Math.max(...pins.map(p => p.at.x)) - Math.min(...pins.map(p => p.at.x)), spanY = Math.max(...pins.map(p => p.at.y)) - Math.min(...pins.map(p => p.at.y))
    // Reihe senkrecht: Texte waagerecht links oder rechts daneben; Reihe waagerecht: darüber oder darunter, bei Platzmangel gedreht
    const vertical = spanY > spanX, pitch = labels.length > 1 ? Math.min(...labels.map((p, i) => Math.min(...labels.filter((_, k) => k !== i).map(q => Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y))))) : 5
    const mouth = mouthOf(f), sides = (vertical ? ['right', 'left'] : ['top', 'bottom']).filter(s => s !== mouth)
    // Reihe für Reihe: erst alle Anschlüsse in einer Flucht, sonst jeder für sich etwas weiter weg, zuletzt auf der Rückseite
    const set = (names: typeof labels, size: number, s: string, gap: number, lay: string, ok: (x: Box) => boolean, upright = false): TextItem[] => {
      const out: TextItem[] = [], taken: Box[] = []
      for (const p of names) {
        const probe = textBox(text(p.t, { x: 0, y: 0 }, size, lay)), w = probe.maxX - probe.minX, h = probe.maxY - probe.minY
        const turn = vertical ? upright && w < pitch - 0.35 : w > pitch - 0.35, len = turn !== vertical ? w : h
        const at = vertical ? { x: s === 'right' ? box.maxX + gap + len / 2 : box.minX - gap - len / 2, y: p.at.y } : { x: p.at.x, y: s === 'top' ? box.minY - gap - len / 2 : box.maxY + gap + len / 2 }
        const t = text(p.t, at, size, lay, turn ? 90 : 0), x = textBox(t)
        if (ok(x) && own(t) && !taken.some(q => hit(q, x, 0.1))) { out.push(t); taken.push(x) }
      }
      return out
    }
    let best: TextItem[] = []
    const ends = new Set<(typeof labels)[number]>()
    const has = (p: (typeof labels)[number]): boolean => ends.has(p) || best.some(t => t.text === p.t && Math.abs(vertical ? t.at.y - p.at.y : t.at.x - p.at.x) < 0.01)
    const rear = new Set<string>()
    const loose = obstacles(b, side, false, false)
    for (const o2 of [ob, loose]) for (const size of [1, 0.9, 0.8]) for (const s of sides) for (const gap of [0.3, 0.8, 1.4, 2]) for (const upright of vertical ? [false, true] : [false]) if (best.length < labels.length) { const got = set(labels, size, s, gap, layer, x => o2.free(x, f.ref) && !loose.between(f.ref, box, x), upright); if (got.length > best.length) best = got }
    // einzelne fehlende Anschlüsse: bis 4 mm weg, solange nichts dazwischen liegt
    if (best.length < labels.length) for (const p of labels.filter(p => !best.some(t => t.text === p.t && Math.abs(vertical ? t.at.y - p.at.y : t.at.x - p.at.x) < 0.01))) {
      const got = [0.3, 0.8, 1.4, 2, 2.6, 3.2, 3.8].flatMap(gap => sides.flatMap(s => (vertical ? [false, true] : [false]).map(up => set([p], 0.8, s, gap, layer, x => loose.free(x, f.ref) && !loose.between(f.ref, box, x) && !best.some(t => hit(textBox(t), x, 0.1)), up)[0]))).find(Boolean)
      if (got) best = [...best, got]
    }
    // Anschluss am Ende der Reihe: seitlich neben dem Gehäuse, auf der Höhe seines Pins – auch das gehört eindeutig zu ihm
    const along = (p: Vec2) => vertical ? p.y : p.x
    if (best.length < labels.length && labels.length > 1) {
      const row = [...labels].sort((p, q) => along(p.at) - along(q.at))
      for (const [p, dir] of [[row[0], -1], [row[row.length - 1], 1]] as const) {
        if (has(p)) continue
        const t = [1, 0.9, 0.8].flatMap(size => [0.3, 0.8, 1.4].flatMap(gap => [0, 90].map(rot => {
          const q = textBox(text(p.t, { x: 0, y: 0 }, size, layer, rot)), w = q.maxX - q.minX, h = q.maxY - q.minY
          return text(p.t, vertical ? { x: p.at.x, y: dir < 0 ? box.minY - gap - h / 2 : box.maxY + gap + h / 2 } : { x: dir < 0 ? box.minX - gap - w / 2 : box.maxX + gap + w / 2, y: p.at.y }, size, layer, rot)
        }))).find(t => own(t) && loose.free(textBox(t), f.ref) && !loose.between(f.ref, box, textBox(t)) && !best.some(o => hit(textBox(o), textBox(t), 0.1)))
        if (t) { best = [...best, t]; ends.add(p) }
      }
    }
    if (best.length < labels.length && f.pads.some(p => p.type === 'thru')) {
      // Rückseite: direkt neben den Lötstellen, dort ist fast immer Platz
      const lay = side === 'top' ? 'B.SilkS' : 'F.SilkS', o3 = obstacles(b, side === 'top' ? 'bottom' : 'top', false, false), row = boxOf(pins.flatMap(p => padOutline(p)))
      // am besten die ganze Reihe, sonst nur, was oben noch fehlt; keiner darf auf dem Nachbarn liegen
      const open = labels.filter(p => !has(p))
      let other: TextItem[] = []
      for (const need of [labels, open]) if (other.length < need.length && (need === labels || other.length < labels.length)) for (const size of [1, 0.8]) for (const s of vertical ? ['right', 'left'] : ['top', 'bottom']) for (const gap of [0.5, 1.2]) if (other.length < need.length) {
        const taken: Box[] = [], got = need.flatMap(p => {
          const probe = textBox(text(p.t, { x: 0, y: 0 }, size, lay)), w = probe.maxX - probe.minX, h = probe.maxY - probe.minY, turn = !vertical && w > pitch - 0.35, len = turn || vertical ? w : h
          const t = text(p.t, vertical ? { x: s === 'right' ? row.maxX + gap + len / 2 : row.minX - gap - len / 2, y: p.at.y } : { x: p.at.x, y: s === 'top' ? row.minY - gap - len / 2 : row.maxY + gap + len / 2 }, size, lay, turn ? 90 : 0)
          const x = textBox(t)
          if (!o3.free(x, f.ref) || !own(t) || taken.some(q => hit(q, x, 0.1))) return []
          taken.push(x); return [t]
        })
        if (got.length > other.length) other = got
      }
      // einzelne weiter weg, z. B. hinter dem Führungsloch einer Lüfterleiste
      for (const p of labels.filter(p => !has(p) && !other.some(t => t.text === p.t && Math.abs(vertical ? t.at.y - p.at.y : t.at.x - p.at.x) < 0.01))) {
        const t = [2, 2.8, 3.6, 4.4].flatMap(gap => (vertical ? ['right', 'left'] : ['top', 'bottom']).flatMap(s => [0, 90].map(rot => {
          const q = textBox(text(p.t, { x: 0, y: 0 }, 0.8, lay, rot)), hw = (q.maxX - q.minX) / 2, hh = (q.maxY - q.minY) / 2
          return text(p.t, vertical ? { x: s === 'right' ? row.maxX + gap + hw : row.minX - gap - hw, y: p.at.y } : { x: p.at.x, y: s === 'top' ? row.minY - gap - hh : row.maxY + gap + hh }, 0.8, lay, rot)
        }))).find(t => own(t) && o3.free(textBox(t), f.ref) && !other.some(o => hit(textBox(o), textBox(t), 0.1)))
        if (t) other = [...other, t]
      }
      for (const t of other) rear.add(t.text)
      best = [...best, ...other]
    }
    const done = labels.filter(has), front = new Set(best.filter(t => t.layer === layer).map(t => t.text))
    b = { ...b, texts: [...b.texts, ...best], edited: true }
    if (done.length) rep.texts.push(`${f.ref}: ${done.map(p => p.t + (rear.has(p.t) && !front.has(p.t) ? ' (Rückseite)' : '')).join(' ')}`)
    // Am Stecker muss stehen, welche Zelle der Lader verträgt: Eine LiFePO4-Zelle würde er überladen
    if (cellNote && labels.some(p => p.t === 'BAT+')) {
      // notfalls auf der Rückseite: dort ist neben den Lötstellen fast immer Platz
      const place = (sd: Side, layer: string) => { const ob = obstacles(b, sd, false, false); return [1, 0.9, 0.8].flatMap(size => [0.3, 1, 1.8, 2.6, 3.4, 4.4, 5.6].flatMap(g => [0, 90].flatMap(rot => [0, -1, 1, -2, 2].flatMap(slide => ['top', 'bottom', 'left', 'right'].map(s => {
        const q = textBox(text(cellNote, { x: 0, y: 0 }, size, layer, rot)), hw = (q.maxX - q.minX) / 2, hh = (q.maxY - q.minY) / 2, up = s === 'top' || s === 'bottom'
        return text(cellNote, up ? { x: c.x + slide * 1.5, y: s === 'top' ? box.minY - g - hh : box.maxY + g + hh } : { x: s === 'left' ? box.minX - g - hw : box.maxX + g + hw, y: c.y + slide * 1.5 }, size, layer, rot)
      }))))).find(t => ob.free(textBox(t), f.ref) && !ob.between(f.ref, box, textBox(t))) }
      const spot = place(side, layer) ?? (side === 'top' ? place('bottom', 'B.SilkS') : place('top', 'F.SilkS'))
      if (spot) { b = { ...b, texts: [...b.texts, spot], edited: true }; rep.texts.push(`${f.ref}: ${cellNote}`) } else rep.missing.push(`${f.ref}: kein Platz für den Aufdruck der Zellenart „${cellNote}"`)
    }
    if (done.length < labels.length) rep.missing.push(`${f.ref}: ${done.length ? `ohne Aufdruck ${labels.filter(p => !done.includes(p)).map(p => p.t).join(', ')}` : 'Klemmenbelegung nicht aufgedruckt'} (kein Platz im Druck)`)
  }
  return b
}

/**
 * Steckplatz eines Treibermoduls: EN, GND und VMOT an ihre Stifte (außen, solange dort Platz ist – so bleibt es auch gesteckt lesbar) und der Name des
 * Moduls in die Mitte. Den Umriss mit der abgesetzten Ecke an Stift 1 (GND) bringt der Footprint mit. Verdreht gesteckt ist das Modul zerstört.
 */
const SOCKET_PINS: Record<string, string> = { 1: 'GND', 7: 'GND', 8: 'VMOT', 9: 'EN', 15: 'STEP', 16: 'DIR' }
function socketTexts(b0: Board, rep: FinishReport): Board {
  let b = b0
  for (const f of b0.footprints) {
    if (!/Pololu_Breakout/.test(f.lib + (f.props.FootprintId ?? '')) || f.pads.length < 16) continue
    const layer = f.side === 'top' ? 'F.SilkS' : 'B.SilkS', c = { x: f.pads.reduce((s, p) => s + p.at.x, 0) / f.pads.length, y: f.pads.reduce((s, p) => s + p.at.y, 0) / f.pads.length }
    const one = f.pads.find(p => p.num === '1')!, two = f.pads.find(p => p.num === '2')!, vertical = Math.abs(one.at.y - two.at.y) > Math.abs(one.at.x - two.at.x), done: string[] = [], open: string[] = []
    const ob = obstacles(b, f.side, true, false), loose = obstacles(b, f.side, false, false)
    for (const [num, word] of Object.entries(SOCKET_PINS)) {
      const p = f.pads.find(q => q.num === num); if (!p) continue
      const out = Math.sign(vertical ? p.at.x - c.x : p.at.y - c.y), spots = [1, 0.9, 0.8].flatMap(size => [out, -out].flatMap(d => [1.7, 2.2, 2.8].map(gap => {
        const rot = vertical ? 0 : 90, q = textBox(text(word, { x: 0, y: 0 }, size, layer, rot)), len = vertical ? q.maxX - q.minX : q.maxY - q.minY, off = d * (gap + len / 2)
        return text(word, vertical ? { x: p.at.x + off, y: p.at.y } : { x: p.at.x, y: p.at.y + off }, size, layer, rot)
      })))
      const own = f.ref, t = [ob, loose].flatMap(x => spots.filter(s => x.free(textBox(s), own)))[0]
      if (!t) { open.push(word); continue }
      b = { ...b, texts: [...b.texts, t], edited: true }; ob.add(textBox(t)); loose.add(textBox(t)); done.push(word)
    }
    const name = f.value.replace(/^Modul\s+/, ''), n = [1.2, 1].flatMap(size => [0, 3, -3, 5, -5].map(d => text(name, vertical ? { x: c.x, y: c.y + d } : { x: c.x + d, y: c.y }, size, layer, vertical ? 90 : 0))).find(t => loose.free(textBox(t), f.ref))
    if (n) { b = { ...b, texts: [...b.texts, n], edited: true }; done.push(name) } else open.push(name)
    if (done.length) rep.texts.push(`${f.ref}: ${done.join(' ')}`)
    if (open.length) rep.missing.push(`${f.ref}: ohne Aufdruck ${open.join(', ')} (kein Platz im Druck) – Steckrichtung am Bestückungsplan prüfen`)
  }
  return b
}

/** Bezeichner schräger Bauteile: Überdeckt einer etwas, kommt er im Winkel des Bauteils daneben, sonst vom Druck auf die Fertigungslage (im Bestückungsplan steht er weiter). */
function slantRefs(b0: Board, rep: FinishReport): Board {
  let b = b0
  const off: string[] = []
  b0.footprints.forEach((f, i) => {
    const k = f.texts.findIndex(t => isRefText(f.ref, t) && /SilkS$/.test(t.layer))
    if (k < 0 || !isSlanted(f) || f.texts[k].locked) return
    const t0 = b.footprints[i].texts[k], lay = t0.layer, side: Side = lay.startsWith('F') ? 'top' : 'bottom', me = textPoly(t0)
    const body = bodyPoly(b, i), inside = me.every(p => boxInOutline([p.x - 0.2, p.y - 0.2, p.x + 0.2, p.y + 0.2], b.outline))
    const clash = !inside || b.footprints.some((g, j) => g.side === side && Math.hypot(g.at.x - f.at.x, g.at.y - f.at.y) < 25 && (overlaps(bodyPoly(b, j, 0), me) || g.texts.some(t => t !== t0 && t.layer === lay && t.text.trim() && overlaps(textPoly(t), me)))) || b.texts.some(t => t.layer === lay && t.text.trim() && overlaps(textPoly(t), me))
    if (!clash) return
    const [t] = slantTexts(b, i, [{ at: { x: body.reduce((s, p) => s + p.x, 0) / 4, y: body.reduce((s, p) => s + p.y, 0) / 4 }, t: f.ref }], [side], (s, at, size, layer, rot) => ({ ...t0, text: s, at, size: Math.min(size, t0.size), layer, rot, justify: 'center', vAlign: 'middle', thickness: Math.max(0.15, size * 0.15) }), t => t === t0)
    if (t) b = { ...b, footprints: b.footprints.map((g, j) => j === i ? { ...g, texts: g.texts.map((x, n) => n === k ? t : x) } : g), edited: true }
    else { b = hideLabels(b, [{ k: 'ref', fp: i, t: k }], true); off.push(f.ref) }
  })
  if (off.length) rep.missing.push(`Bezeichner ${off.join(', ')}: kein Platz im Druck, nur im Bestückungsplan`)
  return b
}
/** Drohnenrahmen: vorn ist die Seite der Antenne – eine Festlegung, die Lageregelung muss sie übernehmen. Die Drehrichtung der Motoren bestimmen Propeller und Anschluss, sie wird nicht aufgedruckt. */
function frontText(b: Board, rep: FinishReport): Board {
  if (!hasArms(b) || motorPlugs(b).length !== 4) return b
  const top = Math.min(...b.outline[0].filter(p => Math.abs(p.x - (b.bbox.minX + b.bbox.maxX) / 2) < 12).map(p => p.y)), cx = (b.bbox.minX + b.bbox.maxX) / 2
  for (const side of ['top', 'bottom'] as const) for (const size of [1.5, 1.2, 1]) {
    const ob = obstacles(b, side), spots: Vec2[] = []
    for (let y = b.bbox.minY + 1; y < (b.bbox.minY + b.bbox.maxY) / 2 - 8; y += 0.5) for (let x = cx - 24; x <= cx + 24; x += 0.5) spots.push({ x, y })
    const far = (p: Vec2) => Math.abs(p.x - cx) + 1.5 * Math.max(0, p.y - (Number.isFinite(top) ? top : b.bbox.minY)); spots.sort((p, q) => far(p) - far(q))
    const t = spots.map(p => text('^ VORN', p, size, side === 'top' ? 'F.SilkS' : 'B.SilkS')).find(t => ob.free(textBox(t)))
    if (t) { rep.texts.push(`VORN ${side === 'top' ? 'oben' : '(Rückseite)'}: Seite der Antenne, so in der Lageregelung eintragen`); return { ...b, texts: [...b.texts, t], edited: true } }
  }
  rep.missing.push('kein Platz für VORN'); return b
}

/** Name, Version und Datum auf eine freie Stelle: oben, so groß wie möglich und nahe am Rand; sonst unten. */
function titleText(b: Board, title: string, rep: FinishReport): Board {
  const { minX, minY, maxX, maxY } = b.bbox
  for (const side of ['top', 'bottom'] as const) for (const size of [1.5, 1.2, 1]) {
    const layer = side === 'top' ? 'F.SilkS' : 'B.SilkS', ob = obstacles(b, side), p = textBox(text(title, { x: 0, y: 0 }, size, layer)), w = p.maxX - p.minX, h = p.maxY - p.minY, off = { x: (p.minX + p.maxX) / 2, y: (p.minY + p.maxY) / 2 }
    const spots: Vec2[] = []
    for (let y = minY + 0.8 + h / 2; y <= maxY - 0.8 - h / 2; y += 1) for (let x = minX + 0.8 + w / 2; x <= maxX - 0.8 - w / 2; x += 1) spots.push({ x, y })
    const edge = (q: Vec2) => Math.min(q.y - minY, maxY - q.y) * 2 + Math.min(q.x - w / 2 - minX, maxX - q.x - w / 2)
    spots.sort((q, r) => edge(q) - edge(r) || q.y - r.y || q.x - r.x)
    const at = spots.find(q => ob.free({ minX: q.x - w / 2 - 0.3, maxX: q.x + w / 2 + 0.3, minY: q.y - h / 2 - 0.3, maxY: q.y + h / 2 + 0.3 }))
    if (!at) continue
    rep.texts.push(`${side === 'top' ? 'oben' : 'unten'}: ${title}`)
    return { ...b, texts: [...b.texts, text(title, { x: at.x - off.x, y: at.y - off.y }, size, layer)], edited: true }
  }
  rep.missing.push('kein Platz für Name, Version und Datum')
  return b
}

/** Netze, die beim ersten Einschalten gemessen oder zum Programmieren gebraucht werden: Versorgungen, Masse, Reset, Startart. */
export function testNets(b: Board): number[] {
  const n = b.nets.map((x, i) => ({ i, n: bare(x) })).filter(x => x.i > 0 && b.footprints.some(f => f.pads.some(p => p.net === x.i)))
  const pick = (re: RegExp) => n.filter(x => re.test(x.n)).map(x => x.i)
  return [...new Set([...pick(/^GND$/), ...pick(/^\+3V3$/), ...pick(/^\+5V$/), ...pick(/^VIN$/), ...pick(/^(VBUS|VBAT|VSYS|VSYS_BAT|VMOT)$/), ...pick(/^(ESP_EN|MCU_RST)$/), ...pick(/^(ESP_BOOT|MCU_BOOT)$/)])].slice(0, TP_MAX)
}
/** Wofür eine LED steht: Netz hinter ihr oder hinter ihrem Vorwiderstand. '' = nichts Eindeutiges, dann bleibt es beim Bezeichner */
function ledWord(b: Board, f: Footprint, status: number): string {
  const near = f.pads.flatMap(p => { const n = bare(b.nets[p.net] ?? ''); if (!n || GND_RE.test(n)) return []; return [n, ...b.footprints.filter(r => /^R\d/.test(r.ref) && r.pads.some(q => q.net === p.net)).flatMap(r => r.pads.filter(q => q.net !== p.net).map(q => bare(b.nets[q.net] ?? '')))] })
  const nr = near.map(n => /^LED(\d+)$/.exec(n)?.[1]).find(Boolean); if (nr) return status === 1 ? 'STATUS' : 'LED' + nr
  if (near.includes('PWR_LED')) return 'EIN'
  if (near.includes('CHG_LED')) return 'LADEN'
  return ''
}
/** Zuletzt und nur auf freie Stellen: Anschlüsse und Bezeichner gehen vor */
function ledTexts(b0: Board, rep: FinishReport): Board {
  let b = b0; const leds = b0.footprints.filter(f => !f.dnp && /^LED_|:LED/i.test(f.lib)), status = b0.nets.filter(n => /^LED\d+$/.test(bare(n))).length
  const gap = (p: ReturnType<typeof fpBox>, q: ReturnType<typeof fpBox>) => Math.hypot(Math.max(0, p.minX - q.maxX, q.minX - p.maxX), Math.max(0, p.minY - q.maxY, q.minY - p.maxY))
  for (const f of leds) {
    const w = ledWord(b0, f, status); if (!w) continue
    const layer = f.side === 'top' ? 'F.SilkS' : 'B.SilkS', ob = obstacles(b, f.side), box = fpBox(f), c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    const t = [0, 90].flatMap(rot => [0.3, 0.7].flatMap(g => (['top', 'bottom', 'left', 'right'] as const).map(s => {
      const q = textBox(text(w, { x: 0, y: 0 }, 0.8, layer, rot)), hw = (q.maxX - q.minX) / 2, hh = (q.maxY - q.minY) / 2
      return text(w, s === 'top' ? { x: c.x, y: box.minY - g - hh } : s === 'bottom' ? { x: c.x, y: box.maxY + g + hh } : { x: s === 'left' ? box.minX - g - hw : box.maxX + g + hw, y: c.y }, 0.8, layer, rot)
    })))
      // näher an einer anderen LED stünde das Wort bei der falschen
      .find(t => ob.free(textBox(t), f.ref) && !ob.between(f.ref, box, textBox(t)) && !leds.some(o => o !== f && o.side === f.side && gap(textBox(t), fpBox(o)) < gap(textBox(t), box) + 0.2))
    if (t) { b = { ...b, texts: [...b.texts, t], edited: true }; rep.texts.push(`${f.ref}: ${w}`) } else rep.missing.push(`${f.ref}: kein Platz für ${w}`)
  }
  return b
}
/** Netze, die schon an einem Stecker mit Stiften (Klemme, Stiftleiste) messbar sind, brauchen keinen Prüfpunkt. */
const probed = (b: Board, net: number) => b.footprints.some(f => (f.role === 'test' || isConnector(f) && !/USB/i.test(f.lib)) && f.pads.some(p => p.net === net && (p.type === 'thru' || f.role === 'test')))

/**
 * Aufdruck an Anschlüssen nachziehen, deren Netz sich geändert hat oder die neu gesetzt oder verschoben sind. Nur auf Platinen, die schon einen
 * selbst gesetzten Aufdruck tragen; was der Nutzer selbst geschrieben hat, bleibt. missing = Anschlüsse ohne Platz für den Aufdruck.
 */
export function relabel(before: Board, b: Board, refs: Iterable<string>): { board: Board; changed: string[]; missing: string[] } {
  const only = new Set([...refs].filter(r => b.footprints.some(f => f.ref === r && (isConnector(f) || !!keyWordOf(b, f)))))
  if (!only.size || !b.texts.some(t => t.auto)) return { board: b, changed: [], missing: [] }
  const v0 = netVoltages(before), words = padWords(before, n => pinText(before, n, v0)), rep: FinishReport = { texts: [], testpoints: [], fiducials: 0, missing: [] }
  const old = new Set(before.texts.filter(t => t.auto).filter(t => { const w = readAt(words, t); return !!w && only.has(w.ref) && w.word === t.text }).map(t => `${t.text}|${t.at.x}|${t.at.y}`))
  const out = terminalTexts({ ...b, texts: b.texts.filter(t => !(t.auto && old.has(`${t.text}|${t.at.x}|${t.at.y}`))) }, rep, only)
  return { board: out, changed: rep.texts, missing: rep.missing }
}

export interface FinishOptions extends FinishParts {
  /** Datum für den Aufdruck, z. B. „2026-12-25" */
  date: string
  version?: string
  /** Footprint aus der Bibliothek (Prüfpunkt, Passermarke); fehlt er, gilt der eingebaute */
  testPoint?: Footprint | null; fiducial?: Footprint | null
}
/** Platine fertigstellen. Erwartet eine verlegte Platine; ändert keine Leiterbahn und kein Bauteil. */
export function finishBoard(board: Board, o: FinishOptions): { board: Board; report: FinishReport } {
  const rep: FinishReport = { texts: [], testpoints: [], fiducials: 0, missing: [] }
  const mark = (b: Board, from: number): Board => ({ ...b, footprints: b.footprints.map((f, i) => i < from ? f : { ...f, props: { ...f.props, Auto: 'finish' } }) })
  let b = stripFinish(board)
  if (o.fiducials !== false && fiducialNeed(b).some(n => n.fine && n.have < 2)) {
    const plan = fiducialPlan(b, { count: 3 }), at = b.footprints.length
    if (plan.items.length >= 2) { b = mark(applyFiducials(b, plan, o.fiducial), at); rep.fiducials = plan.items.length } else rep.missing.push('Passermarken: keine zwei freien Ecken')
  }
  if (o.testpoints !== false) for (const n of testNets(b)) {
    if (probed(b, n)) continue
    const at = b.footprints.length, name = bare(b.nets[n])
    let plan = testPointPlan(b, n, { d: 1 })
    // nur Punkte auf vorhandenem Kupfer: ein Stich wäre eine neue Leitung, die niemand geprüft hat
    let pick = plan.spots.findIndex(s => s.how !== 'stub')
    // auf der Prüfseite nur mit Stich: dann lieber direkt auf dem Kupfer der anderen Seite, zuletzt mit 0,8 statt 1 mm
    const first = plan.side, sides = b.copperLayers.length > 1 ? [first, first === 'top' ? 'bottom' as const : 'top' as const] : [first]
    for (const d of [1, 0.8]) for (const side of sides) if (pick < 0) { plan = testPointPlan(b, n, { d, side }); pick = plan.spots.findIndex(s => s.how !== 'stub') }
    if (pick < 0) { rep.missing.push(`Prüfpunkt ${name}: kein freies Kupfer`); continue }
    b = mark(applyTestPoint(b, plan, plan.d === 1 ? o.testPoint : null, pick), at)
    rep.testpoints.push(`${b.footprints[at].ref}: ${name}`)
  }
  if (o.texts !== false) {
    // Klemmenbelegung zuerst (Bezeichner weichen aus), dann die Bezeichner, zuletzt der Name auf eine freie Stelle
    b = socketTexts(terminalTexts(b, rep), rep)
    const bodies: SideBox[] = b.footprints.map((f, fp) => ({ ...solid(f), side: f.side, fp }))
    b = slantRefs(arrangeRefs(b, undefined, bodies).board, rep)
    b = ledTexts(frontText(b, rep), rep)
    // Prüfpunkte mit ihrem Netz beschriften; näher am Nachbarpunkt als am eigenen wäre schlimmer als kein Text
    const near = padWords(b, n => pinText(b, n))
    for (const f of b.footprints.filter(f => f.role === 'test' && f.props.Auto === 'finish')) {
      const side = f.side, layer = side === 'top' ? 'F.SilkS' : 'B.SilkS', ob = obstacles(b, side), t0 = pinText(b, f.pads[0].net), p = textBox(text(t0, { x: 0, y: 0 }, 0.8, layer)), w = (p.maxX - p.minX) / 2
      const t = [{ x: 0, y: -1.6 }, { x: 0, y: 1.6 }, { x: 1.2 + w, y: 0 }, { x: -1.2 - w, y: 0 }].map(d => text(t0, { x: f.at.x + d.x, y: f.at.y + d.y }, 0.8, layer)).find(t => ob.free(textBox(t), f.ref) && (readAt(near, { ...t, auto: true })?.word ?? t0) === t0)
      if (t) b = { ...b, texts: [...b.texts, t] }
    }
    b = titleText(b, `${b.name || 'Platine'}  ${o.version ?? 'V1.0'}  ${o.date}`, rep)
  }
  // Druckbare Strichbreite; breitere Striche enden dann vor den Pads, statt dass der Fertiger sie dort abschneidet
  b = tidySilk(printableSilk(b), b.footprints.map((f, fp) => ({ ...solid(f), side: f.side, fp }))).board
  return { board: b, report: rep }
}
