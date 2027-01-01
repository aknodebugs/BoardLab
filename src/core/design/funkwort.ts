// „Thread" im Wunschsatz: Funknetz, Gewinde oder Programmfaden? Nur das Funknetz bestimmt den Controller. Entschieden wird je Fundstelle an
// den Wörtern daneben; ohne eindeutigen Hinweis gilt sie nicht als Funk, dann fragt der Entwurf nach dem Controller.

const RADIO = '(?:wlan|w-lan|wi-?fi|bluetooth(?:[- ]le)?|\\bble\\b|zigbee|\\bmatter\\b)[\\wäöüß-]*'
const AND = '(?:\\s*[,/+&]\\s*|\\s+(?:und|oder|sowie|noch|and|or|nor)\\s+)', PREP = '(?:mit|auch|über|per|via|with|over)'
const SMART = /smart[- ]?home|home[- ]?assistant|homekit|\bmatter\b/
/** Zusammensetzungen, die nur das Funknetz meinen */
const COMPOUND = /^[- ]?(?:netz|funk|protokoll|border|router|gerät|sensor|schalter|knoten|lampe|leuchte|fähig|kompatib|enabled)/
/** Dahinter geht es um Programm oder Gewinde: „Thread M3", „Thread auf Kern 1", „Thread liest", „Thread und Mutex", „Thread mit hoher Priorität". Erlaubt ist nur das Ende des Satzteils oder ein neuer */
const AFTER = /^\s*(?:$|[.;:!?)/+&]|,(?!\s*(?:der|die|das|welcher|which|that)\b)|(?:und|oder|sowie|statt|anstatt|anstelle|für|and|or|instead|for)\b|(?:mit|with)\s)/
const CODE = 'queue|mutex|semaph|stack|task|prio|delay|interrupt|timer\\b', CODE_AFTER = new RegExp(`^\\s*(?:und|oder|sowie|and|or|mit|with|für|for)\\s+(?:[\\wäöüß]+\\s+)?(?:\\w*(?:${CODE}))`)
const CODE_TEXT = /freertos|\brtos\b|mutex|semaph|multi-?thread|\btasks?\b|\bkern \d|\bcore \d/
/** Was ein Gewinde trägt. Geräte wie „Ventilsteuerung" oder „Zwischenstecker" enden anders oder sind ausgenommen */
const MECH = /(?<!zwischen|funk|smart[- ]?|wlan[- ]?)(?:buchse|gehäuse|schraube|mutter|bolzen|hülse|abstandshalter|klemme|stecker|verschraubung|durchführung|flansch|stutzen|nippel|rohr|fitting|fassung|einsatz|deckel|kühlkörper|bohrung|sockel|steckverbinder|halterung|eins[aä]tze?|gewinde|muffe|stift|stange|niet|dübel|scheibe|kappe|messing|standoff|spacer|insert|screw|bolt|nut|socket|connector|housing|enclosure|gland|heatsink|terminal|hole)(?:e|n|s|es|en|r)?$/
/** Vom Satzteil bis „mit Thread": Welches Hauptwort trägt es? „aus Messing", „in schwarz" stehen dazwischen */
const bearer = (pre: string) => pre.replace(/\s+(?:aus|in|von|of|made of)\s+[\wäöüß-]+$/, '').split(/\s+/).at(-1) ?? ''

