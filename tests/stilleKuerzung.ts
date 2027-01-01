// Keine Antwort eines Werkzeugs kürzt eine Liste, ohne es zu sagen: Jede Stelle in src/mcp, die eine Liste abschneidet, nennt die Zahl der übrigen, geht über
// clip, few oder cuts (fit.ts) oder steht hier mit ihrem Grund. Dazu die Hilfen selbst.   npx tsx tests/stilleKuerzung.ts
import './fixtures/heim'
import { basename } from 'node:path'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { readDemo } from '../src/core/demos'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'
import { clip, cuts, few, fit } from '../src/mcp/fit'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }

console.log('Hilfen')
{
  const l = Array.from({ length: 30 }, (_, i) => `R${i}`), r = JSON.parse(fit({ a: clip(l, 5, 'mehr'), b: [{ c: clip(l, 30, 'x') }, { c: clip(l, 4, 'y') }] }))
  ok(r.a.length === 5 && r.shortened.length === 2 && r.shortened[0].field === 'a' && r.shortened[0].total === 30 && r.shortened[0].returned === 5 && r.shortened[1].field === 'b[1].c', 'clip: gesamt, gezeigt, Weg und Platz in der Antwort; Ungekürztes bleibt ohne Vermerk')
  const k = cuts(), m = JSON.parse(fit({ n: k.take('n', l, 3, 'z'), a: clip(l, 2, 'w'), ...k.out() })); ok(m.shortened.map((x: { field: string }) => x.field).join() === 'n,a', 'beide Wege zusammen')
  ok(JSON.parse(fit(clip(l, 2, 'w'))).total === 30 && fit(l) === JSON.stringify(l), 'auch eine nackte Liste'); ok(few(l, 2) === 'R0, R1 und 28 weitere' && few(l.slice(0, 2), 2) === 'R0, R1' && few(l, 2, '; ') === 'R0; R1; und 28 weitere', 'few zählt den Rest')
}

