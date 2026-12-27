// Dateinamen für Fertigung und Weitergabe: nur Zeichen, die jeder Fertiger und jedes System annimmt, aber noch lesbar
const PLAIN: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss', ẞ: 'SS', µ: 'u', μ: 'u', æ: 'ae', Æ: 'Ae', ø: 'o', Ø: 'O' }
/** „Lüfter Größe" → „Luefter_Groesse", „Café/2" → „Cafe_2"; was dann noch übrig ist (Leerzeichen, Pfadtrenner …), wird zu _ */
export const fileStem = (name: string): string =>
  name.normalize('NFC').replace(/[äöüÄÖÜßẞµμæÆøØ]/g, c => PLAIN[c]).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '_')
