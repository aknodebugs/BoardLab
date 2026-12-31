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
const MECH = /(?<!zwischen|funk|smart[- ]?|wlan[- ]?)(?:buchse|gehäuse|schraube|mutter|bolzen|hülse|abstandshalter|klemme|stecker|verschraubung|durchführung|flansch|stutzen|nippel|rohr|fitting|fassung|einsatz|deckel|kühlkörper|bohrung|sockel|steckverbinder|halterung|standoff|spacer|insert|screw|bolt|nut|socket|connector|housing|enclosure|gland|heatsink|terminal|hole)(?:n|s|es|en|r)?$/
const NOT = '(?:ohne|kein\\w*|weder|without|no|neither)'

/** Vom Satzteil bis „mit Thread": Welches Hauptwort trägt es? „aus Messing", „in schwarz" stehen dazwischen */
const bearer = (pre: string) => pre.replace(/\s+(?:aus|in|von|of|made of)\s+[\wäöüß-]+$/, '').split(/\s+/).at(-1) ?? ''

function isRadio(t: string, a: number): boolean {
  const pre = t.slice(0, a), post = t.slice(a + 6)
  if (COMPOUND.test(post) || /open$/.test(pre) || /\bmatter\s+(?:over|über|via|per|mit|with)\s+$/.test(pre)) return true
  if (/^ kann\b/.test(post) && !CODE_TEXT.test(t)) return true
  if (!AFTER.test(post) || CODE_AFTER.test(post)) return false
  // „ohne Zigbee, Thread und Matter": Die Verneinung gilt für die ganze Aufzählung, wenn sie nur Funkwörter enthält
  if (new RegExp(`\\b${NOT}\\s+(?:${RADIO}${AND}(?:${PREP}\\s+)?)+$`).test(pre) && (/(?:und|oder|sowie|noch|and|or|nor)\s+$/.test(pre) || new RegExp(`^(?:${AND}${RADIO})*\\s+(?:und|oder|sowie|and|or)\\s+${RADIO}`).test(post))) return false
  const part = pre.split(/[,;.:(](?=\s)/).at(-1)!, near = new RegExp(`${RADIO}${AND}(?:${PREP}\\s+)?$`).test(pre), next = new RegExp(`^${AND}(?:${PREP}\\s+)?${RADIO}`).test(post)
  const way = /(?:^|\s)(über|per|via|over|mit|with)\s+$/.exec(part)
  if (way) {
    if (MECH.test(bearer(part.slice(0, way.index)))) return false
    return !/mit|with/.test(way[1]) || !CODE_TEXT.test(t)
  }
  if (CODE_TEXT.test(t)) return false
  if (near || /\bfunk(?!tion)\w*(?::|\s+(?:nur|als))?\s+$/.test(pre) || (/\b(?:sondern|lieber|but|rather)\s+$/.test(pre) && new RegExp(RADIO).test(pre))) return true
  if (next) return /(?:^|[,;.:(]\s*|\s(?:und|oder|and|or)\s+)$/.test(pre)
  // Letztes Glied einer Aufzählung („WLAN-Schalter mit Relais und Thread"): Funk muss sonst im Satz stehen, ein Gehäuse davor darf es nicht
  return /\s(?:und|sowie|and)\s+$/.test(part) && !part.split(/\s+/).some(w => MECH.test(w)) && (SMART.test(t) || new RegExp(RADIO).test(pre))
}
/** Text gleicher Länge, in dem „thread" nur noch dort steht, wo es nicht das Funknetz meint; das Funknetz heißt darin „zigbee" wie der andere Funk nach IEEE 802.15.4 */
export const mitFunkwort = (t: string): string => t.replace(/thread\b/g, (m, a: number) => (/(?:^|[^\wäöüß]|open)$/.test(t.slice(0, a)) && isRadio(t, a) ? 'zigbee' : m))
