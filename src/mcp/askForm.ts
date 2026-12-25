// Rückfragen als Formular (MCP-Elicitation): Meldet das Programm, in dem der Server läuft, dass es Formulare zeigen kann,
// gibt es ask_user – mit allen offenen Fragen oder den Annahmen auf einmal. Meldet es das nicht, ist ask_user nicht
// angemeldet, und die Texte sagen „im Chat fragen" (stages.ts). Ablehnen und Abbrechen sind nie eine Zustimmung.
import { randomInt } from 'node:crypto'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Session } from './session'

export interface FormField { key: string; title: string; description?: string; options?: string[]; default?: string }
/** Zeigt das Formular; undefined = abgelehnt oder abgebrochen */
export type FormAsk = (message: string, fields: FormField[], stop?: AbortSignal) => Promise<Record<string, string> | undefined>

/** So lange darf der Nutzer überlegen (das Programm selbst kann früher abbrechen) */
const WAIT_MS = 30 * 60_000
export function formAsk(server: McpServer): FormAsk {
  return async (message, fields, stop) => {
    const properties = Object.fromEntries(fields.map(f => [f.key, { type: 'string' as const, title: f.title, ...(f.description ? { description: f.description } : {}), ...(f.options?.length ? { enum: f.options } : {}), ...(f.default ? { default: f.default } : {}) }]))
    const r = await server.server.elicitInput({ mode: 'form', message, requestedSchema: { type: 'object', properties, required: fields.filter(f => f.options?.length).map(f => f.key) } }, { timeout: WAIT_MS, ...(stop ? { signal: stop } : {}) })
    return r.action === 'accept' ? Object.fromEntries(Object.entries(r.content ?? {}).map(([k, v]) => [k, String(v)])) : undefined
  }
}

type Msg = { id?: string | number; method?: string; params?: object }
/**
 * Nummern der Anfragen an das Claude-Programm. Jeder Server und jeder Arbeits-Thread zählt seine wieder ab 0; ein altes, noch offenes
 * Formular hätte dann dieselbe Nummer wie das neue, und das „Ja" zur ersten Frage beantwortete die zweite. Nach außen bekommt darum
 * jede Anfrage eine eigene Nummer, und angenommen wird eine Antwort nur, solange ihr Formular noch gilt.
 */
export class FormIds {
  private readonly base = randomInt(1, 2 ** 31) * 1e6
  private n = 0
  private open = new Map<string | number, string | number>()
  /** Nachricht des Arbeits-Threads mit eigener Nummer; null = Abbruch einer Anfrage, die es nicht mehr gibt */
  out(m: Msg): Msg | null {
    if (m.id !== undefined) { const id = this.base + ++this.n; this.open.set(id, m.id); return { ...m, id } }
    if (m.method !== 'notifications/cancelled') return m
    const inner = (m.params as { requestId?: unknown } | undefined)?.requestId
    for (const [id, i] of this.open) if (i === inner) { this.open.delete(id); return { ...m, params: { ...m.params, requestId: id } } }
    return null
  }
  /** Antwort des Programms, zurück auf die Nummer des Threads; null = verspätet oder fremd */
  back(m: Msg): Msg | null {
    const inner = this.open.get(m.id!); if (inner === undefined) return null
    this.open.delete(m.id!); return { ...m, id: inner }
  }
  /** Alle offenen zurückziehen (der Thread, der gefragt hat, ist weg) */
  drop(): object[] { const l = [...this.open.keys()].map(requestId => ({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId, reason: 'BoardLab hat neu begonnen' } })); this.open.clear(); return l }
}

const OWN = 'Etwas anderes (unten eintragen)', YES = 'Ja, so bauen', CHANGE = 'Nein, ich möchte etwas ändern'
const say = (text: string) => ({ content: [{ type: 'text' as const, text }] })
const NOT_ANSWERED = 'Der Nutzer hat das Formular nicht ausgefüllt. Das ist keine Zustimmung: nichts bauen, im Chat nachfragen, was er möchte.'

