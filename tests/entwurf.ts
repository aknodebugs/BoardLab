// Autonomer Entwurf (Stufe 4) von Anfang bis Ende über die echten Werkzeuge – ohne Sprachmodell (Stichwort-Parser)
// und mit einem vorgetäuschten Modell. Rückfragen beantwortet ein Skript. Braucht die Bibliothek.
//   npx tsx tests/entwurf.ts [Bibliotheksordner]
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { appOutDirs } from '../src/mcp/files'
import { Session } from '../src/mcp/session'
import { sessionRunner } from '../src/assistant/tune'
import { approvesPlan, changedFields, confirmsOnly, designArgs, docTracker, finalMessage, isChosen, mergeRequirements, modelOnlyFeatures, projectChanged, projectKey, projectOfLive, REPLACING_TOOLS, replacesProject, replyParts, report, runEntwurf, withoutDependents, withRequires, type ChooseSpec, type EntwurfOptions, type EntwurfProgress } from '../src/assistant/entwurf'
import { claudeJsonPrompt, parseJsonLoose } from '../src/assistant/entwurfModel'
import { coerceRequirements, LOAD_SWITCH, parseRequirements, type Requirements } from '../src/core/design/requirements'
import { applySuggestions, costOf, type Suggestion } from '../src/core/design/suggest'
import { REVISE_SCHEMA, revisePrompt, reviseRequirements } from '../src/core/design/revise'
import type { ToolRunner } from '../src/assistant/local'

/** Fragen zur Art des Geräts (questions.ts) kommen seit 0.9 vor den Ergänzungen: Bus im Fahrzeug, Ort und Kontakte der Relais */
const DEVICE = /Fahrzeug|Relais auf der Platine|Relaiskontakte|Vorschlag:/
let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, 'index', 'symbols.json'))) { console.log('Bibliothek nicht gefunden – übersprungen'); process.exit(0) }
process.env.BOARDLAB_LIB = lib

// ---------- Hilfen ----------
ok((parseJsonLoose('<think>hm</think>```json\n{"a":1}\n```') as { a: number }).a === 1 && (parseJsonLoose('Antwort: {"b":2} fertig') as { b: number }).b === 2, 'JSON aus Modelltext: Denkblock, Codeblock, eingebettet')
{
  const p = parseRequirements('ESP32 mit CAN und 2 Relais, 24 V Versorgung')
  const llm = { ...p.req, power: { source: 'usb' as const, vMin: 4.5, vMax: 5.5 }, features: [...p.req.features, 'i2c' as const] }
  const m = mergeRequirements(llm, p.req, p.known)
  ok(m.power.source === 'dc' && m.power.vMax > 20 && !m.features.includes('i2c') && m.features.includes('can'), 'Zusammenführen: sicher Erkanntes vor Modell, erfundene Funktionen fallen weg')
  const q = parseRequirements('Ein Gerät für die Werkstatt')
  const m2 = mergeRequirements({ ...q.req, features: ['i2c'] }, q.req, q.known)
  ok(m2.features.includes('i2c'), 'Zusammenführen: ohne Stichworte gelten die Funktionen des Modells')
  // Claude bekommt das Schema im Text: beim Nachtrag genau einmal und dasselbe wie bei lokalen Modellen (REVISE_SCHEMA)
  const sch = JSON.stringify(REVISE_SCHEMA), cp = claudeJsonPrompt(revisePrompt(p.req, 'mach es besser'), REVISE_SCHEMA)
  ok(cp.split(sch).length === 2 && claudeJsonPrompt('Aufgabe', { a: 1 }).includes('{"a":1}'), 'Claude-Aufgabe: Schema genau einmal im Text')
}

async function run(text: string, answers: (q: string, o: string[], c?: ChooseSpec) => string, extra: { understand?: (t: string) => Promise<unknown>; assess?: (p: string) => Promise<string>; notes?: () => string[]; json?: (p: string, schema: object) => Promise<unknown> } = {}, opts: Partial<EntwurfOptions> = {}) {
  const s = new Session(), runner = await sessionRunner(s, appOutDirs()), dir = mkdtempSync(join(tmpdir(), 'entwurf-'))
  const asked: string[] = [], chooses: ChooseSpec[] = []
  const last: EntwurfProgress[] = []
  const t0 = Date.now()
  const p = await runEntwurf({ text, folder: dir, maxRounds: 2, ...opts }, { tools: runner, ask: async (q, o, c) => { asked.push(q); if (c) chooses.push(c); return answers(q, o, c) }, signal: new AbortController().signal, ...extra }, x => last.push(x))
  await runner.close()
  return { p, s, dir, asked, chooses, events: last.length, sec: Math.round((Date.now() - t0) / 100) / 10 }
}
let lauf1: EntwurfProgress | undefined

/** Ablauf mit vorgetäuschten Werkzeugen: Plan echt (Session), Bauen, Verlegen, Bewerten und Fertigungsdaten sofort – für die Prüfungen des Ablaufs. */
async function runFast(text: string, answers: (q: string, o: string[], c?: ChooseSpec) => string, extra: { notes?: () => string[]; ctl?: AbortController; onCall?: (name: string) => void; json?: (p: string, schema: object) => Promise<unknown>; understand?: (t: string) => Promise<unknown> } = {}, opts: Partial<EntwurfOptions> = {}) {
  const s = new Session(), calls: string[] = [], reports: string[] = [], asked: string[] = [], chooses: ChooseSpec[] = [], plans: { blocks: { id: string }[]; blocking?: string[] }[] = []
  const j = (v: unknown) => ({ ok: true, text: JSON.stringify(v) })
  const tools: ToolRunner = {
    list: async () => [],
    call: async (name, args) => {
      calls.push(name); extra.onCall?.(name)
      try {
        switch (name) {
          case 'plan_design': { const pl = s.planDesign(args as { requirements?: unknown }) as unknown as { blocks: { id: string }[]; blocking?: string[] }; plans.push(pl); return j(pl) }
          case 'build_design': return j({ parts: 30, board: { width: 50, height: 40, layers: 2 }, edges: [], schematic_warnings: [] })
          case 'route_all': return j({ open_after: 0, still_open: [], seconds: 1 })
          case 'score_design': return j({ score: 90, grade: 'bestellfertig', gates: [], parts: [], hints: [], facts: { openConnections: 0 } })
          case 'export_fab': reports.push(String(args.report ?? '')); return j({ ok: true, folder: 'X:/vorgetaeuscht/' + reports.length, blockers: [], checks_failed: [], order: { level: 'ok', items: [] }, price_usd: { boards: 2, assembly: null, qty: 5 } })
          default: return j({ ok: true })
        }
      } catch (e) { return { ok: false, text: (e as Error).message } }
    }
  }
  const ctl = extra.ctl ?? new AbortController()
  const p = await runEntwurf({ text, maxRounds: 2, ...opts }, { tools, ask: async (q, o, c) => { asked.push(q); if (c) chooses.push(c); return answers(q, o, c) }, signal: ctl.signal, ...(extra.notes ? { notes: extra.notes } : {}), ...(extra.json ? { json: extra.json } : {}), ...(extra.understand ? { understand: extra.understand } : {}) }, () => {})
  return { p, calls, reports, asked, chooses, plans }
}
/** Vorgetäuschtes Sprachmodell für d.json: deutet Nachträge mit rev (bekommt die aktuellen Anforderungen), beim Mitdenken keine Empfehlung. */
function modelStub(rev: (cur: Requirements) => unknown) {
  const schemas: object[] = []
  const json = async (prompt: string, schema: object) => {
    const m = /^Aktuelle Anforderungen: (.*)$/m.exec(prompt)
    if (!/Änderungswunsch:/.test(prompt) || !m) return { recommend: [], ideas: [] }
    schemas.push(schema)
    return rev(JSON.parse(m[1]) as Requirements)
  }
  return { json, schemas }
}
const usdIn = (t: string) => { const m = /\+(\d+),(\d\d) \$ je Platine/.exec(t); return m ? +`${m[1]}.${m[2]}` : NaN }

