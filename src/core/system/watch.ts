// Platinendateien eines Verbunds im Blick behalten: Was ist nach einem Blick auf den Zeitstempel zu tun? Ohne Oberfläche, damit es
// sich testen lässt.

/** Stand einer Datei: eingelesen oder nicht, mit dem Zeitstempel, zu dem dieser Stand (auch ein Fehler) gehört */
export interface FileStand { board?: unknown; error?: string; time?: number | null; /** war da und fehlt jetzt; board ist dann der letzte Stand */ gone?: boolean }
/** time: Zeitstempel jetzt, null = nicht da. load = (neu) einlesen, gone = als fehlend zeigen, back = wieder da und unverändert */
export function fileStep(s: FileStand | undefined, time: number | null | undefined): 'load' | 'gone' | 'back' | null {
  if (!s) return null
  if (time === null || time === undefined) return s.board && !s.gone ? 'gone' : null
  if (time !== s.time) return 'load'
  return s.gone ? 'back' : null
}
