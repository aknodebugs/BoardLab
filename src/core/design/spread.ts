// Mengen, die für jedes Stück von etwas gelten: „4 Rolläden, je Rolladen 2 Relais und 2 Taster" sind 8 Relais und 8 Taster. Jedes „je", „pro",
// „jeweils", „jeder" im Satz bekommt einen Vermerk, was daraus wurde. Bleibt eines offen oder mehrdeutig, fragt doubts.ts nach.
const WORD: Record<string, number> = { ein: 1, eine: 1, einem: 1, einen: 1, einer: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12 }
export const N = `(\\d{1,4}|${Object.keys(WORD).join('|')})`, num = (s: string): number => WORD[s.toLowerCase()] ?? Number(s)
export const NO_UNIT = '(?![\\d]|[.,]\\d|\\s*-?\\s*(?:v|volt|m?a|ampere|amp|w|watt|mm|cm|m|[kmg]?hz|%|°c?)(?![a-zäöüß]))'
/** Was gezählt auf die Platine kommt. Reihenfolge der Endungen: Einzahl und Mehrzahl, auch gebeugt */
export const KIND = '(?<![\\wäöüß])((?:[a-zäöüß]+-)?(?:[a-zäöüß]*(?:relais|relays?|taster[n]?|eing[aä]nge?n?|ausg[aä]nge?n?|endschaltern?|optokopplern?|ventile?n?|pumpen?|lüftern?|lampen?|leuchten?|strahlern?|kan[aä]len?|motor(?:en)?|heizung(?:en)?|heizmatten?|heizst[aä]be?n?|(?:reed|tür|fenster|magnet)kontakte?n?|schwimmerschaltern?)|leds?|outputs?|inputs?|buttons?))(?![\\wäöüß])'
const re = (s: string, f = 'gi') => new RegExp(s, f)
export type Cat = 'load' | 'input' | 'button' | 'motor' | 'led' | 'strip'
export const catOf = (k: string): Cat => /eing|endschalt|kontakt|schwimmer|optokopp|input/i.test(k) ? 'input' : /taster|button/i.test(k) ? 'button' : /motor/i.test(k) ? 'motor' : /streifen|strip/i.test(k) ? 'strip' : /leds?$/i.test(k) ? 'led' : 'load'
export interface MarkItem { n: number; kind: string; cat: Cat }
/** Was aus einem „je", „pro", „jeder" wurde */
export interface Mark { quote: string; /** Anzahl der Behälter („4 Rolläden"); fehlt = steht nirgends */ times?: number; noun?: string; /** „je Fenster": Das Wort steht in der Einzahl */ named?: boolean; items: MarkItem[]; /** Posten, bei denen offen ist, ob sie je Stück oder einmal gelten: Lesart im Text, andere Lesart */ unsure: (MarkItem & { taken: number; other: number })[] }

const plainKey = (s: string) => s.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/l{2,}/g, 'l')
const MEASURE = /^(?:lagen?|volt|v|a|ma|watt|w|m|mm|cm|meter[ns]?|minuten?|sekunden?|stunden?|tagen?|tage|wochen?|jahren?|grad|platinen?|stück|zellen?|prozent|uhr|mal|fach|kbit|mbit|ampere|euro|personen)$/i
const TIME = /^(?:minute|sekunde|stunde|tag|woche|monat|jahr|meter|laufmeter|zeit|mal|morgen|abend|nacht|nach|desto|umso|einzeln)/i
const LINKS = 'mit|haben|hat|bekommen|bekommt|kriegt|braucht|brauchen|sollen|soll|und|oder|davon|für|sind|ist|werden|wird|von|zu|bis|dazu|gibt|kommt|kommen|sitzt|sitzen|je|jeweils|jede[rsnm]?|pro|per'
const NOUN = `(?!(?:${LINKS})(?![a-zäöüß])|${N.replace('(', '(?:')}(?![\\wäöüß]))[a-zäöüß][a-zäöüß-]{2,}`
const STRIPNOUN = '(?<![\\wäöüß])((?:[\\wäöüß]+-)*(?:streifen|strips?))(?![\\wäöüß])'
const BETWEEN = `(?:(?!(?:${LINKS}|an|am|auf|über|per|je|jeweils|pro)(?![a-zäöüß]))[a-zäöüß-]+\\s+){0,2}?`
const JE = '(?:(?:je|jeweils)\\s+)?'