// ---------- 0: Ablauf (schnell, Werkzeuge vorgetäuscht) ----------
{
  // flow#0 + flow#5: Nachtrag während des Laufs („noch 2 Motoren mit 9 V") → bekannt; Restart lässt „Mitdenken" erledigt
  const text = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A'
  let built = false, sent = false
  const r1 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], { onCall: n => { if (n === 'build_design') built = true }, notes: () => built && !sent ? (sent = true, ['noch 2 Motoren mit 9 V']) : [] })
  const erg = r1.p.phases.find(x => x.id === 'ergaenzungen')
  ok(r1.p.state === 'fertig' && r1.p.req?.motorVoltage === 9 && !!r1.p.known?.includes('motorVoltage') && !!r1.p.known?.includes('counts.motor'), `Nachtrag im Lauf: Motorspannung gilt und ist bekannt (known: ${r1.p.known?.join(' ')})`)
  ok(r1.p.log.some(l => /plane ab der Architektur neu/.test(l.text)) && erg?.state === 'fertig' && erg.detail === 'ohne Ergänzungen' && r1.p.phases.every(x => x.state === 'fertig'), `Neuplanung nach Nachtrag: „Mitdenken" bleibt erledigt samt Ergebnis (${erg?.state}: ${erg?.detail ?? '–'})`)
  const r2 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: r1.p, note: 'noch eine Status-LED' } })
  ok(!r2.asked.some(q => /Spannung laufen die Motoren/.test(q)) && r2.p.req?.motorVoltage === 9, `Nachtrag danach fragt die Motorspannung nicht noch einmal ab und behält 9 V (${r2.p.req?.motorVoltage} V; Fragen: ${r2.asked.map(q => q.slice(0, 30)).join(' | ')})`)
  ok(!r2.asked.some(q => /So bauen/.test(q)) && r2.calls.includes('build_design') && r2.p.approved === true, 'Nachtrag zu freigegebenem Entwurf: ohne erneute Freigabe gebaut')

  // flow#0: freie Antwort an „So bauen?" und „Sonstiges" beim Mitdenken zählen auch als bekannt
  const r3 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? 'noch 2 Motoren mit 9 V' : o[0])
  ok(r3.p.state === 'fertig' && r3.p.req?.motorVoltage === 9 && !!r3.p.known?.includes('motorVoltage'), 'freie Antwort an „So bauen?": Motorspannung gilt als bekannt')
  const r4 = await runFast(text, (q, o, c) => c ? JSON.stringify({ pick: [], other: 'noch 2 Motoren mit 9 V' }) : o[0])
  ok(r4.p.state === 'fertig' && r4.p.req?.motorVoltage === 9 && !!r4.p.known?.includes('motorVoltage'), '„Sonstiges" beim Mitdenken: Motorspannung gilt als bekannt')
  const r5 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: r4.p, note: 'noch eine Status-LED' } })
  ok(!r5.asked.some(q => /Spannung laufen die Motoren/.test(q)) && r5.p.req?.motorVoltage === 9, 'Nachtrag nach „Sonstiges": keine erneute Frage nach der Motorspannung')

  // flow#5: ohne Mitdenken bleibt „übersprungen" nach einer Neuplanung stehen
  let b2 = false, s2 = false
  const r6 = await runFast(text, (q, o) => o[0], { onCall: n => { if (n === 'build_design') b2 = true }, notes: () => b2 && !s2 ? (s2 = true, ['noch eine Status-LED']) : [] }, { suggest: false })
  ok(r6.p.state === 'fertig' && r6.p.phases.find(x => x.id === 'ergaenzungen')?.state === 'übersprungen', 'ohne Mitdenken: „übersprungen" bleibt nach der Neuplanung')

  // flow#7: Nachtrag während seiner eigenen Rückfrage abgebrochen → fertiger Entwurf bleibt samt Ordner und änderbar
  const ctl = new AbortController()
  const r7 = await runFast(text, (q, o) => { if (/nichts erkannt/.test(q)) { ctl.abort(); return 'Abbrechen' } return o[0] }, { ctl }, { resume: { last: r1.p, note: 'mach das hübscher' } })
  ok(r7.p.state === 'fertig' && r7.p.revisable === true && r7.p.folder === r1.p.folder && r7.p.score?.score === r1.p.score?.score && /Abgebrochen/.test(r7.p.message ?? '') && !r7.calls.includes('build_design') && r7.p.log.some(l => /Nachtrag ist verworfen/.test(l.text)), `Abbruch während der Rückfrage zum Nachtrag: Entwurf bleibt, wie er war (${r7.p.state}, Ordner ${r7.p.folder ?? '–'}, ${r7.p.message})`)
}
{
  // A-165: Eine Bemerkung ohne Änderung hält den laufenden Entwurf nicht auf; nur echte Änderungen planen neu
  const text = 'ESP32 Steuerung an 12 V mit 2 Relais je 1 A'
  /** Nachträge der Reihe nach, je einer nach jedem Bauen */
  const during = (list: string[][], opts: Partial<EntwurfOptions> = {}) => {
    let built = 0, sent = 0
    return runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], { onCall: n => { if (n === 'build_design') built++ }, notes: () => sent < built && sent < list.length ? list[sent++] : [] }, opts)
  }
  const count = (r: Awaited<ReturnType<typeof runFast>>, name: string) => r.calls.filter(c => c === name).length
  const n1 = await during([['das sieht ja schon gut aus', 'danke!']])
  ok(n1.p.state === 'fertig' && count(n1, 'plan_design') === 1 && count(n1, 'build_design') === 1 && n1.asked.filter(q => /So bauen/.test(q)).length === 1 && n1.p.log.filter(l => /nichts erkannt/.test(l.text)).length === 2 && !n1.p.log.some(l => /plane ab der Architektur neu/.test(l.text)), 'Bemerkung während des Laufs: im Protokoll beantwortet, Entwurf läuft weiter ohne neue Freigabe')
  const n2 = await during([['doch 24 V', 'nein, doch 12 V']])
  ok(n2.p.state === 'fertig' && count(n2, 'build_design') === 1 && n2.p.req?.power.vMax === n1.p.req?.power.vMax, 'zwei Nachträge, die sich aufheben: keine Neuplanung')
  const n3 = await during([['doch 24 V'], ['10 Stück']])
  ok(n3.p.state === 'fertig' && count(n3, 'build_design') === 3 && n3.p.req!.power.vMax > 20 && n3.p.req?.qty === 10, 'zwei echte Änderungen nacheinander: je einmal neu geplant, beide gelten')
  // eine Änderung je Neubau, ohne Ende: Es hört mit einer Erklärung auf, und der letzte Stand lässt sich fortsetzen
  const n4 = await during(Array.from({ length: 20 }, (_, i) => [`${i + 20} Stück`]))
  ok(n4.p.state === 'fehler' && /Nach 9 Änderungen/.test(n4.p.message ?? '') && n4.p.revisable === true && n4.p.req?.qty === 28 && count(n4, 'build_design') === 9, `neun Änderungen in einem Lauf: verständliche Meldung (${n4.p.message})`)
  const n5 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: n4.p, note: '30 Stück' } })
  ok(n5.p.state === 'fertig' && n5.p.req?.qty === 30, 'danach geht es mit einem Nachtrag weiter')
}
{
  // nicht gehörte Satzteile: vor „So bauen?" gefragt, Antwort gilt für Plan, Bau und Nachtrag
  const laut = 'ESP32 mit USB-C und einer Status-LED, dazu ein Flusskompensator'
  const u1 = await runFast(laut, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0])
  const uq = u1.asked.findIndex(q => /nichts anfangen: „Flusskompensator"/.test(q))
  ok(uq >= 0 && uq < u1.asked.findIndex(q => /So bauen/.test(q)) && u1.p.state === 'fertig', `Nicht gehörtes wird vor der Freigabe gefragt (${u1.asked.map(q => q.slice(0, 24)).join(' | ')})`)
  ok(!!u1.p.wishNotes?.some(n => n.quote === 'Flusskompensator' && n.as === 'unwichtig'), 'Antwort „nur zur Erklärung" ist gemerkt')
  const u2 = await runFast(laut, (q, o, c) => c ? 'Ohne Ergänzungen' : /nichts anfangen/.test(q) ? o[1] : o[0])
  ok(!!u2.p.wishNotes?.some(n => n.as === 'geht_nicht') && u2.p.state === 'fertig', 'Antwort „als offenen Punkt": gemerkt, gebaut wird trotzdem')
  const u3 = await runFast(laut, (q, o, c) => c ? 'Ohne Ergänzungen' : /nichts anfangen/.test(q) ? 'Abbrechen' : o[0])
  ok(u3.p.state === 'abgebrochen' && !u3.calls.includes('build_design'), 'Abbrechen an dieser Frage: nichts gebaut')
  // flow#1: Abbrechen an „So bauen?" → ein Nachtrag fragt die Freigabe erneut, ohne sie wird nichts gebaut
  const text = 'ESP32 mit USB-C und 2 Relais je 1 A'
  const no = (q: string, o: string[], c?: ChooseSpec) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? 'Abbrechen' : o[0]
  const a1 = await runFast(text, no)
  ok(a1.p.state === 'abgebrochen' && a1.p.revisable === true && !a1.p.approved && !a1.calls.includes('build_design'), 'Abbrechen an „So bauen?": nicht freigegeben, nichts gebaut')
  const a2 = await runFast(text, no, {}, { resume: { last: a1.p, note: 'noch eine Status-LED' } })
  ok(a2.asked.some(q => /So bauen/.test(q)) && !a2.calls.includes('build_design') && a2.p.state === 'abgebrochen', `Nachtrag ohne freigegebenen Plan: Freigabe wird gefragt, ohne sie wird nichts gebaut (Fragen: ${a2.asked.map(q => q.slice(0, 30)).join(' | ')})`)
  const a3 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: a1.p, note: 'noch eine Status-LED' } })
  ok(a3.p.state === 'fertig' && a3.p.approved === true && a3.asked.some(q => /So bauen/.test(q)), 'nach Freigabe im Nachtrag gebaut und als freigegeben gemerkt')
  const blocked = await runFast('Steckdosenleiste mit 4 Steckdosen an 230 V, per App schaltbar', (q, o) => /weitermachen/.test(q) ? 'Abbrechen' : o[0])
  ok(blocked.p.state === 'abgebrochen' && !blocked.p.approved, 'blockierter Plan gilt nicht als freigegeben')

  // flow#4: „gewählt" in Bericht und Mitgedacht folgt den Anforderungen – nach Nachtrag, Nachtrag im Lauf und Nachtrag danach
  const pickBtn = (q: string, o: string[], c?: ChooseSpec) => c ? JSON.stringify({ pick: ['button'], other: '' }) : o[0]
  const t1 = await runFast(text, pickBtn)
  ok(!!t1.p.suggest?.picked.includes('button') && /\| Taster für die Bedienung \| ja \|/.test(t1.reports[0] ?? ''), 'Taster gewählt: im Bericht „ja"')
  const t2 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: t1.p, note: 'ohne Taster' } })
  ok(!t2.p.req?.extras?.includes('button') && !t2.p.suggest?.picked.includes('button') && /\| Taster für die Bedienung \| nein \|/.test(t2.reports.at(-1) ?? ''), `„ohne Taster" danach: nicht mehr als gewählt gezeigt, Bericht „nein" (picked: ${t2.p.suggest?.picked.join(' ')})`)
  const t3 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0])
  const t4 = await runFast(text, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: t3.p, note: 'mit Taster' } })
  ok(!!t4.p.req?.extras?.includes('button') && !!t4.p.suggest?.picked.includes('button') && /\| Taster für die Bedienung \| ja \|/.test(t4.reports.at(-1) ?? ''), 'abgelehnt, dann „mit Taster" nachgetragen: gewählt, Bericht „ja"')
  let b = false, sn = false
  const t5 = await runFast(text, pickBtn, { onCall: n => { if (n === 'build_design') b = true }, notes: () => b && !sn ? (sn = true, ['ohne Taster']) : [] })
  ok(t5.p.state === 'fertig' && !t5.p.suggest?.picked.includes('button') && /\| Taster für die Bedienung \| nein \|/.test(t5.reports.at(-1) ?? ''), 'Nachtrag im Lauf „ohne Taster": nicht mehr gewählt, Bericht „nein"')

  // flow#7: Abbruch beim Mitdenken eines Nachtrags (vor dem Neubau) → Entwurf bleibt
  const m1 = await runFast(text, (q, o, c) => c ? 'Abbrechen' : o[0], {}, { resume: { last: t3.p, note: 'doch 24 V Netzteil' } })
  ok(m1.chooses.length > 0 && m1.p.state === 'fertig' && m1.p.revisable === true && m1.p.folder === t3.p.folder && m1.p.req?.power.source === 'usb' && !m1.calls.includes('build_design'), `Abbruch beim Mitdenken des Nachtrags: Entwurf bleibt (${m1.chooses.length} Auswahl, ${m1.p.state}, ${m1.p.req?.power.source})`)
}
{
  // flow#3: Abhängigkeiten in der Auswahl und die Summe im Protokoll
  const it = (id: string, requires?: string[]) => ({ id, kind: 'extra', title: id, group: 'Signal', why: '', value: '', skip: '', cost: { perBoard: 0, oneTime: 0, parts: 0, area: 0, detail: '', estimated: false }, recommended: false, ...(requires ? { requires } : {}) }) as Suggestion
  const items = [it('signal'), it('preamp', ['signal']), it('sma', ['signal']), it('led')]
  ok(withRequires(['preamp'], items).join() === 'signal,preamp' && withRequires(['led'], items).join() === 'led', 'Anhaken nimmt die Voraussetzung mit (Vorverstärker → Signaleingang)')
  ok(withoutDependents(['signal', 'preamp', 'sma', 'led'], 'signal', items).join() === 'led' && withoutDependents(['signal', 'preamp', 'sma'], 'preamp', items).join() === 'signal,sma', 'Abwählen nimmt alles mit, was darauf aufbaut – sonst nur sich selbst')
  const text = 'Frequenzzähler mit ESP32 und USB-C für Impulse'
  const f = await runFast(text, (q, o, c) => c ? JSON.stringify({ pick: ['preamp', 'sma'], other: '' }) : o[0])
  const list = f.chooses[0]?.items ?? [], line = f.p.log.find(l => /^Zusammen etwa \+/.test(l.text))?.text ?? ''
  const applied = list.filter(s => s.kind !== 'hint' && isChosen(s.id, f.p.req!))
  const sum = applied.reduce((x, s) => x + s.cost.perBoard, 0)
  ok(['signal', 'preamp', 'sma'].every(id => f.p.req?.extras?.includes(id as 'signal')) && applied.length === 3 && f.p.log.some(l => /^Gewählt: .*Signaleingang/.test(l.text)), `gewählt Vorverstärker und Buchse: Signaleingang kommt mit und steht im Protokoll (${applied.map(s => s.id).join(' ')})`)
  ok(Math.abs(usdIn(line) - Math.round(sum * 100) / 100) < 0.006, `Summe im Protokoll = Summe der tatsächlich eingebauten (${line.slice(0, 60)} | ${sum.toFixed(3)})`)
  // Summe der Einzelkosten = Kosten der ganzen Änderung (gegenüber dem Stand ohne alle angebotenen Ergänzungen)
  const base = applySuggestions(parseRequirements(text).req, list, []), real = costOf(base, f.p.req!)
  ok(Math.abs(real.perBoard - sum) < 0.02 && f.p.log.some(l => /^Zusammen etwa/.test(l.text) && (real.oneTime ? new RegExp(`einmalig ${real.oneTime},00 \\$`).test(l.text) : !/einmalig/.test(l.text))), `Mehrkosten nicht doppelt gezählt: Summe ${sum.toFixed(3)} $ ≈ echte ${real.perBoard.toFixed(3)} $, einmalig ${real.oneTime} $`)
  ok(projectKey({ name: 'A', source: 'boardlab' }) !== projectKey({ name: 'B', source: 'boardlab' }) && projectKey(null) === '' && projectKey({ name: 'A', source: 'boardlab' }) === projectKey({ name: 'A', source: 'boardlab' }), 'Projektkennung: anderes Projekt ≠, keins = leer')
}
{
  // flow#0 (Rest): die Antwort auf eine Rückfrage des Nachtrags zählt als bekannt – sonst fragt die Runde danach erneut
  const text = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A'
  const ohne = (q: string, o: string[], c?: ChooseSpec) => c ? 'Ohne Ergänzungen' : o[0]
  const b0 = await runFast(text, ohne)
  const motorQ = (asked: string[]) => asked.some(q => /Spannung laufen die Motoren/.test(q))
  const n1 = await runFast(text, (q, o, c) => /nichts erkannt/.test(q) ? 'noch 2 Motoren mit 9 V' : ohne(q, o, c), {}, { resume: { last: b0.p, note: 'mach es besser' } })
  ok(!motorQ(n1.asked) && n1.p.req?.motorVoltage === 9 && !!n1.p.known?.includes('motorVoltage') && n1.p.state === 'fertig', `Antwort an „nichts erkannt": keine Frage nach der Motorspannung, 9 V bleiben (${n1.p.req?.motorVoltage} V; Fragen: ${n1.asked.map(q => q.slice(0, 30)).join(' | ')})`)
  // freie Antwort an „Passt das?" (das Modell hat etwas anderes verstanden)
  const led = modelStub(cur => ({ ...cur, features: [...cur.features, 'led'], counts: { ...cur.counts, led: 1 } }))
  const n2 = await runFast(text, (q, o, c) => /Passt das/.test(q) ? 'noch 2 Motoren mit 9 V' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
  ok(n2.asked.some(q => /Passt das/.test(q)) && !motorQ(n2.asked) && n2.p.req?.motorVoltage === 9 && !n2.p.req?.features.includes('led'), `freie Antwort an „Passt das?": gilt statt der Deutung, keine Frage nach der Motorspannung (${n2.p.req?.motorVoltage} V)`)
  // bestätigte Deutung des Modells: was sie ändert, ist bekannt
  const mot = modelStub(cur => ({ ...cur, features: [...cur.features, 'motor'], counts: { ...cur.counts, motor: 2 }, motorVoltage: 9 }))
  const n3 = await runFast(text, (q, o, c) => /Passt das/.test(q) ? 'Ja, so ändern' : ohne(q, o, c), { json: mot.json }, { resume: { last: b0.p, note: 'mach es besser' } })
  ok(!motorQ(n3.asked) && n3.p.req?.motorVoltage === 9 && n3.p.req?.counts.motor === 2 && !!n3.p.known?.includes('motorVoltage'), `bestätigte Deutung „2 Motoren mit 9 V": keine erneute Frage, 9 V bleiben (${n3.p.req?.motorVoltage} V)`)
  const r0 = parseRequirements(text).req
  ok(changedFields(r0, { ...r0, motorVoltage: 9, counts: { ...r0.counts, motor: 2 } }).join() === 'counts.motor,motorVoltage' && !changedFields(r0, { ...r0 }).length, 'geänderte Felder: nur, was sich wirklich geändert hat')

  // V8: Deutung mit eigenem Schema – Ergänzungen, Taster und „fehlt im Baukasten" vom Modell kommen bis in den Plan
  const ex = modelStub(cur => ({ ...cur, extras: ['protect', 'button'], counts: { ...cur.counts, button: 2 } }))
  const v1 = await runFast(text, (q, o, c) => /Passt das/.test(q) ? 'Ja, so ändern' : ohne(q, o, c), { json: ex.json }, { resume: { last: b0.p, note: 'mach es besser' } })
  const vb = v1.plans.at(-1)?.blocks.map(b => b.id) ?? []
  const sch = ex.schemas[0] as { properties?: Record<string, unknown> } | undefined
  ok(ex.schemas[0] === REVISE_SCHEMA && !!sch?.properties?.extras && !!sch?.properties?.missing, 'Deutung des Nachtrags mit REVISE_SCHEMA (extras und missing im Schema)')
  ok(v1.p.state === 'fertig' && !!v1.p.req?.extras?.includes('protect') && !!v1.p.req?.extras?.includes('button') && v1.p.req?.counts.button === 2 && vb.some(i => i.startsWith('protect')) && vb.filter(i => /^btn|^button/.test(i)).length === 2, `Ergänzungen des Modells übernommen und gebaut (Bausteine: ${vb.join(' ')})`)
  // „fehlt im Baukasten" entfernt (Modell oder Regel): der Plan liest den Auftragssatz nicht neu und blockiert nicht mehr
  const disp = 'ESP32 mit TFT-Display und 2 LEDs, USB-C'
  const d0 = await runFast(disp, (q, o) => /weitermachen/.test(q) ? 'Abbrechen' : o[0])
  ok(d0.p.state === 'abgebrochen' && d0.p.revisable === true && !!d0.p.req?.missing?.length, 'Display fehlt im Baukasten: Plan blockiert, Abbrechen, Nachtrag möglich')
  const noMiss = modelStub(cur => ({ ...cur, missing: [] }))
  const d1 = await runFast(disp, (q, o, c) => /Passt das/.test(q) ? 'Ja, so ändern' : /weitermachen/.test(q) ? 'Abbrechen' : ohne(q, o, c), { json: noMiss.json }, { resume: { last: d0.p, note: 'mach es besser' } })
  ok(d1.p.state === 'fertig' && !d1.p.req?.missing?.length && !d1.plans.some(x => x.blocking?.length) && d1.calls.includes('build_design'), `Modell nimmt „fehlt im Baukasten" heraus: Plan nicht mehr blockiert, gebaut (${d1.p.state}: ${d1.p.message ?? ''})`)
  const d2 = await runFast(disp, (q, o, c) => /weitermachen/.test(q) ? 'Abbrechen' : ohne(q, o, c), {}, { resume: { last: d0.p, note: 'ohne Display' } })
  ok(d2.p.state === 'fertig' && !d2.plans.some(x => x.blocking?.length), `„ohne Display" nach der Regel: Plan nicht mehr blockiert (${d2.p.state}: ${d2.p.message ?? ''})`)
  const da = designArgs({ ...parseRequirements('ESP32 mit Taster und 2 LEDs, USB-C').req, extras: undefined })
  ok(da.text === '' && Array.isArray(da.requirements.extras) && !da.requirements.extras.length && Array.isArray(da.requirements.missing), 'Anforderungen an plan_design/build_design: vollständig, ohne erneutes Lesen des Satzes')

  // flow#7 (Rest): Nachtrag hält in der Architektur an (Plan blockiert, „Abbrechen") – Platine unverändert, Ordner und Bewertung bleiben
  const u0 = await runFast('ESP32 mit USB-C und 2 Relais je 1 A', ohne)
  const u1 = await runFast(u0.p.text ?? '', (q, o, c) => /weitermachen/.test(q) ? 'Abbrechen' : ohne(q, o, c), {}, { resume: { last: u0.p, note: 'doch 230 V Netzspannung' } })
  ok(u1.p.state === 'abgebrochen' && u1.p.revisable === true && !!u0.p.folder && u1.p.folder === u0.p.folder && u1.p.score?.score === u0.p.score?.score && !u1.calls.includes('build_design') && !!u1.p.req?.missing?.length, `Nachtrag vor dem Neubau abgebrochen: Ordner und Bewertung bleiben (${u1.p.state}, Ordner ${u1.p.folder ?? '–'}, ${u1.p.score?.score ?? '–'} Punkte)`)
  // … nach dem Neubau abgebrochen: die alte Platine ist ersetzt, ihr Ordner und ihre Bewertung gelten nicht mehr
  const uc = new AbortController()
  const u2 = await runFast(u0.p.text ?? '', ohne, { ctl: uc, onCall: n => { if (n === 'route_all') uc.abort() } }, { resume: { last: u0.p, note: 'noch eine Status-LED' } })
  ok(u2.p.state === 'abgebrochen' && u2.calls.includes('build_design') && u2.p.folder === undefined && u2.p.score === undefined, `Nachtrag nach dem Neubau abgebrochen: kein alter Ordner, keine alte Bewertung (${u2.p.state}, Ordner ${u2.p.folder ?? '–'})`)

  // flow#3 (Rest): beim Nachtrag steht eine früher abgelehnte Voraussetzung von Neuem wieder zur Wahl – mit ihren Kosten
  const gen = 'Signalgenerator mit ESP32 und USB-C'
  const g0 = await runFast(gen, ohne)
  const offered0 = g0.chooses[0]?.items.map(i => i.id) ?? []
  const note = 'noch eine Status-LED und Impulse zählen'
  const g1 = await runFast(gen, (q, o, c) => c ? JSON.stringify({ pick: ['preamp'], other: '' }) : o[0], {}, { resume: { last: g0.p, note } })
  const items = g1.chooses[0]?.items ?? []
  const before = reviseRequirements(g0.p.req!, note), real = costOf(before, g1.p.req!)
  const line = g1.p.log.find(l => /^Zusammen etwa \+/.test(l.text))?.text ?? ''
  ok(offered0.includes('signal') && !g0.p.req?.extras?.includes('signal') && items.some(i => i.id === 'preamp') && items.some(i => i.id === 'signal' && !i.recommended), `Voraussetzung wieder in der Auswahl, nicht vorbelegt (erst: ${offered0.join(' ')}; jetzt: ${items.map(i => (i.recommended ? '*' : '') + i.id).join(' ')})`)
  ok(!!g1.p.req?.extras?.includes('signal') && !!g1.p.req?.extras?.includes('preamp') && g1.p.log.some(l => /^Gewählt: .*Signaleingang/.test(l.text)), 'Vorverstärker gewählt: Signaleingang kommt mit und steht im Protokoll')
  ok(Math.abs(usdIn(line) - Math.round(real.perBoard * 100) / 100) < 0.006 && (real.oneTime ? new RegExp(`einmalig ${real.oneTime},00 \\$`).test(line) : !/einmalig/.test(line)), `Summe im Protokoll = echte Mehrkosten (${line.slice(0, 80)} | ${real.perBoard.toFixed(3)} $, einmalig ${real.oneTime} $)`)

  // flow#6 (Rest): Kennung des offenen Dokuments – Bearbeiten behält sie, Laden (auch gleich benannt) und neues Projekt nicht
  const t = docTracker('t')
  const fp = (ref: string) => ({ ref, at: { x: 0, y: 0 } })
  const b1 = { name: 'ESP32', source: 'boardlab', footprints: [fp('R1'), fp('R2')], tracks: [{ w: 0.2 }], schematic: { defs: {}, symbols: [{ ref: 'R1' }], wires: [], labels: [] } }
  const k1 = t.seen(b1)
  const b2 = { ...b1, footprints: [b1.footprints[0], fp('R2')] }            // ein Bauteil verschoben
  const b3 = { ...b2, tracks: [], schematic: { ...b2.schematic, symbols: [...b2.schematic.symbols, { ref: 'R3' }] } }
  ok(t.seen(b1) === k1 && t.seen(b2) === k1 && t.seen(b3) === k1, 'Dokumentkennung: Bearbeiten ändert sie nicht')
  const loaded = JSON.parse(JSON.stringify(b1)) as typeof b1                // gleich benannte Datei geöffnet
  const k2 = t.seen(loaded)
  ok(k2 !== k1 && projectOfLive({ board: b1, doc: k1 }) !== projectOfLive({ board: loaded, doc: k2 }) && projectKey(b1) === projectKey(loaded), 'Dokumentkennung: gleich benannter anderer Entwurf bekommt eine andere (der Name allein nicht)')
  const viaTool = JSON.parse(JSON.stringify(loaded)) as typeof b1
  ok(t.applied(viaTool, false) === k2 && t.seen(viaTool) === k2, 'Stand eines Werkzeugs (Kopie über die Brücke) = Bearbeitung des offenen Dokuments')
  ok(t.applied({ ...viaTool }, true) !== k2, 'neues Projekt über ein Werkzeug: neue Kennung')
  const k3 = t.seen(viaTool)
  t.hidden()
  ok(t.applied(JSON.parse(JSON.stringify(viaTool)), false) !== k3, 'Stand eines Werkzeugs, während keins zu sehen war (Vorschau): neues Dokument')
  ok(t.seen(b1) !== k1, 'zurück zu einem früher offenen, inzwischen ersetzten Stand: nicht mehr dasselbe Dokument (sicher statt überschreiben)')
  // flow#6 (Vorschau): verdeckt oder unverändert = unbekannt, macht den Entwurf nicht ungültig
  ok(projectOfLive({ board: null }) === undefined && projectOfLive({}) === undefined && projectOfLive({ board: b1, doc: 'x-1' }) === 'doc:x-1' && projectOfLive({ board: b1 }) === projectKey(b1), 'Projekt aus der Antwort: verdeckt/unverändert unbekannt, sonst Dokumentkennung (ohne: Name)')
  ok(!projectChanged('doc:x-1', undefined) && !projectChanged('doc:x-1', 'doc:x-1') && projectChanged('doc:x-1', 'doc:x-2') && !projectChanged(undefined, 'doc:x-2') && projectChanged('', 'doc:x-2') && !projectChanged('', undefined), 'anderes Projekt nur bei bekannter, anderer Kennung (Vorschau sperrt nicht)')

  // flow#6 (Werkzeug ersetzt das Projekt): build_design aus dem Chat nach dem Entwurf = anderes Dokument, auch gleich benannt
  const w = docTracker('w')
  const e0 = { name: 'ESP32', source: 'boardlab', footprints: [fp('R1')], tracks: [], schematic: { defs: {}, symbols: [{ ref: 'R1' }], wires: [], labels: [] } }
  const ke = w.seen(e0)
  const other = { ...JSON.parse(JSON.stringify(e0)) as typeof e0, footprints: [fp('U1'), fp('C1')] }
  const kb = w.applied(other, { tool: 'build_design', fresh: false })
  ok(kb !== ke && w.seen(other) === kb, `build_design über die Brücke: neue Kennung, die danach beim Bearbeiten bleibt (${ke} → ${kb})`)
  const same = JSON.parse(JSON.stringify(other)) as typeof other
  ok(w.applied(same, { tool: 'auto_place', fresh: false }) === kb && w.applied(JSON.parse(JSON.stringify(same)), { tool: 'route_all', fresh: false }) === kb && w.applied(JSON.parse(JSON.stringify(same)), { tool: 'snapshot', fresh: false }) === kb, 'auto_place, route_all, snapshot über die Brücke: dasselbe Dokument')
  ok(w.applied(JSON.parse(JSON.stringify(same)), { tool: 'new_project', fresh: true }) !== kb && replacesProject({ tool: 'build_design' }) && replacesProject({ tool: 'x', fresh: true }) && !replacesProject({ tool: 'auto_place', fresh: false }) && REPLACING_TOOLS.has('new_project'), 'new_project ersetzt ebenfalls; nur ersetzende Werkzeuge zählen')
  // Hauptprozess: Kennung nach dem Entwurf gemerkt, danach baut der Chat neu → anderes Projekt, der Entwurf gilt nicht mehr
  const t2 = docTracker('m'), built = { name: 'ESP32 Steuerung', source: 'boardlab', footprints: [fp('U1')], tracks: [], schematic: { defs: {}, symbols: [], wires: [], labels: [] } }
  t2.applied(built, { tool: 'build_design', fresh: false })
  const rec = projectOfLive({ board: built, doc: t2.seen(built) })
  const chat = { ...JSON.parse(JSON.stringify(built)) as typeof built }
  t2.applied(chat, { tool: 'build_design', fresh: false })
  ok(projectChanged(rec, projectOfLive({ board: chat, doc: t2.seen(chat) })), 'gleich benannter Neubau aus dem Chat: fertiger Entwurf wird nicht darüber neu gebaut')
}
{
  // flow-free-reply-plan: freie Antworten am blockierten Plan und an „So bauen?" gelten wie ein Nachtrag
  const T = 'ESP32 mit USB-C, 2 Status-LEDs und 2 Relais je 1 A'
  const at = (re: RegExp, a: string, rest: Record<string, string> = {}) => (q: string, o: string[], c?: ChooseSpec) => {
    if (c) return rest.choose ?? 'Ohne Ergänzungen'
    if (re.test(q)) return a
    for (const [k, v] of Object.entries(rest)) if (k !== 'choose' && new RegExp(k).test(q)) return v
    return o[0]
  }
  const ids = (r: { plans: { blocks: { id: string }[] }[] }) => r.plans.at(-1)?.blocks.map(b => b.id) ?? []
  const f1 = await runFast(T, at(/So bauen/, 'ohne Status-LEDs'))
  ok(f1.p.state === 'fertig' && !f1.p.req?.features.includes('led') && !ids(f1).includes('led') && f1.calls.includes('build_design') && f1.p.log.some(l => /^Änderung: − Status-LEDs/.test(l.text)), `„ohne Status-LEDs" an „So bauen?": ohne LEDs gebaut (Bausteine: ${ids(f1).join(' ')})`)
  ok(f1.asked.filter(q => /So bauen/.test(q)).length === 1 && !f1.asked.some(q => /nichts erkannt/.test(q)), 'verstandene Änderung an „So bauen?": ohne weitere Rückfrage gebaut')
  const f2 = await runFast(T, at(/So bauen/, 'doch ohne Taster', { choose: JSON.stringify({ pick: ['button'], other: '' }) }))
  ok(f2.p.state === 'fertig' && !f2.p.req?.extras?.includes('button') && !ids(f2).some(i => /^btn|^button/.test(i)), `„doch ohne Taster" an „So bauen?": Taster nicht gebaut (${ids(f2).join(' ')})`)
  const f3 = await runFast(T, at(/So bauen/, 'ja, aber ohne Status-LEDs'))
  ok(f3.p.state === 'fertig' && !ids(f3).includes('led'), '„ja, aber ohne Status-LEDs": die Änderung gilt, nicht nur das „ja"')
  // nicht verstanden: weder Freigabe noch Änderung – nachfragen, dann gilt erst die Freigabe
  let n = 0
  const f4 = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? (n++ ? 'So bauen' : 'mach es schöner') : /nichts erkannt/.test(q) ? 'Nichts ändern' : o[0])
  ok(f4.p.state === 'fertig' && f4.asked.some(q => /In „mach es schöner" habe ich nichts erkannt/.test(q)) && f4.asked.filter(q => /So bauen/.test(q)).length === 2 && f4.calls.filter(c => c === 'plan_design').length === 1 && ids(f4).filter(i => i === 'led').length === 2, `nicht verstandene Antwort an „So bauen?": nachgefragt, gebaut erst nach der Freigabe (${f4.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  const f5 = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen|nichts erkannt/.test(q) ? 'blabla' : o[0])
  ok(f5.p.state === 'fehler' && !f5.calls.includes('build_design') && !f5.p.approved && f5.p.revisable === true && /Nicht freigegeben/.test(f5.p.message ?? ''), `nur Unverständliches an „So bauen?": nichts gebaut, nicht freigegeben (${f5.p.message})`)
  const f6 = await runFast(T, at(/So bauen/, 'Nein', { 'Was soll anders': 'ohne Status-LEDs' }))
  ok(f6.p.state === 'fertig' && f6.asked.some(q => /^Was soll anders sein/.test(q)) && !ids(f6).includes('led'), '„Nein" an „So bauen?": nachgefragt, was anders sein soll, dann so gebaut')
  const f7 = await runFast(T, at(/So bauen/, 'passt so, danke'))
  ok(f7.p.state === 'fertig' && f7.asked.filter(q => !DEVICE.test(q)).length === 2 && ids(f7).filter(i => i === 'led').length === 2, '„passt so, danke" gibt frei')
  const f8 = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? 'blabla' : /nichts erkannt/.test(q) ? 'Abbrechen' : o[0])
  ok(f8.p.state === 'abgebrochen' && !f8.calls.includes('build_design'), '„Abbrechen" in der Rückfrage zu einer Antwort an „So bauen?" bricht ab')
  // blockierter Plan: „ohne Display" entfernt den Eintrag, der Plan ist baubar und wird erst nach Freigabe gebaut
  const disp = 'ESP32 mit TFT-Display und 2 LEDs, USB-C'
  const g1 = await runFast(disp, at(/weitermachen/, 'Anforderung ändern …', { 'Was soll anders': 'ohne Display' }))
  // die Sperre kommt jetzt vor dem Mitdenken auf den Tisch (aus der Prüfung der Anforderungen) – geplant wird erst danach
  ok(g1.p.state === 'fertig' && !g1.p.req?.missing?.length && g1.asked.findIndex(q => /weitermachen/.test(q)) < g1.asked.findIndex(q => /mitgedacht/.test(q)) && !g1.plans.at(-1)?.blocking?.length && g1.asked.some(q => /So bauen/.test(q)) && g1.calls.includes('build_design'), `blockiert, „ohne Display": nicht mehr blockiert, nach Freigabe gebaut (${g1.p.state}: ${g1.asked.map(q => q.slice(0, 20)).join(' | ')})`)
  const g2 = await runFast(disp, at(/weitermachen/, 'ohne Display'))
  ok(g2.p.state === 'fertig' && g2.calls.includes('build_design'), 'blockiert, freie Antwort „ohne Display" direkt: gebaut')
  // der zurückgenommene Wunsch ist kein offener Punkt: volle Abdeckung, „Bestellfertig"
  for (const [n, g] of [['g1', g1], ['g2', g2]] as const)
    ok(!g.p.dropped?.length && g.p.coverage?.complete === true && /^Bestellfertig:/.test(g.p.message ?? ''), `${n}: „ohne Display" nimmt den Wunsch zurück – ${g.p.coverage?.text}; ${g.p.message?.slice(0, 40)}`)
  const g3 = await runFast(disp, at(/weitermachen/, 'Anforderung ändern …', { 'Was soll anders|nichts erkannt': 'ohne Motor' }))
  ok(g3.p.state === 'fehler' && !g3.calls.includes('build_design') && /lässt sich so nicht bauen/.test(g3.p.message ?? '') && g3.asked.filter(q => /weitermachen/.test(q)).length === 4, `blockiert, „ohne Motor" (ändert nichts): bleibt blockiert, nach 4 Fragen Schluss (${g3.asked.filter(q => /weitermachen/.test(q)).length})`)
  // Antwort-Kopf: Zustimmung, Ablehnung und was danach steht
  const rp = (s: string) => { const r = replyParts(s); return `${r.yes ? 'J' : ''}${r.no ? 'N' : ''}:${r.rest}` }
  ok(rp('Ja, so ändern') === 'J:' && rp('passt so, danke!') === 'J:' && rp('Nein') === 'N:' && rp('passt nicht') === 'N:' && rp('Nein, noch 2 Motoren mit 9 V') === 'N:noch 2 Motoren mit 9 V' && rp('nein – ich meinte 2 Motoren') === 'N:ich meinte 2 Motoren' && rp('ja, aber ohne LEDs') === 'J:aber ohne LEDs' && rp('Januar') === ':Januar' && rp('nö') === 'N:', 'Antwort-Kopf: ja/nein und der Rest')
  ok(['So bauen', 'ja', 'Ja bitte', 'ok', 'okay', 'passt', 'sieht gut aus', 'genau so', 'mach es', 'einverstanden'].every(a => approvesPlan(a)) && !['mach es besser', 'ja, aber anders', 'ja, mit 10 Stück', 'nein', 'passt nicht', 'blabla', 'ohne Status-LEDs', 'jein'].some(a => approvesPlan(a)), 'Freigabe nur bei bloßer Zustimmung')
}
{
  // reg-approval-phrases-so-bauen: Freigabe-Verben („bauen", „umsetzen", „leg los") und ein Rest ohne Änderung geben frei –
  // ohne „nichts erkannt", ohne erneutes plan_design und ohne das Modell; ein Wunsch nach dem „ja" bleibt keine Freigabe
  const T = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A und 2 Status-LEDs'
  const req = parseRequirements(T).req
  const yes = ['Ja, bitte bauen', 'ja bauen', 'Ja, bauen', 'bauen', 'Bitte so bauen', 'bitte bauen', 'OK, bauen', 'super, bauen', 'Ja, umsetzen', 'umsetzen', 'Ja, bitte so umsetzen', 'Ja, kannst du so bauen', 'Ja, alles gut', 'Ja, alles richtig', 'Ja, leg los', 'leg los', "Ja, los geht's", "los geht's", 'Ja, starten', 'Ja, fang an', 'Go', 'machen wir so', 'Kannst du so bauen?', 'Ja, das passt so', 'Bau den Plan', 'Ja, 2 Relais reichen', 'Ja, nichts ändern', 'keine Änderungen']
  const notYes = ['mach es besser', 'mach es schöner', 'mach es hübscher', 'bau es kleiner', 'mach die Platine kleiner', 'ja, aber anders', 'ja, aber ohne Status-LEDs', 'ja, mit 10 Stück', 'Ja, mehr Abstand', 'Ja, mit Gehäuse', 'Ja, größere Platine', 'Ja, bitte ändern', 'Ja?', 'bitte nicht bauen', 'machen wir 2 Motoren', 'bauen mit 12 V', 'Ja, und noch ein Lüfter', 'ok, lass es', 'lass gut sein', 'jein', 'blabla']
  const missed = yes.filter(a => !approvesPlan(a, req)), wrong = notYes.filter(a => approvesPlan(a, req))
  ok(!missed.length && !wrong.length, `Freigabe an „So bauen?": Freigabe-Verben und Rest ohne Änderung ja, Wünsche nein (verpasst: ${missed.join(' | ') || '–'}; fälschlich: ${wrong.join(' | ') || '–'})`)
  const rp = replyParts('mach es schöner'), rm = replyParts('machen wir 2 Motoren')
  ok(rp.yes && rp.bound === true && rp.rest === 'schöner' && !rm.yes && rm.rest === 'machen wir 2 Motoren' && replyParts('Ja und bitte ohne LEDs').rest === 'ohne LEDs', 'Antwort-Kopf: „mach es schöner" hängt am Verb, „machen wir 2 Motoren" ist keine Zustimmung')
  for (const a of ['Ja, bitte bauen', 'bauen', 'OK, bauen', 'Ja, umsetzen', 'leg los']) {
    const st = modelStub(cur => ({ ...cur, qty: 10 }))
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen|nichts erkannt|Passt das/.test(q) ? a : o[0], { json: st.json })
    ok(r.p.state === 'fertig' && r.asked.filter(q => /So bauen/.test(q)).length === 1 && !r.asked.some(q => /nichts erkannt|Passt das/.test(q)) && r.calls.filter(c => c === 'plan_design').length === 1 && r.calls.includes('build_design') && !st.schemas.length && r.p.req?.qty === 5, `„${a}" an „So bauen?": mit einer Frage freigegeben, kein neues plan_design, nicht ans Modell (${r.p.state}; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
  // „Nein" an „So bauen?", dann „Ja, bitte bauen" auf „Was soll anders sein?": keine Änderung, nicht ans Modell – erneut gefragt
  let nn = 0
  const st2 = modelStub(cur => ({ ...cur, qty: 10 }))
  const fu = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? (nn++ ? 'So bauen' : 'Nein') : /Was soll anders/.test(q) ? 'Ja, bitte bauen' : o[0], { json: st2.json })
  ok(fu.p.state === 'fertig' && !st2.schemas.length && fu.p.req?.qty === 5 && fu.asked.filter(q => /So bauen/.test(q)).length === 2 && !fu.asked.some(q => /nichts erkannt|Passt das/.test(q)), `„Ja, bitte bauen" auf „Was soll anders sein?": keine Änderung, nicht ans Modell (${fu.p.state}; Fragen: ${fu.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  let nb = 0
  const ab = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? (nb++ ? 'So bauen' : 'Ja, mehr Abstand') : /nichts erkannt/.test(q) ? 'Nichts ändern' : o[0])
  ok(ab.p.state === 'fertig' && ab.asked.some(q => /In „Ja, mehr Abstand" habe ich nichts erkannt/.test(q)) && ab.asked.filter(q => /So bauen/.test(q)).length === 2, `„Ja, mehr Abstand" an „So bauen?": keine Freigabe, nachgefragt, erst danach gebaut (${ab.p.state}; Fragen: ${ab.asked.map(q => q.slice(0, 25)).join(' | ')})`)
}
{
  // C-flow-yes-plus-unknown-wish-silently-approved: „Ja" mit einem Wunsch, den die Regeln nicht verstehen, ist keine Freigabe –
  // er geht wie bei 136bb17 an die Regeln, dann ans Modell, sonst kommt „nichts erkannt"; gebaut wird nie still ohne ihn
  const T = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A und 2 Status-LEDs'
  const req = parseRequirements(T).req
  const wishes = ['Ja, je 3 A', 'Ja, Verpolschutz', 'Ja, ein Relais', 'Ja, möglichst kompakt', 'Ja, Gehäuse', 'Ja, Testpunkte', 'Ja, Schraubklemmen', 'Ja, Hutschiene', 'Ja, ESP32-C3']
  const wrong = wishes.filter(a => approvesPlan(a, req))
  ok(!wrong.length, `„Ja" + Wunsch, den die Regeln nicht kennen, an „So bauen?": keine Freigabe (fälschlich: ${wrong.join(' | ') || '–'})`)
  // ein Rest, der nur bestätigt oder den Plan wiederholt, gibt weiter frei; einer, der etwas anderes nennt, nicht
  const same = ['Ja, das meinte ich', 'Ja, die 24 V passen', 'Ja, 2 Relais reichen', 'Ja, 2 Relais je 1 A', 'Ja, ESP32-S3', 'Ja, 2 Status-LEDs', 'Ja, so soll es sein']
  // auch Zahlen, die der Parser nicht deutet („auf 1"), und Änderungszeichen aus der Planansicht („2 → 1", „− …") sind Wünsche
  const other = ['Ja, 2 Relais, Gehäuse', 'Ja, 2 Relais je 3 A', 'Ja, eine LED', 'Ja, 12 V', 'Ja, ESP32C3', 'Ja, rote LEDs',
    'Ja, Relais auf 1', 'Ja, Status-LEDs: 2 → 1', 'Ja, − Status-LEDs', 'Ja, motor_1']
  const missed = same.filter(a => !approvesPlan(a, req)), taken = other.filter(a => approvesPlan(a, req))
  ok(!missed.length && !taken.length, `Rest, der bestätigt oder den Plan wiederholt: Freigabe; mit anderem Inhalt nicht (verpasst: ${missed.join(' | ') || '–'}; fälschlich: ${taken.join(' | ') || '–'})`)
  /** Modell, das den Wunsch liest und die bekannten umsetzt; merkt sich, was bei ihm ankam */
  const wishModel = () => {
    const notes: string[] = []
    const json = async (prompt: string) => {
      const m = /^Aktuelle Anforderungen: (.*)$/m.exec(prompt), w = /^Änderungswunsch: (.*)$/m.exec(prompt)?.[1]
      if (!m || w === undefined) return { recommend: [], ideas: [] }
      notes.push(w)
      const cur = JSON.parse(m[1]) as Requirements
      return /3 A/.test(w) ? { ...cur, loadCurrent: 3 } : /Verpol/.test(w) ? { ...cur, extras: [...(cur.extras ?? []), 'protect'] } : /kompakt/.test(w) ? { ...cur, board: { ...cur.board, w: 40, h: 30 } } : /ein Relais/.test(w) ? { ...cur, counts: { ...cur.counts, load: 1 } } : cur
    }
    return { json, notes }
  }
  const applied: [string, (r?: Requirements) => boolean][] = [
    ['Ja, Verpolschutz', r => !!r?.extras?.includes('protect')], ['Ja, je 3 A', r => r?.loadCurrent === 3],
    ['Ja, möglichst kompakt', r => r?.board.w === 40 && r?.board.h === 30], ['Ja, ein Relais', r => r?.counts.load === 1]
  ]
  for (const [a, got] of applied) {
    const st = wishModel()
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? a : /Passt das/.test(q) ? 'Ja, so ändern' : o[0], { json: st.json })
    ok(r.p.state === 'fertig' && st.notes.includes(a) && r.asked.filter(q => /Passt das/.test(q)).length === 1 && got(r.p.req) && r.calls.includes('build_design') && r.asked.filter(q => /So bauen/.test(q)).length === 1, `„${a}" an „So bauen?" mit Modell: geht ans Modell, bestätigt, mit der Änderung gebaut (${r.p.state}; ans Modell: ${st.notes.join(' | ') || '–'}; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
  for (const a of wishes) {
    let n = 0
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? (n++ ? 'So bauen' : a) : /nichts erkannt/.test(q) ? 'Nichts ändern' : o[0])
    const asked = r.asked.some(q => q.startsWith(`In „${a}" habe ich nichts erkannt`)) && r.asked.filter(q => /So bauen/.test(q)).length === 2
    // versteht eine Regel den Wunsch inzwischen, gilt die Änderung – auch das ist nicht still übergangen
    const rule = r.p.log.some(l => /^Änderung:/.test(l.text))
    ok(r.p.state === 'fertig' && (asked || rule), `„${a}" an „So bauen?" ohne Modell: nachgefragt statt still gebaut (${r.p.state}; Fragen: ${r.asked.map(q => q.slice(0, 30)).join(' | ')})`)
  }
  // an „Was soll anders sein?" nach „Nein": das „Ja" ist nur Einleitung, der Rest geht als Änderung ans Modell
  for (const [a, got] of applied.slice(0, 2)) {
    const st = wishModel(), rest = a.replace(/^Ja, /, '')
    let k = 0
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? (k++ ? 'So bauen' : 'Nein') : /Was soll anders/.test(q) ? a : /Passt das/.test(q) ? 'Ja, so ändern' : o[0], { json: st.json })
    ok(r.p.state === 'fertig' && st.notes.includes(rest) && got(r.p.req) && r.calls.includes('build_design'), `„${a}" auf „Was soll anders sein?": „${rest}" geht ans Modell und wird gebaut (${r.p.state}; ans Modell: ${st.notes.join(' | ') || '–'})`)
  }
}
{
  // C-flow-approval-variants-still-to-model: Varianten der Freigabe geben frei – mit einer Frage, nie ans Modell; was am Verb
  // hängt („mach es schöner", „bau mir 2 Motoren") oder nach der Zustimmung als Wunsch steht, nicht
  const T = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A und 2 Status-LEDs'
  const req = parseRequirements(T).req
  const vars = ['Ja, bau mir das', 'Ja, bitte bau mir die Platine', 'Ja, mach es so wie geplant', 'Bau es so wie geplant', 'Ist gut', 'Na klar', 'Klar doch', 'du kannst loslegen']
  const wishes = ['mach es schöner', 'bau es kleiner', 'mach es gut', 'bau mir 2 Motoren', 'Ja, mach es so wie geplant, aber mit 12 V', 'du kannst bauen mit 12 V', 'Klar doch, ohne LEDs']
  const missed = vars.filter(a => !approvesPlan(a, req) || !approvesPlan(a)), wrong = wishes.filter(a => approvesPlan(a, req))
  ok(!missed.length && !wrong.length, `Freigabe-Varianten geben frei, ein Wunsch daran nicht (verpasst: ${missed.join(' | ') || '–'}; fälschlich: ${wrong.join(' | ') || '–'})`)
  for (const a of vars) {
    const st = modelStub(cur => ({ ...cur, qty: 10 }))
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen|nichts erkannt|Passt das/.test(q) ? a : o[0], { json: st.json })
    ok(r.p.state === 'fertig' && r.asked.filter(q => /So bauen/.test(q)).length === 1 && !r.asked.some(q => /nichts erkannt|Passt das/.test(q)) && r.calls.filter(c => c === 'plan_design').length === 1 && r.calls.includes('build_design') && !st.schemas.length && r.p.req?.qty === 5, `„${a}" an „So bauen?": freigegeben, nicht ans Modell, Stückzahl bleibt 5 (${r.p.state}; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
}
{
  // flow-passt-das-nein-komma: „Nein, …" an „Passt das?" verwirft die Deutung, die Korrektur danach gilt
  const text = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A'
  const ohne = (q: string, o: string[], c?: ChooseSpec) => c ? 'Ohne Ergänzungen' : o[0]
  const b0 = await runFast(text, ohne)
  const led = modelStub(cur => ({ ...cur, features: [...cur.features, 'led'], counts: { ...cur.counts, led: 1 } }))
  for (const a of ['Nein, noch 2 Motoren mit 9 V', 'nein – ich meinte 2 Motoren mit 9 V', 'passt nicht, 2 Motoren mit 9 V']) {
    const r = await runFast(text, (q, o, c) => /Passt das/.test(q) ? a : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
    ok(r.p.state === 'fertig' && r.p.req?.motorVoltage === 9 && r.p.req?.counts.motor === 2 && !r.p.req?.features.includes('led') && !r.asked.some(q => /nichts erkannt/.test(q)) && !!r.p.known?.includes('motorVoltage'), `„${a}" an „Passt das?": Korrektur gilt statt der Deutung (${r.p.req?.motorVoltage} V, ${r.p.req?.counts.motor} Motoren)`)
  }
  const no = await runFast(text, (q, o, c) => /Passt das/.test(q) ? 'Nein' : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
  ok(no.asked.some(q => /nichts erkannt/.test(q)) && /Nichts geändert/.test(no.p.message ?? '') && !no.calls.includes('build_design'), 'bloßes „Nein" an „Passt das?": Deutung verworfen, nachgefragt, nichts geändert')
  const plus = await runFast(text, (q, o, c) => /Passt das/.test(q) ? 'Ja, und noch 2 Motoren mit 9 V' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
  ok(plus.p.state === 'fertig' && !!plus.p.req?.features.includes('led') && plus.p.req?.motorVoltage === 9 && plus.p.req?.counts.motor === 2, '„Ja, und noch 2 Motoren mit 9 V": Deutung bestätigt, der Zusatz kommt dazu')
  const but = await runFast(text, (q, o, c) => /Passt das/.test(q) ? 'ja, aber anders' : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
  ok(!but.p.req?.features.includes('led') && but.asked.some(q => /nichts erkannt/.test(q)), '„ja, aber anders" bestätigt die Deutung nicht')
  // reg-yes-plus-rest-passt-das: „Ja" mit einem Rest, der nichts ändert und keinen anderen Wunsch nennt, bestätigt die Deutung
  for (const a of ['Ja, das meinte ich', 'Ja, bitte übernehmen', 'Ja, korrekt', 'Ja, eine LED']) {
    const r = await runFast(text, (q, o, c) => /Passt das/.test(q) ? a : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
    ok(r.p.state === 'fertig' && r.p.req?.counts.led === 1 && !!r.p.req?.features.includes('led') && r.calls.includes('build_design') && r.asked.filter(q => /Passt das/.test(q)).length === 1 && !r.asked.some(q => /nichts erkannt/.test(q)), `„${a}" an „Passt das?": Deutung bestätigt, eine LED, neu gebaut (${r.p.state}, LEDs ${r.p.req?.counts.led}; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
  for (const a of ['Ja, mit Gehäuse', 'Ja, mach es schöner']) {
    const r = await runFast(text, (q, o, c) => /Passt das/.test(q) ? a : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
    ok(!r.p.req?.features.includes('led') && r.asked.some(q => /nichts erkannt/.test(q)) && !r.calls.includes('build_design'), `„${a}" an „Passt das?": ein anderer Wunsch bestätigt die Deutung nicht`)
  }
}

{
  // C-flow-ack-vocabulary-drops-ordinary-approvals: übliche Zustimmungen mit Subjekt, Lob, Einverständnis, Freigabe-Verb oder
  // nur einem Zeichen danach („Ja, das sieht gut aus", „Ja, ich bin einverstanden", „ja, starte", „Ja 👍", „ok :)") geben an
  // „So bauen?" frei und bestätigen an „Passt das?" – ohne das Modell; die Wünsche bleiben Wünsche
  const T = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A und 2 Status-LEDs'
  const req = parseRequirements(T).req
  const yes = ['Ja, das sieht gut aus', 'Okay, das sieht gut aus', 'Ja, sieht alles gut aus', 'Ja, sieht soweit gut aus', 'Ja, das schaut gut aus', 'Ja, das klingt gut', 'Ja, das gefällt mir',
    'Ja, ich bin einverstanden', 'Ja, ich bin zufrieden', 'Ja, ich stimme zu', 'Ja, ich bin dafür', 'Ja, macht Sinn', 'Ja, das ist was ich wollte', 'Ja, gute Arbeit',
    'Ja, tu das', 'ja, starte', 'Ja, starte den Bau', 'Ja, erstelle die Platine', 'Ja, gib frei', 'Ja, Freigabe erteilt',
    'Ja 👍', 'Passt 👍', 'OK 👍', 'ok :)', 'Ja, danke :)', 'Ja, sieht gut aus 👍', 'Ja, passt 👍', 'Das sieht gut aus', 'Ich bin einverstanden', 'Klingt gut, danke']
  const no = ['Ja, je 3 A', 'Ja, Verpolschutz', 'Ja, ein Relais', 'Ja, möglichst kompakt', 'Ja, Gehäuse', 'Ja, Testpunkte', 'Ja, Schraubklemmen', 'Ja, Hutschiene', 'Ja, ESP32-C3',
    'mach es schöner', 'Ja, mehr Abstand', 'bauen mit 12 V', 'mach es gut', 'Ja, mach es gut', 'Ja 👎', 'ok :(', 'Ja :/', 'Ja, das sieht gut aus, aber kleiner', 'Ja, das klingt gut, aber ohne LEDs',
    'Ja, ich bin nicht einverstanden', 'Ja, das gefällt mir nicht', 'Ja, tu das mit 12 V', 'Ja, starte mit 3 LEDs', 'Ja, gib mir mehr Abstand', 'Ja, sieht gut aus?', 'Ja, das ist gut, mit 12 V',
    'Ja, ich bin dafür, dass es kleiner wird', 'gefällt mir nicht', 'macht keinen Sinn', 'Ja, Relais aus', 'Ja, Platz frei lassen']
  const missed = yes.filter(a => !approvesPlan(a, req) || !approvesPlan(a) || !confirmsOnly(a, req)), wrong = no.filter(a => approvesPlan(a, req) || confirmsOnly(a, req))
  ok(!missed.length && !wrong.length, `übliche Zustimmungen geben frei und bestätigen, Wünsche nicht (verpasst: ${missed.join(' | ') || '–'}; fälschlich: ${wrong.join(' | ') || '–'})`)
  for (const a of ['Ja, das sieht gut aus', 'Ja, ich bin einverstanden', 'Ja, passt 👍']) {
    const st = modelStub(cur => ({ ...cur, qty: 10 }))
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen|nichts erkannt|Passt das/.test(q) ? a : o[0], { json: st.json })
    ok(r.p.state === 'fertig' && r.asked.filter(q => /So bauen/.test(q)).length === 1 && !r.asked.some(q => /nichts erkannt|Passt das/.test(q)) && r.calls.includes('build_design') && !st.schemas.length && r.p.req?.qty === 5, `„${a}" an „So bauen?": freigegeben, nicht ans Modell, Stückzahl bleibt 5 (${r.p.state}; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
  // an „Passt das?": die Deutung des Modells gilt, keine weitere Frage, kein zweiter Modellaufruf
  const text = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A'
  const ohne = (q: string, o: string[], c?: ChooseSpec) => c ? 'Ohne Ergänzungen' : o[0]
  const b0 = await runFast(text, ohne)
  for (const a of ['Ja, das sieht gut aus', 'Ja, ich bin einverstanden', 'Ja, passt 👍']) {
    const led = modelStub(cur => ({ ...cur, features: [...cur.features, 'led'], counts: { ...cur.counts, led: 1 } }))
    const r = await runFast(text, (q, o, c) => /Passt das/.test(q) ? a : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
    ok(r.p.state === 'fertig' && r.p.req?.counts.led === 1 && !!r.p.req?.features.includes('led') && r.calls.includes('build_design') && r.asked.filter(q => /Passt das/.test(q)).length === 1 && !r.asked.some(q => /nichts erkannt/.test(q)) && led.schemas.length === 1, `„${a}" an „Passt das?": Deutung bestätigt, das Modell nur für die Deutung gefragt (${r.p.state}, LEDs ${r.p.req?.counts.led}, Modell ${led.schemas.length}×; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
}
{
  // C-flow-ack-vocabulary-drops-ordinary-approvals (Rest): Bewertung allgemein („<Subjekt> <Verb> <Lob> aus/an": „hört sich gut
  // an", „wirkt stimmig", „sieht ordentlich aus"), „damit" als Subjekt, „das nehme ich", „kann so gebaut werden", „das war's",
  // „:D" – geben an „So bauen?" frei und bestätigen an „Passt das?"; ein Wunsch danach bleibt ein Wunsch
  const plans = ['ESP32 Steuerung an 24 V mit 2 Relais je 1 A und 2 Status-LEDs', 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A', 'USB-C 5 V Board mit 3 LEDs und Taster']
  const yes = ['Ja, hört sich gut an', 'Ja, das hört sich gut an', 'Ja, ich bin damit einverstanden', 'Ja, damit bin ich einverstanden', 'Ja, damit kann ich leben', 'Ja, sieht ordentlich aus', 'Ja, sieht sauber aus',
    'Ja, das nehme ich', 'Ja, kann so gebaut werden', "Ja, das war's", 'ok :D', 'Hört sich gut an', 'Damit bin ich einverstanden', 'Bin damit einverstanden', 'Ja, wirkt stimmig', 'Ja, das wirkt ordentlich',
    'Klingt für mich sinnvoll', 'Ja, sieht ganz ordentlich aus', 'Ja, sieht solide aus', 'Ja, kann so umgesetzt werden', 'Ja ;)', 'Passt xD']
  const no = ['mach es schöner', 'Ja, mehr Abstand', 'bauen mit 12 V', 'mach es gut', 'Ja, mach es gut', 'Ja, hört sich gut an, aber kleiner', 'Ja, damit bin ich einverstanden, Gehäuse', 'Ja, hört sich nicht gut an',
    'Ja, ich bin damit nicht einverstanden', 'Ja, damit kann ich nicht leben', 'Ja, das nehme ich mit 12 V', 'Ja, kann so gebaut werden, aber mit Gehäuse', 'Hört sich gut an, mit 12 V', 'Ja :D aber kleiner',
    'Ja, sieht gut aus, Relais aus', 'Ja, P-Kanal MOSFET', 'Ja, je 3 A', 'Ja, Verpolschutz', 'Ja, Gehäuse', 'Ja, ESP32-C3', 'Ja, Relais aus', 'Ja 👎', 'ok :(']
  const missed: string[] = [], wrong: string[] = []
  for (const T of plans) {
    const req = parseRequirements(T).req
    missed.push(...yes.filter(a => !approvesPlan(a, req) || !approvesPlan(a) || !confirmsOnly(a, req)))
    wrong.push(...no.filter(a => approvesPlan(a, req) || approvesPlan(a) || confirmsOnly(a, req) || confirmsOnly(a)))
  }
  ok(!missed.length && !wrong.length, `Bewertung, „damit", „nehme", „gebaut", „war's", „:D" geben frei, Wünsche danach nicht (verpasst: ${[...new Set(missed)].join(' | ') || '–'}; fälschlich: ${[...new Set(wrong)].join(' | ') || '–'})`)
  const T = plans[0]
  for (const a of ['Ja, hört sich gut an', 'Ja, damit bin ich einverstanden', 'ok :D']) {
    const st = modelStub(cur => ({ ...cur, qty: 10 }))
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen|nichts erkannt|Passt das/.test(q) ? a : o[0], { json: st.json })
    ok(r.p.state === 'fertig' && r.asked.filter(q => /So bauen/.test(q)).length === 1 && !r.asked.some(q => /nichts erkannt|Passt das/.test(q)) && r.calls.includes('build_design') && !st.schemas.length && r.p.req?.qty === 5, `„${a}" an „So bauen?": freigegeben, nicht ans Modell (${r.p.state}; Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
  for (const a of ['Ja, hört sich gut an, aber kleiner', 'Ja, damit bin ich einverstanden, Gehäuse']) {
    let n = 0
    const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? (n++ ? 'So bauen' : a) : /nichts erkannt/.test(q) ? 'Nichts ändern' : o[0])
    ok(r.asked.filter(q => /So bauen/.test(q)).length >= 2 || r.asked.some(q => /nichts erkannt|Passt das/.test(q)), `„${a}" an „So bauen?": keine Freigabe, der Wunsch wird nicht übergangen (Fragen: ${r.asked.map(q => q.slice(0, 25)).join(' | ')})`)
  }
  const text = 'ESP32 Steuerung an 24 V mit 2 Relais je 1 A'
  const ohne = (q: string, o: string[], c?: ChooseSpec) => c ? 'Ohne Ergänzungen' : o[0]
  const b0 = await runFast(text, ohne)
  for (const a of ['Ja, das hört sich gut an', 'Ja, kann so gebaut werden']) {
    const led = modelStub(cur => ({ ...cur, features: [...cur.features, 'led'], counts: { ...cur.counts, led: 1 } }))
    const r = await runFast(text, (q, o, c) => /Passt das/.test(q) ? a : /nichts erkannt/.test(q) ? 'Nichts ändern' : ohne(q, o, c), { json: led.json }, { resume: { last: b0.p, note: 'mach es besser' } })
    ok(r.p.state === 'fertig' && r.p.req?.counts.led === 1 && r.calls.includes('build_design') && !r.asked.some(q => /nichts erkannt/.test(q)) && led.schemas.length === 1, `„${a}" an „Passt das?": Deutung bestätigt (${r.p.state}, LEDs ${r.p.req?.counts.led}, Modell ${led.schemas.length}×)`)
  }
}

// ---------- 1: alles klar im Auftrag – Mitdenken (ohne Ergänzungen) und die Plan-Freigabe ----------
{
  const r = await run('ESP32 Steuerung mit CAN und 2 Relais, 24 V Versorgung', (q, o, c) => c ? 'Ohne Ergänzungen' : o[0])
  const { p } = r
  console.log(`  Lauf 1: ${r.sec} s, ${r.events} Meldungen, Fragen: ${r.asked.map(q => q.slice(0, 50)).join(' | ')}`)
  console.log(`  ${p.message}`)
  for (const x of p.phases) console.log(`    ${x.state.padEnd(10)} ${x.title}: ${x.detail ?? ''}`)
  if (p.score) console.log(`    Punkte: ${p.score.parts.map(x => `${x.part} ${x.points}/${x.max}`).join(', ')}`)
  console.log(`    Runden: ${p.rounds.map(x => `${x.what} ${x.score} (${x.open} offen${x.kept ? ', behalten' : ''})`).join(' | ')}`)
  ok(p.state === 'fertig', 'Lauf 1 fertig: ' + (p.state === 'fertig' ? '' : p.message))
  ok(p.phases.every(x => x.state === 'fertig' || x.state === 'fehler') && p.phases.slice(0, 6).every(x => x.state === 'fertig'), 'alle Phasen bis Verbessern fertig')
  const base = r.asked.filter(q => !DEVICE.test(q))
  ok(base.length === 2 && /mitgedacht/.test(base[0]) && /So bauen/.test(base[1]) && r.asked.length > 2, 'zwei Fragen nach denen zum Gerät: Ergänzungen, dann Plan freigeben')
  const ch = r.chooses[0]
  ok(!!ch && !ch.items.some(i => i.id === 'busprotect') && ['protect'].every(id => ch.items.some(i => i.id === id && i.recommended)) && ch.items.every(i => i.kind === 'hint' || i.cost.perBoard > 0), `Mitdenken bei 24 V und CAN: Eingangsschutz empfohlen (Busschutz ist immer dabei), jede Ergänzung mit Mehrkosten (${ch?.items.map(i => (i.recommended ? '*' : '') + i.id).join(' ')})`)
  ok(!p.req?.extras?.length && p.phases.find(x => x.id === 'ergaenzungen')?.detail === 'ohne Ergänzungen', '„Ohne Ergänzungen" baut nichts dazu')
  ok(!!p.plan && p.plan.gpio.some(g => g.signal === 'CAN_TX') && p.plan.decisions.length >= 3, 'Plan mit GPIO und Entscheidungen')
  ok(!!p.score && (p.score.score ?? 0) > 40, `Bewertung vorhanden: ${p.score?.score} (${p.score?.grade})`)
  ok(!!p.score && (p.score.facts.openConnections ?? 99) === 0, `alles verlegt (offen: ${p.score?.facts.openConnections})`)
  ok(!!p.folder && readdirSync(p.folder).some(f => f.endsWith('_Fertigung.zip')) && readdirSync(p.folder).some(f => f.endsWith('.boardlab')) && existsSync(join(p.folder, 'Bericht.md')), 'Ordner: ZIP, Projekt, Bericht')
  const rep = p.folder ? readFileSync(join(p.folder, 'Bericht.md'), 'utf8') : ''
  ok(/## Architektur/.test(rep) && /CAN_TX/.test(rep) && /## Layoutnote/.test(rep) && /## Auftragserfüllung/.test(rep), 'Bericht mit Architektur, GPIO, Layoutnote und Auftragserfüllung')
  ok(r.s.board!.footprints.filter(f => f.ref).length > 20 && r.s.board!.footprints.every(f => !f.ref || (f.at.x >= r.s.board!.bbox.minX && f.at.x <= r.s.board!.bbox.maxX)), 'Bauteile auf der Platine')
  lauf1 = p
  rmSync(r.dir, { recursive: true, force: true })
}

// ---------- 1b: empfohlene Ergänzungen übernehmen, dazu ein Hinweis und „Sonstiges" ----------
{
  const r = await run('ESP32 Steuerung mit CAN und 2 Relais, 24 V Versorgung', (q, o, c) => c ? JSON.stringify({ pick: [...c.items.filter(i => i.recommended).map(i => i.id), 'hint:testpoints'], other: 'noch zwei Taster' }) : o[0])
  const { p } = r
  const ids = p.plan?.blocks.map(b => b.id) ?? []
  console.log(`  Lauf 1b: ${r.sec} s, Bausteine: ${ids.join(', ')}; offen: ${p.score?.facts.openConnections}; ${p.message}`)
  ok(p.state === 'fertig', 'Lauf 1b fertig: ' + (p.message ?? ''))
  ok(['protect', 'busprotect', 'pwrled'].every(x => ids.some(i => i.startsWith(x))) && ids.filter(i => /^btn|^button/.test(i)).length === 2, 'Ergänzungen gebaut: Eingangsschutz, Busschutz, Betriebs-LED und zwei Taster aus „Sonstiges"')
  ok(ids.filter(i => i.startsWith('esp32')).length === 1 && ids.filter(i => i === 'protect').length === 1, 'genau ein ESP32 und ein Eingangsschutz im Plan')
  ok(!!p.req?.todo?.some(t => t.startsWith('hint:testpoints')), 'Hinweis vorgemerkt')
  ok(p.log.some(l => /^Zusammen etwa \+\d/.test(l.text)), 'Mehrkosten der Auswahl im Protokoll')
  const rep = p.folder ? readFileSync(join(p.folder, 'Bericht.md'), 'utf8') : ''
  ok(/## Mitgedacht: Ergänzungen/.test(rep) && /\| ja \|/.test(rep) && /Vorgemerkt/.test(rep), 'Bericht mit Ergänzungen und Vormerkungen')
  rmSync(r.dir, { recursive: true, force: true })
}

// ---------- 1c: Nachtrag nach dem Ende – wird eingearbeitet, denkt weiter mit, ohne erneute Freigabe ----------
if (lauf1) {
  const r = await run(lauf1.text ?? '', (q, o, c) => c ? 'Empfohlene übernehmen' : o[0], {}, { resume: { last: lauf1, note: 'noch zwei Taster und ohne Relais' } })
  const { p } = r
  const ids = p.plan?.blocks.map(b => b.id) ?? []
  console.log(`  Lauf 1c: ${r.sec} s, Fragen: ${r.asked.map(q => q.slice(0, 50)).join(' | ')}; ${p.message}`)
  ok(p.state === 'fertig' && p.revisable === true, 'Nachtrag nach dem Ende: fertig und weiter änderbar')
  ok(p.log.some(l => /^Änderung: .*\+ 2 Taster/.test(l.text) && /− Lastausgänge/.test(l.text)), 'Änderung im Protokoll: + 2 Taster, − Lastausgänge')
  ok(ids.filter(i => /^btn|^button/.test(i)).length === 2 && !ids.includes('lowside'), 'Plan mit zwei Tastern, ohne Relais')
  ok(!r.asked.some(q => /So bauen/.test(q)), 'keine erneute Plan-Freigabe beim Nachtrag')
  // neu – oder die Voraussetzung von etwas Neuem (flow#3)
  const isNew = (id: string) => !lauf1!.suggest?.list.some(x => x.id === id)
  ok(r.chooses.every(c => c.items.every(i => isNew(i.id) || c.items.some(x => isNew(x.id) && (x as { requires?: string[] }).requires?.includes(i.id)))), 'beim Nachtrag nur neue Ergänzungen (und deren Voraussetzungen) angeboten')
  const same = await run(lauf1.text ?? '', (q, o) => /nichts erkannt/.test(q) ? 'Nichts ändern' : o[0], {}, { resume: { last: lauf1, note: 'mach das hübscher' } })
  ok(/Nichts geändert/.test(same.p.message ?? '') && same.asked.some(q => /nichts erkannt/.test(q)) && same.p.score?.score === lauf1.score?.score, 'unverständlicher Nachtrag: nachgefragt, Entwurf bleibt wie er war')
  rmSync(r.dir, { recursive: true, force: true }); rmSync(same.dir, { recursive: true, force: true })
}

// ---------- 2: Versorgung fehlt → Rückfrage; vorgetäuschtes Modell; Einschätzung ----------
{
  let understood = 0, assessed = ''
  const r = await run('LED-Anzeige mit ESP32 und 3 LEDs', (q, o) => /versorgt/i.test(q) ? 'USB-C (5 V)' : o[0], {
    understand: async t => { understood++; return { name: 'LED-Anzeige', summary: t, power: { source: 'dc', vMin: 10, vMax: 14 }, rails: [3.3], mcu: 'esp32s3', features: ['led', 'wifi'], counts: { led: 3, load: 0, motor: 0 }, board: {}, qty: 10 } },
    assess: async prompt => { assessed = prompt; return '**Empfehlung:** Muster bestellen.' }
  })
  const { p } = r
  console.log(`  Lauf 2: ${r.sec} s, Fragen: ${r.asked.map(q => q.slice(0, 50)).join(' | ')}; ${p.message}`)
  ok(understood === 1, 'Modell hat den Auftrag gelesen')
  ok(p.state === 'fertig', 'Lauf 2 fertig: ' + (p.message ?? ''))
  ok(r.asked.some(q => /versorgt/i.test(q)), 'Versorgung wurde nachgefragt (Stichworte sagen nichts, Modell darf nicht raten)')
  ok(p.req?.power.source === 'usb', 'Antwort des Nutzers gilt: USB-C')
  ok(p.req?.qty === 10, 'Angabe des Modells übernommen, wo der Parser nichts wusste (Stückzahl)')
  ok(/Layoutnote: \d/.test(assessed) && /Auftrag abgedeckt: \d+ von \d+/.test(assessed) && p.assessment === '**Empfehlung:** Muster bestellen.', 'Einschätzung mit Layoutnote und Auftragserfüllung im Auftrag')
  rmSync(r.dir, { recursive: true, force: true })
}

// ---------- 2b: Nachtrag während des Laufs → ab der Architektur neu ----------
{
  let planned = false, sent = false
  const r = await run('ESP32 mit 2 Relais, Netzteil 12 V', (q, o) => { if (/So bauen/.test(q)) planned = true; return o[0] }, {
    notes: () => planned && !sent ? (sent = true, ['ach so, doch 24 V Netzteil']) : []
  })
  const { p } = r
  console.log(`  Lauf 2b: ${r.sec} s, Fragen: ${r.asked.map(q => q.slice(0, 40)).join(' | ')}; ${p.message}`)
  ok(p.state === 'fertig', 'Nachtrag: Lauf fertig')
  ok(p.log.some(l => /^Nachtrag: ach so/.test(l.text)) && p.log.some(l => /plane ab der Architektur neu/.test(l.text)), 'Nachtrag im Protokoll, neu geplant')
  ok(!!p.req && p.req.power.vMax > 20, `Nachtrag gilt: Eingang bis ${p.req?.power.vMax} V`)
  ok(r.asked.filter(q => /So bauen/.test(q)).length === 2, 'neuer Plan wird erneut zur Freigabe gezeigt')
  rmSync(r.dir, { recursive: true, force: true })
}

// ---------- 2c: Was der Baukasten nicht kann, hält an, statt still etwas anderes zu bauen ----------
{
  const r = await run('Steckdosenleiste mit 4 Steckdosen an 230 V, per App schaltbar', (q, o) => /weitermachen/.test(q) ? 'Abbrechen' : o[0])
  ok(r.p.state === 'abgebrochen' && r.asked.some(q => /Netzspannung/.test(q)) && !r.p.folder, '230 V: Entwurf meldet fehlende Netzspannungs-Bausteine und baut nicht')
  rmSync(r.dir, { recursive: true, force: true })
}

// ---------- 3: Abbrechen bei der Plan-Freigabe ----------
{
  const r = await run('RS-485 Knoten mit ESP32 an 12 V', () => 'Abbrechen')
  ok(r.p.state === 'abgebrochen' && !r.p.folder, 'Abbrechen hält an, ohne Fertigungsdaten')
  rmSync(r.dir, { recursive: true, force: true })
}

// ---------- 3b: Ehrlichkeit – Modell nicht still überschreiben, Fehlendes nennen, Abdeckung zeigen ----------
{
  // Mikrocontroller: „none" des Modells bleibt, wenn der Text keinen nennt und nichts ihn braucht
  const pr = parseRequirements('Platine für die Werkbank, 12 V Netzteil')
  const none = mergeRequirements(coerceRequirements({ mcu: 'none', features: [], rails: [5] }, pr.req), pr.req, pr.known)
  ok(none.mcu === 'none' && !none.rails.includes(3.3), `„none" des Modells bleibt ohne Controller-Stichwort (mcu ${none.mcu}, Schienen ${none.rails.join('/')})`)
  const pc = parseRequirements('Knoten am CAN-Bus, 24 V')
  const can = mergeRequirements(coerceRequirements({ mcu: 'none', features: ['can'] }, pc.req), pc.req, pc.known)
  ok(can.mcu === 'esp32s3' && can.rails.includes(3.3) && !pc.known.includes('mcu'), '„none" trotz CAN: Voreinstellung gilt, Feld bleibt offen (wird nachgefragt), 3,3 V vorhanden')
  const pe = parseRequirements('ESP32 mit 2 LEDs, USB-C')
  ok(mergeRequirements(coerceRequirements({ mcu: 'none' }, pe.req), pe.req, pe.known).mcu === 'esp32s3', 'Text nennt ESP32: „none" des Modells gilt nicht')
  // Lagen des Modells nur, wenn der Text sie nennt
  ok(mergeRequirements(coerceRequirements({ board: { layers: 4 } }, pe.req), pe.req, pe.known).board.layers === undefined, '4 Lagen vom Modell ohne Anlass: nicht übernommen')
  const p4 = parseRequirements('ESP32 mit 2 LEDs, USB-C, 4 Lagen')
  ok(mergeRequirements(coerceRequirements({ board: { layers: 2 } }, p4.req), p4.req, p4.known).board.layers === 4, 'Lagen aus dem Text gelten')
  // Funktionen nur des Modells: mit Anhalt im Text übernommen, ohne Anhalt als Rückfrage angeboten
  const pl = parseRequirements('Temperaturlogger mit Akku')
  const co = coerceRequirements({ mcu: 'esp32s3', features: ['i2c', 'lipo', 'motor'], counts: { led: 0, load: 0, motor: 2 } }, pl.req)
  const ml = mergeRequirements(co, pl.req, pl.known)
  ok(ml.features.includes('i2c') && !ml.features.includes('motor') && ml.counts.motor === 0, `Anhalt „Temperaturlogger": I²C des Modells übernommen, Motor nicht (${ml.features.join(',')})`)
  ok(modelOnlyFeatures(co, ml, pl.known).join() === 'motor', 'Motor ohne Anhalt: steht zur Rückfrage')
  const pn = parseRequirements('ESP32 mit 2 Relais, 12 V, ohne Status-LED')
  const cn = coerceRequirements({ features: ['load', 'led', 'usb-serial', 'can'], counts: { led: 1, load: 0, motor: 0 } }, pn.req)
  const mn = mergeRequirements(cn, pn.req, pn.known)
  ok(mn.counts.load === 2 && modelOnlyFeatures(cn, mn, pn.known).join() === 'can', `ausgeschlossene (LED) und im Modul enthaltene (USB-Seriell) Funktionen werden nicht nachgefragt, Anzahl des Parsers bleibt (${modelOnlyFeatures(cn, mn, pn.known).join()}; load=${mn.counts.load})`)
  // fehlt im Baukasten: Parser und Modell vereinigt, Vorhandenes und Unpassendes des Modells fällt weg
  const ps = parseRequirements('ESP32 Datenlogger mit Kamera, USB-C')
  const ms = mergeRequirements(coerceRequirements({ missing: ['Kamera: gibt es nicht', 'Echtzeituhr: kein Uhrenbaustein', 'Relais: fehlt', 'Gehäuse: nicht vorgesehen', 'GPS: kein Empfänger'] }, ps.req), ps.req, ps.known)
  ok(ms.missing?.length === 3 && ms.missing[0].startsWith('Kamera: Ein Kameraanschluss') && ms.missing.some(m => m.startsWith('Echtzeituhr')) && ms.missing.some(m => m.startsWith('GPS: Ein GPS')), `missing vereinigt: ${ms.missing?.map(m => m.split(':')[0]).join(', ')}`)

  // Schlussmeldung: „Bestellfertig" nur bei voller Abdeckung
  const sc = { score: 90, grade: 'bestellfertig', hints: [] }
  ok(/^Bestellfertig: Layoutnote 90 von 100/.test(finalMessage(sc, { open: [], complete: true })), 'volle Abdeckung: „Bestellfertig"')
  const fm = finalMessage(sc, { open: ['Kamera (fehlt im Baukasten, weggelassen)'], complete: false })
  ok(/^Layout bestellfertig, Auftrag nur teilweise umgesetzt \(fehlt: Kamera\)/.test(fm) && !/^Bestellfertig/.test(fm), `Lücke im Auftrag: ${fm.slice(0, 80)}`)

  // Ablauf: „Kamera" hält an; „Ohne das weiterbauen" baut, die Lücke bleibt in Abdeckung, Meldung und Bericht
  const sd = 'ESP32 mit Kamera und 2 LEDs, USB-C'
  const h1 = await runFast(sd, (q, o, c) => c ? 'Ohne Ergänzungen' : /weitermachen/.test(q) ? 'Abbrechen' : o[0])
  ok(h1.p.state === 'abgebrochen' && !h1.calls.includes('build_design') && h1.asked.some(q => /^Kamera: .*weitermachen/.test(q)), 'Kamera: Plan hält an, nichts gebaut')
  const h2 = await runFast(sd, (q, o, c) => c ? 'Ohne Ergänzungen' : /weitermachen/.test(q) ? 'Ohne das weiterbauen' : o[0])
  ok(h2.p.state === 'fertig' && h2.calls.includes('build_design') && h2.asked.some(q => /So bauen/.test(q)) && !h2.p.req?.missing?.length && h2.p.dropped?.length === 1, `„Ohne das weiterbauen": nach Freigabe gebaut, Punkt als weggelassen vermerkt (${h2.p.state}, dropped ${h2.p.dropped?.length})`)
  ok(!!h2.p.coverage && !h2.p.coverage.complete && h2.p.coverage.open.some(x => /^Kamera/.test(x)) && h2.p.coverage.done.some(x => /2 Status-LEDs/.test(x)), `Abdeckung: ${h2.p.coverage?.text}`)
  ok(/^Layout bestellfertig, Auftrag nur teilweise umgesetzt \(fehlt: Kamera\)/.test(h2.p.message ?? ''), `Meldung: ${h2.p.message?.slice(0, 90)}`)
  ok(/## Auftragserfüllung/.test(h2.reports[0] ?? '') && /✗ Kamera/.test(h2.reports[0] ?? '') && /Auftrag nur teilweise umgesetzt/.test(h2.reports[0] ?? ''), 'Bericht nennt die Lücke')
  const h3 = await runFast(sd, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: h2.p, note: 'noch eine Status-LED' } })
  ok(h3.p.state === 'fertig' && !!h3.p.coverage?.open.some(x => /^Kamera/.test(x)), 'Nachtrag danach: die weggelassene Kamera bleibt als nicht umgesetzt stehen')
  const h4 = await runFast('ESP32 mit 2 LEDs, USB-C', (q, o, c) => c ? 'Ohne Ergänzungen' : o[0])
  ok(h4.p.state === 'fertig' && h4.p.coverage?.complete === true && /^Bestellfertig:/.test(h4.p.message ?? ''), `ohne Lücke: ${h4.p.coverage?.text} – ${h4.p.message?.slice(0, 40)}`)
  // Schlussreview 3: Nur „Ohne das weiterbauen" lässt eine Lücke stehen; nimmt ein Nachtrag den Wunsch zurück, ist sie weg
  const h3b = await runFast(sd, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: h2.p, note: 'ohne Kamera' } })
  ok(!h3b.p.dropped?.length && h3b.p.coverage?.complete === true, `Nachtrag „ohne Kamera" nach dem Weglassen: kein offener Punkt mehr (${h3b.p.coverage?.text}; ${h3b.p.message?.slice(0, 60)})`)
  const h3c = await runFast('ESP32 mit Display und 2 Relais, 24 V', (q, o, c) => c ? 'Ohne Ergänzungen' : /weitermachen/.test(q) ? 'doch ohne Display' : o[0])
  ok(h3c.p.state === 'fertig' && h3c.p.coverage?.complete === true && /^Bestellfertig:/.test(h3c.p.message ?? ''), `„doch ohne Display" am blockierten Plan: ${h3c.p.message?.slice(0, 60)}`)
  const h3d = await runFast(sd, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], {}, { resume: { last: h3c.p, note: 'noch eine Status-LED' } })
  ok(h3d.p.coverage?.complete === true, 'Nachtrag nach zurückgenommenem Wunsch: weiter voll abgedeckt')
  // Schlussreview 9: viele fehlende Punkte – jeder einzeln weglassbar (ohne Abbruch nach vier) oder alle auf einmal
  // RFID ist seit Runde 2 ein Baustein; an seine Stelle tritt die Solarzelle
  const many = 'ESP32 mit E-Paper, Ethernet, GPS, Kamera, LoRa und Solarzelle, 2 LEDs, USB-C'
  const i1 = await runFast(many, (q, o, c) => c ? 'Ohne Ergänzungen' : /weitermachen/.test(q) ? 'Ohne das weiterbauen' : o[0])
  ok(i1.p.state === 'fertig' && i1.asked.filter(q => /weitermachen/.test(q)).length === 6 && i1.p.dropped?.length === 6 && i1.p.coverage?.open.length === 6, `sechs fehlende Punkte einzeln weggelassen: ${i1.p.state}, ${i1.asked.filter(q => /weitermachen/.test(q)).length} Fragen, ${i1.p.dropped?.length} weggelassen (${i1.p.message?.slice(0, 60)})`)
  const i2 = await runFast(many, (q, o, c) => c ? 'Ohne Ergänzungen' : /weitermachen/.test(q) ? o.find(x => /^Ohne alle/.test(x)) ?? 'Abbrechen' : o[0])
  ok(i2.p.state === 'fertig' && i2.asked.filter(q => /weitermachen/.test(q)).length === 1 && i2.p.dropped?.length === 6 && /^Layout bestellfertig, Auftrag nur teilweise umgesetzt/.test(i2.p.message ?? ''), `„Ohne alle 6 Punkte weiterbauen": eine Frage, alles als nicht umgesetzt vermerkt (${i2.asked.filter(q => /weitermachen/.test(q)).length})`)
  ok(!h2.asked.some(q => /fehlen im Baukasten:/.test(q)) && !(await runFast(sd, (q, o, c) => { if (/weitermachen/.test(q) && o.some(x => /^Ohne alle/.test(x))) throw new Error('„Ohne alle" bei nur einem Punkt'); return c ? 'Ohne Ergänzungen' : /weitermachen/.test(q) ? 'Abbrechen' : o[0] })).calls.includes('build_design'), 'Gegenprobe: bei einem einzigen Punkt gibt es kein „Ohne alle"')
  // Schlussreview 10: Was der Auftrag verneint oder der I²C-Stecker abdeckt, bringt das Modell nicht als „fehlt" zurück
  const pd = parseRequirements('ESP32 mit Relais, ohne Display, 12 V')
  ok(!mergeRequirements(coerceRequirements({ missing: ['Display: kein Display im Baukasten'] }, pd.req), pd.req, pd.known).missing, 'Modell meldet „Display" trotz „ohne Display": blockiert nicht')
  const po = parseRequirements('ESP32 mit OLED über I2C, USB-C')
  ok(!mergeRequirements(coerceRequirements({ missing: ['OLED-Display: nicht im Baukasten'] }, po.req), po.req, po.known).missing, 'Modell meldet das I²C-OLED als fehlend: blockiert nicht')
  const pk = parseRequirements('ESP32 mit Bildausgabe und 2 LEDs, USB-C')
  ok(!!mergeRequirements(coerceRequirements({ missing: ['Display: kein Displayanschluss'] }, pk.req), pk.req, pk.known).missing?.some(m => m.startsWith('Display')), 'Gegenprobe: Display in anderen Worten verlangt – der Eintrag des Modells bleibt')
  // Schlussreview 11: Eine Modell-Antwort ohne mcu-Feld ist keine Entscheidung – die Frage bleibt
  const noMcu = 'Platine mit 2 Tastern, USB-C'
  const j1 = await runFast(noMcu, (q, o, c) => c ? 'Ohne Ergänzungen' : /Mikrocontroller/.test(q) ? 'Nein, ohne Mikrocontroller' : o[0], { understand: async () => ({ features: [] }) })
  ok(j1.asked.some(q => /Mikrocontroller/.test(q)) && j1.p.req?.mcu === 'none', 'Modell-Antwort ohne mcu: nach dem Mikrocontroller wird gefragt')
  const j2 = await runFast(noMcu, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], { understand: async () => '{ "mcu": 17, "features": [] }' })
  ok(j2.asked.some(q => /Mikrocontroller/.test(q)), 'Modell-Antwort mit unlesbarem mcu: ebenfalls gefragt')
  const j3 = await runFast(noMcu, (q, o, c) => c ? 'Ohne Ergänzungen' : o[0], { understand: async () => ({ mcu: 'esp32s3', features: [] }) })
  ok(!j3.asked.some(q => /Mikrocontroller/.test(q)) && j3.p.req?.mcu === 'esp32s3', 'Gegenprobe: gültiges mcu vom Modell – die Frage entfällt')
  // Schlussreview 7: „Lauflicht" ist kein Anhalt für einen Lastausgang des Modells; die LED-Anzahl wird nachgefragt
  const pll = parseRequirements('ESP32 Lauflicht mit 8 LEDs, 12 V')
  const cll = coerceRequirements({ mcu: 'esp32s3', features: ['led', 'load'], counts: { led: 8, load: 1, motor: 0 } }, pll.req)
  const mll = mergeRequirements(cll, pll.req, pll.known)
  ok(!mll.features.includes('load') && modelOnlyFeatures(cll, mll, pll.known).join() === 'load', `Lauflicht: Lastausgang des Modells kommt nicht still dazu (${mll.features.join(',')})`)
  const plm = parseRequirements('ESP32 mit Lauflicht aus 8 LEDs und Magnet, 12 V')
  ok(mergeRequirements(coerceRequirements({ mcu: 'esp32s3', features: ['led', 'load'], counts: { led: 8, load: 1, motor: 0 } }, plm.req), plm.req, plm.known).features.includes('load'), 'Gegenprobe: mit echtem Anhalt („Magnet") gilt der Lastausgang des Modells')
  const k1 = await runFast('ESP32 mit Lauflicht und 2 Relais, 12 V', (q, o, c) => c ? 'Ohne Ergänzungen' : /Wie viele LEDs/.test(q) ? '6' : o[0])
  ok(k1.p.state === 'fertig' && k1.asked.some(q => /Wie viele LEDs/.test(q)) && k1.plans.at(-1)!.blocks.filter(b => b.id === 'led').length === 6 && k1.p.coverage?.complete === true, `Lauflicht im Ablauf: Anzahl nachgefragt, 6 LEDs gebaut (${k1.p.coverage?.text})`)
  // Schlussreview 1: Regler ohne Ausgangsspannung – der Ablauf fragt, statt still 3,3 V zu bauen
  const k2 = await runFast('Spannungsregler von 12 V', (q, o, c) => c ? 'Ohne Ergänzungen' : /Ausgangsspannung/.test(q) ? '5 V' : o[0])
  ok(k2.p.state === 'fertig' && k2.asked.some(q => /Welche Ausgangsspannung/.test(q)) && k2.plans.at(-1)!.blocks.some(b => b.id === 'buck5v') && !k2.plans.at(-1)!.blocks.some(b => /3v3|esp32/.test(b.id)), `Regler ohne Ausgangsspannung: gefragt, 5 V gebaut (${k2.plans.at(-1)!.blocks.map(b => b.id).join(' ')})`)
  // Schlussreview 12: score_design nennt nur die Abdeckung der Platine, die build_design gebaut hat
  {
    const s = new Session(), dir = mkdtempSync(join(tmpdir(), 'entwurf-cov-'))
    s.buildDesign({ text: 'ESP32 mit CAN und 2 Relais, 24 V', route: false, approval: 'decide' })
    const c1 = s.scoreDesign({}).coverage
    ok(/^Auftrag abgedeckt: [4-9] von/.test(c1 ?? '') && /nicht umgesetzt: Befestigungslöcher \([^)]*\)$|^[^–]*$/.test(c1 ?? ''), `nach build_design: Abdeckung des gebauten Plans, offen höchstens die freigegebenen, noch fehlenden Löcher (${c1})`)
    s.planDesign({ text: 'ESP32 mit Kamera und 2 LEDs, USB-C' })
    ok(s.scoreDesign({}).coverage === c1, 'plan_design für eine Variante ändert die Abdeckung der offenen Platine nicht')
    const file = s.saveProject({ path: join(dir, 'a.boardlab') }).saved
    s.openProject({ path: file })
    ok(s.scoreDesign({}).coverage === undefined, 'open_project: keine Abdeckung eines alten Auftrags')
    s.buildDesign({ text: 'ESP32 mit 2 LEDs, USB-C', route: false, approval: 'decide' })
    const c2 = s.scoreDesign({}).coverage ?? ''
    ok(/^Auftrag abgedeckt: 3 von/.test(c2) && c2 !== c1, `erneutes build_design: Abdeckung des neuen Plans (${c2})`)
    s.newProject({ name: 'leer' })
    let cov: string | undefined = 'x'
    try { cov = s.scoreDesign({}).coverage } catch { cov = undefined }
    ok(cov === undefined, 'new_project: keine Abdeckung eines alten Auftrags')
    rmSync(dir, { recursive: true, force: true })
  }
  // Mikrocontroller kommt nicht mehr still dazu: ohne Stichwort wird gefragt, „Nein" bleibt
  const h5 = await runFast('Platine mit 2 Tastern, USB-C', (q, o, c) => c ? 'Ohne Ergänzungen' : /Mikrocontroller/.test(q) ? 'Nein, ohne Mikrocontroller' : o[0])
  ok(h5.asked.some(q => /Mikrocontroller/.test(q)) && h5.p.req?.mcu === 'none' && !h5.plans.at(-1)?.blocks.some(b => b.id === 'esp32s3'), 'kein Controller im Text: nachgefragt, „Nein" baut ohne ESP32')
  // nichts erkannt: zuerst nach der Aufgabe fragen, statt die leere Grundplatine zu bauen
  const h6 = await runFast('Mach mir eine schöne Platine', (q, o, c) => c ? 'Ohne Ergänzungen' : o[0])
  ok(h6.asked.some(q => /Was soll die Platine tun/.test(q)) && !!h6.p.req?.features.includes('load'), 'nichts erkannt: nach der Aufgabe gefragt, die Antwort wird geplant')
}

// ---------- 4: Bericht ohne Lauf ----------
{
  const txt = report(parseRequirements('USB-C LED').req, { blocks: [{ id: 'usbc', title: 'USB-C', why: 'a|b' }], gpio: [], decisions: ['**X**'], board: { w: 30, h: 20, layers: 2 }, warnings: [] },
    { score: 50, grade: 'fast fertig', gates: [{ ok: true, title: 'g', detail: 'd' }], parts: [{ part: 'p', points: 5, max: 10, detail: 'x|y' }], hints: [], facts: {} }, [{ n: 0, what: 'erster', score: 50, open: 0, kept: true }])
  ok(/\| USB-C \| a\/b \|/.test(txt) && !/x\|y/.test(txt), 'Bericht: Tabellen ohne kaputte Spalten')
}

{
  // Rückmeldung des Nutzers (Dimmer mit ESP8266, 4 × 6 A, gemeinsame Masse): Der Controller ist wählbar, die eigene Antwort
  // wird gelesen (und ehrlich abgelehnt, wenn sie nicht baubar ist), Sperren kommen VOR dem Mitdenken, und „bestellfertig"
  // steht nicht allein da, wenn der Auftrag nur teilweise umgesetzt ist.
  const { gradeLine, describe, betterScore, scoreBasis } = await import('../src/assistant/entwurf')
  // Seit Arbeitspaket C ist der High-Side-Schalter baubar; der Ablauf „nicht baubar → Rückfrage → Ersatz" wird hier mit
  // ausgeschaltetem Baustein geprüft (LOAD_SWITCH.high), der echte Dimmer-Lauf mit High-Side steht am Ende des Blocks.
  LOAD_SWITCH.high = false
  // Seit es den ESP8266 als Baustein gibt (Arbeitspaket B), läuft der Ablauf „Controller nicht baubar" mit dem STM32;
  // der Auftrag des Nutzers mit dem ESP8266 (T8) wird darunter mit dem gewünschten Controller gebaut.
  const T8 = 'pwm dimmer per esp8266, 4 unabhängige kanäle, max 6A pro strang. eine gemeinsame masse, 12V dc'
  const T = T8.replace('esp8266', 'stm32f4').replace('6A', '8A') // 8 A: über der Grenze des Lastschalters (6,5 A)
  let mcuAsks = 0
  const r = await runFast(T, (q, o, c) => c ? 'Ohne Ergänzungen'
    : /Für den gewünschten Mikrocontroller/.test(q) ? (mcuAsks++ ? 'ESP32-S3 stattdessen' : 'STM32F4')
    : /Soll ich stattdessen Minus schalten/.test(q) ? 'Ja, Minus schalten (Low-Side)'
    : /schafft der (?:Low|High)-Side-Schalter/.test(q) ? 'bis 3 A'
    : /So bauen/.test(q) ? 'So bauen' : o[0])
  const at = (re: RegExp) => r.asked.findIndex(q => re.test(q)), think = at(/mitgedacht/)
  ok(r.p.state === 'fertig' && r.p.req?.mcu === 'esp32s3' && r.p.req?.mcuWish === 'stm32' && r.p.req?.switchSide === 'low' && r.p.req?.loadCurrent === 3 && r.p.req?.counts.load === 4 && r.p.req?.pwm === true,
    `Dimmer-Auftrag: nach den Entscheidungen gebaut (${r.p.state}; ${r.p.req ? describe(r.p.req) : '–'}; ${r.p.message ?? ''})`)
  ok(mcuAsks === 2 && r.p.log.some(l => l.kind === 'warnung' && /STM32 gibt es im Baukasten noch nicht.*Ich frage noch einmal/.test(l.text)), 'eigene Antwort „STM32": gelesen, ehrlich abgelehnt und noch einmal gefragt – nicht still der ESP32-S3')
  ok(r.asked.some(q => /Für den gewünschten Mikrocontroller STM32/.test(q)) && !r.asked.some(q => /Wie viel Strom zieht eine Last/.test(q)), 'Controller-Frage nennt den gewünschten STM32; die Stromfrage „bis 3 A" kommt nicht (8 A stehen im Auftrag)')
  ok(think > 0 && r.asked.length === 6 && at(/Für den gewünschten Mikrocontroller/) < think && at(/Soll ich stattdessen Minus schalten/) < think && at(/schafft der (?:Low|High)-Side-Schalter/) < think && !r.plans.some(x => x.blocking?.length),
    `alle Sperren vor dem Mitdenken entschieden, kein blockierter Plan (${r.asked.map(q => q.slice(0, 18)).join(' | ')})`)
  const bew = r.p.phases.find(x => x.id === 'bewerten')?.detail ?? ''
  ok(/^90 Punkte – Layout bestellfertig, Auftrag teilweise \(\d von \d\)$/.test(bew) && /^Layout bestellfertig, Auftrag nur teilweise/.test(r.p.message ?? '') && r.p.coverage?.complete === false, `Phase „Bewerten" ehrlich: ${bew}`)
  ok(gradeLine({ score: 87, grade: 'bestellfertig' }, { complete: true, covered: 4, total: 4 }) === '87 Punkte – bestellfertig' && gradeLine({ score: 87, grade: 'bestellfertig' }) === '87 Punkte – bestellfertig'
    && gradeLine({ score: 87, grade: 'bestellfertig' }, { complete: false, covered: 3, total: 4 }) === '87 Punkte – Layout bestellfertig, Auftrag teilweise (3 von 4)', 'gradeLine: „bestellfertig" allein nur bei ganz abgedecktem Auftrag')
  { // Sperren vor Punkten: ein Kurzschluss mehr wiegt schwerer als jede Punktzahl
    const v = (score: number, open: number, bad: number) => ({ score, facts: { openConnections: open }, gates: Array.from({ length: 3 }, (_, i) => ({ ok: i >= bad, title: 'g', detail: '' })) })
    ok(!betterScore(v(95, 0, 1), v(60, 0, 0)) && betterScore(v(60, 0, 0), v(95, 0, 1)) && betterScore(v(40, 0, 2), v(90, 1, 0)) && betterScore(v(70, 0, 0), v(60, 0, 0)) && !betterScore(v(60.2, 0, 0), v(60, 0, 0)), 'Verbesserungsrunde: offen, dann Sperren, dann Punkte')
    // seit 0.9 halbiert eine Sperre die Note nicht mehr (die Note gilt nur dem Layout), und nicht Bewertetes fällt heraus statt 0 zu zählen
    ok(/Eine Sperre/.test(scoreBasis({ score: 41, facts: { blockedGates: 1 } })) && /Nicht bewertet.*Rückstrom/.test(scoreBasis({ score: 82, facts: { blockedGates: 0 }, parts: [{ part: 'Rückstrom', points: 0, max: 100, detail: 'nicht geprüft: zu wenig verlegt' }] })) && scoreBasis({ score: 90, facts: { blockedGates: 0 }, parts: [{ part: 'Versorgung', points: 90, max: 100, detail: 'x' }] }) === '', 'Bericht nennt Sperren und nicht Bewertetes')
  }
  ok(/Mikrocontroller STM32 \(fehlt im Baukasten, ersetzt durch ESP32-S3\)/.test(r.reports[0] ?? '') && /8 A je Lastausgang/.test(r.reports[0] ?? ''), 'Bericht nennt die ersetzten Wünsche unter Auftragserfüllung')
  // der Auftrag des Nutzers: Der ESP8266 wird gebaut, keine Controller-Frage, kein Ersatz
  const r8 = await runFast(T8, (q, o, c) => c ? 'Ohne Ergänzungen'
    : /Soll ich stattdessen Minus schalten/.test(q) ? 'Ja, Minus schalten (Low-Side)'
    : /schafft der (?:Low|High)-Side-Schalter/.test(q) ? 'bis 3 A'
    : /So bauen/.test(q) ? 'So bauen' : o[0])
  ok(r8.p.state === 'fertig' && r8.p.req?.mcu === 'esp8266' && !r8.p.req?.mcuWish && r8.p.req?.counts.load === 4 && !r8.asked.some(q => /Für den gewünschten Mikrocontroller/.test(q)) && !/ersetzt durch/.test(r8.reports[0] ?? '') && /Layout bestellfertig/.test(r8.p.message ?? ''),
    `Dimmer mit dem gewünschten ESP8266 gebaut, ohne Controller-Frage (${r8.p.state}; ${r8.p.req ? describe(r8.p.req) : '–'}; ${r8.p.message ?? ''})`)
  // Abbrechen an der Sperre vor dem Mitdenken: nichts gebaut, Nachtrag möglich
  const ab = await runFast(T, (q, o) => /Für den gewünschten Mikrocontroller/.test(q) ? 'Ohne Mikrocontroller' : /Soll ich stattdessen|schafft der (?:Low|High)-Side-Schalter|weitermachen/.test(q) ? 'Abbrechen' : o[0])
  ok(ab.p.state === 'abgebrochen' && ab.p.revisable === true && !ab.calls.includes('build_design') && !ab.asked.some(q => /mitgedacht/.test(q)), 'Abbrechen an einer Sperre: vor dem Mitdenken beendet, Nachtrag möglich')
  // unverständliche Antwort auf eine Pflichtfrage: einmal nachgefragt, dann gilt die verständliche
  let pw = 0
  const un = await runFast('ESP32 mit 2 LEDs', (q, o, c) => c ? 'Ohne Ergänzungen' : /Wie wird die Platine versorgt/.test(q) ? (pw++ ? 'Netzteil 12 V' : 'keine Ahnung') : /So bauen/.test(q) ? 'So bauen' : o[0])
  ok(un.p.state === 'fertig' && pw === 2 && un.p.req?.power.source === 'dc' && un.p.log.some(l => l.kind === 'warnung' && /keine Ahnung.*Ich frage noch einmal/.test(l.text)), 'unverständliche Antwort auf „Wie wird die Platine versorgt?": gesagt und noch einmal gefragt')
  // Arbeitspaket C: Mit dem High-Side-Baustein wird der Auftrag des Nutzers so gebaut, wie er dasteht – ESP8266, Plus
  // geschaltet, 6 A je Ausgang, ohne Rückfrage zu Schaltseite oder Strom; der Bericht erklärt Versorgung und Verlustleistung.
  LOAD_SWITCH.high = true
  const rh = await runFast(T8, (q, o, c) => c ? 'Ohne Ergänzungen' : /So bauen/.test(q) ? 'So bauen' : o[0])
  const rep = rh.reports[0] ?? ''
  ok(rh.p.state === 'fertig' && rh.p.req?.mcu === 'esp8266' && rh.p.req?.switchSide === 'high' && rh.p.req?.loadCurrent === 6 && rh.p.req?.counts.load === 4 && rh.p.coverage?.complete === true
    && !rh.asked.some(q => /Minus schalten|schafft der|Wie viel Strom/.test(q)) && rh.plans.some(x => x.blocks.filter(b => b.id === 'highside').length === 4),
    `Dimmer mit High-Side gebaut wie bestellt, ohne Rückfrage zu Schaltseite/Strom (${rh.p.state}; ${rh.p.req ? describe(rh.p.req) : '–'}; ${rh.p.message ?? ''})`)
  ok(/## Versorgung: woher die Spannungen kommen/.test(rep) && /- Quelle – Schraubklemme: 10,8–13,2 V Gleichspannung/.test(rep) && /  - VIN: 10,8–13,2 V/.test(rep) && /SUD50P04-08/.test(rep) && /0,44 W Leitverlust/.test(rep) && /Große Ströme: VIN(?:_RAW)? bis 24,18 A/.test(rep),
    'Bericht: Versorgungsbaum, MOSFET mit gerechneter Verlustleistung und der ehrliche Hinweis auf die Kupferflächen für 24,5 A')
  ok(!!rh.p.plan?.supply?.length, 'Versorgungsbaum steht im Fortschritt (Anzeige im Entwurfsdialog)')
}

console.log(fails ? `\n${fails} FEHLER` : '\nEntwurf: alles in Ordnung')
process.exit(fails ? 1 : 0)
