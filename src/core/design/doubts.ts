// Sicherheitsnetz gegen stilles Falschzählen: liest den Wunsch ein zweites Mal und vergleicht jede Zahl und jedes „je", „pro", „jeder" mit dem,
// was geplant ist. Was nicht aufgeht oder zwei Lesarten hat, wird gefragt; bei „entscheide selbst" sperrt es „bestellfertig" (session.ts).
import { readOrder } from './countOrder'
import { STRIP_MAX, stripIn, stripOuts, withoutStripOuts } from './pixels'
import { BUTTON_MAX, COUNT_MAX, countCapText, fixTypos, INPUT_MAX, type Requirements } from './requirements'
import { orderedPieces } from './numberWords'
import { catOf, KIND, N, NO_UNIT, num, type Cat, type MarkItem } from './spread'

export type CountCat = Exclude<Cat, 'strip'>
export interface Doubt {
  field: string; /** Stelle im Wunsch */ quote: string; question: string; why: string
  /** je Antwort: Text und die Anzahlen, die sie setzt */
  options: { text: string; set: Partial<Record<CountCat | 'pixel' | 'strip', number>> }[]
}
const NAME: Record<CountCat, [string, string]> = { load: ['Lastausgang', 'Lastausgänge'], input: ['Eingang', 'Eingänge'], button: ['Taster', 'Taster'], motor: ['Motor', 'Motoren'], led: ['Status-LED', 'Status-LEDs'] }
const say = (c: CountCat, n: number) => `${n} ${NAME[c][n === 1 ? 0 : 1]}`
export function planned(r: Requirements, c: CountCat): number {
  const f = new Set<string>(r.features), x = new Set<string>(r.extras ?? [])
  return c === 'load' ? f.has('load') ? r.counts.load : 0 : c === 'motor' ? r.esc ?? (f.has('motor') ? r.counts.motor : 0) : c === 'led' ? f.has('led') ? r.counts.led : 0 : c === 'button' ? x.has('button') ? r.counts.button ?? 1 : 0 : x.has('inputs') ? r.counts.input ?? 0 : 0
}
/** Verbindet zwei Zahlen, die dasselbe meinen können: „4 Relais für 4 Pumpen", „4 Relais, davon 2 …" */
const SAME = /(?:für|davon|darunter|darüber|damit|dazu passend|schalte[nt]|steuer\w*|treib\w*|über|per|mit|an|sind|also|insgesamt|zusammen|gesamt|[:(=])/i

export function doubts(text: string, r: Requirements): Doubt[] {
  const out: Doubt[] = [], { text: t, marks, loose, idle } = readOrder(fixTypos(text.trim()).text), pixel = !!r.extras?.includes('pixel')
  const add = (d: Doubt) => { if (d.options.length > 1 && !out.some(o => o.field === d.field)) out.push(d) }
  // zu viele für den Baukasten: Der Plan hält ohnehin an und nennt die Zahl
  const capped = (r.missing ?? []).some(m => /höchstens \d+/.test(m))
  // „je Raum 2 Relais", aber nirgends steht, wie viele Räume
  const board = (i: MarkItem): i is MarkItem & { cat: CountCat } => i.cat !== 'strip'
  for (const m of marks) if (!m.times) {
    const its = m.items.filter(board), sum = (k: number) => its.map(i => say(i.cat, i.n * k)).join(', ')
    if (!its.length || !m.named && its.length > 1 || pixel && its.every(i => i.cat === 'led')) continue
    add({ field: 'anzahl.mal', quote: m.quote, question: `„${m.quote}": Wie oft kommt das vor${m.noun ? ` (Anzahl ${m.noun})` : ''}?`, why: 'Die Anzahl steht nicht im Wunsch; davon hängen alle Anschlüsse ab.', options: [1, 2, 3, 4].map(k => ({ text: `${k}-mal: ${sum(k)}`, set: Object.fromEntries(its.map(i => [i.cat, planned(r, i.cat) - i.n + i.n * k])) })) })
  }
  // „2 Gruppen mit 4 Relais": eine Zahl, die nirgends aufgeht – gilt der Rest für jedes davon?
  const cats = (['load', 'input', 'button', 'led', 'motor'] as const).filter(c => planned(r, c) > 0)
  if (!capped && !pixel && !r.esc && cats.length) for (const b of idle) if ((/^beide/i.test(b.quote) || !cats.some(c => planned(r, c) === b.n)) && b.n !== r.qty) {
    const sum = (k: number) => cats.map(c => say(c, planned(r, c) * k)).join(', ')
    add({ field: 'anzahl.mal', quote: b.quote, question: `„${b.quote}": Gelten die genannten Anschlüsse zusammen oder für jedes davon?`, why: 'Die Zahl steht im Wunsch, geht aber in keiner Menge auf.', options: [1, b.n].map(k => ({ text: `${k === 1 ? 'zusammen' : `${k}-mal`}: ${sum(k)}`, set: Object.fromEntries(cats.map(c => [c, planned(r, c) * k])) })) })
  }
  // „4 Fenster mit je 2 Relais, 2 Taster": Taster je Fenster oder einmal?
  if (!capped) for (const m of marks) for (const u of m.unsure) if (u.cat !== 'strip' && u.taken !== u.other) {
    const now = planned(r, u.cat), c = u.cat
    add({ field: `anzahl.${c}`, quote: `${u.n} ${u.kind}`, question: `„${m.quote}": Gilt „${u.n} ${u.kind}" je ${m.named && m.noun ? m.noun : 'Stück'} oder einmal insgesamt?`, why: 'Der Satz lässt beides zu, und die Zahl der Anschlüsse hängt davon ab.', options: [now, now - u.taken + u.other].map(n => ({ text: say(c, n), set: { [c]: n } })) })
  }
  for (const l of loose) add({ field: 'anzahl.je', quote: l.quote, question: `„${l.quote}": Was soll davon wie oft auf die Platine?`, why: 'Die Verteilung lässt sich nicht sicher lesen.', options: [...(['load', 'input', 'button', 'led'] as CountCat[]).sort((x, y) => Number(guess(l.quote) === y) - Number(guess(l.quote) === x)).map(c => ({ text: say(c, l.n), set: { [c]: l.n } })), { text: 'schon enthalten, so lassen', set: {} }] })
  // gezählte Posten je Art gegen den Plan
  const rest = pixel ? withoutStripOuts(t) : t, seen = new Map<CountCat, { n: number; at: number; end: number; quote: string }[]>()
  for (const m of rest.matchAll(new RegExp(`(?<![\\wäöüß.,-])${N}${NO_UNIT}\\s*(?:x\\s*)?\\s${KIND}`, 'gi'))) {
    const c = catOf(m[2]) as CountCat; if (c === 'led' && pixel || /kan[aä]l/i.test(m[2])) continue
    seen.set(c, [...(seen.get(c) ?? []), { n: num(m[1]), at: m.index!, end: m.index! + m[0].length, quote: m[0] }])
  }
  if (!capped) for (const [c, l] of seen) {
    const got = planned(r, c), max = Math.max(...l.map(x => x.n)), sum = l.reduce((s, x) => s + x.n, 0)
    if (got >= sum || max < 2 && l.length < 2 || c === 'motor' && (!!r.esc || !got)) continue
    const linked = l.length > 1 && l.slice(1).some((x, i) => SAME.test(rest.slice(l[i].end, x.at)))
    if (got >= max && linked) continue
    add({ field: `anzahl.${c}`, quote: l.map(x => x.quote).join(', '), question: `Im Wunsch steht ${l.map(x => `„${x.quote}"`).join(' und ')}. Wie viele ${NAME[c][1]} sollen es zusammen sein?`, why: `Geplant ${got === 1 ? 'ist' : 'sind'} ${got}. Sonst fehlt still ein Teil der Anschlüsse.`, options: [...new Set([sum, max, got].filter(n => n > 0))].map(n => ({ text: say(c, n), set: { [c]: n } })) })
  }
  // „Lüfter vorne, Lüfter hinten", „ein Relais fürs Tor, ein zweites fürs Licht": ohne Ziffer mehrfach genannt
  const again = new Map<string, number>()
  for (const m of t.matchAll(new RegExp(`(?:^|[,:;]\\s*|\\sund\\s+)(?:eine?n?\\s+)?${KIND}(?:\\s+(?:fürs?\\s+)?[a-zäöüß]+){0,2}(?=\\s*(?:[,;.]|$)|\\s+und\\s)`, 'gi'))) again.set(m[1].toLowerCase(), (again.get(m[1].toLowerCase()) ?? 0) + 1)
  const more = [...t.matchAll(/(?<![a-zäöüß])eine?n?\s+(?:zweite|dritte|weitere|andere)[rsn]?(?=\s+(?:fürs?|zum|zur|an|am)(?![a-zäöüß]))/gi)]
  const first = more.length ? [...t.slice(0, more[0].index).matchAll(new RegExp(KIND, 'gi'))].pop() : undefined
  if (first) again.set(first[1].toLowerCase(), Math.max(again.get(first[1].toLowerCase()) ?? 0, 1 + more.length))
  if (!capped) for (const [w, own] of again) { const c = catOf(w) as CountCat, got = planned(r, c), n = [...again].filter(([x]) => catOf(x) === c).reduce((s, [, k]) => s + k, 0); if (own > 1 && got < n && !(c === 'led' && pixel)) add({ field: `anzahl.${c}`, quote: w, question: `„${w[0].toUpperCase()}${w.slice(1)}" ist ${own}-mal genannt. Wie viele ${NAME[c][1]} sollen es zusammen sein?`, why: `Geplant ${got === 1 ? 'ist' : 'sind'} ${got}. Sonst fehlt still ein Teil der Anschlüsse.`, options: [...new Set([n, Math.max(1, got)])].map(k => ({ text: say(c, k), set: { [c]: k } })) }) }
  // „vier Kanäle", und nichts davon ist geplant
  const ch = /(?<![\wäöüß.,-])(\d{1,2}|zwei|drei|vier|fünf|sechs|acht)\s*-?\s*kan[aä]le?(?![a-zäöüß])/i.exec(rest)
  if (ch && num(ch[1]) > 1 && !capped && !/adc|analog|can(?![a-zäöüß])|rs-?485|oszi|wlan|funk/i.test(rest) && !(['load', 'input', 'button', 'motor', 'led'] as const).some(c => planned(r, c) >= num(ch[1]))) add({ field: 'anzahl.load', quote: ch[0], question: `„${ch[0]}": Wie viele geschaltete Ausgänge sollen es sein?`, why: 'Die Zahl steht im Wunsch, geplant ist weniger.', options: [...new Set([num(ch[1]), planned(r, 'load')])].map(n => ({ text: say('load', n), set: { load: n } })) })
  // „Relais für 24 V, ich brauche 4 Stück": vier Platinen oder vier Relais?
  const op = orderedPieces(text), last = op && op.n > 1 && op.n <= COUNT_MAX ? [...text.slice(0, op.at).matchAll(new RegExp(KIND, 'gi'))].pop() : undefined, lc = last && catOf(last[1]) as CountCat
  if (op && last && lc && !capped && planned(r, lc) === 1 && !new RegExp(`${N}\\s*(?:x\\s*)?(?:[\\wäöüß-]+\\s+)?$`, 'i').test(text.slice(0, last.index))) add({ field: `anzahl.${lc}`, quote: op.quote, question: `„${op.quote}": Sind ${op.n} Platinen gemeint oder ${say(lc, op.n)} auf jeder?`, why: 'Der Satz lässt beides zu.', options: [{ text: `${op.n} Platinen, je ${say(lc, 1)}`, set: { [lc]: 1 } }, { text: `${say(lc, op.n)} je Platine`, set: { [lc]: op.n } }] })
  if (pixel) for (const d of stripDoubt(t, r)) add(d)
  return out
}

const guess = (quote: string) => /schranke|melder|sensor|geber/i.test(quote) ? 'input' : AS.find(([, re]) => re.test(quote.toLowerCase()))?.[0]
/** LED-Streifen: Zahlen vor „LEDs", die in der geplanten Summe nicht aufgehen („3 Streifen mit 30 und 60 LEDs") */
function stripDoubt(t0: string, r: Requirements): Doubt[] {
  const t = t0.toLowerCase(), n = r.counts.strip ?? 1, px = r.counts.pixel, s = stripIn(t), o = stripOuts(t), all = [...t.matchAll(/(?<![\w.,])(\d{1,4})(?=(?:\s*(?:,|und|\+|&)\s*\d{1,4})*\s*(?:x\s*)?(?:rgbw?[\s-]+)?(?:leds?|pixeln?)(?![a-zäöüß-]))/g)].map(m => ({ n: Number(m[1]), at: m.index! })).filter(x => !/^\d+\s*(?:leds?|pixel)?\s*(?:\/|pro|je|per)\s*(?:lfd\.?\s*|laufende[nmr]?\s+)?m/.test(t.slice(x.at)))
  const known = new Set([px, o?.per, s?.per, r.counts.led, ...(o?.total !== undefined && o.total === px ? all.map(x => x.n) : [])]), sum = all.reduce((a, x) => a + x.n, 0)
  // „links 1 m, rechts 2 m": mehrere Längen, nur eine ist gerechnet
  const lens = s && !s.lens ? [...t.matchAll(/(?<![\w.,/])(\d{1,2}(?:[.,]\d)?)\s*(?:m|meter)(?![a-zäöüß²])/g)].map(m => Number(m[1].replace(',', '.'))) : []
  if (s && lens.length > 1 && !/kabel|leitung|abstand|entfern/.test(t)) { const sum = lens.reduce((a, x) => a + x, 0); return [{ field: 'anzahl.pixel', quote: lens.map(x => `${x} m`).join(', '), question: `LED-Streifen: Im Wunsch stehen mehrere Längen (${lens.map(x => `${x} m`.replace('.', ',')).join(', ')}). Wie viele LEDs sind es zusammen?`, why: 'Davon hängen Strom, Sicherung und Netzteil ab.', options: [...new Set([Math.round(sum * s.per), px ?? 0])].filter(x => x > 0).map(x => ({ text: `${x} LEDs zusammen`, set: { pixel: x } })) }] }
  // zwei Streifen, eine Zahl, und nichts sagt, ob sie für jeden gilt
  if (n > 1 && px !== undefined && px === sum && all.length === 1 && !o?.per && o?.total === undefined && !s?.total && !/zusammen|insgesamt|gesamt|summe|total/.test(t)) return [{ field: 'anzahl.pixel', quote: `${px} LEDs`, question: `LED-Streifen: Gelten die ${px} LEDs für jeden der ${n} Streifen oder für alle zusammen?`, why: 'Davon hängen Strom, Sicherung und Netzteil ab.', options: [px * n, px].map(x => ({ text: `${x} LEDs zusammen`, set: { pixel: x } })) }]
  if (px !== undefined && px === sum) return []
  const lost = all.filter(x => !known.has(x.n)); if (!lost.length || lost.every(x => x.n < 5) && (r.counts.led ?? 0) > 0) return []
  // „zwei mit 30 LEDs, drei mit 60 LEDs"
  const groups = [...t.matchAll(new RegExp(`(?<![\\wäöüß.,])${N}\\s+(?:\\w+\\s+)?(?:mit|à|zu)\\s+(?:je\\s+)?(\\d{1,4})\\s*(?:leds?|pixel)`, 'g'))], weighed = groups.length > 1 ? groups.reduce((a, m) => a + num(m[1]) * Number(m[2]), 0) : 0
  const pick = [...new Set([weighed, sum, px, ...all.map(x => x.n * n)].filter((x): x is number => !!x && x > 0))].slice(0, 4)
  return [{ field: 'anzahl.pixel', quote: all.map(x => `${x.n} LEDs`).join(', '), question: `LED-Streifen: Im Wunsch steht ${all.map(x => `„${x.n} LEDs"`).join(' und ')}${n > 1 ? ` bei ${n} Streifen` : ''}. Wie viele LEDs sind es zusammen?`, why: 'Davon hängen Strom, Sicherung und Netzteil ab.', options: pick.map(x => ({ text: `${x} LEDs zusammen`, set: { pixel: x } })) }]
}
const AS: [keyof Doubt['options'][number]['set'], RegExp][] = [['strip', /streifen|strip/], ['pixel', /\bleds? zusammen|pixel/], ['input', /eing|schalter|kontakt/], ['led', /led|leucht/], ['button', /taster|knopf|knöpf/], ['motor', /motor/], ['load', /ausg|relais|last|ventil|pumpe|lampe|lüfter/]]
/** Antwort auf eine dieser Fragen: eine der Möglichkeiten oder eigene Zahlen („6 Relais und 3 Taster", „5-mal") */
export function answerDoubt(d: Doubt, answer: string): Doubt['options'][number]['set'] | undefined {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-zäöüß0-9]+/g, ' ').trim(), a = plain(answer), hit = d.options.find(o => plain(o.text) === a)
  if (hit) return hit.set
  const k = new RegExp(`^${N}(?:\\s*(?:mal|x|stück))?(?:\\s+[a-zäöüß]+)?$`).exec(a)
  if (d.field === 'anzahl.mal' && k && !new RegExp(KIND, 'i').test(a)) { const one = d.options[0].set, two = d.options[1].set, n = num(k[1]), step = d.options.length > 2 ? 1 : num(/^(\d+)-mal/.exec(d.options[1].text)?.[1] ?? '2') - 1; return Object.fromEntries(Object.keys(one).map(c => [c, (one as Record<string, number>)[c] + (n - 1) * ((two as Record<string, number>)[c] - (one as Record<string, number>)[c]) / step])) }
  const out: Record<string, number> = {}, cat = d.field.slice(7)
  for (const m of answer.toLowerCase().matchAll(new RegExp(`(?<![\\wäöüß.,])${N}\\s*(?:x\\s*)?([a-zäöüß-]{3,}(?:\\s+zusammen)?)`, 'g'))) { const c = AS.find(([, re]) => re.test(m[2]))?.[0]; if (c) out[c === 'led' && cat === 'pixel' ? 'pixel' : c] = num(m[1]) }
  if (!Object.keys(out).length && /^\d{1,4}$/.test(a) && AS.some(([c]) => c === cat)) out[cat] = Number(a)
  if (cat === 'pixel') { const m = /(?<![\w.,])(\d{1,4})/.exec(answer); if (m) return { pixel: Number(m[1]) } }
  return Object.keys(out).length ? out : /lassen|enthalten|nichts/.test(a) ? {} : undefined
}
export function applyCounts(r: Requirements, set: Doubt['options'][number]['set']): Requirements {
  const f = new Set(r.features), x = new Set(r.extras ?? []), counts = { ...r.counts }
  for (const [c, n] of Object.entries(set) as [keyof typeof set, number][]) {
    if (c === 'pixel') counts.pixel = n; else if (c === 'strip') counts.strip = n; else if (c === 'input') counts.input = n; else counts[c] = n
    if (c === 'load' || c === 'motor' || c === 'led') n > 0 ? f.add(c) : f.delete(c)
    if (c === 'input') n > 0 ? x.add('inputs') : x.delete('inputs')
    if (c === 'button') n > 0 ? x.add('button') : x.delete('button')
  }
  return overCap({ ...r, features: [...f], extras: [...x], counts })
}
/** Mehr, als der Baukasten setzt: nicht still kürzen, der Plan hält an und nennt die Zahl */
export function overCap(r: Requirements): Requirements {
  const c = { ...r.counts }, more: string[] = []
  for (const [k, what, max] of [['load', 'Lastausgänge', COUNT_MAX], ['led', 'Status-LEDs', COUNT_MAX], ['button', 'Taster', BUTTON_MAX], ['input', 'Eingänge', INPUT_MAX], ['strip', 'LED-Streifen', STRIP_MAX]] as const) if ((c[k] ?? 0) > max) { more.push(countCapText(c[k]!, what, max)); c[k] = max }
  return more.length ? { ...r, counts: c, missing: [...new Set([...(r.missing ?? []), ...more])] } : r
}
