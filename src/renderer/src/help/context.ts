// Wozu gehört die Stelle, an der der Nutzer gerade ist? Bedienelemente tragen data-help="<Thema>"; gesucht wird vom
// Element unter dem Mauszeiger nach außen. Ohne Treffer entscheidet der offene Reiter.
import { topicById } from './topics'

const TAB_TOPIC: Record<string, string> = {
  view: 'view', case: 'case', schematic: 'sch-basics', layout: 'layout', measure: 'measure', flow: 'flow', emc: 'emc', checks: 'checks', bom: 'bom-order',
  // frühere Schritte, heute in „Strom & Wärme"
  thermal: 'flow', current: 'flow'
}
let mouse: { x: number; y: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', e => { mouse = { x: e.clientX, y: e.clientY } }, { passive: true })
  window.addEventListener('pointerleave', () => { mouse = null })
}

const ok = (e: Element | null) => { const id = e?.getAttribute('data-help'); return id && topicById(id) ? id : undefined }
/** Vom Element nach außen; in Seitenleisten gehört ein Element zur letzten Überschrift davor (h2/h3 mit data-help). */
const topicOf = (el: Element | null): string | undefined => {
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    const own = ok(e); if (own) return own
    if (e.parentElement?.tagName === 'ASIDE') {
      for (let p = e.previousElementSibling; p; p = p.previousElementSibling) if (/^H[23]$/.test(p.tagName)) { const id = ok(p); if (id) return id; break }
    }
  }
  return undefined
}

/** Thema zur aktuellen Stelle: Maus → Eingabefeld mit Fokus → Reiter → Überblick. */
export function contextTopic(tab: string, hasBoard: boolean, libOpen: boolean): string {
  const under = mouse ? document.elementFromPoint(mouse.x, mouse.y) : null
  const a = document.activeElement
  return topicOf(under) ?? topicOf(a && a !== document.body ? a : null) ?? (libOpen ? 'library' : !hasBoard ? 'start' : TAB_TOPIC[tab] ?? 'start')
}
