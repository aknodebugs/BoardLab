// Wörter mit Sicherheitsbezug im Wunsch. Umgekehrte Beweislast wie in unheard.ts, nur strenger: Ein Merkmal in der Nähe (Not-Aus-Eingang, Fühler,
// Lastausgang) beweist die Eigenschaft nicht. Erfüllt ist sie nur mit dem Bauteil, das sie herstellt; sonst steht sie offen.
/** Der Satz handelt von etwas, das Menschen verletzen kann: Dort sperrt eine unerfüllte Sicherheitsforderung */
export const EMERGENCY = /not-?\s?(?:aus|halt|stopp?)(?![a-zäöüß])|e-?stop\b|emergency[- ]stop|pilztaster|not-?taster|schutztür|lichtgitter|zweihand|maschinenrichtlinie/
/** Energie wegnehmen: Eine Sperre der Steuereingänge genügt dafür nicht. „stromlos geschlossen" (Ventil) ist eine Bauart, keine Forderung */
export const CUT = /(?:strom|spannungs|energie)(?:los|frei)(?:e[nrsm]?)?(?![a-zäöüß])(?!\s+(?:geschlossen|offen|zu\b|auf\b|geöffnet|zustand))/g
/** dasselbe umschrieben; gilt nur neben Not-Aus als Sicherheitsforderung („Strom für den Lüfter abschalten" ist ein Lastausgang) */
export const CUT_LOOSE = /(?<!ge)trenn(?:t|en|e|ung)?(?![a-zäöüß])[^.;,]{0,24}(?:versorgung|strom|spannung|netz|akku|batterie|energie)\w*|(?:versorgung|strom|spannung|netz|energie|akku|batterie)\w*[^.;,]{0,24}(?:(?:ab|unter|weg)?(?:ge)?trenn|unterbr[ie]ch|unterbroch|kapp|abschalt|abgeschalt|wegnehm|wegnimm|wegschalt)\w*|(?:nimmt|nehmen)[^.;,]{0,24}(?:strom|spannung|versorgung)\s+weg|(?:keine?n?)\s+(?:strom|spannung)(?:\s+mehr)?\s+(?:\w+\s+)?(?:bekomm|krieg|erh[aä]lt|hat\b|haben|anlieg|führ)\w*|(?:strom|spannung|versorgung)\s+(?:\w+\s+){0,2}weg(?![a-zäöüß])|sicher(?:e[nrsm]?)?\s+(?:abschalt|ausschalt|abgeschalt|trenn|stillsetz)\w*/g
export const CERTIFIED = /zertifi\w*(?!\s+(?:funk|wlan|modul|netzteil))|sicherheitsgericht\w*|sicherheitsfunktion\w*|\bsil\s?-?[1-4]\b|(?:en\s?)?(?:iso\s?)?(?:13849|13850|61508|62061|60204)\b|\bt[üu]v\b(?:[\s-]*gepr\w*)?/g
export const REDUNDANT = /redundan\w*|(?:zwei|2-?\s?)kanalig\w*(?=\s+(?:not|sicher|abschalt))|(?<=(?:not-?\s?(?:aus|halt)|pilztaster)[^.;]{0,24})(?:zwei|2-?\s?)kanalig\w*|ausfallsicher\w*|fehlersicher\w*|fail-?\s?safe\w*/g
export const EXPLOSION = /eigensicher\w*|explosions(?:geschützt|schutz|sicher)\w*|\bex-?schutz\w*|\batex\b/g
/** Alles Übrige: „überlastsicher", „berührungssicher", „hitzebeständig", „Blitzschutz", „selbsthemmend" */
export const PROPERTY = /(?<![a-zäöüß])(?:fi|rcd|esd|emv|ce|ul|vde)[\s-]+(?:schutz|konform|gerecht)\w*|(?<![a-zäöüß])(?!(?:un|ver|ab)sicher)(?!(?:sommer|stadt|volks|schul|oktober|garten|straßen)fest)(?!(?:sonnen|sicht|insekten|wind|daten|kopier|umwelt|klima|tier|jugend|lärm|passwort)-?schutz)[a-zäöüß0-9-]{2,}(?:sicher(?:heit)?|(?<!au|ö)fest|(?<!ver)dicht|geschützt|hemm(?:end|ung)|beständig|resistent|isoliert|konform|schutz)(?:e[nrsm]?)?(?![a-zäöüß])/
/** Bauteile, die eine dieser Eigenschaften wirklich herstellen */
export function proven(word: string, has: (re: RegExp) => boolean, extra: (id: string) => boolean): boolean {
  if (/verpol/.test(word)) return has(/^revpol/)
  if (/überspannung|\besd|eingangs|surge|^stoß/.test(word)) return extra('protect')
  if (/^bus/.test(word)) return extra('busprotect')
  if (/tiefentlad|zellen/.test(word)) return has(/^bat_guard$/)
  return false
}