console.log('Quelltext')
{
  /** Stellen, an denen nichts fehlt: Die Liste ist keine Antwort oder die Auswahl ist ihr Sinn */
  const FINE: [string, RegExp, string][] = [
    ['picture.ts', /p\.slice\(0, 1\)|l\.slice\(0, 1\)/, 'Linienzug schließen'], ['fit.ts', /./, 'die Kürzung selbst'], ['auftrag.ts', /-this\.keep/, 'alte Aufträge vergessen'],
    ['handPlace.ts', /sort\(\(p, q\) => q\[1\] - p\[1\]\)\.slice\(0, 3\)/, 'die drei größten Hindernisse'], ['quality.ts', /hints\.slice|\.slice\(0, 5\)\.map\(f => f\.text|\.slice\(0, 8\)/, 'die wichtigsten Tipps, kein Verzeichnis'],
    ['session.ts', /const texts = |ASK_MAX|todo\.slice\(0, 5\)|errs\.slice\(0, 40\)\.map\(\(v, i\) => \(\{ at/, 'Eingabe, Fragerunde, Vergleich, Marken im Bild'], ['datenblaetter.ts', /snippets\.slice/, 'Textproben je Fundstelle'],
    ['toolList.ts', /slice\(0, 6\)\.flatMap/, 'Hilfe zu falschen Angaben'], ['layoutTools.ts', /names\.slice\(0, from\)/, 'Seite'], ['seiten.ts', /asked\.slice|slice\(0, 200\)/, 'shortened steht am Ende der Antwort']
  ]
  const TELLS = /weitere|shortened|more_|_total|_rest|not_searched|more:|\{ total:| …'|ältere|größten/
  const cfg = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined })!, p = ts.createProgram(cfg.fileNames, cfg.options), c = p.getTypeChecker(), bad: string[] = []; let seen = 0
  for (const f of p.getSourceFiles()) {
    if (!/\/src\/mcp\/[^/]+\.ts$/.test(f.fileName)) continue
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'slice' && n.arguments.length === 2 && n.arguments[0].getText() === '0') {
        const t = c.getNonNullableType(c.getTypeAtLocation(n.expression.expression)); if (c.isArrayType(t) || c.isTupleType(t)) {
          seen++; const at = n.getEnd(), near = f.text.slice(Math.max(0, n.getStart() - 260), at + 330), own = f.text.slice(Math.max(0, n.getStart() - 60), at + 60), name = basename(f.fileName)
          if (!TELLS.test(near) && !FINE.some(([x, re]) => x === name && re.test(own))) bad.push(`${name}:${f.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${f.text.slice(at - 60, at + 40).replace(/\s+/g, ' ')}`)
        }
      }
      ts.forEachChild(n, walk)
    }; walk(f)
  }
  ok(seen > 30 && !bad.length, `${seen} Stellen, an denen eine Liste gekürzt wird, keine still${bad.length ? `:\n    ${bad.join('\n    ')}` : ''}`)
}
console.log('Laufende Antworten')
{
  // Jede Kürzung, die während eines Aufrufs geschieht, wird mitgeschrieben. Steht die gekürzte Liste in der Antwort, am Inhalt erkannt, muss die Gesamtzahl dabei sein
  type Reply = { content: { type: string; text?: string }[]; isError?: boolean }
  const s = new Session(), tools = new Map<string, (a: unknown) => Promise<Reply>>(), lists = new Map<string, boolean>()
  registerTools({ registerTool: (n: string, d: { annotations?: { readOnlyHint?: boolean } }, run: (a: unknown) => Promise<Reply>) => { tools.set(n, run); lists.set(n, !!d.annotations?.readOnlyHint); return {} }, server: { setRequestHandler() { /* nicht nötig */ }, _requestHandlers: new Map() } } as never, s)
  const board = await readDemo(readFileSync('src/renderer/public/demos/steuerung.boardlab.gz')), sick = structuredClone(board); delete sick.measured
  // Viele Befunde auf einmal: Kondensatoren zu klein bemessen, Teile übereinander, Bahnen zu schmal und zum Teil weg
  sick.footprints.forEach((f, i) => { if (/^C\d/.test(f.ref)) f.value = '100nF 2.5V'; if (i % 7 === 0) f.pads.forEach(p => { p.at = { x: p.at.x + 1.5, y: p.at.y } }) }); sick.tracks = sick.tracks.filter((_, i) => i % 3).map(t => ({ ...t, w: 0.09 }))
  const ref = board.footprints.find(f => /^U\d/.test(f.ref))!.ref, jack = board.footprints.find(f => /^J\d/.test(f.ref))!.ref, net = board.nets.find(n => /24V/.test(n))!
  const ARGS: Record<string, object[]> = { review_board: [{}, { read: 'alle' }, { read: ref }, { report: 1 }], design_review: [{}, { brief: true }, { ref }], list_components: [{}, { limit: 5 }], list_nets: [{}, { limit: 5 }], run_checks: [{}, { limit: 2 }], net_overview: [{}, { limit: 5 }], run_drc: [{}, { limit: 5 }], search_library: [{ query: 'Resistor', kind: 'symbol' }], parts_table: [{}, { group: true }], measure_layout: [{}, { nets: board.nets.slice(1, 9) }], return_paths: [{ limit: 3 }, {}], tool_help: [{ tool: 'review_board' }], connector_check: [{ ref: jack }], hot_loop: [{}, { ref }], list_blocks: [{}], calc_trace: [{ current: 2 }], stress_test: [{}], critique_board: [{ limit: 3 }], power_thermal: [{ connectors: { [jack]: '24 V' } }], accept_warning: [{ action: 'list' }], release_check: [{}], view_board: [{ errors: true }], score_design: [{}], bringup_checklist: [{}], project_summary: [{}], check_layout: [{}], schematic_netlist: [{}], get_rules: [{}], list_checks: [{}], list_capabilities: [{}] }
  const SKIP = /^(open_boardlab|get_user_feedback|get_result|easyeda_|price_compare|check_fab_package|check_firmware|datasheet|sim_|suggest_design|plan_design|design_status|snapshot|ask_user|enclosure)/, real = Array.prototype.slice, bad: string[] = [], ran: string[] = [], skipped: string[] = []; let cutsSeen = 0
  for (const name of [...new Set([...Object.keys(ARGS), ...[...lists].filter(([, r]) => r).map(([n]) => n)])]) {
    if (SKIP.test(name) || !tools.has(name)) { skipped.push(name); continue }
    for (const args of ARGS[name] ?? [{}]) {
      s.board = sick; const seen: { total: number; n: number; at: string; list: unknown[] }[] = []
      Array.prototype.slice = function (this: unknown[], a?: number, b?: number) { const r = real.call(this, a, b); if (!a && b !== undefined && b > 1 && r.length > 1 && r.length < this.length) { parts.add(r); const at = /src[\\/](mcp|core)[\\/]([^)\s]+)/.exec(real.call((new Error().stack ?? '').split('\n'), 2, 3)[0] ?? ''); if (at) seen.push({ total: this.length, n: r.length, at: at[2], list: r }) } return r }
      // Dieselbe Aufzählung, aber vollständig: eine andere Gruppe mit denselben ersten Teilen
      const parts = new WeakSet<object>(), whole = new Set<string>(), join = Array.prototype.join
      Array.prototype.join = function (this: unknown[], by?: string) { const r = join.call(this, by); if (by === ', ' && !parts.has(this)) whole.add(r); return r }
      let out: Reply; try { out = await tools.get(name)!(args) } finally { Array.prototype.slice = real; Array.prototype.join = join }
      if (out.isError) { skipped.push(`${name} ${JSON.stringify(args)}: ${out.content[0].text?.slice(0, 80)}`); continue }
      ran.push(name); const text = out.content.map(c => c.text ?? '').join('\n'); let json: unknown; try { json = JSON.parse(out.content.find(c => c.type === 'text')!.text!) } catch { continue }
      const arrays: string[][] = [], told = new Set<number>(), walk = (v: unknown): void => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) { if (v.length > 1) arrays.push(v.map(x => JSON.stringify(x))) } else if ('total' in v) told.add((v as { total: number }).total); Object.values(v).forEach(walk) }; walk(json)
      /** Woran ein Eintrag wiederzuerkennen ist: er selbst oder seine längeren Texte */
      const marks = (x: unknown): string[] => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).filter((y): y is string => typeof y === 'string' && y.length > 7) : []).map(y => JSON.stringify(y).slice(1, -1).slice(0, 40)), done = new Set<string>()
      for (const c of seen) {
        const m = c.list.map(marks); if (m.some(x => !x.length)) continue; const id = `${c.total}|${JSON.stringify(m)}`; if (done.has(id)) continue; done.add(id)
        if (arrays.some(l => l.length === c.n && l.every((x, i) => m[i].some(y => x.includes(y))))) { cutsSeen++; if (!told.has(c.total) && !text.includes(`${c.total - c.n} weitere`)) bad.push(`${name} ${JSON.stringify(args)}: ${c.n} von ${c.total} (${c.at})`) }
        // Aufzählung im Satz: Danach muss stehen, dass noch etwas kommt
        else if (c.list.every(x => typeof x === 'string')) { const q = JSON.stringify(c.list.join(', ')).slice(1, -1), i = text.indexOf(q); if (i >= 0 && !whole.has(c.list.join(', '))) { cutsSeen++; const more = /^[)"„“]*(?:,|;)?\s*(?:(?<=, )\S|…|\.\.\.|und \d+|\+\d+|\(\d+|und weitere)/; if (!text.split(q).slice(1).some(x => more.test(x.slice(0, 30)))) bad.push(`${name}: „${q.slice(0, 50)}" ${c.n} von ${c.total} im Satz (${c.at})`) } }
      }
    }
  }
  console.log(`      ohne Aufruf: ${skipped.join('; ')}`)
  ok(new Set(ran).size >= 20 && cutsSeen >= 10 && !bad.length, `${new Set(ran).size} Werkzeuge, ${cutsSeen} gekürzte Listen in den Antworten, keine still${bad.length ? `:\n    ${[...new Set(bad)].join('\n    ')}` : ''}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
