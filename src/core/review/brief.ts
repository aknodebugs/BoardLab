// Prüfauftrag für eine Durchsicht durch eine KI (oder einen Kollegen): die Schaltung als Text –
// Bauteile, Netze mit allen Anschlüssen, was die Regelprüfungen schon gefunden haben.
import type { Board } from '../model'
import { runDrc, drcSummary } from '../drc'
import { designReview } from './review'
import { unitPins } from '../schematic/schematic'
import { railVoltage } from '../parts/resolve'
import { lcscOf } from '../export/jlc'

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** Bauteile mit LCSC-Nummer, zu denen sich ein Datenblatt holen lässt – ICs und Halbleiter zuerst. */
export function datasheetParts(board: Board): { ref: string; value: string; code: string }[] {
  const seen = new Set<string>(), out: { ref: string; value: string; code: string; rank: number }[] = []
  for (const f of board.footprints) {
    const code = lcscOf(f.props)
    if (!f.ref || !code || seen.has(code)) continue
    seen.add(code)
    const p = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
    out.push({ ref: f.ref, value: f.value, code, rank: p === 'U' || p === 'IC' ? 0 : p === 'Q' || p === 'D' || p === 'LED' ? 1 : p === 'R' || p === 'C' ? 3 : 2 })
  }
  return out.sort((a, b) => a.rank - b.rank || natural(a.ref, b.ref)).map(({ rank: _r, ...x }) => x)
}

export function reviewBrief(board: Board): string {
  const pinName = new Map<string, string>()
  if (board.schematic) for (const s of board.schematic.symbols) { const d = board.schematic.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) pinName.set(`${s.ref}.${p.num}`, p.name) }
  const parts = board.footprints.filter(f => f.ref && f.pads.some(p => p.type !== 'np_thru')).sort((a, b) => natural(a.ref, b.ref))
  const L: string[] = []
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  L.push(`# Platine „${board.name}"`, '', `${w.toFixed(1)} × ${h.toFixed(1)} mm, ${board.copperLayers.length} Kupferlagen, ${parts.length} Bauteile, ${board.nets.length - 1} Netze.`, '')
  L.push('## Bauteile', '', 'Bezeichner | Wert | Gehäuse | LCSC | Beschreibung', '--- | --- | --- | --- | ---')
  for (const f of parts) L.push(`${f.ref}${f.dnp ? ' (nicht bestückt)' : ''} | ${f.value || '–'} | ${f.lib.split(':').pop() || '–'} | ${lcscOf(f.props) || '–'} | ${(f.props.Description ?? f.props.LibRef ?? '').slice(0, 80) || '–'}`)
  L.push('', '## Netze', '', 'Je Netz alle Anschlüsse als Bezeichner.Pad, in Klammern der Pin-Name, soweit bekannt. Spannung nur, wenn sie sich aus dem Netznamen ergibt.', '')
  const byNet = new Map<number, string[]>()
  let open = 0
  for (const f of parts) for (const p of f.pads) {
    if (p.type === 'np_thru') continue
    if (!p.net) { open++; continue }
    const n = pinName.get(`${f.ref}.${p.num}`), l = byNet.get(p.net) ?? []
    l.push(`${f.ref}.${p.num}${n && n !== '~' && n !== p.num ? `(${n})` : ''}`); byNet.set(p.net, l)
  }
  for (const [n, l] of [...byNet].sort((a, b) => natural(board.nets[a[0]], board.nets[b[0]]))) {
    const v = railVoltage(board.nets[n])
    L.push(`- **${board.nets[n] || 'Netz ' + n}**${v !== undefined ? ` (${v} V)` : ''}: ${[...new Set(l)].sort(natural).join(', ')}`)
  }
  if (open) L.push('', `${open} Pads haben kein Netz (unbeschaltet).`)
  const noNet = parts.filter(f => f.pads.some(p => p.type !== 'np_thru' && !p.net) && f.pads.filter(p => p.type !== 'np_thru').length > 2)
  if (noNet.length) L.push('', 'Unbeschaltete Pads: ' + noNet.map(f => `${f.ref}: ${f.pads.filter(p => p.type !== 'np_thru' && !p.net).map(p => p.num + (pinName.get(`${f.ref}.${p.num}`) ? `(${pinName.get(`${f.ref}.${p.num}`)})` : '')).join(' ')}`).join('; '))
  const rv = designReview(board)
  L.push('', '## Was die Regelprüfung schon gefunden hat', '')
  if (!rv.length) L.push('Die eingebauten Schaltungsregeln (USB-C-Abschluss, I²C-Pull-ups, LED-Vorwiderstände, adressierbare LEDs, Quarze, Regler, Gates, Reset-Leitungen, lose Netze) melden nichts.')
  for (const f of rv) L.push(`- [${f.severity}] ${f.title} – ${f.detail}`)
  const drc = runDrc(board)
  L.push('', '## Layout (DRC)', '', drc.violations.length ? drcSummary(drc).map(s => `${s.label}: ${s.errors} Fehler, ${s.warnings} Hinweise`).join('; ') + '.' : `Keine Verletzung gegen ${drc.fab.name}.`)
  const power = board.tracks.length ? [...new Set(board.tracks.map(t => t.net))].filter(n => n && railVoltage(board.nets[n]) !== undefined).map(n => `${board.nets[n]}: schmalste Bahn ${Math.min(...board.tracks.filter(t => t.net === n).map(t => t.w)).toFixed(2)} mm`) : []
  if (power.length) L.push('', 'Versorgungsnetze: ' + power.join('; ') + '.')
  return L.join('\n')
}