/** ask_user für Programme mit Formular; anfangs abgeschaltet, eingeschaltet nach der Anmeldung des Programms */
export function registerFormAsk(server: McpServer, s: Session, ask: FormAsk, done: () => void = () => undefined): string {
  const tool = server.registerTool('ask_user', {
    description: 'Dem Nutzer ein Formular zeigen und auf die Antwort warten. Ohne Angaben: alle offenen Fragen aus plan_design, sonst die Annahmen zur Freigabe – BoardLab übernimmt die Antworten selbst. Mit question und options: eine eigene Frage. Abbruch ist keine Zustimmung.',
    inputSchema: { question: z.string().max(600).optional(), options: z.array(z.string()).max(12).optional().describe('Antwortvorschläge') }, annotations: { readOnlyHint: true, openWorldHint: false }
  }, async (a: { question?: string; options?: string[] }, extra?: { signal?: AbortSignal }) => {
    const stop = extra?.signal, form: FormAsk = (m, f) => ask(m, f, stop)
    // Was hier gezeigt wird, gilt auch für die Antwort – ein zweiter Aufruf kann inzwischen etwas anderes geplant haben
    const at = s.openForms()
    try {
      if (a.question) {
        const r = await form(a.question, [...(a.options?.length ? [{ key: 'antwort', title: 'Antwort', options: [...a.options, OWN] }] : []), { key: 'eigen', title: a.options?.length ? 'Eigene Antwort (nur bei „Etwas anderes")' : 'Antwort' }])
        if (!r) return say(NOT_ANSWERED)
        const answer = r.antwort && r.antwort !== OWN ? r.antwort : r.eigen?.trim()
        return say(answer ? 'Antwort des Nutzers: ' + answer : NOT_ANSWERED)
      }
      const { questions, assumptions } = at
      if (questions.length) {
        const r = await form(`BoardLab braucht ${questions.length === 1 ? 'eine Entscheidung' : questions.length + ' Entscheidungen'}, bevor gebaut wird.`, [
          ...questions.map(q => ({ key: q.field, title: q.question, description: [q.why, ...q.options.map((o, i) => q.effects[i] ? `${o}: ${q.effects[i]}` : '')].filter(Boolean).join(' · ').slice(0, 900), options: [...q.options, OWN], ...(q.suggest ? { default: q.suggest } : {}) })),
          { key: 'eigen', title: 'Eigene Angaben (optional)', description: 'Hier eintragen, was oben nicht zur Wahl steht.' }])
        if (!r) return say(NOT_ANSWERED)
        const notes = questions.map(q => r[q.field] && r[q.field] !== OWN ? `${q.field}: ${r[q.field]} – ${s.recordAnswer({ field: q.field, answer: r[q.field] }, at)}` : `${q.field}: noch offen, siehe eigene Angaben`)
        return say(notes.join('\n') + s.otherWish(at) + (r.eigen?.trim() ? `\nEigene Angaben des Nutzers: ${r.eigen.trim()} – einer Frage zuordnen und mit plan_design über answers übernehmen, sonst nachfragen.` : ''))
      }
      if (assumptions.length) {
        const r = await form(`So würde gebaut:\n${assumptions.map(x => '• ' + x.text).join('\n')}`.slice(0, 6000), [{ key: 'freigabe', title: 'Passt das so?', options: [YES, CHANGE] }, { key: 'eigen', title: 'Was soll anders sein? (optional)' }])
        s.listShown(at)
        if (!r) return say(NOT_ANSWERED)
        if (r.freigabe === YES && !r.eigen?.trim()) { s.approve(at); return say('Der Nutzer hat die Annahmen freigegeben.' + (s.otherWish(at) || ' Jetzt build_design ohne Angaben aufrufen.')) }
        return say(`Noch nicht freigegeben. Der Nutzer möchte etwas ändern: ${r.eigen?.trim() || '(ohne Angabe – im Chat nachfragen)'}. Änderung mit plan_design über answers übernehmen, dann die Annahmen erneut zeigen.`)
      }
      return { isError: true, ...say('Keine offenen Fragen. Für eine eigene Frage question angeben.') }
    } catch (e) {
      if (!stop?.aborted) s.listShown(at)
      return { isError: true, ...say(`Das Formular ließ sich nicht zeigen (${(e as Error).message.slice(0, 200)}). Die Frage im Chat stellen und auf die Antwort warten.`) }
    } finally { done() }
  })
  tool.disable()
  const before = server.server.oninitialized
  server.server.oninitialized = () => { before?.(); if (server.server.getClientCapabilities()?.elicitation?.form) { s.askVia = 'form'; tool.enable() } }
  return 'ask_user'
}
