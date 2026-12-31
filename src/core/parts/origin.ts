// Herkunftsvermerk der Bauteildaten. Es gibt genau zwei Fälle, und der Text sagt immer, welcher gilt:
//   nachgelesen: „<Dokument>, <Stelle> (nachgelesen <Tag>)“ – die Zahl wurde an diesem Tag in diesem Dokument gelesen
//   nicht nachgelesen: allgemeine Kenntnis; die Zahl ist ein Richtwert, auch wenn sie üblich ist
// Wer eine Zahl ergänzt, darf den ersten Vermerk nur setzen, wenn er das Dokument geöffnet hat.
export const DAY = '2026-12-25'
export const gelesen = (doc: string, place: string, day = DAY) => `${doc}, ${place} (nachgelesen ${day})`
export const NOT_READ = 'allgemeine Kenntnis, Datenblatt nicht nachgelesen'
export const isRead = (src: string | undefined): boolean => /\(nachgelesen \d{4}-\d\d-\d\d\)/.test(src ?? '')
/** Trägt der Text einen der beiden Vermerke? „Datenblatt“ allein ist keine Fundstelle. */
export const hasMark = (src: string | undefined): boolean => isRead(src) || /nicht (nachgelesen|nachgeschlagen)/.test(src ?? '')
/** Kurzform für Meldungen: Der Wert stammt aus Erfahrung. Er darf warnen, aber nie etwas auf „in Ordnung" setzen */
export const UNREAD = 'aus Erfahrung, nicht nachgelesen'