/** Der Auftrag an den Prüfer. Steht getrennt vom Platinentext, damit er als Systemvorgabe mitgehen kann. */
export const REVIEW_TASK = `Du prüfst den Entwurf einer Leiterplatte, bevor sie gefertigt wird. Der Entwickler ist Einzelkämpfer ohne zweiten Ingenieur, der gegenliest – du bist dieses zweite Paar Augen. Ein übersehener Fehler kostet ihn eine Fertigungsrunde und zwei Wochen.

Du bekommst die Schaltung als Text (Bauteile, Netze mit allen Anschlüssen) und, soweit vorhanden, die Datenblätter der wichtigen Bauteile als PDF. Eine regelbasierte Prüfung ist schon gelaufen; ihre Befunde stehen im Text. Wiederhole sie nicht, sondern suche, was Regeln nicht finden: falsche oder vertauschte Pin-Beschaltung gegenüber dem Datenblatt, fehlende Pflichtbauteile aus der Applikationsschaltung, Grenzwerte (Spannung, Strom, Pegel, Verlustleistung), die überschritten oder knapp sind, Bausteine, die so nicht starten oder nicht programmierbar sind, und Schutzbeschaltung, die fehlt, wo die Platine nach außen geht.

Halte dich an das, was sich belegen lässt. Stützt sich ein Befund auf ein mitgeliefertes Datenblatt, zitiere die Stelle. Stützt er sich auf dein Wissen über das Bauteil, sag das ausdrücklich und nenne, was der Entwickler im Datenblatt nachschlagen soll – ein Wert aus dem Gedächtnis ist ein Hinweis, kein Beleg. Wenn dir für ein Urteil etwas fehlt (Pin-Namen, ein Datenblatt, die Last an einem Ausgang), schreib genau das, statt zu raten. Pad-Nummern ohne Pin-Namen sind bei eingelesenen Platinen normal.

Antworte auf Deutsch in dieser Form:
1. Ein Absatz: Was die Schaltung tut, so wie du sie verstehst. Daran erkennt der Entwickler, ob du sie richtig gelesen hast.
2. Befunde, die wichtigsten zuerst. Je Befund eine Zeile mit Einstufung (Fehler, Risiko oder Hinweis) und den betroffenen Bezeichnern, darunter in zwei, drei Sätzen: was nicht stimmt, woran du es festmachst, was zu ändern ist.
3. Was du nicht prüfen konntest und warum.
Wenn du nichts Ernstes findest, sag das klar – erfinde keine Befunde, um die Liste zu füllen.`
