// Langes Rechnen als Auftrag: Manche Programme brechen einen Werkzeugaufruf nach einer festen Zeit ab und verwerfen das Ergebnis. Dauert einer länger,
// bekommt das Programm vorher eine Auftragsnummer und holt das Ergebnis mit get_result ab; gerechnet wird ohne Unterbrechung weiter.
// Läuft im Haupt-Thread (server.ts), der auch während einer Rechnung antwortet.

/** Spätestens so schnell antworten (ms), wenn das Programm eine feste Zeitgrenze hat. Üblich sind 60 s, der Rest ist Reserve für den Weg */
export const ANSWER_MS = 50_000
/** Programme mit fester Zeitgrenze je Aufruf, an ihrem gemeldeten Namen erkannt */
const STRICT = /codex/i
/** 0 = ohne Grenze. BOARDLAB_ANTWORT_MS setzt sie von Hand, „aus" schaltet sie ab */
export function answerLimit(client: string, strict: boolean, env = process.env.BOARDLAB_ANTWORT_MS): number {
  if (env === 'aus') return 0
  const own = Number(env); if (env && Number.isFinite(own) && own > 0) return Math.max(50, own)
  return strict || STRICT.test(client) ? ANSWER_MS : 0
}

interface Job<T> { id: string; name: string; t0: number; result?: T }
export class Jobs<T> {
  private list = new Map<string, Job<T>>(); private n = 0; private waits = new Set<() => void>()
  /** Fertige Ergebnisse bleiben liegen, bis so viele neuere da sind: Geht eine Antwort verloren, lässt sie sich noch einmal holen */
  constructor(private readonly keep = 8) {}
  open(name: string, t0 = Date.now()): string {
    const id = `A${++this.n}`; this.list.set(id, { id, name, t0 })
    for (const j of [...this.list.values()].filter(x => x.result !== undefined).slice(0, -this.keep)) this.list.delete(j.id)
    return id
  }
  done(id: string, result: T) { const j = this.list.get(id); if (j) { j.result = result; for (const w of [...this.waits]) w() } }
  ticket(id: string): object {
    const j = this.list.get(id)!
    return { job: id, state: 'rechnet', tool: j.name, seconds: Math.round((Date.now() - j.t0) / 1000), next: `Das ist noch kein Ergebnis. Es kommt mit get_result {"job": "${id}"}; den Aufruf nicht wiederholen.` }
  }
  /** Ergebnis, wenn es innerhalb von wait ms kommt, sonst der Stand; unbekannt: Meldung */
  async take(id: string, wait: number, stop?: AbortSignal): Promise<{ result: T } | { info: object } | { error: string }> {
    const key = id.trim().toUpperCase(), j = this.list.get(key)
    if (!j) return { error: `Den Auftrag ${id || '(ohne Nummer)'} gibt es nicht${this.list.size ? `. Vorhanden: ${[...this.list.keys()].join(', ')}` : ', zurzeit läuft keiner'}. Nach einem Neustart den Aufruf wiederholen.` }
    if (j.result === undefined && wait > 0) await new Promise<void>(res => {
      const end = () => { if (j.result === undefined && !stop?.aborted && Date.now() < until) return; clearTimeout(t); this.waits.delete(end); res() }
      const until = Date.now() + wait - 5, t = setTimeout(end, wait); this.waits.add(end); stop?.addEventListener('abort', end)
    })
    return j.result !== undefined ? { result: j.result } : { info: this.ticket(key) }
  }
}