function isRadio(t: string, a: number): boolean {
  const pre = t.slice(0, a), post = t.slice(a + 6)
  if (COMPOUND.test(post) || /open$/.test(pre) || /\bmatter\s+(?:over|über|via|per|mit|with)\s+$/.test(pre)) return true
  if (/^ kann\b/.test(post) && !CODE_TEXT.test(t)) return true
  if (new RegExp(`^\\s+(?:statt|anstatt|anstelle(?: von)?|instead of)\\s+${RADIO}`).test(post)) return true
  if (!AFTER.test(post) || CODE_AFTER.test(post)) return false
  const part = pre.split(/[,;.:(](?=\s)/).at(-1)!, near = new RegExp(`${RADIO}${AND}(?:${PREP}\\s+)?$`).test(pre), next = new RegExp(`^${AND}(?:${PREP}\\s+)?${RADIO}`).test(post)
  const way = /(?:^|\s)(über|per|via|over|using|mit|with)\s+$/.exec(part)
  if (way) {
    if (MECH.test(bearer(part.slice(0, way.index)))) return false
    return !/mit|with/.test(way[1]) || !CODE_TEXT.test(t)
  }
  if (CODE_TEXT.test(t)) return false
  if (near || /\bfunk(?!tion)\w*(?::|\s+(?:nur|als))?\s+$/.test(pre) || (/\b(?:sondern|lieber|aber|dafür|jedoch|soll|nur|but|rather|only)\s+$/.test(pre) && (next || new RegExp(RADIO).test(pre)))) return true
  // „WLAN-Schalter ohne Relais, Thread, 12 V": wahrscheinlich Funk, aber gewollt oder nicht? Das klärt gewollt() in requirements.ts
  if (new RegExp(RADIO).test(pre) && inVerneinterListe(t, a, a + 6) === 'unklar') return true
  if (next) return /(?:^|[,;.:(]\s*|\s(?:und|oder|and|or)\s+)$/.test(pre)
  // Letztes Glied einer Aufzählung („WLAN-Schalter mit Relais und Thread"): Funk muss sonst im Satz stehen, ein Gehäuse davor darf es nicht
  return /\s(?:und|sowie|and)\s+$/.test(part) && !part.split(/\s+/).some(w => MECH.test(w)) && (SMART.test(t) || new RegExp(RADIO).test(pre))
}
/** Text gleicher Länge, in dem „thread" nur noch dort steht, wo es nicht das Funknetz meint; das Funknetz heißt darin „zigbee" wie der andere Funk nach IEEE 802.15.4 */
export const mitFunkwort = (t: string): string => t.replace(/thread\b/g, (m, a: number) => (/(?:^|[^\wäöüß]|open)$/.test(t.slice(0, a)) && isRadio(t, a) ? 'zigbee' : m))

/** Womit nach einer Verneinung etwas Neues beginnt: ein Gegensatz, ein Verhältniswort, eine Zahl oder ein Verb */
const FRESH = '(?:mit|aber|sondern|dafür|jedoch|nur|lieber|für|an|am|auf|über|per|via|in|im|with|but|for|at|on|only|rather|ist|sind|soll\\w*|muss|kann|hat|braucht|wird|will|möchte|schaltet|steuert|misst|liest|zeigt|is|are|has|needs|should|must|can|ohne|kein\\w*|without|no)(?![\\wäöüß])'
const ITEM = `(?!${FRESH})[a-zäöüß][\\wäöüß./²-]*(?:\\s+(?!${FRESH}|(?:und|oder|sowie|noch|and|or|nor)\\s)[a-zäöüß][\\wäöüß./²-]*){0,2}`
const LIST = new RegExp(`(?:^|[^\\wäöüß])(?:ohne|kein(?:e[nrms]?)?|weder|without|no|neither)\\s+${ITEM}(?:\\s*,\\s*${ITEM})*(\\s*,\\s*|\\s+(?:und|oder|sowie|noch|and|or|nor)\\s+)$`), CLOSED = new RegExp(`^(?:[\\wäöüß-]*)(?:\\s*,\\s*${ITEM})*\\s+(?:und|oder|sowie|and|or)\\s+${ITEM}`)
/**
 * Steht die Fundstelle [a, b) als weiteres Glied in einer verneinten Aufzählung? „ohne WLAN, Thread und Relais" verneint alle drei. „ohne WLAN, Thread, 12 V" kann
 * beides heißen, ebenso „ohne Akku, Thread und 2 Relais": Dann ist es 'unklar', und der Entwurf fragt, statt zu raten.
 */
export function inVerneinterListe(t: string, a: number, b: number): 'ja' | 'unklar' | undefined {
  const m = LIST.exec(t.slice(Math.max(0, a - 120), a)); if (!m) return undefined
  return !m[1].includes(',') || CLOSED.test(t.slice(b)) ? 'ja' : 'unklar'
}