/** Maße, Zeiten und Beiwerk: davor steht keine Anzahl von Anschlüssen */
const NO_THING = /(?:^|[\s-])(?:leds?|pixel\w*|lagen?|davon|dazu|adern?|adrig\w*|polig\w*|stück|meter\w*|minuten?|sekunden?|stunden?|mal|uhr|prozent|grad|volt|ampere|watt|cent|euro|streifen|platinen?|zellen?|bit|motor\w*|m)$/i
/** Zahlen davor sagen nichts über Anschlüsse */
const BESIDE = /(?:min|std|jahre?n?|[a-zäöü]*batterien?|rote[rn]?|grüne[rn]?|gelbe[rn]?|blaue[rn]?|weiße[rn]?|hupen?|magnete?n?|sirenen?|summern?|spulen|neblern?|lichtern?|monate?n?|personen|leute|kinder|kabeln?|netzteil\w*|löchern?|schrauben|adern|farben|seiten|ecken|zellen|batterien|akkus?|versionen|streifen|strips?|ketten|ringen?|stränge?n?|bahnen|leds?|chips?|boards?|exemplare?n?|kontakte?n?|sensoren|signale?n?|werte?n?|bit|pins?|esp32\S*|usb\S*|ws28\S*|bar|gelenken?|schlüsseln?|größen|teilen?|punkten?|schritten?|stufen|dutzend|kan[aä]le?n?|dimmer\w*|servos?|schrittmotor\w*|relais\w*|spannungen|schienen?|geschwindigkeiten|richtungen|zustände?n?|modi|programme?n?)$/i
/** Was außen hängt und einen Anschluss braucht, ohne dass die Art im Wort steht */
export const THINGS = /^[a-zäöüß-]*(?:schranken?|sensoren|melder|geber|schalter[n]?|antriebe?n?|kontakte?n?|knöpfen?|tasten|verbraucher[n]?|geräte?n?|dinge[n]?|stück|anschlüsse?n?|klemmen|düsen|sprinkler[n]?|hähnen?|schieber[n]?|klappen|schlösser[n]?|birnen|spots?|weichen)$/i
interface Item extends MarkItem { /** Beginn samt „je" davor */ from: number; at: number; end: number; je: boolean; link: string }
/** bare: „jeweils Pumpe und Heizstab", auch ohne Zahl eins. Aufzählung ab pos: „2 Relais, 2 Taster und 1 Endschalter" */
function listAt(t: string, pos: number, bare = false): Item[] {
  const out: Item[] = []; let link = ''
  for (;;) {
    const m = [KIND, STRIPNOUN].map(k => { const r = re(`(${JE})${N}\\s*(?:x\\s*)?\\s${BETWEEN}${k}`, 'iy'); r.lastIndex = pos; return r.exec(t) }).filter(x => !!x).sort((a, b) => a!.index + a![0].length - b!.index - b![0].length)[0]
    if (m) out.push({ from: m.index, at: m.index + m[1].length, end: m.index + m[0].length, n: num(m[2]), kind: m[m.length - 1], cat: catOf(m[m.length - 1]), je: !!m[1], link })
    else {
      // „mit eigener LED", „je mit Taster": ohne Zahl ist es eins
      const o = re(`(?:mit\\s+)?(?:eine[rnms]?\\s+)?(eigene[rnms]?\\s+)?${KIND}`, 'iy'); o.lastIndex = pos; const x = o.exec(t)
      if (!x || !(x[1] || bare || /^mit\s/i.test(x[0]) && !out.length)) break
      out.push({ from: x.index, at: x.index, end: x.index + x[0].length, n: 1, kind: x[2], cat: catOf(x[2]), je: false, link })
    }
    pos = out[out.length - 1].end
    // „ein Endschalter links und einer rechts"
    const pair = /(?:\s+(?:links|rechts|oben|unten|vorne?|hinten|innen|außen))?\s+und\s+ein(?:e[rsn]?|s)?\s+(?:links|rechts|oben|unten|vorne?|hinten|innen|außen)(?![a-zäöüß])/iy; pair.lastIndex = pos; const pp = pair.exec(t); if (pp) { const l = out[out.length - 1]; l.n++; pos += pp[0].length; l.end = pos }
    const note = /\s*\([^)]{0,40}\)|\s+(?:für|zum|zur)\s+(?:(?:den|die|das)\s+)?[a-zäöüß-]+(?:\s+und\s+[a-zäöüß-]+)?(?=\s*,|\s+und\s|\s+sowie\s)|\s+(?:à|a|mit)\s+\d+(?:[.,]\d+)?\s*m?a(?![a-zäöüß])/iy; note.lastIndex = pos; const nn = note.exec(t); if (nn) pos += nn[0].length
    const sep = /\s*(?:,\s*(?:und\s+)?|\s(?:und|sowie|plus)\s+|[&+]\s*)/iy; sep.lastIndex = pos; const s = sep.exec(t); if (!s) break
    // „mit je 2 Ventilen plus eine Hauptpumpe": kommt einmal dazu
    if (/plus|\+/i.test(s[0]) && !/^(?:je|jeweils)\s/i.test(t.slice(pos + s[0].length))) break
    link = /und|sowie|plus|[&+]/i.test(s[0]) ? 'und' : ','; pos += s[0].length
  }
  return out
}
/** gezählte Dinge im Satz, die etwas für jedes Stück bekommen können */
// Vor dem Hauptwort darf ein Eigenschaftswort stehen; „4 Rolläden steuern" sieht gleich aus, darum zählen beide Wörter
const boxes = (t: string) => [...t.matchAll(re(`(?<![\\wäöüß.,-]|\\d\\s)(?:${N}|(beiden?r?))${NO_UNIT}\\s*-?\\s*(?:x\\s+)?(?:(?:dc|gs|rc|ac)[\\s-]+)?(?:((?!${KIND})[a-zäöüß-]+e[nrsm]?)\\s+)?(${NOUN})`))].map(m => ({ at: m.index!, n: m[2] ? 2 : num(m[1]), len: (m[2] ?? m[1]).length, words: [m[m.length - 1], m[3]].filter(w => !!w) as string[], end: m.index! + m[0].length })).filter(b => b.n >= 2 && !b.words.some(w => MEASURE.test(w)))

/** „je" vor Dingen, die niemand einer Art zuordnen kann („jedes Beet 2 Sprinkler") */
export interface Loose { quote: string; n: number }
/** gezählte Dinge, die weder Anschluss sind noch etwas verteilen („2 Gruppen mit 4 Relais") */
export interface Idle { quote: string; n: number }
export function spread(text: string): { text: string; marks: Mark[]; loose: Loose[]; idle: Idle[] } {
  const marks: Mark[] = [], loose: Loose[] = [], hits = new Set<number>(), edits: { a: number; b: number; s: string }[] = [], all = boxes(text), used = new Set<number>()
  const fit = (noun: string, word: string) => { const k = plainKey(noun), w = plainKey(word), stem = w.replace(/(?:en|er|e|n|s)$/, ''); return w.startsWith(k) || k.length > 4 && w.startsWith(k.slice(0, -1)) || k.length >= 3 && stem.endsWith(k) || k.endsWith(stem) && w.length >= 4 }
  const box = (noun: string) => all.find(b => b.words.some(w => fit(noun, w))), kindOf = (b: { words: string[] }) => b.words.find(w => re(`^${KIND}$`).test(w))
  for (const m of text.matchAll(re(`(?<![\\wäöüß])(?:(?:pro|per)\\s+|(?:(?:für|in|an|zu|bei|auf|unter)\\s+)?jede[rsnm]?(?:\\s+(?:de[rs]|einzelne[rsnm]?))?\\s+|(?:je|jeweils)(?:\\s+|$)|(?:à|a)\\s+(?=${N}\\s+${KIND}))`))) {
    const a = m.index!; let pos = a + m[0].length, noun: string | undefined, hit: ReturnType<typeof boxes>[number] | undefined, times: number | undefined
    if (edits.some(e => a >= e.a && a < e.b)) continue
    const rest = text.slice(pos), own = re(`^(?:${N}\\s+)?(${NOUN})(?![\\wäöüß])`).exec(rest)
    if (TIME.test(rest)) continue
    // „je Rolladen", „pro Motor", „jeder der 4 Räume"; „je Ventil" am Satzanfang nennt das Ding, „je 2 Ventile" die Posten
    const named = own && !(own[1] && num(own[1]) < 2) && !/^(?:jeweils|à|a\s)/i.test(m[0]) && (!own[1] || /jede/i.test(m[0])) && !(/^je/i.test(m[0]) && !/^jede/i.test(m[0]) && own[1])
    if (named) { noun = own[own.length - 1]; if (own[1] && num(own[1]) >= 2) times = num(own[1]); else { hit = box(noun) ?? (/^(?:kanal|ausgang|relais)/i.test(noun) ? all.find(b => { const k = kindOf(b); return !!k && catOf(k) === 'load' }) : undefined); times = hit?.n }; pos += own[0].length; if (own[1]) hit = all.find(b => b.at >= a && b.at < pos) }
    else if (/^(?:pro|per)/i.test(m[0])) continue
    else {
      const before = all.filter(b => b.end <= a && a - b.end <= 60 && !/[.;!?]\s/.test(text.slice(b.end, a))); hit = before[before.length - 1]; times = hit?.n; noun = hit?.words[0]
      // „Pumpe, Heizung, Licht, je mit Taster": drei Dinge ohne Zahl davor
      const row = hit ? null : /(?:^|[:.;]\s*)((?:(?:eine?n?\s+)?[a-zäöüß-]{3,}(?:\s*,\s*|\s+und\s+)){2,})$/i.exec(text.slice(0, a).replace(/,?\s*$/, ', ')); if (row) times = row[1].split(/\s*,\s*|\s+und\s+/).filter(Boolean).length
    }
    if (hit) hits.add(hit.at)
    // Füllwörter bis zur Aufzählung: „bekommt", „sollen", „brauche ich"
    pos += /^\s*/.exec(text.slice(pos))![0].length
    let list = listAt(text, pos, (/^jeweils/i.test(m[0]) || !!named) && !!times)
    for (let k = 0; k < 4 && !list.length; k++) { const f = re(`\\s*(?!(?:und|oder|davon|dazu|ohne|kein\\w*)(?![a-zäöüß])|${N}(?![\\wäöüß]))[a-zäöüß]+,?(?=\\s)\\s*|\\s+`, 'iy'); f.lastIndex = pos; const x = f.exec(text); if (!x || !x[0]) break; pos += x[0].length; list = listAt(text, pos, !!named && !!times && !x[0].trim()) }
    // „per WLAN einen Heizstab"
    if (/^per/i.test(m[0]) && !hit) continue
    // „Pro Kanal ein Relais, 4 Kanäle": Die Behälter selbst sind kein Posten
    if (hit) { const i = list.findIndex(l => l.at === hit!.at); if (i >= 0) list = list.slice(0, i) }
    // nachgestellt: „ein Taster pro Relais", „Status-LED je Kanal"
    let back = false
    if (!list.length && named) { const p = re(`(?<![\\wäöüß.,])(?:${N}\\s+${BETWEEN})?${KIND}\\s+$`).exec(text.slice(0, a)); if (p) { back = true; list = [{ from: p.index, at: p.index, end: p.index + p[0].trimEnd().length, n: p[1] ? num(p[1]) : 1, kind: p[p.length - 1], cat: catOf(p[p.length - 1]), je: false, link: '' }]; if (hit && hit.at === p.index) hit = undefined } }
    if (!list.length) {
      // Strom, Spannung, Länge, LEDs und Maße je Stück sind keine Anzahl; ein unbekanntes Ding mit Zahl schon
      const o = re(`^[^.;,:0-9]{0,24}?(?<![\\wäöüß])${N}${NO_UNIT}\\s+((?:[a-zäöüß-]+e[nrsm]?\\s+)?[a-zäöüß-]{3,})`).exec(text.slice(named ? a + m[0].length + own![0].length : pos))
      if (o && !NO_THING.test(o[2]) && !/leds?/i.test(o[0])) loose.push({ quote: text.slice(a, a + m[0].length + (named ? own![0].length : 0) + o[0].length).trim(), n: num(o[1]) * (times ?? 1) })
      continue
    }
    // „je 3 Relais und Eingänge": die Zahl gilt für beide Arten, countOrder.ts verteilt sie
    if (!named && list.length === 1 && re(`^\\s+und\\s+${KIND}`).test(text.slice(list[0].end))) continue
    // LEDs je Streifen zählt pixels.ts; „je Ausgang eine LED" ist eine Anzeige
    if (list[0].cat === 'led' && list[0].n > 4) continue
    if (list.some(l => edits.some(e => l.at < e.b && l.end > e.a))) continue
    const closed = list.length > 2 && list[list.length - 1].link === 'und', mark: Mark = { quote: text.slice(back ? list[0].at : a, back ? a + m[0].length + (own?.[0].length ?? 0) : list[list.length - 1].end).trim(), ...(times ? { times } : {}), ...(noun ? { noun } : {}), ...(named ? { named: true } : {}), items: list.map(({ n, kind, cat }) => ({ n, kind, cat })), unsure: [] }
    marks.push(mark)
    // „je einem Relais und einem Strömungswächter": der letzte Posten gehört zu keiner Art
    const tail = back ? null : re(`^\\s*(?:,|und|sowie)\\s+(?:je\\s+)?${N}${NO_UNIT}\\s+([a-zäöüß-]{4,})(?![a-zäöüß])(?!\\s*(?:${KIND}|streifen))`).exec(text.slice(list[list.length - 1].end))
    if (tail && !(hit && hit.at >= list[list.length - 1].end && hit.at < list[list.length - 1].end + tail[0].length) && !re(`^${KIND}$`).test(tail[2]) && !NO_THING.test(tail[2]) && (/und|sowie/i.test(tail[0]) || times) && !re(`^\\s*${KIND}`).test(text.slice(list[list.length - 1].end + tail[0].length))) loose.push({ quote: mark.quote + text.slice(list[list.length - 1].end, list[list.length - 1].end + tail[0].length), n: num(tail[1]) * (times ?? 1) })
    if (!times) continue
    // „2 Ventile, 3 Pumpen, je 1 Taster": für welche gilt es?
    const many = !named && /,\s*$/.test(text.slice(0, a)) && all.filter(b => b.end <= a && a - b.end <= 40 && kindOf(b)).length > 1
    let open = false
    list.forEach((l, i) => {
      const clear = !i && !many || l.je || l.n === 1 && l.link === 'und' || closed || named && list.some((x, j) => j >= i && x.link === 'und')
      // ab dem ersten nur mit Komma angehängten Posten hinter einem bloßen „je" gilt die Zahl einmal
      if (!clear && !named && l.link === ',') open = true
      const n = open && !l.je ? l.n : l.n * times!
      if (!clear) mark.unsure.push({ n: l.n, kind: l.kind, cat: l.cat, taken: n, other: open ? l.n * times! : l.n })
      edits.push({ a: l.from, b: l.end, s: `${n} ${l.kind}` })
    })
    if (back) edits.push({ a, b: a + m[0].length + (own?.[0].length ?? 0), s: '' })
    // Der Behälter ist verteilt und zählt nicht noch einmal – außer er ist selbst etwas anderes auf der Platine („2 Motoren mit je 2 Endschaltern")
    if (hit && !used.has(hit.at) && !(kindOf(hit) && list.every(l => l.cat !== catOf(kindOf(hit!)!)))) { used.add(hit.at); edits.push({ a: hit.at, b: hit.at + hit.len, s: '' }) }
  }
  let t = text; for (const e of edits.sort((x, y) => y.a - x.a)) t = t.slice(0, e.a) + e.s + t.slice(e.b)
  const idle = all.filter(b => /^\s/.test(text.slice(b.at + b.len)) && !hits.has(b.at) && !kindOf(b) && !b.words.some(w => NO_THING.test(w) || BESIDE.test(w) || THINGS.test(w)) && !(/\bin\s+$/i.test(text.slice(0, b.at)) && /^(?:gruppen|reihen|blöcken)$/i.test(b.words[0])) && !loose.some(l => l.quote.includes(b.words[0]))).map(b => ({ quote: text.slice(b.at, b.end), n: b.n }))
  return { text: t, marks, loose, idle }
}
/** „und 2 Reserve-Ausgänge": kommen zu den genannten dazu; „davon 2 Reserve" nicht */
export function spare(t: string, what: 'aus' | 'ein'): number {
  const w = `(?:reserve|ersatz|freie[rn]?|weitere[rn]?|zusätzliche[rn]?)[\\s-]*(?:${what}g[aä]ng(?:e|en)?)(?![a-zäöüß])`
  return [...t.matchAll(re(`(?<![\\wäöüß.,])${N}\\s+${w}`))].filter(m => !/davon\s+$/i.test(t.slice(0, m.index))).reduce((s, m) => s + num(m[1]), 0)
}
